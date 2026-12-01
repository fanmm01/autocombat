import { useEffect, useRef, useState } from 'react';
import type { AutoChessMatchState } from './types';
import { CombatPlayback, IMPACT, type CombatSpeed } from './playback/CombatPlayback';
import { unitPoses } from './playback/visuals';
import { combatSounds } from './playback/CombatTimeline';

/** React renders at frame boundaries; the animation loop only updates token attributes. */
export function useCombatPlayback(
  match: AutoChessMatchState | null,
  speed: number,
  room: boolean,
  reduced: boolean,
  play?: (sound: 'cast' | 'summon' | 'hit') => void,
) {
  const ref = useRef<CombatPlayback | null>(null);
  if (!ref.current) ref.current = new CombatPlayback(() => performance.now());
  const playback = ref.current;
  const boardRef = useRef<SVGSVGElement>(null);
  const baseline = useRef(true);
  const audio = useRef(play);
  audio.current = play;
  const [revision, setRevision] = useState(0);
  const [, redraw] = useState(0);
  useEffect(() => {
    playback.setSpeed(speed as CombatSpeed);
  }, [playback, speed]);
  useEffect(() => {
    if (!match) {
      playback.dispose();
      baseline.current = true;
      return;
    }
    const frames = match.combat_frames ?? [],
      last = frames[frames.length - 1];
    const view = `${match.id}:${match.round_num}:${match.watching_cid ?? match.player.id}`;
    const snapshot = match.live_snapshot ?? last?.snapshot ?? null;
    if (
      baseline.current ||
      playback.view !== view ||
      match.phase === 'prep' ||
      match.player.skip_combat
    ) {
      playback.reset(view, snapshot, last?.seq ?? -1);
      baseline.current = false;
    } else {
      if (!playback.snapshot && frames[0])
        playback.reset(view, frames[0].snapshot, frames[0].seq ?? -1);
      playback.enqueue(frames, snapshot, room);
    }
    if (match.phase === 'round_result' || match.phase === 'finished') playback.finish();
    setRevision((n) => n + 1);
  }, [match, playback, room]);
  useEffect(() => {
    let raf = 0,
      impact = false,
      settling = false,
      stalled = false;
    const tick = (now: number) => {
      if (!document.hidden) {
        const previous = playback.frame, progress = playback.progress;
        const started = playback.update(now);
        const frame = playback.frame;
        if (previous && frame && previous !== frame) {
          for (const sound of combatSounds(previous, progress, 1)) audio.current?.(sound);
        }
        if (frame) {
          for (const sound of combatSounds(frame, previous === frame ? progress : -1, playback.progress)) audio.current?.(sound);
        }
        const hit = playback.progress >= IMPACT;
        if (started.length) {
          impact = false;
          setRevision((n) => n + 1);
        }
        if (hit !== impact || settling !== playback.settling || stalled !== playback.stalled) {
          impact = hit;
          settling = playback.settling;
          stalled = playback.stalled;
          redraw((n) => n + 1);
        }
        const svg = boardRef.current;
        if (svg) {
          const cell = Number(svg.dataset.cell),
            padX = Number(svg.dataset.padX),
            padY = Number(svg.dataset.padY);
          const poses = unitPoses(
            playback.previous,
            playback.frame,
            playback.snapshot,
            playback.progress,
            reduced,
          );
          for (const pose of poses) {
            const node = svg.querySelector<SVGGElement>(
              `[data-ac-uid="${CSS.escape(pose.unit.uid)}"]`,
            );
            if (!node) continue;
            node.style.transform = `translate(${padX + (pose.x + 0.5) * cell}px, ${padY + (pose.y + 0.5) * cell}px) scale(${pose.scale})`;
            node.style.opacity = String(pose.alpha);
            const width = Number(node.dataset.hpWidth),
              max = Math.max(1, pose.unit.max_hp);
            node
              .querySelector('.ac-hp-live')
              ?.setAttribute('width', String(Math.max(0, (pose.hp / max) * width)));
            node
              .querySelector('.ac-hp-lag')
              ?.setAttribute('width', String(Math.max(0, (pose.lagHp / max) * width)));
            node.querySelector('.ac-shield-live')?.setAttribute('width', String(Math.min(1, pose.shield / max) * width));
            node.querySelector('.ac-hit-flash')?.setAttribute('opacity', String(pose.hit * 0.5));
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const visibility = () => {
      baseline.current = true;
      playback.skipToLatest(playback.snapshot);
      setRevision((n) => n + 1);
    };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [playback, reduced]);
  useEffect(() => () => playback.dispose(), [playback]);
  return {
    playback,
    boardRef,
    revision,
    reset: () => {
      baseline.current = true;
      playback.dispose();
      setRevision((n) => n + 1);
    },
  };
}
