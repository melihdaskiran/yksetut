if (typeof window !== 'undefined' && typeof ResizeObserver === 'undefined') {
  // jsdom has no element layout to observe.
  class JsdomResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    writable: true,
    value: JsdomResizeObserver,
  });
}
