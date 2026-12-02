// 高精度双轨节奏判定引擎与延迟校准会话
// - HTMLAudioElement 音频同步 + performance.now() 微插值防抖动漂移校正
// - 支持任意 startTimeMs 断点起播（制谱器局部试玩）
// - 严格遵守判定总次数契约：tap = 1 次判定，hold = 2 次判定（头部 + 尾部）
// - 双轨独立改键 + 鼠标左右键 + 双指交替 + 长按尾判 + 双押同步反馈

import {
  JUDGEMENT_WINDOWS_MS,
  DUAL_SYNC_WINDOW_MS,
  computeAccuracy,
  computeGrade,
  computeBadge,
  computeScoreFromCounts,
  clampNumber
} from "/shared/chart-schema.js";

export const DEFAULT_KEY_BINDINGS = Object.freeze({
  upper: ["KeyF", "KeyD"],
  lower: ["KeyJ", "KeyK"],
  mouseEnabled: true
});

const HOLD_TAIL_PERFECT_MS = 120;
const HOLD_TAIL_GOOD_EARLY_MS = 220;
const HOLD_TICK_INTERVAL_MS = 125;
const PRE_ROLL_MS = 1200;
const POST_ROLL_MS = 950;
const BASE_APPROACH_MS = 1550;
const MAX_AUDIO_EXTRAPOLATION_MS = 120;

function normalizeKeyBindings(bindings = {}) {
  const upper = Array.isArray(bindings.upper) && bindings.upper.length > 0
    ? [...new Set(bindings.upper.filter((c) => typeof c === "string" && c.trim()))]
    : [...DEFAULT_KEY_BINDINGS.upper];
  const lower = Array.isArray(bindings.lower) && bindings.lower.length > 0
    ? [...new Set(bindings.lower.filter((c) => typeof c === "string" && c.trim()))]
    : [...DEFAULT_KEY_BINDINGS.lower];
  const mouseEnabled =
    bindings.mouseEnabled !== undefined ? Boolean(bindings.mouseEnabled) : true;
  return { upper, lower, mouseEnabled };
}

function classifyTapDelta(absDeltaMs) {
  if (absDeltaMs <= JUDGEMENT_WINDOWS_MS.perfect) return "perfect";
  if (absDeltaMs <= JUDGEMENT_WINDOWS_MS.great) return "great";
  if (absDeltaMs <= JUDGEMENT_WINDOWS_MS.good) return "good";
  return "miss";
}

function isInteractiveInputTarget(target) {
  if (!target || typeof target !== "object") return false;
  if (
    typeof target.closest === "function" &&
    target.closest("input,textarea,select,button,a,[contenteditable='true']")
  ) {
    return true;
  }
  const tag = String(target.tagName || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON" || tag === "A") {
    return true;
  }
  return Boolean(target.isContentEditable);
}

