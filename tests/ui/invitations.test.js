import { test } from "node:test";
import assert from "node:assert/strict";
import { createInvitations } from "../../src/ui/invitations.js";

const KEY = "k".repeat(43);

test("an invitation waits for the sign-in and is asked about once", () => {
  globalThis.location = { hash: `#join=space.${KEY}.${KEY}.team%20notes`, pathname: "/" };
  globalThis.history = { replaceState: () => { location.hash = ""; } };
  const kept = new Map();
  const store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
  const asked = [];
  let signedIn = false;
  const invitations = createInvitations({ store, signedIn: () => signedIn, askJoin: (name) => asked.push(name), join: async () => {} });

  invitations.keepFromAddress();
  assert.equal(location.hash, "");
  invitations.offer();
  assert.deepEqual(asked, []);
  signedIn = true;
  invitations.offer();
  invitations.offer();
  assert.equal(asked.length, 1);
});
