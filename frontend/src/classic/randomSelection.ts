export interface RandomRosterOptions {
  /** Current selection to differ from when more than one combination exists. */
  current?: readonly string[];
  /** Serials to avoid first when the remaining pool is large enough (e.g. opposing team). */
  avoid?: readonly string[];
  /** Random source returning a float in [0, 1). Defaults to Math.random. */
  rng?: () => number;
}

function shuffledCopy<T>(items: readonly T[], rng: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const raw = rng();
    const clamped = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 0.999999999999) : 0;
    const j = Math.floor(clamped * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function sameSelectionSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  if (setA.size !== b.length) return false;
  return b.every(item => setA.has(item));
}

function sampleFromPool(pool: readonly string[], count: number, avoid: ReadonlySet<string>, rng: () => number): string[] {
  if (!avoid.size) {
    return shuffledCopy(pool, rng).slice(0, count);
  }
  const preferred = pool.filter(item => !avoid.has(item));
  if (preferred.length >= count) {
    return shuffledCopy(preferred, rng).slice(0, count);
  }
  const fallback = pool.filter(item => avoid.has(item));
  return [...shuffledCopy(preferred, rng), ...shuffledCopy(fallback, rng).slice(0, count - preferred.length)];
}

/**
 * Randomly selects up to `count` distinct serials strictly from `pool`.
 * - Preserves uniqueness and never selects outside `pool`.
 * - Prefers items not in `avoid` when enough preferred candidates exist.
 * - When `pool` has strictly more than `count` unique items and `current` has the
 *   same size, avoids returning the exact same unordered set as `current`.
 */
export function pickRandomRoster(
  pool: readonly string[],
  count: number,
  options: RandomRosterOptions = {},
): string[] {
  const uniquePool = Array.from(new Set(pool.filter(Boolean)));
  const targetCount = Math.min(Math.max(0, Math.floor(count)), uniquePool.length);
  if (targetCount === 0) return [];

  const rng = options.rng ?? Math.random;
  const avoid = new Set(options.avoid ?? []);
  const current = options.current ? Array.from(new Set(options.current)) : [];
  const shouldDiffer =
    current.length === targetCount &&
    uniquePool.length > targetCount &&
    current.every(item => uniquePool.includes(item));

  let picked = sampleFromPool(uniquePool, targetCount, avoid, rng);
  if (shouldDiffer && sameSelectionSet(picked, current)) {
    for (let attempt = 0; attempt < 5 && sameSelectionSet(picked, current); attempt++) {
      picked = sampleFromPool(uniquePool, targetCount, avoid, rng);
    }
    if (sameSelectionSet(picked, current)) {
      const pickedSet = new Set(picked);
      const preferredAlt = uniquePool.filter(item => !pickedSet.has(item) && !avoid.has(item));
      const fallbackAlt = uniquePool.filter(item => !pickedSet.has(item));
      const candidates = preferredAlt.length ? preferredAlt : fallbackAlt;
      if (candidates.length) {
        const replacement = shuffledCopy(candidates, rng)[0];
        const replaceIdx = Math.floor(
          Math.min(Math.max(Number.isFinite(rng()) ? rng() : 0, 0), 0.999999999999) * picked.length,
        );
        picked = [...picked.slice(0, replaceIdx), replacement, ...picked.slice(replaceIdx + 1)];
      }
    }
  }
  return picked;
}

/**
 * Randomly selects 1 unselected serial from `pool` (not already in `current`).
 * Returns null if no unselected candidates remain.
 */
export function pickRandomAddition(
  pool: readonly string[],
  current: readonly string[],
  rng: () => number = Math.random,
): string | null {
  const existing = new Set(current);
  const candidates = Array.from(new Set(pool.filter(item => Boolean(item) && !existing.has(item))));
  if (!candidates.length) return null;
  return shuffledCopy(candidates, rng)[0];
}
