import type { Effect } from '../net/classicApi';
import { PALETTE } from '../rendering/theme';

export interface QualificationZone {
  label: string;
  color: string;
  group: string;
}

export interface TournamentPodium {
  champion: number | null;
  runnerUp: number | null;
  third: number | null;
}

export interface TracedBracketPath {
  nodes: Set<string>;
  edges: Set<string>;
}

export type TournamentSeriesFilter = 'all' | 'ready' | 'own' | 'done';
export type TournamentResultFilter = 'all' | 'playoffs' | 'regular' | 'own';

export interface TournamentResultEntry {
  game: Effect;
  seriesId: string | null;
  stage: string | null;
  gameIndex: number;
  seriesScore: [number, number] | null;
}

export function isSeriesFinished(s: Effect): boolean {
  return s.winner != null || Boolean(s.skipped);
}

export function isSeriesPlayable(s: Effect): boolean {
  return !isSeriesFinished(s) && s.team_a != null && s.team_b != null;
}

export function qualificationZone(
  format: string | undefined,
  rank: number,
  total: number,
): QualificationZone {
  const fmt = format || 'playin12';
  if (fmt === 'playin12') {
    if (rank <= 4) return { label: '直通八强', color: PALETTE.emerald, group: 'direct' };
    if (rank <= 12) return { label: '附加赛', color: PALETTE.cyan, group: 'playin' };
    return { label: '淘汰', color: PALETTE.textMuted, group: 'out' };
  }
  if (fmt === 'hybrid12') {
    if (rank <= 8) return { label: '胜者组', color: PALETTE.emerald, group: 'upper' };
    if (rank <= 12) return { label: '败者组', color: PALETTE.amber, group: 'lower' };
    return { label: '淘汰', color: PALETTE.textMuted, group: 'out' };
  }
  if (fmt === 'groups16' || fmt === 'double16' || fmt === 'single16') {
    if (rank <= 16) {
      return {
        label: fmt === 'groups16' ? '小组赛' : '十六强',
        color: PALETTE.emerald,
        group: 'in',
      };
    }
    return { label: '淘汰', color: PALETTE.textMuted, group: 'out' };
  }
  if (fmt === 'playin18') {
    if (rank <= 14) return { label: '直通十六强', color: PALETTE.emerald, group: 'direct' };
    if (rank <= 18) return { label: '小组附加赛', color: PALETTE.cyan, group: 'playin' };
    return { label: '淘汰', color: PALETTE.textMuted, group: 'out' };
  }
  if (fmt === 'groups18') {
    if (rank <= 18) return { label: '小组赛', color: PALETTE.emerald, group: 'in' };
    return { label: '淘汰', color: PALETTE.textMuted, group: 'out' };
  }
  if (fmt === 'nba16') {
    if (rank <= 12) return { label: '直通区', color: PALETTE.emerald, group: 'direct' };
    if (rank <= Math.min(20, total)) return { label: '附加赛区', color: PALETTE.cyan, group: 'playin' };
    return { label: '淘汰', color: PALETTE.textMuted, group: 'out' };
  }
  return rank <= Math.min(8, total)
    ? { label: '晋级', color: PALETTE.emerald, group: 'in' }
    : { label: '淘汰', color: PALETTE.textMuted, group: 'out' };
}

export function extractPodium(t: Effect): TournamentPodium {
  const series: Effect[] = t.series ?? [];
  const activeFinals = series.filter((s: Effect) => (s.id === 'FINAL' || s.id === 'RESET') && !s.skipped);
  const decidingFinal = activeFinals.length ? activeFinals[activeFinals.length - 1] : null;
  const champion = decidingFinal?.winner ?? null;
  const runnerUp = decidingFinal?.loser ?? null;

  let third: number | null = null;
  const bronze = series.find((s: Effect) => s.id === 'BRONZE');
  if (bronze?.winner != null) {
    third = bronze.winner;
  } else {
    const lbFinal = [...series]
      .reverse()
      .find((s: Effect) => String(s.stage || '').includes('败者组决赛') && s.loser != null);
    if (lbFinal?.loser != null) {
      third = lbFinal.loser;
    }
  }
  return { champion, runnerUp, third };
}

export function traceSeriesPath(series: Effect[], focusId: string): TracedBracketPath {
  const nodes = new Set<string>();
  const edges = new Set<string>();
  if (!focusId) return { nodes, edges };
  const byId = new Map<string, Effect>();
  const children = new Map<string, { to: string; edgeKey: string }[]>();

  for (const s of series) {
    byId.set(s.id, s);
  }
  for (const s of series) {
    for (const field of ['a', 'b'] as const) {
      const ref = String(s[field] ?? '');
      const m = /^[WL]:(.+)$/.exec(ref);
      if (!m) continue;
      const fromId = m[1];
      const edgeKey = `${fromId}->${s.id}:${field}`;
      if (!children.has(fromId)) children.set(fromId, []);
      children.get(fromId)!.push({ to: s.id, edgeKey });
    }
  }
  if (!byId.has(focusId)) return { nodes, edges };
  nodes.add(focusId);

  // Trace upstream dependencies
  const upQueue = [focusId];
  const seenUp = new Set<string>([focusId]);
  while (upQueue.length) {
    const curId = upQueue.shift()!;
    const cur = byId.get(curId);
    if (!cur) continue;
    for (const field of ['a', 'b'] as const) {
      const ref = String(cur[field] ?? '');
      const m = /^[WL]:(.+)$/.exec(ref);
      if (!m) continue;
      const prevId = m[1];
      edges.add(`${prevId}->${curId}:${field}`);
      nodes.add(prevId);
      if (!seenUp.has(prevId)) {
        seenUp.add(prevId);
        upQueue.push(prevId);
      }
    }
  }

  // Trace downstream destinations
  const downQueue = [focusId];
  const seenDown = new Set<string>([focusId]);
  while (downQueue.length) {
    const curId = downQueue.shift()!;
    for (const next of children.get(curId) ?? []) {
      edges.add(next.edgeKey);
      nodes.add(next.to);
      if (!seenDown.has(next.to)) {
        seenDown.add(next.to);
        downQueue.push(next.to);
      }
    }
  }

  return { nodes, edges };
}

