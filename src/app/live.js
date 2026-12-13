// Drawing together: changes, pointers and views sent sealed with the room's key, merged element by element.
// Pacing is one tick: at most one message of each kind a tick, which keeps well under the relay's limit.

const TICK = 100;
const MAX_SEALED = 1_000_000; // under the relay's 1 MiB a message
const BATCH = 300_000; // characters of elements, or of one image, a message: under the limit even uncompressed
const MAX_PARTS = 30; // about 9 MB of image, above what the editor accepts
const MAX_ARRIVING = 20; // images half received at once
const SIGNED = ["scene", "file", "end", "slide", "laser"]; // only holders of the private key may edit; the host's presenter key presents and ends
const PRESENTATION = ["slide", "laser"];
const stamp = (element) => `${element.version}:${element.versionNonce}`;
// What others send is theirs to forge: only well-formed values reach the editor.
const finite = (...values) => values.every(Number.isFinite);
const plain = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : undefined);
const slideNumber = (n) => Number.isInteger(n) && n >= 0 && n < 100_000;
const point = (x, y) => finite(x, y) && x >= 0 && x <= 1 && y >= 0 && y <= 1;

/**
 * @param {object} deps
 * @param {import("../ports/live.js").Live} deps.live
 * @param {import("../ports/cipher.js").Cipher} deps.cipher
 * @param {object} deps.editor   liveElements, applyRemote, setCollaborators, files, addFiles, viewport, showViewport
 * @param {(run: () => void) => () => void} [deps.every]   calls `run` each tick until the returned stop
 * @param {(state: { online: boolean, hostHere: boolean }) => void} [deps.onState]   the connection, and whether who saves is there
 * @param {(reason: string) => void} [deps.onClosed]   the session ended by itself
 */
