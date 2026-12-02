import { CHART_VERSION } from "../shared/chart-schema.js";

const BPM = 120;
const BEAT_MS = 60_000 / BPM;
const DURATION_MS = 32_000;
const SAMPLE_RATE = 44_100;
const SAMPLES_PER_BEAT = SAMPLE_RATE * BEAT_MS / 1000;
const TAU = Math.PI * 2;

export const DEMO_SONG = Object.freeze({
  id: "song-demo-sunset",
  title: "海风节拍演示",
  artist: "Pelican Studio",
  bpm: BPM,
  offsetMs: 0,
  durationMs: DURATION_MS,
  audioUrl: "/media/demo-sunset.wav",
  audioFilename: "demo-sunset.wav",
  audioMime: "audio/wav",
  builtin: true
});

// Four-beat count-in, then the reviewed 60-note demo chart.
const demoNotes = [
  [2000, "upper", "tap", 0], [2500, "lower", "tap", 0], [3000, "upper", "tap", 0], [3500, "lower", "tap", 0],
  [4000, "upper", "tap", 0], [4000, "lower", "tap", 0], [4500, "upper", "tap", 0], [5000, "lower", "hold", 750],
  [6000, "lower", "tap", 0], [6500, "upper", "hold", 1000], [7000, "lower", "tap", 0], [7500, "lower", "tap", 0],
  [8000, "upper", "tap", 0], [8500, "lower", "tap", 0], [9000, "lower", "tap", 0], [10000, "upper", "tap", 0],
  [10000, "lower", "tap", 0], [10500, "lower", "tap", 0], [11000, "upper", "tap", 0], [11500, "lower", "tap", 0],
  [12000, "upper", "tap", 0], [12000, "lower", "tap", 0], [12500, "upper", "tap", 0], [13000, "lower", "hold", 750],
  [14000, "lower", "tap", 0], [14500, "upper", "hold", 1000], [15000, "lower", "tap", 0], [15500, "lower", "tap", 0],
  [16000, "upper", "tap", 0], [16500, "lower", "tap", 0], [17000, "lower", "tap", 0], [18000, "upper", "tap", 0],
  [18000, "lower", "tap", 0], [18500, "lower", "tap", 0], [19000, "lower", "tap", 0], [19500, "lower", "tap", 0],
  [20000, "upper", "tap", 0], [20000, "lower", "tap", 0], [20500, "upper", "tap", 0], [21000, "lower", "hold", 750],
  [22000, "lower", "tap", 0], [22500, "upper", "hold", 1000], [23000, "lower", "tap", 0], [23500, "lower", "tap", 0],
  [24000, "upper", "tap", 0], [24500, "lower", "tap", 0], [25000, "lower", "tap", 0], [26000, "upper", "tap", 0],
  [26000, "lower", "tap", 0], [26500, "upper", "tap", 0], [27000, "upper", "tap", 0], [27500, "upper", "tap", 0],
  [28000, "upper", "tap", 0], [28000, "lower", "tap", 0], [28500, "upper", "tap", 0], [29000, "lower", "hold", 750],
  [30000, "lower", "tap", 0], [30500, "upper", "hold", 1000], [31000, "lower", "tap", 0], [31500, "lower", "tap", 0]
];
const notes = demoNotes.map(([timeMs, lane, type, durationMs], index) => Object.freeze({
  id: `note-${index + 1}`, lane, type, timeMs, durationMs
}));

export const DEMO_CHART = Object.freeze({
  id: "chart-demo-normal",
  songId: DEMO_SONG.id,
  name: "Standard",
  difficulty: "normal",
  level: 5,
  author: DEMO_SONG.artist,
  bpm: BPM,
  offsetMs: 0,
  noteSpeed: 1,
  version: CHART_VERSION,
  notes: Object.freeze(notes),
  bpmChanges: Object.freeze([])
});

// Original synthesized tones; no samples or external audio assets.
export function createDemoWav() {
  const sampleCount = SAMPLE_RATE * DURATION_MS / 1000;
  const channelCount = 1;
  const blockAlign = channelCount * 2;
  const wave = Buffer.alloc(44 + sampleCount * blockAlign);
  wave.write("RIFF", 0);
  wave.writeUInt32LE(wave.length - 8, 4);
  wave.write("WAVEfmt ", 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(channelCount, 22);
  wave.writeUInt32LE(SAMPLE_RATE, 24);
  wave.writeUInt32LE(SAMPLE_RATE * blockAlign, 28);
  wave.writeUInt16LE(blockAlign, 32);
  wave.writeUInt16LE(16, 34);
  wave.write("data", 36);
  wave.writeUInt32LE(sampleCount * blockAlign, 40);

  const chords = [[48, 55, 59, 62], [45, 52, 55, 60], [41, 48, 52, 57], [43, 50, 57, 59]]
    .map(chord => chord.map(midi => TAU * 440 * 2 ** ((midi - 69) / 12)));
  let seed = 8129;
  let previousNoise = 0;
  for (let index = 0; index < sampleCount; index++) {
    const beat = Math.floor(index / SAMPLES_PER_BEAT);
    const beatInBar = beat % 4;
    const time = (index % SAMPLES_PER_BEAT) / SAMPLE_RATE;
    const onset = Math.min(1, time / 0.0015);
    const timeInBar = beatInBar * BEAT_MS / 1000 + time;
    let sample = 0;

    if (beat < 4) {
      const click = TAU * (beat === 0 ? 1280 : 960) * time;
      sample = 0.28 * onset * Math.exp(-time * 48) * (Math.sin(click) + 0.28 * Math.sin(1.8 * click));
    } else {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = seed / 0x80000000 - 1;
      const subdivisionTime = time % 0.25;
      const highNoise = noise - previousNoise;
      previousNoise = noise;
      const hat = Math.min(1, subdivisionTime / 0.001) * Math.exp(-subdivisionTime * 95);
      sample += (time < 0.25 ? 0.055 : 0.032) * highNoise * hat;
      if (beatInBar % 2 === 0) {
        const kick = TAU * (49 * time + 2.8 * (1 - Math.exp(-time * 38)));
        sample += 0.34 * onset * Math.exp(-time * 17) * Math.sin(kick);
      } else {
        sample += onset * (0.15 * noise * Math.exp(-time * 32) +
          0.13 * Math.sin(TAU * 760 * time) * Math.exp(-time * 55));
      }
      const chord = chords[(Math.floor(beat / 4) - 1) % chords.length];
      const chordEnv = Math.min(1, timeInBar / 0.035, (2 - timeInBar) / 0.14) * Math.exp(-timeInBar * 0.8);
      for (const frequency of chord) {
        const phase = frequency * timeInBar;
        sample += 0.080 * chordEnv * (Math.sin(phase) + 0.24 * Math.sin(2 * phase) + 0.12 * Math.sin(3 * phase));
      }
    }

    const endFade = Math.min(1, (sampleCount - 1 - index) / (SAMPLE_RATE * 0.20));
    wave.writeInt16LE(Math.round(32767 * Math.max(-1, Math.min(1, sample * endFade))), 44 + index * blockAlign);
  }
  return wave;
}