export function createRhythmEngine({
  stage,
  soundFx,
  onHudUpdate,
  onFinish,
  onStateChange
} = {}) {
  let state = "idle"; // "idle" | "playing" | "paused" | "finished"
  let sessionToken = 0;
  let isResuming = false;
  let activeChart = null;
  let activeSong = null;
  let audioEl = null;
  let ownsAudioEl = false;
  let inputElement = null;

  let keyBindings = normalizeKeyBindings(DEFAULT_KEY_BINDINGS);
  let calibrationMs = 0;
  let noteSpeedMultiplier = 1.0;
  let playbackRate = 1.0;
  let musicVolume = 0.9 * 0.85;
  let startTimeMs = 0;
  let isPlaytest = false;
  let durationMs = 0;
  let endTargetMs = 0;

  // High-precision smoothed clock state
  let chartTimeMs = 0;
  let lastFramePerf = 0;
  let lastRawAudioSec = -1;
  let audioAnchorRawMs = 0;
  let audioAnchorPerf = 0;
  let audioStarted = false;
  let audioFallbackMonotonic = false;
  let rafId = null;

  // Runtime notes & counters
  let runtimeNotes = [];
  let expectedTotalJudgements = 0;
  let tapCount = 0;
  let holdCount = 0;

  let stats = createEmptyStats();

  // Active pressed keys / mouse buttons per lane (for multi-finger & hold tracking)
  const pressedInputsByLane = {
    upper: new Set(),
    lower: new Set()
  };

  function createEmptyStats() {
    return {
      score: 0,
      accuracy: 100,
      combo: 0,
      maxCombo: 0,
      perfect: 0,
      great: 0,
      good: 0,
      miss: 0,
      grade: "S",
      badge: "AP",
      offsetSumMs: 0,
      offsetCount: 0,
      avgOffsetMs: 0,
      earlyCount: 0,
      lateCount: 0,
      totalJudged: 0,
      expectedJudgements: 0
    };
  }

  function setState(nextState) {
    if (state === nextState) return;
    state = nextState;
    if (typeof onStateChange === "function") {
      onStateChange({
        state,
        isPlaytest,
        startTimeMs,
        currentTimeMs: chartTimeMs
      });
    }
  }

  function getApproachMs() {
    const chartNoteSpeed = Number(activeChart?.noteSpeed) || 1.0;
    const combinedSpeed = clampNumber(chartNoteSpeed * noteSpeedMultiplier, 0.45, 3.0, 1.0);
    return Math.round(BASE_APPROACH_MS / combinedSpeed);
  }

  function getOffsetShiftMs() {
    return calibrationMs;
  }

  function buildRuntimeNotes(chart, playStartMs) {
    const rawNotes = Array.isArray(chart?.notes) ? chart.notes : [];
    const sourceNotes = rawNotes
      .map((n, i) => ({
        id: n.id || `note-${i + 1}`,
        lane: n.lane === "lower" ? "lower" : "upper",
        type: n.type === "hold" ? "hold" : "tap",
        timeMs: Number(n.timeMs) || 0,
        durationMs: n.type === "hold" ? Math.max(0, Number(n.durationMs) || 0) : 0
      }))
      .sort((a, b) => a.timeMs - b.timeMs);

    tapCount = 0;
    holdCount = 0;
    expectedTotalJudgements = 0;

    const list = [];
    for (let i = 0; i < sourceNotes.length; i++) {
      const n = sourceNotes[i];
      const timeMs = n.timeMs;
      const duration = n.durationMs;
      const skipped = playStartMs > 0 && timeMs < playStartMs;

      if (!skipped) {
        if (n.type === "hold") {
          holdCount++;
          expectedTotalJudgements += 2;
        } else {
          tapCount++;
          expectedTotalJudgements += 1;
        }
      }

      const runtimeNote = {
        id: n.id,
        lane: n.lane,
        type: n.type,
        timeMs,
        durationMs: duration,
        endTimeMs: timeMs + duration,
        isDual: false,
        dualPair: null,
        state: skipped ? "skipped" : "pending", // "skipped" | "pending" | "holding" | "hit" | "missed"
        headJudged: skipped,
        tailJudged: skipped || n.type !== "hold",
        holdInputId: null,
        nextHoldTickMs: timeMs + HOLD_TICK_INTERVAL_MS
      };
      list.push(runtimeNote);
    }

    // Bind strict 1-to-1 maximum-cardinality dual pairs on sorted active notes
    // (For interval bipartite graphs with |u - l| <= DUAL_SYNC_WINDOW_MS, sorted two-pointer matching is exact.)
    const activeUppers = [];
    const activeLowers = [];
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (n.state === "skipped") continue;
      if (n.lane === "upper") activeUppers.push(n);
      else activeLowers.push(n);
    }
    let uIdx = 0;
    let lIdx = 0;
    while (uIdx < activeUppers.length && lIdx < activeLowers.length) {
      const up = activeUppers[uIdx];
      const lo = activeLowers[lIdx];
      const diff = up.timeMs - lo.timeMs;
      if (Math.abs(diff) <= DUAL_SYNC_WINDOW_MS) {
        const tracker = {
          upperHit: false,
          lowerHit: false,
          upperJudgement: null,
          lowerJudgement: null,
          resonanceFired: false
        };
        up.isDual = true;
        lo.isDual = true;
        up.dualPair = tracker;
        lo.dualPair = tracker;
        uIdx += 1;
        lIdx += 1;
      } else if (diff < 0) {
        uIdx += 1;
      } else {
        lIdx += 1;
      }
    }

    return list;
  }

  function worstHitJudgement(a, b) {
    const rank = { perfect: 3, great: 2, good: 1, miss: 0 };
    const ra = rank[a] ?? 0;
    const rb = rank[b] ?? 0;
    return ra <= rb ? a : b;
  }

  function maybeFireDualResonance(note, judgement) {
    const pair = note?.dualPair;
    if (!pair || pair.resonanceFired) return;
    if (judgement === "miss") return;

    if (note.lane === "upper") {
      pair.upperHit = true;
      pair.upperJudgement = judgement;
    } else {
      pair.lowerHit = true;
      pair.lowerJudgement = judgement;
    }

    if (pair.upperHit && pair.lowerHit) {
      pair.resonanceFired = true;
      const combined = worstHitJudgement(pair.upperJudgement, pair.lowerJudgement);
      if (stage && typeof stage.triggerDualResonance === "function") {
        stage.triggerDualResonance(combined);
      }
      if (soundFx && typeof soundFx.playDualResonance === "function") {
        soundFx.playDualResonance(combined);
      }
    }
  }

  function recomputeDerivedStats() {
    const { perfect, great, good, miss, maxCombo, offsetSumMs, offsetCount } = stats;
    const totalJudged = perfect + great + good + miss;
    stats.totalJudged = totalJudged;
    stats.expectedJudgements = expectedTotalJudgements;
    stats.accuracy = computeAccuracy({ perfect, great, good, miss });
    stats.grade = computeGrade(stats.accuracy);
    stats.badge = computeBadge({ perfect, great, good, miss });
    stats.score = computeScoreFromCounts({ perfect, great, good, miss, maxCombo });
    stats.avgOffsetMs =
      offsetCount > 0 ? Number((offsetSumMs / offsetCount).toFixed(1)) : 0;
  }

  function recordJudgement(
    judgement,
    { lane, deltaMs = null, isDual = false, isHoldTail = false, silent = false, deferDualResonance = false } = {}
  ) {
    if (judgement === "perfect") {
      stats.perfect += 1;
      stats.combo += 1;
    } else if (judgement === "great") {
      stats.great += 1;
      stats.combo += 1;
    } else if (judgement === "good") {
      stats.good += 1;
      stats.combo += 1;
    } else {
      stats.miss += 1;
      stats.combo = 0;
    }

    if (stats.combo > stats.maxCombo) {
      stats.maxCombo = stats.combo;
    }

    if (judgement !== "miss" && !isHoldTail && Number.isFinite(deltaMs)) {
      stats.offsetSumMs += deltaMs;
      stats.offsetCount += 1;
      if (deltaMs <= -15) stats.earlyCount += 1;
      else if (deltaMs >= 15) stats.lateCount += 1;
    }

    recomputeDerivedStats();

    if (!silent) {
      if (stage && typeof stage.triggerHit === "function") {
        stage.triggerHit(lane, judgement, {
          isDual,
          combo: stats.combo,
          deltaMs: Number.isFinite(deltaMs) ? deltaMs : 0,
          isHoldTail,
          deferDualResonance
        });
      }
      if (soundFx && typeof soundFx.playHit === "function") {
        soundFx.playHit(lane, judgement, isDual && !deferDualResonance);
      }
    }
  }

  function emitHud(force = false) {
    if (typeof onHudUpdate !== "function") return;
    if (!force && state === "idle") return;
    const progress =
      durationMs > 0
        ? clampNumber((chartTimeMs - startTimeMs) / Math.max(1, durationMs - startTimeMs), 0, 1, 0)
        : 0;
    onHudUpdate({
      score: stats.score,
      accuracy: stats.accuracy,
      combo: stats.combo,
      maxCombo: stats.maxCombo,
      perfect: stats.perfect,
      great: stats.great,
      good: stats.good,
      miss: stats.miss,
      grade: stats.grade,
      badge: stats.badge,
      avgOffsetMs: stats.avgOffsetMs,
      earlyCount: stats.earlyCount,
      lateCount: stats.lateCount,
      totalJudged: stats.totalJudged,
      expectedJudgements: expectedTotalJudgements,
      currentTimeMs: Math.round(chartTimeMs),
      durationMs: Math.round(durationMs),
      progress,
      isPlaytest,
      startTimeMs,
      state
    });
  }

  function buildResultSnapshot() {
    recomputeDerivedStats();
    return {
      score: stats.score,
      accuracy: stats.accuracy,
      maxCombo: stats.maxCombo,
      combo: stats.combo,
      perfect: stats.perfect,
      great: stats.great,
      good: stats.good,
      miss: stats.miss,
      grade: stats.grade,
      badge: stats.badge,
      avgOffsetMs: stats.avgOffsetMs,
      earlyCount: stats.earlyCount,
      lateCount: stats.lateCount,
      totalJudged: stats.totalJudged,
      expectedJudgements: expectedTotalJudgements,
      tapCount,
      holdCount,
      isPlaytest,
      startTimeMs,
      songId: activeSong?.id || activeChart?.songId || null,
      chartId: activeChart?.id || null
    };
  }

  // ---------- Audio Clock Smoothing & Drift Correction ----------
  function activateAudioFallback(expectedToken) {
    if (expectedToken !== sessionToken) return;
    audioFallbackMonotonic = true;
    audioAnchorPerf = performance.now();
    audioAnchorRawMs = chartTimeMs;
  }

  function syncClockFromAudio(nowPerf) {
    if (!audioEl || audioFallbackMonotonic) {
      const dtMs = (nowPerf - lastFramePerf) * playbackRate;
      chartTimeMs += dtMs;
      return;
    }

    // Pre-roll before audio begins (handles negative pre-roll and positive offsetShift cleanly)
    if (!audioStarted) {
      const dtMs = (nowPerf - lastFramePerf) * playbackRate;
      chartTimeMs += dtMs;
      const offsetShift = getOffsetShiftMs();
      const targetAudioMs = chartTimeMs + offsetShift;
      if (targetAudioMs >= 0) {
        audioStarted = true;
        const playToken = sessionToken;
        try {
          audioEl.playbackRate = playbackRate;
          audioEl.volume = clampNumber(musicVolume, 0, 1, 0.765);
          audioEl.currentTime = targetAudioMs / 1000;
          const playPromise = audioEl.play();
          if (playPromise && typeof playPromise.catch === "function") {
            playPromise.catch(() => {
              activateAudioFallback(playToken);
            });
          }
        } catch {
          activateAudioFallback(playToken);
        }
        lastRawAudioSec = audioEl.currentTime;
        audioAnchorRawMs = lastRawAudioSec * 1000 - offsetShift;
        audioAnchorPerf = nowPerf;
      }
      return;
    }

    if (audioEl.ended) {
      const dtMs = (nowPerf - lastFramePerf) * playbackRate;
      chartTimeMs += dtMs;
      return;
    }

    if (audioEl.paused) {
      audioAnchorPerf = nowPerf;
      return;
    }

    const rawSec = audioEl.currentTime;
    const offsetShift = getOffsetShiftMs();

    // Update anchor whenever browser advances HTMLAudioElement.currentTime
    if (rawSec !== lastRawAudioSec) {
      lastRawAudioSec = rawSec;
      audioAnchorRawMs = rawSec * 1000 - offsetShift;
      audioAnchorPerf = nowPerf;
    }

    // Cap extrapolation during buffering stalls so notes never drift ahead and snap back
    const sinceAnchorMs = nowPerf - audioAnchorPerf;
    if (sinceAnchorMs > MAX_AUDIO_EXTRAPOLATION_MS) {
      const cappedMs = audioAnchorRawMs + MAX_AUDIO_EXTRAPOLATION_MS * playbackRate;
      if (chartTimeMs > cappedMs) {
        chartTimeMs = cappedMs;
      }
      return;
    }

    // Micro-interpolated high-resolution time between coarse audio.currentTime ticks
    const estimatedMs = audioAnchorRawMs + sinceAnchorMs * playbackRate;
    const drift = estimatedMs - chartTimeMs;

    if (Math.abs(drift) > 85) {
      // Hard snap on large seek or tab hitch
      chartTimeMs = estimatedMs;
    } else {
      // Gentle drift convergence prevents note micro-jitter
      const stepMs = (nowPerf - lastFramePerf) * playbackRate;
      chartTimeMs = chartTimeMs + stepMs + drift * 0.22;
    }
  }

  // ---------- Judgement Processing (Press / Release / Auto-Miss & Hold Tail) ----------
  function handleLanePress(lane, inputId) {
    if (state !== "playing") return;

    const laneSet = pressedInputsByLane[lane];
    if (laneSet.has(inputId)) return;
    laneSet.add(inputId);

    if (stage && typeof stage.triggerPressFeedback === "function") {
      stage.triggerPressFeedback(lane, true);
    }

    // Find the earliest pending note on this lane within the miss window
    let candidate = null;
    let candidateDelta = 0;

    for (let i = 0; i < runtimeNotes.length; i++) {
      const note = runtimeNotes[i];
      if (note.state !== "pending" || note.lane !== lane) continue;

      const deltaMs = chartTimeMs - note.timeMs; // negative = FAST, positive = LATE
      if (deltaMs < -JUDGEMENT_WINDOWS_MS.miss) {
        // Notes are sorted by timeMs; no earlier hittable note beyond this point
        break;
      }
      if (Math.abs(deltaMs) <= JUDGEMENT_WINDOWS_MS.miss) {
        candidate = note;
        candidateDelta = deltaMs;
        break;
      }
    }

    if (!candidate) return;

    const absDelta = Math.abs(candidateDelta);
    const judgement = classifyTapDelta(absDelta);

    const hasPairedDual = Boolean(candidate.dualPair);

    if (candidate.type === "tap") {
      candidate.headJudged = true;
      candidate.state = judgement === "miss" ? "missed" : "hit";
      recordJudgement(judgement, {
        lane,
        deltaMs: candidateDelta,
        isDual: candidate.isDual,
        deferDualResonance: hasPairedDual
      });
      if (hasPairedDual && judgement !== "miss") {
        maybeFireDualResonance(candidate, judgement);
      }
    } else {
      // Hold note head hit
      candidate.headJudged = true;
      if (judgement === "miss") {
        // Head miss also forfeits the hold tail -> 2 misses total (matches backend contract)
        candidate.tailJudged = true;
        candidate.state = "missed";
        recordJudgement("miss", {
          lane,
          deltaMs: candidateDelta,
          isDual: candidate.isDual,
          deferDualResonance: hasPairedDual
        });
        recordJudgement("miss", { lane, isDual: false, isHoldTail: true, silent: true });
      } else {
        candidate.state = "holding";
        candidate.holdInputId = inputId;
        candidate.nextHoldTickMs = Math.max(chartTimeMs + HOLD_TICK_INTERVAL_MS, candidate.timeMs + HOLD_TICK_INTERVAL_MS);
        recordJudgement(judgement, {
          lane,
          deltaMs: candidateDelta,
          isDual: candidate.isDual,
          deferDualResonance: hasPairedDual
        });
        if (hasPairedDual) {
          maybeFireDualResonance(candidate, judgement);
        }
      }
    }

    emitHud(true);
  }

  function settleReleasedHold(note) {
    const remainingMs = note.endTimeMs - chartTimeMs;
    note.tailJudged = true;
    note.holdInputId = null;

    if (remainingMs <= HOLD_TAIL_PERFECT_MS) {
      note.state = "hit";
      recordJudgement("perfect", {
        lane: note.lane,
        isDual: false,
        isHoldTail: true
      });
    } else if (remainingMs <= HOLD_TAIL_GOOD_EARLY_MS) {
      note.state = "hit";
      recordJudgement("good", {
        lane: note.lane,
        deltaMs: -remainingMs,
        isDual: false,
        isHoldTail: true
      });
    } else {
      note.state = "missed";
      recordJudgement("miss", {
        lane: note.lane,
        isDual: false,
        isHoldTail: true
      });
    }
  }

  function reconcileActiveHolds() {
    let changed = false;
    for (let i = 0; i < runtimeNotes.length; i++) {
      const note = runtimeNotes[i];
      if (note.state !== "holding") continue;

      const laneSet = pressedInputsByLane[note.lane];
      if (laneSet.size === 0) {
        settleReleasedHold(note);
        changed = true;
      } else if (!laneSet.has(note.holdInputId)) {
        note.holdInputId = laneSet.values().next().value;
      }
    }
    if (changed) {
      emitHud(true);
    }
  }

  function handleLaneRelease(lane, inputId) {
    const laneSet = pressedInputsByLane[lane];
    laneSet.delete(inputId);

    if (stage && typeof stage.triggerPressFeedback === "function") {
      stage.triggerPressFeedback(lane, laneSet.size > 0);
    }

    if (state !== "playing") return;

    // If another key on the same lane is still held, transfer hold ownership seamlessly
    for (let i = 0; i < runtimeNotes.length; i++) {
      const note = runtimeNotes[i];
      if (note.state !== "holding" || note.lane !== lane) continue;
      if (note.holdInputId !== inputId) continue;

      if (laneSet.size > 0) {
        note.holdInputId = laneSet.values().next().value;
        continue;
      }

      settleReleasedHold(note);
      emitHud(true);
    }
  }

  function updateNotesAndAutoJudgements() {
    let anyUnresolved = false;
    let holdingUpper = false;
    let holdingLower = false;

    for (let i = 0; i < runtimeNotes.length; i++) {
      const note = runtimeNotes[i];
      if (note.state === "skipped" || note.state === "hit" || note.state === "missed") {
        continue;
      }

      if (note.state === "pending") {
        if (chartTimeMs - note.timeMs > JUDGEMENT_WINDOWS_MS.miss) {
          note.headJudged = true;
          note.state = "missed";
          recordJudgement("miss", { lane: note.lane, isDual: note.isDual });
          if (note.type === "hold" && !note.tailJudged) {
            // Strict contract: missed hold head counts both head + tail as 2 misses
            note.tailJudged = true;
            recordJudgement("miss", { lane: note.lane, isDual: false, isHoldTail: true, silent: true });
          }
          emitHud(true);
        } else {
          anyUnresolved = true;
        }
      } else if (note.state === "holding") {
        const laneSet = pressedInputsByLane[note.lane];
        if (laneSet.size === 0) {
          settleReleasedHold(note);
          emitHud(true);
        } else {
          if (!laneSet.has(note.holdInputId)) {
            note.holdInputId = laneSet.values().next().value;
          }
          if (chartTimeMs >= note.endTimeMs) {
            note.tailJudged = true;
            note.holdInputId = null;
            note.state = "hit";
            recordJudgement("perfect", {
              lane: note.lane,
              isDual: false,
              isHoldTail: true
            });
            emitHud(true);
          } else {
            anyUnresolved = true;
            if (note.lane === "upper") holdingUpper = true;
            else holdingLower = true;

            if (chartTimeMs >= note.nextHoldTickMs) {
              note.nextHoldTickMs += HOLD_TICK_INTERVAL_MS;
              if (soundFx && typeof soundFx.playHoldTick === "function") {
                soundFx.playHoldTick(note.lane);
              }
            }
          }
        }
      }
    }

    return { anyUnresolved, holdingUpper, holdingLower };
  }

  function finalizeRemainingUnjudgedAsMiss() {
    for (let i = 0; i < runtimeNotes.length; i++) {
      const note = runtimeNotes[i];
      if (note.state === "pending") {
        note.headJudged = true;
        note.state = "missed";
        recordJudgement("miss", { lane: note.lane, silent: true });
        if (note.type === "hold" && !note.tailJudged) {
          note.tailJudged = true;
          recordJudgement("miss", { lane: note.lane, isHoldTail: true, silent: true });
        }
      } else if (note.state === "holding") {
        note.tailJudged = true;
        note.state = "hit";
        recordJudgement("perfect", { lane: note.lane, isHoldTail: true, silent: true });
      }
    }
  }

  function finishSession() {
    finalizeRemainingUnjudgedAsMiss();
    stopLoop();
    detachInputListeners();
    if (audioEl && !audioEl.paused) {
      try {
        audioEl.pause();
      } catch {
        // ignore
      }
    }
    setState("finished");
    const result = buildResultSnapshot();
    emitHud(true);
    if (typeof onFinish === "function") {
      onFinish(result);
    }
  }

  // ---------- Input Event Listeners ----------
  function resolveKeyLane(code) {
    if (keyBindings.upper.includes(code)) return "upper";
    if (keyBindings.lower.includes(code)) return "lower";
    return null;
  }

  function onKeyDown(e) {
    if (state !== "playing") return;
    if (e.repeat) return;
    if (isInteractiveInputTarget(e.target)) return;

    const lane = resolveKeyLane(e.code);
    if (!lane) return;
    e.preventDefault();
    handleLanePress(lane, `key:${e.code}`);
  }

  function onKeyUp(e) {
    const lane = resolveKeyLane(e.code);
    if (!lane) return;
    handleLaneRelease(lane, `key:${e.code}`);
  }

  function onMouseDown(e) {
    if (state !== "playing" || !keyBindings.mouseEnabled) return;
    if (isInteractiveInputTarget(e.target)) return;
    if (e.button === 0) {
      e.preventDefault();
      handleLanePress("upper", "mouse:0");
    } else if (e.button === 2) {
      e.preventDefault();
      handleLanePress("lower", "mouse:2");
    }
  }

  function onMouseUp(e) {
    if (!keyBindings.mouseEnabled) return;
    if (e.button === 0) {
      handleLaneRelease("upper", "mouse:0");
    } else if (e.button === 2) {
      handleLaneRelease("lower", "mouse:2");
    }
  }

  function onContextMenu(e) {
    if (state === "playing" && keyBindings.mouseEnabled) {
      e.preventDefault();
    }
  }

  function onWindowBlur() {
    for (const lane of ["upper", "lower"]) {
      for (const id of Array.from(pressedInputsByLane[lane])) {
        handleLaneRelease(lane, id);
      }
    }
  }

  let listenersAttached = false;
  function attachInputListeners() {
    if (listenersAttached) return;
    listenersAttached = true;
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onWindowBlur);
    const mouseTarget = inputElement || window;
    mouseTarget.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mouseup", onMouseUp);
    mouseTarget.addEventListener("contextmenu", onContextMenu);
  }

  function detachInputListeners() {
    if (!listenersAttached) return;
    listenersAttached = false;
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onWindowBlur);
    const mouseTarget = inputElement || window;
    mouseTarget.removeEventListener("mousedown", onMouseDown);
    window.removeEventListener("mouseup", onMouseUp);
    mouseTarget.removeEventListener("contextmenu", onContextMenu);
    pressedInputsByLane.upper.clear();
    pressedInputsByLane.lower.clear();
    if (stage && typeof stage.triggerPressFeedback === "function") {
      stage.triggerPressFeedback("upper", false);
      stage.triggerPressFeedback("lower", false);
    }
  }

  // ---------- Main RAF Loop ----------
  let lastHudEmitPerf = 0;

  function tick(nowPerf) {
    if (state !== "playing") return;

    const dtSec = clampNumber((nowPerf - lastFramePerf) / 1000, 0.001, 0.05, 0.016);
    syncClockFromAudio(nowPerf);
    lastFramePerf = nowPerf;

    const { anyUnresolved, holdingUpper, holdingLower } = updateNotesAndAutoJudgements();

    if (stage) {
      if (typeof stage.renderNotes === "function") {
        stage.renderNotes(runtimeNotes, chartTimeMs, getApproachMs());
      }
      if (typeof stage.update === "function") {
        stage.update(dtSec, {
          combo: stats.combo,
          isPlaying: true,
          playbackRate,
          holdingUpper,
          holdingLower
        });
      }
    }

    if (nowPerf - lastHudEmitPerf >= 50) {
      lastHudEmitPerf = nowPerf;
      emitHud(false);
    }

    // Completion check
    const audioDone = !audioEl || audioFallbackMonotonic || (audioStarted && audioEl.ended);
    const passedEnd = chartTimeMs >= endTargetMs;
    if (!anyUnresolved && (passedEnd || audioDone)) {
      finishSession();
      return;
    }

    rafId = requestAnimationFrame(tick);
  }

  function stopLoop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function cleanupAudio() {
    if (!audioEl) return;
    try {
      audioEl.pause();
    } catch {
      // ignore
    }
    if (ownsAudioEl) {
      audioEl.removeAttribute("src");
      audioEl.load();
    }
    audioEl = null;
    ownsAudioEl = false;
  }

  // ---------- Public Engine API ----------
  async function start({
    chart,
    song = null,
    audioElement = null,
    audioUrl = null,
    startTimeMs: requestedStartMs = 0,
    isPlaytest: requestedPlaytest = false,
    calibrationMs: requestedCalibration,
    noteSpeedMultiplier: requestedNoteSpeed,
    playbackRate: requestedRate = 1.0,
    inputTarget = null
  } = {}) {
    if (!chart) {
      throw new Error("启动节奏引擎需要提供有效的谱面对象");
    }

    stop();
    audioFallbackMonotonic = false;
    const token = ++sessionToken;

    if (soundFx && typeof soundFx.unlock === "function") {
      await soundFx.unlock();
      if (token !== sessionToken) return;
    }

    activeChart = chart;
    activeSong = song;
    inputElement = inputTarget || null;
    startTimeMs = Math.max(0, Math.round(Number(requestedStartMs) || 0));
    isPlaytest = Boolean(requestedPlaytest || startTimeMs > 0);

    if (requestedCalibration !== undefined) {
      calibrationMs = clampNumber(requestedCalibration, -500, 500, calibrationMs);
    }
    if (requestedNoteSpeed !== undefined) {
      noteSpeedMultiplier = clampNumber(requestedNoteSpeed, 0.5, 2.5, noteSpeedMultiplier);
    }
    playbackRate = clampNumber(requestedRate, 0.5, 1.5, 1.0);

    runtimeNotes = buildRuntimeNotes(activeChart, startTimeMs);
    stats = createEmptyStats();
    stats.expectedJudgements = expectedTotalJudgements;

    // Prepare audio element
    if (audioElement) {
      audioEl = audioElement;
      ownsAudioEl = false;
    } else if (audioUrl || song?.audioUrl) {
      const el = new Audio(audioUrl || song.audioUrl);
      el.preload = "auto";
      audioEl = el;
      ownsAudioEl = true;
    }

    if (audioEl) {
      const targetAudio = audioEl;
      targetAudio.playbackRate = playbackRate;
      targetAudio.volume = clampNumber(musicVolume, 0, 1, 0.765);
      if (targetAudio.error) {
        activateAudioFallback(token);
      } else if (targetAudio.readyState < 1) {
        await new Promise((resolve) => {
          let settled = false;
          let timer = null;
          const cleanup = () => {
            if (timer !== null) {
              clearTimeout(timer);
              timer = null;
            }
            targetAudio.removeEventListener("loadedmetadata", onReady);
            targetAudio.removeEventListener("canplay", onReady);
            targetAudio.removeEventListener("error", onError);
          };
          const onReady = () => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve();
          };
          const onError = () => {
            if (settled) return;
            settled = true;
            cleanup();
            activateAudioFallback(token);
            resolve();
          };
          targetAudio.addEventListener("loadedmetadata", onReady, { once: true });
          targetAudio.addEventListener("canplay", onReady, { once: true });
          targetAudio.addEventListener("error", onError, { once: true });
          timer = setTimeout(onReady, 1800);
        });
      }
      if (token !== sessionToken) return;
    }

    const lastNoteEnd = runtimeNotes.reduce(
      (max, n) => (n.state === "skipped" ? max : Math.max(max, n.endTimeMs)),
      startTimeMs
    );
    const audioDurMs =
      audioEl && Number.isFinite(audioEl.duration) && audioEl.duration > 0
        ? Math.round(audioEl.duration * 1000)
        : 0;
    const songDurMs = Number(song?.durationMs) || 0;
    durationMs = Math.max(audioDurMs, songDurMs, lastNoteEnd + POST_ROLL_MS);
    endTargetMs = Math.max(lastNoteEnd + POST_ROLL_MS, Math.min(durationMs, lastNoteEnd + 2200));

    // Pre-roll setup: smooth audio & visual lead-in for both full play and breakpoint playtest
    const firstActiveNoteMs = runtimeNotes.find((n) => n.state === "pending")?.timeMs ?? startTimeMs;
    const offsetShift = getOffsetShiftMs();
    let leadInMs = 0;
    if (startTimeMs > 0) {
      // Start audio ~800ms before breakpoint so player hears the beat before first active note
      leadInMs = Math.min(800, startTimeMs);
    } else {
      const visualLead = firstActiveNoteMs < PRE_ROLL_MS ? PRE_ROLL_MS - firstActiveNoteMs : 0;
      const offsetLead = offsetShift > 0 ? offsetShift : 0;
      leadInMs = Math.max(visualLead, offsetLead);
    }

    chartTimeMs = startTimeMs - leadInMs;
    audioStarted = false;
    lastRawAudioSec = -1;
    audioAnchorRawMs = chartTimeMs;
    lastFramePerf = performance.now();
    audioAnchorPerf = lastFramePerf;
    lastHudEmitPerf = 0;

    if (stage) {
      if (typeof stage.setIdlePreview === "function") stage.setIdlePreview(false);
      if (typeof stage.resetEffects === "function") stage.resetEffects();
      if (typeof stage.renderNotes === "function") {
        stage.renderNotes(runtimeNotes, chartTimeMs, getApproachMs());
      }
    }

    attachInputListeners();
    setState("playing");
    emitHud(true);
    rafId = requestAnimationFrame(tick);
  }

  function pause() {
    if (state !== "playing") return;
    stopLoop();
    if (audioEl && !audioEl.paused) {
      try {
        audioEl.pause();
      } catch {
        // ignore
      }
    }
    setState("paused");
    emitHud(true);
  }

  async function resume() {
    if (state !== "paused" || isResuming) return;
    isResuming = true;
    const token = sessionToken;

    try {
      if (soundFx && typeof soundFx.unlock === "function") {
        await soundFx.unlock();
      }
      if (token !== sessionToken || state !== "paused") return;

      if (audioEl && audioStarted && !audioFallbackMonotonic) {
        const targetAudio = audioEl;
        try {
          targetAudio.playbackRate = playbackRate;
          targetAudio.volume = clampNumber(musicVolume, 0, 1, 0.765);
          await targetAudio.play();
        } catch {
          activateAudioFallback(token);
        }
        if (token !== sessionToken || state !== "paused") {
          if (targetAudio && !targetAudio.paused) {
            try {
              targetAudio.pause();
            } catch {
              // ignore
            }
          }
          return;
        }
      }

      lastFramePerf = performance.now();
      audioAnchorPerf = lastFramePerf;
      audioAnchorRawMs = chartTimeMs;
      lastRawAudioSec = audioEl ? audioEl.currentTime : -1;

      setState("playing");
      reconcileActiveHolds();
      emitHud(true);
      rafId = requestAnimationFrame(tick);
    } finally {
      isResuming = false;
    }
  }

  function stop() {
    sessionToken += 1;
    isResuming = false;
    stopLoop();
    detachInputListeners();
    cleanupAudio();
    runtimeNotes = [];
    stats = createEmptyStats();
    audioStarted = false;
    audioFallbackMonotonic = false;
    if (stage && typeof stage.resetEffects === "function") {
      stage.resetEffects();
    }
    setState("idle");
  }

  function setKeyBindings(nextBindings) {
    keyBindings = normalizeKeyBindings(nextBindings);
    return getKeyBindings();
  }

  function getKeyBindings() {
    return {
      upper: [...keyBindings.upper],
      lower: [...keyBindings.lower],
      mouseEnabled: keyBindings.mouseEnabled
    };
  }

  function setCalibrationMs(ms) {
    calibrationMs = Math.round(clampNumber(ms, -500, 500, 0));
    return calibrationMs;
  }

  function setNoteSpeedMultiplier(mult) {
    noteSpeedMultiplier = clampNumber(mult, 0.5, 2.5, 1.0);
    return noteSpeedMultiplier;
  }

  function setPlaybackRate(rate) {
    playbackRate = clampNumber(rate, 0.5, 1.5, 1.0);
    if (audioEl) {
      audioEl.playbackRate = playbackRate;
    }
    return playbackRate;
  }

  function setMusicVolume(vol) {
    musicVolume = clampNumber(vol, 0, 1, 0.765);
    if (audioEl) {
      audioEl.volume = musicVolume;
    }
    return musicVolume;
  }

  function getState() {
    return state;
  }

  function getCurrentTimeMs() {
    return chartTimeMs;
  }

  function getStats() {
    return buildResultSnapshot();
  }

  function destroy() {
    stop();
  }

  return {
    start,
    pause,
    resume,
    stop,
    destroy,
    setKeyBindings,
    getKeyBindings,
    setCalibrationMs,
    setNoteSpeedMultiplier,
    setPlaybackRate,
    setMusicVolume,
    getState,
    getCurrentTimeMs,
    getStats,
    triggerLanePress: (lane, inputId = "virtual") => handleLanePress(lane, inputId),
    triggerLaneRelease: (lane, inputId = "virtual") => handleLaneRelease(lane, inputId)
  };
}

