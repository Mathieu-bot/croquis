// A live room: the other people on one shared drawing, now. Adapter: src/adapters/room-client.js.
// Only sealed bytes cross it (F6).

/**
 * @typedef {object} RoomHandlers
 * @property {(id: string, peers: string[]) => void} welcome   entered (again after each reconnection)
 * @property {(id: string) => void} join
 * @property {(id: string) => void} leave
 * @property {(bytes: Uint8Array) => void} message
 * @property {() => void} [down]   the connection dropped; it is being retried
 *
 * @typedef {{ send: (bytes: Uint8Array) => void, close: () => void }} Channel
 *   `send` drops the message while not connected: the next welcome starts over from the whole drawing.
 *
 * @typedef {object} Rooms
 * @property {(space: { id: string, writeToken?: string }, handlers: RoomHandlers) => Channel} open
 */
export {};
