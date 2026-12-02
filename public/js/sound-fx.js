// Web Audio API 零延迟原创合成音效模块
// 提供上轨暖脆风铃木琴、下轨弹性海鼓水滴、双押五度泛音、长按流光滴答、
// 复古黄铜车铃、制谱器节拍器与延迟校准脉冲。

function clamp01(value, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(1, Math.max(0, num));
}

export function createSoundFx(initialVolumes = {}) {
  let audioCtx = null;
  let limiterNode = null;
  let masterGain = null;
  let sfxGain = null;
  let metronomeGain = null;
  let noiseBuffer = null;

  const volumes = {
    master: clamp01(initialVolumes.master, 0.85),
    sfx: clamp01(initialVolumes.sfx, 0.8),
    metronome: clamp01(initialVolumes.metronome, 0.72)
  };
  let muted = false;

  function ensureContext() {
    if (audioCtx) return audioCtx;
    const AudioCtxCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtxCtor) return null;

    audioCtx = new AudioCtxCtor({ latencyHint: "interactive" });
    masterGain = audioCtx.createGain();
    sfxGain = audioCtx.createGain();
    metronomeGain = audioCtx.createGain();

    // Lightweight DynamicsCompressorNode limiter before masterGain to prevent clipping on dense dual chords
    if (typeof audioCtx.createDynamicsCompressor === "function") {
      limiterNode = audioCtx.createDynamicsCompressor();
      limiterNode.threshold.setValueAtTime(-10, audioCtx.currentTime);
      limiterNode.knee.setValueAtTime(12, audioCtx.currentTime);
      limiterNode.ratio.setValueAtTime(8, audioCtx.currentTime);
      limiterNode.attack.setValueAtTime(0.002, audioCtx.currentTime);
      limiterNode.release.setValueAtTime(0.08, audioCtx.currentTime);
      sfxGain.connect(limiterNode);
      metronomeGain.connect(limiterNode);
      limiterNode.connect(masterGain);
    } else {
      sfxGain.connect(masterGain);
      metronomeGain.connect(masterGain);
    }
    masterGain.connect(audioCtx.destination);

    applyGains();
    noiseBuffer = createShortNoiseBuffer(audioCtx);
    return audioCtx;
  }

  function createShortNoiseBuffer(ctx) {
    const length = Math.floor(ctx.sampleRate * 0.06);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, 2.2);
      data[i] = (Math.random() * 2 - 1) * env;
    }
    return buffer;
  }

  function applyGains() {
    if (!audioCtx || !masterGain || !sfxGain || !metronomeGain) return;
    const now = audioCtx.currentTime;
    const effectiveMaster = muted ? 0 : volumes.master;
    masterGain.gain.setTargetAtTime(effectiveMaster, now, 0.008);
    sfxGain.gain.setTargetAtTime(volumes.sfx, now, 0.008);
    metronomeGain.gain.setTargetAtTime(volumes.metronome, now, 0.008);
  }

  async function unlock() {
    const ctx = ensureContext();
    if (!ctx) return false;
    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }
    return ctx.state === "running";
  }

  function setVolumes(next = {}) {
    if (next.master !== undefined) volumes.master = clamp01(next.master, volumes.master);
    if (next.sfx !== undefined) volumes.sfx = clamp01(next.sfx, volumes.sfx);
    if (next.metronome !== undefined) volumes.metronome = clamp01(next.metronome, volumes.metronome);
    applyGains();
    return getVolumes();
  }

  function getVolumes() {
    return {
      master: volumes.master,
      sfx: volumes.sfx,
      metronome: volumes.metronome,
      muted
    };
  }

  function setMuted(isMuted) {
    muted = Boolean(isMuted);
    applyGains();
  }

  function scheduleTone(dest, {
    type = "sine",
    freqStart,
    freqEnd = freqStart,
    startTime,
    attack = 0.002,
    decay = 0.14,
    peakGain = 0.25
  }) {
    const ctx = audioCtx;
    if (!ctx || !dest) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, startTime);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), startTime + decay);
    }

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, peakGain), startTime + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + attack + decay);

    osc.connect(gain);
    gain.connect(dest);
    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // ignore
      }
    };
    osc.start(startTime);
    osc.stop(startTime + attack + decay + 0.015);
  }

  function scheduleTransientBurst(dest, { startTime, filterFreq = 2600, q = 1.6, gainPeak = 0.1, duration = 0.032 }) {
    const ctx = audioCtx;
    if (!ctx || !dest || !noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(filterFreq, startTime);
    filter.Q.setValueAtTime(q, startTime);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainPeak, startTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    src.onended = () => {
      try {
        src.disconnect();
        filter.disconnect();
        gain.disconnect();
      } catch {
        // ignore
      }
    };
    src.start(startTime);
    src.stop(startTime + duration + 0.01);
  }

  function playHit(lane = "upper", judgement = "perfect", isDual = false) {
    const ctx = ensureContext();
    if (!ctx || muted || volumes.master <= 0 || volumes.sfx <= 0) return;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime + 0.001;

    if (judgement === "miss") {
      // Soft muted low thump (gentle feedback, never harsh)
      scheduleTone(sfxGain, {
        type: "triangle",
        freqStart: 155,
        freqEnd: 88,
        startTime: now,
        attack: 0.003,
        decay: 0.11,
        peakGain: 0.16
      });
      return;
    }

    const qualityGain = judgement === "perfect" ? 1.0 : judgement === "great" ? 0.88 : 0.74;

    if (lane === "upper") {
      // Bright warm marimba + coastal wind-chime harmonic
      const root = judgement === "perfect" ? 880 : judgement === "great" ? 830.6 : 784;
      scheduleTone(sfxGain, {
        type: "triangle",
        freqStart: root,
        freqEnd: root * 0.992,
        startTime: now,
        attack: 0.002,
        decay: 0.145,
        peakGain: 0.25 * qualityGain
      });
      scheduleTone(sfxGain, {
        type: "sine",
        freqStart: root * 2,
        freqEnd: root * 2,
        startTime: now,
        attack: 0.0015,
        decay: 0.085,
        peakGain: 0.11 * qualityGain
      });
      scheduleTransientBurst(sfxGain, {
        startTime: now,
        filterFreq: 3600,
        q: 1.8,
        gainPeak: 0.08 * qualityGain,
        duration: 0.024
      });

      if (isDual) {
        // Perfect fifth shimmering overtone chord
        scheduleTone(sfxGain, {
          type: "sine",
          freqStart: root * 1.498,
          freqEnd: root * 1.498,
          startTime: now,
          attack: 0.002,
          decay: 0.19,
          peakGain: 0.14 * qualityGain
        });
      }
    } else {
      // Bouncy ocean wood-drum + crisp water-drop pop
      const bodyFreq = judgement === "perfect" ? 310 : judgement === "great" ? 290 : 268;
      scheduleTone(sfxGain, {
        type: "sine",
        freqStart: bodyFreq * 1.48,
        freqEnd: bodyFreq * 0.56,
        startTime: now,
        attack: 0.002,
        decay: 0.12,
        peakGain: 0.31 * qualityGain
      });
      scheduleTone(sfxGain, {
        type: "triangle",
        freqStart: bodyFreq * 2.05,
        freqEnd: bodyFreq * 2.55,
        startTime: now,
        attack: 0.002,
        decay: 0.065,
        peakGain: 0.13 * qualityGain
      });
      scheduleTransientBurst(sfxGain, {
        startTime: now,
        filterFreq: 1650,
        q: 1.4,
        gainPeak: 0.09 * qualityGain,
        duration: 0.026
      });

      if (isDual) {
        scheduleTone(sfxGain, {
          type: "triangle",
          freqStart: bodyFreq * 1.5,
          freqEnd: bodyFreq * 1.5,
          startTime: now,
          attack: 0.002,
          decay: 0.16,
          peakGain: 0.14 * qualityGain
        });
      }
    }
  }

  function playDualResonance(judgement = "perfect") {
    const ctx = ensureContext();
    if (!ctx || muted || volumes.master <= 0 || volumes.sfx <= 0) return;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime + 0.001;
    const qualityGain = judgement === "perfect" ? 1.0 : judgement === "great" ? 0.9 : 0.78;

    // Warm fused chord shimmer: fifth + octave crystalline chime + crisp brass ping
    scheduleTone(sfxGain, {
      type: "triangle",
      freqStart: 659.25,
      freqEnd: 656,
      startTime: now,
      attack: 0.002,
      decay: 0.21,
      peakGain: 0.16 * qualityGain
    });
    scheduleTone(sfxGain, {
      type: "sine",
      freqStart: 1318.5,
      freqEnd: 1314,
      startTime: now,
      attack: 0.0015,
      decay: 0.24,
      peakGain: 0.14 * qualityGain
    });
    scheduleTone(sfxGain, {
      type: "sine",
      freqStart: 1975.5,
      freqEnd: 1970,
      startTime: now + 0.008,
      attack: 0.0015,
      decay: 0.19,
      peakGain: 0.095 * qualityGain
    });
    scheduleTransientBurst(sfxGain, {
      startTime: now,
      filterFreq: 4200,
      q: 2.0,
      gainPeak: 0.08 * qualityGain,
      duration: 0.028
    });
  }

  function playHoldTick(lane = "upper") {
    const ctx = ensureContext();
    if (!ctx || muted || volumes.master <= 0 || volumes.sfx <= 0) return;
    if (ctx.state === "suspended") return;

    const now = ctx.currentTime + 0.001;
    const freq = lane === "upper" ? 1318.5 : 987.8;
    scheduleTone(sfxGain, {
      type: "sine",
      freqStart: freq,
      freqEnd: freq * 1.06,
      startTime: now,
      attack: 0.002,
      decay: 0.045,
      peakGain: 0.065
    });
  }

  function playMetronome(isAccent = false) {
    const ctx = ensureContext();
    if (!ctx || muted || volumes.master <= 0 || volumes.metronome <= 0) return;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime + 0.001;
    const freq = isAccent ? 1240 : 880;
    scheduleTone(metronomeGain, {
      type: "triangle",
      freqStart: freq,
      freqEnd: freq * 0.92,
      startTime: now,
      attack: 0.0015,
      decay: isAccent ? 0.055 : 0.04,
      peakGain: isAccent ? 0.34 : 0.22
    });
    scheduleTransientBurst(metronomeGain, {
      startTime: now,
      filterFreq: isAccent ? 3200 : 2400,
      q: 2.2,
      gainPeak: isAccent ? 0.09 : 0.055,
      duration: 0.018
    });
  }

  function playBell() {
    const ctx = ensureContext();
    if (!ctx || muted || volumes.master <= 0 || volumes.sfx <= 0) return;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime + 0.002;
    // Vintage brass bicycle bell double-ring ("ring-ring!")
    const strikes = [0, 0.095];
    for (const offset of strikes) {
      const t = now + offset;
      scheduleTone(sfxGain, {
        type: "sine",
        freqStart: 2093,
        freqEnd: 2088,
        startTime: t,
        attack: 0.0015,
        decay: 0.28,
        peakGain: 0.16
      });
      scheduleTone(sfxGain, {
        type: "sine",
        freqStart: 4186,
        freqEnd: 4175,
        startTime: t,
        attack: 0.001,
        decay: 0.18,
        peakGain: 0.08
      });
      scheduleTone(sfxGain, {
        type: "triangle",
        freqStart: 3136,
        freqEnd: 3128,
        startTime: t,
        attack: 0.001,
        decay: 0.14,
        peakGain: 0.055
      });
    }
  }

  function playCalibrationTick() {
    const ctx = ensureContext();
    if (!ctx || muted || volumes.master <= 0) return;
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime + 0.001;
    const calDest = limiterNode || masterGain;
    // Short sharp calibration pulse for accurate human reaction measurement
    scheduleTone(calDest, {
      type: "sine",
      freqStart: 1000,
      freqEnd: 1000,
      startTime: now,
      attack: 0.001,
      decay: 0.032,
      peakGain: 0.34
    });
    scheduleTone(calDest, {
      type: "triangle",
      freqStart: 2000,
      freqEnd: 1800,
      startTime: now,
      attack: 0.001,
      decay: 0.02,
      peakGain: 0.14
    });
  }

  return {
    unlock,
    playHit,
    playDualResonance,
    playHoldTick,
    playMetronome,
    playBell,
    playCalibrationTick,
    setVolumes,
    getVolumes,
    setMuted
  };
}
