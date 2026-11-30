"""The protocol's missing training-equivalence and complete-schedule checks."""

import copy
import importlib.util
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import train_ai_v2 as training


def comparison_module():
    path = Path(__file__).resolve().parents[2] / 'scripts/analysis/compare_ai_v2.py'
    spec = importlib.util.spec_from_file_location('remainder_compare', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def block(seed, score=0.5):
    return dict(seed=seed, domain='autochess', ruleset='standard', size=2, preset='p',
                stars=1, score=score, matches=[
                    dict(side=side, score=score, truncated=False) for side in ('X', 'Y')])


class CompleteComparisonTests(unittest.TestCase):
    def setUp(self):
        self.module = comparison_module()
        self.manifest = dict(method='paired-ai-v2', version='decision-v2', split='test',
                             args=dict(kind='combat', domain='autochess', ruleset='standard',
                                       seed=1, blocks=2), sources={})

    def report(self, left, right):
        with (patch.object(self.module, 'load_run', side_effect=[
                  (self.manifest, left), (self.manifest, right)]),
              patch.object(self.module, 'compare_settings', return_value=True),
              patch.object(self.module, 'compare_weight_files', return_value={})):
            return self.module.build_report('left', 'right')

    def test_complete_and_invalid_blocks_gate_confirmation(self):
        rows = {('standard', i): block(i) for i in (1, 2)}
        self.assertTrue(self.report(rows, rows)['confirmation_candidate'])
        broken = copy.deepcopy(rows)
        broken[('standard', 2)]['score'] = None
        result = self.report(broken, rows)
        self.assertFalse(result['compatible'])
        self.assertFalse(result['confirmation_candidate'])
        self.assertEqual(result['invalid_blocks'], [['standard', 2]])

    def test_shared_missing_and_unexpected_seeds_are_rejected(self):
        rows = {('standard', 1): block(1)}
        result = self.report(rows, rows)
        self.assertFalse(result['confirmation_candidate'])
        self.assertEqual(result['schedules']['before']['missing'], [['standard', 2]])
        rows[('standard', 3)] = block(3)
        self.assertFalse(self.report(rows, rows)['compatible'])

    def test_block_requires_finite_score_and_both_mirrors(self):
        for changes in ({'score': float('nan')}, {'score': 2}, {'matches': []},
                        {'truncated': True}, {'score': 0.7}):
            row = block(1)
            row.update(changes)
            with self.subTest(changes=changes):
                self.assertFalse(self.module.valid_combat_block(row))
        row = block(1)
        row['matches'][0]['truncated'] = True
        self.assertFalse(self.module.valid_combat_block(row))

    def test_duplicate_block_key_is_not_overwritten(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder)
            (target / 'manifest.json').write_text(json.dumps(self.manifest), encoding='utf-8')
            for index in (1, 2):
                (target / f'block-{index}.json').write_text(json.dumps(block(1)), encoding='utf-8')
            with self.assertRaisesRegex(ValueError, '重复'):
                self.module.load_run(target)

    def test_allowed_and_forbidden_source_changes_and_direction(self):
        left = {'sources': {'backend\\ai_combat.py': 'old', 'backend\\battle_engine.py': 'a'}}
        right = {'sources': {'backend/ai_combat.py': 'new', 'backend/battle_engine.py': 'b'}}
        allowed, forbidden = self.module.compare_sources(left, right)
        self.assertEqual(allowed, ['backend/ai_combat.py'])
        self.assertEqual(forbidden, ['backend/battle_engine.py'])
        self.assertEqual(self.module._summarize_diffs([1.0] * 300, 0.05)['verdict'], 'improved')
        self.assertEqual(self.module._summarize_diffs([-1.0] * 300, 0.05)['verdict'], 'regressed')

    def test_missing_settings_or_model_digest_cannot_be_equal(self):
        with tempfile.TemporaryDirectory() as folder:
            self.assertFalse(self.module.compare_settings(folder, folder))
        manifest = dict(args={'model_path': 'missing-model.json'})
        self.assertFalse(self.module.compare_models(manifest, manifest, True)['compatible'])


class TrainingBoundaryTests(unittest.TestCase):
    def test_collection_terminal_shaping_and_truncation(self):
        observation = dict(features=[[0.0] * training.FEATURE_SIZE], teacher=0, actions=[])
        for reward, timeout, truncated in [(1, False, False), (-1, False, False),
                                            (0, False, False), (0, True, False),
                                            (0, False, True)]:
            with self.subTest(reward=reward, timeout=timeout, truncated=truncated):
                class Environment:
                    domain = 'classic'
                    def __init__(self, *args, **kwargs):
                        self.engine = None
                        self.index = 0

                    def reset(self, seed):
                        return observation

                    def transition(self, action):
                        self.index += 1
                        done = self.index == 2
                        return (None if done else observation, reward if done else 0,
                                done, dict(timeout=timeout, truncated=truncated if done else False))

                def predict(model, row, head='actor'):
                    return 0.3 if head == 'critic' else 0.0

                with (patch('ai.v2.ai_environment.CombatEnvironment', Environment),
                      patch.object(training, '_potential', side_effect=[0.2, 0.6]) as potential,
                      patch.object(training, 'predict', side_effect=predict)):
                    episode = training.collect_episode(
                        ('classic', 'standard', 100, {}, False, '', 0, 1.0, 1.0, 0.05, 'potential'))
                self.assertEqual(potential.call_count, 2)
                rows = episode['trajectory']
                if truncated:
                    self.assertEqual(rows, [])
                    continue
                self.assertTrue(rows[-1]['done'])
                self.assertEqual(rows[-1]['next_phi'], 0)
                self.assertAlmostEqual(rows[-1]['return'], reward - 0.05 * 0.6)
                self.assertAlmostEqual(sum(row['reward_shaped'] for row in rows), reward - 0.05 * 0.2)

    def test_commander_potential_is_zero(self):
        self.assertEqual(training._potential(SimpleNamespace(domain='commander')), 0)

    def test_compatibility_loss_and_adam_update_match_original(self):
        try:
            import torch
            from torch import nn
        except ImportError:
            self.skipTest('Run with .tmpwork/ai-venv/Scripts/python.exe for PyTorch equivalence')
        torch.set_num_threads(1)
        torch.manual_seed(1729)

        class Head(nn.Module):
            def __init__(self):
                super().__init__()
                self.layers = nn.Sequential(nn.Linear(training.FEATURE_SIZE, 8), nn.Tanh(), nn.Linear(8, 1))

            def forward(self, features):
                return self.layers(features).squeeze(-1)

        # Independent reference from the pre-GAE loss: terminal targets minus
        # frozen values, including padding masks, entropy, clipping, and critic.
        def old_loss(actor, critic, batch, imitation):
            x = torch.zeros(len(batch), 3, training.FEATURE_SIZE)
            mask = torch.zeros(len(batch), 3, dtype=torch.bool)
            for index, row in enumerate(batch):
                x[index, :len(row['features'])] = torch.tensor(row['features'])
                mask[index, :len(row['features'])] = True
            logits = actor(x).masked_fill(~mask, -1e9)
            distribution = torch.distributions.Categorical(logits=logits)
            state = (x * mask.unsqueeze(-1)).sum(1) / mask.sum(1).unsqueeze(-1)
            targets = torch.tensor([row['terminal_reward'] for row in batch])
            if imitation:
                policy = nn.functional.cross_entropy(logits, torch.tensor([row['teacher'] for row in batch]))
            else:
                advantages = targets - torch.tensor([row['old_value'] for row in batch])
                ratio = (distribution.log_prob(torch.tensor([row['action'] for row in batch]))
                         - torch.tensor([row['log_prob'] for row in batch])).exp()
                policy = -torch.minimum(ratio * advantages, ratio.clamp(0.8, 1.2) * advantages).mean()
                policy -= 0.01 * distribution.entropy().mean()
            return policy + 0.5 * nn.functional.mse_loss(critic(state), targets)

        batch = []
        for count, reward, value in [(1, 1.0, 0.25), (3, -1.0, -0.5), (2, 0.0, 0.125)]:
            row = dict(features=torch.randn(count, training.FEATURE_SIZE).tolist(), action=count - 1,
                       teacher=0, log_prob=-0.7, old_value=value, reward_shaped=reward,
                       terminal_reward=reward, done=True)
            training.compute_gae([row], 1.0, 1.0)
            row['adv_norm'] = row['advantage']
            batch.append(row)
        for imitation in (False, True):
            with self.subTest(imitation=imitation):
                actor, critic = Head(), Head()
                reference_actor, reference_critic = copy.deepcopy(actor), copy.deepcopy(critic)
                optimizer = torch.optim.Adam([*actor.parameters(), *critic.parameters()], lr=0.001)
                reference_optimizer = torch.optim.Adam(
                    [*reference_actor.parameters(), *reference_critic.parameters()], lr=0.001)
                loss = training.minibatch_loss(actor, critic, batch, imitation, 'cpu')
                reference = old_loss(reference_actor, reference_critic, batch, imitation)
                torch.testing.assert_close(loss, reference, rtol=0, atol=0)
                for objective, opt, models in [(loss, optimizer, (actor, critic)),
                                               (reference, reference_optimizer, (reference_actor, reference_critic))]:
                    opt.zero_grad()
                    objective.backward()
                    nn.utils.clip_grad_norm_([p for model in models for p in model.parameters()], 0.5)
                    opt.step()
                for actual, expected in zip([*actor.parameters(), *critic.parameters()],
                                            [*reference_actor.parameters(), *reference_critic.parameters()]):
                    torch.testing.assert_close(actual, expected, rtol=0, atol=0)
