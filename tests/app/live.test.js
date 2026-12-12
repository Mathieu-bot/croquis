// Drawing together: two or three sessions over the relay's own rules, with the real encryption.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createLiveSession } from "../../src/app/live.js";
import { createCipher } from "../../src/adapters/crypto.js";
import { relay } from "../../live/room.js";

const cipher = createCipher();
const sessions = [];
// A message sent by one is then received by another: a few rounds reach the end of the chain.
async function settle() {
  for (let round = 0; round < 4; round++) for (const session of sessions) await session.idle();
}

// A room in memory: it relays with the real rules and keeps every frame it saw.
function room() {
  const sockets = new Map();
  const seen = [];
  let next = 0;
  const live = {
    // A tab closed without a word.
    drop(id) {
      sockets.delete(id);
      for (const other of sockets.values()) other({ type: "leave", id });
    },
    available: true,
    join(name, token, onEvent) {
      const id = `peer000${next++}`;
      onEvent({ type: "welcome", you: id, peers: [...sockets.keys()] });
      for (const other of sockets.values()) other({ type: "join", id });
      sockets.set(id, onEvent);
      return {
        send(to, bytes) {
          const frame = new Uint8Array(8 + bytes.length);
          if (to) frame.set(new TextEncoder().encode(to));
          frame.set(bytes, 8);
          seen.push(frame);
          for (const out of relay({ from: id, data: frame.buffer, peers: [...sockets.keys()], times: [], now: 0 }).sends) {
            sockets.get(out.to)?.({ type: "msg", from: id, bytes: out.bytes.slice(8) });
          }
        },
        close() {
          sockets.delete(id);
          for (const other of sockets.values()) other({ type: "leave", id });
        },
      };
    },
  };
  return { live, seen };
}

// An editor holding elements: the higher version wins, as the real merge does.
function person(live, name, elements = [], key, host = false, signer = {}) {
  const scene = new Map(elements.map((e) => [e.id, e]));
  const editor = {
    people: new Map(),
    view: { scrollX: 0, scrollY: 0, zoom: 1 },
    shown: null,
    state: null,
    liveElements: () => [...scene.values()],
    applyRemote: (remote) => remote.forEach((e) => (scene.get(e.id)?.version >= e.version ? null : scene.set(e.id, e))),
    setCollaborators: (people) => (editor.people = people),
    files: () => ({}),
    addFiles() {},
    viewport: () => editor.view,
    showViewport: (view) => (editor.shown = view),
  };
  let tick;
  const session = createLiveSession({ live, cipher, editor, onState: (state) => (editor.state = state), onClosed: (reason) => (editor.closed = reason), every: (run) => ((tick = run), () => {}) });
  sessions.push(session);
  return {
    editor,
    session,
    start: (roomName = "r") => session.start({ room: roomName, token: "t", key, name, host, ...signer }),
    draw(element) {
      scene.set(element.id, element);
      session.changed();
    },
    async tick() {
      tick();
      await settle();
    },
    texts: () => [...scene.values()].filter((e) => !e.isDeleted).map((e) => e.text).sort(),
  };
}
const el = (id, text, version = 1, more = {}) => ({ id, text, version, versionNonce: version, ...more });

test("a newcomer gets the drawing from the oldest, then both ways converge, deletions included", async () => {
  const { live, seen } = room();
  const key = cipher.newKey();
  const host = person(live, "Loutre", [el("a", "secret plan")], key);
  const guest = person(live, "Renard", [], key);
  host.start();
  await settle();
  guest.start();
  await settle();
  await host.tick();
  assert.deepEqual(guest.texts(), ["secret plan"]);
  assert.equal([...guest.editor.people.values()][0].username, "Loutre");

  const third = person(live, "Hibou", [], key);
  const before = seen.length;
  third.start();
  await settle();
  await host.tick();
  assert.deepEqual(third.texts(), ["secret plan"]);
  assert.equal(seen.slice(before).filter((f) => f[0]).length, 3); // two hellos and one drawing

  guest.draw(el("b", "from guest"));
  await guest.tick();
  host.draw(el("a", "secret plan", 2, { isDeleted: true }));
  await host.tick();
  for (const p of [host, guest, third]) assert.deepEqual(p.texts(), ["from guest"]);

  const bytes = seen.map((f) => Buffer.from(f).toString("latin1")).join("");
  for (const word of ["secret", "Loutre", "Renard", "type"]) assert.equal(bytes.includes(word), false, word);
});

