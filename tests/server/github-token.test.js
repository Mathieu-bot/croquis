import { test } from "node:test";
import assert from "node:assert/strict";
import { onRequestPost } from "../../functions/api/github/token.js";

const ORIGIN = "https://skizz.pages.dev";
const call = (body, { origin = ORIGIN, secret = "s3cret" } = {}) =>
  onRequestPost({
    request: new Request(`${ORIGIN}/api/github/token`, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    env: secret ? { GITHUB_CLIENT_SECRET: secret } : {},
  });

function stubGitHub(answer) {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) });
    if (answer instanceof Error) throw answer;
    return new Response(JSON.stringify(answer));
  };
  return sent;
}

const TOKENS = { access_token: "a", expires_in: 28800, refresh_token: "r", refresh_token_expires_in: 15811200, scope: "", token_type: "bearer" };

test("a code is exchanged with the app secret, and only the four token fields come back, never cached", async () => {
  const sent = stubGitHub(TOKENS);
  const res = await call({ code: "c0de" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await res.json(), { access_token: "a", expires_in: 28800, refresh_token: "r", refresh_token_expires_in: 15811200 });
  assert.equal(sent[0].url, "https://github.com/login/oauth/access_token");
  assert.deepEqual(sent[0].body, { client_id: "Iv23liOY7XXrUC9H2OIf", client_secret: "s3cret", code: "c0de" });
});

test("a renewal token is exchanged with the refresh grant", async () => {
  const sent = stubGitHub(TOKENS);
  await call({ refresh_token: "r0" });
  assert.equal(sent[0].body.grant_type, "refresh_token");
  assert.equal(sent[0].body.refresh_token, "r0");
});

test("another site, a missing secret, a bad body, a refused code or an unreachable GitHub are refused", async () => {
  stubGitHub(TOKENS);
  assert.equal((await call({ code: "c" }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await call({ code: "c" }, { secret: "" })).status, 500);
  assert.equal((await call("not json")).status, 400);
  assert.equal((await call({ code: 42 })).status, 400);
  stubGitHub({ error: "bad_verification_code" });
  const refused = await call({ code: "used" });
  assert.equal(refused.status, 401);
  assert.deepEqual(await refused.json(), { error: "bad_verification_code" });
  stubGitHub(new TypeError("fetch failed"));
  assert.equal((await call({ code: "c" })).status, 502);
});
