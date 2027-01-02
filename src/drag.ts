import { hapticEngine, isMuted, vibrate } from './engine';
import { resolveHaptic, type Haptic } from './presets';
import {
  createSwitch,
  forwardTap,
  injectSheet,
  isRtl,
  on,
  onInterrupt,
  park,
  removeSwitch,
  viewOf,
  watchTouch,
} from './switch';
import { TapGuard } from './tap-guard';
import { SwitchDragTicker, type SwitchDragStep } from './ticker';

export interface DragOptions {
  /** Replay plain taps onto whatever sits under the surface (tiles, buttons);
   *  otherwise the switch swallows every click it gets. */
  passTaps?: boolean;
  /** z-index over the surface's own stacked children. Default 2. */
  zIndex?: number;
  /** Take touches even inside a `pointer-events: none` host. */
  catchTouches?: boolean;
  /** Finger moves between the ticks of a burst. Default 2. */
  moveGap?: number;
  /** Start tracking when a touch lands on the surface. Default true; turn
   *  it off to call `begin()` yourself. */
  autoBegin?: boolean;
  /** Show the hidden switch, to watch its thumb flip. */
  debug?: boolean;
}

export interface HapticDrag {
  /** The iOS switch, or null on engines that don't need one. */
  readonly element: HTMLInputElement | null;
  /** Start a drag. Called for you on touch-down unless `autoBegin` is off. */
  begin(): void;
  /** Play a haptic mid-drag. Android vibrates now; iOS plays it on the
   *  finger's next movement (heavier presets as a quick burst). */
  tick(haptic?: Haptic): void;
  /** End the drag. Also happens by itself when the finger lifts. */
  end(): void;
  /** Remove the haptics from the surface. */
  destroy(): void;
}

// Attaching twice returns the drag already on the surface.
const attached = new WeakMap<HTMLElement, HapticDrag>();

/** Drag haptics for a slider, carousel, scrubber or swipe surface: call
 *  `tick()` from your own move handler whenever something happens (a step,
 *  a snap point, the end of the track).
 *
 *  On iOS the touch must start on the surface's switch, which covers it, so
 *  WebKit tracks the drag; moving that switch under the finger is what makes
 *  each tick. Pointer events still bubble to the surface as usual. */
export function attachDrag(
  surface: HTMLElement,
  {
    passTaps = false,
    zIndex,
    catchTouches = false,
    moveGap,
    autoBegin = true,
    debug = false,
  }: DragOptions = {},
): HapticDrag {
  const existing = attached.get(surface);
  if (existing) return existing;
  let destroyed = false;
  if (hapticEngine() !== 'switch') {
    const handle: HapticDrag = {
      element: null,
      begin: () => undefined,
      tick(haptic = 'tick') {
        if (!destroyed) vibrate(haptic);
      },
      end: () => undefined,
      destroy() {
        if (destroyed) return;
        destroyed = true;
        attached.delete(surface);
      },
    };
    attached.set(surface, handle);
    return handle;
  }

  const input = createSwitch(surface, { drag: true, zIndex, catchTouches, debug });
  const view = viewOf(input);
  let ticker: SwitchDragTicker | null = null;
  let unbindDrag: (() => void) | null = null;

  const leapfrog = (step: SwitchDragStep) => {
    if (step.kind !== 'none') park(input, step.placement);
  };
  const end = () => {
    unbindDrag?.();
    unbindDrag = null;
    ticker?.end();
    ticker = null;
    input.style.transform = '';
  };
  const start = (pointerId?: number) => {
    end();
    if (destroyed || isMuted()) return;
    const t = new SwitchDragTicker({ rtl: isRtl(input), moveGap });
    t.begin(performance.now(), input.checked);
    ticker = t;
    // Manual begin() has no initiating event and retains its existing behavior.
    const owns = (e: PointerEvent) => pointerId === undefined || e.pointerId === pointerId;
    const finish = (e: PointerEvent) => {
      if (owns(e)) end();
    };
    const unbinds = [
      onInterrupt(view, end),
      // Capture phase, so surfaces that stop propagation still count moves,
      // and before the surface's own handlers so their ticks join this move.
      on<PointerEvent>(
        view,
        'pointermove',
        (e) => {
          if (owns(e)) leapfrog(t.move(performance.now()));
        },
        { capture: true, passive: true },
      ),
      // End on the lift too, so a surface that misses its own pointerup
      // can't leave the switch parked out of reach.
      on(view, 'pointerup', finish, { capture: true }),
      on(view, 'pointercancel', finish, { capture: true }),
    ];
    unbindDrag = () => unbinds.forEach((unbind) => unbind());
  };

  const guard = new TapGuard();
  const last = { x: 0, y: 0 };
  let pendingTap = false;
  let unwatch: (() => void) | null = null;
  const finishTap = () => {
    unwatch?.();
    unwatch = null;
  };

  const unbinds = [
    on<PointerEvent>(input, 'pointerdown', (e) => {
      // A new primary touch recovers from a missed pointerup or pointercancel.
      if (e.isPrimary) {
        finishTap();
        if (autoBegin) end();
      }
      if (unwatch) {
        // Two fingers on the same switch cannot identify one tap target.
        pendingTap = false;
        guard.cancel();
        return;
      }
      if (autoBegin) {
        if (ticker) return;
        start(e.pointerId);
      }
      if (!passTaps) return;
      pendingTap = true;
      guard.down(e.clientX, e.clientY);
      last.x = e.clientX;
      last.y = e.clientY;
      unwatch = watchTouch(view, guard, e.pointerId, () => undefined, finishTap, (x, y) => {
        last.x = x;
        last.y = y;
      });
    }),
    // WebKit clicks the switch at the end of every drag that started on it;
    // the surface's ancestors must not read that as a tap.
    on<MouseEvent>(input, 'click', (e) => {
      e.stopPropagation();
      if (!pendingTap) return;
      pendingTap = false;
      if (!unwatch && guard.acceptClick()) forwardTap(input, last.x, last.y);
    }),
  ];
  surface.appendChild(input);
  injectSheet(input);

  const drag: HapticDrag = {
    element: input,
    begin: () => start(),
    tick(haptic = 'tick') {
      if (ticker) leapfrog(ticker.request(performance.now(), resolveHaptic(haptic).iosTicks));
    },
    end,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      end();
      finishTap();
      unbinds.forEach((unbind) => unbind());
      removeSwitch(input);
      attached.delete(surface);
    },
  };
  attached.set(surface, drag);
  return drag;
}
