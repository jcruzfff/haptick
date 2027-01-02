import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachDrag } from '../src/drag';
import { resetHapticEngine, setMuted } from '../src/engine';
import { PRESETS } from '../src/presets';
import { preventSwipeBack } from '../src/swipe-back';
import { attachTap } from '../src/tap';
import { SWITCH_TRACKING_ARM_MS } from '../src/ticker';

type Engine = 'switch' | 'vibrate' | 'none';

function useEngine(engine: Engine) {
  resetHapticEngine();
  window.localStorage.clear();
  window.matchMedia = vi.fn().mockReturnValue({ matches: engine !== 'none' });
  if (engine === 'vibrate') {
    Object.defineProperty(navigator, 'vibrate', { value: vi.fn(() => true), configurable: true });
  } else {
    Reflect.deleteProperty(navigator, 'vibrate');
  }
  if (engine === 'switch') {
    Object.defineProperty(HTMLInputElement.prototype, 'switch', { value: false, configurable: true });
  } else {
    Reflect.deleteProperty(HTMLInputElement.prototype, 'switch');
  }
}

const pointer = (type: string, x = 0, y = 0, pointerId = 1) =>
  new PointerEvent(type, { bubbles: true, cancelable: true, pointerId, clientX: x, clientY: y });

let now = 0;
beforeEach(() => {
  now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  document.body.innerHTML = '';
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('attachTap on iOS', () => {
  beforeEach(() => useEngine('switch'));

  it('covers the host with a hidden native switch, and removes it on detach', () => {
    const button = document.body.appendChild(document.createElement('button'));
    const detach = attachTap(button);
    const input = button.querySelector('input')!;
    expect(input.type).toBe('checkbox');
    expect(input.hasAttribute('switch')).toBe(true);
    expect(input.getAttribute('aria-hidden')).toBe('true');
    expect(input.tabIndex).toBe(-1);
    expect(input.style.opacity).toBe('0');
    expect(button.style.position).toBe('relative');
    detach();
    expect(button.querySelector('input')).toBeNull();
  });

  it.each(['submit', 'reset'])('preserves the native form %s action', action => {
    document.body.innerHTML = '<form id="f"></form><button form="f">Go</button>';
    const button = document.querySelector('button')!;
    if (action === 'reset') button.type = 'reset';
    const handler = vi.fn((event: Event) => event.preventDefault());
    button.form!.addEventListener(action, handler);
    attachTap(button);
    expect(button.querySelector('[switch]')).toBeNull();
    button.click();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('keeps native links, labels and their contents free of switches', () => {
    document.body.innerHTML = '<a href="#next"><span>Next</span></a><label><input>Save</label>';
    document.querySelectorAll<HTMLElement>('a, span, label, input').forEach(host => attachTap(host));
    expect(document.querySelector('[switch]')).toBeNull();
  });

  it.each([
    '<button popovertarget="p"><span>Menu</span></button><div id="p" popover></div>',
    '<button commandfor="d" command="show-modal"><span>Open</span></button><dialog id="d"></dialog>',
    '<details><summary><span>More</span></summary></details>',
  ])('keeps controls the browser opens itself free of switches: %s', html => {
    document.body.innerHTML = html;
    document.querySelectorAll<HTMLElement>('button, summary, span').forEach(host => attachTap(host));
    expect(document.querySelector('[switch]')).toBeNull();
  });

  it('still covers a plain button inside a summary', () => {
    document.body.innerHTML = '<details><summary>More <button>Copy</button></summary></details>';
    const detach = attachTap(document.querySelector('button')!);
    expect(document.querySelector('button > input[switch]')).not.toBeNull();
    detach();
  });

  it('still covers an explicit non-submit button in a form', () => {
    document.body.innerHTML = '<form><button type="button">Preview</button></form>';
    const button = document.querySelector('button')!;
    const detach = attachTap(button);
    expect(button.querySelector('input[switch]')).not.toBeNull();
    detach();
  });

  it('lets a tap reach the host', () => {
    const button = document.body.appendChild(document.createElement('button'));
    const onClick = vi.fn();
    button.addEventListener('click', onClick);
    attachTap(button);
    const input = button.querySelector('input')!;
    input.dispatchEvent(pointer('pointerdown', 50, 20));
    window.dispatchEvent(pointer('pointerup', 52, 21));
    input.click();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('keeps a swipe that started on the switch from activating the host', () => {
    const button = document.body.appendChild(document.createElement('button'));
    const onClick = vi.fn();
    button.addEventListener('click', onClick);
    attachTap(button);
    const input = button.querySelector('input')!;
    input.dispatchEvent(pointer('pointerdown', 50, 20));
    window.dispatchEvent(pointer('pointermove', 90, 20));
    // Parked out of reach, so the swiping finger can't flip it.
    expect(input.style.transform).toMatch(/translateX/);
    window.dispatchEvent(pointer('pointercancel', 90, 20));
    expect(input.style.transform).toBe('');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    input.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('ignores a second attach to the same element, and allows one again after detach', () => {
    const button = document.body.appendChild(document.createElement('button'));
    const detach = attachTap(button);
    attachTap(button)();
    expect(button.querySelectorAll('input')).toHaveLength(1);
    detach();
    const again = attachTap(button);
    expect(button.querySelectorAll('input')).toHaveLength(1);
    again();
  });

  it('styles switches inside a shadow root, not just the main document', () => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = host.attachShadow({ mode: 'open' });
    const button = root.appendChild(document.createElement('button'));
    attachTap(button);
    expect(button.querySelector('input')).not.toBeNull();
    const styled = (root.adoptedStyleSheets?.length ?? 0) > 0 || root.querySelector('style') !== null;
    expect(styled).toBe(true);
  });

  it('clips the switch to the rounded hit area of its host', () => {
    const button = document.body.appendChild(document.createElement('button'));
    button.style.borderRadius = '24px';
    const detach = attachTap(button);
    expect(button.querySelector('input')!.style.clipPath).toBe('inset(0 round 24px)');
    detach();
  });

  it('takes no touches while muted', () => {
    const button = document.body.appendChild(document.createElement('button'));
    attachTap(button);
    const input = button.querySelector('input')!;
    setMuted(true);
    expect(input.style.pointerEvents).toBe('none');
    setMuted(false);
    expect(input.style.pointerEvents).toBe('');
  });
});

describe('attachTap on Android', () => {
  beforeEach(() => useEngine('vibrate'));

  it('vibrates on click with the haptic pattern and adds no switch', () => {
    const button = document.body.appendChild(document.createElement('button'));
    attachTap(button, { haptic: 'success' });
    expect(button.querySelector('input')).toBeNull();
    button.click();
    expect(navigator.vibrate).toHaveBeenCalledWith(PRESETS.success.vibrate);
  });

  it('stays quiet for disabled hosts, when muted, and once detached', () => {
    const button = document.body.appendChild(document.createElement('button'));
    const detach = attachTap(button);
    button.setAttribute('aria-disabled', 'true');
    button.click();
    button.removeAttribute('aria-disabled');
    setMuted(true);
    button.click();
    setMuted(false);
    detach();
    button.click();
    expect(navigator.vibrate).not.toHaveBeenCalled();
  });
});

describe('attachTap without haptics', () => {
  it('does nothing on desktop', () => {
    useEngine('none');
    const button = document.body.appendChild(document.createElement('button'));
    attachTap(button)();
    expect(button.querySelector('input')).toBeNull();
    expect(button.style.position).toBe('');
  });
});

describe('attachDrag on iOS', () => {
  beforeEach(() => useEngine('switch'));

  it('starts on touch-down and moves the switch under the finger to play a tick once tracking arms', () => {
    const surface = document.body.appendChild(document.createElement('div'));
    const drag = attachDrag(surface);
    const input = drag.element!;
    expect(input.style.touchAction).toBe('none');
    input.dispatchEvent(pointer('pointerdown', 10, 10));
    drag.tick();
    expect(input.style.transform).toBe('');
    now += SWITCH_TRACKING_ARM_MS;
    window.dispatchEvent(pointer('pointermove', 20, 10));
    expect(input.style.transform).toBe('translateX(-10000px)');
    window.dispatchEvent(pointer('pointerup', 20, 10));
    expect(input.style.transform).toBe('');
  });

  it('recovers drag ticks on a new primary touch after a lost pointerup', () => {
    const surface = document.body.appendChild(document.createElement('div'));
    const drag = attachDrag(surface);
    const input = drag.element!;
    try {
      input.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, isPrimary: true }));
      input.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2, isPrimary: true }));
      drag.tick();
      now += SWITCH_TRACKING_ARM_MS;
      window.dispatchEvent(pointer('pointermove', 20, 10, 2));
      expect(input.style.transform).toBe('translateX(-10000px)');
      window.dispatchEvent(pointer('pointerup', 20, 10, 2));
      expect(input.style.transform).toBe('');
    } finally {
      drag.destroy();
    }
  });

  it('forwards the next primary tap once after a lost pointerup', () => {
    const surface = document.body.appendChild(document.createElement('div'));
    const button = surface.appendChild(document.createElement('button'));
    const clicked = vi.fn();
    button.addEventListener('click', clicked);
    document.elementFromPoint = vi.fn(() => button);
    const drag = attachDrag(surface, { passTaps: true });
    const input = drag.element!;
    try {
      input.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, isPrimary: true }));
      input.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2, isPrimary: true }));
      window.dispatchEvent(pointer('pointerup', 0, 0, 2));
      input.click();
      input.click();
      expect(clicked).toHaveBeenCalledTimes(1);
    } finally {
      drag.destroy();
    }
  });

  it.each(['pointermove', 'pointerup', 'pointercancel', 'pointerdown'])(
    'keeps an active drag intact on another pointer’s %s',
    (type) => {
      const drag = attachDrag(document.body.appendChild(document.createElement('div')));
      const input = drag.element!;
      try {
        input.dispatchEvent(pointer('pointerdown', 10, 10, 1));
        drag.tick();
        now += SWITCH_TRACKING_ARM_MS;
        input.dispatchEvent(pointer(type, 20, 10, 2));
        expect(input.style.transform).toBe('');
        window.dispatchEvent(pointer('pointermove', 30, 10, 1));
        expect(input.style.transform).toBe('translateX(-10000px)');
        window.dispatchEvent(pointer('pointercancel', 30, 10, 1));
        expect(input.style.transform).toBe('');
      } finally {
        drag.destroy();
      }
    },
  );

  it('returns the existing drag when a surface is attached twice', () => {
    const surface = document.body.appendChild(document.createElement('div'));
    const drag = attachDrag(surface);
    expect(attachDrag(surface)).toBe(drag);
    expect(surface.querySelectorAll('input')).toHaveLength(1);
    drag.destroy();
    expect(attachDrag(surface)).not.toBe(drag);
  });

  it('ignores ticks with no drag in progress', () => {
    const surface = document.body.appendChild(document.createElement('div'));
    const drag = attachDrag(surface);
    now += SWITCH_TRACKING_ARM_MS;
    drag.tick('burst');
    window.dispatchEvent(pointer('pointermove'));
    expect(drag.element!.style.transform).toBe('');
  });

  it("swallows WebKit's end-of-drag click unless taps pass through", () => {
    const surface = document.body.appendChild(document.createElement('div'));
    const onClick = vi.fn();
    surface.addEventListener('click', onClick);
    const drag = attachDrag(surface);
    drag.element!.click();
    expect(onClick).not.toHaveBeenCalled();
    drag.destroy();
    expect(surface.querySelector('input')).toBeNull();
  });

  it('forwards a plain tap to whatever sits under the surface', () => {
    const surface = document.body.appendChild(document.createElement('div'));
    const tile = surface.appendChild(document.createElement('button'));
    const onTile = vi.fn();
    tile.addEventListener('click', onTile);
    const drag = attachDrag(surface, { passTaps: true });
    document.elementFromPoint = vi.fn(() => tile);
    drag.element!.dispatchEvent(pointer('pointerdown', 30, 30));
    window.dispatchEvent(pointer('pointerup', 31, 30));
    drag.element!.click();
    expect(onTile).toHaveBeenCalledTimes(1);

    drag.element!.dispatchEvent(pointer('pointerdown', 30, 30));
    window.dispatchEvent(pointer('pointermove', 90, 30));
    window.dispatchEvent(pointer('pointerup', 90, 30));
    drag.element!.click();
    expect(onTile).toHaveBeenCalledTimes(1);
  });
});

