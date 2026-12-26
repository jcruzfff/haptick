import type { Haptic } from './presets';

export interface DetentOptions {
  /** Number of equal intervals, e.g. 20 for marks 0 through 20. */
  steps: number;
  /** Extra travel past a boundary, as a fraction of one step. Range [0, 0.5). */
  hysteresis?: number;
  tick?: Haptic;
  /** Crossing the middle mark, including a jump past it. */
  center?: Haptic;
  /** Reaching either end takes priority over crossing the middle. */
  edge?: Haptic;
}

/** Translate a normalized position to at most one cue per update. No DOM or timers.
 * The first sample establishes the starting mark without playing anything. */
export function createDetents({
  steps, hysteresis = 0, tick = 'tick', center, edge,
}: DetentOptions) {
  if (!Number.isSafeInteger(steps) || steps < 1) {
    throw new RangeError('steps must be a positive integer');
  }
  if (!(hysteresis >= 0 && hysteresis < 0.5)) {
    throw new RangeError('hysteresis must be in [0, 0.5)');
  }
  let mark: number | null = null;
  return {
    get index() {
      return mark;
    },
    reset() {
      mark = null;
    },
    update(fraction: number): Haptic | null {
      if (!Number.isFinite(fraction)) return null;
      const position = Math.min(1, Math.max(0, fraction)) * steps;
      const previous = mark;
      if (previous === null) {
        mark = Math.round(position);
        return null;
      }
      // Shift the rounding boundary against the direction of travel.
      const offset = position > previous ? -hysteresis : hysteresis;
      const next = Math.round(position + offset);
      if (next === previous) return null;
      mark = next;
      if (edge && (next === 0 || next === steps)) return edge;
      const mid = steps / 2;
      if (center && ((previous < mid && next >= mid) || (previous > mid && next <= mid))) {
        return center;
      }
      return tick;
    },
  };
}
