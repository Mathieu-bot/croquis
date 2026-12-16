// What the assistant sends and says: the reader's notes, marked as such, and a word on where the result comes from.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installFakeDom } from "../fakes/fake-dom.js";

const { document } = installFakeDom();
globalThis.MutationObserver = class { observe() {} };
globalThis.HTMLSelectElement = { prototype: { get value() { return this.chosen ?? ""; }, set value(v) { this.chosen = v; } } };
const { createAiDialog, purgeStoredKey } = await import("../../src/ui/ai.js");
const $ = (id) => document.getElementById(id);

let notes = { text: "deliver on time", count: 1, selected: false };
const sent = [];
const said = [];
const drawn = [];
let slow = null; // an answer the test gives when it likes
let scope = { elements: [{ id: "e1", kind: "text", text: "assistant words" }], ids: { e1: "real" }, selected: true };
let editAnswer = { ops: [{ op: "text", id: "real", text: "new" }] };
let copied = "";
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async (text) => { copied = text; } } } });
const applied = [];
const editor = { readForEdit: () => scope, applyEdits: (ops, original) => applied.push({ ops, scope: original }), readNotes: () => notes, insertMermaid: async () => {}, insertSlides: async () => drawn.push("slides"), insertNote: () => drawn.push("note"), notify: (message) => said.push(message) };
const dialog = createAiDialog({ providers: [{ id: "p", name: "P", model: "m" }], ask: async (request) => (sent.push(request.prompt), slow ? await slow : request.task === "edit" ? editAnswer : "flowchart TD"), webPrompt: (_, prompt) => prompt, readAnswer: () => editAnswer, editor });

async function go(task, typed, ticked = true) {
  dialog.open();
  $("aiTask").value = task;
  $("aiTask").fire("change");
  $("aiModeKey").click();
  $("aiKey").value = "k";
  $("aiPrompt").value = typed;
  $("aiNotes").checked = ticked;
  const before = sent.length;
  $("aiGo").click();
  for (let i = 0; i < 100 && $("aiDialog").open && !$("aiError").textContent; i++) await new Promise((r) => setTimeout(r, 5));
  return sent.length > before ? sent.at(-1) : null;
}

test("a diagram asked about the drawing carries its notes, and only the request when the box is unticked", async () => {
  assert.equal(await go("diagram", "make it pretty"), "Request: make it pretty\n\nNotes:\ndeliver on time");
  assert.match(said.at(-1), /dessin|drawing/);
  assert.equal(await go("diagram", ""), "Notes:\ndeliver on time");
  assert.equal(await go("diagram", "a login flow", false), "a login flow");
  assert.match(said.at(-1), /vérifier|verify/); // from the model's own knowledge, and said so
});

test("sheets with nothing to read send nothing and say why", async () => {
  notes = { text: "", count: 0, selected: true };
  assert.equal(await go("board", "about the sea"), null);
  assert.match($("aiError").textContent, /texte|text/i);
  assert.equal($("aiNotesRow").hidden, false);
});

test("choosing another task while the model answers changes nothing of where the answer goes", async () => {
  notes = { text: "deliver on time", count: 1, selected: false };
  let answer;
  slow = new Promise((resolve) => (answer = resolve));
  dialog.open();
  $("aiTask").value = "slides";
  $("aiTask").fire("change");
  $("aiModeKey").click();
  $("aiKey").value = "k";
  $("aiNotes").checked = true;
  $("aiGo").click();
  $("aiTask").value = "summary";
  $("aiTask").fire("change");
  notes = { text: "", count: 0, selected: false };
  answer([]);
  for (let i = 0; i < 100 && $("aiDialog").open; i++) await new Promise((r) => setTimeout(r, 5));
  slow = null;
  assert.deepEqual(drawn, ["slides"]);
  assert.match(said.at(-1), /dessin|drawing/);
});

