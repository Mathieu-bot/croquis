// The live room relay, through the local server: real WebSockets, the real passes and the real client.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { signRoomPass, readRoomPass, readTicket } from "../../functions/_lib/ticket.js";
import { createServerClient } from "../../src/adapters/server-client.js";
import { createRoomClient } from "../../src/adapters/room-client.js";
import { createCipher } from "../../src/adapters/crypto.js";
import { createLive } from "../../src/app/live.js";
import { reconcile } from "../../src/domain/merge.js";
import { systemClock } from "../../src/ports/clock.js";
import { el } from "../domain/drawings.js";

const PORT = 8100 + Math.floor(Math.random() * 800);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const SERVER = fileURLToPath(new URL("../../scripts/dev.mjs", import.meta.url));
const cipher = createCipher();
let server;
let link; // { id, key, writeToken }

before(async () => {
  server = spawn(process.execPath, [SERVER, String(PORT)], { stdio: ["ignore", "pipe", "ignore"] });
  let output = "";
  while (!output.includes("#view=")) output += (await once(server.stdout, "data"))[0];
  const [id, key] = output.split("#view=")[1].trim().split(".");
  link = { id, key, writeToken: await cipher.tokenFor(key, "write") };
});
after(() => server.kill());

const spaces = createServerClient({
  fetchFn: (path, init) => fetch(ORIGIN + path, { ...init, headers: { ...init.headers, Origin: ORIGIN } }),
});
// A browser sends Origin by itself.
class Socket extends WebSocket {
  constructor(url) {
    super(url, { headers: { Origin: ORIGIN } });
  }
}
const rooms = createRoomClient({ getPass: spaces.roomPass, origin: () => ORIGIN, Socket });

async function until(condition) {
  for (let i = 0; i < 300 && !condition(); i++) await new Promise((done) => setTimeout(done, 10));
  assert.ok(condition(), "timed out");
}

function participant(name, initial = []) {
  const editor = {
    scene: initial,
    people: new Map(),
    ready: async () => {},
    elements: () => editor.scene,
    files: () => ({}),
    applyRemote: (elements) => (editor.scene = reconcile(editor.scene, elements)),
    setCollaborators: (people) => (editor.people = new Map(people)),
  };
  const chat = {
    messages: [],
    others: 0,
    onSend: (say) => (chat.say = say),
    show: (others) => (chat.others = others),
    add: (message) => chat.messages.push(message),
    hide: () => (chat.messages = []),
  };
  const live = createLive({ rooms, cipher, editor, clock: systemClock, name: () => name, chat });
  live.join(link);
  const names = () => [...editor.people.values()].map((p) => p.username);
  const find = (id) => editor.scene.find((e) => e.id === id);
  return { editor, live, chat, names, find };
}

test("participants see each other's drawing, changes, deletions and pointer, then their leaving", async (t) => {
  const ana = participant("ana", [el("first")]);
  t.after(() => ana.live.leave());
  await new Promise((done) => setTimeout(done, 100));
  const bob = participant("bob");
  t.after(() => bob.live.leave());

  await until(() => bob.find("first") && bob.names().includes("ana") && ana.names().includes("bob"));

  bob.editor.scene = [...bob.editor.scene, el("second")];
  bob.live.changed();
  await until(() => ana.find("second"));

  ana.editor.scene = [el("first", 2, { isDeleted: true }), ana.find("second")];
  ana.live.changed();
  await until(() => bob.find("first").isDeleted);

  ana.live.pointed({ x: 4, y: 2, tool: "pointer" }, "up", {});
  await until(() => [...bob.editor.people.values()][0].pointer?.x === 4);

  ana.live.leave();
  await until(() => bob.editor.people.size === 0);
});

test("a chat message reaches the others, never an empty room", async (t) => {
  const ana = participant("ana");
  t.after(() => ana.live.leave());
  await new Promise((done) => setTimeout(done, 100));
  ana.chat.say("anyone?");
  assert.deepEqual(ana.chat.messages, [], "alone: nothing pretends to be sent");

  const bob = participant("bob");
  t.after(() => bob.live.leave());
  await until(() => ana.chat.others === 1 && bob.chat.others === 1);
  ana.chat.say("<b>hello</b>");
  await until(() => bob.chat.messages.length === 1);
  assert.deepEqual(bob.chat.messages[0], { name: "ana", text: "<b>hello</b>" });
  assert.equal(ana.chat.messages[0].own, true);
});

test("only who may change the drawing gets a pass, and nobody enters without one", async () => {
  await assert.rejects(spaces.roomPass(link.id));
  await assert.rejects(spaces.roomPass(link.id, "x".repeat(43)));
  const refused = new Socket(`ws://127.0.0.1:${PORT}/api/rooms/${link.id}?pass=1.forged`);
  await once(refused, "error");
});

test("a pass opens one room for a minute and never counts as an identity", async () => {
  const pass = await signRoomPass("secret", "room-a", 1000);
  assert.equal(await readRoomPass("secret", "room-a", pass, 2000), true);
  assert.equal(await readRoomPass("secret", "room-b", pass, 2000), false);
  assert.equal(await readRoomPass("secret", "room-a", pass, 62_000), false);
  assert.equal(await readTicket("secret", pass, 2000), null);
});
