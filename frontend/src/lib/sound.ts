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

let noiseBuf: AudioBuffer | null = null;

function noiseBuffer(c: BaseAudioContext): AudioBuffer {
  if (noiseBuf && noiseBuf.sampleRate === c.sampleRate) return noiseBuf;
  const len = Math.floor(c.sampleRate * 2);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  noiseBuf = buf;
  return buf;
}

/** Close rival going by: band-passed noise swept down (doppler) plus a falling engine tone. */
export function playRivalWhoosh(intensity: number, pan: number) {
  if (muted) return;
  const c = ac();
  if (!c) return;
  scheduleWhoosh(c, c.destination, c.currentTime, intensity, pan);
}

export function scheduleWhoosh(
  c: BaseAudioContext,
  dest: AudioNode,
  t: number,
  intensity: number,
  pan: number,
) {
  const k = Math.max(0, Math.min(1, intensity));
  const dur = 0.55;
  const panner = c.createStereoPanner();
  panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), t);
  panner.pan.linearRampToValueAtTime(Math.max(-1, Math.min(1, -pan * 0.4)), t + dur);
  panner.connect(dest);

  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c);
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.Q.value = 1.4;
  bp.frequency.setValueAtTime(2600, t);
  bp.frequency.exponentialRampToValueAtTime(700, t + dur);
  const g = c.createGain();
  const peak = 0.0004 + k * 0.0016;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + dur * 0.4);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(bp);
  bp.connect(g);
  g.connect(panner);
  src.start(t, Math.random() * 1.2);
  src.stop(t + dur + 0.05);

  const o = c.createOscillator();
  o.type = "sawtooth";
  o.frequency.setValueAtTime(520, t);
  o.frequency.exponentialRampToValueAtTime(410, t + dur);
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 1400;
  const og = c.createGain();
  og.gain.setValueAtTime(0.0001, t);
  og.gain.exponentialRampToValueAtTime(peak * 0.35, t + dur * 0.4);
  og.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(lp);
  lp.connect(og);
  og.connect(panner);
  o.start(t);
  o.stop(t + dur + 0.05);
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

/**
 * Synth V6 turbo-hybrid: firing order = rpm/60 * 3, eight gears, 4k–12.5k rpm.
 * Detuned saw stack + half-order growl → firing-pulse AM → soft clip → rev-tracking
 * low-pass, with filtered noise for intake/exhaust and a faint turbo whistle.
 */
const GEAR_TOP = [0.17, 0.28, 0.39, 0.5, 0.61, 0.73, 0.86, 1];
const IDLE_RPM = 4000;
const MAX_RPM = 12500;
const RATED_RPM = 12000;
const UPSHIFT_RPM = 11800;
const DOWNSHIFT_RPM = 7200;
/** Engine bus gain at full revs — full-throttle RMS stays under the music bed's RMS. */
const ENGINE_VOL = 0.00045;

type Engine = {
  c: BaseAudioContext;
  sources: AudioScheduledSourceNode[];
  oscs: { o: OscillatorNode; mult: number }[];
  lfo: OscillatorNode;
  drive: GainNode;
  filter: BiquadFilterNode;
  exhaustLp: BiquadFilterNode;
  exhaustGain: GainNode;
  intakeBp: BiquadFilterNode;
  intakeGain: GainNode;
  turbo: OscillatorNode;
  turboGain: GainNode;
  cut: GainNode;
  crackleBus: GainNode;
  master: GainNode;
  gear: number;
  rpm: number;
  load: number;
  lastT: number;
  braking: boolean;
  shiftLock: number;
  blipUntil: number;
};

let engine: Engine | null = null;

function softClipCurve(): Float32Array<ArrayBuffer> {
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * 1.6);
  }
  return curve;
}

