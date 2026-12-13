// The browser's side of a call: microphone, screen picker, peer connections, and the servers to find a path through.

const FALLBACK = [{ urls: "stun:stun.l.google.com:19302" }];

export const browserMedia = {
  mic: (deviceId) => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) } }),
  screen: () => navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }),
  enumerate: () => navigator.mediaDevices.enumerateDevices(),
  canChooseSpeaker: () => typeof HTMLMediaElement !== "undefined" && typeof HTMLMediaElement.prototype.setSinkId === "function",
};

export const newPeer = (config) => new RTCPeerConnection(config);

/** The server adds a TURN relay when one is configured; without it, public STUN only. */
export async function fetchIceServers(room, token, fetchFn = fetch) {
  const response = await fetchFn("/api/ice", { method: "POST", body: JSON.stringify({ room, token }) });
  if (!response.ok) return FALLBACK;
  return (await response.json()).iceServers;
}
