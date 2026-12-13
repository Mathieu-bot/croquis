// Drawing together: two or three sessions over the relay's own rules, with the real encryption.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createLiveSession } from "../../src/app/live.js";
import { createLivePresentation } from "../../src/app/live-presentation.js";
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
  const ids = [];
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
      ids.push(id);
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
  return { live, seen, ids, reconnect: (id) => sockets.get(id)({ type: "welcome", you: id, peers: [...sockets.keys()].filter((other) => other !== id) }) };
}

// An editor holding elements: the higher version wins, as the real merge does.
function person(live, name, elements = [], key, host = false, signer = {}) {
  const scene = new Map(elements.map((e) => [e.id, e]));
  const editor = {
    people: new Map(),
    view: { scrollX: 0, scrollY: 0, zoom: 1 },
    shown: null,
    state: null,
    presentations: [],
    liveElements: () => [...scene.values()],
    applyRemote: (remote) => remote.forEach((e) => (scene.get(e.id)?.version >= e.version ? null : scene.set(e.id, e))),
    setCollaborators: (people) => (editor.people = people),
    files: () => ({}),
    addFiles() {},
    viewport: () => editor.view,
    showViewport: (view) => (editor.shown = view),
  };
  let tick;
  const session = createLiveSession({ live, cipher, editor, onPresentation: (message) => { editor.presentations.push(message); editor.onPresentation?.(message); }, onState: (state) => (editor.state = state), onClosed: (reason) => (editor.closed = reason), every: (run) => ((tick = run), () => {}) });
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
  const presenter = await cipher.newSigner();
  return { key: cipher.newKey(), editor: { pub: publicKey, priv: privateKey }, viewer: { pub: publicKey }, presentation: { presentPub: presenter.publicKey, presentPriv: presenter.privateKey } };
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

test("after the host reconnects, a newcomer still gets the drawing, whatever viewers claim", async () => {
  const { live, ids, reconnect } = room();
  const { key, editor, viewer, presentation } = await signedRoom();
  const host = person(live, "host", [el("a", "plan")], key, true, { ...editor, ...presentation });
  const eye = person(live, "eye", [], key, false, { ...viewer, presentPub: presentation.presentPub });
  host.start();
  await settle();
  eye.start();
  await settle();
  // The host's socket dropped and it came back last: the oldest peers are viewers now.
  reconnect(ids[0]);
  await settle();
  for (let i = 0; i < 3; i++) await host.tick(); // what it draws again on return is out of the way
  // A viewer that lies about being a writer, sealed with the room's key.
  const raw = live.join("r", "t", () => {});
  raw.send(null, await cipher.seal(key, "live/r", new TextEncoder().encode(JSON.stringify({ type: "hello", name: "Pirate", write: true }))));
  await settle();
  const late = person(live, "late", [], key, false, { ...viewer, presentPub: presentation.presentPub });
  late.start();
  await settle();
  for (let i = 0; i < 3; i++) await host.tick();
  await settle();
  assert.deepEqual(late.texts(), ["plan"]);
});

test("an editor pretending to be the host cannot end the session", async () => {
  const { live } = room();
  const { key, editor, presentation } = await signedRoom();
  const host = person(live, "host", [], key, true, { ...editor, ...presentation });
  const mate = person(live, "mate", [], key, true, editor); // has the editing key, not the presenter's
  host.start();
  mate.start();
  await settle();
  await mate.session.stop();
  await settle();
  assert.equal(host.session.active, true);
  assert.equal(host.editor.closed, undefined);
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

test("only the host sends sealed slides and a laser, paced with the pointer, including to newcomers", async () => {
  const { live, seen } = room();
  const { key, editor, viewer, presentation } = await signedRoom();
  const host = person(live, "host", [], key, true, { ...editor, ...presentation });
  const guest = person(live, "guest", [], key, false, { ...viewer, presentPub: presentation.presentPub });
  host.start();
  guest.start();
  await settle();
  host.session.slide(2);
  await host.tick();
  assert.deepEqual(guest.editor.presentations, [{ type: "slide", n: 2 }]);
  const before = seen.length;
  for (let i = 0; i < 50; i++) {
    host.session.laser(i / 50, 1);
    host.session.pointer({ pointer: { x: i, y: 0 } });
  }
  await host.tick();
  assert.equal(seen.length - before, 1);
  assert.deepEqual(guest.editor.presentations.at(-1), { type: "laser", x: 0.98, y: 1 });
  await host.tick();
  assert.equal(guest.editor.presentations.length, 2); // no repeated laser without a movement
  const quiet = seen.length;
  host.session.laser(1.5, 0);
  host.session.laser(0, -1);
  await host.tick();
  assert.equal(seen.length, quiet); // outside the frame: nothing leaves
  host.session.slide(3);
  host.session.laser(0.5, 0.5); // a laser never displaces a slide waiting for the next tick
  await host.tick();
  assert.deepEqual(guest.editor.presentations.at(-1), { type: "slide", n: 3 });
  guest.session.slide(3);
  guest.session.laser(0, 0);
  await guest.tick();
  assert.deepEqual(host.editor.presentations, []);
  const late = person(live, "late", [], key, false, { ...viewer, presentPub: presentation.presentPub });
  late.start();
  await settle();
  assert.deepEqual(late.editor.presentations, [{ type: "slide", n: 3 }]);
  const wire = seen.map((f) => Buffer.from(f).toString("latin1")).join("");
  assert.equal(wire.includes('"type":"slide"'), false);
  assert.equal(wire.includes('"type":"laser"'), false);
});

test("malformed, unsigned and non-host presentation messages are ignored; old clients ignore new kinds", async () => {
  const { live } = room();
  const { key, editor, viewer, presentation } = await signedRoom();
  const eye = person(live, "eye", [], key, false, { ...viewer, presentPub: presentation.presentPub });
  eye.start();
  let rawId;
  const raw = live.join("r", "t", (event) => { if (event.type === "welcome") rawId = event.you; });
  const send = async (message, signed = true, priv = presentation.presentPriv) => {
    const body = signed && ["slide", "laser"].includes(message.type) ? { ...message, me: rawId } : message;
    const bytes = new TextEncoder().encode(JSON.stringify(body));
    const packed = signed ? { ...body, sig: await cipher.sign(priv, "live/r", bytes) } : body;
    raw.send(null, await cipher.seal(key, "live/r", new TextEncoder().encode(JSON.stringify(packed))));
    await settle();
  };
  const hello = async ({ host = false, name = "someone" } = {}) => {
    const claims = new TextEncoder().encode(`${rawId}:false:${host}`);
    const proofs = { ...(host && { host: await cipher.sign(presentation.presentPriv, "live/r/hello", claims) }) };
    raw.send(null, await cipher.seal(key, "live/r", new TextEncoder().encode(JSON.stringify({ type: "hello", name, write: false, host, proofs }))));
    await settle();
  };
  await hello({ name: "writer" });
  await send({ type: "slide", n: 0 });
  await send({ type: "laser", x: 0, y: 1 });
  assert.deepEqual(eye.editor.presentations, []);
  await hello({ host: true, name: "host" });
  await send({ type: "slide", n: 0 }, true, editor.priv);
  await send({ type: "laser", x: 0, y: 0 }, true, editor.priv);
  assert.deepEqual(eye.editor.presentations, [], "the editing key does not grant the right to present, even with a forged host flag");
  for (const n of [-1, 0.5, "0", 100000]) await send({ type: "slide", n });
  for (const [x, y] of [[-0.1, 0], [0, 1.1], ["0", 1], [null, 0]]) await send({ type: "laser", x, y });
  await send({ type: "slide", n: 0 }, false);
  await send({ type: "laser", x: 0, y: 0 }, false);
  assert.deepEqual(eye.editor.presentations, []);
  await send({ type: "slide", n: 0 });
  await send({ type: "laser", x: 0, y: 1 });
  assert.deepEqual(eye.editor.presentations, [{ type: "slide", n: 0 }, { type: "laser", x: 0, y: 1 }]);
  await send({ type: "laser", x: 1, y: 0 }); // the other two edges of the frame count too
  assert.deepEqual(eye.editor.presentations.at(-1), { type: "laser", x: 1, y: 0 });
  await send({ type: "future-presentation", n: 0 });
  assert.equal(eye.editor.presentations.length, 3);
  const pretender = live.join("r", "t", () => {});
  pretender.send(null, await cipher.seal(key, "live/r", new TextEncoder().encode(JSON.stringify({ type: "hello", host: true }))));
  await settle();
  pretender.close();
  await settle();
  assert.equal(eye.editor.presentations.length, 3, "leaving after a forged hello cannot clear the authenticated presenter's state");
  raw.close();
  await settle();
  assert.deepEqual(eye.editor.presentations.at(-1), { type: "reset" });
});

test("a late viewer follows the current slide once the sealed drawing arrives", async () => {
  const { live } = room();
  const { key, editor, viewer, presentation } = await signedRoom();
  const host = person(live, "host", [el("frame", "slide", 1, { type: "frame" })], key, true, { ...editor, ...presentation });
  host.start();
  await settle();
  const first = person(live, "first", [], key, false, { ...viewer, presentPub: presentation.presentPub });
  first.start();
  await settle();
  host.session.slide(0);
  await host.tick();
  const late = person(live, "late", [], key, false, { ...viewer, presentPub: presentation.presentPub });
  const shown = [];
  late.editor.slides = () => late.editor.liveElements().filter((e) => e.type === "frame");
  late.editor.showSlide = (id) => shown.push(id);
  const following = createLivePresentation({ editor: late.editor, onState() {}, onLaser() {} });
  late.editor.onPresentation = following.receive;
  late.start();
  await settle();
  assert.deepEqual(shown, []);
  await host.tick();
  assert.deepEqual(shown, ["frame"]);
});

test("a host reconnecting sends the slide it is showing to the guests still there", async () => {
  const { live, ids, reconnect } = room();
  const { key, editor, viewer, presentation } = await signedRoom();
  const host = person(live, "host", [], key, true, { ...editor, ...presentation });
  const guest = person(live, "guest", [], key, false, { ...viewer, presentPub: presentation.presentPub });
  host.start();
  guest.start();
  await settle();
  host.session.slide(1);
  await host.tick();
  assert.deepEqual(guest.editor.presentations, [{ type: "slide", n: 1 }]);
  reconnect(ids[0]); // the socket returns: a new welcome, with the guests still in the room
  await settle();
  assert.deepEqual(guest.editor.presentations.at(-1), { type: "slide", n: 1 });
  assert.equal(guest.editor.presentations.length, 2);
});

test("a presentation can end: guests stop following and late joiners get no stale slide", async () => {
  const { live, seen } = room();
  const { key, editor, viewer, presentation } = await signedRoom();
  const host = person(live, "host", [], key, true, { ...editor, ...presentation });
  const guest = person(live, "guest", [], key, false, { ...viewer, presentPub: presentation.presentPub });
  host.start();
  guest.start();
  await settle();
  host.session.slide(1);
  await host.tick();
  assert.deepEqual(guest.editor.presentations, [{ type: "slide", n: 1 }]);
  host.session.slide(null);
  await host.tick();
  assert.deepEqual(guest.editor.presentations.at(-1), { type: "reset" });
  const late = person(live, "late", [], key, false, { ...viewer, presentPub: presentation.presentPub });
  late.start();
  await settle();
  assert.deepEqual(late.editor.presentations, []);
  host.session.laser(0.5, 0.5);
  const quiet = seen.length;
  await host.tick();
  assert.equal(seen.length, quiet);
});

test("a guest replaying the host's sealed slide cannot move the viewers", async () => {
  const { live, seen } = room();
  const { key, editor, viewer, presentation } = await signedRoom();
  const host = person(live, "host", [], key, true, { ...editor, ...presentation });
  const guest = person(live, "guest", [], key, false, { ...viewer, presentPub: presentation.presentPub });
  host.start();
  guest.start();
  await settle();
  host.session.slide(0);
  await host.tick();
  const sealed = await (async () => {
    for (const frame of seen) {
      try {
        if (JSON.parse(new TextDecoder().decode(await cipher.open(key, "live/r", frame.slice(8)))).type === "slide") return frame.slice(8);
      } catch {}
    }
    return null;
  })();
  assert.ok(sealed);
  const replayer = live.join("r", "t", () => {});
  await settle();
  const before = guest.editor.presentations.length;
  replayer.send(null, sealed); // the bytes are genuine, but they come from another member now
  await settle();
  assert.equal(guest.editor.presentations.length, before);
  replayer.close();
});

test("legacy rooms cannot impersonate a presenter, and a host without its presentation key sends nothing", async () => {
  const { live, seen } = room();
  const { key, editor, viewer, presentation } = await signedRoom();
  const host = person(live, "host", [], key, true, { ...editor, ...presentation });
  const legacy = person(live, "legacy", [], key, false, viewer);
  host.start();
  legacy.start();
  await settle();
  host.session.slide(0);
  await host.tick();
  assert.deepEqual(legacy.editor.presentations, []);
  const forger = person(live, "forger", [], key, true, { ...editor, presentPub: presentation.presentPub });
  forger.start();
  await settle();
  const before = seen.length;
  forger.session.slide(0);
  forger.session.laser(0.5, 0.5);
  await forger.tick();
  assert.equal(seen.length, before);
});