// ---------- Audio / Visual Latency Calibration Runner ----------
export function createCalibrationRunner({
  soundFx,
  bpm = 120,
  sampleTarget = 8,
  warmupBeats = 4,
  onBeat,
  onSample,
  onComplete
} = {}) {
  const intervalMs = 60000 / clampNumber(bpm, 60, 180, 120);
  const targetCount = Math.max(4, Math.min(16, Math.round(Number(sampleTarget) || 8)));
  const warmupCount = Math.max(1, Math.min(8, Math.round(Number(warmupBeats) || 4)));

  let running = false;
  let rafId = null;
  let startPerf = 0;
  let lastBeatIndex = -1;
  let samples = [];
  let sampledBeats = new Set();

  function computeRecommendation(rawSamples) {
    if (!rawSamples.length) {
      return { recommendedOffsetMs: 0, avgOffsetMs: 0, samples: [] };
    }
    const sorted = [...rawSamples].sort((a, b) => a - b);
    // Trim extreme min/max outlier when enough samples exist
    const trimmed = sorted.length >= 6 ? sorted.slice(1, -1) : sorted;
    const avg = trimmed.reduce((sum, v) => sum + v, 0) / trimmed.length;
    const recommendedOffsetMs = Math.round(clampNumber(avg, -350, 350, 0));
    return {
      recommendedOffsetMs,
      avgOffsetMs: Number(avg.toFixed(1)),
      samples: [...rawSamples]
    };
  }

  function loop(nowPerf) {
    if (!running) return;
    const elapsed = nowPerf - startPerf;
    const beatIndex = Math.floor(elapsed / intervalMs);
    if (beatIndex > lastBeatIndex) {
      lastBeatIndex = beatIndex;
      const isWarmup = beatIndex < warmupCount;
      if (soundFx && typeof soundFx.playCalibrationTick === "function") {
        soundFx.playCalibrationTick();
      }
      if (typeof onBeat === "function") {
        onBeat({
          beatIndex,
          isWarmup,
          remainingWarmup: Math.max(0, warmupCount - beatIndex),
          sampleCount: samples.length,
          sampleTarget: targetCount
        });
      }
    }
    rafId = requestAnimationFrame(loop);
  }

  function recordTap(nowPerf = performance.now()) {
    if (!running) return null;
    const elapsed = nowPerf - startPerf;
    const nearestBeat = Math.round(elapsed / intervalMs);
    if (nearestBeat < warmupCount) return null;
    if (sampledBeats.has(nearestBeat)) return null;

    const expectedMs = nearestBeat * intervalMs;
    const deltaMs = Math.round(elapsed - expectedMs);
    if (Math.abs(deltaMs) > intervalMs * 0.45) return null;

    sampledBeats.add(nearestBeat);
    samples.push(deltaMs);

    const summary = computeRecommendation(samples);
    if (typeof onSample === "function") {
      onSample({
        deltaMs,
        sampleCount: samples.length,
        sampleTarget: targetCount,
        ...summary
      });
    }

    if (samples.length >= targetCount) {
      stop();
      if (typeof onComplete === "function") {
        onComplete(summary);
      }
    }

    return deltaMs;
  }

  function onKeyDown(e) {
    if (!running || e.repeat) return;
    if (isInteractiveInputTarget(e.target)) return;
    if (
      e.code === "Space" ||
      e.code === "KeyF" ||
      e.code === "KeyD" ||
      e.code === "KeyJ" ||
      e.code === "KeyK" ||
      e.code === "Enter"
    ) {
      e.preventDefault();
      recordTap(performance.now());
    }
  }

  async function start() {
    if (running) return;
    if (soundFx && typeof soundFx.unlock === "function") {
      await soundFx.unlock();
    }
    running = true;
    samples = [];
    sampledBeats = new Set();
    lastBeatIndex = -1;
    startPerf = performance.now() + 260;
    window.addEventListener("keydown", onKeyDown);
    rafId = requestAnimationFrame(loop);
  }

  function stop() {
    if (!running) return;
    running = false;
    window.removeEventListener("keydown", onKeyDown);
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  return {
    start,
    stop,
    recordTap,
    isRunning: () => running,
    getResult: () => computeRecommendation(samples)
  };
}

// Backward-compatible alias referenced in mission notes
export const createCalibrationSession = createCalibrationRunner;
