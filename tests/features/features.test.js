// The .feature files run as tests: a few lines of Gherkin reader, so nothing has to be installed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createSpaceStorage } from "../../src/app/space-storage.js";
import { mirror } from "../../src/app/mirror.js";
import { createCipher } from "../../src/adapters/crypto.js";
import { byAssistant, notesOf } from "../../src/domain/notes.js";
import { createFakeStorage } from "../fakes/fake-storage.js";
import { createSpaceServer } from "../app/space-server.js";

const file = (name) => `shared/team/${name}.excalidraw`;
const view = { toFile: (p) => `shared/team/${p}`, toDoc: (p) => (p.startsWith("shared/team/") ? p.slice("shared/team/".length) : null) };

async function folder(w, name, text) {
  const cipher = createCipher();
  w.server = createSpaceServer();
  const spaces = w.server.client("alice");
  const key = cipher.newKey();
  const { id } = await spaces.create({ kind: "share", mode: "read", comments: "off" });
  w.space = () => createSpaceStorage({ spaces, cipher, space: { id, key } });
  w.fake = createFakeStorage({ [file(name)]: text });
  w.base = {};
  w.sync = () => mirror({ space: w.space(), storage: w.fake.storage, view, base: w.base });
  await w.sync();
}
const theirs = async (w) => {
  const space = w.space();
  const { entries } = await space.list();
  return Object.fromEntries(await Promise.all(entries.map(async (e) => [e.path, await space.read(e.sha)])));
};
const mine = (w) => Object.fromEntries(w.fake.paths().map((p) => [p.slice("shared/team/".length), w.fake.textAt(p)]));
const note = (w, words, more = {}) => {
  const i = (w.drawing ??= []).length;
  w.drawing.push({ id: `n${i}`, type: "text", text: words, x: 0, y: i * 100, ...more });
  return w.drawing.at(-1);
};
const at = (w, words) => w.drawing.findIndex((e) => e.text === words);

const STEPS = [
  [/^un dossier partagé contenant « (.+) » avec le texte « (.+) »$/, folder],
  [/^je remplace « (.+) » par « (.+) »$/, (w, name, text) => w.fake.externalWrite(file(name), text)],
  [/^un membre remplace « (.+) » par « (.+) »$/, async (w, name, text) => {
    const space = w.space();
    const entry = (await space.list()).entries.find((e) => e.path === `${name}.excalidraw`);
    await space.write(entry.path, text, entry.sha);
  }],
  [/^je supprime « (.+) »$/, async (w, name) => {
    const { base } = await w.fake.storage.list();
    await w.fake.storage.apply([{ path: file(name), sha: null }], base, "delete");
  }],
  [/^le serveur tombe après (\d+) requêtes pendant la synchronisation$/, async (w, n) => {
    w.server.failAfter(Number(n));
    await w.sync().catch(() => {});
    w.server.failAfter(Infinity);
  }],
  [/^le dossier se synchronise$/, async (w) => { for (let i = 0; i < 3; i++) await w.sync(); }],
  [/^« (.+) » vaut « (.+) » des deux côtés$/, async (w, name, text) => {
    assert.equal(mine(w)[`${name}.excalidraw`], text);
    assert.equal((await theirs(w))[`${name}.excalidraw`], text);
  }],
  [/^le texte « (.+) » existe encore des deux côtés$/, async (w, text) => {
    assert.ok(Object.values(mine(w)).includes(text), `perdu chez moi : ${text}`);
    assert.ok(Object.values(await theirs(w)).includes(text), `perdu dans le partage : ${text}`);
  }],
  [/^une note « (.+) »$/, (w, words) => void note(w, words)],
  [/^une fiche de l'assistant « (.+) »$/, (w, words) => {
    note(w, words);
    w.drawing.push(byAssistant(w.drawing.pop()));
  }],
  [/^je réécris « (.+) » en « (.+) »$/, (w, before, after) => void (w.drawing[at(w, before)] = { ...w.drawing[at(w, before)], text: after })],
  [/^je sélectionne « (.+) » et demande un résumé$/, (w, words) => void (w.read = notesOf(w.drawing, { [w.drawing[at(w, words)].id]: true }))],
  [/^je demande un résumé$/, (w) => void (w.read = notesOf(w.drawing))],
  [/^l'assistant lit exactement « (.+) »$/, (w, words) => assert.equal(w.read.text, words)],
  [/^l'assistant lit « (.+) »$/, (w, words) => assert.match(w.read.text, new RegExp(words))],
];

const here = new URL(".", import.meta.url);
for (const name of readdirSync(here).filter((f) => f.endsWith(".feature"))) {
  let feature = "";
  let background = [];
  let scenario = null;
  const scenarios = [];
  for (const line of readFileSync(new URL(name, here), "utf8").split("\n").map((l) => l.trim())) {
    if (line.startsWith("Fonctionnalité:")) feature = line.slice("Fonctionnalité:".length).trim();
    else if (line === "Contexte:") background = scenario = [];
    else if (line.startsWith("Scénario:")) scenarios.push([line.slice("Scénario:".length).trim(), (scenario = [])]);
    else if (line && !line.startsWith("#")) scenario.push(line.replace(/^(Étant donné|Quand|Alors|Et|Mais) +/, ""));
  }
  for (const [title, steps] of scenarios) {
    test(`${feature} : ${title}`, async () => {
      const world = {};
      for (const line of [...background, ...steps]) {
        const step = STEPS.find(([pattern]) => pattern.test(line));
        assert.ok(step, `aucune étape ne correspond à « ${line} »`);
        await step[1](world, ...step[0].exec(line).slice(1));
      }
    });
  }
}