export function createEngine(c: BaseAudioContext, dest: AudioNode): Engine {
  const t = c.currentTime;
  const master = c.createGain();
  master.gain.value = 0.0001;
  master.connect(dest);
  const cut = c.createGain();
  cut.connect(master);
  const crackleBus = c.createGain();
  crackleBus.gain.value = 0.55;
  crackleBus.connect(master);

  const filter = c.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 900;
  filter.Q.value = 0.9;
  filter.connect(cut);

  const shaper = c.createWaveShaper();
  shaper.curve = softClipCurve();
  shaper.oversample = "2x";
  shaper.connect(filter);

  const drive = c.createGain();
  drive.gain.value = 1;
  drive.connect(shaper);

  // Firing pulse: AM at crank rate so the tone has the uneven V6 rasp.
  const pulse = c.createGain();
  pulse.gain.value = 0.75;
  pulse.connect(drive);
  const lfo = c.createOscillator();
  lfo.type = "sine";
  lfo.frequency.value = IDLE_RPM / 60;
  const lfoDepth = c.createGain();
  lfoDepth.gain.value = 0.25;
  lfo.connect(lfoDepth);
  lfoDepth.connect(pulse.gain);

  const mix = c.createGain();
  mix.gain.value = 0.55;
  mix.connect(pulse);
  const layers: [OscillatorType, number, number, number][] = [
    ["sawtooth", 1, 0, 0.5],
    ["sawtooth", 1, 7, 0.35],
    ["square", 0.5, -4, 0.22],
    ["sawtooth", 2, -5, 0.14],
    ["triangle", 1.5, 3, 0.1],
    ["sine", 0.25, 0, 0.16],
  ];
  const f0 = (IDLE_RPM / 60) * 3;
  const oscs = layers.map(([type, mult, detune, level]) => {
    const o = c.createOscillator();
    o.type = type;
    o.frequency.value = f0 * mult;
    o.detune.value = detune;
    const g = c.createGain();
    g.gain.value = level;
    o.connect(g);
    g.connect(mix);
    return { o, mult };
  });

  const noise = noiseBuffer(c);
  const exhaustSrc = c.createBufferSource();
  exhaustSrc.buffer = noise;
  exhaustSrc.loop = true;
  const exhaustLp = c.createBiquadFilter();
  exhaustLp.type = "lowpass";
  exhaustLp.frequency.value = 450;
  const exhaustGain = c.createGain();
  exhaustGain.gain.value = 0.15;
  exhaustSrc.connect(exhaustLp);
  exhaustLp.connect(exhaustGain);
  exhaustGain.connect(pulse);

  const intakeSrc = c.createBufferSource();
  intakeSrc.buffer = noise;
  intakeSrc.loop = true;
  const intakeBp = c.createBiquadFilter();
  intakeBp.type = "bandpass";
  intakeBp.frequency.value = 1400;
  intakeBp.Q.value = 0.9;
  const intakeGain = c.createGain();
  intakeGain.gain.value = 0;
  intakeSrc.connect(intakeBp);
  intakeBp.connect(intakeGain);
  intakeGain.connect(cut);

  const turbo = c.createOscillator();
  turbo.type = "sine";
  turbo.frequency.value = 3000;
  const turboGain = c.createGain();
  turboGain.gain.value = 0;
  turbo.connect(turboGain);
  turboGain.connect(cut);

  const sources: AudioScheduledSourceNode[] = [...oscs.map((x) => x.o), lfo, turbo, exhaustSrc, intakeSrc];
  for (const s of sources) s.start(t);
  return {
    c,
    sources,
    oscs,
    lfo,
    drive,
    filter,
    exhaustLp,
    exhaustGain,
    intakeBp,
    intakeGain,
    turbo,
    turboGain,
    cut,
    crackleBus,
    master,
    gear: 1,
    rpm: IDLE_RPM,
    load: 0,
    lastT: t,
    braking: false,
    shiftLock: 0,
    blipUntil: 0,
  };
}

