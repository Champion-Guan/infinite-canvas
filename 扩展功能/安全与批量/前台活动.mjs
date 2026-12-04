const quietMs = 250;
const inputEvents = ['pointerdown', 'pointerup', 'pointercancel', 'wheel', 'keydown', 'input', 'compositionstart', 'compositionend', 'blur'];

export function createForegroundActivity(now = () => performance.now()) {
  const pointers = new Set();
  let lastInput = -Infinity, composing = false;
  let target;
  const activity = event => {
    if (event.type === 'blur' && event.target !== target) return;
    if (event.type === 'pointerdown') pointers.add(event.pointerId);
    if (event.type === 'pointerup' || event.type === 'pointercancel') pointers.delete(event.pointerId);
    if (event.type === 'compositionstart') composing = true;
    if (event.type === 'compositionend' || event.type === 'blur') composing = false;
    if (event.type === 'blur') pointers.clear();
    lastInput = now();
  };
  return {
    observe(surface = globalThis.window) {
      if (target || !surface) return;
      target = surface;
      for (const type of inputEvents) surface.addEventListener(type, activity, { capture: true, passive: true });
    },
    busyFor() {
      const scheduling = target?.navigator?.scheduling;
      if (pointers.size || composing || scheduling?.isInputPending?.({ includeContinuous: true })) return quietMs;
      return Math.max(0, quietMs - (now() - lastInput));
    },
    reset() {
      pointers.clear();
      composing = false;
      lastInput = -Infinity;
    },
  };
}

export const foregroundActivity = createForegroundActivity();

export function waitForForegroundIdle() {
  foregroundActivity.observe();
  const remaining = foregroundActivity.busyFor();
  if (!remaining) return;
  return new Promise(resolve => {
    function check() {
      const delay = foregroundActivity.busyFor();
      if (delay) setTimeout(check, delay);
      else resolve();
    }
    setTimeout(check, remaining);
  });
}

export function backgroundDeviceSlots(maximum, device = globalThis.window?.navigator) {
  const cores = device?.hardwareConcurrency || 4;
  const memory = device?.deviceMemory;
  return Math.max(1, Math.min(maximum, Math.floor(cores / 2), memory ? Math.floor(memory / 2) : maximum));
}
