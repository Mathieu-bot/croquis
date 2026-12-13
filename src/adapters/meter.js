// How loud each incoming voice is, so the call bar can say who is speaking. The microphone is never
// connected to the speakers: only the analyser reads it.

const THRESHOLD = 0.02; // a quiet room stays silent
const HOLD_MS = 600; // keeps a voice between two syllables
const POLL_MS = 200;

/**
 * @param {{ Context?: typeof AudioContext, threshold?: number, hold?: number, poll?: number }} [options]
 */
export function createMeter({ Context = globalThis.AudioContext ?? globalThis.webkitAudioContext, threshold = THRESHOLD, hold = HOLD_MS, poll = POLL_MS } = {}) {
  let context = null;
  let timer = null;
  const voices = new Map(); // stream -> what is measured

  function measure() {
    const now = Date.now();
    for (const voice of voices.values()) {
      voice.analyser.getFloatTimeDomainData(voice.samples);
      let sum = 0;
      for (const sample of voice.samples) sum += sample * sample;
      if (Math.sqrt(sum / voice.samples.length) > threshold) voice.until = now + hold;
      const speaking = now < voice.until;
      if (speaking !== voice.speaking) {
        voice.speaking = speaking;
        voice.on(speaking);
      }
    }
  }

  return {
    /** Calls `on` each time this voice starts or stops being heard; returns how to stop watching it. */
    watch(stream, on) {
      if (!Context) throw new Error("no audio analysis here");
      if (!stream.getAudioTracks?.().length) return () => {}; // a shared screen alone: nothing to listen to
      context ??= new Context();
      if (context.state === "suspended") context.resume?.().catch?.(() => {});
      let source;
      try {
        source = context.createMediaStreamSource(stream);
      } catch (err) {
        if (!voices.size) {
          const closing = context;
          context = null;
          closing.close?.().catch?.(() => {});
        }
        throw err;
      }
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      source.connect(analyser); // deliberately not to the speakers: hearing oneself would echo
      voices.set(stream, { analyser, samples: new Float32Array(analyser.fftSize), source, on, until: 0, speaking: false });
      timer ??= setInterval(measure, poll);
      return () => {
        voices.delete(stream);
        source.disconnect();
        if (voices.size) return;
        clearInterval(timer);
        timer = null;
        const closing = context;
        context = null;
        closing.close?.().catch?.(() => {});
      };
    },
  };
}
