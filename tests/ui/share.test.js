// The link dialog shows how long each link lasts, sends the chosen lifetime, and still offers removal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { installFakeDom } from "../fakes/fake-dom.js";

const { document } = installFakeDom();
globalThis.location = { origin: "https://skizz.pages.dev" };
globalThis.CSS = { escape: (text) => text };
globalThis.MutationObserver = class { observe() {} };
globalThis.HTMLSelectElement = { prototype: { get value() { return this.chosen ?? ""; }, set value(v) { this.chosen = v; } } };
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async () => { throw new Error("denied by the test"); } } } });

const { createShare } = await import("../../src/ui/share.js");
const { t, uiLanguage } = await import("../../src/ui/i18n.js");
const $ = (id) => document.getElementById(id);

const DAY = 24 * 60 * 60 * 1000;
const PLAN = "work/plan.excalidraw";
const waitFor = async (done) => {
  for (let i = 0; i < 100 && !done(); i++) await new Promise((run) => setTimeout(run, 2));
};

test("the link dialog offers a lifetime, sends it, and shows each link's expiry and removal", async () => {
  const now = Date.now();
  const records = [
    { id: "up", kind: "share", key: "k1", mode: "read", comments: "anyone", path: PLAN, expiresAt: now + DAY },
    { id: "past", kind: "share", key: "k2", mode: "read", comments: "off", path: PLAN, expiresAt: now - DAY },
    { id: "none", kind: "share", key: "k3", mode: "edit", comments: "off", path: PLAN },
  ];
  const created = [];
  const revoked = [];
  const sharing = {
    load: async () => {},
    links: () => records.filter((r) => !revoked.includes(r.id)),
    create: async (path, options) => {
      const record = { id: `new${created.length}`, kind: "share", key: "k", path, mode: options.mode, comments: options.comments, ...(options.expiresIn !== undefined && { expiresAt: Date.now() + options.expiresIn }) };
      created.push({ path, options });
      records.push(record);
      return record;
    },
    revoke: async (id) => revoked.push(id),
  };
  const share = createShare({ sharing });
  const expiry = $("shareExpiry");
  assert.equal($("shareExpiryName").textContent, t("share.expiry30d")); // the card starts on the default lifetime

  await share.open(PLAN);
  const date = (ms) => new Date(ms).toLocaleDateString(uiLanguage(), { dateStyle: "medium" });
  const text = $("shareLinks").textContent;
  assert.equal(text.includes(t("share.expiresOn", { date: date(now + DAY) })), true);
  assert.equal(text.includes(t("share.expiredOn", { date: date(now - DAY) })), true);
  assert.equal(text.includes(t("share.noExpiry")), true);
  // Every row, expired included, keeps its revoke button; removing an expired one takes it off the list.
  assert.equal($("shareLinks").children.length, 3);
  for (const row of $("shareLinks").children) assert.equal(row.children.some((part) => part.className.includes("revoke")), true);
  const pastRow = $("shareLinks").children[1];
  const quiet = console.error;
  console.error = () => {};
  try {
    pastRow.children.find((part) => part.className.includes("revoke")).click();
    await waitFor(() => revoked.length === 1 && $("shareLinks").children.length === 2);
    assert.deepEqual(revoked, ["past"]);
    assert.equal($("shareLinks").children.length, 2);

    // Each choice paints its card and reaches the server side as the matching lifetime.
    for (const [value, label, ms] of [["24h", "share.expiry24h", DAY], ["7d", "share.expiry7d", 7 * DAY], ["30d", "share.expiry30d", 30 * DAY], ["never", "share.expiryNever", undefined]]) {
      expiry.value = value;
      expiry.fire("change");
      assert.equal($("shareExpiryName").textContent, t(label));
      const before = created.length;
      $("shareCreate").click();
      await waitFor(() => created.length === before + 1 && $("shareCreate").getAttribute("data-working") === null);
      assert.equal(created.length, before + 1);
      const sent = created.at(-1).options;
      if (ms === undefined) assert.equal("expiresIn" in sent, false);
      else assert.equal(sent.expiresIn, ms);
    }
  } finally {
    console.error = quiet;
  }
});
