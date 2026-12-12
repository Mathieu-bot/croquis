// The looks a slide can have: a named one, or the colours and font the reader asked for.

export const FONTS = { hand: 5, normal: 6, code: 8 }; // Excalidraw's font families

const theme = (background, ink, muted, palette, font = "hand", round = true) => ({ background, ink, muted, palette, font, round });

export const THEMES = {
  light: theme("#ffffff", "#1e1e1e", "#495057", [["#e7f5ff", "#1971c2"], ["#ebfbee", "#2f9e44"], ["#fff9db", "#f08c00"], ["#fff0f6", "#c2255c"], ["#f3f0ff", "#6741d9"], ["#e6fcf5", "#0c8599"]]),
  night: theme("#14171f", "#f1f3f5", "#adb5bd", [["#1c2b40", "#74c0fc"], ["#17301f", "#8ce99a"], ["#332b10", "#ffd43b"], ["#3a1c2a", "#faa2c1"], ["#261f42", "#b197fc"], ["#10302b", "#63e6be"]]),
  warm: theme("#fff8f0", "#3b2a20", "#6f5b4e", [["#ffe8cc", "#d9480f"], ["#fff3bf", "#e67700"], ["#ffe3e3", "#c92a2a"], ["#f4e4d4", "#8a5a2b"]]),
  ocean: theme("#f0f9ff", "#0b2e4f", "#35607f", [["#d0ebff", "#1864ab"], ["#c5f6fa", "#0b7285"], ["#c3fae8", "#087f5b"], ["#dbe4ff", "#364fc7"]]),
  minimal: theme("#ffffff", "#111111", "#555555", [["#f1f3f5", "#212529"], ["#e7f5ff", "#1971c2"]], "normal", false),
};

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (hex, into, part) => `#${channels(hex).map((c, i) => Math.round(c * part + channels(into)[i] * (1 - part)).toString(16).padStart(2, "0")).join("")}`;
const dark = (hex) => { const [r, g, b] = channels(hex); return r * 0.299 + g * 0.587 + b * 0.114 < 128; };

const luminance = (hex) => channels(hex).map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
/** How well two colours stand out from each other: 1 (not at all) to 21. */
export const contrast = (a, b) => { const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y); return (high + 0.05) / (low + 0.05); };

/** `color` as it is when a text in it reads on `on`, else moved toward `ink` until it does. */
export function readable(color, on, ink) {
  for (let part = 10; part > 0; part--) {
    const tried = mix(color, ink, part / 10);
    if (contrast(tried, on) >= 4.5) return tried;
  }
  return ink;
}

/** A fuller fill than a card's, so that a pale picture (☁️) still shows on it. */
export const shade = (color, background) => mix(color, background, 0.4);

/** A colour and its pale fill on `background`. */
export const tint = (color, background) => [mix(color, background, 0.14), color];

/**
 * @param {{ name?: string, background?: string, text?: string, colors?: string[], font?: string }} [asked]   colours as #rrggbb
 */
export function themeOf(asked = {}) {
  const base = THEMES[asked.name] ?? THEMES.light;
  const background = asked.background ?? base.background;
  const flipped = dark(background) !== dark(base.background);
  const ink = asked.text ?? (flipped ? (dark(background) ? "#f8f9fa" : "#1e1e1e") : base.ink);
  return {
    background, ink, muted: asked.text || flipped ? mix(ink, background, 0.75) : base.muted,
    palette: asked.colors?.length ? asked.colors.map((c) => tint(c, background)) : flipped ? base.palette.map(([, c]) => tint(c, background)) : base.palette,
    font: asked.font in FONTS ? asked.font : base.font,
    round: base.round,
  };
}
