// What a room's relay allows and where a message goes. Pure: the relay never reads what it carries.
export const ROOM = { peers: 20, bytes: 1024 * 1024, perSecond: 100, id: 8 };

export const admit = (count) => count < ROOM.peers;

/**
 * A frame from a client is `[to: 8 ASCII bytes, or zeros for everyone][sealed bytes]`; it leaves as
 * `[from: 8 bytes][sealed bytes]`.
 * @returns {{ close: number } | { times: number[], sends: { to: string, bytes: Uint8Array }[] }}
 */
export function relay({ from, data, peers, times, now }) {
  if (!(data instanceof ArrayBuffer)) return { times, sends: [] }; // only the relay speaks in text
  if (data.byteLength > ROOM.bytes) return { close: 1009 };
  const recent = [...times.filter((at) => now - at < 1000), now];
  if (recent.length > ROOM.perSecond) return { close: 1008 };
  if (data.byteLength <= ROOM.id) return { times: recent, sends: [] };
  const bytes = new Uint8Array(data.slice(0));
  const to = bytes[0] ? new TextDecoder().decode(bytes.subarray(0, ROOM.id)) : null;
  bytes.set(new TextEncoder().encode(from));
  const targets = peers.filter((id) => id !== from && (to === null || id === to));
  return { times: recent, sends: targets.map((id) => ({ to: id, bytes })) };
}
