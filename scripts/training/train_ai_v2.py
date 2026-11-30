"""Offline imitation + PPO + frozen-opponent league; exports portable JSON models."""

import argparse
from concurrent.futures import ProcessPoolExecutor
import hashlib
import json
import math
import os
from pathlib import Path
import random
import sys
import time

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'backend'))
from ai.v2.ai_model import FEATURE_SIZE, FEATURE_VERSION, predict, probabilities, load_model
from ai.ai_policy import AI_VERSION, engine_fingerprint


def source_manifest():
    from infrastructure.source_manifest import backend_sources

    paths = backend_sources(ROOT / 'backend') + [Path(__file__)]
    return {
        str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest()
        for p in paths
        if p.name != 'autocombat_backend.py'
    }


def _potential(env):
    if getattr(env, 'domain', '') == 'commander':
        return 0.0
    from ai.v2.ai_combat import combat_value

    return math.tanh(combat_value(env.engine, env.side) / 300.0)


def compute_gae(trajectory, gamma, lam):
    """Backward GAE over candidate-team decisions; terminal next value is zero."""
    next_value = 0.0
    gae = 0.0
    for index in range(len(trajectory) - 1, -1, -1):
        row = trajectory[index]
        done = bool(row.get('done'))
        delta = (
            float(row.get('reward_shaped', 0.0))
            + gamma * (0.0 if done else next_value)
            - float(row['old_value'])
        )
        gae = delta + (0.0 if done else gamma * lam * gae)
        row['return'] = float(row['old_value']) + gae
        row['advantage'] = row['return'] - float(row['old_value'])
        next_value = float(row['old_value'])
    return trajectory


