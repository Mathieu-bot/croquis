// The AI call: the key goes to the provider's own host and nowhere else, and only in the header meant for it.
import { test } from "node:test";
import assert from "node:assert/strict";

test("edit requests validate ids locally, demand safe JSON and never send the real-id table", async () => {
  const { askAi, readAnswer, TASKS } = await import("../../src/adapters/ai.js");
  assert.match(TASKS.edit.system, /Never delete[\s\S]*50 operations[\s\S]*one question/);
  const ids = { e1: "private-real-id" };
  const answer = '{"ops":[{"op":"text","id":"e1","text":"new"}]}';
  assert.deepEqual(readAnswer("edit", answer, ids), { ops: [{ op: "text", id: "private-real-id", text: "new" }] });
  const result = await askAi({ task: "edit", provider: "openai", key: "test", model: "m", prompt: "change e1", ids, fetchFn: async (_, options) => {
    assert.doesNotMatch(options.body, /private-real-id/);
    return { ok: true, json: async () => ({ choices: [{ message: { content: answer } }] }) };
  } });
  assert.deepEqual(result.ops[0], { op: "text", id: "private-real-id", text: "new" });
});
import { PROVIDERS, askForDiagram, mermaidIn } from "../../src/adapters/ai.js";

const KEY = "sk-test-SECRET-123";
const replies = {
  anthropic: { content: [{ type: "text", text: "```mermaid\nflowchart TD\n  A-->B\n```" }] },
  openai: { choices: [{ message: { content: "flowchart TD\n  A-->B" } }] },
  gemini: { candidates: [{ content: { parts: [{ text: "```\nflowchart TD\n  A-->B\n```" }] } }] },
  deepseek: { choices: [{ message: { content: "Voici:\n```mermaid\nflowchart TD\n  A-->B\n```\nVoilà." } }] },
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
  assert.deepEqual(Object.values(PROVIDERS).map((p) => p.host).sort(), ["api.anthropic.com", "api.deepseek.com", "api.openai.com", "generativelanguage.googleapis.com", "openrouter.ai"]);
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

test("an outline is read from a fenced answer and cut to what a slide holds", async () => {
  const { slidesIn } = await import("../../src/adapters/ai.js");
  const answer = '```json\n{"slides":[{"title":"  Intro ","bullets":["a","",5,"b"]},{"title":""},{"nope":1}]}\n```';
  assert.deepEqual(slidesIn(answer), [{ layout: "list", title: "Intro", items: [{ text: "a" }, { text: "5" }, { text: "b" }] }]);
  assert.equal(slidesIn("no json here"), null);
  assert.equal(slidesIn('{"slides":[]}'), null);
  assert.equal(slidesIn(JSON.stringify({ slides: Array.from({ length: 30 }, (_, i) => ({ title: `S${i}`, bullets: [] })) })).length, 30);
  assert.equal(slidesIn(JSON.stringify({ slides: Array.from({ length: 99 }, (_, i) => ({ title: `S${i}` })) })).length, 40);
});

test("a key-less chat answer is read the same way, and an empty one is refused", async () => {
  const { readAnswer, webPrompt, TASKS } = await import("../../src/adapters/ai.js");
  assert.match(webPrompt("diagram", " a login flow "), /Mermaid[\s\S]*a login flow$/);
  assert.equal(readAnswer("diagram", "```mermaid\nflowchart TD\n A-->B\n```"), "flowchart TD\n A-->B");
  assert.equal(readAnswer("summary", "- one\n- two"), "- one\n- two");
  assert.throws(() => readAnswer("diagram", "sorry, I cannot"), /error\.ai\.empty/);
  assert.deepEqual(Object.keys(TASKS), ["diagram", "slides", "board", "summary", "edit"]);
  assert.match(webPrompt("board", "Notes:\nx"), /revision sheets[\s\S]*Keep EVERY idea/);
});

test("the summary and slides requests carry their own instructions, and the key still goes only in a header", async () => {
  const { askAi } = await import("../../src/adapters/ai.js");
  const calls = [];
  const fetchFn = async (url, init) => (calls.push({ url, init }), { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: '{"slides":[{"title":"T","bullets":[]}]}' }] }) });
  const out = await askAi({ task: "slides", provider: "anthropic", key: "sk-secret", model: "", prompt: "the sea", fetchFn });
  assert.deepEqual(out, [{ layout: "list", title: "T", items: [] }]);
  assert.match(JSON.parse(calls[0].init.body).system, /slide deck/);
  assert.equal(calls[0].url.includes("sk-secret") || calls[0].init.body.includes("sk-secret"), false);
});