export function createLiveSession({ live, cipher, editor, onPresentation = () => {}, onState = () => {}, onClosed = () => {}, every = (run) => {
  const timer = setInterval(run, TICK);
  return () => clearInterval(timer);
} }) {
  let current = null; // a session that stopped never touches the editor again: it may show another drawing

  const context = (s) => `live/${s.room}`;
  const helloContext = (s) => `${context(s)}/hello`;

  // A hello's write and host claims decide who gives the drawing and who may end the session: each is bound to
  // its sender and the room by the key that grants it, so a viewer cannot claim either. An older room has no
  // keys to check against: its hello stays unsigned and trusted as before.
  async function helloProofs(s) {
    if (!s.pub || !s.me) return undefined;
    const claims = new TextEncoder().encode(`${s.me}:${s.write === true}:${s.host === true}`);
    const sign = (key) => cipher.sign(key, helloContext(s), claims);
    const host = s.presentPriv ?? s.priv; // an older room has no presenter key: its editing key stood for the host
    return {
      ...(s.write && s.priv && { write: await sign(s.priv) }),
      ...(s.host && host && { host: await sign(host) }),
    };
  }

  // Sent in the order asked, whatever each one takes to seal.
  // The sealed bytes of a message; the ones that change the drawing carry a signature when the room has a signer.
  async function pack(s, message) {
    const presenting = PRESENTATION.includes(message.type);
    const body = message.type === "hello"
      ? { ...message, write: s.write === true, host: s.host === true, proofs: await helloProofs(s) }
      : presenting ? { ...message, me: s.me } : message; // bound to its sender: a copied frame replayed by someone else is refused
    const bytes = new TextEncoder().encode(JSON.stringify(body));
    const priv = presenting ? s.presentPriv : s.priv;
    const signed = SIGNED.includes(message.type) && priv ? new TextEncoder().encode(JSON.stringify({ ...body, sig: await cipher.sign(priv, context(s), bytes) })) : bytes;
    return cipher.seal(s.key, context(s), signed);
  }

  function send(s, message, to = null) {
    if (SIGNED.includes(message.type) && !s.write) return; // a viewer has nothing to say about the drawing
    s.outgoing = s.outgoing.then(async () => {
      const sealed = await pack(s, message);
      if (current !== s) return;
      if (sealed.length > MAX_SEALED) return console.warn(`Too large to send live: ${message.type}`);
      s.connection.send(to, sealed);
    }).catch((err) => console.error(err));
  }

  function publish(s) {
    editor.setCollaborators(new Map([...s.peers].map(([id, p]) => [id, { socketId: id, id, username: p.name, pointer: p.pointer, button: p.button, selectedElementIds: p.selected }])));
  }

  const hello = (s, to) => send(s, { type: "hello", name: s.name, host: s.host, write: s.write }, to);
  // A peer not heard from yet may be the host: only a room that is known to lack one says so.
  const tellState = (s, online = true) => onState({ online, hostHere: [...s.peers.values()].some((p) => p.host || p.name === undefined) });

  // Cut by size and queued: a tick sends one message, so a large drawing never floods the relay.
  function queueScene(s, elements, to = null) {
    let batch = [];
    let size = 0;
    const flush = () => batch.length && s.backlog.push({ message: { type: "scene", elements: batch }, to });
    for (const element of elements) {
      const length = JSON.stringify(element).length;
      if (size + length > BATCH) {
        flush();
        batch = [];
        size = 0;
      }
      batch.push(element);
      size += length;
    }
    flush();
  }

  // An image larger than a message leaves in parts, reassembled on the other side.
  function queueFile(s, file, to = null) {
    const parts = Math.ceil(file.dataURL.length / BATCH);
    if (parts > MAX_PARTS) return console.warn("Image too large to send live");
    for (let part = 0; part < parts; part++) s.backlog.push({ message: { type: "file", file: { ...file, dataURL: file.dataURL.slice(part * BATCH, (part + 1) * BATCH) }, part, parts }, to });
  }

  const handlers = {
    slide: (s, peer, { n }, from) => {
      if (!peer.host || !(n === null || slideNumber(n))) return;
      s.presenter = from;
      s.slide = n;
      onPresentation(n === null ? { type: "reset" } : { type: "slide", n });
    },
    laser: (s, peer, { x, y }, from) => {
      if (!peer.host || !point(x, y)) return;
      s.presenter = from;
      onPresentation({ type: "laser", x, y });
    },
    hello: async (s, peer, { name, host, write, proofs }, from) => {
      peer.name = String(name).slice(0, 40);
      if (!s.pub) {
        peer.host = host === true;
        peer.write = write !== false;
      } else {
        const claims = new TextEncoder().encode(`${from}:${write === true}:${host === true}`);
        const proven = async (pub, signature) => Boolean(pub && typeof signature === "string" && (await cipher.verify(pub, helloContext(s), claims, signature)));
        peer.write = write === true && await proven(s.pub, proofs?.write);
        peer.host = host === true && await proven(s.presentPub ?? s.pub, proofs?.host);
      }
      publish(s);
      tellState(s);
    },
    scene: (s, peer, { elements }) => {
      if (!Array.isArray(elements)) return;
      const sound = elements.filter((element) => typeof element?.id === "string");
      for (const element of sound) s.known.set(element.id, stamp(element));
      editor.applyRemote(sound);
      onPresentation({ type: "refresh" }); // a slide may have arrived before its frame
      s.dirty = true; // what is newer here goes back
    },
    file: (s, peer, { file, part, parts }, from) => {
      if (typeof file?.id !== "string" || typeof file.dataURL !== "string") return;
      if (!Number.isInteger(parts) || parts > MAX_PARTS || !Number.isInteger(part) || part < 0 || part >= parts) return;
      const name = `${from}/${file.id}`;
      if (!s.arriving.has(name) && s.arriving.size >= MAX_ARRIVING) return;
      const got = s.arriving.get(name) ?? new Map();
      got.set(part, file.dataURL);
      if (got.size < parts) return s.arriving.set(name, got);
      s.arriving.delete(name);
      const dataURL = Array.from({ length: parts }, (_, i) => got.get(i)).join("");
      // An embedded image only: an address would make every viewer's browser fetch it.
      if (!dataURL.startsWith("data:image/")) return;
      s.sentFiles.add(file.id);
      editor.addFiles([{ ...file, dataURL }]);
    },
    end: (s, peer) => {
      if (!peer.host) return;
      stop();
      onClosed("ended");
    },
    pointer: (s, peer, { pointer, button, selected }) => {
      Object.assign(peer, { pointer: finite(pointer?.x, pointer?.y) ? pointer : undefined, button: button === "down" ? "down" : "up", selected: plain(selected) });
      publish(s);
    },
    viewport: (s, peer, { view }, from) => from === s.following && finite(view?.x, view?.y, view?.width, view?.height) && view.width > 0 && view.height > 0 && editor.showViewport(view),
    follow: (s, peer, { on }, from) => {
      if (on) s.followers.add(from);
      else s.followers.delete(from);
      s.view = ""; // a new follower is told where we look
    },
  };

  async function receive(s, from, bytes) {
    let message;
    try {
      message = JSON.parse(new TextDecoder().decode(await cipher.open(s.key, context(s), bytes)));
    } catch {
      return; // not sealed for this room: never applied
    }
    const presenting = PRESENTATION.includes(message?.type);
    if (presenting && !s.presentPub) return; // older rooms have no separately authenticated presenter
    const pub = presenting ? s.presentPub : s.pub;
    if (pub && SIGNED.includes(message?.type)) {
      const { sig, ...unsigned } = message;
      if (typeof sig !== "string" || !(await cipher.verify(pub, context(s), new TextEncoder().encode(JSON.stringify(unsigned)), sig))) return;
      message = unsigned;
    }
    if (presenting && message.me !== from) return; // a genuine frame copied to another member's socket is refused
    const peer = s.peers.get(from);
    if (current === s && peer) await handlers[message?.type]?.(s, peer, message, from);
  }

  const events = {
    welcome(s, { you, peers }) {
      s.me = you;
      s.order = [...peers, you];
      s.peers = new Map(peers.map((id) => [id, {}]));
      s.known.clear(); // whatever was drawn while away is sent again, and merged
      s.dirty = true;
      hello(s);
      if (s.slide !== null) send(s, { type: "slide", n: s.slide });
      publish(s);
      tellState(s);
    },
    join(s, { id }) {
      s.order.push(id);
      s.peers.set(id, {});
      hello(s, id);
      if (s.slide !== null) send(s, { type: "slide", n: s.slide }, id);
      // The oldest of those who can write gives the newcomer the drawing, so it is sent once.
      // In a signed room only a proven writer counts: one not heard from yet is not taken for one.
      const writers = s.order.filter((other) => (other === s.me ? s.write : s.pub ? s.peers.get(other)?.write === true : s.peers.get(other)?.write !== false));
      if (s.write && writers[0] === s.me) {
        const elements = editor.liveElements();
        queueScene(s, elements, id);
        const files = Object.values(editor.files());
        for (const file of files) queueFile(s, file, id); // to the newcomer only
        if (s.peers.size === 1) { // nobody else to tell
          for (const element of elements) s.known.set(element.id, stamp(element));
          for (const file of files) s.sentFiles.add(file.id);
        }
      }
      publish(s);
    },
    leave(s, { id }) {
      if (s.presenter === id) onPresentation({ type: "reset" });
      s.order = s.order.filter((other) => other !== id);
      s.peers.delete(id);
      s.followers.delete(id);
      if (s.following === id) s.following = null;
      publish(s);
      tellState(s);
    },
    offline(s) {
      s.presentation = null;
      onPresentation({ type: "reset" });
      // An image cut off half way starts over.
      for (const { message } of s.backlog) if (message.type === "file") s.sentFiles.delete(message.file.id);
      s.backlog = s.backlog.filter(({ message }) => message.type !== "file");
      s.peers.clear();
      s.followers.clear();
      publish(s);
      tellState(s, false);
    },
    msg: (s, { from, bytes }) => receive(s, from, bytes),
    closed(s, { reason }) {
      stop();
      onClosed(reason);
    },
  };

  function tick(s) {
    if (!s.peers.size) return;
    s.ticks++;
    if (s.dirty && !s.write) s.dirty = false;
    if (s.dirty) {
      s.dirty = false;
      const changed = editor.liveElements().filter((element) => s.known.get(element.id) !== stamp(element));
      for (const element of changed) s.known.set(element.id, stamp(element));
      if (changed.length) queueScene(s, changed);
    }
    for (const file of s.write ? Object.values(editor.files()) : []) {
      if (s.sentFiles.has(file.id)) continue;
      s.sentFiles.add(file.id);
      queueFile(s, file);
    }
    if (s.backlog.length) {
      const { message, to } = s.backlog.shift();
      send(s, message, to);
    }
    if (s.presentation) {
      send(s, s.presentation);
      s.presentation = null;
      s.pointer = null; // a laser replaces the ordinary pointer's slot
    } else if (s.pointer) {
      send(s, { type: "pointer", ...s.pointer });
      s.pointer = null;
    }
    if (s.followers.size && s.ticks % 2 === 0) {
      const view = editor.viewport();
      if (view && JSON.stringify(view) !== s.view) {
        s.view = JSON.stringify(view);
        send(s, { type: "viewport", view }); // once for all: only those following apply it
      }
    }
  }

  function stop() {
    const s = current;
    if (!s) return;
    current = null;
    s.stopTicking();
    onPresentation({ type: "reset" });
    editor.setCollaborators(new Map());
    const close = () => s.connection.close();
    if (!s.host || !s.peers.size) return close();
    // Nothing is saved without the host: the others are told it is over, after what was already sent.
    return s.outgoing
      .then(async () => s.connection.send(null, await pack(s, { type: "end" })))
      .catch((err) => console.error(err))
      .finally(close);
  }

  return {
    stop,

    get active() {
      return current !== null;
    },

    /** What a call needs to ride the same room. */
    get room() {
      return current && { room: current.room, token: current.token, key: current.key };
    },

    /** Resolves once what has been sent or received so far is done. */
    idle: () => Promise.all([current?.outgoing, current?.incoming]),

    /** Joins a room; the drawing now open is the one drawn together. */
    /** Whether a link lets its holder change the drawing: a signed room needs the private key; an older link had none. */
    canWrite: ({ pub, priv }) => !pub || Boolean(priv),

    start({ room, token, key, pub, priv, presentPub, presentPriv, name, host = false }) {
      stop();
      const s = { room, token, key, pub, priv, presentPub, presentPriv, write: !pub || Boolean(priv), name, host, slide: null, presentation: null, me: null, order: [], peers: new Map(), known: new Map(), sentFiles: new Set(), arriving: new Map(), backlog: [], followers: new Set(), following: null, view: "", pointer: null, dirty: false, ticks: 0, outgoing: Promise.resolve(), incoming: Promise.resolve() };
      current = s;
      s.connection = live.join(room, token, (event) => {
        s.incoming = s.incoming.then(() => current === s && events[event.type]?.(s, event)).catch((err) => console.error(err));
      });
      s.stopTicking = every(() => tick(s));
    },

    rename(name) {
      if (!current) return;
      current.name = name;
      hello(current);
    },

    /** The open drawing may have changed. */
    changed() {
      if (current) current.dirty = true;
    },

    pointer({ pointer, button, selected }) {
      if (current) current.pointer = { pointer, button, selected };
    },

    /** The host's slide (null ends the presentation) and laser share one paced slot; a slide is never displaced by a laser. */
    slide(n) {
      const s = current;
      if (n !== null && !slideNumber(n)) return;
      if (!s?.host || !s.write || !s.presentPriv) return;
      s.slide = n;
      s.presentation = { type: "slide", n };
    },

    laser(x, y) {
      const s = current;
      if (!s?.host || !s.write || !s.presentPriv || s.slide === null || !point(x, y) || s.presentation?.type === "slide") return;
      s.presentation = { type: "laser", x, y };
    },

    /** The editor's follow: their view becomes ours, until the editor says otherwise. */
    follow({ userToFollow, action }) {
      const s = current;
      if (!s) return;
      const on = action === "FOLLOW";
      s.following = on ? userToFollow.socketId : null;
      send(s, { type: "follow", on }, userToFollow.socketId);
    },
  };
}
