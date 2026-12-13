// Talking and sharing a screen while drawing together: one WebRTC link per other person (up to four people in all),
// negotiated through the live relay with messages sealed by the room's key, so the relay sees none of it.
import { UserError } from "../domain/errors.js";

export const MAX_PEOPLE = 4;
const SIGNALS = ["offer", "answer"];

const wellFormed = (m) =>
  (m?.type === "sdp" && SIGNALS.includes(m.description?.type) && typeof m.description.sdp === "string" && m.description.sdp.length < 100_000) ||
  (m?.type === "ice" && typeof m.candidate === "object" && m.candidate !== null);

/**
 * @param {object} deps
 * @param {import("../ports/live.js").Live} deps.live
 * @param {import("../ports/cipher.js").Cipher} deps.cipher
 * @param {{ mic: (deviceId?: string) => Promise<MediaStream>, screen: () => Promise<MediaStream>, enumerate?: () => Promise<object[]>, canChooseSpeaker?: () => boolean }} deps.media
 * @param {{ watch: (stream: MediaStream, onLevel: (speaking: boolean) => void) => () => void }} [deps.meter]
 * @param {(config: { iceServers: object[] }) => RTCPeerConnection} deps.newPeer
 * @param {(room: string, token: string) => Promise<object[]>} deps.iceServers
 * @param {(view: object) => void} deps.onChange
 */
