// The real client and the real server functions, joined in memory on the D1 stand-in.
import { handleSpaces } from "../../functions/_lib/spaces.js";
import { signTicket } from "../../functions/_lib/ticket.js";
import { createServerClient } from "../../src/adapters/server-client.js";
import { createD1 } from "../fakes/d1.js";

const ORIGIN = "https://skizz.pages.dev";
const SECRET = "ticket-secret";

export function createSpaceServer() {
  const env = { DB: createD1(), TICKET_SECRET: SECRET };
  const sent = []; // every request body, to check what leaves the device
  let down = false;
  let requests = 0;
  let left = Infinity; // requests answered before the network drops

  const fetchFn = async (path, init) => {
    requests++;
    if (down || left-- <= 0) throw new TypeError("fetch failed");
    if (init.body !== undefined) sent.push(init.body);
    return handleSpaces({ request: new Request(ORIGIN + path, { ...init, headers: { Origin: ORIGIN, ...init.headers } }), env });
  };

  return {
    sent,
    /** What a server can do on its own: lose a document. */
    drop: (id, docId) => env.DB.prepare("DELETE FROM docs WHERE space_id = ? AND doc_id = ?").bind(id, docId).run(),
    requests: () => requests,
    setDown: (value) => (down = value),
    failAfter: (requests) => (left = requests),
    /** A client signed in as `login`, or anonymous. */
    client(login, id = 1) {
      return createServerClient({ fetchFn, getTicket: async () => (login ? signTicket(SECRET, { id, login }) : null) });
    },
  };
}

/** A client whose server tells it `change(docId, meta)` about each document: new fields, or null to leave it out. */
export function lying(spaces) {
  const liar = {
    ...spaces,
    change: (doc) => doc,
    served: new Map(), // docId -> the answer to give instead of the stored one
    describe: async (id) => {
      const meta = await spaces.describe(id);
      return { ...meta, docs: meta.docs.map((doc) => liar.change(doc)).filter(Boolean) };
    },
    readDoc: async (id, docId, known) => {
      const old = liar.served.get(docId);
      return old ? (old.version === known ? null : old) : spaces.readDoc(id, docId, known);
    },
  };
  return liar;
}
