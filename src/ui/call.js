// The call bar, shown while drawing together: join with the voice, mute, share the screen, leave.
// What others say plays from small video tiles (a shared screen is the picture; a voice alone is hidden but still heard).
import { $, runBusy, svgIcon } from "./dom.js";
import { describeError } from "./shell.js";
import { t, plural } from "./i18n.js";

const ICON = { fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round" };
const MIC = "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3";
const MIC_OFF = "M3 3l18 18M9 9v3a3 3 0 0 0 5 2M15 10V6a3 3 0 0 0-5.6-1.5M5 11a7 7 0 0 0 11 5.6M12 18v3";
const SCREEN = "M3 5h18v11H3zM8 20h8M12 16v4";
const HANG = "M3 15c5-5 13-5 18 0l-3 3-3-2v-3a9 9 0 0 0-6 0v3l-3 2z";

const DEVICES_STORE = "skizz-call-devices"; // the microphone and speaker last chosen on this device
const TYPING = /^(INPUT|TEXTAREA|SELECT)$/;
const typing = (target) => Boolean(target?.isContentEditable) || TYPING.test(target?.tagName ?? "") || target?.getAttribute?.("contenteditable") === "true";

/**
 * @param {object} deps
 * @param {ReturnType<import("../app/call.js").createCall>} deps.call
 * @param {{ active: boolean, room: object | null }} deps.session   the live session the call rides on
 * @param {(kind: "join" | "leave" | "mute" | "unmute") => void} [deps.chime]   a short tone for each event
 * @param {{ getItem: (key: string) => string | null, setItem: (key: string, value: string) => void }} [deps.store]
 */
export function createCallBar({ call, session, chime = () => {}, store }) {
  const join = $("callJoin");
  const bar = $("callBar");
  const kept = (() => {
    try {
      return JSON.parse(store?.getItem?.(DEVICES_STORE) || "{}") ?? {};
    } catch {
      return {};
    }
  })();
  let view = { active: false, peers: [], micId: kept.mic ?? null, speakerId: kept.speaker ?? null };
  let devices = { inputs: [], outputs: [], canChooseSpeaker: false };
  let pushing = false; // V is held: releasing it, or losing the window, closes the microphone

  const icon = (button, path) => button.replaceChildren(svgIcon(path, ICON));
  const label = (button, key) => {
    button.title = t(key);
    button.setAttribute("aria-label", t(key));
  };

  function remember(name, value) {
    kept[name] = value || null;
    try {
      store?.setItem?.(DEVICES_STORE, JSON.stringify(kept));
    } catch (err) {
      console.error(err); // a full store only forgets the choice
    }
  }

  const option = (value, name) => {
    const node = document.createElement("option");
    node.value = value;
    node.textContent = name;
    return node;
  };

  function fillDevices() {
    const fallback = (key, device, i) => device.label || `${t(key)} ${i + 1}`;
    $("callMic").replaceChildren(option("", t("call.defaultDevice")), ...devices.inputs.map((d, i) => option(d.id, fallback("call.mic", d, i))));
    $("callSpeaker").replaceChildren(option("", t("call.defaultDevice")), ...devices.outputs.map((d, i) => option(d.id, fallback("call.speaker", d, i))));
    showDevices();
  }

  // The list itself is rebuilt only when it is known again; a change of speaker or a voice must not close it.
  function showDevices() {
    const mic = $("callMic");
    const speaker = $("callSpeaker");
    mic.hidden = !view.active || !devices.inputs.length;
    speaker.hidden = !view.active || !devices.canChooseSpeaker || !devices.outputs.length;
    if (mic.value !== (view.micId ?? "")) mic.value = view.micId ?? "";
    if (speaker.value !== (view.speakerId ?? "")) speaker.value = view.speakerId ?? "";
  }

  async function refreshDevices() {
    try {
      devices = await call.devices();
      fillDevices();
    } catch (err) {
      console.error(err); // no device list: the call still works with the defaults
    }
  }

  function render() {
    const { active, muted, sharing, listening, peers } = view;
    join.hidden = active;
    for (const id of ["callMute", "callShare", "callLeave"]) $(id).hidden = !active;
    $("callMute").setAttribute("aria-pressed", String(muted));
    $("callMute").disabled = listening;
    icon($("callMute"), muted ? MIC_OFF : MIC);
    label($("callMute"), muted ? "call.unmute" : "call.mute");
    $("callShare").setAttribute("aria-pressed", String(sharing));
    label($("callShare"), sharing ? "call.stopShare" : "call.share");
    $("callNote").textContent = active && listening ? t("call.listening") : "";
    $("callCount").textContent = active ? plural("call.people", peers.length + 1) : "";
    const voices = peers.filter((p) => p.speaking).length;
    $("callVoices").textContent = active && voices ? plural("call.speaking", voices) : "";
    showDevices();
    const tiles = peers.filter((p) => p.stream).map((p) => {
      const old = $("callStage").querySelector(`[data-peer="${p.id}"]`);
      const video = old ?? Object.assign(document.createElement("video"), { autoplay: true, playsInline: true });
      video.dataset.peer = p.id;
      if (video.srcObject !== p.stream) video.srcObject = p.stream;
      video.hidden = !p.stream.getVideoTracks().some((track) => track.readyState !== "ended");
      video.classList.toggle("speaking", Boolean(p.speaking));
      const sink = view.speakerId ?? "";
      if (typeof video.setSinkId === "function" && video.dataset.sink !== sink) {
        video.dataset.sink = sink;
        video.setSinkId(sink).catch((err) => console.error(err)); // a device gone: the default plays instead
      }
      return video;
    });
    $("callStage").replaceChildren(...tiles);
    $("callStage").hidden = !tiles.some((video) => !video.hidden);
  }

  // A tone for what happens in the call, so it is heard even when the window is not looked at.
  function sound(before, now) {
    if (!before.active && now.active) chime("join");
    else if (before.active && !now.active) chime("leave");
    else if (now.active && now.peers.length > before.peers.length) chime("join");
    else if (now.active && now.peers.length < before.peers.length) chime("leave");
    else if (now.active && now.muted !== before.muted) chime(now.muted ? "mute" : "unmute");
  }

  function setView(next) {
    sound(view, next);
    const devicesChanged = next.active && (!view.active || next.listening !== view.listening); // labels need the microphone's permission
    view = next;
    if (!next.active) pushing = false;
    if (next.error) $("callNote").textContent = describeError(next.error);
    else render();
    if (devicesChanged) refreshDevices();
    if (next.error) {
      view = { ...next, error: undefined };
      for (const id of ["callMute", "callShare", "callLeave"]) $(id).hidden = true;
      join.hidden = false;
    }
  }

  icon(join, MIC);
  label(join, "call.join");
  icon($("callShare"), SCREEN);
  icon($("callLeave"), HANG);
  label($("callLeave"), "call.leave");

  render();

  const fail = (err) => {
    console.error(err);
    $("callNote").textContent = describeError(err);
  };

  if (kept.mic) call.chooseMic(kept.mic).catch(fail);
  if (kept.speaker) call.chooseSpeaker(kept.speaker);
  $("callMic").addEventListener("change", () => {
    const id = $("callMic").value || null;
    call.chooseMic(id).then(
      () => remember("mic", id), // kept only once the device works, so a lost one is never retried forever
      (err) => {
        showDevices();
        fail(err);
      },
    );
  });
  $("callSpeaker").addEventListener("change", () => {
    const id = $("callSpeaker").value || null;
    remember("speaker", id);
    call.chooseSpeaker(id);
  });

  // Push to talk: V talks while held, whatever the mute button says; letting go closes the microphone.
  document.addEventListener("keydown", (e) => {
    if (e.repeat || e.key?.toLowerCase() !== "v" || e.ctrlKey || e.metaKey || e.altKey || typing(e.target)) return;
    if (!view.active || view.listening) return;
    e.preventDefault();
    pushing = true;
    call.mute(false);
  });
  document.addEventListener("keyup", (e) => {
    if (e.key?.toLowerCase() !== "v" || !pushing) return;
    pushing = false;
    call.mute(true);
  });
  window.addEventListener("blur", () => {
    if (!pushing) return;
    pushing = false;
    call.mute(true);
  });

  join.addEventListener("click", () => runBusy(join, "", async () => {
    $("callNote").textContent = "";
    const room = session.room;
    if (room) await call.join(room).catch(fail);
  }));
  $("callMute").addEventListener("click", () => call.mute(!view.muted));
  $("callShare").addEventListener("click", () => runBusy($("callShare"), "", async () => {
    try {
      await (view.sharing ? call.stopScreen() : call.shareScreen());
    } catch (err) {
      if (err?.name !== "NotAllowedError") fail(err); // closing the browser's picker is not an error
    }
  }));
  $("callLeave").addEventListener("click", () => call.leave());

  return {
    setView,
    /** Shown only while the drawing is shared live; ending the session ends the call. */
    sync() {
      const live = Boolean(session.active);
      bar.hidden = !live;
      if (!live && call.active) call.leave();
    },
  };
}
