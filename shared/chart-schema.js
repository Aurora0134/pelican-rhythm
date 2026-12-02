// 共享契约、校验与评级计算模块（Node.js 后端与浏览器前端共用）

export const CHART_VERSION = 1;
export const MAX_BPM_CHANGES = 256;
export const MIN_BPM = 30;
export const MAX_BPM = 320;
export const VALID_LANES = Object.freeze(["upper", "lower"]);
export const VALID_SLOTS = Object.freeze([0, 1]);
export const VALID_NOTE_TYPES = Object.freeze(["tap", "hold"]);
export const VALID_DIFFICULTIES = Object.freeze(["easy", "normal", "hard", "master", "custom"]);
export const MIN_HOLD_DURATION_MS = 120;
export const MIN_SAME_LANE_GAP_MS = 40;
export const DUAL_SYNC_WINDOW_MS = 18;

export const JUDGEMENT_WINDOWS_MS = Object.freeze({
  perfect: 45,
  great: 90,
  good: 135,
  miss: 150
});

export const SCORE_WEIGHTS = Object.freeze({
  perfect: 1.0,
  great: 0.72,
  good: 0.4,
  miss: 0
});

export const ALLOWED_AUDIO_EXTENSIONS = Object.freeze([
  ".mp3",
  ".wav",
  ".ogg",
  ".m4a",
  ".webm"
]);

export const MAX_AUDIO_SIZE_BYTES = 50 * 1024 * 1024;

export function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export function sanitizeText(value, maxLength = 120, fallback = "") {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim().replace(/[\r\n\t]+/g, " ");
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLength);
}

function parseStrictFiniteNumber(value) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : NaN;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return NaN;
    const num = Number(trimmed);
    return Number.isFinite(num) ? num : NaN;
  }
  return NaN;
}

export function normalizeNote(raw, index = 0) {
  const lane = VALID_LANES.includes(raw?.lane) ? raw.lane : null;
  const rawSlot = raw?.slot;
  const slotValue = rawSlot === undefined || rawSlot === null || rawSlot === ""
    ? 0
    : typeof rawSlot === "number"
      ? rawSlot
      : typeof rawSlot === "string" && ["0", "1"].includes(rawSlot.trim())
        ? Number(rawSlot.trim())
        : NaN;
  const slot = VALID_SLOTS.includes(slotValue) ? slotValue : null;
  const type = VALID_NOTE_TYPES.includes(raw?.type) ? raw.type : null;
  const rawTime = parseStrictFiniteNumber(raw?.timeMs);
  const rawDuration =
    raw?.durationMs === undefined
      ? type === "tap"
        ? 0
        : NaN
      : parseStrictFiniteNumber(raw?.durationMs);
  const durationMs = type === "tap" ? 0 : rawDuration;
  const id = sanitizeText(raw?.id, 64, `note-${index + 1}`);

  return {
    id,
    lane,
    slot,
    type,
    timeMs: Number.isFinite(rawTime) ? (rawTime < 0 ? rawTime : Math.round(rawTime)) : NaN,
    durationMs: Number.isFinite(durationMs)
      ? durationMs < 0
        ? durationMs
        : Math.round(durationMs)
      : NaN
  };
}

