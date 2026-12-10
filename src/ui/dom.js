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
/** Dialogs close on a click outside them, or on their `data-close` button, unless an action is running in them. */
export function setupDialogs(root = document) {
  for (const dialog of root.querySelectorAll("dialog")) {
    let pressedOutside = false; // a text selection dragged out of the dialog must not close it
    const outside = (e) => {
      const box = dialog.getBoundingClientRect();
      return e.target === dialog && (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom);
    };
    const close = () => dialog.querySelector("[data-working]") || dialog.close();
    dialog.addEventListener("pointerdown", (e) => (pressedOutside = outside(e)));
    dialog.addEventListener("click", (e) => (pressedOutside && outside(e)) || e.target.closest("[data-close]") ? close() : null);
  }
}

/** Three shapes drawing themselves, with what is being waited for. */
export function loader(label) {
  const box = document.createElement("div");
  box.className = "loader";
  box.setAttribute("role", "status");
  const shapes = ["M6 8q12-2 22 0 2 10 0 20-11 2-22 0-2-10 0-20z", "M55 7c8 0 13 5 13 11s-6 11-13 11-12-5-12-11 5-11 12-11z", "M93 5l13 13-13 13-13-13z"]
    .map((d) => `<path pathLength="100" d="${d}"/>`);
  box.innerHTML = `<svg viewBox="0 0 112 36" aria-hidden="true">${shapes.join("")}</svg>`; // fixed markup, no data
  box.append(label);
  return box;
}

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
