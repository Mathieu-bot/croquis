import { test } from "node:test";
import assert from "node:assert/strict";
import { onRequestPost } from "../../functions/api/github/token.js";
import { readTicket } from "../../functions/_lib/ticket.js";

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

test("with a ticket secret, the user is named in a signed ticket; without GitHub's answer, sign-in still works", async () => {
  const signIn = async (userAnswer) => {
    globalThis.fetch = async (url) => (url.endsWith("/user") ? userAnswer() : new Response(JSON.stringify(TOKENS)));
    const res = await onRequestPost({
      request: new Request(`${ORIGIN}/api/github/token`, { method: "POST", headers: { Origin: ORIGIN }, body: '{"code":"c"}' }),
      env: { GITHUB_CLIENT_SECRET: "s", TICKET_SECRET: "t" },
    });
    return res.json();
  };
  const { ticket } = await signIn(() => new Response(JSON.stringify({ id: 7, login: "alice" })));
  assert.deepEqual(await readTicket("t", ticket), { id: 7, login: "alice" });
  const without = await signIn(() => Promise.reject(new TypeError("offline")));
  assert.deepEqual([without.access_token, without.ticket], ["a", undefined]);
});
