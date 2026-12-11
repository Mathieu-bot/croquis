// Drawing together: changes, pointers and views sent sealed with the room's key, merged element by element.
// Pacing is one tick: at most one message of each kind a tick, which keeps well under the relay's limit.

const TICK = 100;
const MAX_SEALED = 1_000_000; // under the relay's 1 MiB a message
const BATCH = 500; // elements a message
const stamp = (element) => `${element.version}:${element.versionNonce}`;

/**
 * @param {object} deps
 * @param {import("../ports/live.js").Live} deps.live
 * @param {import("../ports/cipher.js").Cipher} deps.cipher
 * @param {object} deps.editor   liveElements, applyRemote, setCollaborators, files, addFiles, viewport, showViewport
 * @param {(run: () => void) => () => void} [deps.every]   calls `run` each tick until the returned stop
 * @param {(others: number) => void} [deps.onPeers]
 * @param {(reason: string) => void} [deps.onClosed]   the session ended by itself
 */
export function createLiveSession({ live, cipher, editor, onPeers = () => {}, onClosed = () => {}, every = (run) => {
  const timer = setInterval(run, TICK);
  return () => clearInterval(timer);
} }) {
  let current = null; // a session that stopped never touches the editor again: it may show another drawing

  const context = (s) => `live/${s.room}`;

  // Sent in the order asked, whatever each one takes to seal.
  function send(s, message, to = null) {
    s.outgoing = s.outgoing.then(async () => {
      const sealed = await cipher.seal(s.key, context(s), new TextEncoder().encode(JSON.stringify(message)));
      if (current === s && sealed.length <= MAX_SEALED) s.connection.send(to, sealed);
    }).catch((err) => console.error(err));
  }

  function publish(s) {
    editor.setCollaborators(new Map([...s.peers].map(([id, p]) => [id, { socketId: id, id, username: p.name, pointer: p.pointer, button: p.button, selectedElementIds: p.selected }])));
    onPeers(s.peers.size);
  }

  function sendScene(s, elements, to = null) {
    for (let at = 0; at < elements.length; at += BATCH) send(s, { type: "scene", elements: elements.slice(at, at + BATCH) }, to);
  }

  const handlers = {
    hello: (s, peer, { name }) => {
      peer.name = String(name).slice(0, 40);
      publish(s);
    },
    scene: (s, peer, { elements }) => {
      if (!Array.isArray(elements)) return;
      for (const element of elements) s.known.set(element.id, stamp(element));
      editor.applyRemote(elements);
      s.dirty = true; // what is newer here goes back
    },
    file: (s, peer, { file }) => {
      s.sentFiles.add(file.id);
      editor.addFiles([file]);
    },
    pointer: (s, peer, { pointer, button, selected }) => {
      Object.assign(peer, { pointer, button, selected });
      publish(s);
    },
    viewport: (s, peer, { view }, from) => from === s.following && editor.showViewport(view),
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
    const peer = s.peers.get(from);
    if (current === s && peer) handlers[message?.type]?.(s, peer, message, from);
  }

  const events = {
    welcome(s, { you, peers }) {
      s.me = you;
      s.order = [...peers, you];
      s.peers = new Map(peers.map((id) => [id, {}]));
      s.known.clear(); // whatever was drawn while away is sent again, and merged
      s.sentFiles.clear();
      s.dirty = true;
      send(s, { type: "hello", name: s.name });
      publish(s);
    },
    join(s, { id }) {
      s.order.push(id);
      s.peers.set(id, {});
      send(s, { type: "hello", name: s.name }, id);
      // The oldest in the room gives the newcomer the drawing, so it is sent once.
      if (s.order[0] === s.me) {
        sendScene(s, editor.liveElements(), id);
        for (const file of Object.values(editor.files())) send(s, { type: "file", file }, id);
      }
      publish(s);
    },
    leave(s, { id }) {
      s.order = s.order.filter((other) => other !== id);
      s.peers.delete(id);
      s.followers.delete(id);
      if (s.following === id) s.following = null;
      publish(s);
    },
    offline(s) {
      s.peers.clear();
      s.followers.clear();
      publish(s);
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
    if (s.dirty) {
      s.dirty = false;
      const changed = editor.liveElements().filter((element) => s.known.get(element.id) !== stamp(element));
      for (const element of changed) s.known.set(element.id, stamp(element));
      if (changed.length) sendScene(s, changed);
    }
    if (s.ticks % 3 === 0) { // images are large: one at a time, once each
      const file = Object.values(editor.files()).find((f) => !s.sentFiles.has(f.id));
      if (file) {
        s.sentFiles.add(file.id);
        send(s, { type: "file", file });
      }
    }
    if (s.pointer) {
      send(s, { type: "pointer", ...s.pointer });
      s.pointer = null;
    }
    if (s.followers.size && s.ticks % 2 === 0) {
      const view = editor.viewport();
      if (view && JSON.stringify(view) !== s.view) {
        s.view = JSON.stringify(view);
        for (const id of s.followers) send(s, { type: "viewport", view }, id);
      }
    }
  }

  function stop() {
    const s = current;
    if (!s) return;
    current = null;
    s.stopTicking();
    s.connection.close();
    editor.setCollaborators(new Map());
    onPeers(0);
  }

  return {
    stop,

    get active() {
      return current !== null;
    },

    /** Joins a room; the drawing now open is the one drawn together. */
    start({ room, token, key, name }) {
      stop();
      const s = { room, key, name, me: null, order: [], peers: new Map(), known: new Map(), sentFiles: new Set(), followers: new Set(), following: null, view: "", pointer: null, dirty: false, ticks: 0, outgoing: Promise.resolve(), incoming: Promise.resolve() };
      current = s;
      s.connection = live.join(room, token, (event) => {
        s.incoming = s.incoming.then(() => current === s && events[event.type]?.(s, event)).catch((err) => console.error(err));
      });
      s.stopTicking = every(() => tick(s));
    },

    rename(name) {
      if (!current) return;
      current.name = name;
      send(current, { type: "hello", name });
    },

    /** The open drawing may have changed. */
    changed() {
      if (current) current.dirty = true;
    },

    pointer({ pointer, button, selected }) {
      if (current) current.pointer = { pointer, button, selected };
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
