import { describe, expect, it } from 'vitest';
import { createDetents } from '../src';

describe('slider detents', () => {
  it('starts silently, clamps overshoot and never repeats a held end stop', () => {
    const marks = createDetents({ steps: 10, edge: 'burst' });
    expect(marks.index).toBeNull();
    expect(marks.update(-0.5)).toBeNull();
    expect(marks.index).toBe(0);
    expect(marks.update(1.1)).toBe('burst');
    expect(marks.index).toBe(10);
    expect(marks.update(2)).toBeNull();
    expect(marks.update(0.91)).toBe('tick');
    expect(marks.update(-1)).toBe('burst');
  });

  it('suppresses boundary jitter in both directions and keeps the display in sync', () => {
    const marks = createDetents({ steps: 10, hysteresis: 0.1 });
    marks.update(0.4);
    for (const v of [0.449, 0.451, 0.448, 0.455]) expect(marks.update(v)).toBeNull();
    expect(marks.index).toBe(4);
    expect(marks.update(0.462)).toBe('tick');
    expect(marks.index).toBe(5);
    for (const v of [0.451, 0.449, 0.445]) expect(marks.update(v)).toBeNull();
    expect(marks.update(0.435)).toBe('tick');
    expect(marks.index).toBe(4);
  });

  it('collapses skips, prioritizes edges, and avoids a second center cue on exit', () => {
    const marks = createDetents({ steps: 20, center: 'heavy', edge: 'burst' });
    expect([0, 0.8, 0.3, 0.5, 0.55, 0, 1].map(marks.update))
      .toEqual([null, 'heavy', 'heavy', 'heavy', 'tick', 'burst', 'burst']);
  });

  it('accepts custom cues and detects center crossings with odd step counts', () => {
    const custom = { vibrate: [15, 20, 15], iosTicks: 2 };
    const marks = createDetents({ steps: 3, center: custom, tick: 'selection' });
    marks.update(0.25);
    expect(marks.update(0.75)).toBe(custom);
    expect(marks.update(1)).toBe('selection');
  });

  it('ignores non-finite input and discards history on reset', () => {
    const marks = createDetents({ steps: 4 });
    marks.update(0);
    marks.update(NaN);
    marks.update(Infinity);
    expect(marks.index).toBe(0);
    expect(marks.update(0.125)).toBe('tick');
    marks.reset();
    expect(marks.index).toBeNull();
    expect(marks.update(1)).toBeNull();
  });

  it('rejects invalid scales and dead bands', () => {
    for (const steps of [0, -1, 2.5, NaN, Infinity]) expect(() => createDetents({ steps })).toThrow(RangeError);
    for (const hysteresis of [-1, 0.5, NaN]) {
      expect(() => createDetents({ steps: 5, hysteresis })).toThrow(RangeError);
    }
  });
});
