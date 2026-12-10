import { test } from "node:test";
import assert from "node:assert/strict";
import { runBusy, SPINNER_AFTER } from "../../src/ui/dom.js";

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

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("a slow task: the button refuses clicks at once, shows its busy label once slow, and comes back as it was", async () => {
  const button = fakeButton("Créer");
  let runs = 0;
  let finish;
  const first = runBusy(button, "Création…", () => new Promise((r) => { runs++; finish = r; }));
  assert.deepEqual([button.childNodes, button.disabled, button.getAttribute("aria-busy")], [["Créer"], true, null], "no spinner yet");
  await wait(SPINNER_AFTER + 20);
  assert.deepEqual([button.childNodes, button.disabled, button.getAttribute("aria-busy")], [["Création…"], true, "true"]);
  await runBusy(button, "Création…", async () => runs++);
  assert.equal(runs, 1, "the second click did not run the task");
  finish();
  await first;
  assert.deepEqual([button.childNodes, button.disabled, button.getAttribute("aria-busy")], [["Créer"], false, null]);
});

test("a quick task never shows the spinner, so nothing flashes", async () => {
  const button = fakeButton("Créer");
  await runBusy(button, "Création…", () => wait(10));
  await wait(SPINNER_AFTER + 20);
  assert.deepEqual([button.childNodes, button.disabled, button.getAttribute("aria-busy")], [["Créer"], false, null]);
});

test("a failing task still gives the button back, and its error goes to the caller", async () => {
  const button = fakeButton("Supprimer");
  await assert.rejects(runBusy(button, "Suppression…", async () => { throw new Error("GitHub 500"); }), /500/);
  assert.deepEqual([button.childNodes, button.disabled, button.getAttribute("aria-busy")], [["Supprimer"], false, null]);
});