export function validateBpmChanges(rawChanges) {
  if (rawChanges === undefined || rawChanges === null) {
    return { valid: true, errors: [], bpmChanges: [] };
  }
  if (!Array.isArray(rawChanges)) {
    return { valid: false, errors: ["变速节点列表必须为数组"], bpmChanges: [] };
  }
  if (rawChanges.length > MAX_BPM_CHANGES) {
    return { valid: false, errors: ["单张谱面变速节点数量不能超过 256 个"], bpmChanges: [] };
  }

  const errors = [];
  const normalized = [];
  rawChanges.forEach((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      errors.push(`第 ${index + 1} 个变速节点必须为对象`);
      return;
    }
    const time = parseStrictFiniteNumber(raw.timeMs);
    const bpm = parseStrictFiniteNumber(raw.bpm);
    if (!Number.isFinite(time) || time < 0 || time > 3600000) {
      errors.push(`第 ${index + 1} 个变速节点时间无效（需在 0 至 3600000 毫秒之间）`);
      return;
    }
    if (!Number.isFinite(bpm) || bpm < MIN_BPM || bpm > MAX_BPM) {
      errors.push(`第 ${index + 1} 个变速节点 BPM 无效（需在 ${MIN_BPM} 至 ${MAX_BPM} 之间）`);
      return;
    }
    normalized.push({ timeMs: Math.round(time), bpm: Number(bpm.toFixed(2)) });
  });
  normalized.sort((a, b) => a.timeMs - b.timeMs);
  for (let i = 1; i < normalized.length; i++) {
    if (normalized[i].timeMs === normalized[i - 1].timeMs) {
      errors.push(`在 ${normalized[i].timeMs}ms 处存在重复的变速节点`);
    }
  }
  return { valid: errors.length === 0, errors, bpmChanges: normalized };
}

export function validateNotes(rawNotes) {
  const errors = [];
  if (!Array.isArray(rawNotes)) {
    return { valid: false, errors: ["音符列表必须为数组"], notes: [] };
  }
  if (rawNotes.length > 10000) {
    return { valid: false, errors: ["单张谱面音符数量不能超过 10000 个"], notes: [] };
  }

  const normalized = [];
  const seenIds = new Set();

  for (let i = 0; i < rawNotes.length; i++) {
    const note = normalizeNote(rawNotes[i], i);
    if (!note.lane) {
      errors.push(`第 ${i + 1} 个音符轨道无效（仅支持 upper 或 lower）`);
      continue;
    }
    if (!VALID_SLOTS.includes(note.slot)) {
      errors.push(`第 ${i + 1} 个音符子轨无效（仅支持 0 主轨或 1 翼轨）`);
      continue;
    }
    if (!note.type) {
      errors.push(`第 ${i + 1} 个音符类型无效（仅支持 tap 或 hold）`);
      continue;
    }
    if (!Number.isFinite(note.timeMs) || note.timeMs < 0 || note.timeMs > 3600000) {
      errors.push(`第 ${i + 1} 个音符时间无效（需在 0 至 3600000 毫秒之间）`);
      continue;
    }
    if (note.slot === 1 && note.type === "hold") {
      errors.push(`第 ${i + 1} 个音符位于翼轨，翼轨仅支持单点音符，不支持长按`);
      continue;
    }
    if (note.type === "tap") {
      note.durationMs = 0;
    } else if (!Number.isFinite(note.durationMs) || note.durationMs < MIN_HOLD_DURATION_MS || note.durationMs > 120000) {
      errors.push(`第 ${i + 1} 个长按音符时长无效（需在 ${MIN_HOLD_DURATION_MS} 至 120000 毫秒之间）`);
      continue;
    }

    if (seenIds.has(note.id)) {
      const baseId = note.id;
      let suffix = i + 1;
      let candidate = `${baseId}-${suffix}`;
      while (seenIds.has(candidate)) {
        suffix += 1;
        candidate = `${baseId}-${suffix}`;
      }
      note.id = candidate;
    }
    seenIds.add(note.id);
    normalized.push(note);
  }

  normalized.sort((a, b) => {
    if (a.timeMs !== b.timeMs) return a.timeMs - b.timeMs;
    if (a.lane !== b.lane) return a.lane === "upper" ? -1 : 1;
    if (a.slot !== b.slot) return a.slot - b.slot;
    return a.id.localeCompare(b.id);
  });

  // 同一 (lane, slot) 通道内校验重叠与最小间距
  const lastEndByChannel = {
    "upper:0": -Infinity, "upper:1": -Infinity,
    "lower:0": -Infinity, "lower:1": -Infinity
  };
  for (const note of normalized) {
    const channel = `${note.lane}:${note.slot}`;
    const prevEnd = lastEndByChannel[channel];
    if (note.timeMs < prevEnd + MIN_SAME_LANE_GAP_MS) {
      const slotLabel = note.slot === 1 ? (note.lane === "upper" ? "上翼" : "下翼") : "主轨";
      errors.push(
        `轨道 ${note.lane}（${slotLabel}）在 ${note.timeMs}ms 处存在重叠或间隔过近的音符（最小间隔 ${MIN_SAME_LANE_GAP_MS}ms）`
      );
      if (errors.length >= 20) break;
    }
    const endTime = note.type === "hold" ? note.timeMs + note.durationMs : note.timeMs;
    lastEndByChannel[channel] = Math.max(prevEnd, endTime);
  }

  return {
    valid: errors.length === 0,
    errors,
    notes: normalized
  };
}

