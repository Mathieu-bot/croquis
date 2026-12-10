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

// An answer quicker than this shows no spinner: it would only flash. The click is refused at once anyway.
export const SPINNER_AFTER = 150;

/**
 * Runs `task` from `button`: a second click does nothing until it ends. If it takes longer than
 * SPINNER_AFTER, the button shows a spinner and `busyLabel` in place of its label. Restores the button
 * afterwards, whatever the outcome.
 */
export async function runBusy(button, busyLabel, task) {
  if (button.getAttribute("data-working") !== null) return;
  const label = [...button.childNodes];
  button.setAttribute("data-working", "");
  button.disabled = true;
  const showSpinner = setTimeout(() => {
    button.setAttribute("aria-busy", "true");
    if (busyLabel) button.textContent = busyLabel;
  }, SPINNER_AFTER);
  try {
    return await task();
  } finally {
    clearTimeout(showSpinner);
    button.removeAttribute("aria-busy");
    button.removeAttribute("data-working");
    button.disabled = false;
    button.replaceChildren(...label);
  }
}