describe('attachDrag on Android', () => {
  it('vibrates each tick right away', () => {
    useEngine('vibrate');
    const drag = attachDrag(document.body.appendChild(document.createElement('div')));
    expect(drag.element).toBeNull();
    drag.tick('burst');
    drag.tick();
    expect(navigator.vibrate).toHaveBeenNthCalledWith(1, PRESETS.burst.vibrate);
    expect(navigator.vibrate).toHaveBeenNthCalledWith(2, PRESETS.tick.vibrate);
  });
});

describe('preventSwipeBack', () => {
  const touch = (type: string) => new Event(type, { bubbles: true, cancelable: true });

  it('cancels only the first moves of each touch, never the touchstart', () => {
    const el = document.body.appendChild(document.createElement('div'));
    preventSwipeBack(el);
    const start = touch('touchstart');
    el.dispatchEvent(start);
    expect(start.defaultPrevented).toBe(false);
    const moves = Array.from({ length: 5 }, () => {
      const move = touch('touchmove');
      el.dispatchEvent(move);
      return move.defaultPrevented;
    });
    expect(moves).toEqual([true, true, true, false, false]);
    el.dispatchEvent(touch('touchstart'));
    const next = touch('touchmove');
    el.dispatchEvent(next);
    expect(next.defaultPrevented).toBe(true);
  });
});

