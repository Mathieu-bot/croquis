// What the assistant sends and says: the reader's notes, marked as such, and a word on where the result comes from.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installFakeDom } from "../fakes/fake-dom.js";

const { document } = installFakeDom();
globalThis.MutationObserver = class { observe() {} };
globalThis.HTMLSelectElement = { prototype: { get value() { return this.chosen ?? ""; }, set value(v) { this.chosen = v; } } };
const { createAiDialog } = await import("../../src/ui/ai.js");
const $ = (id) => document.getElementById(id);

let notes = { text: "deliver on time", count: 1, selected: false };
const sent = [];
const said = [];
const editor = { readNotes: () => notes, insertMermaid: async () => {}, notify: (message) => said.push(message) };
const dialog = createAiDialog({ providers: [{ id: "p", name: "P", model: "m" }], ask: async (request) => (sent.push(request.prompt), "flowchart TD"), webPrompt: () => "", readAnswer: () => "", editor });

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