test("what was drawn while away is merged on return, and a stopped session touches nothing", async () => {
  const { live } = room();
  const key = cipher.newKey();
  const host = person(live, "a", [el("a", "one")], key);
  const guest = person(live, "b", [], key);
  host.start();
  await settle();
  guest.start();
  await settle();
  host.session.stop();
  await settle();
  assert.equal(host.editor.people.size, 0);
  guest.draw(el("b", "while away"));
  await guest.tick();
  assert.deepEqual(host.texts(), ["one"]);
  host.start();
  await settle();
  await guest.tick(); // the one who stayed is the oldest now: it sends the drawing
  assert.deepEqual(host.texts(), ["one", "while away"]);
});

test("pointers go once a tick, a view only to a follower, and another room's message is ignored", async () => {
  const { live, seen } = room();
  const key = cipher.newKey();
  const host = person(live, "a", [], key);
  const guest = person(live, "b", [], key);
  host.start();
  await settle();
  guest.start();
  await settle();
  let before = seen.length;
  for (let i = 0; i < 20; i++) guest.session.pointer({ pointer: { x: i, y: 0 }, button: "up" });
  await guest.tick();
  assert.equal(seen.length - before, 1);
  assert.equal([...host.editor.people.values()][0].pointer.x, 19);

  before = seen.length;
  await host.tick();
  await host.tick();
  assert.equal(seen.length, before); // nobody follows
  const [hostId] = guest.editor.people.keys();
  guest.session.follow({ userToFollow: { socketId: hostId }, action: "FOLLOW" });
  await settle();
  host.editor.view = { x: 5, y: 6, width: 400, height: 300 };
  await host.tick();
  await host.tick();
  assert.deepEqual(guest.editor.shown, { x: 5, y: 6, width: 400, height: 300 });

  const stranger = person(live, "x", [el("z", "intruder")], cipher.newKey());
  stranger.start();
  await settle();
  assert.deepEqual(guest.texts(), []);
});

test("a large drawing leaves in several messages, one a tick, and forged values never reach the editor", async () => {
  const { live, seen } = room();
  const key = cipher.newKey();
  const big = () => Array.from({ length: 150_000 }, () => Math.random().toString(36)[2]).join("");
  const host = person(live, "a", [el("a", big()), el("b", big()), el("c", big())], key);
  const guest = person(live, "b", [], key);
  host.start();
  await settle();
  guest.start();
  await settle();
  const before = seen.length;
  await host.tick();
  assert.equal(seen.length - before, 1);
  await host.tick();
  await host.tick();
  assert.equal(guest.texts().length, 3);

  guest.session.pointer({ pointer: { x: "evil", y: 0 }, button: "up", selected: ["x"] });
  await guest.tick();
  const [seenByHost] = host.editor.people.values();
  assert.deepEqual([seenByHost.pointer, seenByHost.selectedElementIds], [undefined, undefined]);
});

test("a guest is told when who saves leaves, and a newcomer alone gets the images", async () => {
  const { live, seen } = room();
  const key = cipher.newKey();
  const host = person(live, "a", [], key, true);
  const guest = person(live, "b", [], key);
  host.editor.files = () => ({ f1: { id: "f1", dataURL: "data:image/png;base64,AA==" } });
  const got = [];
  guest.editor.addFiles = (files) => got.push(...files.map((f) => f.id));
  host.start();
  await settle();
  guest.start();
  await settle();
  await host.tick();
  await host.tick();
  assert.deepEqual(got, ["f1"]);
  assert.equal(guest.editor.state.hostHere, true);
  const before = seen.length;
  for (let i = 0; i < 6; i++) await host.tick();
  assert.equal(seen.length, before); // sent once
  live.drop("peer0000");
  await settle();
  assert.deepEqual(guest.editor.state, { online: true, hostHere: false });
});

