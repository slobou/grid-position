let ctx: AudioContext | null = null;
let engine: OscillatorNode | null = null;
let engineGain: GainNode | null = null;
let crowd: OscillatorNode | null = null;
let crowdGain: GainNode | null = null;

function ac(): AudioContext {
  if (!ctx) ctx = new AudioContext();
  return ctx;
}

export async function unlockAudio() {
  const a = ac();
  if (a.state === "suspended") await a.resume();
}

export function startEngine() {
  const a = ac();
  stopEngine();
  engine = a.createOscillator();
  engine.type = "sawtooth";
  engine.frequency.value = 90;
  engineGain = a.createGain();
  engineGain.gain.value = 0.04;
  const filter = a.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 800;
  engine.connect(filter);
  filter.connect(engineGain);
  engineGain.connect(a.destination);
  engine.start();

  crowd = a.createOscillator();
  crowd.type = "triangle";
  crowd.frequency.value = 55;
  crowdGain = a.createGain();
  crowdGain.gain.value = 0.015;
  const noise = a.createBiquadFilter();
  noise.type = "bandpass";
  noise.frequency.value = 400;
  crowd.connect(noise);
  noise.connect(crowdGain);
  crowdGain.connect(a.destination);
  crowd.start();
}

export function setEngineSpeed(speed: number, max = 4) {
  if (!engine || !engineGain) return;
  const t = ac().currentTime;
  engine.frequency.setTargetAtTime(80 + speed * 55, t, 0.08);
  engineGain.gain.setTargetAtTime(0.02 + (speed / max) * 0.05, t, 0.1);
  if (crowdGain) crowdGain.gain.setTargetAtTime(0.01 + speed * 0.004, t, 0.2);
}

export function stopEngine() {
  try {
    engine?.stop();
  } catch {
    /* already stopped */
  }
  try {
    crowd?.stop();
  } catch {
    /* already stopped */
  }
  engine = null;
  engineGain = null;
  crowd = null;
  crowdGain = null;
}

export function playSkid() {
  const a = ac();
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = "sawtooth";
  o.frequency.value = 220;
  g.gain.value = 0.05;
  o.connect(g);
  g.connect(a.destination);
  o.start();
  o.frequency.exponentialRampToValueAtTime(80, a.currentTime + 0.18);
  g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + 0.2);
  o.stop(a.currentTime + 0.22);
}

export function playFlag() {
  const a = ac();
  [523, 659, 784].forEach((f, i) => {
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = "square";
    o.frequency.value = f;
    g.gain.value = 0.04;
    o.connect(g);
    g.connect(a.destination);
    const t = a.currentTime + i * 0.12;
    o.start(t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    o.stop(t + 0.28);
  });
}
