// Deliver the first update immediately and keep only the newest waiting update.
export function createOverlayThrottle<T>(interval: number, deliver: (value: T) => void) {
  let lastDelivery = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let latest: T;

  function flush() {
    timer = undefined;
    lastDelivery = performance.now();
    deliver(latest);
  }

  return {
    push(value: T) {
      latest = value;
      if (timer !== undefined) return;
      const remaining = interval - (performance.now() - lastDelivery);
      if (remaining <= 0) flush();
      else timer = setTimeout(flush, Math.ceil(remaining));
    },
    reset() {
      clearTimeout(timer);
      timer = undefined;
      lastDelivery = -Infinity;
    },
  };
}
