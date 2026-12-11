// Drawing together (R10): sends this person's changes, pointer and chat messages to the room, and shows the
// others'. It saves nothing: each participant's sync engine stores the drawing as usual, merging.

const SEND_EVERY = 100; // changes and pointer at most 10 times a second (D12)
const MAX_SEALED = 900 * 1024; // under the relay's message limit
const MAX_TEXT = 2000; // of a chat message, and
const MAX_NAME = 60; // of who wrote it

const stamp = (element) => `${element.version}:${element.versionNonce}`;
const isElement = (el) => typeof el?.id === "string" && Number.isInteger(el.version);

/**
 * @param {object} deps
 * @param {import("../ports/room.js").Rooms} deps.rooms
 * @param {import("../ports/cipher.js").Cipher} deps.cipher
 * @param {import("../ports/editor.js").LiveEditor} deps.editor
 * @param {import("../ports/clock.js").Clock} deps.clock
 * @param {() => string} deps.name   how the others see this person
 * @param {{ onSend: (say: (text: string) => void) => void, show: (others: number) => void, add: (message: object) => void, hide: () => void }} [deps.chat]
 */
export function createLive({ rooms, cipher, editor, clock, name, chat }) {
  let session = null;
  chat?.onSend(say);

  // Who is here changed.
  function showPeople(current) {
    editor.setCollaborators(current.people);
    chat?.show(current.people.size);
  }

  function join(space) {
    if (session?.space.id === space.id) return;
    leave();
    const joined = {
      space, channel: null, id: null,
      sent: new Map(), files: new Set(), // what the room already has
      people: new Map(), // peer id -> what the editor shows of them
      pointer: null, changeTimer: null, pointerTimer: null,
      outbox: Promise.resolve(), inbox: Promise.resolve(), // sealing is async: keep the order
    };
    session = joined;
    // Only once the editor can take what arrives.
    editor.ready().then(() => {
      if (session !== joined) return;
      joined.channel = rooms.open(space, {
        welcome(id, peers) {
          joined.id = id;
          joined.people = new Map(peers.map((peer) => [peer, {}]));
          showPeople(joined);
          if (peers.length) introduce(joined);
        },
        join(id) {
          joined.people.set(id, {});
          showPeople(joined);
          introduce(joined);
        },
        leave(id) {
          joined.people.delete(id);
          showPeople(joined);
        },
        // Cut off: nothing can be sent until the next welcome.
        down() {
          if (!joined.id) return;
          joined.id = null;
          joined.people = new Map();
          showPeople(joined);
        },
        message(bytes) {
          joined.inbox = joined.inbox.then(() => receive(joined, bytes)).catch((err) => console.error(err));
        },
      });
    });
  }

  function leave() {
    if (!session) return;
    clock.clearTimeout(session.changeTimer);
    clock.clearTimeout(session.pointerTimer);
    session.channel?.close();
    session = null;
    editor.setCollaborators(new Map());
    chat?.hide();
  }

  function say(text) {
    const current = session;
    if (!current?.id || !current.people.size) return;
    const message = text.slice(0, MAX_TEXT);
    post(current, { type: "chat", username: name(), text: message });
    chat?.add({ name: name(), text: message, own: true });
  }

  const context = (current) => `${current.space.id}/room`;

  function post(current, message) {
    current.outbox = current.outbox.then(async () => {
      const seal = (value) => cipher.seal(current.space.key, context(current), new TextEncoder().encode(JSON.stringify(value)));
      let sealed = await seal({ ...message, from: current.id });
      // Large pictures do not fit: the others get them with the next save.
      if (sealed.length > MAX_SEALED && message.files) sealed = await seal({ ...message, files: {}, from: current.id });
      if (session === current && sealed.length <= MAX_SEALED) current.channel.send(sealed);
    }).catch((err) => console.error(err));
  }

  // Everything, for someone who just arrived (or after reconnecting).
  function introduce(current) {
    current.sent.clear();
    current.files.clear();
    sendChanges(current);
    sendPresence(current);
  }

  function sendChanges(current) {
    current.changeTimer = null;
    const elements = editor.elements().filter((el) => current.sent.get(el.id) !== stamp(el));
    const files = Object.fromEntries(Object.entries(editor.files()).filter(([id]) => !current.files.has(id)));
    if (!elements.length && !Object.keys(files).length) return;
    for (const el of elements) current.sent.set(el.id, stamp(el));
    for (const id of Object.keys(files)) current.files.add(id);
    post(current, { type: "scene", elements, files });
  }

  function sendPresence(current) {
    current.pointerTimer = null;
    post(current, { type: "presence", username: name(), ...current.pointer });
  }

  async function receive(current, bytes) {
    if (session !== current) return;
    const message = JSON.parse(new TextDecoder().decode(await cipher.open(current.space.key, context(current), bytes)));
    if (session !== current) return;
    if (message.type === "scene" && Array.isArray(message.elements)) {
      const elements = message.elements.filter(isElement);
      for (const el of elements) current.sent.set(el.id, stamp(el)); // not to be sent back
      for (const id of Object.keys(message.files ?? {})) current.files.add(id);
      editor.applyRemote(elements, message.files ?? {});
    } else if (message.type === "presence" && current.people.has(message.from)) {
      const { username, pointer, button, selectedElementIds } = message;
      current.people.set(message.from, { username, pointer, button, selectedElementIds });
      editor.setCollaborators(current.people);
    } else if (message.type === "chat" && typeof message.text === "string") {
      chat?.add({ name: String(message.username ?? "").slice(0, MAX_NAME), text: message.text.slice(0, MAX_TEXT) });
    }
  }

  return {
    join,
    leave,
    /** The drawing may have changed here. */
    changed() {
      const current = session;
      if (current?.id) current.changeTimer ??= clock.setTimeout(() => sendChanges(current), SEND_EVERY);
    },
    /** This person's pointer moved. */
    pointed(pointer, button, selectedElementIds) {
      const current = session;
      if (!current?.id || !current.people.size) return;
      current.pointer = { pointer, button, selectedElementIds };
      current.pointerTimer ??= clock.setTimeout(() => sendPresence(current), SEND_EVERY);
    },
  };
}
