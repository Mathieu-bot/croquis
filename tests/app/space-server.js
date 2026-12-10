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
  let left = Infinity; // requests answered before the network drops

  const fetchFn = async (path, init) => {
    if (down || left-- <= 0) throw new TypeError("fetch failed");
    if (init.body !== undefined) sent.push(init.body);
    return handleSpaces({ request: new Request(ORIGIN + path, { ...init, headers: { Origin: ORIGIN, ...init.headers } }), env });
  };

  return {
    sent,
    setDown: (value) => (down = value),
    failAfter: (requests) => (left = requests),
    /** A client signed in as `login`, or anonymous. */
    client(login, id = 1) {
      return createServerClient({ fetchFn, getTicket: async () => (login ? signTicket(SECRET, { id, login }) : null) });
    },
  };
}
