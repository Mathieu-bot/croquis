// A phone as the remote of a presentation: commands one way, the slide's state (with the notes) the other.
// Sealed with the room's key like live drawing, so the relay sees neither. Only the listed commands do anything.

const COMMANDS = ["next", "previous", "first", "last", "start", "stop"];
const MAX_NAME = 100;
const MAX_NOTES = 5000;

const whole = (value) => Number.isInteger(value) && value >= 0 && value < 100_000;

/** Only a well-formed state reaches the screen; text is cut to a length a message and a phone can hold. */
function clean(message) {
  if (message?.type !== "state" || typeof message.active !== "boolean" || !whole(message.number) || !whole(message.count)) return null;
  if (typeof message.name !== "string" || typeof message.notes !== "string") return null;
  return { active: message.active, number: message.number, count: message.count, name: message.name.slice(0, MAX_NAME), notes: message.notes.slice(0, MAX_NOTES) };
}

/** @param {{ live: import("../ports/live.js").Live, cipher: import("../ports/cipher.js").Cipher }} deps */
export function createRemote({ live, cipher }) {
  function connect({ room, token, key, onMessage, onEvent }) {
    const context = `remote/${room}`;
    let chain = Promise.resolve();
    let connection = null;
    const queue = (work) => (chain = chain.then(work).catch((err) => console.error(err)));
    connection = live.join(room, token, (event) => {
      if (event.type !== "msg") return onEvent(event, (to, message) => send(to, message));
      queue(async () => {
        let message;
        try {
          message = JSON.parse(new TextDecoder().decode(await cipher.open(key, context, event.bytes)));
        } catch {
          return; // not sealed with this room's key: nothing to answer
        }
        onMessage(message);
      });
    });
    const send = (to, message) => queue(async () => connection.send(to, await cipher.seal(key, context, new TextEncoder().encode(JSON.stringify(message)))));
    return { send, close: () => connection.close() };
  }

  return {
    /**
     * The presenting side.
     * @param {{ control: Record<string, () => void>, state: () => { active: boolean, number: number, count: number, name: string, notes: string } }} options
     */
    host({ room, token, key, control, state }) {
      const tell = (to = null) => link.send(to, { type: "state", ...state() });
      const link = connect({
        room, token, key,
        onEvent: (event) => event.type === "join" && tell(event.id), // a phone arrives: it learns where things are
        onMessage: (message) => {
          if (message?.type !== "go" || !COMMANDS.includes(message.to)) return;
          control[message.to]();
          tell();
        },
      });
      return { changed: () => tell(), close: link.close };
    },

    /** The phone's side: `onState` gets each state; `go` sends a command. */
    phone({ room, token, key, onState, onClosed }) {
      let last = null;
      const link = connect({
        room, token, key,
        onEvent: (event) => event.type === "closed" && onClosed(event.reason),
        onMessage: (message) => {
          const state = clean(message);
          if (state) onState((last = state));
        },
      });
      return { go: (to) => COMMANDS.includes(to) && link.send(null, { type: "go", to }), close: link.close, last: () => last };
    },
  };
}