export function validateChartPayload(payload, { requireSongId = true } = {}) {
  const errors = [];
  if (!payload || typeof payload !== "object") {
    return { valid: false, errors: ["谱面数据必须为对象"], chart: null };
  }

  const songId = sanitizeText(payload.songId, 80, "");
  if (requireSongId && !songId) {
    errors.push("缺少有效的所属曲目编号（songId）");
  }

  const name = sanitizeText(payload.name, 80, "Standard");
  const difficulty = VALID_DIFFICULTIES.includes(payload.difficulty) ? payload.difficulty : "custom";
  const level = Math.round(clampNumber(payload.level, 1, 15, 5));
  const author = sanitizeText(payload.author, 60, "工作室创作者");
  const bpm = Number(payload.bpm);
  if (!Number.isFinite(bpm) || bpm < 30 || bpm > 320) {
    errors.push("BPM 必须为 30 至 320 之间的数字");
  }
  const offsetMs = Math.round(clampNumber(payload.offsetMs, -10000, 10000, 0));
  const noteSpeed = Number(clampNumber(payload.noteSpeed, 0.5, 2.5, 1.0).toFixed(2));

  const noteResult = validateNotes(payload.notes ?? []);
  if (!noteResult.valid) {
    errors.push(...noteResult.errors);
  }
  const bpmResult = validateBpmChanges(payload.bpmChanges);
  if (!bpmResult.valid) {
    errors.push(...bpmResult.errors);
  }

  if (errors.length > 0) {
    return { valid: false, errors, chart: null };
  }

  return {
    valid: true,
    errors: [],
    chart: {
      songId,
      name,
      difficulty,
      level,
      author,
      bpm: Number(bpm.toFixed(2)),
      offsetMs,
      noteSpeed,
      version: CHART_VERSION,
      notes: noteResult.notes,
      bpmChanges: bpmResult.bpmChanges
    }
  };
}

export function buildTempoSegments(baseBpm, offsetMs, bpmChanges) {
  const base = clampNumber(baseBpm, MIN_BPM, MAX_BPM, 120);
  const offset = Math.round(clampNumber(offsetMs, -10000, 10000, 0));
  const changes = [];
  for (const change of Array.isArray(bpmChanges) ? bpmChanges : []) {
    const timeMs = parseStrictFiniteNumber(change?.timeMs);
    const bpm = parseStrictFiniteNumber(change?.bpm);
    if (!Number.isFinite(timeMs) || !Number.isFinite(bpm) || bpm < MIN_BPM || bpm > MAX_BPM) continue;
    changes.push({ timeMs, bpm: Number(bpm.toFixed(2)) });
  }
  changes.sort((a, b) => a.timeMs - b.timeMs);
  const unique = [];
  for (const change of changes) {
    if (unique.length && unique.at(-1).timeMs === change.timeMs) unique[unique.length - 1] = change;
    else unique.push(change);
  }
  const segments = [{
    startMs: -Infinity, endMs: unique[0]?.timeMs ?? Infinity, anchorMs: offset,
    bpm: base, beatMs: 60000 / base, isBase: true, changeIndex: -1, changeTimeMs: null
  }];
  unique.forEach((change, index) => segments.push({
    startMs: change.timeMs, endMs: unique[index + 1]?.timeMs ?? Infinity,
    anchorMs: change.timeMs, bpm: change.bpm, beatMs: 60000 / change.bpm,
    isBase: false, changeIndex: index, changeTimeMs: change.timeMs
  }));
  return segments;
}

