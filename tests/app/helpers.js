// Test doubles for the app layer: a manual clock, an editor that holds a text scene, and a wired engine.
import { createSyncEngine } from "../../src/app/sync-engine.js";

export function createManualClock(start = new Date(2026, 11, 10, 9, 0, 0)) {
  let now = start.getTime();
  let timers = [];
  let nextId = 0;
  return {
    now: () => new Date(now),
    setTimeout(run, ms) {
      timers.push({ id: ++nextId, at: now + ms, run });
      return nextId;
    },
    clearTimeout(id) {
      timers = timers.filter((t) => t.id !== id);
    },
    /** Timers waiting to fire. */
    pending: () => timers.length,
    /** Moves time forward and runs every timer that falls due, in order. */
    advance(ms) {
      const until = now + ms;
      for (;;) {
        const due = timers.filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers = timers.filter((t) => t !== due);
        now = due.at;
        due.run();
      }
      now = until;
    },
  };
}

// The editor's drawing is a plain string; each edit changes it and reports a new fingerprint.
export function createTextEditor(initial) {
  let scene = initial;
  let edits = 0;
  return {
    mounted: true,
    serialize: () => scene,
    emptyDrawing: () => "{}",
    get scene() {
      return scene;
    },
    edit() {
      scene = `${initial} + edit ${++edits}`;
      return `fingerprint ${edits}`;
    },
  };
}

export function createTestEngine({ storage, clock, editor, drafts }) {
  const statuses = [];
  const errors = [];
  const engine = createSyncEngine({
    storage,
    clock,
    editor,
    drafts,
    onStatus: (state, message) => statuses.push({ state, message }),
    onSaved: () => {},
    onRetarget: () => {},
    onError: (err) => errors.push(err),
  });
  /** Waits until every queued storage operation has finished. */
  const settle = () => engine.exclusive(() => {});
  return { engine, statuses, errors, settle, lastStatus: () => statuses.at(-1)?.state };
}
