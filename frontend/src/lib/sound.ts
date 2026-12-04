/** Lightweight WebAudio cues — mute persisted in localStorage. */

let ctx: AudioContext | null = null;
let muted = true;

function ac(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  return ctx;
}

export function isMuted() {
  return muted;
}

export function setMuted(v: boolean) {
  muted = v;
  try {
    localStorage.setItem("f1-mute", v ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export function loadMutePreference() {
  try {
    const v = localStorage.getItem("f1-mute");
    muted = v === null ? false : v === "1";
  } catch {
    muted = false;
  }
  return muted;
}

export async function unlockAudio() {
  const c = ac();
  if (!c) return;
  if (c.state === "suspended") await c.resume();
}

function beep(freq: number, dur: number, type: OscillatorType, gain = 0.08, when = 0) {
  if (muted) return;
  const c = ac();
  if (!c) return;
  const t0 = c.currentTime + when;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g);
  g.connect(c.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.02);
}

export function playLightOn() {
  beep(660, 0.07, "square", 0.05);
}

export function playLightsOut() {
  beep(220, 0.12, "sawtooth", 0.1);
  beep(110, 0.2, "triangle", 0.08, 0.05);
}

export function playLaunch() {
  beep(180, 0.15, "sawtooth", 0.09);
  beep(320, 0.2, "square", 0.05, 0.08);
}

export function playJump() {
  beep(90, 0.25, "square", 0.1);
}