describe('drag interruptions', () => {
  beforeEach(() => useEngine('switch'));

  it.each(['blur', 'pagehide', 'visibilitychange', 'mute'])('ends a burst on %s and recovers', reason => {
    const drag = attachDrag(document.body.appendChild(document.createElement('div')));
    const input = drag.element!;
    try {
      input.dispatchEvent(pointer('pointerdown'));
      now += SWITCH_TRACKING_ARM_MS;
      drag.tick('burst');
      expect(input.style.transform).not.toBe('');
      if (reason === 'mute') {
        setMuted(true);
        expect(input.disabled).toBe(true);
        setMuted(false);
        expect(input.disabled).toBe(false);
      } else if (reason === 'visibilitychange') {
        const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        document.dispatchEvent(new Event(reason));
        hidden.mockRestore();
      } else window.dispatchEvent(new Event(reason));
      window.dispatchEvent(pointer('pointermove'));
      window.dispatchEvent(pointer('pointermove'));
      expect(input.style.transform).toBe('');
      input.dispatchEvent(pointer('pointerdown', 0, 0, 2));
      now += SWITCH_TRACKING_ARM_MS;
      drag.tick();
      expect(input.style.transform).not.toBe('');
    } finally {
      drag.destroy();
    }
  });

  it('does not forward a click after an interrupted touch', () => {
    const surface = document.body.appendChild(document.createElement('div'));
    const button = surface.appendChild(document.createElement('button'));
    const clicked = vi.fn();
    button.addEventListener('click', clicked);
    document.elementFromPoint = vi.fn(() => button);
    const drag = attachDrag(surface, { passTaps: true });
    drag.element!.dispatchEvent(pointer('pointerdown'));
    window.dispatchEvent(new Event('blur'));
    drag.element!.click();
    expect(clicked).not.toHaveBeenCalled();
    drag.destroy();
  });

  it.each(['switch', 'vibrate'] as const)('a stale %s handle cannot affect a later attachment', engine => {
    useEngine(engine);
    const surface = document.body.appendChild(document.createElement('div'));
    const first = attachDrag(surface);
    first.destroy();
    const second = attachDrag(surface);
    first.destroy();
    first.begin();
    now += SWITCH_TRACKING_ARM_MS;
    first.tick();
    if (engine === 'vibrate') expect(navigator.vibrate).not.toHaveBeenCalled();
    else expect(first.element!.style.transform).toBe('');
    expect(attachDrag(surface)).toBe(second);
    second.destroy();
  });
});