/** Short band-passed noise pops — exhaust crackle on shifts and overrun. */
function crackle(e: Engine, t: number, count: number, level: number) {
  const c = e.c;
  const noise = noiseBuffer(c);
  for (let i = 0; i < count; i++) {
    const when = t + Math.random() * 0.16;
    const len = 0.01 + Math.random() * 0.025;
    const src = c.createBufferSource();
    src.buffer = noise;
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 700 + Math.random() * 2200;
    bp.Q.value = 2;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(level * (0.4 + Math.random() * 0.6), when + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, when + len);
    src.connect(bp);
    bp.connect(g);
    g.connect(e.crackleBus);
    src.start(when, Math.random() * 1.5);
    src.stop(when + len + 0.02);
  }
}

/** Seamless-shift ignition cut: ~70 ms dip with a crackle burst. */
function upshiftCut(e: Engine, t: number) {
  const g = e.cut.gain;
  g.cancelScheduledValues(t);
  g.setValueAtTime(1, t);
  g.linearRampToValueAtTime(0.15, t + 0.012);
  g.setValueAtTime(0.15, t + 0.045);
  g.linearRampToValueAtTime(1, t + 0.085);
  crackle(e, t + 0.01, 2 + Math.floor(Math.random() * 3), 1);
}

function downshiftBlip(e: Engine, t: number) {
  e.blipUntil = t + 0.14;
  crackle(e, t + 0.05, 1 + Math.floor(Math.random() * 2), 0.6);
}

const rpmIn = (ratio: number, gear: number) => (ratio / GEAR_TOP[gear - 1]!) * RATED_RPM;

/** Advance the engine to time `t`; RPM follows speed through the gearbox. */
export function driveEngine(
  e: Engine,
  t: number,
  speed: number,
  throttle: boolean,
  brake: boolean,
  maxSpeed: number,
) {
  const dt = Math.max(0, Math.min(0.1, t - e.lastT));
  e.lastT = t;
  const ratio = Math.min(1, Math.abs(speed) / Math.max(1, maxSpeed));

  let snap = false;
  if (t >= e.shiftLock) {
    if (e.gear < GEAR_TOP.length && rpmIn(ratio, e.gear) > UPSHIFT_RPM) {
      e.gear++;
      e.shiftLock = t + 0.15;
      snap = true;
      upshiftCut(e, t);
    } else if (e.gear > 1 && rpmIn(ratio, e.gear) < DOWNSHIFT_RPM && rpmIn(ratio, e.gear - 1) < 11000) {
      e.gear--;
      e.shiftLock = t + 0.12;
      downshiftBlip(e, t);
    }
  }

  let target = Math.max(IDLE_RPM, Math.min(MAX_RPM, rpmIn(ratio, e.gear)));
  if (e.gear === 1 && throttle && ratio < 0.12) target = Math.max(target, 9000);
  const blip = e.blipUntil > t ? (e.blipUntil - t) / 0.14 : 0;
  target = Math.min(MAX_RPM, target + blip * 1400);

  if (snap) e.rpm = target;
  else e.rpm += (target - e.rpm) * (1 - Math.exp(-dt / 0.07));
  e.load += ((throttle ? 1 : 0) - e.load) * (1 - Math.exp(-dt / 0.08));

  if (brake && !e.braking && ratio > 0.3) crackle(e, t, 3, 0.7);
  e.braking = brake;
  if (!throttle && !brake) {
    const n = (e.rpm - IDLE_RPM) / (MAX_RPM - IDLE_RPM);
    if (n > 0.35 && Math.random() < dt * 6 * n) crackle(e, t, 1 + Math.floor(Math.random() * 2), 0.5);
  }

  const n = (e.rpm - IDLE_RPM) / (MAX_RPM - IDLE_RPM);
  const load = Math.max(e.load, blip);
  const f = (e.rpm / 60) * 3;
  const tau = snap ? 0.012 : 0.03;
  for (const { o, mult } of e.oscs) o.frequency.setTargetAtTime(f * mult, t, tau);
  e.lfo.frequency.setTargetAtTime(e.rpm / 60, t, tau);
  e.filter.frequency.setTargetAtTime(700 + n * 3800 + load * 1800, t, 0.04);
  e.filter.Q.setTargetAtTime(0.8 + load * 2, t, 0.05);
  e.drive.gain.setTargetAtTime(0.8 + load * 2.2, t, 0.04);
  e.exhaustLp.frequency.setTargetAtTime(f * 2.2, t, 0.04);
  e.exhaustGain.gain.setTargetAtTime(0.15 + load * 0.35, t, 0.05);
  e.intakeBp.frequency.setTargetAtTime(1400 + n * 3000, t, 0.05);
  e.intakeGain.gain.setTargetAtTime(load * (0.02 + n * 0.07), t, 0.05);
  e.turbo.frequency.setTargetAtTime(3000 + n * 2600, t, 0.1);
  e.turboGain.gain.setTargetAtTime(e.load * n * 0.012, t, 0.15);
  const vol = ENGINE_VOL * (0.45 + 0.35 * n + 0.2 * load);
  e.master.gain.setTargetAtTime(vol, t, 0.05);
}

