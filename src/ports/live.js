// What drawing together needs from a relay. Adapter: src/adapters/live-socket.js.

/**
 * @typedef {{ type: "welcome", you: string, peers: string[] } | { type: "join" | "leave", id: string }
 *   | { type: "msg", from: string, bytes: Uint8Array } | { type: "offline" } | { type: "closed", reason: string }} LiveEvent
 * `welcome.peers` are the others in the room, oldest first.
 *
 * @typedef {object} Live
 * @property {boolean} available   false until a relay is deployed
 * @property {(room: string, token: string, onEvent: (event: LiveEvent) => void, channel?: "call") => { send: (to: string | null, bytes: Uint8Array) => void, close: () => void }} join
 *   `channel`: another room beside the drawing's, opened by the same pass
 */
export {};
