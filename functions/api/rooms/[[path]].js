// /api/rooms/<space>: checks the pass, then hands the connection to that drawing's Durable Object.
// The binding ROOMS comes from the Worker in rooms/. Without it, people still edit together, merged at each save.
import { refuseEntry } from "../../_lib/room.js";
import { reply } from "../../_lib/http.js";

export async function onRequest({ request, env }) {
  const refusal = await refuseEntry(request, env);
  if (refusal) return refusal;
  if (!env.ROOMS) return reply(503, { error: "server_not_configured" });
  const room = new URL(request.url).pathname.split("/")[3];
  return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request);
}
