/** WebAudio cues, geared engine, original race BGM — mute in localStorage. */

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
  if (v) {
    stopEngine();
    stopMusic();
  } else {
    startMusic();
  }
}

export function loadMutePreference() {
  if (typeof window === "undefined") return muted;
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
  if (!muted) startMusic();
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
  beep(660, 0.07, "square", 0.04);
}

export function playLightsOut() {
  beep(220, 0.12, "sawtooth", 0.07);
  beep(110, 0.2, "triangle", 0.05, 0.05);
}

export function playLaunch() {
  beep(180, 0.15, "sawtooth", 0.06);
  beep(320, 0.2, "square", 0.035, 0.08);
}

export function playJump() {
  beep(90, 0.25, "square", 0.07);
}

export function playCurbHit() {
  beep(140, 0.04, "square", 0.025);
  beep(90, 0.06, "triangle", 0.02, 0.02);
}

export function playCollision() {
  beep(70, 0.12, "sawtooth", 0.06);
  beep(45, 0.18, "square", 0.04, 0.04);
}

export function playRivalPass() {
  beep(420, 0.05, "sine", 0.02);
  beep(280, 0.08, "triangle", 0.018, 0.04);
}

export function playLapBeep() {
  beep(880, 0.08, "square", 0.04);
}

export function playFinalLap() {
  beep(660, 0.1, "square", 0.045);
  beep(880, 0.12, "square", 0.045, 0.1);
  beep(1100, 0.14, "square", 0.04, 0.2);
}

export function playFinishFanfare() {
  beep(523, 0.12, "triangle", 0.05);
  beep(659, 0.12, "triangle", 0.05, 0.1);
  beep(784, 0.18, "triangle", 0.055, 0.2);
  beep(1046, 0.28, "sine", 0.045, 0.32);
}

/** Geared engine: RPM climbs then drops on each shift. Quiet by design. */
const GEARS = 6;
let engine: {
  osc: OscillatorNode;
  osc2: OscillatorNode;
  gain: GainNode;
  filter: BiquadFilterNode;
  gear: number;
  rpm: number;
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
  osc2.type = "triangle";
  osc.frequency.value = 70;
  osc2.frequency.value = 105;
  filter.type = "lowpass";
  filter.frequency.value = 700;
  gain.gain.value = 0.0001;
  osc.connect(filter);
  osc2.connect(filter);
  filter.connect(gain);
  gain.connect(c.destination);
  osc.start();
  osc2.start();
  engine = { osc, osc2, gain, filter, gear: 1, rpm: 0.2 };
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

  // Target gear from speed
  const targetGear = Math.max(1, Math.min(GEARS, 1 + Math.floor(ratio * (GEARS - 0.01))));
  if (targetGear !== engine.gear) {
    // Shift: dump RPM then climb
    engine.rpm = targetGear > engine.gear ? 0.28 : 0.55;
    engine.gear = targetGear;
    beep(90 + targetGear * 18, 0.03, "square", 0.012);
  }

  // Within-gear RPM: rises with throttle toward redline, falls when coasting
  const gearSpan = 1 / GEARS;
  const inGear = (ratio - (engine.gear - 1) * gearSpan) / gearSpan;
  const targetRpm = Math.max(0.15, Math.min(0.95, 0.22 + inGear * 0.7 + (throttle ? 0.12 : -0.08)));
  engine.rpm += (targetRpm - engine.rpm) * 0.12;

  const base = 55 + engine.gear * 12;
  const freq = base + engine.rpm * (95 + engine.gear * 8);
  engine.osc.frequency.setTargetAtTime(freq, t, 0.04);
  engine.osc2.frequency.setTargetAtTime(freq * 1.5, t, 0.04);
  engine.filter.frequency.setTargetAtTime(420 + engine.rpm * 900, t, 0.06);
  // Very quiet engine under music
  const vol = 0.004 + engine.rpm * 0.01 + (throttle ? 0.004 : 0);
  engine.gain.gain.setTargetAtTime(vol, t, 0.05);
}

export function stopEngine() {
  if (!engine) return;
  try {
    const c = ac();
    const t = c ? c.currentTime : 0;
    engine.gain.gain.cancelScheduledValues(t);
    engine.gain.gain.setValueAtTime(Math.max(0.0001, engine.gain.gain.value), t);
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

/** Original broadcast-vibe loop (synth only — not the F1 theme). */
let music: {
  master: GainNode;
  timer: number;
  step: number;
} | null = null;

function musicBeep(
  c: AudioContext,
  dest: AudioNode,
  freq: number,
  dur: number,
  type: OscillatorType,
  gain: number,
  when: number,
) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, when);
  g.gain.setValueAtTime(0.0001, when);
  g.gain.exponentialRampToValueAtTime(gain, when + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
  o.connect(g);
  g.connect(dest);
  o.start(when);
  o.stop(when + dur + 0.02);
}

export function startMusic() {
  if (muted || music) return;
  const c = ac();
  if (!c) return;
  const master = c.createGain();
  master.gain.value = 0.045;
  master.connect(c.destination);

  const bpm = 128;
  const stepDur = 60 / bpm / 2; // 8th notes
  let step = 0;

  // Bass + pad pattern in Am / C — original “race broadcast” pulse
  const bass = [110, 0, 110, 0, 98, 0, 130.8, 0, 110, 0, 110, 82.4, 98, 0, 146.8, 0];
  const lead = [0, 0, 440, 0, 0, 392, 0, 0, 523.25, 0, 440, 0, 0, 349.23, 392, 0];

  const tick = () => {
    if (!music || muted) return;
    const t0 = c.currentTime + 0.04;
    const i = step % bass.length;
    const b = bass[i]!;
    if (b > 0) musicBeep(c, master, b, stepDur * 0.85, "triangle", 0.07, t0);
    const l = lead[i]!;
    if (l > 0) musicBeep(c, master, l, stepDur * 0.5, "square", 0.018, t0);
    // Kick on 0,4,8,12
    if (i % 4 === 0) musicBeep(c, master, 55, 0.08, "sine", 0.09, t0);
    // Hat
    if (i % 2 === 1) musicBeep(c, master, 8000, 0.02, "square", 0.008, t0);
    // Soft pad swell every bar
    if (i === 0) {
      musicBeep(c, master, 220, stepDur * 6, "sine", 0.012, t0);
      musicBeep(c, master, 329.63, stepDur * 6, "sine", 0.01, t0 + 0.02);
    }
    step++;
    music.step = step;
    music.timer = window.setTimeout(tick, stepDur * 1000) as unknown as number;
  };

  music = { master, timer: 0, step: 0 };
  tick();
}

export function stopMusic() {
  if (!music) return;
  window.clearTimeout(music.timer);
  try {
    music.master.disconnect();
  } catch {
    /* ignore */
  }
  music = null;
}