export function createCall({ live, cipher, media, meter = { watch: () => () => {} }, newPeer, iceServers, onChange = () => {} }) {
  let call = null;
  let micId = null; // what this device last chose; applied at the next call and to the current one
  let speakerId = null;

  const view = () => ({
    active: Boolean(call),
    muted: call?.muted ?? false,
    sharing: Boolean(call?.screen),
    listening: Boolean(call) && !call.mic,
    micId,
    speakerId,
    peers: call ? [...call.peers].map(([id, p]) => ({ id, stream: p.stream, speaking: Boolean(p.speaking) })) : [],
  });
  const emit = () => onChange(view());

  const send = (c, to, message) => (c.chain = c.chain.then(async () => c.connection?.send(to, await cipher.seal(c.key, c.context, new TextEncoder().encode(JSON.stringify(message))))).catch((err) => console.error(err)));

  function addTracks(c, p, stream) {
    for (const track of stream.getTracks()) p.senders.push(p.pc.addTrack(track, stream));
  }

  // How loud this voice is right now; a browser without the means to measure simply says nothing.
  function listenForVoice(p) {
    p.stopMeter?.();
    p.stopMeter = null;
    p.speaking = false;
    if (!p.stream) return;
    try {
      p.stopMeter = meter.watch(p.stream, (speaking) => {
        if (p.speaking === speaking) return;
        p.speaking = speaking;
        emit();
      });
    } catch (err) {
      console.error(err);
    }
  }

  function peer(c, id) {
    const pc = newPeer({ iceServers: c.ice });
    const p = { pc, polite: c.me < id, making: false, ignore: false, stream: null, senders: [], screenSenders: [] };
    c.peers.set(id, p);
    pc.onnegotiationneeded = async () => {
      try {
        p.making = true;
        await pc.setLocalDescription();
        send(c, id, { type: "sdp", description: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
      } catch (err) {
        console.error(err);
      } finally {
        p.making = false;
      }
    };
    pc.onicecandidate = ({ candidate }) => candidate && send(c, id, { type: "ice", candidate: candidate.toJSON ? candidate.toJSON() : candidate });
    pc.ontrack = ({ streams }) => {
      p.stream = streams[0] ?? p.stream;
      if (p.stream) p.stream.onremovetrack = emit;
      listenForVoice(p);
      emit();
    };
    pc.onconnectionstatechange = () => c.peers.get(id) === p && ["failed", "closed"].includes(pc.connectionState) && drop(c, id);
    if (c.mic) addTracks(c, p, c.mic);
    else pc.addTransceiver("audio", { direction: "recvonly" }); // listening only: still something to negotiate
    if (c.screen) addTracks(c, p, c.screen);
    emit();
    return p;
  }

  function drop(c, id) {
    const p = c.peers.get(id);
    if (!p) return;
    c.peers.delete(id);
    p.stopMeter?.();
    p.pc.close();
    if (call === c) emit();
  }

  async function signal(c, from, m) {
    if (!wellFormed(m)) return;
    let p = c.peers.get(from);
    if (!p) {
      if (c.peers.size >= MAX_PEOPLE - 1) return; // the room of voices is full
      p = peer(c, from);
    }
    const { pc } = p;
    if (m.type === "sdp") {
      const collision = m.description.type === "offer" && (p.making || pc.signalingState !== "stable");
      p.ignore = !p.polite && collision;
      if (p.ignore) return;
      await pc.setRemoteDescription(m.description);
      if (m.description.type === "offer") {
        await pc.setLocalDescription();
        send(c, from, { type: "sdp", description: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
      }
    } else {
      try {
        await pc.addIceCandidate(m.candidate);
      } catch (err) {
        if (!p.ignore) throw err;
      }
    }
  }

  function leave() {
    const c = call;
    if (!c) return;
    call = null;
    for (const stream of [c.mic, c.screen]) stream?.getTracks().forEach((track) => track.stop());
    for (const id of [...c.peers.keys()]) {
      c.peers.get(id).stopMeter?.();
      c.peers.get(id).pc.close();
    }
    c.peers.clear();
    c.connection?.close();
    c.connection = null;
    emit();
  }

  async function stopScreen() {
    const c = call;
    if (!c?.screen) return;
    const stream = c.screen;
    c.screen = null;
    stream.getTracks().forEach((track) => track.stop());
    const gone = stream.getTracks();
    for (const p of c.peers.values()) {
      for (const sender of p.senders.filter((s) => gone.includes(s.track))) {
        try {
          p.pc.removeTrack(sender);
        } catch {
          // the link is already closed
        }
      }
    }
    emit();
  }

  return {
    leave,
    stopScreen,

    get active() {
      return Boolean(call);
    },

    /** Joins the call of a live room: with the microphone if it is allowed, else listening only. */
    async join({ room, token, key }) {
      if (call) return;
      const c = { room, key, context: `call/${room}`, peers: new Map(), mic: null, screen: null, muted: false, chain: Promise.resolve(), me: "", ice: [], connection: null };
      call = c;
      emit();
      try {
        // A device kept from another day may be gone: one retry on the default keeps the voice working.
        c.mic = await media.mic(micId ?? undefined)
          .catch(() => (micId ? media.mic() : null))
          .catch(() => null);
        c.ice = await iceServers(room, token).catch(() => [{ urls: "stun:stun.l.google.com:19302" }]);
      } catch (err) {
        leave();
        throw err;
      }
      if (call !== c) return c.mic?.getTracks().forEach((track) => track.stop()); // left while the microphone was being asked for
      emit(); // the microphone is settled: listening or talking
      let queue = Promise.resolve();
      c.connection = live.join(room, token, (event) => {
        queue = queue.then(async () => {
          if (call !== c) return;
          if (event.type === "welcome") {
            c.me = event.you;
            if (event.peers.length >= MAX_PEOPLE) {
              leave();
              onChange({ ...view(), error: new UserError("error.call.full") });
              return;
            }
            for (const id of [...c.peers.keys()]) drop(c, id); // back after a cut: the others dropped these links
            for (const id of event.peers) peer(c, id); // the newcomer calls those already there
          } else if (event.type === "leave") drop(c, event.id);
          else if (event.type === "closed" || event.type === "offline") {
            if (event.type === "closed") leave();
          } else if (event.type === "msg") {
            let message;
            try {
              message = JSON.parse(new TextDecoder().decode(await cipher.open(c.key, c.context, event.bytes)));
            } catch {
              return; // not sealed with this room's key
            }
            await signal(c, event.from, message);
          }
        }).catch((err) => console.error(err));
      }, "call");
    },

    mute(on) {
      if (!call) return;
      call.muted = on;
      call.mic?.getAudioTracks().forEach((track) => (track.enabled = !on));
      emit();
    },

    /** The microphones and speakers of this device; speakers only where the browser can pick one. */
    async devices() {
      const canChooseSpeaker = Boolean(media.canChooseSpeaker?.());
      try {
        const found = (await media.enumerate?.()) ?? [];
        const audio = (kind) => found.filter((d) => d.kind === kind).map((d) => ({ id: d.deviceId, label: d.label }));
        return { inputs: audio("audioinput"), outputs: canChooseSpeaker ? audio("audiooutput") : [], canChooseSpeaker };
      } catch (err) {
        console.error(err);
        return { inputs: [], outputs: [], canChooseSpeaker };
      }
    },

    /** Uses this microphone at the next call, or now: the links keep their senders, only the track changes. */
    async chooseMic(deviceId) {
      const previous = micId;
      micId = deviceId || null;
      const c = call;
      if (!c?.mic) return; // listening only, or nobody in a call yet: it applies when joining
      const stream = await media.mic(micId ?? undefined).catch((err) => {
        micId = previous; // a device already taken: the next call must not start without a microphone
        throw err;
      });
      if (call !== c) return stream.getTracks().forEach((track) => track.stop());
      const track = stream.getAudioTracks()[0] ?? null;
      const old = c.mic;
      if (track) {
        track.enabled = !c.muted;
        try {
          for (const p of c.peers.values()) {
            for (const sender of p.senders.filter((s) => s.track?.kind === "audio")) await sender.replaceTrack(track);
          }
        } catch (err) {
          micId = previous;
          stream.getTracks().forEach((t) => t.stop()); // the new microphone is useless; the old one stays live
          throw err;
        }
      }
      c.mic = stream;
      old.getTracks().forEach((t) => t.stop());
      emit();
    },

    /** The speaker to play the others on; the bar applies it to its players. */
    chooseSpeaker(deviceId) {
      speakerId = deviceId || null;
      emit();
    },

    async shareScreen() {
      const c = call;
      if (!c || c.screen) return;
      const stream = await media.screen(); // the browser's own picker; refusing it throws and changes nothing
      if (call !== c) return stream.getTracks().forEach((track) => track.stop());
      c.screen = stream;
      stream.getVideoTracks()[0]?.addEventListener("ended", () => stopScreen());
      for (const p of c.peers.values()) addTracks(c, p, stream);
      emit();
    },
  };
}
