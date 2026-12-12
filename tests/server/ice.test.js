import { test } from "node:test";
import assert from "node:assert/strict";
import { onRequestPost } from "../../functions/api/ice.js";
import { signRoom } from "../../live/token.js";

const ask = async (env, room, token) => {
  const response = await onRequestPost({ request: new Request("https://skizz.test/api/ice", { method: "POST", headers: { Origin: "https://skizz.test" }, body: JSON.stringify({ room, token }) }), env });
  return { status: response.status, body: await response.json() };
};

test("a room's pass gets the public servers, and no relay when none is set up", async () => {
  const env = { LIVE_SECRET: "s" };
  const { status, body } = await ask(env, "r1", await signRoom("s", "r1"));
  assert.equal(status, 200);
  assert.equal(body.iceServers.length, 1);
});

test("a configured relay is added for the pass's holders only", async () => {
  const env = { LIVE_SECRET: "s", TURN_URLS: "turn:t.example:3478, https://nope", TURN_USERNAME: "u", TURN_CREDENTIAL: "c" };
  const ok = await ask(env, "r1", await signRoom("s", "r1"));
  assert.deepEqual(ok.body.iceServers[1], { urls: ["turn:t.example:3478"], username: "u", credential: "c" });
  assert.equal((await ask(env, "r2", await signRoom("s", "r1"))).status, 401); // a pass for another room
  assert.equal((await ask(env, "r1", "1.bad")).status, 401);
});