export function getTempoSegmentAt(segments, timeMs) {
  if (!Array.isArray(segments) || !segments.length) return undefined;
  return segments.find(segment => timeMs >= segment.startMs && timeMs < segment.endMs) ?? segments.at(-1);
}

function gridCandidates(segment, rawMs, division, minMs, maxMs) {
  const step = segment.beatMs / division;
  const index = (rawMs - segment.anchorMs) / step;
  const candidates = [Math.floor(index), Math.ceil(index)].map(n => segment.anchorMs + n * step);
  if (Number.isFinite(segment.startMs)) candidates.push(segment.startMs);
  if (Number.isFinite(segment.endMs)) candidates.push(segment.endMs);
  return candidates.filter(value => value >= segment.startMs && value <= segment.endMs && value >= minMs && value <= maxMs);
}

export function snapTimeToTempoGrid(rawMs, { bpm, offsetMs, bpmChanges, division = 4, minMs = 0, maxMs = 3600000 } = {}) {
  const low = Math.min(minMs, maxMs);
  const high = Math.max(minMs, maxMs);
  const clamped = clampNumber(rawMs, low, high, low);
  const segments = buildTempoSegments(bpm, offsetMs, bpmChanges);
  const segment = getTempoSegmentAt(segments, clamped);
  const candidates = gridCandidates(segment, clamped, Math.max(1, Number(division) || 4), low, high);
  if (Number.isFinite(segment.startMs)) candidates.push(segment.startMs);
  const nearest = candidates.sort((a, b) => {
    const distance = Math.abs(a - clamped) - Math.abs(b - clamped);
    return Math.abs(distance) <= 1e-9 ? b - a : distance;
  })[0] ?? clamped;
  return Math.round(clampNumber(nearest, low, high, clamped));
}

export function stepTimeOnTempoGrid(currentMs, deltaSteps, { bpm, offsetMs, bpmChanges, division = 4, minMs = 0, maxMs = 3600000 } = {}) {
  const low = Math.min(minMs, maxMs);
  const high = Math.max(minMs, maxMs);
  let current = clampNumber(currentMs, low, high, low);
  const numericSteps = Number(deltaSteps);
  if (!Number.isFinite(numericSteps)) return Math.round(current);
  const segments = buildTempoSegments(bpm, offsetMs, bpmChanges);
  const divisions = Math.max(1, Number(division) || 4);
  const steps = Math.trunc(numericSteps);
  const epsilon = 1e-6;
  const roundTol = 0.5 + 1e-6;

  for (let count = 0; count < Math.abs(steps); count++) {
    const previous = current;
    const direction = Math.sign(steps);
    let segment = getTempoSegmentAt(segments, current);
    let segmentIndex = segments.indexOf(segment);
    if (direction < 0 && current <= segment.startMs + epsilon && segmentIndex > 0) {
      segment = segments[--segmentIndex];
    }
    const gridStep = segment.beatMs / divisions;
    // Align rounded integer ms back to exact grid point when within 0.5ms rounding tolerance
    const exactGridPos = segment.anchorMs + Math.round((current - segment.anchorMs) / gridStep) * gridStep;
    const alignedCurrent = Math.abs(exactGridPos - current) <= Math.min(roundTol, gridStep * 0.25)
      ? exactGridPos
      : current;

    if (direction > 0) {
      if (Number.isFinite(segment.endMs) && alignedCurrent >= segment.endMs - epsilon) {
        current = segment.endMs;
        continue;
      }
      const gridIndex = Math.floor((alignedCurrent - segment.anchorMs + epsilon) / gridStep) + 1;
      const nextInSegment = segment.anchorMs + gridIndex * gridStep;
      if (Number.isFinite(segment.endMs) && nextInSegment >= segment.endMs - epsilon) {
        current = segment.endMs;
      } else {
        current = nextInSegment;
      }
    } else {
      const gridIndex = Math.ceil((alignedCurrent - segment.anchorMs - epsilon) / gridStep) - 1;
      let previousInSegment = segment.anchorMs + gridIndex * gridStep;
      if (Number.isFinite(segment.startMs) && previousInSegment < segment.startMs) {
        previousInSegment = segment.startMs;
      }
      current = previousInSegment;
    }
    current = clampNumber(current, low, high, current);
    if (current === previous) break;
  }
  return Math.round(clampNumber(current, low, high, current));
}

