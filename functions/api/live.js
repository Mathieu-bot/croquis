// POST /api/live: a signed-in account opens a live room; the relay (live/worker.js) checks its pass.
import { reply, sameOrigin } from "../_lib/http.js";
import { readTicket } from "../_lib/ticket.js";
import { ensureSchema, allow } from "../_lib/db.js";
import { signRoom } from "../../live/token.js";

const ROOMS_A_DAY = 30;

export async function onRequestPost({ request, env }, now = Date.now()) {
  if (!sameOrigin(request)) return reply(403, { error: "forbidden_origin" });
  if (!env.DB || !env.LIVE_SECRET || !env.TICKET_SECRET) return reply(503, { error: "server_not_configured" });
  const user = await readTicket(env.TICKET_SECRET, request.headers.get("X-Skizz-Ticket"), now);
  if (!user) return reply(401, { error: "sign_in_required" });
  await ensureSchema(env.DB);
  if (!(await allow(env.DB, `live${user.id}`, ROOMS_A_DAY, now, 24 * 60 * 60 * 1000))) return reply(429, { error: "too_many_rooms" });
  const room = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  return reply(201, { room, token: await signRoom(env.LIVE_SECRET, room, now) });
}
