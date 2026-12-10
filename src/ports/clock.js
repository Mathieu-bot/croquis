// The clock port: time and timers, so the app can be tested with a fake clock.

/**
 * @typedef {object} Clock
 * @property {() => Date} now
 * @property {(run: () => void, ms: number) => unknown} setTimeout
 * @property {(timer: unknown) => void} clearTimeout
 */

export const systemClock = {
  now: () => new Date(),
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (timer) => clearTimeout(timer),
};
