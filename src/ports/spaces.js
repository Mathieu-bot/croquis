// Our server's encrypted spaces (D3): a share link or a shared folder. Only sealed bytes cross this port (F6).
// Adapter: src/adapters/server-client.js. A stale write throws ConflictError (src/ports/storage.js).

/**
 * @typedef {object} SpaceMeta
 * @property {"share"|"folder"} kind
 * @property {"read"|"edit"} mode
 * @property {"off"|"anyone"|"signed-in"} comments
 * @property {number} epoch   how many times the key was changed, plus one
 * @property {boolean} owner  whether the caller owns it
 * @property {{ docId: string, version: number, deleted: boolean, epoch: number }[]} docs
 * @property {{ id: number, login: string, publicKey: string, proof: string }[]} [members]   folders only
 * @property {{ epoch: number, keyProof: string, wrappedKey: string | null }[]} [rotations]
 *   to a member, every key change: its proof by the key before, and the new key wrapped for that member
 *
 * @typedef {{ writeToken?: string, epoch?: number }} WriteRights
 *
 * @typedef {object} Spaces
 * @property {() => Promise<{ id: number, login: string }>} me   the signed-in account, as our server knows it
 * @property {(options: { kind: string, mode: string, comments: string, writeToken?: string, inviteToken?: string }) => Promise<string>} create
 * @property {(id: string) => Promise<SpaceMeta>} describe
 * @property {(id: string, patch: object) => Promise<void>} update
 * @property {(id: string) => Promise<void>} destroy
 * @property {(id: string, writeToken?: string) => Promise<string>} roomPass   lets a writer into the live room
 * @property {(id: string, docId: string, known?: number) => Promise<{ version: number, epoch: number, bytes: Uint8Array } | null>} readDoc
 *   null when the document is still at version `known`.
 * @property {(id: string, docId: string, bytes: Uint8Array, expected: number | null, rights?: WriteRights) => Promise<number>} writeDoc
 *   `expected: null` creates. Returns the new version.
 * @property {(id: string, docId: string, expected: number, rights?: WriteRights) => Promise<number>} removeDoc
 * @property {(id: string) => Promise<{ id: string, parentId: string|null, login: string|null, resolved: boolean, created: number, data: Uint8Array }[]>} comments
 * @property {(id: string, commentId: string, bytes: Uint8Array, parentId?: string) => Promise<void>} addComment
 * @property {(id: string, commentId: string, resolved: boolean) => Promise<void>} resolveComment
 * @property {(id: string, inviteToken: string, publicKey: string, proof: string) => Promise<void>} join
 * @property {(id: string, userId: number) => Promise<void>} removeMember
 */
export {};
