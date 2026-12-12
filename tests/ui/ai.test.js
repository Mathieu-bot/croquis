// What the assistant sends: the reader's notes, marked as such, with or without a request about them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installFakeDom } from "../fakes/fake-dom.js";

test("a diagram asked about the drawing carries its notes, and only the request when the box is unticked", async () => {
  const { document } = installFakeDom();
  globalThis.MutationObserver = class { observe() {} };
  globalThis.HTMLSelectElement = { prototype: { get value() { return this.chosen ?? ""; }, set value(v) { this.chosen = v; } } };
  const { createAiDialog } = await import("../../src/ui/ai.js");
  const $ = (id) => document.getElementById(id);
  const sent = [];
  const editor = { readNotes: () => ({ text: "deliver on time", count: 1, selected: false }), insertMermaid: async () => {} };
  const dialog = createAiDialog({ providers: [{ id: "p", name: "P", model: "m" }], ask: async (request) => (sent.push(request.prompt), "flowchart TD"), webPrompt: () => "", readAnswer: () => "", editor });

  const draw = async (typed, ticked) => {
    dialog.open();
    $("aiTask").value = "diagram";
    $("aiModeKey").click();
    $("aiKey").value = "k";
    $("aiPrompt").value = typed;
    $("aiNotes").checked = ticked;
    const before = sent.length;
    $("aiGo").click();
    for (let i = 0; i < 200 && (sent.length === before || $("aiDialog").open); i++) await new Promise((r) => setTimeout(r, 5));
    return sent.at(-1);
  };

  assert.equal(await draw("make it pretty", true), "Request: make it pretty\n\nNotes:\ndeliver on time");
  assert.equal(await draw("", true), "Notes:\ndeliver on time");
  assert.equal(await draw("a login flow", false), "a login flow");
});