def collect_episode(task):
    from ai.v2.ai_environment import CombatEnvironment, CommanderEnvironment

    (
        domain,
        ruleset,
        seed,
        model,
        teacher,
        opponent_path,
        teacher_nodes,
        gamma,
        gae_lambda,
        shaping_scale,
        shaping_mode,
    ) = task
    random.seed(seed)
    if domain == 'commander':
        env = CommanderEnvironment(
            ruleset=ruleset,
            seat='P' + str(1 + seed % 8),
            opponent='network-v2' if opponent_path else 'planner-v2',
            opponent_model=opponent_path,
        )
    else:
        env = CombatEnvironment(
            domain,
            ruleset,
            size=((1, 2, 3) if domain == 'classic' else (2, 3, 5))[seed % 3],
            stars=1 + (seed // 9) % 3,
            side='Y' if seed % 2 else 'X',
            preset=('autochess_standard', 'autochess_compact', 'autochess_citadel')[
                (seed // 3) % 3
            ],
            opponent='network-v2' if opponent_path else 'heuristic-v2',
            opponent_model=opponent_path,
        )
    observation = env.reset(seed)
    rng = random.Random(seed ^ 0xDADA)
    trajectory = []
    info = {}
    reward = 0.0
    potential = _potential(env)
    while observation is not None:
        features = observation['features']
        logits = [predict(model, row) for row in features]
        probs = probabilities(logits)
        label = observation['teacher']
        if teacher and domain != 'commander' and teacher_nodes:
            from ai.v2.ai_combat import choose_combat_action

            decision = choose_combat_action(
                env.engine, env.uid, {'combat_policy': 'search-v2', 'search_nodes': teacher_nodes}
            )
            for idx, action in enumerate(observation['actions']):
                if action == decision.action.to_dict():
                    label = idx
                    break
        action = label if teacher else rng.choices(range(len(features)), probs)[0]
        state_features = [
            sum(row[j] for row in features) / len(features) for j in range(FEATURE_SIZE)
        ]
        row = dict(
            features=features,
            action=action,
            teacher=label,
            old_value=predict(model, state_features, 'critic'),
            log_prob=math.log(max(1e-12, probs[action])),
            phi=potential,
        )
        observation, reward, done, info = env.transition(action)
        next_phi = 0.0 if done else _potential(env)
        row['reward'] = reward
        row['next_phi'] = next_phi
        row['done'] = done
        row['reward_shaped'] = reward
        if shaping_mode == 'potential':
            row['reward_shaped'] += shaping_scale * (gamma * next_phi - potential)
        trajectory.append(row)
        potential = next_phi
        if done:
            break
    # Truncations have no fabricated terminal target. Exclude and report them.
    if info.get('truncated'):
        trajectory = []
    else:
        compute_gae(trajectory, gamma, gae_lambda)
    return dict(trajectory=trajectory, reward=reward, info=info, seed=seed)


def minibatch_loss(actor, critic, batch, imitation, device):
    """The production PPO/imitation loss, shared with compatibility checks."""
    import torch
    from torch import nn

    count = max(len(row['features']) for row in batch)
    x = torch.zeros((len(batch), count, FEATURE_SIZE), device=device)
    mask = torch.zeros((len(batch), count), dtype=torch.bool, device=device)
    for i, row in enumerate(batch):
        n = len(row['features'])
        x[i, :n] = torch.tensor(row['features'], device=device)
        mask[i, :n] = True
    logits = actor(x).masked_fill(~mask, -1e9)
    distribution = torch.distributions.Categorical(logits=logits)
    state = (x * mask.unsqueeze(-1)).sum(1) / mask.sum(1).unsqueeze(-1)
    values = critic(state)
    targets = torch.tensor([row['return'] for row in batch], device=device)
    if imitation:
        labels = torch.tensor([row['teacher'] for row in batch], device=device)
        policy_loss = nn.functional.cross_entropy(logits, labels)
    else:
        actions = torch.tensor([row['action'] for row in batch], device=device)
        old = torch.tensor([row['log_prob'] for row in batch], device=device)
        advantages = torch.tensor([row['adv_norm'] for row in batch], device=device)
        ratios = (distribution.log_prob(actions) - old).exp()
        policy_loss = (
            -torch.minimum(ratios * advantages, ratios.clamp(0.8, 1.2) * advantages).mean()
            - 0.01 * distribution.entropy().mean()
        )
    loss = policy_loss + 0.5 * nn.functional.mse_loss(values, targets)
    return loss


def train(args):
    import torch
    from torch import nn

    torch.set_num_threads(1)
    torch.manual_seed(args.seed)
    rng = random.Random(args.seed)
    device = torch.device(
        'cuda'
        if args.device == 'auto' and torch.cuda.is_available()
        else 'cpu'
        if args.device == 'auto'
        else args.device
    )

    class Head(nn.Module):
        def __init__(self):
            super().__init__()
            self.first = nn.Linear(FEATURE_SIZE, args.hidden)
            self.last = nn.Linear(args.hidden, 1)

        def forward(self, x):
            return self.last(torch.tanh(self.first(x))).squeeze(-1)

    actor, critic = Head().to(device), Head().to(device)
    optimizer = torch.optim.Adam(
        list(actor.parameters()) + list(critic.parameters()), lr=args.learning_rate
    )

    def export():
        def head(model):
            return dict(
                w1=model.first.weight.detach().cpu().T.tolist(),
                b1=model.first.bias.detach().cpu().tolist(),
                w2=model.last.weight.detach().cpu()[0].tolist(),
                b2=float(model.last.bias.detach().cpu()[0]),
            )

        return dict(
            version=AI_VERSION,
            feature_version=FEATURE_VERSION,
            input_size=FEATURE_SIZE,
            domains=[args.domain],
            actor=head(actor),
            critic=head(critic),
        )

    if args.resume:
        saved = load_model(
            args.resume, args.domain, args.ruleset if args.ruleset != 'both' else None
        )
        if len(saved['actor']['b1']) != args.hidden:
            raise ValueError('续训模型宽度与 --hidden 不一致')
        for model, name in ((actor, 'actor'), (critic, 'critic')):
            layer = saved[name]
            with torch.no_grad():
                model.first.weight.copy_(torch.tensor(layer['w1'], device=device).T)
                model.first.bias.copy_(torch.tensor(layer['b1'], device=device))
                model.last.weight.copy_(torch.tensor([layer['w2']], device=device))
                model.last.bias.copy_(torch.tensor([layer['b2']], device=device))
    output = Path(args.output).resolve()
    output.mkdir(parents=True, exist_ok=True)
    manifest = dict(
        version=AI_VERSION,
        domain=args.domain,
        seed=args.seed,
        device=str(device),
        args=vars(args),
        sources=source_manifest(),
        torch=torch.__version__,
        split='train',
        terminal_objective='normalized_placement'
        if args.domain == 'commander'
        else 'team_win_loss',
    )
    (output / 'manifest.json').write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8'
    )
    league, history = [], []
    start = time.perf_counter()
    executor = ProcessPoolExecutor(max_workers=args.workers) if args.workers > 1 else None
    try:
        for iteration in range(args.iterations):
            imitation = iteration < args.imitation_iterations
            model = export()
            tasks = [
                (
                    args.domain,
                    ('standard', 'half_hs')[i % 2] if args.ruleset == 'both' else args.ruleset,
                    args.seed + iteration * 100003 + i,
                    model,
                    imitation,
                    rng.choice(league + ['', '']) if league else '',
                    args.teacher_nodes,
                    args.gamma,
                    args.gae_lambda,
                    args.shaping_scale,
                    args.shaping_mode,
                )
                for i in range(args.episodes)
            ]
            results = (
                list(executor.map(collect_episode, tasks))
                if executor
                else [collect_episode(t) for t in tasks]
            )
            (output / f'episodes-{iteration + 1:04d}.json').write_text(
                json.dumps(results, ensure_ascii=False), encoding='utf-8'
            )
            samples = [row for result in results for row in result['trajectory']]
            if not samples:
                raise RuntimeError('所有采样均截断或无有效动作；拒绝保存未经训练的模型')
            if args.advantage_norm == 'batch':
                advantages = [float(row['advantage']) for row in samples]
                mean = sum(advantages) / len(advantages)
                variance = sum((value - mean) ** 2 for value in advantages) / len(advantages)
                scale = max(1e-8, variance**0.5)
            else:
                mean, scale = 0.0, 1.0
            for row in samples:
                row['adv_norm'] = (float(row['advantage']) - mean) / scale
            losses = []
            for _ in range(args.epochs):
                rng.shuffle(samples)
                for offset in range(0, len(samples), args.batch_size):
                    batch = samples[offset : offset + args.batch_size]
                    loss = minibatch_loss(actor, critic, batch, imitation, device)
                    optimizer.zero_grad()
                    loss.backward()
                    nn.utils.clip_grad_norm_(
                        list(actor.parameters()) + list(critic.parameters()), 0.5
                    )
                    optimizer.step()
                    losses.append(float(loss.detach().cpu()))
            payload = export()
            payload['training'] = dict(
                iteration=iteration + 1,
                source_fingerprint=hashlib.sha256(
                    json.dumps(manifest['sources'], sort_keys=True).encode()
                ).hexdigest(),
                seed=args.seed,
                ruleset=args.ruleset,
                validation_status='unvalidated',
                engine_fingerprint=engine_fingerprint(),
            )
            checkpoint = output / f'checkpoint-{iteration + 1:04d}.json'
            checkpoint.write_text(json.dumps(payload, ensure_ascii=False), encoding='utf-8')
            league.append(str(checkpoint))
            league = league[-12:]
            record = dict(
                iteration=iteration + 1,
                phase='imitation' if imitation else 'ppo',
                episodes=len(results),
                decisions=len(samples),
                loss=sum(losses) / len(losses),
                mean_reward=sum(r['reward'] for r in results) / len(results),
                truncated=sum(bool(r['info'].get('truncated')) for r in results),
                elapsed_seconds=time.perf_counter() - start,
            )
            history.append(record)
            print(json.dumps(record), flush=True)
            (output / 'training.json').write_text(json.dumps(history, indent=2), encoding='utf-8')
        (output / 'model.json').write_text(
            json.dumps(payload, ensure_ascii=False), encoding='utf-8'
        )
    finally:
        if executor:
            executor.shutdown()
    return payload


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--domain', choices=['classic', 'autochess', 'commander'], required=True)
    parser.add_argument('--ruleset', choices=['standard', 'half_hs', 'both'], default='both')
    parser.add_argument('--iterations', type=int, default=12)
    parser.add_argument('--imitation-iterations', type=int, default=4)
    parser.add_argument('--episodes', type=int, default=8)
    parser.add_argument('--epochs', type=int, default=3)
    parser.add_argument('--batch-size', type=int, default=128)
    parser.add_argument('--hidden', type=int, default=32)
    parser.add_argument('--learning-rate', type=float, default=0.001)
    parser.add_argument('--workers', type=int, default=4)
    parser.add_argument('--device', choices=['auto', 'cpu', 'cuda'], default='auto')
    parser.add_argument(
        '--teacher-nodes',
        '--teacher-ms',
        dest='teacher_nodes',
        type=int,
        default=64,
        help='Deterministic search node budget for offline demonstrations',
    )
    parser.add_argument('--gamma', type=float, default=1.0)
    parser.add_argument('--gae-lambda', dest='gae_lambda', type=float, default=0.95)
    parser.add_argument('--shaping-scale', dest='shaping_scale', type=float, default=0.05)
    parser.add_argument(
        '--shaping-mode', dest='shaping_mode', choices=['potential', 'none'], default='potential'
    )
    parser.add_argument(
        '--advantage-norm', dest='advantage_norm', choices=['batch', 'none'], default='batch'
    )
    parser.add_argument('--seed', type=int, default=310000)
    parser.add_argument('--resume')
    parser.add_argument('--output', required=True)
    args = parser.parse_args()
    if (
        min(args.iterations, args.episodes, args.epochs, args.batch_size, args.hidden, args.workers)
        < 1
    ):
        parser.error('训练规模参数必须为正数')
    if args.hidden > 128 or not 0 <= args.teacher_nodes <= 512 or args.imitation_iterations < 0:
        parser.error('hidden 最大 128；teacher-nodes 为 0–512；模仿迭代数不能为负数')
    if not 0 < args.learning_rate < 1:
        parser.error('learning-rate 必须在 0 和 1 之间')
    if not 0 < args.gamma <= 1 or not 0 <= args.gae_lambda <= 1:
        parser.error('gamma 必须在 (0, 1]，gae-lambda 必须在 [0, 1]')
    if args.shaping_scale < 0:
        parser.error('shaping-scale 不能为负数')
    if args.shaping_mode == 'none':
        args.shaping_scale = 0.0
    os.environ.setdefault('AUTOCOMBAT_NO_FILE_LOG', '1')
    from ai.ai_snapshot import run_in_snapshot

    status = run_in_snapshot(__file__, sys.argv[1:], args.output)
    if status is not None:
        raise SystemExit(status)
    train(args)


if __name__ == '__main__':
    main()