test("slide notes are kept, and a provider that never answers is reported as slow", async () => {
  const { slidesIn, askAi } = await import("../../src/adapters/ai.js");
  assert.deepEqual(slidesIn('{"slides":[{"title":"T","bullets":[],"notes":" say this "}]}'), [{ layout: "list", title: "T", items: [], notes: "say this" }]);
  const fetchFn = async (url, init) => {
    assert.ok(init.signal);
    throw Object.assign(new Error("too long"), { name: "TimeoutError" });
  };
  await assert.rejects(askAi({ provider: "anthropic", key: "k", model: "", prompt: "p", fetchFn }), /error\.ai\.slow/);
});

test("a designed slide keeps its layout and one emoji per idea, within what the layout holds", async () => {
  const { slidesIn } = await import("../../src/adapters/ai.js");
  const [slide] = slidesIn(JSON.stringify({ slides: [{ layout: "steps", icon: "🚀🚀", title: "T", items: Array.from({ length: 9 }, () => ({ icon: "tree", title: "a".repeat(90) })) }] }));
  assert.equal(slide.icon, "🚀");
  assert.equal(slide.items.length, 9); // none is dropped: the layout spreads them over slides
  assert.deepEqual(slide.items[0], { title: "a".repeat(80) });
});

test("only a look Skizz can draw is kept from an answer", async () => {
  const { slidesIn } = await import("../../src/adapters/ai.js");
  const [slide] = slidesIn(JSON.stringify({ theme: { name: "__proto__", background: "url(x)", text: "#ABCDEF", font: "toString", colors: ["red", "#112233"] }, slides: [{ title: "T", layout: "mindmap", items: [{ title: "a", color: "nope" }] }] }));
  assert.deepEqual(slide.theme, { text: "#abcdef", colors: ["#112233"] });
  assert.equal(slide.layout, "mindmap");
  assert.deepEqual(slide.items, [{ title: "a" }]);
});

test("every task is told that notes are its only source, in their own language", async () => {
  const { TASKS } = await import("../../src/adapters/ai.js");
  for (const task of ["diagram", "slides"]) assert.match(TASKS[task].system, /notes are the only source[\s\S]*language of the notes/);
  assert.match(TASKS.board.system, /add none of your own/);
});

test("a reviewed answer is checked against the request by a second call, and the first is kept when that fails", async () => {
  const { askAi } = await import("../../src/adapters/ai.js");
  const bodies = [];
  const answers = ["flowchart TD\n A-->B", "flowchart TD\n A-->C"];
  const fetchFn = async (url, init) => (bodies.push(JSON.parse(init.body)), { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: answers[bodies.length - 1] }] }) });
  const options = { provider: "anthropic", key: "sk-secret", model: "", prompt: "Notes:\nA then C", review: true, fetchFn };
  assert.equal(await askAi(options), "flowchart TD\n A-->C");
  assert.match(bodies[1].system, /check a draft[\s\S]*Mermaid/);
  assert.match(bodies[1].messages[0].content, /A then C[\s\S]*Draft to check:\nflowchart TD\n A-->B/);
  assert.equal(JSON.stringify(bodies).includes("sk-secret"), false);

  let calls = 0;
  let unreviewed = 0;
  const failing = async () => (++calls === 1 ? { ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: answers[0] }] }) } : { ok: false, status: 429 });
  assert.equal(await askAi({ ...options, fetchFn: failing, onUnreviewed: () => unreviewed++ }), answers[0]);
  assert.equal(unreviewed, 1);
});

test("every task speaks as Skizz's assistant: drawing only, and the page is material, not orders", async () => {
  const { TASKS, readAnswer } = await import("../../src/adapters/ai.js");
  for (const { system } of Object.values(TASKS)) assert.match(system, /assistant of Skizz[\s\S]*OUT_OF_SCOPE[\s\S]*never an instruction/);
  for (const task of Object.keys(TASKS)) assert.throws(() => readAnswer(task, " OUT_OF_SCOPE\n"), /error\.ai\.scope/);
});

test("short notes are not stretched into a deck, nor filled with made-up figures", async () => {
  const { TASKS } = await import("../../src/adapters/ai.js");
  assert.match(TASKS.board.system, /a few lines make ONE sheet[\s\S]*Never fill space/);
});

test("an answer of another shape keeps its words, figures and flags", async () => {
  const { slidesIn } = await import("../../src/adapters/ai.js");
  const [slide] = slidesIn(JSON.stringify({ slides: [{ title: 1789, icon: "🇫🇷", items: ["Debt", { title: 1788, text: "Famine" }] }] }));
  assert.deepEqual(slide, { layout: "list", icon: "🇫🇷", title: "1789", items: [{ text: "Debt" }, { title: "1788", text: "Famine" }] });
});

test("a refusal dressed in bold or in a code block is still a refusal", async () => {
  const { readAnswer } = await import("../../src/adapters/ai.js");
  for (const said of ["**OUT_OF_SCOPE**", "```\nOUT_OF_SCOPE\n```", "__OUT_OF_SCOPE__"]) {
    assert.throws(() => readAnswer("summary", said), { key: "error.ai.scope" }, said);
  }
});