export function collectTempoBeatsInRange(segments, fromMs, toMs) {
  if (!Array.isArray(segments) || toMs <= fromMs) return [];
  const beats = [];
  segments.forEach((segment, segmentIndex) => {
    const step = segment.beatMs;
    const first = Math.floor((fromMs - segment.anchorMs) / step) + 1;
    const lastTime = Math.min(toMs, segment.endMs);
    const last = Math.floor((lastTime - segment.anchorMs) / step + 1e-10);
    for (let beatInSegment = Math.max(0, first); beatInSegment <= last; beatInSegment++) {
      const timeMs = segment.anchorMs + beatInSegment * step;
      if (timeMs > fromMs && timeMs <= toMs && timeMs >= segment.startMs && timeMs < segment.endMs) {
        beats.push({ timeMs, isAccent: beatInSegment % 4 === 0, bpm: segment.bpm, beatInSegment, segmentIndex });
      }
    }
  });
  return beats.sort((a, b) => a.timeMs - b.timeMs);
}

export function computeDualPairs(notes) {
  const dualIds = new Set();
  const pairs = [];
  for (let i = 0; i < notes.length; i++) {
    const a = notes[i];
    for (let j = i + 1; j < notes.length; j++) {
      const b = notes[j];
      if (b.timeMs - a.timeMs > DUAL_SYNC_WINDOW_MS) break;
      if (a.lane !== b.lane) {
        dualIds.add(a.id);
        dualIds.add(b.id);
        pairs.push({
          upper: a.lane === "upper" ? a : b,
          lower: a.lane === "lower" ? a : b,
          timeMs: Math.round((a.timeMs + b.timeMs) / 2)
        });
      }
    }
  }
  return { dualIds, pairs };
}

export function computeAccuracy({ perfect = 0, great = 0, good = 0, miss = 0 }) {
  const total = perfect + great + good + miss;
  if (total <= 0) return 100;
  const weighted =
    perfect * SCORE_WEIGHTS.perfect +
    great * SCORE_WEIGHTS.great +
    good * SCORE_WEIGHTS.good;
  return Number(((weighted / total) * 100).toFixed(2));
}

export function computeGrade(accuracy) {
  if (accuracy >= 95) return "S";
  if (accuracy >= 88) return "A";
  if (accuracy >= 78) return "B";
  return "C";
}

export function computeBadge({ perfect = 0, great = 0, good = 0, miss = 0 }) {
  const total = perfect + great + good + miss;
  if (total > 0 && miss === 0 && good === 0 && great === 0) return "AP";
  if (total > 0 && miss === 0) return "FC";
  return "CLEAR";
}

export function computeScoreFromCounts({ perfect = 0, great = 0, good = 0, miss = 0, maxCombo = 0 }) {
  const total = perfect + great + good + miss;
  if (total <= 0) return 0;
  const accuracyRatio =
    (perfect * SCORE_WEIGHTS.perfect +
      great * SCORE_WEIGHTS.great +
      good * SCORE_WEIGHTS.good) /
    total;
  const comboRatio = Math.min(1, Math.max(0, maxCombo / total));
  return Math.round(accuracyRatio * 900000 + comboRatio * 100000);
}
