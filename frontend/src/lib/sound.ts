/** WebAudio cues + race engine — mute persisted in localStorage. */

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
  if (v) stopEngine();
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

export function playCurbHit() {
  beep(140, 0.04, "square", 0.04);
  beep(90, 0.06, "triangle", 0.03, 0.02);
}

export function playCollision() {
  beep(70, 0.12, "sawtooth", 0.1);
  beep(45, 0.18, "square", 0.06, 0.04);
}

export function playRivalPass() {
  beep(420, 0.05, "sine", 0.035);
  beep(280, 0.08, "triangle", 0.03, 0.04);
}

export function playLapBeep() {
  beep(880, 0.08, "square", 0.06);
}

export function playFinalLap() {
  beep(660, 0.1, "square", 0.07);
  beep(880, 0.12, "square", 0.07, 0.1);
  beep(1100, 0.14, "square", 0.06, 0.2);
}

export function playFinishFanfare() {
  beep(523, 0.12, "triangle", 0.08);
  beep(659, 0.12, "triangle", 0.08, 0.1);
  beep(784, 0.18, "triangle", 0.09, 0.2);
  beep(1046, 0.28, "sine", 0.07, 0.32);
}

/** Continuous engine: pitch/gain from throttle + speed. */
let engine: {
  osc: OscillatorNode;
  osc2: OscillatorNode;
  gain: GainNode;
  filter: BiquadFilterNode;
} | null = null;

export function startEngine() {
  if (muted || engine) return;
  const c = ac();
  if (!c) return;
  const osc = c.createOscillator();
  const osc2 = c.createOscillator();
  const filter = c.createBiquadFilter();
  const gain = c.createGain();
  osc.type = "sawtooth";
  osc2.type = "square";
  osc.frequency.value = 55;
  osc2.frequency.value = 110;
  filter.type = "lowpass";
  filter.frequency.value = 900;
  gain.gain.value = 0.0001;
  osc.connect(filter);
  osc2.connect(filter);
  filter.connect(gain);
  gain.connect(c.destination);
  osc.start();
  osc2.start();
  engine = { osc, osc2, gain, filter };
}

export function updateEngine(speed: number, throttle: boolean, maxSpeed: number) {
  if (muted) {
    stopEngine();
    return;
  }
  if (!engine) startEngine();
  if (!engine) return;
  const c = ac();
  if (!c) return;
  const t = c.currentTime;
  const ratio = Math.min(1, Math.abs(speed) / Math.max(1, maxSpeed));
  const idle = 48;
  const top = 220;
  const rev = idle + ratio * (top - idle) + (throttle ? 18 : 0);
  engine.osc.frequency.setTargetAtTime(rev, t, 0.05);
  engine.osc2.frequency.setTargetAtTime(rev * 2.02, t, 0.05);
  engine.filter.frequency.setTargetAtTime(500 + ratio * 1400, t, 0.08);
  const vol = 0.012 + ratio * 0.045 + (throttle ? 0.012 : 0);
  engine.gain.gain.setTargetAtTime(vol, t, 0.06);
}

export function stopEngine() {
  if (!engine) return;
  try {
    const c = ac();
    const t = c ? c.currentTime : 0;
    engine.gain.gain.cancelScheduledValues(t);
    engine.gain.gain.setValueAtTime(engine.gain.gain.value, t);
    engine.gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
    const e = engine;
    engine = null;
    window.setTimeout(() => {
      try {
        e.osc.stop();
        e.osc2.stop();
      } catch {
        /* ignore */
      }
    }, 120);
  } catch {
    engine = null;
  }
}
