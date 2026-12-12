// The phone's screen: the slide's name and notes, and two big buttons.
import { $ } from "./dom.js";
import { showView, showLoading } from "./screens.js";
import { t } from "./i18n.js";

/** @param {{ link: { room: string, token: string, key: string }, remote: ReturnType<import("../app/remote.js").createRemote> }} deps */
export function showRemote({ link, remote }) {
  showLoading(t("remote.joining"));
  let state = null;
  const phone = remote.phone({
    ...link,
    onState(next) {
      state = next;
      $("remoteStatus").textContent = "";
      $("remoteCount").textContent = next.active ? `${next.number} / ${next.count}` : t("remote.waiting", { count: next.count });
      $("remoteName").textContent = next.name;
      $("remoteNotes").textContent = next.notes || t("remote.noNotes");
      $("remoteNotesBox").hidden = false;
      $("remoteToggle").disabled = false;
      $("remoteToggle").textContent = t(next.active ? "remote.end" : "remote.begin");
      $("remotePrev").disabled = $("remoteNext").disabled = !next.active;
    },
    onClosed: (reason) => stopped(reason === "full" ? "live.full" : "remote.ended"),
    onGone: () => stopped("remote.gone"),
  });
  // Nothing to command until the presentation says where it is, or once it left.
  function stopped(key) {
    state = null;
    $("remoteStatus").textContent = t(key);
    $("remotePrev").disabled = $("remoteNext").disabled = $("remoteToggle").disabled = true;
  }
  $("remoteStatus").textContent = t("remote.looking");
  $("remoteCount").textContent = "";
  $("remoteName").textContent = "";
  $("remoteNotesBox").hidden = true;
  $("remoteToggle").textContent = t("remote.begin");
  $("remotePrev").disabled = $("remoteNext").disabled = $("remoteToggle").disabled = true;
  showView("remoteView");
  $("remotePrev").addEventListener("click", () => phone.go("previous"));
  $("remoteNext").addEventListener("click", () => phone.go("next"));
  $("remoteToggle").addEventListener("click", () => phone.go(state?.active ? "stop" : "start"));
  let pressed = null;
  document.addEventListener("pointerdown", (e) => (pressed = e.clientX));
  document.addEventListener("pointerup", (e) => { // a swipe, as well as the buttons
    const moved = e.clientX - (pressed ?? e.clientX);
    if (Math.abs(moved) > 60 && e.target.closest("button") === null) phone.go(moved < 0 ? "next" : "previous");
  });
}