test("a large image arrives whole, and a host who stops takes the guests out", async () => {
  const { live } = room();
  const key = cipher.newKey();
  const host = person(live, "a", [], key, true);
  const guest = person(live, "b", [], key);
  const big = { id: "f1", mimeType: "image/png", dataURL: `data:image/png;base64,${"A".repeat(1_500_000)}` };
  const got = [];
  guest.editor.addFiles = (files) => got.push(...files);
  host.start();
  await settle();
  guest.start();
  await settle();
  host.editor.files = () => ({ f1: big });
  for (let i = 0; i < 7; i++) await host.tick();
  assert.equal(got.length, 1);
  assert.equal(got[0].dataURL, big.dataURL);
  await host.session.stop();
  await settle();
  assert.equal(guest.session.active, false);
  assert.equal(guest.editor.closed, "ended");
});

// A room where only holders of the private key may change the drawing: editors have both halves, viewers the public one.
async function signedRoom() {
  const { publicKey, privateKey } = await cipher.newSigner();
  return { key: cipher.newKey(), editor: { pub: publicKey, priv: privateKey }, viewer: { pub: publicKey } };
}

test("a viewer sees the drawing and its changes, but what it draws or ends reaches nobody", async () => {
  const { live } = room();
  const { key, editor, viewer } = await signedRoom();
  const host = person(live, "Loutre", [el("a", "plan")], key, true, editor);
  const mate = person(live, "Renard", [], key, false, editor);
  const eye = person(live, "Hibou", [], key, false, viewer);
  host.start();
  await settle();
  mate.start();
  await settle();
  await host.tick(); // one message a tick: the drawing for the editor, then for the viewer
  eye.start();
  await settle();
  await host.tick();
  assert.deepEqual(eye.texts(), ["plan"]);
  assert.deepEqual(mate.texts(), ["plan"]);

  mate.draw(el("b", "by an editor"));
  await mate.tick();
  assert.deepEqual(eye.texts(), ["by an editor", "plan"]); // viewers follow what editors do
  assert.deepEqual(host.texts(), ["by an editor", "plan"]);

  eye.draw(el("c", "by a viewer"));
  eye.draw(el("a", "plan", 5, { isDeleted: true }));
  await eye.tick();
  await host.tick();
  await mate.tick();
  assert.deepEqual(host.texts(), ["by an editor", "plan"]);
  assert.deepEqual(mate.texts(), ["by an editor", "plan"]);
});

test("a message that is not signed with the room's key, or not signed at all, is refused by every peer", async () => {
  const { live } = room();
  const { key, editor, viewer } = await signedRoom();
  const other = await cipher.newSigner();
  const host = person(live, "Loutre", [el("a", "plan")], key, true, editor);
  const forger = person(live, "Pirate", [], key, false, { pub: other.publicKey, priv: other.privateKey }); // knows the room's key, signs with its own
  const legacy = person(live, "Ancien", [], key, false); // no signature at all
  host.start();
  await settle();
  forger.start();
  legacy.start();
  await settle();
  await host.tick();
  forger.draw(el("x", "forged"));
  legacy.draw(el("y", "unsigned"));
  await forger.tick();
  await legacy.tick();
  await host.tick();
  assert.deepEqual(host.texts(), ["plan"]);
  assert.equal(host.editor.closed, undefined);

  // The end of a session is the host's word alone.
  const closing = person(live, "Hibou", [], key, true, viewer);
  closing.start();
  await settle();
  closing.session.stop();
  await settle();
  assert.equal(host.editor.closed, undefined);
});

test("a viewer's editor is told it may not edit", async () => {
  const { live } = room();
  const { key, editor, viewer } = await signedRoom();
  assert.equal(person(live, "a", [], key, false, editor).session.canWrite({ pub: editor.pub, priv: editor.priv }), true);
  assert.equal(person(live, "b", [], key, false, viewer).session.canWrite({ pub: viewer.pub }), false);
  assert.equal(person(live, "c", [], key).session.canWrite({}), true); // an older link: no signatures, everyone edits
});