export function startEngine() {
  if (muted || engine) return;
  const c = ac();
  if (!c) return;
  engine = createEngine(c, c.destination);
}

export function updateEngine(speed: number, throttle: boolean, maxSpeed: number, brake = false) {
  if (muted) {
    stopEngine();
    return;
  }
  if (!engine) startEngine();
  if (!engine) return;
  driveEngine(engine, engine.c.currentTime, speed, throttle, brake, maxSpeed);
}

export function stopEngine() {
  if (!engine) return;
  const e = engine;
  engine = null;
  try {
    const t = e.c.currentTime;
    e.master.gain.cancelScheduledValues(t);
    e.master.gain.setValueAtTime(Math.max(0.0001, e.master.gain.value), t);
    e.master.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
    window.setTimeout(() => {
      for (const s of e.sources) {
        try {
          s.stop();
        } catch {
          /* ignore */
        }
      }
      e.master.disconnect();
    }, 120);
  } catch {
    /* ignore */
  }
}

/** Original broadcast-vibe loop (synth only — not the F1 theme). */
let music: {
  master: GainNode;
  timer: number;
  step: number;
} | null = null;

function musicBeep(
  c: BaseAudioContext,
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

const MUSIC_VOL = 0.045;
const MUSIC_STEP = 60 / 128 / 2; // 8th notes at 128 bpm
// Bass + pad pattern in Am / C — original “race broadcast” pulse
const MUSIC_BASS = [110, 0, 110, 0, 98, 0, 130.8, 0, 110, 0, 110, 82.4, 98, 0, 146.8, 0];
const MUSIC_LEAD = [0, 0, 440, 0, 0, 392, 0, 0, 523.25, 0, 440, 0, 0, 349.23, 392, 0];

export function scheduleMusicStep(c: BaseAudioContext, master: AudioNode, step: number, t0: number) {
  const i = step % MUSIC_BASS.length;
  const b = MUSIC_BASS[i]!;
  if (b > 0) musicBeep(c, master, b, MUSIC_STEP * 0.85, "triangle", 0.07, t0);
  const l = MUSIC_LEAD[i]!;
  if (l > 0) musicBeep(c, master, l, MUSIC_STEP * 0.5, "square", 0.018, t0);
  // Kick on 0,4,8,12
  if (i % 4 === 0) musicBeep(c, master, 55, 0.08, "sine", 0.09, t0);
  // Hat
  if (i % 2 === 1) musicBeep(c, master, 8000, 0.02, "square", 0.008, t0);
  // Soft pad swell every bar
  if (i === 0) {
    musicBeep(c, master, 220, MUSIC_STEP * 6, "sine", 0.012, t0);
    musicBeep(c, master, 329.63, MUSIC_STEP * 6, "sine", 0.01, t0 + 0.02);
  }
}

export function startMusic() {
  if (muted || music) return;
  const c = ac();
  if (!c) return;
  const master = c.createGain();
  master.gain.value = MUSIC_VOL;
  master.connect(c.destination);
  let step = 0;

  const tick = () => {
    if (!music || muted) return;
    scheduleMusicStep(c, master, step, c.currentTime + 0.04);
    step++;
    music.step = step;
    music.timer = window.setTimeout(tick, MUSIC_STEP * 1000) as unknown as number;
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