test("what looks like a secret is pointed out, and leaves only when asked a second time", async () => {
  notes = { text: "mot de passe : azerty", count: 1, selected: false };
  assert.equal(await go("diagram", "draw it"), null);
  assert.match($("aiError").textContent, /mot d….*(nouveau|again)/is);
  const before = sent.length;
  $("aiGo").click(); // the same text, asked again
  for (let i = 0; i < 100 && $("aiDialog").open; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(sent.length, before + 1);
  assert.equal(await go("diagram", "draw it"), null, "a new opening warns again");
});

test("retouch announces its own scope and never sends the user's notes or real ids", async () => {
  notes = { text: "user private text", count: 1, selected: false };
  const prompt = await go("edit", "make it blue");
  assert.match(prompt, /make it blue/); assert.match(prompt, /assistant words/);
  assert.doesNotMatch(prompt, /user private text|real/);
  assert.match($("aiNotesLabel").textContent, /sélection|selection/i);
  assert.equal(applied.at(-1).scope, scope);
  assert.match(said.at(-1), /Ctrl\+Z/);
  scope = { elements: [], ids: {}, selected: true };
  assert.equal(await go("edit", "blue"), null);
  assert.match($("aiError").textContent, /assistant/i);
});

test("one question stays in the dialog, and the clarification includes the original request and secret warning", async () => {
  scope = { elements: [{ id: "e1", kind: "text", text: "assistant words" }], ids: { e1: "real" }, selected: false };
  editAnswer = { question: "Which colour?" };
  const before = applied.length;
  await go("edit", "change colour");
  assert.equal(applied.length, before);
  assert.equal($("aiDialog").open, true);
  assert.equal($("aiQuestion").textContent, "Which colour?");
  $("aiPrompt").value = "mot de passe : azerty";
  const count = sent.length;
  $("aiGo").click();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(sent.length, count);
  assert.match($("aiError").textContent, /mot d…/);
  $("aiPrompt").value = "blue";
  editAnswer = { ops: [{ op: "color", id: "real", color: "#1971c2" }] };
  $("aiGo").click();
  await new Promise((r) => setTimeout(r, 20));
  assert.match(sent.at(-1), /change colour[\s\S]*Which colour\?[\s\S]*blue/);
  assert.equal(applied.length, before + 1);
});

test("web retouch uses the same scope and secret guard, and a second question is refused", async () => {
  dialog.open(); $("aiTask").value = "edit"; $("aiTask").fire("change"); $("aiModeWeb").click();
  $("aiPrompt").value = "mot de passe : azerty";
  copied = ""; $("aiCopyPrompt").click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(copied, "");
  $("aiCopyPrompt").click(); await new Promise((r) => setTimeout(r, 10));
  assert.match(copied, /assistant words/);
  editAnswer = { question: "Which colour?" };
  $("aiGo").click(); await new Promise((r) => setTimeout(r, 10));
  $("aiPrompt").value = "blue";
  const before = applied.length;
  $("aiGo").click(); await new Promise((r) => setTimeout(r, 10));
  assert.equal(applied.length, before);
  assert.match($("aiError").textContent, /refus|refused/i);
  editAnswer = { ops: [] };
});

test("an answer from an earlier opening never edits the newly opened drawing", async () => {
  let resolve;
  slow = new Promise((done) => { resolve = done; });
  dialog.open(); $("aiTask").value = "edit"; $("aiTask").fire("change"); $("aiModeKey").click();
  $("aiPrompt").value = "blue";
  const before = applied.length;
  $("aiGo").click();
  $("aiDialog").close();
  dialog.open();
  resolve({ ops: [{ op: "color", id: "real", color: "#1971c2" }] });
  await new Promise((r) => setTimeout(r, 20));
  slow = null;
  assert.equal(applied.length, before);
  assert.equal($("aiDialog").open, true);
});

test("the key never lands in this browser's storage, and one left by an older version is erased", async () => {
  localStorage.setItem("skizz-ai", JSON.stringify({ provider: "p", model: "m", review: true, key: "sk-legacy-secret-xyz" }));
  purgeStoredKey(); // at page start, before the dialog is opened
  const purged = localStorage.getItem("skizz-ai");
  assert.equal(purged.includes("sk-legacy-secret-xyz"), false);
  assert.equal("key" in JSON.parse(purged), false);
  localStorage.setItem("skizz-ai", JSON.stringify({ provider: "p", model: "m", review: true, key: "sk-legacy-secret-xyz" }));
  dialog.open(); // and if it was put back since
  assert.equal("key" in JSON.parse(localStorage.getItem("skizz-ai")), false);
  $("aiForget").click();
  assert.equal(localStorage.getItem("skizz-ai"), null);
  notes = { text: "deliver on time", count: 1, selected: false };
  dialog.open(); $("aiTask").value = "diagram"; $("aiTask").fire("change"); $("aiModeKey").click();
  $("aiKey").value = "sk-typed-secret-abc";
  $("aiPrompt").value = "a box"; $("aiNotes").checked = false;
  $("aiGo").click();
  for (let i = 0; i < 100 && $("aiDialog").open && !$("aiError").textContent; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(sent.at(-1), "a box");
  const kept = localStorage.getItem("skizz-ai");
  assert.equal(kept.includes("sk-typed-secret-abc"), false);
  assert.equal("key" in JSON.parse(kept), false);
  assert.equal(JSON.parse(kept).provider, "p");
});
