// The drafts port: edits the storage does not hold yet, kept on this device (F5, docs/03-data-safety.md).
// Adapters: src/adapters/indexeddb-drafts.js; tests/fakes/fake-drafts.js for the tests.

/**
 * @typedef {{ id: string, path: string, sha: string | undefined, json: string, at: Date }} Draft
 *   `sha` is the stored version the edits are based on (undefined: the drawing is new).
 *
 * @typedef {object} Drafts   Every method works on the drawings repository in use.
 * @property {(path: string, sha: string | undefined, json: string) => Promise<void>} put   this tab's draft of a drawing
 * @property {(path: string) => Promise<void>} remove   drops this tab's draft of a drawing
 * @property {() => Promise<Draft[]>} orphans   drafts left by tabs that are gone
 * @property {(id: string) => Promise<void>} discard   drops one orphan, once the storage holds it
 */
export {};