export function findFocusSeries(t: Effect, selectedId: string): Effect | null {
  const list: Effect[] = t.series ?? [];
  if (!list.length) return null;
  if (selectedId) {
    const picked = list.find((s: Effect) => s.id === selectedId);
    if (picked) return picked;
  }
  if (t.current?.series) {
    const cur = list.find((s: Effect) => s.id === t.current.series);
    if (cur) return cur;
  }
  const ownPlayable = list.find((s: Effect) => isSeriesPlayable(s) && (s.team_a === 0 || s.team_b === 0));
  if (ownPlayable) return ownPlayable;
  if (t.next_series) {
    const nextS = list.find((s: Effect) => s.id === t.next_series);
    if (nextS && isSeriesPlayable(nextS)) return nextS;
  }
  const anyPlayable = list.find(isSeriesPlayable);
  if (anyPlayable) return anyPlayable;
  return list[list.length - 1] ?? null;
}

export function findFocusRoundOffset(
  rounds: string[],
  series: Effect[],
  t: Effect,
  selectedId: string,
  columnsPerPage = 3,
): number {
  if (rounds.length <= columnsPerPage) return 0;
  const focus = findFocusSeries(t, selectedId);
  if (!focus) return 0;
  const idx = rounds.indexOf(focus.stage);
  if (idx < 0) return 0;
  const maxStart = Math.max(0, rounds.length - columnsPerPage);
  return Math.max(0, Math.min(maxStart, idx));
}

export function groupAdvancementSet(t: Effect): Set<number> {
  const advanced = new Set<number>();
  const tables: Effect[] = t.group_tables ?? [];
  if (!tables.length) return advanced;
  for (const g of tables) {
    const rows: Effect[] = g.rows ?? [];
    for (const r of rows.slice(0, 2)) {
      advanced.add(r.id);
    }
  }
  if (t.playoff?.format === 'groups18') {
    const rankMap = new Map<number, number>();
    (t.standings ?? []).forEach((row: Effect, idx: number) => rankMap.set(row.id, idx));
    const thirds = tables
      .map((g: Effect) => (g.rows ?? [])[2])
      .filter(Boolean)
      .sort((a: Effect, b: Effect) => {
        if (b.wins !== a.wins) return b.wins - a.wins;
        const diffA = (a.game_wins ?? 0) - (a.game_losses ?? 0);
        const diffB = (b.game_wins ?? 0) - (b.game_losses ?? 0);
        if (diffB !== diffA) return diffB - diffA;
        if ((b.game_wins ?? 0) !== (a.game_wins ?? 0)) return (b.game_wins ?? 0) - (a.game_wins ?? 0);
        return (rankMap.get(a.id) ?? 999) - (rankMap.get(b.id) ?? 999);
      });
    for (const r of thirds.slice(0, 2)) {
      advanced.add(r.id);
    }
  }
  return advanced;
}

export function filterSeriesList(series: Effect[], filter: TournamentSeriesFilter): Effect[] {
  if (filter === 'all') return series;
  if (filter === 'ready') return series.filter(isSeriesPlayable);
  if (filter === 'own') return series.filter((s: Effect) => s.team_a === 0 || s.team_b === 0);
  return series.filter(isSeriesFinished);
}

export function buildTournamentResults(
  t: Effect,
  filter: TournamentResultFilter = 'all',
): TournamentResultEntry[] {
  const playoffGames: (TournamentResultEntry & { _seq: number; _order: number | null })[] = [];
  let seq = 0;
  for (const s of t.series ?? []) {
    let aWins = 0;
    let bWins = 0;
    (s.games ?? []).forEach((game: Effect, idx: number) => {
      if (game.result?.winner === 'Y') aWins++;
      else if (game.result?.winner === 'X') bWins++;
      playoffGames.push({
        game,
        seriesId: s.id,
        stage: s.stage ?? null,
        gameIndex: idx + 1,
        seriesScore: [aWins, bWins],
        _seq: seq++,
        _order: typeof game.order === 'number' ? game.order : null,
      });
    });
  }
  if (playoffGames.some(item => item._order !== null)) {
    playoffGames.sort((a, b) => {
      const ao = a._order ?? Number.MAX_SAFE_INTEGER;
      const bo = b._order ?? Number.MAX_SAFE_INTEGER;
      return ao !== bo ? ao - bo : a._seq - b._seq;
    });
  }
  const orderedPlayoffGames: TournamentResultEntry[] = playoffGames.map(({ _seq: _s, _order: _o, ...entry }) => entry);
  const regularGames: TournamentResultEntry[] = (t.results ?? []).map((game: Effect, idx: number) => ({
    game,
    seriesId: null,
    stage: null,
    gameIndex: idx + 1,
    seriesScore: null,
  }));
  const all = [...regularGames, ...orderedPlayoffGames].reverse();
  if (filter === 'all') return all;
  if (filter === 'playoffs') return all.filter(item => item.seriesId !== null);
  if (filter === 'regular') return all.filter(item => item.seriesId === null);
  return all.filter(item => item.game.match?.a === 0 || item.game.match?.b === 0);
}
