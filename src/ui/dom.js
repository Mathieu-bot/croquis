// Small DOM helpers shared by the screens.

export const $ = (id) => document.getElementById(id);

export function svgIcon(d, attributes) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const [name, value] of Object.entries(attributes)) svg.setAttribute(name, value);
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", d);
  svg.append(path);
  return svg;
}

/**
 * Shows `button` at work while `task` runs: a spinner, `busyLabel` in place of its label, and no
 * second run on a second click. Restores the button afterwards, whatever the outcome.
 */
export async function runBusy(button, busyLabel, task) {
  if (button.getAttribute("aria-busy") === "true") return;
  const label = [...button.childNodes];
  button.setAttribute("aria-busy", "true");
  button.disabled = true;
  if (busyLabel) button.textContent = busyLabel;
  try {
    return await task();
  } finally {
    button.removeAttribute("aria-busy");
    button.disabled = false;
    button.replaceChildren(...label);
  }
}
