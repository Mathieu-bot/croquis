// The storage port: what the app needs from wherever the drawings live (docs/03-data-safety.md, "The storage contract").
// Adapters: src/adapters/github-storage.js; tests/fakes/fake-storage.js for the tests.

/** The user's session was refused (expired or revoked): sign in again, then retry. */
export class AuthError extends Error {}

/** The file changed since the version the write was based on: nothing was written. */
export class ConflictError extends Error {}

/**
 * @typedef {{ path: string, type: "blob" | "tree", sha: string }} Entry
 *   `sha` is the storage's version id of that path (a git blob sha on GitHub).
 * @typedef {{ commit: string, tree: string }} Base   The state a listing was taken from.
 * @typedef {{ id: string, path: string, date: Date }} Version   A past state of a drawing, under the name it had.
 * @typedef {{ path: string, date: Date, parent: string }} Deletion   A deleted drawing or folder; `parent` is the
 *   state just before.
 * @typedef {{ path: string, sha: string | null }} Change   `sha: null` deletes the path.
 *
 * @typedef {object} Storage
 * @property {() => Promise<{ entries: Entry[], base: Base, complete: boolean }>} list
 *   Every file and folder. `complete` is false when the storage could not list everything.
 * @property {(paths: string[]) => Promise<Map<string, Date>>} lastModified
 *   Last change date of each path; paths with no known date are absent.
 * @property {(sha: string) => Promise<string>} read   Content of one listed version.
 * @property {(path: string, text: string, expected: string | undefined, message?: string) => Promise<string>} write
 *   Writes only if the path's current version is `expected` (undefined: the path must not exist).
 *   Returns the new version; throws ConflictError otherwise and changes nothing.
 * @property {(changes: Change[], base: Base, message: string) => Promise<void>} apply
 *   Applies every change or none, and only if the storage has not changed since `base` (else ConflictError).
 * @property {(path: string) => Promise<Version[]>} history   Versions of a drawing, newest first, through moves.
 * @property {(version: Version) => Promise<string>} readAt   Content of one past version.
 * @property {() => Promise<Deletion[]>} deletions   What was deleted, newest first.
 * @property {(commit: string, path: string) => Promise<Change[]>} filesAt   The files a path held in a past state.
 */
