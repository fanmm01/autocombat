import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type BattleEvent, type Room, type Snapshot } from '../shared/types';
import { applyStep, eventSteps, MAX_BACKLOG, stepDuration, type Cue } from './playback';

type Job = { event: BattleEvent; steps: ReturnType<typeof eventSteps>; index: number };
type State = { code?: string; revision: number; snapshot?: Snapshot; cues: Cue[] };

export function useClassicPlayback(room: Room | null, events: BattleEvent[], live: boolean, preference: boolean) {
  const [systemReduced, setSystemReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [state, setState] = useState<State>({revision: -1, cues: []});
  const [caughtUp, setCaughtUp] = useState(false);
  const clock = useRef({
    state, jobs: [] as Job[], received: -1, remaining: 0, frame: 0, previousTime: 0,
    expiry: new Map<string, number>(), lastNotice: 0,
  });
  const inputs = useRef({room, live, reduced: preference || systemReduced});
  inputs.current = {room, live, reduced: preference || systemReduced};

  useEffect(() => {
    const query = matchMedia('(prefers-reduced-motion: reduce)');
    const change = () => setSystemReduced(query.matches);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);

  const sync = useCallback((notify = false, replacement?: Room) => {
    const current = clock.current;
    const latest = replacement ?? inputs.current.room;
    cancelAnimationFrame(current.frame);
    current.frame = 0;
    current.jobs = [];
    current.expiry.clear();
    current.remaining = 0;
    current.received = latest?.revision ?? -1;
    current.state = {code: latest?.code, revision: current.received, snapshot: latest?.snapshot, cues: []};
    setState(current.state);
    if (notify) {
      current.lastNotice = performance.now();
      setCaughtUp(true);
    } else {
      current.lastNotice = 0;
      setCaughtUp(false);
    }
  }, []);

  const advance = useCallback(function tick(now: number) {
    const current = clock.current;
    current.frame = 0;
    const {room: latest, live: playing, reduced} = inputs.current;
    if (!latest || !playing || document.hidden) return;
    const scale = current.jobs.length > 2 ? 2 : 1;
    current.remaining -= Math.min(100, now - current.previousTime) * latest.speed * scale;
    current.previousTime = now;
    let next = current.state;
    for (const [id, expires] of current.expiry) {
      if (expires <= now) current.expiry.delete(id);
    }
    const cues = next.cues.filter(cue => current.expiry.has(cue.id));
    if (cues.length !== next.cues.length) next = {...next, cues};
    while (current.remaining <= 0 && current.jobs.length) {
      const job = current.jobs[0];
      if (job.index === job.steps.length) {
        next = {...next, snapshot: job.event.snapshot, revision: job.event.id};
        current.jobs.shift();
        continue;
      }
      const step = job.steps[job.index++];
      const id = `${job.event.id}:${job.index}`;
      const duration = stepDuration(step, latest.speed, reduced);
      const showFor = step.kind === 'resource' ? 700 : Math.max(220, duration);
      current.expiry.set(id, now + showFor / Math.sqrt(latest.speed));
      if (next.cues.length === 24) current.expiry.delete(next.cues[0].id);
      const snapshot = next.snapshot ? applyStep(next.snapshot, job.event.snapshot, step) : job.event.snapshot;
      next = {...next, snapshot, cues: [...next.cues, {id, step, duration}].slice(-24)};
      current.remaining = duration * latest.speed;
    }
    if (next !== current.state) {
      current.state = next;
      setState(next);
    }
    if (current.lastNotice && now - current.lastNotice > 1000) {
      current.lastNotice = 0;
      setCaughtUp(false);
    }
    if (current.jobs.length || current.expiry.size || current.lastNotice) {
      current.frame = requestAnimationFrame(tick);
    }
  }, []);

  useEffect(() => {
    function visibility() { sync(); }
    document.addEventListener('visibilitychange', visibility);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      cancelAnimationFrame(clock.current.frame);
      clock.current.frame = 0;
    };
  }, [sync]);

  useEffect(() => {
    const current = clock.current;
    if (!room || !live || document.hidden || current.state.code !== room.code ||
        current.received > room.revision || (room.me && room.snapshot.reaction?.controller === room.me)) {
      sync();
      return;
    }
    if (room.revision <= current.received) return;
    const rows = new Map(events.map(event => [event.id, event]));
    if (room.latest_event) rows.set(room.latest_event.id, room.latest_event);
    let before = current.jobs.at(-1)?.event.snapshot ?? current.state.snapshot;
    if (!before || room.revision - current.received > MAX_BACKLOG) {
      sync(true);
    } else {
      for (let id = current.received + 1; id <= room.revision; id++) {
        const event = rows.get(id);
        if (!event) {
          // An HTTP result can arrive before its older SSE frames. Give SSE
          // time to fill the gap, then recover from the room's retained history.
          let cancelled = false;
          const timer = window.setTimeout(() => {
            api<Room>('/rooms/' + room.code).then(restored => {
              if (cancelled || inputs.current.room?.code !== restored.code) return;
              const previous = current.jobs.at(-1)?.event.snapshot ?? current.state.snapshot;
              const retained = restored.history.filter(row => row.id > current.received && row.id <= room.revision);
              if (!previous || retained.length !== room.revision - current.received || retained.length > MAX_BACKLOG) {
                sync(true);
                return;
              }
              let basis = previous;
              for (const row of retained) {
                current.jobs.push({event: row, steps: eventSteps(basis, row), index: 0});
                basis = row.snapshot;
                current.received = row.id;
              }
              if (!current.frame) {
                current.previousTime = performance.now();
                current.frame = requestAnimationFrame(advance);
              }
            }).catch(() => { if (!cancelled) sync(true); });
          }, 250);
          return () => { cancelled = true; window.clearTimeout(timer); };
        }
        current.jobs.push({event, steps: eventSteps(before, event), index: 0});
        current.received = id;
        before = event.snapshot;
      }
      const estimate = current.jobs.reduce((sum, job) => sum + job.steps.slice(job.index)
        .reduce((ms, step) => ms + stepDuration(step, room.speed, inputs.current.reduced), 0), 0);
      const compressed = current.jobs.length > 2 ? estimate / 2 : estimate;
      if (current.jobs.length > MAX_BACKLOG || (current.jobs.length > 1 && compressed > 1500)) sync(true);
    }
    if (!current.frame) {
      current.previousTime = performance.now();
      current.frame = requestAnimationFrame(advance);
    }
  }, [room, events, live, sync, advance]);

  return {
    snapshot: live && state.code === room?.code ? state.snapshot ?? room?.snapshot : room?.snapshot,
    cues: live && state.code === room?.code ? state.cues : [],
    revision: state.revision,
    sync,
    reduced: preference || systemReduced,
    caughtUp,
  };
}
