// POST /api/ice { room, token }: the servers a call may use to find a path between two browsers.
// Public STUN always; a TURN relay too when one is configured (TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL),
// which only people holding a live room's pass can read.
import { reply, sameOrigin } from "../_lib/http.js";
import { verifyRoom } from "../../live/token.js";

const STUN = { urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] };

export async function onRequestPost({ request, env }, now = Date.now()) {
  if (!sameOrigin(request)) return reply(403, { error: "forbidden_origin" });
  const { room, token } = await request.json().catch(() => ({}));
  if (!env.LIVE_SECRET) return reply(503, { error: "server_not_configured" });
  if (!(await verifyRoom(env.LIVE_SECRET, room, token, now))) return reply(401, { error: "bad_pass" });
  const urls = String(env.TURN_URLS ?? "").split(",").map((u) => u.trim()).filter((u) => /^turns?:/.test(u));
  const relay = urls.length && env.TURN_USERNAME && env.TURN_CREDENTIAL ? [{ urls, username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL }] : [];
  return reply(200, { iceServers: [STUN, ...relay] });
}
