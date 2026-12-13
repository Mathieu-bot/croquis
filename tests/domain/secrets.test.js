// What looks like a password or a key, to be said before a text leaves for an AI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { secretIn } from "../../src/domain/secrets.js";

// Put together here so that no scanner takes these made-up values for real ones.
const made = (...parts) => parts.join("");

test("passwords, keys, tokens and card numbers are seen, and shown masked", () => {
  for (const text of [
    made("sk-", "abcdefghijklmnopqrstuvwx"),
    made("AIza", "a".repeat(35)),
    made("ghp_", "A1".repeat(18)),
    made("github_pat_", "A1".repeat(20)),
    made("AKIA", "ABCDEFGHIJKLMNOP"),
    made("-----BEGIN RSA ", "PRIVATE KEY-----"),
    made("eyJ", "hbGciOiJIUzI1NiJ9", ".eyJ", "zdWIiOiIxMjM0NTYifQ", ".c2lnbmF0dXJlLWhlcmU"),
    made("postgres://admin:", "s3cret", "@db.example/app"),
    "Mot de passe : azerty",
    "password=hunter2!",
    made("GITHUB_TOKEN=", "abc123def456"),
    "Carte 4242 4242 4242 4242",
  ]) {
    const found = secretIn(`Notes du cours\n${text}\nfin`);
    assert.ok(found, text);
    assert.ok(found.length <= 8 && found.endsWith("…"), `${text} → ${found}`);
  }
});

test("ordinary course notes raise no alarm", () => {
  for (const text of [
    "Le mot de passe doit être long.",
    "Token: the smallest unit a model reads",
    "Clé primaire : identifiant unique",
    "Secret : la motivation de l'équipe",
    "Réunion du 2026-12-13 à 14:30, salle 4242",
    "ISBN 978-2-07-036822-8, budget 1 250 000 Ar",
    "https://example.com/a:b@c",
    "",
  ]) assert.equal(secretIn(text), null, text);
});
