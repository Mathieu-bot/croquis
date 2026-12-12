// The AI call: the key goes to the provider's own host and nowhere else, and only in the header meant for it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PROVIDERS, askForDiagram, mermaidIn } from "../../src/adapters/ai.js";

const KEY = "sk-test-SECRET-123";
const replies = {
  anthropic: { content: [{ type: "text", text: "```mermaid\nflowchart TD\n  A-->B\n```" }] },
  openai: { choices: [{ message: { content: "flowchart TD\n  A-->B" } }] },
  gemini: { candidates: [{ content: { parts: [{ text: "```\nflowchart TD\n  A-->B\n```" }] } }] },
  openrouter: { choices: [{ message: { content: "Voici:\n```mermaid\nflowchart TD\n  A-->B\n```\nVoilà." } }] },
};

function recorder(reply, status = 200) {
  const calls = [];
  return { calls, fetchFn: async (url, init) => (calls.push({ url, init }), { ok: status < 400, status, json: async () => reply }) };
}

for (const id of Object.keys(PROVIDERS)) {
  test(`${id}: the key goes in a header to the provider's host only, never in the address or the body`, async () => {
    const { calls, fetchFn } = recorder(replies[id]);
    const diagram = await askForDiagram({ provider: id, key: KEY, model: "some-model", prompt: "login flow", fetchFn });
    assert.match(diagram, /^flowchart TD\n\s+A-->B$/);
    assert.equal(calls.length, 1);
    const { url, init } = calls[0];
    assert.equal(new URL(url).protocol, "https:");
    assert.equal(new URL(url).host, PROVIDERS[id].host);
    assert.ok(!url.includes(KEY), "not in the address");
    assert.ok(!String(init.body).includes(KEY), "not in the body");
    assert.ok(Object.values(init.headers).some((value) => String(value).includes(KEY)), "in a header");
    assert.equal(init.credentials, "omit"); // no cookies to the provider
    assert.ok(JSON.parse(init.body) && String(init.body).includes("login flow"));
  });
}

test("the page may talk to exactly these hosts, which are the ones the Content-Security-Policy lists", () => {
  assert.deepEqual(Object.values(PROVIDERS).map((p) => p.host).sort(), ["api.anthropic.com", "api.openai.com", "generativelanguage.googleapis.com", "openrouter.ai"]);
});

test("a rejected key, a limit and a broken answer each say so in their own words", async () => {
  const ask = (status, reply = {}) => askForDiagram({ provider: "openai", key: KEY, model: "m", prompt: "x", fetchFn: recorder(reply, status).fetchFn });
  await assert.rejects(ask(401), (e) => e.key === "error.ai.key");
  await assert.rejects(ask(429), (e) => e.key === "error.ai.limit");
  await assert.rejects(ask(500), (e) => e.key === "error.ai.failed");
  await assert.rejects(ask(200, { choices: [{ message: { content: "no diagram, sorry" } }] }), (e) => e.key === "error.ai.empty");
  await assert.rejects(askForDiagram({ provider: "openai", key: KEY, model: "m", prompt: "x", fetchFn: async () => { throw new TypeError("network"); } }), (e) => e.key === "error.ai.offline");
  for (const bad of [{ key: "" }, { prompt: "  " }, { provider: "other" }]) await assert.rejects(askForDiagram({ provider: "openai", key: KEY, model: "m", prompt: "x", fetchFn: recorder(replies.openai).fetchFn, ...bad }));
});

test("the diagram is taken from a fenced block, or from the text when it is bare", () => {
  assert.equal(mermaidIn("blah\n```mermaid\nflowchart LR\n A-->B\n```\nmore"), "flowchart LR\n A-->B");
  assert.equal(mermaidIn("sequenceDiagram\n A->>B: hi"), "sequenceDiagram\n A->>B: hi");
  assert.equal(mermaidIn("no diagram here"), null);
  assert.equal(mermaidIn("```\njust code\n```"), null);
});
