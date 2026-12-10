import { test } from "node:test";
import assert from "node:assert/strict";
import { runBusy } from "../../src/ui/dom.js";

// Just enough of a <button> for runBusy: attributes, disabled, and its label as child nodes.
function fakeButton(label) {
  const attributes = new Map();
  return {
    disabled: false,
    childNodes: [label],
    getAttribute: (name) => attributes.get(name) ?? null,
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: (name) => attributes.delete(name),
    set textContent(text) { this.childNodes = [text]; },
    replaceChildren(...nodes) { this.childNodes = nodes; },
  };
}

test("a busy button shows its busy label, ignores a second click, and comes back as it was", async () => {
  const button = fakeButton("Créer");
  let runs = 0;
  let finish;
  const first = runBusy(button, "Création…", () => new Promise((r) => { runs++; finish = r; }));
  assert.deepEqual([button.childNodes, button.disabled, button.getAttribute("aria-busy")], [["Création…"], true, "true"]);
  await runBusy(button, "Création…", async () => runs++);
  assert.equal(runs, 1, "the second click did not run the task");
  finish();
  await first;
  assert.deepEqual([button.childNodes, button.disabled, button.getAttribute("aria-busy")], [["Créer"], false, null]);
});

test("a failing task still gives the button back, and its error goes to the caller", async () => {
  const button = fakeButton("Supprimer");
  await assert.rejects(runBusy(button, "Suppression…", async () => { throw new Error("GitHub 500"); }), /500/);
  assert.deepEqual([button.childNodes, button.disabled, button.getAttribute("aria-busy")], [["Supprimer"], false, null]);
});
