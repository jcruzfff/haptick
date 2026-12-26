import { resolveHaptic, type Haptic } from './presets';

/** How this device can produce haptics:
 *  - `vibrate`: the Vibration API (Android Chrome, Edge, Samsung Internet).
 *  - `switch`: iOS Safari. Only a real touch on a native switch ticks, so
 *    haptics come from `attachTap` / `attachDrag` under the finger.
 *  - `none`: desktop, Firefox Android, server rendering. */
export type HapticEngine = 'vibrate' | 'switch' | 'none';

const MUTED_KEY = 'haptick:muted';

let engine: HapticEngine | null = null;
let muted: boolean | null = null;
const muteListeners = new Set<(muted: boolean) => void>();

function supportsSwitchControl(): boolean {
  if (typeof HTMLInputElement === 'undefined') return false;
  if ('switch' in HTMLInputElement.prototype) return true;
  // Older WebKit without the reflected IDL attribute still renders switches
  // from iOS 17.4; the UA check covers iPhone and touch iPadOS.
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /MacIntel/.test(navigator.platform))
  );
}

function hasCoarsePointer(): boolean {
  try {
    return window.matchMedia('(any-pointer: coarse)').matches;
  } catch {
    return false;
  }
}

/** The device's haptic engine, detected once and cached. */
export function hapticEngine(): HapticEngine {
  if (engine) return engine;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return 'none';
  if (!hasCoarsePointer()) engine = 'none';
  else if (typeof navigator.vibrate === 'function') engine = 'vibrate';
  else if (supportsSwitchControl()) engine = 'switch';
  else engine = 'none';
  return engine;
}

/** Testing hook: forget the cached engine (and mute state) so the next call
 *  detects again. */
export function resetHapticEngine(): void {
  clearPlayback();
  if (typeof window !== 'undefined') window.removeEventListener('storage', syncMuted);
  engine = null;
  muted = null;
}

function readMuted(): boolean {
  try {
    return window.localStorage.getItem(MUTED_KEY) === '1';
  } catch {
    return false;
  }
}

function syncMuted(event: StorageEvent): void {
  if (event.key !== MUTED_KEY && event.key !== null) return;
  const next = readMuted();
  if (next !== muted) notifyMuted((muted = next));
}

/** Whether the user turned haptics off. Persisted in localStorage and kept
 *  in sync across tabs. */
export function isMuted(): boolean {
  if (muted === null) {
    if (typeof window === 'undefined') return false;
    muted = readMuted();
    window.addEventListener('storage', syncMuted);
  }
  return muted;
}

export function setMuted(next: boolean): void {
  if (isMuted() === next) return;
  muted = next;
  try {
    if (next) window.localStorage.setItem(MUTED_KEY, '1');
    else window.localStorage.removeItem(MUTED_KEY);
  } catch {
    /* storage blocked: the cached value still applies to this tab */
  }
  notifyMuted(next);
}

/** Called whenever the mute setting changes, in this tab or another. */
export function onMutedChange(listener: (muted: boolean) => void): () => void {
  muteListeners.add(listener);
  return () => muteListeners.delete(listener);
}

function notifyMuted(value: boolean): void {
  if (value) cancelVibration();
  for (const listener of muteListeners) listener(value);
}

// Negative durations wrap to large unsigned integers at the browser boundary.
function validDuration(ms: number): boolean {
  return Number.isFinite(ms) && ms >= 0;
}

// Only the latest accepted request owns the browser's single vibration channel.
// Ordinary ticks need no timers or abort listeners.
let playingUntil = 0;
let removeAbort: (() => void) | undefined;

function clearPlayback(): void {
  removeAbort?.();
  removeAbort = undefined;
  playingUntil = 0;
}

/** Stop the current Haptick vibration. Safe on platforms without vibration. */
export function cancelVibration(): void {
  const until = playingUntil;
  clearPlayback();
  if (!until || performance.now() >= until) return;
  try {
    navigator.vibrate(0);
  } catch {
    /* The browser can refuse cancellation. */
  }
}

/** Vibrates on Android. A no-op on iOS, where a tick needs a switch under the
 *  finger, and wherever haptics are unsupported or muted. Use it for
 *  feedback that arrives without a touch, like a server confirming an order. */
export function vibrate(haptic: Haptic, options?: { signal?: AbortSignal }): void {
  const signal = options?.signal;
  if (signal?.aborted || hapticEngine() !== 'vibrate' || isMuted()) return;
  try {
    const pattern = resolveHaptic(haptic).vibrate;
    let duration = 0;
    if (typeof pattern === 'number') {
      if (!validDuration(pattern)) return;
      duration = pattern;
    } else {
      for (let i = 0; i < pattern.length; i++) {
        if (!validDuration(pattern[i])) return;
        // A trailing pause does not extend playback.
        if (i % 2 === 0 || i < pattern.length - 1) duration += pattern[i];
      }
    }
    if (!navigator.vibrate(pattern as number | number[])) return;
    clearPlayback();
    if (!duration) return;
    playingUntil = performance.now() + duration;
    if (signal) {
      signal.addEventListener('abort', cancelVibration, { once: true });
      const timer = window.setTimeout(clearPlayback, duration);
      removeAbort = () => {
        window.clearTimeout(timer);
        signal.removeEventListener('abort', cancelVibration);
      };
    }
  } catch {
    /* blocked before the first user activation: haptics are purely additive */
  }
}