it.each(['switch', 'vibrate'] as const)('detaching a stale %s tap does not enable duplicates', engine => {
  useEngine(engine);
  const button = document.body.appendChild(document.createElement('button'));
  const old = attachTap(button);
  old();
  const current = attachTap(button);
  old();
  const duplicate = attachTap(button);
  if (engine === 'switch') expect(button.querySelectorAll('[switch]')).toHaveLength(1);
  else {
    button.click();
    expect(navigator.vibrate).toHaveBeenCalledTimes(1);
  }
  duplicate();
  current();
});

describe('passTaps ownership', () => {
  beforeEach(() => useEngine('switch'));
  it('requires one completed touch for each forwarded tap', () => {
    const surface = document.body.appendChild(document.createElement('div'));
    const button = surface.appendChild(document.createElement('button'));
    const clicked = vi.fn();
    button.addEventListener('click', clicked);
    document.elementFromPoint = vi.fn(() => button);
    const drag = attachDrag(surface, { passTaps: true });
    const input = drag.element!;
    try {
      input.click();
      expect(clicked).not.toHaveBeenCalled();
      input.dispatchEvent(pointer('pointerdown', 10, 10));
      input.dispatchEvent(pointer('pointerdown', 20, 20, 2));
      input.dispatchEvent(pointer('pointerup', 20, 20, 2));
      input.click();
      input.dispatchEvent(pointer('pointerup', 10, 10));
      input.click();
      expect(clicked).not.toHaveBeenCalled();
      input.dispatchEvent(pointer('pointerdown', 10, 10));
      input.dispatchEvent(pointer('pointerup', 10, 10));
      input.click();
      input.click();
      expect(clicked).toHaveBeenCalledTimes(1);
    } finally {
      drag.destroy();
    }
  });
});
