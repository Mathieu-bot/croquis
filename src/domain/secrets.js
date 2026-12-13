// Spots what looks like a password or a key in a text about to be sent to an AI. A warning, never a block:
// a false alarm costs one more click.

const PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:sk-[\w-]{20,}|AIza[\w-]{35}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|AKIA[0-9A-Z]{16}|xox[abpr]-[A-Za-z0-9-]{10,}|glpat-[\w-]{20,})/,
  /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/,
  /\bBearer [\w.-]{20,}/,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s/@]+@/i,
  // "password: …" with any value; for words that courses also use, only a value with a digit or a symbol.
  /(?<![a-zà-ÿ])(?:mot de passe|mdp|password|passwd|pwd)\s*[:=]\s*\S{4,}/i,
  /(?<![a-zà-ÿ])(?:secret|token|jeton|api[ _-]?key|clé (?:d'|d’)?(?:api|secrète))\s*[:=]\s*(?=\S*[\d!@#$%^&*+=])\S{8,}/i,
];

// Card numbers: 13 to 19 digits, perhaps in groups, that pass the check digit every card has.
const CARDS = /\b[3-6]\d{3}(?:[ -]?\d){9,15}\b/g;

function passesLuhn(digits) {
  let sum = 0;
  [...digits].reverse().forEach((digit, i) => (sum += i % 2 ? [0, 2, 4, 6, 8, 1, 3, 5, 7, 9][digit] : Number(digit)));
  return sum % 10 === 0;
}

/** The first few characters of what looks secret in `text`, to find it without showing it; or null. */
export function secretIn(text) {
  const found = PATTERNS.map((pattern) => text.match(pattern)?.[0]).find(Boolean)
    ?? (text.match(CARDS) ?? []).find((number) => passesLuhn(number.replace(/\D/g, "")));
  return found ? `${found.slice(0, 5)}…` : null;
}
