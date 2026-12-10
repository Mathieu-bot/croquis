// An invitation to a shared folder, from the address that carries it to the person's answer.
import { takeJoinLink } from "./address.js";

const STORE_KEY = "skizz-invitation";

/**
 * @param {object} deps
 * @param {Storage} deps.store   outlives the sign-in an invitation may need, whose return drops the address
 * @param {() => boolean} deps.signedIn
 * @param {(name: string, join: () => Promise<void>) => void} deps.askJoin
 * @param {(link: { id: string, key: string, invite: string, name: string }) => Promise<void>} deps.join
 */
export function createInvitations({ store, signedIn, askJoin, join }) {
  return {
    /** Sets aside the invitation in the address, if there is one. */
    keepFromAddress() {
      const link = takeJoinLink();
      if (link) store.setItem(STORE_KEY, JSON.stringify(link));
    },

    /** Asks once about the invitation set aside, as soon as someone is signed in. */
    offer() {
      const link = JSON.parse(store.getItem(STORE_KEY) || "null");
      if (!link || !signedIn()) return;
      store.removeItem(STORE_KEY);
      askJoin(link.name, () => join(link));
    },
  };
}
