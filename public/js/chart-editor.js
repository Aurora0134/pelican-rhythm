/**
 * Pelican Rhythm 专业工作室级内嵌制谱器
 * 纯原生 ES Modules + Canvas 2D + Web Audio
 */

import {
  CHART_VERSION,
  VALID_DIFFICULTIES,
  MIN_HOLD_DURATION_MS,
  MIN_SAME_LANE_GAP_MS,
  DUAL_SYNC_WINDOW_MS,
  MAX_BPM_CHANGES,
  MIN_BPM,
  MAX_BPM,
  clampNumber,
  sanitizeText,
  validateNotes,
  validateBpmChanges,
  buildTempoSegments,
  getTempoSegmentAt,
  snapTimeToTempoGrid,
  stepTimeOnTempoGrid,
  collectTempoBeatsInRange,
  computeDualPairs
} from "/shared/chart-schema.js";

const GRID_DIVISIONS = Object.freeze([1, 2, 3, 4, 6, 8, 12, 16]);
const PLAYBACK_RATES = Object.freeze([0.5, 0.75, 1.0, 1.25, 1.5]);
const MAX_HISTORY_STEPS = 100;
const MIN_PX_PER_SEC = 80;
const MAX_PX_PER_SEC = 480;
const DEFAULT_PX_PER_SEC = 200;

const RULER_HEIGHT = 34;
const LANE_GUTTER_WIDTH = 78;
const NOTE_HIT_RADIUS = 15;
const HANDLE_HIT_HALF_W = 10;
const EDGE_ZONE_PX = 36;

const DIFFICULTY_LABELS = Object.freeze({
  easy: "简单 Easy",
  normal: "标准 Normal",
  hard: "困难 Hard",
  master: "专家 Master",
  custom: "自定义 Custom"
});

const DEFAULT_KEY_BINDINGS = Object.freeze({
  upper: ["KeyD", "KeyF"],
  lower: ["KeyJ", "KeyK"]
});

function uid(prefix = "n") {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function deepCloneNotes(notes) {
  return notes.map((n) => ({
    id: n.id,
    lane: n.lane,
    slot: n.slot === 1 ? 1 : 0,
    type: n.type,
    timeMs: n.timeMs,
    durationMs: n.type === "hold" ? n.durationMs : 0
  }));
}

function deepCloneBpmChanges(bpmChanges) {
  if (!Array.isArray(bpmChanges)) return [];
  return bpmChanges
    .map((c) => ({
      timeMs: Math.round(Number(c?.timeMs) || 0),
      bpm: Number(clampNumber(c?.bpm, MIN_BPM, MAX_BPM, 120).toFixed(2))
    }))
    .sort((a, b) => a.timeMs - b.timeMs);
}

function sortNotesInPlace(notes) {
  notes.sort((a, b) => {
    if (a.timeMs !== b.timeMs) return a.timeMs - b.timeMs;
    if (a.lane !== b.lane) return a.lane === "upper" ? -1 : 1;
    if ((a.slot ?? 0) !== (b.slot ?? 0)) return (a.slot ?? 0) - (b.slot ?? 0);
    return String(a.id).localeCompare(String(b.id));
  });
  return notes;
}

function formatTimeMs(ms, withTenths = true) {
  const clamped = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const totalSec = Math.floor(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const tenths = Math.floor((clamped % 1000) / 100);
  const base = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  return withTenths ? `${base}.${tenths}` : base;
}

function formatKeyCodeLabel(code) {
  if (!code) return "";
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  if (code === "Space") return "Space";
  if (code === "ArrowUp") return "↑";
  if (code === "ArrowDown") return "↓";
  if (code === "ArrowLeft") return "←";
  if (code === "ArrowRight") return "→";
  return code.length === 1 ? code.toUpperCase() : code;
}

function normalizeKeyList(raw, fallback) {
  if (!raw) return [...fallback];
  const arr = Array.isArray(raw) ? raw : [raw];
  const cleaned = arr
    .map((k) => (typeof k === "string" ? k.trim() : ""))
    .filter(Boolean);
  return cleaned.length > 0 ? cleaned : [...fallback];
}

function normalizeKeyBindings(bindings) {
  if (!bindings || typeof bindings !== "object") {
    return {
      upper: [...DEFAULT_KEY_BINDINGS.upper],
      lower: [...DEFAULT_KEY_BINDINGS.lower]
    };
  }
  const upperRaw = bindings.upper ?? bindings.upperKeys ?? bindings.up;
  const lowerRaw = bindings.lower ?? bindings.lowerKeys ?? bindings.down;
  return {
    upper: normalizeKeyList(upperRaw, DEFAULT_KEY_BINDINGS.upper),
    lower: normalizeKeyList(lowerRaw, DEFAULT_KEY_BINDINGS.lower)
  };
}

function keyEventMatchesList(event, keyList) {
  const code = event.code || "";
  const key = (event.key || "").toLowerCase();
  for (const item of keyList) {
    if (!item) continue;
    if (item === code) return true;
    const itemLower = item.toLowerCase();
    if (itemLower === key) return true;
    if (itemLower.length === 1 && code === `Key${itemLower.toUpperCase()}`) return true;
  }
  return false;
}

/**
 * 轻量内置音频反馈合成器（在宿主未传入 soundFx 时作为兜底）
 */
function createFallbackSoundFx() {
  let ctx = null;
  const volumes = {
    master: 0.85,
    sfx: 0.8,
    metronome: 0.72
  };
  let muted = false;

  function ensureContext() {
    if (!ctx && typeof window !== "undefined") {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        ctx = new AudioCtx();
      }
    }
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  return {
    unlock() {
      ensureContext();
    },
    setVolumes(next = {}) {
      if (next.master !== undefined) volumes.master = clampNumber(next.master, 0, 1, volumes.master);
      if (next.sfx !== undefined) volumes.sfx = clampNumber(next.sfx, 0, 1, volumes.sfx);
      if (next.metronome !== undefined) volumes.metronome = clampNumber(next.metronome, 0, 1, volumes.metronome);
      return this.getVolumes();
    },
    getVolumes() {
      return {
        master: volumes.master,
        sfx: volumes.sfx,
        metronome: volumes.metronome,
        muted
      };
    },
    setMuted(isMuted) {
      muted = Boolean(isMuted);
    },
    playHit(lane, _judgement = "perfect", isDual = false) {
      const ac = ensureContext();
      const vol = muted ? 0 : volumes.master * volumes.sfx;
      if (!ac || vol <= 0) return;
      const now = ac.currentTime;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = isDual ? "triangle" : lane === "upper" ? "sine" : "triangle";
      const startFreq = isDual ? 880 : lane === "upper" ? 720 : 460;
      const endFreq = isDual ? 1320 : lane === "upper" ? 360 : 210;
      osc.frequency.setValueAtTime(startFreq, now);
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.065);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime((isDual ? 0.16 : 0.13) * vol, now + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.08);

      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.085);
    },
    playMetronome(isAccent = false) {
      const ac = ensureContext();
      const vol = muted ? 0 : volumes.master * volumes.metronome;
      if (!ac || vol <= 0) return;
      const now = ac.currentTime;
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(isAccent ? 1180 : 820, now);
      osc.frequency.exponentialRampToValueAtTime(isAccent ? 860 : 620, now + 0.035);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime((isAccent ? 0.16 : 0.1) * vol, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.045);

      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(now);
      osc.stop(now + 0.05);
    },
    destroy() {
      if (ctx) {
        ctx.close().catch(() => {});
        ctx = null;
      }
    }
  };
}

/**
 * 构建多分辨率音频峰值包络，用于各缩放倍率下的 60fps 流畅波形渲染
 */
function buildWaveformPyramid(audioBuffer) {
  const sampleRate = audioBuffer.sampleRate;
  const length = audioBuffer.length;
  const durationMs = Math.round((length / sampleRate) * 1000);
  const channelCount = audioBuffer.numberOfChannels;
  const ch0 = audioBuffer.getChannelData(0);
  const ch1 = channelCount > 1 ? audioBuffer.getChannelData(1) : null;

  function computeLevel(bucketMs) {
    const samplesPerBucket = Math.max(1, Math.floor((sampleRate * bucketMs) / 1000));
    const bucketCount = Math.ceil(length / samplesPerBucket);
    const peaks = new Float32Array(bucketCount);
    const rms = new Float32Array(bucketCount);
    const stride = Math.max(1, Math.floor(samplesPerBucket / 64));

    for (let b = 0; b < bucketCount; b++) {
      const start = b * samplesPerBucket;
      const end = Math.min(length, start + samplesPerBucket);
      let maxVal = 0;
      let sumSq = 0;
      let count = 0;
      for (let i = start; i < end; i += stride) {
        const s = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
        const abs = s < 0 ? -s : s;
        if (abs > maxVal) maxVal = abs;
        sumSq += s * s;
        count++;
      }
      peaks[b] = maxVal;
      rms[b] = count > 0 ? Math.sqrt(sumSq / count) : 0;
    }
    return { bucketMs, bucketCount, peaks, rms };
  }

  const levels = [computeLevel(5), computeLevel(20), computeLevel(80)];

  // 底部总览缩略图（固定 520 桶）
  const overviewBuckets = 520;
  const overviewPeaks = new Float32Array(overviewBuckets);
  const samplesPerOverview = Math.max(1, Math.floor(length / overviewBuckets));
  const overviewStride = Math.max(1, Math.floor(samplesPerOverview / 48));
  for (let b = 0; b < overviewBuckets; b++) {
    const start = b * samplesPerOverview;
    const end = Math.min(length, start + samplesPerOverview);
    let maxVal = 0;
    for (let i = start; i < end; i += overviewStride) {
      const s = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
      const abs = s < 0 ? -s : s;
      if (abs > maxVal) maxVal = abs;
    }
    overviewPeaks[b] = maxVal;
  }

  return {
    durationMs,
    levels,
    overviewPeaks
  };
}

/**
 * 识别每个冲突音符的具体 ID，用于在 Canvas 中精准画红色告警外框
 */
function analyzeNoteConflicts(notes) {
  const sorted = sortNotesInPlace(deepCloneNotes(notes));
  const validation = validateNotes(sorted);
  const conflictIds = new Set();
  let firstConflictTimeMs = null;
  const prevByChannel = new Map();
  for (const note of sorted) {
    if ((note.slot === 1 && note.type === "hold") || (note.type === "hold" && note.durationMs < MIN_HOLD_DURATION_MS)) {
      conflictIds.add(note.id);
      if (firstConflictTimeMs === null) firstConflictTimeMs = note.timeMs;
    }
    const channel = `${note.lane}:${note.slot ?? 0}`;
    const prev = prevByChannel.get(channel);
    if (prev) {
      const prevEnd = prev.type === "hold" ? prev.timeMs + prev.durationMs : prev.timeMs;
      if (note.timeMs < prevEnd + MIN_SAME_LANE_GAP_MS) {
        conflictIds.add(prev.id);
        conflictIds.add(note.id);
        if (firstConflictTimeMs === null) firstConflictTimeMs = note.timeMs;
      }
    }
    if (!prev || (note.type === "hold" ? note.timeMs + note.durationMs : note.timeMs) >=
        (prev.type === "hold" ? prev.timeMs + prev.durationMs : prev.timeMs)) prevByChannel.set(channel, note);
  }
  return { valid: validation.valid, errors: validation.errors, conflictIds, firstConflictTimeMs };
}

function buildEditorMarkup() {
  const divisionOptions = GRID_DIVISIONS.map(
    (d) => `<option value="${d}" ${d === 4 ? "selected" : ""}>1/${d}</option>`
  ).join("");

  const rateOptions = PLAYBACK_RATES.map(
    (r) => `<option value="${r}" ${r === 1 ? "selected" : ""}>${r.toFixed(2).replace(/\.00$/, ".0")}x</option>`
  ).join("");

  const diffOptions = VALID_DIFFICULTIES.map(
    (d) => `<option value="${d}">${DIFFICULTY_LABELS[d] || d}</option>`
  ).join("");

  return `
    <div class="pe-root" tabindex="-1">
      <!-- 顶部工作室控制栏 -->
      <header class="pe-topbar">
        <div class="pe-topbar-left">
          <button type="button" class="pe-btn pe-btn-ghost" data-action="close" title="返回主舞台">
            <span class="pe-ico" aria-hidden="true">←</span>
            <span>返回舞台</span>
          </button>
          <div class="pe-title-group">
            <div class="pe-song-heading">
              <span class="pe-song-title" data-el="songTitle">未加载曲目</span>
              <span class="pe-dirty-dot" data-el="dirtyDot" hidden title="有未保存更改"></span>
              <span class="pe-save-state" data-el="saveState">已同步</span>
            </div>
            <div class="pe-song-subtitle" data-el="songSubtitle">晚风节拍制谱工作室</div>
          </div>
        </div>

        <div class="pe-topbar-actions">
          <div class="pe-btn-group">
            <button type="button" class="pe-btn pe-btn-icon" data-action="undo" title="撤销 (Ctrl+Z)" disabled>↶ 撤销</button>
            <button type="button" class="pe-btn pe-btn-icon" data-action="redo" title="重做 (Ctrl+Y)" disabled>↷ 重做</button>
          </div>

          <div class="pe-btn-group">
            <button type="button" class="pe-btn pe-btn-secondary" data-action="import" title="导入谱面文件">导入谱面</button>
            <button type="button" class="pe-btn pe-btn-secondary" data-action="export" title="导出标准谱面文件">导出谱面</button>
          </div>

          <button type="button" class="pe-btn pe-btn-save" data-action="save" title="保存谱面 (Ctrl+S)">
            <span class="pe-dirty-indicator" data-el="saveBtnDot" hidden></span>
            <span>保存谱面</span>
          </button>

          <button type="button" class="pe-btn pe-btn-playtest" data-action="playtest" title="从当前播放头位置进入舞台实机试玩">
            <span class="pe-ico" aria-hidden="true">▶</span>
            <span>从此位置试玩</span>
          </button>

          <button type="button" class="pe-btn pe-btn-ghost" data-action="openSettings" title="打开工作室设置">
            <span class="pe-ico" aria-hidden="true">⚙</span>
            <span>设置</span>
          </button>

          <button type="button" class="pe-btn pe-btn-ghost pe-panel-toggle" data-action="togglePanel" title="展开或收起右侧属性面板" aria-expanded="true">
            属性面板 ⟩
          </button>
        </div>
        <input type="file" accept=".json,application/json" class="pe-hidden-file" data-el="importFileInput" />
      </header>

      <!-- 工具与节拍控制栏 -->
      <section class="pe-toolbar" aria-label="编辑与节拍工具栏">
        <div class="pe-tool-cluster">
          <span class="pe-cluster-label">工具</span>
          <div class="pe-segmented" role="radiogroup" aria-label="编辑工具">
            <button type="button" class="pe-seg-btn is-active" data-tool="tap" title="单点工具 (1)">单点 <kbd>1</kbd></button>
            <button type="button" class="pe-seg-btn" data-tool="hold" title="长按工具 (2)">长按 <kbd>2</kbd></button>
            <button type="button" class="pe-seg-btn" data-tool="select" title="选择与框选编辑 (3)">选择 <kbd>3</kbd></button>
          </div>
        </div>

        <div class="pe-tool-cluster">
          <span class="pe-cluster-label">节拍细分</span>
          <select class="pe-select" data-el="divisionSelect" aria-label="节拍细分">${divisionOptions}</select>
          <button type="button" class="pe-toggle-chip is-active" data-action="toggleSnap" aria-pressed="true" title="切换节拍网格吸附">
            网格吸附
          </button>
        </div>

        <div class="pe-tool-cluster pe-zoom-cluster">
          <span class="pe-cluster-label">缩放</span>
          <input type="range" class="pe-range" data-el="zoomSlider" min="${MIN_PX_PER_SEC}" max="${MAX_PX_PER_SEC}" step="10" value="${DEFAULT_PX_PER_SEC}" aria-label="时间轴缩放" />
          <span class="pe-zoom-readout" data-el="zoomReadout">100%</span>
        </div>

        <div class="pe-tool-cluster pe-transport-cluster">
          <button type="button" class="pe-btn pe-btn-icon" data-action="rewind" title="跳回起点 (Home)">⏮</button>
          <button type="button" class="pe-btn pe-btn-play" data-action="togglePlay" title="播放或暂停 (Space)">
            <span data-el="playBtnIcon">▶</span>
            <span data-el="playBtnText">播放</span>
          </button>
          <div class="pe-time-readout" data-el="timeReadout">00:00.0 / 00:00.0</div>
          <select class="pe-select pe-select-rate" data-el="rateSelect" aria-label="播放倍速" title="播放倍速">${rateOptions}</select>
        </div>

        <div class="pe-tool-cluster pe-assist-cluster">
          <button type="button" class="pe-toggle-chip" data-action="toggleMetronome" aria-pressed="false" title="播放时开启强弱拍节拍器提示音">
            节拍器
          </button>
          <button type="button" class="pe-toggle-chip is-active" data-action="toggleHitSound" aria-pressed="true" title="播放经过音符时触发打击提示音">
            打击提示音
          </button>
          <div class="pe-mixer-wrap" data-el="mixerWrap">
            <button type="button" class="pe-toggle-chip" data-action="toggleMixer" aria-expanded="false" aria-haspopup="true" title="快捷调节打击音、音乐与节拍器音量">
              混音
            </button>
            <div class="pe-mixer-popover" data-el="mixerPopover" role="dialog" aria-label="快捷混音面板" hidden>
              <div class="pe-mixer-row">
                <div class="pe-mixer-meta">
                  <label for="pe-mix-sfx">打击音效</label>
                  <span data-el="mixSfxVal">80%</span>
                </div>
                <input id="pe-mix-sfx" type="range" class="pe-range pe-range-full" data-mixer-field="sfx" min="0" max="100" step="1" value="80" />
              </div>
              <div class="pe-mixer-row">
                <div class="pe-mixer-meta">
                  <label for="pe-mix-music">曲目音乐</label>
                  <span data-el="mixMusicVal">90%</span>
                </div>
                <input id="pe-mix-music" type="range" class="pe-range pe-range-full" data-mixer-field="music" min="0" max="100" step="1" value="90" />
              </div>
              <div class="pe-mixer-row">
                <div class="pe-mixer-meta">
                  <label for="pe-mix-metro">节拍器</label>
                  <span data-el="mixMetroVal">72%</span>
                </div>
                <input id="pe-mix-metro" type="range" class="pe-range pe-range-full" data-mixer-field="metronome" min="0" max="100" step="1" value="72" />
              </div>
            </div>
          </div>
          <button type="button" class="pe-toggle-chip pe-rec-chip" data-action="toggleRecord" aria-pressed="false" title="实时录谱模式 (R)：播放时按上下轨快捷键即时落点">
            <span class="pe-rec-dot" aria-hidden="true"></span>
            <span>实时录谱</span>
          </button>
          <button type="button" class="pe-toggle-chip is-active pe-rec-snap-chip" data-action="toggleRecordSnap" aria-pressed="true" title="录谱落点自动吸附当前节拍网格" hidden>
            录谱吸附
          </button>
        </div>
      </section>

      <!-- 主工作区：时间轴画布 + 右侧可收起属性面板 -->
      <div class="pe-workspace">
        <div class="pe-timeline-column">
          <div class="pe-canvas-stage" data-el="canvasStage">
            <canvas class="pe-main-canvas" data-el="mainCanvas"></canvas>
            <div class="pe-waveform-badge" data-el="waveformBadge" hidden></div>
            <div class="pe-record-banner" data-el="recordBanner" hidden>
              <span class="pe-rec-pulse"></span>
              <span>实时录谱已就绪：播放期间按下 <strong data-el="recKeysHint">D/F（上轨）或 J/K（下轨）</strong> 即时落点，长按超过 120ms 自动生成长按音符</span>
            </div>
          </div>

          <!-- 底部迷你时间轴总览条 -->
          <div class="pe-overview-wrap" data-el="overviewWrap">
            <canvas class="pe-overview-canvas" data-el="overviewCanvas"></canvas>
          </div>

          <!-- 底部状态与校验告警栏 -->
          <footer class="pe-statusbar">
            <div class="pe-status-left">
              <div class="pe-alert-bar" data-el="alertBar" hidden>
                <span class="pe-alert-icon" aria-hidden="true">⚠</span>
                <span class="pe-alert-text" data-el="alertText"></span>
                <button type="button" class="pe-mini-btn" data-action="locateConflict">定位异常</button>
                <button type="button" class="pe-mini-btn pe-mini-btn-accent" data-action="autoFixConflicts">一键整理修正</button>
              </div>
              <div class="pe-status-ok" data-el="statusOk">
                <span class="pe-ok-dot" aria-hidden="true"></span>
                <span>谱面结构正常 · 左键铺面 · 右键快删 · Alt+拖标尺调偏移 · Ctrl+滚轮缩放</span>
              </div>
            </div>
            <div class="pe-status-right">
              <span class="pe-selection-badge" data-el="selectionBadge">未选中音符</span>
              <span class="pe-cursor-badge" data-el="cursorBadge">光标 --:--.-</span>
            </div>
          </footer>
        </div>

        <!-- 右侧可收起属性面板 -->
        <aside class="pe-inspector" data-el="inspector" aria-label="谱面与音符属性面板">
          <div class="pe-inspector-scroll">
            <!-- 谱面元信息 -->
            <section class="pe-card">
              <h3 class="pe-card-title">谱面信息</h3>
              <div class="pe-field">
                <label class="pe-label" for="pe-chart-name">谱面名称</label>
                <input id="pe-chart-name" type="text" class="pe-input" data-field="name" maxlength="80" placeholder="例如：落日标准" />
              </div>
              <div class="pe-field-row">
                <div class="pe-field">
                  <label class="pe-label" for="pe-chart-diff">难度</label>
                  <select id="pe-chart-diff" class="pe-select pe-select-full" data-field="difficulty">${diffOptions}</select>
                </div>
                <div class="pe-field pe-field-sm">
                  <label class="pe-label" for="pe-chart-level">等级 (1-15)</label>
                  <input id="pe-chart-level" type="number" class="pe-input" data-field="level" min="1" max="15" step="1" />
                </div>
              </div>
              <div class="pe-field">
                <label class="pe-label" for="pe-chart-author">谱师作者</label>
                <input id="pe-chart-author" type="text" class="pe-input" data-field="author" maxlength="60" placeholder="工作室创作者" />
              </div>
              <div class="pe-field">
                <div class="pe-label-line">
                  <label class="pe-label" for="pe-chart-speed">默认流速</label>
                  <span class="pe-val-chip" data-el="speedReadout">1.00x</span>
                </div>
                <input id="pe-chart-speed" type="range" class="pe-range pe-range-full" data-field="noteSpeed" min="0.5" max="2.5" step="0.05" />
              </div>
            </section>

            <!-- 节拍与轻点测速 -->
            <section class="pe-card">
              <h3 class="pe-card-title">节拍与偏移</h3>
              <div class="pe-field-row">
                <div class="pe-field">
                  <label class="pe-label" for="pe-chart-bpm">BPM (30-320)</label>
                  <input id="pe-chart-bpm" type="number" class="pe-input" data-field="bpm" min="30" max="320" step="0.1" />
                </div>
                <div class="pe-field">
                  <label class="pe-label" for="pe-chart-offset">偏移 Offset (ms)</label>
                  <input id="pe-chart-offset" type="number" class="pe-input" data-field="offsetMs" min="-10000" max="10000" step="1" title="悬停滚动滚轮可 ±1ms 微调（按住 Shift 为 ±10ms）" />
                </div>
              </div>

              <div class="pe-offset-controls">
                <div class="pe-offset-nudge-row" role="group" aria-label="偏移步进微调">
                  <button type="button" class="pe-btn pe-btn-secondary pe-btn-sm" data-offset-step="-10">-10</button>
                  <button type="button" class="pe-btn pe-btn-secondary pe-btn-sm" data-offset-step="-1">-1</button>
                  <button type="button" class="pe-btn pe-btn-secondary pe-btn-sm" data-offset-step="1">+1</button>
                  <button type="button" class="pe-btn pe-btn-secondary pe-btn-sm" data-offset-step="10">+10</button>
                </div>

                <label class="pe-offset-switch">
                  <input type="checkbox" data-el="shiftNotesCheck" checked />
                  <span>调整偏移时同步移动音符</span>
                </label>

                <div class="pe-offset-align-grid">
                  <button type="button" class="pe-btn pe-btn-secondary pe-btn-sm pe-offset-drag-btn" data-action="toggleOffsetDrag" aria-pressed="false">拖动网格对齐</button>
                  <button type="button" class="pe-btn pe-btn-secondary pe-btn-sm" data-action="alignOffsetToPlayhead">以播放头为第一拍</button>
                  <button type="button" class="pe-btn pe-btn-secondary pe-btn-sm pe-offset-align-wide" data-action="alignOffsetToSelected">以选中音符对齐第一拍</button>
                </div>
              </div>

              <div class="pe-tap-tempo-box">
                <div class="pe-tap-tempo-head">
                  <span class="pe-label">轻点测速</span>
                  <span class="pe-tap-result" data-el="tapTempoReadout">连点 4 次自动测算</span>
                </div>
                <div class="pe-tap-tempo-actions">
                  <button type="button" class="pe-btn pe-btn-tempo" data-action="tapTempo">随节拍轻点</button>
                  <button type="button" class="pe-btn pe-btn-secondary pe-btn-sm" data-action="applyTapTempo" disabled>填入 BPM</button>
                  <button type="button" class="pe-btn pe-btn-ghost pe-btn-sm" data-action="resetTapTempo">重置</button>
                </div>
              </div>

              <div class="pe-bpm-changes-box">
                <div class="pe-bpm-changes-head">
                  <span class="pe-bpm-changes-title">变速节点</span>
                  <button type="button" class="pe-btn pe-btn-secondary pe-btn-sm pe-bpm-add-btn" data-action="addBpmChange">在播放头添加变速</button>
                </div>
                <div class="pe-bpm-changes-empty" data-el="bpmChangesEmpty">当前为恒定速度；可在播放头位置添加变速节点。</div>
                <div class="pe-bpm-changes-list" data-el="bpmChangesList" hidden></div>
              </div>

              <button type="button" class="pe-btn pe-btn-ghost pe-btn-block pe-sync-song-btn" data-action="syncSongMeta" hidden>
                同步 BPM 与偏移至曲目信息
              </button>
            </section>

            <!-- 选中音符精细编辑 -->
            <section class="pe-card">
              <h3 class="pe-card-title">选中音符编辑</h3>
              <div class="pe-empty-note" data-el="noteEmptyHint">
                单击时间轴音符即可精细调整；多选后可批量移动、复制粘贴或上下轨镜像翻转。
              </div>

              <div class="pe-note-single-editor" data-el="noteSingleEditor" hidden>
                <div class="pe-field">
                  <span class="pe-label">所在轨道</span>
                  <div class="pe-segmented pe-segmented-full">
                    <button type="button" class="pe-seg-btn pe-lane-upper-btn" data-note-lane="upper">上轨 · 空中</button>
                    <button type="button" class="pe-seg-btn pe-lane-lower-btn" data-note-lane="lower">下轨 · 地面</button>
                  </div>
                </div>
                <div class="pe-field">
                  <label class="pe-label" for="pe-note-slot">同轨子位</label>
                  <select id="pe-note-slot" class="pe-select pe-select-full" data-note-field="slot"><option value="0">主轨</option><option value="1">上翼</option></select>
                </div>
                <div class="pe-field">
                  <span class="pe-label">音符类型</span>
                  <div class="pe-segmented pe-segmented-full">
                    <button type="button" class="pe-seg-btn" data-note-type="tap">单点 Tap</button>
                    <button type="button" class="pe-seg-btn" data-note-type="hold">长按 Hold</button>
                  </div>
                </div>
                <div class="pe-field-row">
                  <div class="pe-field">
                    <label class="pe-label" for="pe-note-time">触发时间 (ms)</label>
                    <input id="pe-note-time" type="number" class="pe-input" data-note-field="timeMs" min="0" max="3600000" step="1" />
                  </div>
                  <div class="pe-field" data-el="noteDurationWrap">
                    <label class="pe-label" for="pe-note-duration">长按时长 (ms)</label>
                    <input id="pe-note-duration" type="number" class="pe-input" data-note-field="durationMs" min="${MIN_HOLD_DURATION_MS}" max="120000" step="10" />
                  </div>
                </div>
                <div class="pe-inline-actions">
                  <button type="button" class="pe-btn pe-btn-secondary pe-btn-sm" data-action="mirrorSelected">上下轨翻转 (M)</button>
                  <button type="button" class="pe-btn pe-btn-danger pe-btn-sm" data-action="deleteSelected">删除音符</button>
                </div>
              </div>

              <div class="pe-note-multi-editor" data-el="noteMultiEditor" hidden>
                <p class="pe-multi-summary" data-el="multiSummary">已选中 0 个音符</p>
                <div class="pe-multi-actions">
                  <button type="button" class="pe-btn pe-btn-secondary pe-btn-sm" data-action="mirrorSelected">上下轨镜像翻转</button>
                  <button type="button" class="pe-btn pe-btn-secondary pe-btn-sm" data-action="snapSelected">吸附至当前网格</button>
                  <button type="button" class="pe-btn pe-btn-secondary pe-btn-sm" data-action="copySelected">复制选中</button>
                  <button type="button" class="pe-btn pe-btn-danger pe-btn-sm" data-action="deleteSelected">批量删除</button>
                </div>
              </div>
            </section>

            <!-- 谱面实时统计 -->
            <section class="pe-card">
              <h3 class="pe-card-title">谱面统计</h3>
              <div class="pe-stats-grid">
                <div class="pe-stat-cell">
                  <span class="pe-stat-label">总音符</span>
                  <strong class="pe-stat-val" data-stat="total">0</strong>
                </div>
                <div class="pe-stat-cell">
                  <span class="pe-stat-label">平均密度</span>
                  <strong class="pe-stat-val" data-stat="nps">0.00 /s</strong>
                </div>
                <div class="pe-stat-cell">
                  <span class="pe-stat-label">单点 Tap</span>
                  <strong class="pe-stat-val" data-stat="tap">0</strong>
                </div>
                <div class="pe-stat-cell">
                  <span class="pe-stat-label">长按 Hold</span>
                  <strong class="pe-stat-val" data-stat="hold">0</strong>
                </div>
                <div class="pe-stat-cell pe-stat-wide">
                  <span class="pe-stat-label">双押连线组数</span>
                  <strong class="pe-stat-val pe-stat-dual" data-stat="dual">0 组</strong>
                </div>
              </div>
            </section>
          </div>
        </aside>
      </div>

      <!-- 轻量提示条 Toast -->
      <div class="pe-toast-host" data-el="toastHost" aria-live="polite"></div>

      <!-- 未保存离开确认弹层 -->
      <div class="pe-modal-backdrop" data-el="leaveModal" hidden>
        <div class="pe-modal" role="dialog" aria-modal="true" aria-labelledby="pe-leave-title">
          <h4 id="pe-leave-title" class="pe-modal-title">当前谱面尚有未保存改动</h4>
          <p class="pe-modal-desc">返回舞台前是否先保存本次编辑进度？</p>
          <div class="pe-modal-actions">
            <button type="button" class="pe-btn pe-btn-ghost" data-modal="cancel">继续编辑</button>
            <button type="button" class="pe-btn pe-btn-danger" data-modal="discard">放弃改动并返回</button>
            <button type="button" class="pe-btn pe-btn-save" data-modal="saveAndClose">保存并返回</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

export function createChartEditor(containerEl, options = {}) {
  if (!containerEl) {
    throw new Error("createChartEditor 需要有效的容器元素");
  }

  const fallbackSfx = options.soundFx ? null : createFallbackSoundFx();
  const soundFx = options.soundFx || fallbackSfx;
  const callbacks = {
    onSaveChart: typeof options.onSaveChart === "function" ? options.onSaveChart : null,
    onSaveSongMeta: typeof options.onSaveSongMeta === "function" ? options.onSaveSongMeta : null,
    onPlaytestFrom: typeof options.onPlaytestFrom === "function" ? options.onPlaytestFrom : null,
    onExportChart: typeof options.onExportChart === "function" ? options.onExportChart : null,
    onImportChart: typeof options.onImportChart === "function" ? options.onImportChart : null,
    onDirtyChange: typeof options.onDirtyChange === "function" ? options.onDirtyChange : null,
    onClose: typeof options.onClose === "function" ? options.onClose : null,
    onOpenSettings: typeof options.onOpenSettings === "function" ? options.onOpenSettings : null,
    onVolumesChange: typeof options.onVolumesChange === "function" ? options.onVolumesChange : null,
    isHostModalOpen: typeof options.isHostModalOpen === "function" ? options.isHostModalOpen : null
  };

  containerEl.innerHTML = buildEditorMarkup();
  const root = containerEl.querySelector(".pe-root");

  // DOM 缓存
  const els = {
    songTitle: root.querySelector('[data-el="songTitle"]'),
    songSubtitle: root.querySelector('[data-el="songSubtitle"]'),
    dirtyDot: root.querySelector('[data-el="dirtyDot"]'),
    saveBtnDot: root.querySelector('[data-el="saveBtnDot"]'),
    saveState: root.querySelector('[data-el="saveState"]'),
    importFileInput: root.querySelector('[data-el="importFileInput"]'),
    divisionSelect: root.querySelector('[data-el="divisionSelect"]'),
    zoomSlider: root.querySelector('[data-el="zoomSlider"]'),
    zoomReadout: root.querySelector('[data-el="zoomReadout"]'),
    playBtnIcon: root.querySelector('[data-el="playBtnIcon"]'),
    playBtnText: root.querySelector('[data-el="playBtnText"]'),
    timeReadout: root.querySelector('[data-el="timeReadout"]'),
    rateSelect: root.querySelector('[data-el="rateSelect"]'),
    canvasStage: root.querySelector('[data-el="canvasStage"]'),
    mainCanvas: root.querySelector('[data-el="mainCanvas"]'),
    waveformBadge: root.querySelector('[data-el="waveformBadge"]'),
    recordBanner: root.querySelector('[data-el="recordBanner"]'),
    recKeysHint: root.querySelector('[data-el="recKeysHint"]'),
    overviewWrap: root.querySelector('[data-el="overviewWrap"]'),
    overviewCanvas: root.querySelector('[data-el="overviewCanvas"]'),
    alertBar: root.querySelector('[data-el="alertBar"]'),
    alertText: root.querySelector('[data-el="alertText"]'),
    statusOk: root.querySelector('[data-el="statusOk"]'),
    selectionBadge: root.querySelector('[data-el="selectionBadge"]'),
    cursorBadge: root.querySelector('[data-el="cursorBadge"]'),
    inspector: root.querySelector('[data-el="inspector"]'),
    speedReadout: root.querySelector('[data-el="speedReadout"]'),
    tapTempoReadout: root.querySelector('[data-el="tapTempoReadout"]'),
    noteEmptyHint: root.querySelector('[data-el="noteEmptyHint"]'),
    noteSingleEditor: root.querySelector('[data-el="noteSingleEditor"]'),
    noteMultiEditor: root.querySelector('[data-el="noteMultiEditor"]'),
    noteDurationWrap: root.querySelector('[data-el="noteDurationWrap"]'),
    multiSummary: root.querySelector('[data-el="multiSummary"]'),
    toastHost: root.querySelector('[data-el="toastHost"]'),
    leaveModal: root.querySelector('[data-el="leaveModal"]'),
    undoBtn: root.querySelector('[data-action="undo"]'),
    redoBtn: root.querySelector('[data-action="redo"]'),
    saveBtn: root.querySelector('[data-action="save"]'),
    snapBtn: root.querySelector('[data-action="toggleSnap"]'),
    metronomeBtn: root.querySelector('[data-action="toggleMetronome"]'),
    hitSoundBtn: root.querySelector('[data-action="toggleHitSound"]'),
    mixerWrap: root.querySelector('[data-el="mixerWrap"]'),
    mixerBtn: root.querySelector('[data-action="toggleMixer"]'),
    mixerPopover: root.querySelector('[data-el="mixerPopover"]'),
    mixSfxSlider: root.querySelector('[data-mixer-field="sfx"]'),
    mixSfxVal: root.querySelector('[data-el="mixSfxVal"]'),
    mixMusicSlider: root.querySelector('[data-mixer-field="music"]'),
    mixMusicVal: root.querySelector('[data-el="mixMusicVal"]'),
    mixMetroSlider: root.querySelector('[data-mixer-field="metronome"]'),
    mixMetroVal: root.querySelector('[data-el="mixMetroVal"]'),
    shiftNotesCheck: root.querySelector('[data-el="shiftNotesCheck"]'),
    offsetDragBtn: root.querySelector('[data-action="toggleOffsetDrag"]'),
    recordBtn: root.querySelector('[data-action="toggleRecord"]'),
    recordSnapBtn: root.querySelector('[data-action="toggleRecordSnap"]'),
    panelToggleBtn: root.querySelector('[data-action="togglePanel"]'),
    applyTapTempoBtn: root.querySelector('[data-action="applyTapTempo"]'),
    addBpmChangeBtn: root.querySelector('[data-action="addBpmChange"]'),
    bpmChangesEmpty: root.querySelector('[data-el="bpmChangesEmpty"]'),
    bpmChangesList: root.querySelector('[data-el="bpmChangesList"]'),
    syncSongMetaBtn: root.querySelector('[data-action="syncSongMeta"]')
  };

  if (callbacks.onSaveSongMeta && els.syncSongMetaBtn) {
    els.syncSongMetaBtn.hidden = false;
  }

  const fieldInputs = {
    name: root.querySelector('[data-field="name"]'),
    difficulty: root.querySelector('[data-field="difficulty"]'),
    level: root.querySelector('[data-field="level"]'),
    author: root.querySelector('[data-field="author"]'),
    noteSpeed: root.querySelector('[data-field="noteSpeed"]'),
    bpm: root.querySelector('[data-field="bpm"]'),
    offsetMs: root.querySelector('[data-field="offsetMs"]')
  };

  const noteInputs = {
    timeMs: root.querySelector('[data-note-field="timeMs"]'),
    durationMs: root.querySelector('[data-note-field="durationMs"]'),
    slot: root.querySelector('[data-note-field="slot"]')
  };

  const statEls = {
    total: root.querySelector('[data-stat="total"]'),
    nps: root.querySelector('[data-stat="nps"]'),
    tap: root.querySelector('[data-stat="tap"]'),
    hold: root.querySelector('[data-stat="hold"]'),
    dual: root.querySelector('[data-stat="dual"]')
  };

  // 核心运行状态
  const state = {
    destroyed: false,
    song: null,
    chart: {
      id: "",
      songId: "",
      name: "Standard",
      difficulty: "normal",
      level: 5,
      author: "工作室创作者",
      bpm: 120,
      offsetMs: 0,
      noteSpeed: 1.0,
      version: CHART_VERSION,
      notes: [],
      bpmChanges: []
    },
    dirty: false,
    saving: false,
    panelCollapsed: false,

    // 编辑模式与视图参数
    tool: "tap", // "tap" | "hold" | "select"
    division: 4,
    snapEnabled: true,
    pxPerSec: DEFAULT_PX_PER_SEC,
    viewStartMs: 0,
    totalDurationMs: 32000,

    // 播放状态
    isPlaying: false,
    playbackRate: 1.0,
    currentTimeMs: 0,
    audioReady: false,
    audioError: false,
    lastFramePerfMs: 0,
    lastAutoScrollPerfMs: 0,
    lastAudioSyncMs: 0,
    prevTickTimeMs: 0,
    autoFollow: true,

    // 辅助开关与混音/偏移交互状态
    metronomeEnabled: false,
    hitSoundEnabled: true,
    recordMode: false,
    recordSnap: true,
    keyBindings: normalizeKeyBindings(options.keyBindings),
    volumes: {
      master: clampNumber(options.volumes?.master, 0, 1, 0.85),
      music: clampNumber(options.volumes?.music, 0, 1, 0.9),
      sfx: clampNumber(options.volumes?.sfx, 0, 1, 0.8),
      metronome: clampNumber(options.volumes?.metronome, 0, 1, 0.72)
    },
    mixerOpen: false,
    shortcutsSuspended: false,
    shiftNotesWithOffset: true,
    offsetDragMode: false,
    offsetWheelSession: null,

    // 波形缓存（按 audioUrl）
    waveformCache: new Map(),
    waveform: null,
    waveformStatus: "idle", // idle | loading | ready | error
    decodeToken: 0,

    // 选择、剪贴板、校验与双押缓存
    selectedIds: new Set(),
    clipboard: [],
    dualIds: new Set(),
    dualPairs: [],
    conflictIds: new Set(),
    validationErrors: [],
    firstConflictTimeMs: null,

    // 撤销 / 重做栈与保存版本追踪
    undoStack: [],
    redoStack: [],
    currentRevision: 0,
    savedRevision: 0,
    nextRevisionId: 1,

    // 测速器
    tapTempoTimes: [],
    suggestedBpm: null,

    // 实时录谱按住中的音符（lane -> { startMs, code }）
    liveHoldMap: { upper: null, lower: null },
    liveWingTapCodes: new Set(),

    // 画布尺寸与交互状态
    canvasDpr: 1,
    mainWidth: 800,
    mainHeight: 380,
    overviewWidth: 800,
    overviewHeight: 54,
    hover: null, // { x, y, timeMs, snappedTimeMs, lane, hitNoteId, hitPart }
    interaction: null, // 当前拖拽动作
    bpmFlagHotspots: [], // 可点击变速旗标热区 { x1, y1, x2, y2, timeMs }
    overviewDragging: false,
    overviewDragOffsetRatio: 0,
    needsRedraw: true
  };

  // 音频播放元素与解码上下文
  const audioEl = new Audio();
  audioEl.preload = "auto";
  audioEl.crossOrigin = "anonymous";
  audioEl.volume = clampNumber(state.volumes.master * state.volumes.music, 0, 1, 0.765);
  if ("preservesPitch" in audioEl) audioEl.preservesPitch = true;

  let decodeAudioCtx = null;
  let rafId = 0;
  let resizeObserver = null;
  let audioLoadToken = 0;

  // ---------------------------------------------------------------------------
  // Toast 与轻量提示
  // ---------------------------------------------------------------------------
  function showToast(message, tone = "info") {
    if (!els.toastHost || state.destroyed) return;
    const item = document.createElement("div");
    item.className = `pe-toast pe-toast-${tone}`;
    item.textContent = message;
    els.toastHost.appendChild(item);
    requestAnimationFrame(() => item.classList.add("is-visible"));
    setTimeout(() => {
      item.classList.remove("is-visible");
      setTimeout(() => item.remove(), 260);
    }, 2600);
  }

  // ---------------------------------------------------------------------------
  // 数学与坐标换算
  // ---------------------------------------------------------------------------
  function getTempoSegments() {
    return buildTempoSegments(state.chart.bpm, state.chart.offsetMs, state.chart.bpmChanges);
  }

  function getBeatMsAt(timeMs = state.currentTimeMs) {
    const seg = getTempoSegmentAt(getTempoSegments(), timeMs);
    return seg ? seg.beatMs : 60000 / clampNumber(state.chart.bpm, MIN_BPM, MAX_BPM, 120);
  }

  function getStepMsAt(timeMs = state.currentTimeMs) {
    return getBeatMsAt(timeMs) / state.division;
  }

  function getBeatMs() {
    return getBeatMsAt(state.currentTimeMs);
  }

  function getStepMs() {
    return getStepMsAt(state.currentTimeMs);
  }

  function snapTimeMs(rawMs, forceSnap = state.snapEnabled) {
    const clamped = clampNumber(rawMs, 0, state.totalDurationMs, 0);
    if (!forceSnap) return Math.round(clamped);
    return snapTimeToTempoGrid(clamped, {
      bpm: state.chart.bpm,
      offsetMs: state.chart.offsetMs,
      bpmChanges: state.chart.bpmChanges,
      division: state.division,
      minMs: 0,
      maxMs: state.totalDurationMs
    });
  }

  function getTimelineWidth() {
    return Math.max(120, state.mainWidth - LANE_GUTTER_WIDTH);
  }

  function getVisibleDurationMs() {
    return (getTimelineWidth() / state.pxPerSec) * 1000;
  }

  function timeToX(timeMs) {
    return LANE_GUTTER_WIDTH + ((timeMs - state.viewStartMs) / 1000) * state.pxPerSec;
  }

  function xToTime(x) {
    return state.viewStartMs + ((x - LANE_GUTTER_WIDTH) / state.pxPerSec) * 1000;
  }

  function getLaneGeometry() {
    const trackTop = RULER_HEIGHT;
    const trackHeight = Math.max(120, state.mainHeight - RULER_HEIGHT);
    const half = trackHeight / 2;
    return {
      trackTop,
      trackHeight,
      dividerY: trackTop + half,
      upperTop: trackTop,
      lowerTop: trackTop + half,
      laneHeight: half
    };
  }

  function yToLaneSlot(y) {
    const g = getLaneGeometry();
    if (y < g.trackTop || y >= g.trackTop + g.trackHeight) return null;
    if (y < g.dividerY) return { lane: "upper", slot: y < g.trackTop + g.laneHeight * 0.5 ? 1 : 0 };
    return { lane: "lower", slot: y < g.dividerY + g.laneHeight * 0.5 ? 0 : 1 };
  }

  function laneSlotToY(lane, slot = 0) {
    const g = getLaneGeometry();
    const top = lane === "upper" ? g.upperTop : g.lowerTop;
    const upperHalf = (lane === "upper" && slot === 1) || (lane === "lower" && slot === 0);
    return top + g.laneHeight * (upperHalf ? 0.25 : 0.75);
  }

  function clampViewStart(ms) {
    const visibleMs = getVisibleDurationMs();
    const maxStart = Math.max(0, state.totalDurationMs - visibleMs * 0.35);
    return clampNumber(ms, 0, maxStart, 0);
  }

  function computeTotalDurationMs() {
    const songDur = Number(state.song?.durationMs) || 0;
    const audioDur = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? Math.round(audioEl.duration * 1000) : 0;
    const waveDur = state.waveform?.durationMs || 0;
    let maxNoteEnd = 0;
    for (const n of state.chart.notes) {
      const end = n.type === "hold" ? n.timeMs + n.durationMs : n.timeMs;
      if (end > maxNoteEnd) maxNoteEnd = end;
    }
    for (const c of state.chart.bpmChanges || []) {
      if (c.timeMs > maxNoteEnd) maxNoteEnd = c.timeMs;
    }
    const base = Math.max(songDur, audioDur, waveDur, maxNoteEnd + 4000, 15000);
    return Math.ceil(base);
  }

  // ---------------------------------------------------------------------------
  // 历史记录（Undo / Redo）与 Dirty 状态
  // ---------------------------------------------------------------------------
  function formatZoomPercent(pxPerSec) {
    return `${Math.round((pxPerSec / DEFAULT_PX_PER_SEC) * 100)}%`;
  }

  function captureSnapshot() {
    return {
      revision: state.currentRevision,
      name: state.chart.name,
      difficulty: state.chart.difficulty,
      level: state.chart.level,
      author: state.chart.author,
      bpm: state.chart.bpm,
      offsetMs: state.chart.offsetMs,
      noteSpeed: state.chart.noteSpeed,
      notes: deepCloneNotes(state.chart.notes),
      bpmChanges: deepCloneBpmChanges(state.chart.bpmChanges)
    };
  }

  function restoreSnapshot(snap) {
    state.currentRevision = snap.revision ?? state.nextRevisionId++;
    state.chart.name = snap.name;
    state.chart.difficulty = snap.difficulty;
    state.chart.level = snap.level;
    state.chart.author = snap.author;
    state.chart.bpm = snap.bpm;
    state.chart.offsetMs = snap.offsetMs;
    state.chart.noteSpeed = snap.noteSpeed;
    state.chart.notes = sortNotesInPlace(deepCloneNotes(snap.notes));
    state.chart.bpmChanges = deepCloneBpmChanges(snap.bpmChanges);

    // 保留仍然存在的选中 ID
    const validIds = new Set(state.chart.notes.map((n) => n.id));
    for (const id of Array.from(state.selectedIds)) {
      if (!validIds.has(id)) state.selectedIds.delete(id);
    }

    recomputeDerivedState();
    syncMetaInputs();
    syncNoteInspector();
    setDirty(state.currentRevision !== state.savedRevision);
    updateHistoryButtons();
    state.needsRedraw = true;
  }

  function pushUndoSnapshot(snapshot = captureSnapshot()) {
    state.undoStack.push(snapshot);
    if (state.undoStack.length > MAX_HISTORY_STEPS) {
      state.undoStack.shift();
    }
    state.redoStack.length = 0;
    state.currentRevision = state.nextRevisionId++;
    updateHistoryButtons();
  }

  function commitMutation(mutator, { preSnapshot = null, markDirty = true } = {}) {
    flushOffsetWheelSession({ commit: true });
    const before = preSnapshot || captureSnapshot();
    const changed = mutator();
    if (changed === false) return false;

    sortNotesInPlace(state.chart.notes);
    pushUndoSnapshot(before);
    recomputeDerivedState();
    syncMetaInputs();
    syncNoteInspector();
    if (markDirty) {
      setDirty(state.currentRevision !== state.savedRevision);
    } else {
      state.savedRevision = state.currentRevision;
      setDirty(false);
    }
    state.needsRedraw = true;
    return true;
  }

  function undo() {
    flushOffsetWheelSession({ commit: true });
    if (state.undoStack.length === 0) return;
    const current = captureSnapshot();
    const prev = state.undoStack.pop();
    state.redoStack.push(current);
    restoreSnapshot(prev);
    showToast("已撤销上一步操作", "info");
  }

  function redo() {
    flushOffsetWheelSession({ commit: true });
    if (state.redoStack.length === 0) return;
    const current = captureSnapshot();
    const next = state.redoStack.pop();
    state.undoStack.push(current);
    restoreSnapshot(next);
    showToast("已重做操作", "info");
  }

  function updateHistoryButtons() {
    if (els.undoBtn) els.undoBtn.disabled = state.undoStack.length === 0;
    if (els.redoBtn) els.redoBtn.disabled = state.redoStack.length === 0;
  }

  function setDirty(isDirty) {
    const next = Boolean(isDirty);
    const changed = state.dirty !== next;
    state.dirty = next;
    if (els.dirtyDot) els.dirtyDot.hidden = !next;
    if (els.saveBtnDot) els.saveBtnDot.hidden = !next;
    if (els.saveState) {
      els.saveState.textContent = next ? "未保存" : "已同步";
      els.saveState.classList.toggle("is-dirty", next);
    }
    if (changed && callbacks.onDirtyChange) {
      callbacks.onDirtyChange(next);
    }
  }

  // ---------------------------------------------------------------------------
  // 校验、双押计算与统计同步
  // ---------------------------------------------------------------------------
  function recomputeDerivedState() {
    sortNotesInPlace(state.chart.notes);
    state.totalDurationMs = computeTotalDurationMs();

    const dualResult = computeDualPairs(state.chart.notes.filter((n) => (n.slot ?? 0) === 0));
    state.dualIds = dualResult.dualIds;
    state.dualPairs = dualResult.pairs;

    const analysis = analyzeNoteConflicts(state.chart.notes);
    state.conflictIds = analysis.conflictIds;
    state.validationErrors = analysis.errors;
    state.firstConflictTimeMs = analysis.firstConflictTimeMs;

    // 更新告警栏（转为面向用户的轨道名称）
    if (analysis.errors.length > 0) {
      els.alertBar.hidden = false;
      els.statusOk.hidden = true;
      const firstMsg = analysis.errors[0]
        .replace(/轨道\s*upper/g, "上轨")
        .replace(/轨道\s*lower/g, "下轨");
      const suffix = analysis.errors.length > 1 ? `（共 ${analysis.errors.length} 处异常）` : "";
      els.alertText.textContent = `${firstMsg}${suffix}`;
    } else {
      els.alertBar.hidden = true;
      els.statusOk.hidden = false;
    }

    // 更新统计数字
    const total = state.chart.notes.length;
    let tapCount = 0;
    let holdCount = 0;
    for (const n of state.chart.notes) {
      if (n.type === "hold") holdCount++;
      else tapCount++;
    }
    let spanSec = Math.max(1, state.totalDurationMs / 1000);
    if (total >= 2) {
      const firstT = state.chart.notes[0].timeMs;
      const lastNote = state.chart.notes[total - 1];
      const lastT = lastNote.type === "hold" ? lastNote.timeMs + lastNote.durationMs : lastNote.timeMs;
      spanSec = Math.max(1, (lastT - firstT) / 1000);
    }
    const nps = total > 0 ? total / spanSec : 0;

    statEls.total.textContent = String(total);
    statEls.tap.textContent = String(tapCount);
    statEls.hold.textContent = String(holdCount);
    statEls.dual.textContent = `${state.dualPairs.length} 组`;
    statEls.nps.textContent = `${nps.toFixed(2)} /s`;

    updateSelectionBadge();
  }

  function updateSelectionBadge() {
    const count = state.selectedIds.size;
    if (count === 0) {
      els.selectionBadge.textContent = "未选中音符";
    } else if (count === 1) {
      const id = Array.from(state.selectedIds)[0];
      const note = state.chart.notes.find((n) => n.id === id);
      if (note) {
        const laneLabel = note.lane === "upper" ? "上轨" : "下轨";
        const typeLabel = note.type === "hold" ? `长按 ${note.durationMs}ms` : "单点";
        els.selectionBadge.textContent = `已选：${laneLabel} · ${typeLabel} · ${formatTimeMs(note.timeMs)}（${note.timeMs}ms）`;
      }
    } else {
      els.selectionBadge.textContent = `已选中 ${count} 个音符`;
    }
  }

  function syncBpmChangesList() {
    if (els.addBpmChangeBtn) {
      els.addBpmChangeBtn.disabled = (state.chart.bpmChanges?.length || 0) >= MAX_BPM_CHANGES;
    }
    if (!els.bpmChangesEmpty || !els.bpmChangesList) return;
    const changes = state.chart.bpmChanges || [];
    if (changes.length === 0) {
      els.bpmChangesEmpty.hidden = false;
      els.bpmChangesList.hidden = true;
      els.bpmChangesList.innerHTML = "";
      return;
    }

    els.bpmChangesEmpty.hidden = true;
    els.bpmChangesList.hidden = false;
    els.bpmChangesList.innerHTML = changes
      .map(
        (c, idx) => `
          <div class="pe-bpm-change-row" data-bpm-index="${idx}">
            <button type="button" class="pe-btn pe-btn-ghost pe-btn-sm pe-bpm-jump-btn" data-bpm-jump="${idx}" title="跳转至此变速节点">${formatTimeMs(c.timeMs)}</button>
            <input type="number" class="pe-input pe-bpm-input" data-bpm-field="timeMs" data-bpm-index="${idx}" min="0" max="3600000" step="1" value="${Math.round(c.timeMs)}" />
            <input type="number" class="pe-input pe-bpm-input" data-bpm-field="bpm" data-bpm-index="${idx}" min="${MIN_BPM}" max="${MAX_BPM}" step="0.1" value="${c.bpm}" />
            <button type="button" class="pe-btn pe-btn-danger pe-btn-sm pe-bpm-del-btn" data-bpm-del="${idx}" title="删除变速节点" aria-label="删除变速节点">×</button>
          </div>
        `
      )
      .join("");
  }

  function syncMetaInputs() {
    fieldInputs.name.value = state.chart.name;
    fieldInputs.difficulty.value = VALID_DIFFICULTIES.includes(state.chart.difficulty)
      ? state.chart.difficulty
      : "custom";
    fieldInputs.level.value = String(state.chart.level);
    fieldInputs.author.value = state.chart.author;
    fieldInputs.noteSpeed.value = String(state.chart.noteSpeed);
    els.speedReadout.textContent = `${Number(state.chart.noteSpeed).toFixed(2)}x`;
    fieldInputs.bpm.value = String(state.chart.bpm);
    fieldInputs.offsetMs.value = String(state.chart.offsetMs);

    const songTitle = state.song?.title || "未命名曲目";
    const songArtist = state.song?.artist || "未知艺术家";
    els.songTitle.textContent = songTitle;
    els.songSubtitle.textContent = `${songArtist} · ${state.chart.name} · ${DIFFICULTY_LABELS[state.chart.difficulty] || state.chart.difficulty} Lv.${state.chart.level}`;
    syncBpmChangesList();
  }

  function syncNoteInspector() {
    updateSelectionBadge();
    const selectedNotes = state.chart.notes.filter((n) => state.selectedIds.has(n.id));

    if (selectedNotes.length === 0) {
      els.noteEmptyHint.hidden = false;
      els.noteSingleEditor.hidden = true;
      els.noteMultiEditor.hidden = true;
      return;
    }

    if (selectedNotes.length === 1) {
      const note = selectedNotes[0];
      els.noteEmptyHint.hidden = true;
      els.noteSingleEditor.hidden = false;
      els.noteMultiEditor.hidden = true;

      root.querySelectorAll("[data-note-lane]").forEach((btn) => {
        btn.classList.toggle("is-active", btn.dataset.noteLane === note.lane);
      });
      root.querySelectorAll("[data-note-type]").forEach((btn) => {
        btn.classList.toggle("is-active", btn.dataset.noteType === note.type);
      });
      noteInputs.timeMs.value = String(Math.round(note.timeMs));
      const isHold = note.type === "hold";
      noteInputs.slot.value = String(isHold ? 0 : (note.slot ?? 0));
      noteInputs.slot.disabled = isHold;
      noteInputs.slot.options[1].textContent = note.lane === "upper" ? "上翼" : "下翼";
      els.noteDurationWrap.hidden = !isHold;
      noteInputs.durationMs.value = String(isHold ? Math.round(note.durationMs) : MIN_HOLD_DURATION_MS);
      return;
    }

    els.noteEmptyHint.hidden = true;
    els.noteSingleEditor.hidden = true;
    els.noteMultiEditor.hidden = false;
    els.multiSummary.textContent = `已选中 ${selectedNotes.length} 个音符`;
  }

  function syncKeyBindingHints() {
    const upText = state.keyBindings.upper.map(formatKeyCodeLabel).join("/");
    const downText = state.keyBindings.lower.map(formatKeyCodeLabel).join("/");
    if (els.recKeysHint) {
      els.recKeysHint.textContent = `${upText}（上轨）或 ${downText}（下轨）`;
    }
    state.needsRedraw = true;
  }

  function applyAudioVolumeFromState() {
    audioEl.volume = clampNumber(state.volumes.master * state.volumes.music, 0, 1, 0.765);
  }

  function syncMixerUI() {
    const sfxPct = Math.round(state.volumes.sfx * 100);
    const musicPct = Math.round(state.volumes.music * 100);
    const metroPct = Math.round(state.volumes.metronome * 100);
    if (els.mixSfxSlider) els.mixSfxSlider.value = String(sfxPct);
    if (els.mixSfxVal) els.mixSfxVal.textContent = `${sfxPct}%`;
    if (els.mixMusicSlider) els.mixMusicSlider.value = String(musicPct);
    if (els.mixMusicVal) els.mixMusicVal.textContent = `${musicPct}%`;
    if (els.mixMetroSlider) els.mixMetroSlider.value = String(metroPct);
    if (els.mixMetroVal) els.mixMetroVal.textContent = `${metroPct}%`;
  }

  function setVolumes(nextVolumes = {}) {
    if (!nextVolumes || typeof nextVolumes !== "object") return;
    if (nextVolumes.master !== undefined) {
      state.volumes.master = clampNumber(nextVolumes.master, 0, 1, state.volumes.master);
    }
    if (nextVolumes.music !== undefined) {
      state.volumes.music = clampNumber(nextVolumes.music, 0, 1, state.volumes.music);
    }
    if (nextVolumes.sfx !== undefined) {
      state.volumes.sfx = clampNumber(nextVolumes.sfx, 0, 1, state.volumes.sfx);
    }
    if (nextVolumes.metronome !== undefined) {
      state.volumes.metronome = clampNumber(nextVolumes.metronome, 0, 1, state.volumes.metronome);
    }
    applyAudioVolumeFromState();
    syncMixerUI();
  }

  function positionMixerPopover() {
    if (!state.mixerOpen || !els.mixerPopover || !root) return;
    els.mixerPopover.style.left = "";
    els.mixerPopover.style.right = "";
    els.mixerPopover.style.transform = "";

    const rootRect = root.getBoundingClientRect();
    const popRect = els.mixerPopover.getBoundingClientRect();
    if (rootRect.width <= 0 || popRect.width <= 0) return;

    const minLeft = rootRect.left + 8;
    const maxRight = rootRect.right - 8;

    if (popRect.left < minLeft) {
      els.mixerPopover.style.left = "0";
      els.mixerPopover.style.right = "auto";
      const updatedRect = els.mixerPopover.getBoundingClientRect();
      if (updatedRect.right > maxRight) {
        const shiftX = Math.max(minLeft - updatedRect.left, maxRight - updatedRect.right);
        els.mixerPopover.style.transform = `translateX(${Math.round(shiftX)}px)`;
      }
    } else if (popRect.right > maxRight) {
      const shiftX = maxRight - popRect.right;
      els.mixerPopover.style.transform = `translateX(${Math.round(shiftX)}px)`;
    }
  }

  function setMixerOpen(open) {
    const next = Boolean(open);
    state.mixerOpen = next;
    if (els.mixerPopover) els.mixerPopover.hidden = !next;
    if (els.mixerBtn) {
      els.mixerBtn.classList.toggle("is-active", next);
      els.mixerBtn.setAttribute("aria-expanded", String(next));
    }
    if (next) {
      syncMixerUI();
      positionMixerPopover();
    } else if (els.mixerPopover) {
      els.mixerPopover.style.left = "";
      els.mixerPopover.style.right = "";
      els.mixerPopover.style.transform = "";
    }
  }

  function setOffsetDragMode(enabled, { notify = false } = {}) {
    const next = Boolean(enabled);
    if (state.offsetDragMode === next) return;
    state.offsetDragMode = next;
    if (els.offsetDragBtn) {
      els.offsetDragBtn.classList.toggle("is-active", next);
      els.offsetDragBtn.setAttribute("aria-pressed", String(next));
      els.offsetDragBtn.textContent = next ? "退出网格拖动" : "拖动网格对齐";
    }
    updateCanvasCursor(state.hover);
    state.needsRedraw = true;
    if (notify && next) {
      showToast("已开启网格拖动对齐：左右拖动时间轴即可将节拍线贴合波形特征点", "info");
    }
  }

  function formatSignedOffsetLabel(ms) {
    const rounded = Math.round(Number(ms) || 0);
    return rounded >= 0 ? `偏移 +${rounded} ms` : `偏移 ${rounded} ms`;
  }

  function formatSignedMsToast(ms) {
    const rounded = Math.round(Number(ms) || 0);
    return rounded >= 0 ? `+${rounded} ms` : `${rounded} ms`;
  }

  function hasOffsetWheelNotesChanged(origNotes, currentNotes) {
    if (!Array.isArray(origNotes) || !Array.isArray(currentNotes)) return false;
    if (origNotes.length !== currentNotes.length) return true;
    const origById = new Map(origNotes.map((n) => [n.id, n]));
    for (const n of currentNotes) {
      const orig = origById.get(n.id);
      if (!orig || orig.timeMs !== n.timeMs || orig.durationMs !== n.durationMs || orig.lane !== n.lane || (orig.slot ?? 0) !== (n.slot ?? 0)) {
        return true;
      }
    }
    return false;
  }

  function hasOffsetWheelBpmChangesChanged(origChanges, currentChanges) {
    if (!Array.isArray(origChanges) || !Array.isArray(currentChanges)) return false;
    if (origChanges.length !== currentChanges.length) return true;
    for (let i = 0; i < origChanges.length; i++) {
      if (origChanges[i].timeMs !== currentChanges[i].timeMs || origChanges[i].bpm !== currentChanges[i].bpm) {
        return true;
      }
    }
    return false;
  }

  function shiftNotesAndBpmChanges(origNotes, origBpmChanges, appliedDelta) {
    const maxTime = Math.max(state.totalDurationMs, 3600000);
    const origById = new Map(origNotes.map((n) => [n.id, n]));
    for (const n of state.chart.notes) {
      const orig = origById.get(n.id);
      if (!orig) continue;
      if (n.type === "hold") {
        const dur = Math.max(MIN_HOLD_DURATION_MS, Math.round(orig.durationMs));
        const maxStart = Math.max(0, maxTime - dur);
        n.timeMs = Math.round(clampNumber(orig.timeMs + appliedDelta, 0, maxStart, 0));
        n.durationMs = dur;
      } else {
        n.timeMs = Math.round(clampNumber(orig.timeMs + appliedDelta, 0, maxTime, 0));
      }
    }

    if (Array.isArray(origBpmChanges)) {
      const maxBpmTime = 3600000;
      const shifted = origBpmChanges.slice(0, MAX_BPM_CHANGES).map((c) => ({
        timeMs: Math.round(clampNumber(c.timeMs + appliedDelta, 0, maxBpmTime, 0)),
        bpm: c.bpm
      }));
      shifted.sort((a, b) => a.timeMs - b.timeMs);
      for (let i = 1; i < shifted.length; i++) {
        if (shifted[i].timeMs <= shifted[i - 1].timeMs) {
          shifted[i].timeMs = shifted[i - 1].timeMs + 1;
        }
      }
      if (shifted.length > 0 && shifted[shifted.length - 1].timeMs > maxBpmTime) {
        shifted[shifted.length - 1].timeMs = maxBpmTime;
        for (let i = shifted.length - 2; i >= 0; i--) {
          if (shifted[i].timeMs >= shifted[i + 1].timeMs) {
            shifted[i].timeMs = shifted[i + 1].timeMs - 1;
          }
        }
      }
      state.chart.bpmChanges = shifted;
    }
  }

  function flushOffsetWheelSession({ commit = true } = {}) {
    const session = state.offsetWheelSession;
    if (!session) return;
    clearTimeout(session.timer);
    state.offsetWheelSession = null;

    if (!commit) return;
    const offsetChanged = state.chart.offsetMs !== session.origOffsetMs;
    const notesChanged = hasOffsetWheelNotesChanged(session.origNotes, state.chart.notes);
    const bpmChangesChanged = hasOffsetWheelBpmChangesChanged(session.origBpmChanges, state.chart.bpmChanges);
    if (offsetChanged || notesChanged || bpmChangesChanged) {
      pushUndoSnapshot(session.preSnapshot);
      setDirty(state.currentRevision !== state.savedRevision);
      updateHistoryButtons();
    }
  }

  function applyOffsetChange(
    nextOffsetMs,
    { shiftNotes = state.shiftNotesWithOffset, recordUndo = true, preSnapshot = null } = {}
  ) {
    flushOffsetWheelSession({ commit: true });
    const clampedOffset = Math.round(clampNumber(nextOffsetMs, -10000, 10000, 0));
    const delta = clampedOffset - state.chart.offsetMs;
    if (delta === 0) {
      syncMetaInputs();
      return false;
    }

    const origNotes = deepCloneNotes(state.chart.notes);
    const origBpmChanges = deepCloneBpmChanges(state.chart.bpmChanges);

    const runMutation = () => {
      state.chart.offsetMs = clampedOffset;
      if (shiftNotes && (origNotes.length > 0 || origBpmChanges.length > 0)) {
        shiftNotesAndBpmChanges(origNotes, origBpmChanges, delta);
      }
      return true;
    };

    if (recordUndo) {
      commitMutation(runMutation, { preSnapshot });
    } else {
      runMutation();
      sortNotesInPlace(state.chart.notes);
      recomputeDerivedState();
      syncNoteInspector();
      state.needsRedraw = true;
    }
    syncMetaInputs();
    return true;
  }

  // ---------------------------------------------------------------------------
  // 波形加载与解码
  // ---------------------------------------------------------------------------
  async function loadAudioAndWaveform(audioUrl) {
    const myToken = ++audioLoadToken;
    const myDecodeToken = ++state.decodeToken;

    pause();
    state.audioReady = false;
    state.audioError = false;
    state.waveform = null;

    if (!audioUrl) {
      state.waveformStatus = "error";
      updateWaveformBadge("无音频源 · 节拍网格模式");
      state.needsRedraw = true;
      return;
    }

    audioEl.src = audioUrl;
    audioEl.playbackRate = state.playbackRate;
    applyAudioVolumeFromState();
    audioEl.load();

    // 命中波形缓存
    if (state.waveformCache.has(audioUrl)) {
      state.waveform = state.waveformCache.get(audioUrl);
      state.waveformStatus = "ready";
      state.totalDurationMs = computeTotalDurationMs();
      updateWaveformBadge("");
      state.needsRedraw = true;
      return;
    }

    state.waveformStatus = "loading";
    updateWaveformBadge("波形解析中…");
    state.needsRedraw = true;

    try {
      const response = await fetch(audioUrl);
      if (!response.ok) {
        throw new Error(`音频拉取失败 (${response.status})`);
      }
      const arrayBuf = await response.arrayBuffer();
      if (state.destroyed || myDecodeToken !== state.decodeToken) return;

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        throw new Error("当前浏览器不支持音频解码");
      }
      if (!decodeAudioCtx) {
        decodeAudioCtx = new AudioCtx();
      }
      const decoded = await decodeAudioCtx.decodeAudioData(arrayBuf.slice(0));
      if (state.destroyed || myDecodeToken !== state.decodeToken) return;

      const pyramid = buildWaveformPyramid(decoded);
      state.waveformCache.set(audioUrl, pyramid);
      state.waveform = pyramid;
      state.waveformStatus = "ready";
      state.totalDurationMs = computeTotalDurationMs();
      updateWaveformBadge("");
      updateTimeReadout();
      state.needsRedraw = true;
    } catch {
      if (state.destroyed || myDecodeToken !== state.decodeToken || myToken !== audioLoadToken) return;
      state.waveform = null;
      state.waveformStatus = "error";
      updateWaveformBadge("波形不可用 · 已切换为纯节拍网格");
      state.needsRedraw = true;
    }
  }

  function updateWaveformBadge(text) {
    if (!els.waveformBadge) return;
    if (!text) {
      els.waveformBadge.hidden = true;
      els.waveformBadge.textContent = "";
    } else {
      els.waveformBadge.hidden = false;
      els.waveformBadge.textContent = text;
    }
  }

  // ---------------------------------------------------------------------------
  // 音频播放、定位、节拍器与预览打击音
  // ---------------------------------------------------------------------------
  function updatePlayButtonUI() {
    els.playBtnIcon.textContent = state.isPlaying ? "⏸" : "▶";
    els.playBtnText.textContent = state.isPlaying ? "暂停" : "播放";
    els.playBtnIcon.closest("button")?.classList.toggle("is-playing", state.isPlaying);
  }

  function updateTimeReadout() {
    els.timeReadout.textContent = `${formatTimeMs(state.currentTimeMs)} / ${formatTimeMs(state.totalDurationMs)}`;
  }

  function seekTo(timeMs, { centerView = false, preserveView = false } = {}) {
    const clamped = clampNumber(timeMs, 0, state.totalDurationMs, 0);

    // 若实时录谱中有按住的音符且向回跳转，先结算再跳转，避免污染起点与时长
    if (
      (state.liveHoldMap.upper && clamped < state.liveHoldMap.upper.startMs) ||
      (state.liveHoldMap.lower && clamped < state.liveHoldMap.lower.startMs)
    ) {
      finalizeActiveLiveNotes();
    }

    state.currentTimeMs = clamped;
    state.prevTickTimeMs = state.isPlaying ? clamped - 0.001 : clamped;
    if (audioEl.src && !state.audioError) {
      const audioDurMs = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration * 1000 : null;
      if (audioDurMs !== null && clamped >= audioDurMs - 15) {
        if (!audioEl.paused) {
          try {
            audioEl.pause();
          } catch {
            // 忽略暂停异常
          }
        }
      } else {
        try {
          if (audioEl.readyState >= 1) {
            audioEl.currentTime = clamped / 1000;
          }
        } catch {
          // 音频元数据未就绪时交由 loadedmetadata 回调同步
        }
        if (state.isPlaying && audioEl.paused) {
          const myToken = audioLoadToken;
          audioEl.playbackRate = state.playbackRate;
          applyAudioVolumeFromState();
          const p = audioEl.play();
          if (p && typeof p.catch === "function") {
            p.catch((err) => {
              if (state.destroyed || myToken !== audioLoadToken) return;
              if (err?.name === "AbortError") return;
              state.audioError = true;
            });
          }
        }
      }
    }
    state.lastFramePerfMs = performance.now();
    state.lastAudioSyncMs = clamped;

    const visibleMs = getVisibleDurationMs();
    if (centerView) {
      state.viewStartMs = clampViewStart(clamped - visibleMs * 0.25);
    } else if (!preserveView && (clamped < state.viewStartMs || clamped > state.viewStartMs + visibleMs * 0.92)) {
      state.viewStartMs = clampViewStart(clamped - visibleMs * 0.2);
    }

    updateTimeReadout();
    state.needsRedraw = true;
  }

  function play() {
    if (state.isPlaying) return;
    soundFx?.unlock?.();
    if (state.currentTimeMs >= state.totalDurationMs - 50) {
      seekTo(0);
    }
    state.isPlaying = true;
    state.autoFollow = true;
    state.lastFramePerfMs = performance.now();
    // 首帧使用闭区间起点，确保恰好处于起播点（含 0ms）的节拍器与音符不会漏响
    state.prevTickTimeMs = state.currentTimeMs - 0.001;

    if (audioEl.src && !state.audioError) {
      const audioDurMs = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration * 1000 : null;
      const withinAudio = audioDurMs === null || state.currentTimeMs < audioDurMs - 15;
      if (withinAudio) {
        const myToken = audioLoadToken;
        audioEl.playbackRate = state.playbackRate;
        applyAudioVolumeFromState();
        try {
          if (audioEl.readyState >= 1) {
            audioEl.currentTime = state.currentTimeMs / 1000;
          }
        } catch {
          // 忽略尚未加载完成的异常
        }
        const playPromise = audioEl.play();
        if (playPromise && typeof playPromise.catch === "function") {
          playPromise.catch((err) => {
            if (state.destroyed || myToken !== audioLoadToken) return;
            if (err?.name === "AbortError") return;
            // 降级为无声时钟播放，仍可使用节拍器与打击音预览
            state.audioError = true;
          });
        }
      }
    }

    updatePlayButtonUI();
    state.needsRedraw = true;
  }

  function finalizeActiveLiveNotes() {
    let created = false;
    const preSnap = captureSnapshot();
    for (const lane of ["upper", "lower"]) {
      const rec = state.liveHoldMap[lane];
      if (!rec) continue;
      state.liveHoldMap[lane] = null;
      const rawEnd = Math.max(rec.startMs, state.currentTimeMs);
      const rawDur = rawEnd - rec.startMs;
      const startTime = state.recordSnap ? snapTimeMs(rec.startMs, true) : Math.round(rec.startMs);
      if (rawDur >= MIN_HOLD_DURATION_MS) {
        const endTime = state.recordSnap ? snapTimeMs(rawEnd, true) : Math.round(rawEnd);
        const durationMs = Math.max(MIN_HOLD_DURATION_MS, Math.round(endTime - startTime));
        state.chart.notes.push({
          id: uid("rec"),
          lane,
          slot: 0,
          type: "hold",
          timeMs: startTime,
          durationMs
        });
      } else {
        state.chart.notes.push({
          id: uid("rec"),
          lane,
          slot: 0,
          type: "tap",
          timeMs: startTime,
          durationMs: 0
        });
      }
      created = true;
    }
    if (created) {
      sortNotesInPlace(state.chart.notes);
      pushUndoSnapshot(preSnap);
      recomputeDerivedState();
      syncNoteInspector();
      setDirty(state.currentRevision !== state.savedRevision);
      state.needsRedraw = true;
    }
  }

  function pause() {
    if (state.liveHoldMap.upper || state.liveHoldMap.lower) {
      finalizeActiveLiveNotes();
    }
    if (!state.isPlaying) return;
    state.isPlaying = false;
    try {
      audioEl.pause();
    } catch {
      // 忽略暂停异常
    }
    updatePlayButtonUI();
    state.needsRedraw = true;
  }

  function togglePlay() {
    if (state.isPlaying) pause();
    else play();
  }

  function triggerAudioCues(fromMs, toMs) {
    if (toMs <= fromMs || toMs - fromMs > 250) return;

    // 节拍器强弱拍触发（支持多段变速边界）
    if (state.metronomeEnabled && soundFx?.playMetronome) {
      const beats = collectTempoBeatsInRange(getTempoSegments(), fromMs, toMs);
      for (const beat of beats) {
        soundFx.playMetronome(beat.isAccent);
      }
    }

    // 打击提示音预览触发
    if (state.hitSoundEnabled && soundFx?.playHit) {
      const notes = state.chart.notes;
      // 二分查找第一个 timeMs > fromMs 的音符
      let lo = 0;
      let hi = notes.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (notes[mid].timeMs <= fromMs) lo = mid + 1;
        else hi = mid;
      }
      let lastDualTriggeredTime = -Infinity;
      for (let i = lo; i < notes.length; i++) {
        const note = notes[i];
        if (note.timeMs > toMs) break;
        const isDual = state.dualIds.has(note.id);
        if (isDual) {
          if (Math.abs(note.timeMs - lastDualTriggeredTime) <= DUAL_SYNC_WINDOW_MS) {
            continue;
          }
          lastDualTriggeredTime = note.timeMs;
        }
        soundFx.playHit(note.lane, "perfect", isDual);
      }
    }
  }

  function tickPlayback(nowPerfMs) {
    if (!state.isPlaying) return;

    const dtMs = Math.min(80, Math.max(0, nowPerfMs - state.lastFramePerfMs));
    state.lastFramePerfMs = nowPerfMs;

    const cueFromMs = state.prevTickTimeMs;
    const prevMs = state.currentTimeMs;
    let nextMs = prevMs + dtMs * state.playbackRate;

    const audioDurMs = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration * 1000 : null;
    const withinAudio = audioDurMs === null || nextMs < audioDurMs - 15;

    if (
      audioEl.src &&
      !state.audioError &&
      !audioEl.paused &&
      !audioEl.seeking &&
      audioEl.readyState >= 2 &&
      withinAudio
    ) {
      const audioMs = audioEl.currentTime * 1000;
      if (Math.abs(audioMs - nextMs) > 36) {
        nextMs = audioMs;
      } else {
        // 轻微收敛消除漂移同时保持 60fps 顺滑
        nextMs = nextMs + (audioMs - nextMs) * 0.25;
      }
    }

    if (nextMs >= state.totalDurationMs) {
      state.currentTimeMs = state.totalDurationMs;
      state.prevTickTimeMs = state.totalDurationMs;
      triggerAudioCues(cueFromMs, state.totalDurationMs);
      updateTimeReadout();
      pause();
      return;
    }

    state.currentTimeMs = nextMs;
    state.prevTickTimeMs = nextMs;
    triggerAudioCues(cueFromMs, nextMs);

    // 自动滚动跟随播放头
    if (state.autoFollow) {
      const visibleMs = getVisibleDurationMs();
      const followEdge = state.viewStartMs + visibleMs * 0.78;
      if (nextMs > followEdge || nextMs < state.viewStartMs) {
        state.viewStartMs = clampViewStart(nextMs - visibleMs * 0.22);
      }
    }

    updateTimeReadout();
    state.needsRedraw = true;
  }

  // ---------------------------------------------------------------------------
  // 命中检测（音符与长按尾手柄）
  // ---------------------------------------------------------------------------
  function hitTestNote(x, y) {
    const g = getLaneGeometry();
    if (x < LANE_GUTTER_WIDTH || y < g.trackTop) return null;

    const visibleStart = state.viewStartMs - 600;
    const visibleEnd = state.viewStartMs + getVisibleDurationMs() + 600;

    // 优先检测选中的或靠后的音符，先判尾端手柄再判头部与丝带
    for (let i = state.chart.notes.length - 1; i >= 0; i--) {
      const n = state.chart.notes[i];
      const endMs = n.type === "hold" ? n.timeMs + n.durationMs : n.timeMs;
      if (endMs < visibleStart || n.timeMs > visibleEnd) continue;

      const cy = laneSlotToY(n.lane, n.slot ?? 0);
      if (Math.abs(y - cy) > Math.min(10, g.laneHeight * 0.18)) continue;

      const x1 = timeToX(n.timeMs);
      if (n.type === "hold") {
        const x2 = timeToX(endMs);
        if (Math.abs(x - x2) <= HANDLE_HIT_HALF_W && Math.abs(y - cy) <= 18) {
          return { note: n, part: "tail" };
        }
        if (Math.hypot(x - x1, y - cy) <= NOTE_HIT_RADIUS + 2) {
          return { note: n, part: "head" };
        }
        if (x >= x1 && x <= x2 && Math.abs(y - cy) <= 12) {
          return { note: n, part: "body" };
        }
      } else {
        if (Math.hypot(x - x1, y - cy) <= NOTE_HIT_RADIUS + 2) {
          return { note: n, part: "head" };
        }
      }
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // 高级编辑操作（删除、复制、粘贴、镜像、吸附、自动整理）
  // ---------------------------------------------------------------------------
  function deleteSelectedNotes() {
    if (state.selectedIds.size === 0) return;
    const count = state.selectedIds.size;
    commitMutation(() => {
      state.chart.notes = state.chart.notes.filter((n) => !state.selectedIds.has(n.id));
      state.selectedIds.clear();
      return true;
    });
    showToast(`已删除 ${count} 个音符`, "info");
  }

  function copySelectedNotes() {
    const selected = state.chart.notes.filter((n) => state.selectedIds.has(n.id));
    if (selected.length === 0) {
      showToast("请先选中需要复制的音符", "warn");
      return;
    }
    const baseTime = selected[0].timeMs;
    state.clipboard = selected.map((n) => ({
      lane: n.lane,
      slot: n.slot === 1 ? 1 : 0,
      type: n.type,
      offsetMs: n.timeMs - baseTime,
      durationMs: n.type === "hold" ? n.durationMs : 0
    }));
    showToast(`已复制 ${selected.length} 个音符`, "info");
  }

  function pasteClipboardAtPlayhead() {
    if (state.clipboard.length === 0) {
      showToast("剪贴板为空，请先复制音符", "warn");
      return;
    }
    const anchorMs = state.snapEnabled ? snapTimeMs(state.currentTimeMs, true) : Math.round(state.currentTimeMs);
    const createdIds = [];
    commitMutation(() => {
      for (const item of state.clipboard) {
        const timeMs = Math.round(clampNumber(anchorMs + item.offsetMs, 0, state.totalDurationMs, 0));
        const id = uid("n");
        createdIds.push(id);
        state.chart.notes.push({
          id,
          lane: item.lane,
          slot: item.slot === 1 ? 1 : 0,
          type: item.type,
          timeMs,
          durationMs: item.type === "hold" ? Math.max(MIN_HOLD_DURATION_MS, item.durationMs) : 0
        });
      }
      state.selectedIds = new Set(createdIds);
      return true;
    });
    showToast(`已粘贴 ${createdIds.length} 个音符至当前播放头`, "success");
  }

  function mirrorSelectedNotes() {
    if (state.selectedIds.size === 0) {
      showToast("请先选中要翻转的音符", "warn");
      return;
    }
    commitMutation(() => {
      for (const n of state.chart.notes) {
        if (state.selectedIds.has(n.id)) {
          n.lane = n.lane === "upper" ? "lower" : "upper";
        }
      }
      return true;
    });
    showToast("已将选中音符上下轨镜像翻转", "info");
  }

  function snapSelectedNotes() {
    if (state.selectedIds.size === 0) return;
    commitMutation(() => {
      for (const n of state.chart.notes) {
        if (!state.selectedIds.has(n.id)) continue;
        const origEnd = n.timeMs + n.durationMs;
        n.timeMs = snapTimeMs(n.timeMs, true);
        if (n.type === "hold") {
          const snappedEnd = snapTimeMs(origEnd, true);
          n.durationMs = Math.max(MIN_HOLD_DURATION_MS, snappedEnd - n.timeMs);
        }
      }
      return true;
    });
    showToast("已将选中音符对齐至当前节拍网格", "info");
  }


  function addBpmChangeAtPlayhead() {
    const timeMs = Math.round(clampNumber(state.currentTimeMs, 0, Math.min(3600000, state.totalDurationMs), 0));
    const currentChanges = state.chart.bpmChanges || [];
    if (currentChanges.length >= MAX_BPM_CHANGES) {
      return;
    }
    if (currentChanges.some((c) => c.timeMs === timeMs)) {
      showToast("该时间点已存在变速节点", "warn");
      return;
    }
    const seg = getTempoSegmentAt(getTempoSegments(), timeMs);
    const bpm = Number(clampNumber(seg?.bpm ?? state.chart.bpm, MIN_BPM, MAX_BPM, 120).toFixed(2));
    commitMutation(() => {
      state.chart.bpmChanges = deepCloneBpmChanges([...currentChanges, { timeMs, bpm }]);
      return true;
    });
    showToast(`已在 ${formatTimeMs(timeMs)} 添加 ${bpm} BPM 变速节点`, "success");
  }

  function updateBpmChange(index, patch) {
    const currentChanges = deepCloneBpmChanges(state.chart.bpmChanges);
    const target = currentChanges[index];
    if (!target) return false;

    const nextTimeMs =
      patch.timeMs !== undefined
        ? Math.round(clampNumber(patch.timeMs, 0, 3600000, target.timeMs))
        : target.timeMs;
    const nextBpm =
      patch.bpm !== undefined
        ? Number(clampNumber(patch.bpm, MIN_BPM, MAX_BPM, target.bpm).toFixed(2))
        : target.bpm;

    if (nextTimeMs === target.timeMs && nextBpm === target.bpm) {
      syncBpmChangesList();
      return false;
    }
    if (
      patch.timeMs !== undefined &&
      currentChanges.some((c, i) => i !== index && c.timeMs === nextTimeMs)
    ) {
      showToast("该时间点已存在变速节点", "warn");
      syncBpmChangesList();
      return false;
    }

    commitMutation(() => {
      const nextList = deepCloneBpmChanges(state.chart.bpmChanges);
      if (!nextList[index]) return false;
      nextList[index].timeMs = nextTimeMs;
      nextList[index].bpm = nextBpm;
      state.chart.bpmChanges = deepCloneBpmChanges(nextList);
      return true;
    });
    return true;
  }

  function deleteBpmChange(index) {
    const currentChanges = state.chart.bpmChanges || [];
    if (index < 0 || index >= currentChanges.length) return;
    commitMutation(() => {
      const nextList = deepCloneBpmChanges(state.chart.bpmChanges);
      nextList.splice(index, 1);
      state.chart.bpmChanges = nextList;
      return true;
    });
    showToast("已删除变速节点", "info");
  }

  function autoFixConflicts() {
    if (state.conflictIds.size === 0) return;
    let fixedCount = 0;
    commitMutation(() => {
      sortNotesInPlace(state.chart.notes);
      for (const n of state.chart.notes) {
        if (n.slot === 1 && n.type === "hold") { n.slot = 0; fixedCount++; }
      }
      for (const lane of ["upper", "lower"]) for (const slot of [0, 1]) {
        const channel = state.chart.notes.filter((n) => n.lane === lane && (n.slot ?? 0) === slot).sort((a,b)=>a.timeMs-b.timeMs);
        let prev = null;
        for (const n of channel) {
          if (n.type === "hold" && n.durationMs < MIN_HOLD_DURATION_MS) { n.durationMs = MIN_HOLD_DURATION_MS; fixedCount++; }
          const prevEnd = prev ? (prev.type === "hold" ? prev.timeMs + prev.durationMs : prev.timeMs) : -Infinity;
          if (n.timeMs < prevEnd + MIN_SAME_LANE_GAP_MS) {
            if (prev && prev.type === "hold" && n.timeMs - prev.timeMs >= MIN_HOLD_DURATION_MS + MIN_SAME_LANE_GAP_MS) {
              prev.durationMs = n.timeMs - prev.timeMs - MIN_SAME_LANE_GAP_MS;
            } else n.timeMs = Math.round(prevEnd + MIN_SAME_LANE_GAP_MS);
            fixedCount++;
          }
          prev = n;
        }
      }
      return fixedCount > 0;
    });
    showToast(fixedCount > 0 ? `已自动整理修正 ${fixedCount} 处冲突音符` : "当前无需修正", "success");
  }

  // ---------------------------------------------------------------------------
  // 轻点测速（Tap Tempo）
  // ---------------------------------------------------------------------------
  function handleTapTempo() {
    soundFx?.unlock?.();
    soundFx?.playMetronome?.(state.tapTempoTimes.length % 4 === 0);

    const now = performance.now();
    const list = state.tapTempoTimes;
    if (list.length > 0 && now - list[list.length - 1] > 2200) {
      list.length = 0;
    }
    list.push(now);
    if (list.length > 12) list.shift();

    if (list.length < 4) {
      state.suggestedBpm = null;
      els.tapTempoReadout.textContent = `已轻点 ${list.length} / 4 次…`;
      els.applyTapTempoBtn.disabled = true;
      return;
    }

    const intervals = [];
    for (let i = 1; i < list.length; i++) {
      intervals.push(list[i] - list[i - 1]);
    }
    const sorted = [...intervals].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const filtered = intervals.filter((d) => Math.abs(d - median) <= median * 0.28);
    const used = filtered.length >= 2 ? filtered : intervals;
    const avgMs = used.reduce((sum, v) => sum + v, 0) / used.length;
    const bpm = Number(clampNumber(60000 / avgMs, 30, 320, 120).toFixed(1));
    state.suggestedBpm = bpm;
    els.tapTempoReadout.textContent = `推荐：${bpm} BPM（${list.length} 拍）`;
    els.applyTapTempoBtn.disabled = false;
  }

  function resetTapTempo() {
    state.tapTempoTimes.length = 0;
    state.suggestedBpm = null;
    els.tapTempoReadout.textContent = "连点 4 次自动测算";
    els.applyTapTempoBtn.disabled = true;
  }

  function applyTapTempo() {
    if (!state.suggestedBpm) return;
    const bpm = Number(clampNumber(state.suggestedBpm, MIN_BPM, MAX_BPM, 120).toFixed(2));
    const seg = getTempoSegmentAt(getTempoSegments(), state.currentTimeMs);
    if (seg && !seg.isBase && seg.changeIndex >= 0) {
      commitMutation(() => {
        const nextChanges = deepCloneBpmChanges(state.chart.bpmChanges);
        if (!nextChanges[seg.changeIndex]) return false;
        nextChanges[seg.changeIndex].bpm = bpm;
        state.chart.bpmChanges = nextChanges;
        return true;
      });
      syncMetaInputs();
      showToast(`已将当前段落 BPM 更新为 ${bpm}`, "success");
      return;
    }

    commitMutation(() => {
      state.chart.bpm = bpm;
      return true;
    });
    syncMetaInputs();
    showToast(`已将谱面 BPM 更新为 ${bpm}`, "success");
  }

  // ---------------------------------------------------------------------------
  // 导出、导入、保存与断点试玩
  // ---------------------------------------------------------------------------
  function getDraftChart() {
    const notesCopy = sortNotesInPlace(deepCloneNotes(state.chart.notes));
    return {
      id: state.chart.id || undefined,
      songId: state.chart.songId || state.song?.id || "",
      name: sanitizeText(state.chart.name, 80, "Standard"),
      difficulty: VALID_DIFFICULTIES.includes(state.chart.difficulty) ? state.chart.difficulty : "custom",
      level: Math.round(clampNumber(state.chart.level, 1, 15, 5)),
      author: sanitizeText(state.chart.author, 60, "工作室创作者"),
      bpm: Number(clampNumber(state.chart.bpm, 30, 320, 120).toFixed(2)),
      offsetMs: Math.round(clampNumber(state.chart.offsetMs, -10000, 10000, 0)),
      noteSpeed: Number(clampNumber(state.chart.noteSpeed, 0.5, 2.5, 1.0).toFixed(2)),
      version: CHART_VERSION,
      notes: notesCopy,
      bpmChanges: deepCloneBpmChanges(state.chart.bpmChanges)
    };
  }

  async function saveChart() {
    flushOffsetWheelSession({ commit: true });
    if (state.saving) return false;
    const draft = getDraftChart();
    const noteCheck = validateNotes(draft.notes);
    if (!noteCheck.valid) {
      showToast("谱面存在重叠或异常音符，请先修正后再保存", "error");
      if (state.firstConflictTimeMs !== null) {
        seekTo(state.firstConflictTimeMs, { centerView: true });
      }
      return false;
    }
    const bpmCheck = validateBpmChanges(draft.bpmChanges);
    if (!bpmCheck.valid) {
      showToast("保存谱面失败，请稍后重试", "error");
      return false;
    }

    if (!callbacks.onSaveChart) {
      state.savedRevision = state.currentRevision;
      setDirty(false);
      showToast("谱面已保存", "success");
      return true;
    }

    state.saving = true;
    els.saveBtn.disabled = true;
    els.saveState.textContent = "保存中…";

    try {
      const result = await callbacks.onSaveChart(draft);
      const savedChart = result?.chart || result;
      if (savedChart && typeof savedChart === "object") {
        if (savedChart.id) state.chart.id = savedChart.id;
        if (savedChart.updatedAt) state.chart.updatedAt = savedChart.updatedAt;
      }
      state.savedRevision = state.currentRevision;
      setDirty(false);
      showToast("谱面已保存", "success");
      return true;
    } catch (err) {
      els.saveState.textContent = "保存失败";
      showToast(err?.message || "保存谱面失败，请稍后重试", "error");
      return false;
    } finally {
      state.saving = false;
      els.saveBtn.disabled = false;
    }
  }

  function handleExportChart() {
    const draft = getDraftChart();
    if (callbacks.onExportChart) {
      callbacks.onExportChart(state.chart.id, draft);
      return;
    }
    const payload = JSON.stringify(draft, null, 2);
    const blob = new Blob([payload], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeName = (draft.name || "chart").replace(/[\\/:*?"<>|]+/g, "_");
    a.href = url;
    a.download = `${safeName}.chart.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("已导出标准谱面文件", "success");
  }

  async function handleImportFile(file) {
    if (!file) return;
    if (callbacks.onImportChart) {
      try {
        const res = await callbacks.onImportChart(file);
        const imported = res?.chart || (res && Array.isArray(res.notes) ? res : null);
        if (imported) {
          const isPersistedNewChart = Boolean(imported.id);
          applyImportedChartData(imported, {
            syncId: isPersistedNewChart,
            markDirty: !isPersistedNewChart
          });
          showToast("谱面导入成功", "success");
        }
      } catch (err) {
        showToast(err?.message || "导入谱面失败，请检查文件格式", "error");
      }
      return;
    }

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const rawChart = parsed?.chart && typeof parsed.chart === "object" ? parsed.chart : parsed;
      if (!rawChart || !Array.isArray(rawChart.notes)) {
        throw new Error("文件内容不符合标准谱面结构");
      }
      const check = validateNotes(rawChart.notes);
      if (!check.valid) {
        throw new Error(check.errors[0] || "谱面音符校验未通过");
      }
      const bpmCheck = validateBpmChanges(rawChart.bpmChanges);
      if (!bpmCheck.valid) {
        throw new Error("文件内容不符合标准谱面结构");
      }
      applyImportedChartData(rawChart, { syncId: false, markDirty: true });
      showToast(`已导入谱面（共 ${check.notes.length} 个音符）`, "success");
    } catch (err) {
      showToast(err?.message || "无法读取谱面文件，请确认文件完整有效", "error");
    }
  }

  function applyImportedChartData(rawChart, { syncId = false, markDirty = true } = {}) {
    const check = validateNotes(rawChart.notes || []);
    const bpmCheck = validateBpmChanges(rawChart.bpmChanges);
    const nextBpmChanges = bpmCheck.valid ? deepCloneBpmChanges(bpmCheck.bpmChanges) : [];
    if (syncId && rawChart.id) {
      flushOffsetWheelSession({ commit: false });
      state.chart.id = rawChart.id;
      if (rawChart.songId) state.chart.songId = rawChart.songId;
      if (rawChart.createdAt) state.chart.createdAt = rawChart.createdAt;
      if (rawChart.updatedAt) state.chart.updatedAt = rawChart.updatedAt;
      state.undoStack.length = 0;
      state.redoStack.length = 0;
      state.currentRevision = state.nextRevisionId++;
      state.savedRevision = state.currentRevision;

      if (rawChart.name) state.chart.name = sanitizeText(rawChart.name, 80, state.chart.name);
      if (VALID_DIFFICULTIES.includes(rawChart.difficulty)) state.chart.difficulty = rawChart.difficulty;
      if (rawChart.level !== undefined) state.chart.level = Math.round(clampNumber(rawChart.level, 1, 15, state.chart.level));
      if (rawChart.author) state.chart.author = sanitizeText(rawChart.author, 60, state.chart.author);
      if (Number.isFinite(Number(rawChart.bpm))) state.chart.bpm = clampNumber(rawChart.bpm, 30, 320, state.chart.bpm);
      if (Number.isFinite(Number(rawChart.offsetMs))) state.chart.offsetMs = Math.round(clampNumber(rawChart.offsetMs, -10000, 10000, 0));
      if (Number.isFinite(Number(rawChart.noteSpeed))) state.chart.noteSpeed = Number(clampNumber(rawChart.noteSpeed, 0.5, 2.5, 1.0).toFixed(2));
      state.chart.notes = deepCloneNotes(check.notes);
      state.chart.bpmChanges = nextBpmChanges;
      state.selectedIds.clear();
      recomputeDerivedState();
      syncMetaInputs();
      syncNoteInspector();
      setDirty(false);
      updateHistoryButtons();
      state.needsRedraw = true;
      return;
    }

    commitMutation(
      () => {
        if (rawChart.name) state.chart.name = sanitizeText(rawChart.name, 80, state.chart.name);
        if (VALID_DIFFICULTIES.includes(rawChart.difficulty)) state.chart.difficulty = rawChart.difficulty;
        if (rawChart.level !== undefined) state.chart.level = Math.round(clampNumber(rawChart.level, 1, 15, state.chart.level));
        if (rawChart.author) state.chart.author = sanitizeText(rawChart.author, 60, state.chart.author);
        if (Number.isFinite(Number(rawChart.bpm))) state.chart.bpm = clampNumber(rawChart.bpm, 30, 320, state.chart.bpm);
        if (Number.isFinite(Number(rawChart.offsetMs))) state.chart.offsetMs = Math.round(clampNumber(rawChart.offsetMs, -10000, 10000, 0));
        if (Number.isFinite(Number(rawChart.noteSpeed))) state.chart.noteSpeed = Number(clampNumber(rawChart.noteSpeed, 0.5, 2.5, 1.0).toFixed(2));
        state.chart.notes = deepCloneNotes(check.notes);
        state.chart.bpmChanges = nextBpmChanges;
        state.selectedIds.clear();
        return true;
      },
      { markDirty }
    );
    syncMetaInputs();
  }

  function handlePlaytestFrom() {
    flushOffsetWheelSession({ commit: true });
    pause();
    const draft = getDraftChart();
    if (!callbacks.onPlaytestFrom) {
      showToast("当前模式暂未连接试玩舞台", "warn");
      return;
    }
    callbacks.onPlaytestFrom(draft, Math.round(state.currentTimeMs));
  }

  function requestClose() {
    flushOffsetWheelSession({ commit: true });
    pause();
    if (!state.dirty) {
      callbacks.onClose?.();
      return;
    }
    els.leaveModal.hidden = false;
  }

  // ---------------------------------------------------------------------------
  // 主 Canvas 与总览 Canvas 高 DPI 渲染
  // ---------------------------------------------------------------------------
  function getTargetDpr() {
    return Math.min(2, window.devicePixelRatio || 1);
  }

  function syncCanvasSize() {
    const dpr = getTargetDpr();
    state.canvasDpr = dpr;

    const stageRect = els.canvasStage.getBoundingClientRect();
    const mw = Math.max(320, Math.floor(stageRect.width));
    const mh = Math.max(220, Math.floor(stageRect.height));
    const targetMainW = Math.max(1, Math.round(mw * dpr));
    const targetMainH = Math.max(1, Math.round(mh * dpr));
    if (
      mw !== state.mainWidth ||
      mh !== state.mainHeight ||
      els.mainCanvas.width !== targetMainW ||
      els.mainCanvas.height !== targetMainH
    ) {
      state.mainWidth = mw;
      state.mainHeight = mh;
      els.mainCanvas.width = targetMainW;
      els.mainCanvas.height = targetMainH;
      els.mainCanvas.style.width = `${mw}px`;
      els.mainCanvas.style.height = `${mh}px`;
    }

    const ovRect = els.overviewWrap.getBoundingClientRect();
    const ow = Math.max(320, Math.floor(ovRect.width));
    const oh = Math.max(44, Math.floor(ovRect.height));
    const targetOvW = Math.max(1, Math.round(ow * dpr));
    const targetOvH = Math.max(1, Math.round(oh * dpr));
    if (
      ow !== state.overviewWidth ||
      oh !== state.overviewHeight ||
      els.overviewCanvas.width !== targetOvW ||
      els.overviewCanvas.height !== targetOvH
    ) {
      state.overviewWidth = ow;
      state.overviewHeight = oh;
      els.overviewCanvas.width = targetOvW;
      els.overviewCanvas.height = targetOvH;
      els.overviewCanvas.style.width = `${ow}px`;
      els.overviewCanvas.style.height = `${oh}px`;
    }

    state.viewStartMs = clampViewStart(state.viewStartMs);
    if (state.mixerOpen) {
      positionMixerPopover();
    }
    state.needsRedraw = true;
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  function drawDualChordBeam(ctx, xUp, yUp, xDown, yDown, { ghost = false } = {}) {
    ctx.save();
    if (ghost) ctx.globalAlpha = 0.6;

    // 深色暗底描边
    ctx.strokeStyle = "rgba(24, 15, 40, 0.65)";
    ctx.lineWidth = 8.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(xUp, yUp);
    ctx.lineTo(xDown, yDown);
    ctx.stroke();

    // 外层辉金光晕
    ctx.strokeStyle = "rgba(255, 207, 102, 0.42)";
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.moveTo(xUp, yUp);
    ctx.lineTo(xDown, yDown);
    ctx.stroke();

    // 核心辉金共振光柱
    const grad = ctx.createLinearGradient(xUp, yUp, xDown, yDown);
    grad.addColorStop(0, "#ffad5c");
    grad.addColorStop(0.25, "#ffe78a");
    grad.addColorStop(0.5, "#ffffff");
    grad.addColorStop(0.75, "#ffe78a");
    grad.addColorStop(1, "#5ff5ea");

    ctx.shadowColor = "rgba(255, 226, 122, 0.85)";
    ctx.shadowBlur = ghost ? 5 : 10;
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(xUp, yUp);
    ctx.lineTo(xDown, yDown);
    ctx.stroke();

    // 中点八芒星徽
    const mx = (xUp + xDown) * 0.5;
    const my = (yUp + yDown) * 0.5;
    ctx.shadowBlur = 0;

    ctx.beginPath();
    ctx.arc(mx, my, 8.5, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(26, 16, 43, 0.78)";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(mx, my, 6.8, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255, 229, 140, 0.92)";
    ctx.lineWidth = 1.3;
    ctx.stroke();

    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 4;
      const r = i % 2 === 0 ? 7.5 : 4.6;
      const sx = mx + Math.sin(angle) * r;
      const sy = my - Math.cos(angle) * r;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
      const midAngle = angle + Math.PI / 8;
      ctx.lineTo(mx + Math.sin(midAngle) * 2.2, my - Math.cos(midAngle) * 2.2);
    }
    ctx.closePath();
    ctx.fillStyle = "#fffce0";
    ctx.strokeStyle = "#ffb84d";
    ctx.lineWidth = 0.9;
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  function drawUpperCrystal(ctx, x, y, radius, { selected = false, dual = false, ghost = false, conflict = false } = {}) {
    ctx.save();
    ctx.translate(x, y);
    if (ghost) ctx.globalAlpha = 0.45;

    if (dual) {
      // 双押深色对比底环
      ctx.beginPath();
      ctx.arc(0, 0, radius + 6.5, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(29, 14, 41, 0.58)";
      ctx.fill();

      // 向下辉金星棘指向对轨搭档
      ctx.beginPath();
      ctx.moveTo(-4.5, radius + 2.5);
      ctx.lineTo(4.5, radius + 2.5);
      ctx.lineTo(0, radius + 10.5);
      ctx.closePath();
      ctx.fillStyle = "#ffe58c";
      ctx.strokeStyle = "#1d0e29";
      ctx.lineWidth = 1;
      ctx.fill();
      ctx.stroke();

      // 双层辉金冠环
      ctx.beginPath();
      ctx.arc(0, 0, radius + 5.8, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 224, 118, 0.94)";
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, radius + 3.4, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 248, 212, 0.85)";
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }

    // 外发光菱形棱晶
    ctx.shadowColor = "rgba(255, 126, 71, 0.72)";
    ctx.shadowBlur = ghost ? 4 : 12;

    const grad = ctx.createLinearGradient(-radius, -radius, radius, radius);
    grad.addColorStop(0, "#ffd06b");
    grad.addColorStop(0.55, "#ff7e47");
    grad.addColorStop(1, "#e84f2b");

    ctx.beginPath();
    ctx.moveTo(0, -radius);
    ctx.lineTo(radius, 0);
    ctx.lineTo(0, radius);
    ctx.lineTo(-radius, 0);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = "#fff3d6";
    ctx.stroke();

    // 内部棱面亮芯
    const inner = radius * 0.46;
    ctx.beginPath();
    ctx.moveTo(0, -inner);
    ctx.lineTo(inner, 0);
    ctx.lineTo(0, inner);
    ctx.lineTo(-inner, 0);
    ctx.closePath();
    ctx.fillStyle = "#fff8e8";
    ctx.fill();

    if (selected) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2.2;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(-radius - 5, -radius - 5, (radius + 5) * 2, (radius + 5) * 2);
      ctx.setLineDash([]);
    }

    if (conflict) {
      ctx.strokeStyle = "#ff3b5c";
      ctx.lineWidth = 2.6;
      ctx.strokeRect(-radius - 7, -radius - 7, (radius + 7) * 2, (radius + 7) * 2);
    }

    ctx.restore();
  }

  function drawLowerOrb(ctx, x, y, radius, { selected = false, dual = false, ghost = false, conflict = false } = {}) {
    ctx.save();
    ctx.translate(x, y);
    if (ghost) ctx.globalAlpha = 0.45;

    if (dual) {
      // 双押深色对比底环
      ctx.beginPath();
      ctx.arc(0, 0, radius + 6.5, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(8, 23, 41, 0.62)";
      ctx.fill();

      // 向上辉金星棘指向对轨搭档
      ctx.beginPath();
      ctx.moveTo(-4.5, -(radius + 2.5));
      ctx.lineTo(4.5, -(radius + 2.5));
      ctx.lineTo(0, -(radius + 10.5));
      ctx.closePath();
      ctx.fillStyle = "#ffe58c";
      ctx.strokeStyle = "#081729";
      ctx.lineWidth = 1;
      ctx.fill();
      ctx.stroke();

      // 双层辉金冠环
      ctx.beginPath();
      ctx.arc(0, 0, radius + 5.8, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 224, 118, 0.94)";
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, radius + 3.4, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 248, 212, 0.85)";
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }

    ctx.shadowColor = "rgba(46, 230, 214, 0.72)";
    ctx.shadowBlur = ghost ? 4 : 12;

    const grad = ctx.createRadialGradient(-radius * 0.25, -radius * 0.25, 2, 0, 0, radius);
    grad.addColorStop(0, "#e6fffb");
    grad.addColorStop(0.5, "#2ee6d6");
    grad.addColorStop(1, "#0ea7b5");

    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = "#d9fffb";
    ctx.stroke();

    // 内部晶圆双环亮核
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.5, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.22, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();

    if (selected) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2.2;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(-radius - 5, -radius - 5, (radius + 5) * 2, (radius + 5) * 2);
      ctx.setLineDash([]);
    }

    if (conflict) {
      ctx.strokeStyle = "#ff3b5c";
      ctx.lineWidth = 2.6;
      ctx.strokeRect(-radius - 7, -radius - 7, (radius + 7) * 2, (radius + 7) * 2);
    }

    ctx.restore();
  }

  function drawWingEmblem(ctx, x, y, lane, { selected = false, conflict = false, ghost = false } = {}) {
    const up = lane === "upper";
    const color = up ? "#ffb274" : "#72f1e6";
    ctx.save();
    ctx.translate(x, y);
    if (ghost) ctx.globalAlpha = 0.48;
    ctx.shadowColor = color;
    ctx.shadowBlur = ghost ? 4 : 10;
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(8, 0);
    ctx.lineTo(0, 8);
    ctx.lineTo(-8, 0);
    ctx.closePath();
    ctx.fillStyle = up ? "rgba(255, 126, 71, 0.92)" : "rgba(46, 230, 214, 0.92)";
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(255,255,255,0.95)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.beginPath();
    if (up) {
      ctx.moveTo(-3.5, -1); ctx.lineTo(3.5, -1); ctx.lineTo(0, 6.5);
    } else {
      ctx.moveTo(-3.5, 1); ctx.lineTo(3.5, 1); ctx.lineTo(0, -6.5);
    }
    ctx.closePath();
    ctx.fillStyle = "#fff";
    ctx.fill();
    if (selected || conflict) {
      ctx.strokeStyle = conflict ? "#ff3b5c" : "#ffffff";
      ctx.lineWidth = 2;
      ctx.setLineDash(selected ? [3, 2] : []);
      ctx.beginPath();
      ctx.arc(0, 0, 11, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  function drawHoldRibbon(ctx, x1, x2, y, lane, { selected = false, conflict = false, tailHover = false, ghost = false } = {}) {
    const ribbonH = 10;
    const width = Math.max(4, x2 - x1);
    ctx.save();
    if (ghost) ctx.globalAlpha = 0.45;

    const grad = ctx.createLinearGradient(x1, y, x2, y);
    if (lane === "upper") {
      grad.addColorStop(0, "rgba(255, 126, 71, 0.72)");
      grad.addColorStop(0.5, "rgba(255, 184, 96, 0.48)");
      grad.addColorStop(1, "rgba(255, 208, 107, 0.76)");
    } else {
      grad.addColorStop(0, "rgba(46, 230, 214, 0.72)");
      grad.addColorStop(0.5, "rgba(116, 245, 235, 0.44)");
      grad.addColorStop(1, "rgba(180, 255, 247, 0.76)");
    }

    drawRoundedRect(ctx, x1, y - ribbonH / 2, width, ribbonH, ribbonH / 2);
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.lineWidth = selected ? 2 : 1.25;
    ctx.strokeStyle = conflict
      ? "#ff3b5c"
      : selected
        ? "#ffffff"
        : lane === "upper"
          ? "rgba(255, 226, 166, 0.85)"
          : "rgba(196, 255, 249, 0.85)";
    ctx.stroke();

    // 居中流光亮芯线
    ctx.beginPath();
    ctx.moveTo(x1 + 8, y);
    ctx.lineTo(Math.max(x1 + 8, x2 - 6), y);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.65)";
    ctx.lineWidth = 2;
    ctx.stroke();

    // 尾端收束点与拖拽手柄
    const tailRadius = tailHover ? 8 : 6;
    ctx.beginPath();
    if (lane === "upper") {
      ctx.moveTo(x2, y - tailRadius);
      ctx.lineTo(x2 + tailRadius, y);
      ctx.lineTo(x2, y + tailRadius);
      ctx.lineTo(x2 - tailRadius, y);
      ctx.closePath();
    } else {
      ctx.arc(x2, y, tailRadius, 0, Math.PI * 2);
    }
    ctx.fillStyle = tailHover ? "#ffffff" : lane === "upper" ? "#ffd06b" : "#b4fff7";
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = lane === "upper" ? "#ff7e47" : "#119ca8";
    ctx.stroke();

    // 冲突框覆盖整条长按
    if (conflict) {
      ctx.strokeStyle = "#ff3b5c";
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 3]);
      ctx.strokeRect(x1 - 11, y - 12, width + 20, 24);
      ctx.setLineDash([]);
    }

    ctx.restore();
  }

  function drawWaveformLayer(ctx, g, visibleStartMs, visibleEndMs) {
    if (!state.waveform) return;
    const msPerPx = 1000 / state.pxPerSec;
    const levels = state.waveform.levels;
    let level = levels[0];
    if (msPerPx >= 45) level = levels[2];
    else if (msPerPx >= 12) level = levels[1];

    const { bucketMs, bucketCount, peaks, rms } = level;
    const startBucket = Math.max(0, Math.floor(visibleStartMs / bucketMs));
    const endBucket = Math.min(bucketCount - 1, Math.ceil(visibleEndMs / bucketMs));
    if (endBucket < startBucket) return;

    const maxAmp = g.laneHeight * 0.18;

    // 在上下双轨各自温和铺底波形，既美观又让两轨读拍对齐毫不费力
    const lanes = [
      { cy: laneSlotToY("upper", 1), peakFill: "rgba(255, 148, 92, 0.10)", rmsFill: "rgba(255, 196, 128, 0.12)" },
      { cy: laneSlotToY("upper", 0), peakFill: "rgba(255, 148, 92, 0.10)", rmsFill: "rgba(255, 196, 128, 0.12)" },
      { cy: laneSlotToY("lower", 0), peakFill: "rgba(46, 230, 214, 0.10)", rmsFill: "rgba(136, 248, 240, 0.12)" },
      { cy: laneSlotToY("lower", 1), peakFill: "rgba(46, 230, 214, 0.10)", rmsFill: "rgba(136, 248, 240, 0.12)" }
    ];

    const barWidth = Math.max(1.2, (bucketMs / 1000) * state.pxPerSec + 0.4);

    for (const laneCfg of lanes) {
      ctx.fillStyle = laneCfg.peakFill;
      for (let b = startBucket; b <= endBucket; b++) {
        const amp = peaks[b] * maxAmp;
        if (amp < 0.8) continue;
        const x = timeToX(b * bucketMs);
        ctx.fillRect(x, laneCfg.cy - amp, barWidth, amp * 2);
      }

      ctx.fillStyle = laneCfg.rmsFill;
      for (let b = startBucket; b <= endBucket; b++) {
        const amp = rms[b] * maxAmp;
        if (amp < 0.6) continue;
        const x = timeToX(b * bucketMs);
        ctx.fillRect(x, laneCfg.cy - amp, barWidth, amp * 2);
      }
    }
  }

  function drawBeatGridAndRuler(ctx, g, visibleStartMs, visibleEndMs) {
    const div = state.division;
    const offset = Number(state.chart.offsetMs) || 0;
    const segments = getTempoSegments();
    state.bpmFlagHotspots = [];

    // 标尺底板
    const rulerGrad = ctx.createLinearGradient(0, 0, 0, RULER_HEIGHT);
    rulerGrad.addColorStop(0, "rgba(20, 25, 50, 0.96)");
    rulerGrad.addColorStop(1, "rgba(13, 18, 38, 0.92)");
    ctx.fillStyle = rulerGrad;
    ctx.fillRect(LANE_GUTTER_WIDTH, 0, state.mainWidth - LANE_GUTTER_WIDTH, RULER_HEIGHT);

    ctx.save();
    ctx.beginPath();
    ctx.rect(LANE_GUTTER_WIDTH, 0, state.mainWidth - LANE_GUTTER_WIDTH, state.mainHeight);
    ctx.clip();

    let cumulativeMeasureOffset = 0;
    for (const seg of segments) {
      const beatMs = seg.beatMs;
      const stepMs = beatMs / div;
      const segAnchor = seg.anchorMs;
      const pxPerStep = (stepMs / 1000) * state.pxPerSec;
      const showSubSteps = pxPerStep >= 8;
      const showHalfSteps = (beatMs / 2 / 1000) * state.pxPerSec >= 10;

      const rangeStart = Math.max(seg.startMs, visibleStartMs - stepMs);
      const rangeEnd = Math.min(seg.endMs, visibleEndMs + stepMs);

      if (rangeEnd >= rangeStart) {
        const firstStepIdx = Math.floor((rangeStart - segAnchor) / stepMs) - 1;
        const lastStepIdx = Math.ceil((rangeEnd - segAnchor) / stepMs) + 1;

        for (let idx = firstStepIdx; idx <= lastStepIdx; idx++) {
          const t = segAnchor + idx * stepMs;
          if (t < -1) continue;
          if (t < seg.startMs - 0.5 || t >= seg.endMs - 0.5) continue;
          const x = Math.round(timeToX(t)) + 0.5;
          if (x < LANE_GUTTER_WIDTH - 2 || x > state.mainWidth + 2) continue;

          const modDiv = ((idx % div) + div) % div;
          const isBeat = modDiv === 0;
          const beatIndex = Math.round(idx / div);
          const isMeasure = isBeat && ((beatIndex % 4) + 4) % 4 === 0;

          if (isMeasure) {
            const measureNo = cumulativeMeasureOffset + Math.floor(beatIndex / 4) + 1;
            ctx.strokeStyle = "rgba(255, 224, 158, 0.42)";
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.moveTo(x, RULER_HEIGHT - 12);
            ctx.lineTo(x, state.mainHeight);
            ctx.stroke();

            // 小节号与时间刻度
            ctx.fillStyle = "#ffe0a3";
            ctx.font = "600 11px ui-monospace, SFMono-Regular, Menlo, monospace";
            ctx.fillText(`#${measureNo}`, x + 4, 13);

            ctx.fillStyle = "rgba(196, 211, 240, 0.72)";
            ctx.font = "500 10px ui-monospace, SFMono-Regular, Menlo, monospace";
            ctx.fillText(formatTimeMs(t, false), x + 4, 27);
          } else if (isBeat) {
            ctx.strokeStyle = "rgba(176, 198, 242, 0.24)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x, RULER_HEIGHT - 6);
            ctx.lineTo(x, state.mainHeight);
            ctx.stroke();
          } else {
            const isHalf = div % 2 === 0 && modDiv === div / 2;
            if (!showSubSteps && !(isHalf && showHalfSteps)) continue;

            let color = "rgba(138, 162, 214, 0.12)";
            if (isHalf) color = "rgba(46, 230, 214, 0.20)";
            else if (div % 3 === 0) color = "rgba(192, 132, 252, 0.18)";
            else if (div % 4 === 0 && modDiv % (div / 4) === 0) color = "rgba(255, 146, 92, 0.18)";

            ctx.strokeStyle = color;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x, RULER_HEIGHT);
            ctx.lineTo(x, state.mainHeight);
            ctx.stroke();
          }
        }
      }

      if (Number.isFinite(seg.endMs)) {
        const spanBeats = Math.max(0, (seg.endMs - segAnchor) / beatMs);
        cumulativeMeasureOffset += Math.max(1, Math.ceil(spanBeats / 4));
      }
    }

    // 多段变速节点纵贯虚线与标尺旗标
    for (const change of state.chart.bpmChanges || []) {
      const cx = Math.round(timeToX(change.timeMs)) + 0.5;
      if (cx < LANE_GUTTER_WIDTH - 60 || cx > state.mainWidth + 60) continue;

      if (cx >= LANE_GUTTER_WIDTH - 2 && cx <= state.mainWidth + 2) {
        ctx.save();
        ctx.strokeStyle = "rgba(255, 168, 92, 0.72)";
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(cx, RULER_HEIGHT);
        ctx.lineTo(cx, state.mainHeight);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      const flagLabel = `${change.bpm} BPM`;
      ctx.font = "700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace";
      const labelW = ctx.measureText(flagLabel).width;
      const pillW = Math.ceil(labelW + 14);
      const pillH = 18;
      const pillX = Math.round(cx + 3);
      const pillY = 4;

      if (pillX + pillW >= LANE_GUTTER_WIDTH && pillX <= state.mainWidth) {
        ctx.save();
        drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 6);
        ctx.fillStyle = "rgba(42, 24, 18, 0.92)";
        ctx.fill();
        ctx.strokeStyle = "rgba(255, 168, 92, 0.88)";
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = "#ffc785";
        ctx.fillText(flagLabel, pillX + 7, pillY + 12.5);
        ctx.restore();

        state.bpmFlagHotspots.push({
          x1: Math.max(LANE_GUTTER_WIDTH, pillX),
          y1: pillY,
          x2: Math.min(state.mainWidth, pillX + pillW),
          y2: pillY + pillH,
          timeMs: change.timeMs
        });
      }
    }

    // 标尺底部分割线
    ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(LANE_GUTTER_WIDTH, RULER_HEIGHT + 0.5);
    ctx.lineTo(state.mainWidth, RULER_HEIGHT + 0.5);
    ctx.stroke();

    // 拖动网格对齐高亮第一拍 / 实时偏移引导线与数值浮标
    if (state.offsetDragMode || state.interaction?.type === "drag-offset") {
      const anchorX = timeToX(offset);
      if (anchorX >= LANE_GUTTER_WIDTH - 2 && anchorX <= state.mainWidth + 2) {
        ctx.strokeStyle = "rgba(255, 208, 107, 0.92)";
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(anchorX, RULER_HEIGHT);
        ctx.lineTo(anchorX, state.mainHeight);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (state.interaction?.type === "drag-offset") {
        const badgeText = formatSignedOffsetLabel(state.chart.offsetMs);
        ctx.font = "700 12px ui-monospace, SFMono-Regular, Menlo, monospace";
        const textW = ctx.measureText(badgeText).width;
        const boxW = textW + 18;
        const boxH = 24;
        const rawBx = (state.interaction.curX ?? LANE_GUTTER_WIDTH + 40) + 12;
        const bx = clampNumber(rawBx, LANE_GUTTER_WIDTH + 8, state.mainWidth - boxW - 8, LANE_GUTTER_WIDTH + 8);
        const by = RULER_HEIGHT + 10;
        ctx.fillStyle = "rgba(18, 24, 48, 0.94)";
        drawRoundedRect(ctx, bx, by, boxW, boxH, 7);
        ctx.fill();
        ctx.strokeStyle = "rgba(255, 208, 107, 0.85)";
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.fillStyle = "#ffe27a";
        ctx.fillText(badgeText, bx + 9, by + 16);
      }
    }

    ctx.restore();
  }

  function drawLaneGutter(ctx, g) {
    ctx.save();
    // 左侧固定轨道标签底板
    ctx.fillStyle = "rgba(13, 18, 36, 0.96)";
    ctx.fillRect(0, 0, LANE_GUTTER_WIDTH, state.mainHeight);

    // 右侧竖分割线
    ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(LANE_GUTTER_WIDTH - 0.5, 0);
    ctx.lineTo(LANE_GUTTER_WIDTH - 0.5, state.mainHeight);
    ctx.stroke();

    // 左上角标尺标题
    ctx.fillStyle = "rgba(176, 194, 232, 0.72)";
    ctx.font = "600 10px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("时间轴", LANE_GUTTER_WIDTH / 2, 21);

    // 上轨徽标
    const upKeys = state.keyBindings.upper.map(formatKeyCodeLabel).join("/");
    ctx.fillStyle = "rgba(255, 205, 160, 0.62)";
    ctx.font = "500 8.5px system-ui, sans-serif";
    ctx.fillText("上翼", LANE_GUTTER_WIDTH / 2, g.trackTop + g.laneHeight * 0.14);
    drawUpperCrystal(ctx, LANE_GUTTER_WIDTH / 2, laneSlotToY("upper", 0) - 14, 7, {});
    ctx.fillStyle = "#ffc092";
    ctx.font = "600 11px system-ui, -apple-system, sans-serif";
    ctx.fillText("上轨", LANE_GUTTER_WIDTH / 2, g.trackTop + g.laneHeight * 0.44);
    ctx.fillStyle = "rgba(255, 198, 150, 0.72)";
    ctx.font = "500 9px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(upKeys, LANE_GUTTER_WIDTH / 2, g.trackTop + g.laneHeight * 0.57);
    ctx.fillStyle = "rgba(255, 205, 160, 0.62)";
    ctx.font = "500 8.5px system-ui, sans-serif";
    ctx.fillText("主轨", LANE_GUTTER_WIDTH / 2, g.trackTop + g.laneHeight * 0.91);

    // 中间轨道分隔线
    ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
    ctx.beginPath();
    ctx.moveTo(8, g.dividerY + 0.5);
    ctx.lineTo(LANE_GUTTER_WIDTH - 8, g.dividerY + 0.5);
    ctx.stroke();

    // 下轨徽标
    const downKeys = state.keyBindings.lower.map(formatKeyCodeLabel).join("/");
    ctx.fillStyle = "rgba(144, 245, 236, 0.62)";
    ctx.font = "500 8.5px system-ui, sans-serif";
    ctx.fillText("主轨", LANE_GUTTER_WIDTH / 2, g.dividerY + g.laneHeight * 0.14);
    drawLowerOrb(ctx, LANE_GUTTER_WIDTH / 2, laneSlotToY("lower", 0) - 14, 7, {});
    ctx.fillStyle = "#8df5ec";
    ctx.font = "600 11px system-ui, -apple-system, sans-serif";
    ctx.fillText("下轨", LANE_GUTTER_WIDTH / 2, g.dividerY + g.laneHeight * 0.44);
    ctx.fillStyle = "rgba(141, 245, 236, 0.72)";
    ctx.font = "500 9px ui-monospace, SFMono-Regular, Menlo, monospace";
    ctx.fillText(downKeys, LANE_GUTTER_WIDTH / 2, g.dividerY + g.laneHeight * 0.57);
    ctx.fillStyle = "rgba(144, 245, 236, 0.62)";
    ctx.font = "500 8.5px system-ui, sans-serif";
    ctx.fillText("下翼", LANE_GUTTER_WIDTH / 2, g.dividerY + g.laneHeight * 0.91);
    ctx.restore();
  }

  function renderMainCanvas() {
    const dpr = getTargetDpr();
    if (dpr !== state.canvasDpr) {
      syncCanvasSize();
    }
    const ctx = els.mainCanvas.getContext("2d");
    if (!ctx) return;

    const w = state.mainWidth;
    const h = state.mainHeight;
    ctx.save();
    ctx.setTransform(
      els.mainCanvas.width / Math.max(1, w),
      0,
      0,
      els.mainCanvas.height / Math.max(1, h),
      0,
      0
    );

    const g = getLaneGeometry();
    const visibleStartMs = state.viewStartMs;
    const visibleEndMs = state.viewStartMs + getVisibleDurationMs();

    // 1. 深空落日暮色双轨背景
    const bgGrad = ctx.createLinearGradient(0, g.trackTop, 0, h);
    bgGrad.addColorStop(0, "#171c36");
    bgGrad.addColorStop(0.49, "#1c1f3c");
    bgGrad.addColorStop(0.51, "#122138");
    bgGrad.addColorStop(1, "#0d182d");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // 上下轨轻微色温区分
    ctx.fillStyle = "rgba(255, 126, 71, 0.045)";
    ctx.fillRect(LANE_GUTTER_WIDTH, g.upperTop, w - LANE_GUTTER_WIDTH, g.laneHeight);
    ctx.fillStyle = "rgba(46, 230, 214, 0.04)";
    ctx.fillRect(LANE_GUTTER_WIDTH, g.lowerTop, w - LANE_GUTTER_WIDTH, g.laneHeight);

    // 轨道中心基准导轨线
    ctx.strokeStyle = "rgba(255, 160, 112, 0.16)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(LANE_GUTTER_WIDTH, Math.round(laneSlotToY("upper", 0)) + 0.5);
    ctx.lineTo(w, Math.round(laneSlotToY("upper", 0)) + 0.5);
    ctx.stroke();

    ctx.strokeStyle = "rgba(72, 232, 220, 0.16)";
    ctx.beginPath();
    ctx.moveTo(LANE_GUTTER_WIDTH, Math.round(laneSlotToY("lower", 0)) + 0.5);
    ctx.lineTo(w, Math.round(laneSlotToY("lower", 0)) + 0.5);
    ctx.stroke();

    // 每条主轨带内的子槽虚线分隔
    ctx.save();
    ctx.strokeStyle = "rgba(207, 220, 250, 0.24)";
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 5]);
    ctx.beginPath();
    ctx.moveTo(LANE_GUTTER_WIDTH, Math.round(g.trackTop + g.laneHeight * 0.5) + 0.5);
    ctx.lineTo(w, Math.round(g.trackTop + g.laneHeight * 0.5) + 0.5);
    ctx.moveTo(LANE_GUTTER_WIDTH, Math.round(g.dividerY + g.laneHeight * 0.5) + 0.5);
    ctx.lineTo(w, Math.round(g.dividerY + g.laneHeight * 0.5) + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // 上下轨中间分隔线
    ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(LANE_GUTTER_WIDTH, Math.round(g.dividerY) + 0.5);
    ctx.lineTo(w, Math.round(g.dividerY) + 0.5);
    ctx.stroke();

    // 2. 波形铺底
    ctx.save();
    ctx.beginPath();
    ctx.rect(LANE_GUTTER_WIDTH, g.trackTop, w - LANE_GUTTER_WIDTH, g.trackHeight);
    ctx.clip();
    drawWaveformLayer(ctx, g, visibleStartMs, visibleEndMs);
    ctx.restore();

    // 3. 标尺与节拍网格
    drawBeatGridAndRuler(ctx, g, visibleStartMs, visibleEndMs);

    // 4. 音符、双押星弦与实时交互层（裁剪在时间轴区内）
    ctx.save();
    ctx.beginPath();
    ctx.rect(LANE_GUTTER_WIDTH, g.trackTop, w - LANE_GUTTER_WIDTH, g.trackHeight);
    ctx.clip();

    // 4a. 双押辉金共振光柱连线
    for (const pair of state.dualPairs) {
      if (pair.timeMs < visibleStartMs - 100 || pair.timeMs > visibleEndMs + 100) continue;
      const xUp = timeToX(pair.upper.timeMs);
      const xDown = timeToX(pair.lower.timeMs);
      drawDualChordBeam(ctx, xUp, laneSlotToY("upper", pair.upper.slot ?? 0), xDown, laneSlotToY("lower", pair.lower.slot ?? 0));
    }

    // 同轨同拍的主轨与翼轨以细丝连接
    for (const lane of ["upper", "lower"]) {
      const primary = state.chart.notes.filter((n) => n.lane === lane && (n.slot ?? 0) === 0);
      const wing = state.chart.notes.filter((n) => n.lane === lane && n.slot === 1);
      for (const a of primary) for (const b of wing) {
        if (Math.abs(a.timeMs - b.timeMs) > DUAL_SYNC_WINDOW_MS) continue;
        const x1 = timeToX(a.timeMs), x2 = timeToX(b.timeMs);
        if (Math.min(x1, x2) < LANE_GUTTER_WIDTH || Math.max(x1, x2) > w) continue;
        ctx.strokeStyle = lane === "upper" ? "rgba(255, 160, 112, 0.62)" : "rgba(72, 232, 220, 0.62)";
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(x1, laneSlotToY(lane, 0));
        ctx.lineTo(x2, laneSlotToY(lane, 1));
        ctx.stroke();
      }
    }

    // 4b. 长按丝带（先画丝带再画音符头，层次分明）
    for (const note of state.chart.notes) {
      if (note.type !== "hold") continue;
      const endMs = note.timeMs + note.durationMs;
      if (endMs < visibleStartMs - 100 || note.timeMs > visibleEndMs + 100) continue;
      const x1 = timeToX(note.timeMs);
      const x2 = timeToX(endMs);
      const cy = laneSlotToY(note.lane, note.slot ?? 0);
      const isTailHover = state.hover?.hitNoteId === note.id && state.hover?.hitPart === "tail";
      drawHoldRibbon(ctx, x1, x2, cy, note.lane, {
        selected: state.selectedIds.has(note.id),
        conflict: state.conflictIds.has(note.id),
        tailHover: isTailHover
      });
    }

    // 4c. 所有音符头部光徽
    for (const note of state.chart.notes) {
      if (note.timeMs < visibleStartMs - 80 || note.timeMs > visibleEndMs + 80) continue;
      const x = timeToX(note.timeMs);
      const cy = laneSlotToY(note.lane, note.slot ?? 0);
      const style = {
        selected: state.selectedIds.has(note.id),
        dual: state.dualIds.has(note.id),
        conflict: state.conflictIds.has(note.id)
      };
      if ((note.slot ?? 0) === 1) {
        drawWingEmblem(ctx, x, cy, note.lane, style);
      } else if (note.lane === "upper") {
        drawUpperCrystal(ctx, x, cy, 11.5, style);
      } else {
        drawLowerOrb(ctx, x, cy, 11, style);
      }
    }

    // 4d. 正在拉绘的新长按预览
    if (state.interaction?.type === "create-hold") {
      const { lane, startMs, endMs } = state.interaction;
      const cy = laneSlotToY(lane, 0);
      const x1 = timeToX(startMs);
      const x2 = timeToX(Math.max(startMs + MIN_HOLD_DURATION_MS, endMs));
      drawHoldRibbon(ctx, x1, x2, cy, lane, { ghost: true });
      if (lane === "upper") drawUpperCrystal(ctx, x1, cy, 11.5, { ghost: true });
      else drawLowerOrb(ctx, x1, cy, 11, { ghost: true });

      const durText = `${Math.round(Math.max(MIN_HOLD_DURATION_MS, endMs - startMs))} ms`;
      ctx.fillStyle = "rgba(12, 16, 32, 0.88)";
      drawRoundedRect(ctx, x2 + 8, cy - 11, 58, 22, 6);
      ctx.fill();
      ctx.fillStyle = "#ffe0a3";
      ctx.font = "600 11px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText(durText, x2 + 14, cy + 4);
    }


    // 4e. 实时录谱按住中的动态预览
    for (const lane of ["upper", "lower"]) {
      const rec = state.liveHoldMap[lane];
      if (!rec) continue;
      const cy = laneSlotToY(lane, 0);
      const x1 = timeToX(rec.startMs);
      const x2 = timeToX(Math.max(rec.startMs, state.currentTimeMs));
      if (x2 - x1 > 4) {
        drawHoldRibbon(ctx, x1, x2, cy, lane, { selected: true });
      }
      if (lane === "upper") drawUpperCrystal(ctx, x1, cy, 12.5, { selected: true });
      else drawLowerOrb(ctx, x1, cy, 12, { selected: true });
    }

    // 4f. 悬停放置幽灵预览（单点 / 长按 / 双押 / 选择模式播放头吸附预视线）
    if (!state.interaction && state.hover && state.hover.lane && !state.hover.hitNoteId) {
      const gx = timeToX(state.hover.snappedTimeMs);
      if (state.tool === "tap" || state.tool === "hold") {
        const gy = laneSlotToY(state.hover.lane, state.tool === "hold" ? 0 : (state.hover.slot ?? 0));
        if (state.tool === "tap" && state.hover.slot === 1) drawWingEmblem(ctx, gx, gy, state.hover.lane, { ghost: true });
        else if (state.hover.lane === "upper") drawUpperCrystal(ctx, gx, gy, 9, { ghost: true });
        else drawLowerOrb(ctx, gx, gy, 9, { ghost: true });
      } else if (state.tool === "select" && !state.offsetDragMode) {
        ctx.save();
        ctx.strokeStyle = "rgba(255, 214, 128, 0.55)";
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(gx, g.trackTop);
        ctx.lineTo(gx, state.mainHeight);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = "rgba(255, 224, 150, 0.85)";
        ctx.beginPath();
        ctx.moveTo(gx, g.trackTop + 2);
        ctx.lineTo(gx + 5, g.trackTop + 7);
        ctx.lineTo(gx, g.trackTop + 12);
        ctx.lineTo(gx - 5, g.trackTop + 7);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    // 4g. 框选矩形（基于时间轴毫秒，支持跨屏连续框选）
    if (state.interaction?.type === "marquee" && state.interaction.dragged) {
      const { startTimeMs, curTimeMs, startY, curY } = state.interaction;
      const sx = timeToX(startTimeMs);
      const cx = timeToX(curTimeMs);
      const rx = Math.min(sx, cx);
      const ry = Math.min(startY, curY);
      const rw = Math.abs(cx - sx);
      const rh = Math.abs(curY - startY);
      ctx.fillStyle = "rgba(46, 230, 214, 0.14)";
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = "rgba(130, 250, 240, 0.85)";
      ctx.lineWidth = 1.4;
      ctx.setLineDash([5, 3]);
      ctx.strokeRect(rx + 0.5, ry + 0.5, rw, rh);
      ctx.setLineDash([]);
    }

    ctx.restore();

    // 5. 播放头流光线与顶部菱形手柄
    const playX = timeToX(state.currentTimeMs);
    if (playX >= LANE_GUTTER_WIDTH - 1 && playX <= w + 1) {
      ctx.save();
      ctx.shadowColor = state.recordMode ? "rgba(255, 74, 108, 0.9)" : "rgba(255, 224, 148, 0.85)";
      ctx.shadowBlur = 10;
      ctx.strokeStyle = state.recordMode ? "#ff4f70" : "#ffe69e";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(playX, 0);
      ctx.lineTo(playX, h);
      ctx.stroke();

      // 标尺顶部播放头手柄
      ctx.fillStyle = state.recordMode ? "#ff4f70" : "#ffe69e";
      ctx.beginPath();
      ctx.moveTo(playX - 7, 2);
      ctx.lineTo(playX + 7, 2);
      ctx.lineTo(playX + 7, 10);
      ctx.lineTo(playX, 18);
      ctx.lineTo(playX - 7, 10);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 6. 左侧固定轨道标签栏（覆盖在最上层）
    drawLaneGutter(ctx, g);

    ctx.restore();
  }

  function renderOverviewCanvas() {
    const dpr = getTargetDpr();
    if (dpr !== state.canvasDpr) {
      syncCanvasSize();
    }
    const ctx = els.overviewCanvas.getContext("2d");
    if (!ctx) return;

    const w = state.overviewWidth;
    const h = state.overviewHeight;
    ctx.save();
    ctx.setTransform(
      els.overviewCanvas.width / Math.max(1, w),
      0,
      0,
      els.overviewCanvas.height / Math.max(1, h),
      0,
      0
    );

    const dur = Math.max(1, state.totalDurationMs);

    // 底色
    ctx.fillStyle = "#0e1529";
    ctx.fillRect(0, 0, w, h);

    // 1. 全曲缩略波形
    if (state.waveform?.overviewPeaks) {
      const peaks = state.waveform.overviewPeaks;
      const count = peaks.length;
      const stepW = w / count;
      const midY = h * 0.5;
      const maxH = h * 0.42;
      ctx.fillStyle = "rgba(130, 168, 228, 0.28)";
      for (let i = 0; i < count; i++) {
        const amp = peaks[i] * maxH;
        if (amp < 0.6) continue;
        ctx.fillRect(i * stepW, midY - amp, Math.max(1, stepW + 0.3), amp * 2);
      }
    }

    // 2. 全曲音符密度热力点
    const upperY = h * 0.26;
    const upperMainY = h * 0.39;
    const lowerMainY = h * 0.61;
    const lowerY = h * 0.74;
    for (const n of state.chart.notes) {
      const x = (n.timeMs / dur) * w;
      const y = n.lane === "upper" ? ((n.slot ?? 0) === 1 ? upperY : upperMainY) : ((n.slot ?? 0) === 1 ? lowerY : lowerMainY);
      const isConflict = state.conflictIds.has(n.id);
      const isDual = state.dualIds.has(n.id);

      if (n.type === "hold") {
        const x2 = ((n.timeMs + n.durationMs) / dur) * w;
        ctx.fillStyle = isConflict
          ? "rgba(255, 59, 92, 0.9)"
          : n.lane === "upper"
            ? "rgba(255, 138, 82, 0.72)"
            : "rgba(46, 230, 214, 0.72)";
        ctx.fillRect(x, y - 2, Math.max(2, x2 - x), 4);
      } else {
        ctx.fillStyle = isConflict
          ? "#ff3b5c"
          : isDual
            ? "#ffe27a"
            : n.lane === "upper"
              ? "#ff8b52"
              : "#2ee6d6";
        ctx.fillRect(x - 1, y - 2.5, 2.2, 5);
      }
    }

    // 3. 当前主视口窗口滑块
    const visibleMs = getVisibleDurationMs();
    const vx = (state.viewStartMs / dur) * w;
    const vw = Math.max(18, Math.min(w - vx, (visibleMs / dur) * w));

    ctx.fillStyle = "rgba(255, 255, 255, 0.11)";
    ctx.fillRect(vx, 2, vw, h - 4);
    ctx.strokeStyle = "rgba(255, 214, 138, 0.75)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(vx + 0.75, 2.75, vw - 1.5, h - 5.5);

    // 4. 总览播放头细线
    const px = (state.currentTimeMs / dur) * w;
    ctx.strokeStyle = state.recordMode ? "#ff4f70" : "#ffe69e";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();

    ctx.restore();
  }

  function applyActiveDragAtPointer(inter, pointerX, pointerY) {
    const clampedX = clampNumber(pointerX, LANE_GUTTER_WIDTH, state.mainWidth, LANE_GUTTER_WIDTH);
    const rawTime = xToTime(clampedX);

    if (inter.type === "scrub") {
      seekTo(rawTime, { preserveView: true });
      return;
    }

    if (inter.type === "resize-tail") {
      const note = state.chart.notes.find((n) => n.id === inter.noteId);
      if (!note) return;
      const targetEnd = snapTimeMs(rawTime);
      const nextDur = Math.max(MIN_HOLD_DURATION_MS, Math.round(targetEnd - note.timeMs));
      if (nextDur !== note.durationMs) {
        note.durationMs = nextDur;
        inter.changed = true;
        recomputeDerivedState();
        syncNoteInspector();
        state.needsRedraw = true;
      }
      return;
    }

    if (inter.type === "move-notes") {
      if (!inter.moved) return;
      const rawDeltaMs = rawTime - inter.startRawTimeMs;
      const targetAnchorMs = snapTimeMs(inter.anchorOrigTimeMs + rawDeltaMs);
      const minDeltaMs = -inter.minOrigTime;
      const maxDeltaMs = Math.max(minDeltaMs, state.totalDurationMs - inter.maxOrigTime);
      const appliedDeltaMs = Math.round(
        clampNumber(targetAnchorMs - inter.anchorOrigTimeMs, minDeltaMs, maxDeltaMs, 0)
      );
      const targetLaneSlot = yToLaneSlot(pointerY);
      const targetLane = targetLaneSlot?.lane || null;
      const flipLane = Boolean(targetLane && targetLane !== inter.anchorOrigLane);

      for (const n of state.chart.notes) {
        const orig = inter.origins.get(n.id);
        if (!orig) continue;
        n.timeMs = Math.round(orig.timeMs + appliedDeltaMs);
        if (inter.origins.size === 1 && targetLaneSlot) {
          n.lane = targetLaneSlot.lane;
          n.slot = n.type === "hold" ? 0 : targetLaneSlot.slot;
        } else if (inter.allTaps) {
          const shiftedSlot = yToLaneSlot(laneSlotToY(orig.lane, orig.slot) + pointerY - inter.startY);
          if (shiftedSlot) {
            n.lane = shiftedSlot.lane;
            n.slot = shiftedSlot.slot;
          }
        } else {
          if (targetLaneSlot && targetLaneSlot.lane !== inter.anchorOrigLane) {
            n.lane = orig.lane === "upper" ? "lower" : "upper";
          } else {
            n.lane = orig.lane;
          }
          n.slot = n.type === "hold" ? 0 : (targetLaneSlot?.slot ?? orig.slot ?? 0);
        }
      }

      recomputeDerivedState();
      syncNoteInspector();
      state.needsRedraw = true;
      return;
    }

    if (inter.type === "create-hold") {
      const targetEnd = snapTimeMs(rawTime);
      const target = yToLaneSlot(pointerY);
      if (target) inter.lane = target.lane;
      inter.endMs = Math.max(inter.startMs + MIN_HOLD_DURATION_MS, targetEnd);
      state.needsRedraw = true;
      return;
    }


    if (inter.type === "marquee") {
      inter.curTimeMs = clampNumber(rawTime, 0, state.totalDurationMs, 0);
      inter.curY = pointerY;
      if (!inter.dragged) return;

      const minTimeMs = Math.min(inter.startTimeMs, inter.curTimeMs);
      const maxTimeMs = Math.max(inter.startTimeMs, inter.curTimeMs);
      const minY = Math.min(inter.startY, inter.curY);
      const maxY = Math.max(inter.startY, inter.curY);
      const g = getLaneGeometry();

      const nextSet = new Set(inter.baseSelection);
      for (const n of state.chart.notes) {
        const ny = laneSlotToY(n.lane, n.slot ?? 0);
        if (ny < minY - 12 || ny > maxY + 12) continue;
        const nStart = n.timeMs;
        const nEnd = n.type === "hold" ? n.timeMs + n.durationMs : n.timeMs;
        if (nEnd >= minTimeMs && nStart <= maxTimeMs) {
          nextSet.add(n.id);
        }
      }
      state.selectedIds = nextSet;
      syncNoteInspector();
      state.needsRedraw = true;
    }
  }

  function tickAutoScroll(nowPerfMs) {
    const dtSec = state.lastAutoScrollPerfMs > 0
      ? clampNumber((nowPerfMs - state.lastAutoScrollPerfMs) / 1000, 0.001, 0.05, 0.016)
      : 0.016;
    state.lastAutoScrollPerfMs = nowPerfMs;

    const inter = state.interaction;
    if (!inter) return;

    const eligible =
      inter.type === "scrub" ||
      inter.type === "create-hold" ||
      inter.type === "resize-tail" ||
      (inter.type === "marquee" && (inter.dragged || Math.hypot((inter.pointerX ?? inter.startX) - inter.startX, (inter.pointerY ?? inter.startY) - inter.startY) > 5)) ||
      (inter.type === "move-notes" && inter.moved);

    if (!eligible || typeof inter.pointerX !== "number") return;

    const rightEdge = state.mainWidth - EDGE_ZONE_PX;
    const leftEdge = LANE_GUTTER_WIDTH + EDGE_ZONE_PX;
    const overRight = inter.pointerX - rightEdge;
    const overLeft = leftEdge - inter.pointerX;

    let dir = 0;
    let over = 0;
    if (overRight > 0) {
      dir = 1;
      over = overRight;
    } else if (overLeft > 0) {
      dir = -1;
      over = overLeft;
    }

    if (dir === 0 || over <= 0) return;

    if (inter.type === "marquee" && !inter.dragged) {
      inter.dragged = true;
      if (!inter.ctrlOrMeta) {
        state.selectedIds.clear();
        inter.baseSelection = new Set();
        syncNoteInspector();
      }
    }

    const t = clampNumber(over / 180, 0, 1, 0);
    const scrollPxPerSec = 90 + 470 * (t * t);
    const deltaMs = ((dir * scrollPxPerSec * dtSec) / state.pxPerSec) * 1000;
    const prevStart = state.viewStartMs;
    const nextStart = clampViewStart(prevStart + deltaMs);
    if (nextStart === prevStart) return;

    state.autoFollow = false;
    state.viewStartMs = nextStart;
    applyActiveDragAtPointer(inter, inter.pointerX, inter.pointerY ?? 0);
    state.needsRedraw = true;
  }

  function animationLoop(nowPerfMs) {
    if (state.destroyed) return;
    if (getTargetDpr() !== state.canvasDpr) {
      syncCanvasSize();
    }
    tickPlayback(nowPerfMs);
    tickAutoScroll(nowPerfMs);
    if (state.needsRedraw) {
      renderMainCanvas();
      renderOverviewCanvas();
      state.needsRedraw = false;
    }
    rafId = requestAnimationFrame(animationLoop);
  }

  // ---------------------------------------------------------------------------
  // Canvas 指针交互（铺面 / 拖拽 / 框选 / 缩放 / 标尺擦洗）
  // ---------------------------------------------------------------------------
  function getCanvasLocalPoint(canvas, event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top
    };
  }

  function updateCanvasCursor(hover) {
    if (state.interaction?.type === "scrub") {
      els.mainCanvas.style.cursor = "ew-resize";
      return;
    }
    if (state.interaction?.type === "drag-offset") {
      els.mainCanvas.style.cursor = "ew-resize";
      return;
    }
    if (state.interaction?.type === "resize-tail") {
      els.mainCanvas.style.cursor = "ew-resize";
      return;
    }
    if (state.interaction?.type === "move-notes") {
      els.mainCanvas.style.cursor = "grabbing";
      return;
    }
    if (!hover || hover.x < LANE_GUTTER_WIDTH) {
      els.mainCanvas.style.cursor = "default";
      return;
    }
    if (state.offsetDragMode) {
      els.mainCanvas.style.cursor = "ew-resize";
      return;
    }
    if (hover.y < RULER_HEIGHT) {
      const hitFlag = state.bpmFlagHotspots.some(
        (spot) => hover.x >= spot.x1 && hover.x <= spot.x2 && hover.y >= spot.y1 && hover.y <= spot.y2
      );
      els.mainCanvas.style.cursor = hitFlag ? "pointer" : "ew-resize";
      return;
    }
    if (hover.hitPart === "tail") {
      els.mainCanvas.style.cursor = "ew-resize";
      return;
    }
    if (hover.hitNoteId) {
      els.mainCanvas.style.cursor = "grab";
      return;
    }
    els.mainCanvas.style.cursor = state.tool === "select" ? "crosshair" : "pointer";
  }

  function startOffsetDragInteraction(pointerId, pt) {
    flushOffsetWheelSession({ commit: true });
    state.interaction = {
      type: "drag-offset",
      pointerId,
      startX: pt.x,
      curX: pt.x,
      pointerX: pt.x,
      pointerY: pt.y,
      origOffsetMs: state.chart.offsetMs,
      origNotes: deepCloneNotes(state.chart.notes),
      origBpmChanges: deepCloneBpmChanges(state.chart.bpmChanges),
      preSnapshot: captureSnapshot(),
      shiftNotes: state.shiftNotesWithOffset
    };
    updateCanvasCursor(state.hover);
    state.needsRedraw = true;
  }

  function handleMainPointerDown(event) {
    if (event.button === 2) return; // 右键在 contextmenu 处理
    if (event.button !== 0) return;

    root.focus({ preventScroll: true });
    soundFx?.unlock?.();

    const pt = getCanvasLocalPoint(els.mainCanvas, event);
    if (pt.x < LANE_GUTTER_WIDTH) return;

    els.mainCanvas.setPointerCapture?.(event.pointerId);

    // 0. 网格拖动对齐模式（拖动任意时间轴区域）或 Alt + 拖动顶部标尺
    if (state.offsetDragMode || (pt.y < RULER_HEIGHT && event.altKey)) {
      startOffsetDragInteraction(event.pointerId, pt);
      return;
    }

    // 1. 顶部标尺区域：先检查是否点击了变速旗标（倒序匹配最上层），否则定位播放头并支持平滑拖动擦洗
    if (pt.y < RULER_HEIGHT) {
      let hitFlag = null;
      for (let i = state.bpmFlagHotspots.length - 1; i >= 0; i--) {
        const spot = state.bpmFlagHotspots[i];
        if (pt.x >= spot.x1 && pt.x <= spot.x2 && pt.y >= spot.y1 && pt.y <= spot.y2) {
          hitFlag = spot;
          break;
        }
      }
      if (hitFlag) {
        state.autoFollow = false;
        seekTo(hitFlag.timeMs, { centerView: false, preserveView: true });
        return;
      }

      const origTimeMs = state.currentTimeMs;
      const origViewStartMs = state.viewStartMs;
      state.autoFollow = false;
      const clampedX = clampNumber(pt.x, LANE_GUTTER_WIDTH, state.mainWidth, LANE_GUTTER_WIDTH);
      seekTo(xToTime(clampedX), { preserveView: true });
      state.interaction = {
        type: "scrub",
        pointerId: event.pointerId,
        pointerX: pt.x,
        pointerY: pt.y,
        origTimeMs,
        origViewStartMs
      };
      updateCanvasCursor(state.hover);
      return;
    }

    const hit = hitTestNote(pt.x, pt.y);
    const laneSlot = yToLaneSlot(pt.y);
    const lane = laneSlot?.lane || null;
    const rawTimeMs = xToTime(pt.x);

    // 2. 命中长按音符尾端手柄（任意工具下皆可直接缩放时长）
    if (hit && hit.part === "tail") {
      state.selectedIds = new Set([hit.note.id]);
      syncNoteInspector();
      state.interaction = {
        type: "resize-tail",
        pointerId: event.pointerId,
        noteId: hit.note.id,
        pointerX: pt.x,
        pointerY: pt.y,
        preSnapshot: captureSnapshot(),
        changed: false
      };
      updateCanvasCursor(state.hover);
      state.needsRedraw = true;
      return;
    }

    // 3. 命中已有音符（选中 + 准备拖拽平移/换轨）
    if (hit) {
      const clickedId = hit.note.id;
      const multiKey = event.ctrlKey || event.metaKey;
      if (multiKey) {
        if (state.selectedIds.has(clickedId)) state.selectedIds.delete(clickedId);
        else state.selectedIds.add(clickedId);
      } else if (!state.selectedIds.has(clickedId)) {
        state.selectedIds = new Set([clickedId]);
      }
      syncNoteInspector();

      const origins = new Map();
      let minOrigTime = Infinity;
      let maxOrigTime = -Infinity;
      for (const n of state.chart.notes) {
        if (state.selectedIds.has(n.id)) {
          origins.set(n.id, { timeMs: n.timeMs, lane: n.lane, slot: n.slot ?? 0, durationMs: n.type === "hold" ? n.durationMs : 0 });
          if (n.timeMs < minOrigTime) minOrigTime = n.timeMs;
          const endTime = n.type === "hold" ? n.timeMs + n.durationMs : n.timeMs;
          if (endTime > maxOrigTime) maxOrigTime = endTime;
        }
      }
      state.interaction = {
        type: "move-notes",
        pointerId: event.pointerId,
        anchorId: clickedId,
        anchorOrigTimeMs: hit.note.timeMs,
        anchorOrigLane: hit.note.lane,
        startX: pt.x,
        startY: pt.y,
        pointerX: pt.x,
        pointerY: pt.y,
        startRawTimeMs: rawTimeMs,
        origins,
        allTaps: Array.from(state.selectedIds).every((id) => state.chart.notes.find((n) => n.id === id)?.type === "tap"),
        minOrigTime,
        maxOrigTime,
        preSnapshot: captureSnapshot(),
        moved: false
      };
      updateCanvasCursor(state.hover);
      state.needsRedraw = true;
      return;
    }

    // 4. 点击空白处：按当前工具执行
    if (!lane) return;

    if (state.tool === "tap") {
      const snappedTime = snapTimeMs(rawTimeMs);
      const id = uid("n");
      commitMutation(() => {
        state.chart.notes.push({
          id,
          lane,
          slot: laneSlot?.slot ?? 0,
          type: "tap",
          timeMs: snappedTime,
          durationMs: 0
        });
        state.selectedIds = new Set([id]);
        return true;
      });
      if (state.hitSoundEnabled) {
        soundFx?.playHit?.(lane, "perfect", state.dualIds.has(id));
      }
      return;
    }

    if (state.tool === "hold") {
      const startMs = snapTimeMs(rawTimeMs);
      state.interaction = {
        type: "create-hold",
        pointerId: event.pointerId,
        lane,
        startMs,
        endMs: startMs + Math.max(MIN_HOLD_DURATION_MS, Math.round(getStepMsAt(startMs))),
        pointerX: pt.x,
        pointerY: pt.y
      };
      state.needsRedraw = true;
      return;
    }


    // 选择工具：轻点吸附播放头，拖动超过阈值进入跨屏框选
    state.interaction = {
      type: "marquee",
      pointerId: event.pointerId,
      startX: pt.x,
      startY: pt.y,
      curY: pt.y,
      pointerX: pt.x,
      pointerY: pt.y,
      startTimeMs: clampNumber(rawTimeMs, 0, state.totalDurationMs, 0),
      curTimeMs: clampNumber(rawTimeMs, 0, state.totalDurationMs, 0),
      ctrlOrMeta: Boolean(event.ctrlKey || event.metaKey),
      dragged: false,
      baseSelection: new Set(state.selectedIds)
    };
    state.needsRedraw = true;
  }

  function handleMainPointerMove(event) {
    const pt = getCanvasLocalPoint(els.mainCanvas, event);
    const rawTime = xToTime(pt.x);
    const snapped = snapTimeMs(rawTime);
    const laneSlot = yToLaneSlot(pt.y);
    const lane = laneSlot?.lane || null;

    if (pt.x >= LANE_GUTTER_WIDTH) {
      els.cursorBadge.textContent = `光标 ${formatTimeMs(Math.max(0, rawTime))}`;
    }

    const inter = state.interaction;
    if (!inter) {
      const hit = hitTestNote(pt.x, pt.y);
      state.hover = {
        x: pt.x,
        y: pt.y,
        timeMs: rawTime,
        snappedTimeMs: snapped,
        lane,
        slot: laneSlot?.slot ?? 0,
        hitNoteId: hit?.note.id || null,
        hitPart: hit?.part || null
      };
      updateCanvasCursor(state.hover);
      state.needsRedraw = true;
      return;
    }

    inter.pointerX = pt.x;
    inter.pointerY = pt.y;

    if (inter.type === "scrub") {
      applyActiveDragAtPointer(inter, pt.x, pt.y);
      return;
    }

    if (inter.type === "drag-offset") {
      inter.curX = pt.x;
      const deltaMs = Math.round(((pt.x - inter.startX) / state.pxPerSec) * 1000);
      const nextOffset = Math.round(clampNumber(inter.origOffsetMs + deltaMs, -10000, 10000, 0));
      const appliedDelta = nextOffset - inter.origOffsetMs;
      state.chart.offsetMs = nextOffset;
      if (inter.shiftNotes) {
        shiftNotesAndBpmChanges(inter.origNotes, inter.origBpmChanges, appliedDelta);
      }
      recomputeDerivedState();
      syncMetaInputs();
      syncNoteInspector();
      state.needsRedraw = true;
      return;
    }

    if (inter.type === "resize-tail") {
      applyActiveDragAtPointer(inter, pt.x, pt.y);
      return;
    }

    if (inter.type === "move-notes") {
      const dx = pt.x - inter.startX;
      const dy = pt.y - inter.startY;
      if (!inter.moved && Math.hypot(dx, dy) < 4) return;
      inter.moved = true;
      applyActiveDragAtPointer(inter, pt.x, pt.y);
      return;
    }

    if (inter.type === "create-hold") {
      applyActiveDragAtPointer(inter, pt.x, pt.y);
      return;
    }


    if (inter.type === "marquee") {
      if (!inter.dragged && Math.hypot(pt.x - inter.startX, pt.y - inter.startY) > 5) {
        inter.dragged = true;
        if (!inter.ctrlOrMeta) {
          state.selectedIds.clear();
          inter.baseSelection = new Set();
          syncNoteInspector();
        }
      }
      applyActiveDragAtPointer(inter, pt.x, pt.y);
    }
  }

  function handleMainPointerUp(event) {
    const inter = state.interaction;
    if (!inter) return;
    state.interaction = null;
    try {
      els.mainCanvas.releasePointerCapture?.(event.pointerId);
    } catch {
      // 忽略释放异常
    }

    if (inter.type === "resize-tail" && inter.changed) {
      pushUndoSnapshot(inter.preSnapshot);
      setDirty(state.currentRevision !== state.savedRevision);
    } else if (inter.type === "drag-offset") {
      if (state.chart.offsetMs !== inter.origOffsetMs) {
        sortNotesInPlace(state.chart.notes);
        pushUndoSnapshot(inter.preSnapshot);
        recomputeDerivedState();
        syncMetaInputs();
        syncNoteInspector();
        setDirty(state.currentRevision !== state.savedRevision);
      }
    } else if (inter.type === "move-notes" && inter.moved) {
      sortNotesInPlace(state.chart.notes);
      pushUndoSnapshot(inter.preSnapshot);
      recomputeDerivedState();
      syncNoteInspector();
      setDirty(state.currentRevision !== state.savedRevision);
    } else if (inter.type === "create-hold") {
      const durationMs = Math.max(MIN_HOLD_DURATION_MS, Math.round(inter.endMs - inter.startMs));
      const id = uid("h");
      commitMutation(() => {
        state.chart.notes.push({
          id,
          lane: inter.lane,
          slot: 0,
          type: "hold",
          timeMs: inter.startMs,
          durationMs
        });
        state.selectedIds = new Set([id]);
        return true;
      });
      if (state.hitSoundEnabled) {
        soundFx?.playHit?.(inter.lane, "perfect", state.dualIds.has(id));
      }

    } else if (inter.type === "marquee" && !inter.dragged) {
      if (!inter.ctrlOrMeta) {
        state.selectedIds.clear();
        syncNoteInspector();
      }
      state.autoFollow = false;
      seekTo(snapTimeMs(inter.startTimeMs), { preserveView: true });
    }

    updateCanvasCursor(state.hover);
    state.needsRedraw = true;
  }

  function cancelActiveInteraction(event) {
    const inter = state.interaction;
    if (!inter) return;
    state.interaction = null;

    const pointerId = event?.pointerId ?? inter.pointerId;
    if (pointerId !== undefined) {
      try {
        els.mainCanvas.releasePointerCapture?.(pointerId);
      } catch {
        // 忽略释放异常
      }
    }

    if (
      (inter.type === "move-notes" || inter.type === "resize-tail" || inter.type === "drag-offset") &&
      inter.preSnapshot
    ) {
      restoreSnapshot(inter.preSnapshot);
    } else if (inter.type === "scrub") {
      if (Number.isFinite(inter.origViewStartMs)) {
        state.viewStartMs = clampViewStart(inter.origViewStartMs);
      }
      if (Number.isFinite(inter.origTimeMs)) {
        seekTo(inter.origTimeMs, { preserveView: true });
      }
    } else if (inter.type === "marquee" && inter.baseSelection) {
      state.selectedIds = new Set(inter.baseSelection);
      syncNoteInspector();
    }

    updateCanvasCursor(state.hover);
    state.needsRedraw = true;
  }

  function handleMainContextMenu(event) {
    event.preventDefault();
    const pt = getCanvasLocalPoint(els.mainCanvas, event);
    const hit = hitTestNote(pt.x, pt.y);
    if (!hit) return;

    const targetId = hit.note.id;
    commitMutation(() => {
      state.chart.notes = state.chart.notes.filter((n) => n.id !== targetId);
      state.selectedIds.delete(targetId);
      return true;
    });
  }

  function handleMainWheel(event) {
    event.preventDefault();
    const pt = getCanvasLocalPoint(els.mainCanvas, event);

    if (event.ctrlKey || event.metaKey) {
      // 围绕鼠标位置缩放
      const anchorTimeMs = xToTime(Math.max(LANE_GUTTER_WIDTH, pt.x));
      const factor = event.deltaY < 0 ? 1.14 : 1 / 1.14;
      const nextPx = Math.round(clampNumber(state.pxPerSec * factor, MIN_PX_PER_SEC, MAX_PX_PER_SEC, DEFAULT_PX_PER_SEC));
      if (nextPx !== state.pxPerSec) {
        state.pxPerSec = nextPx;
        els.zoomSlider.value = String(nextPx);
        els.zoomReadout.textContent = formatZoomPercent(nextPx);
        const offsetPx = Math.max(0, pt.x - LANE_GUTTER_WIDTH);
        state.viewStartMs = clampViewStart(anchorTimeMs - (offsetPx / nextPx) * 1000);
        state.needsRedraw = true;
      }
      return;
    }

    // 水平滚动时间轴
    const deltaPx = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    const deltaMs = (deltaPx / state.pxPerSec) * 1000 * 1.15;
    state.autoFollow = false;
    state.viewStartMs = clampViewStart(state.viewStartMs + deltaMs);
    state.needsRedraw = true;
  }

  // ---------------------------------------------------------------------------
  // 底部迷你总览条交互
  // ---------------------------------------------------------------------------
  function applyOverviewPointer(event, isInitialClick = false) {
    const pt = getCanvasLocalPoint(els.overviewCanvas, event);
    const ratio = clampNumber(pt.x / Math.max(1, state.overviewWidth), 0, 1, 0);
    const visibleMs = getVisibleDurationMs();
    const dur = state.totalDurationMs;

    if (isInitialClick) {
      const vxRatio = state.viewStartMs / dur;
      const vwRatio = visibleMs / dur;
      if (ratio >= vxRatio && ratio <= vxRatio + vwRatio) {
        state.overviewDragOffsetRatio = ratio - vxRatio;
      } else {
        state.overviewDragOffsetRatio = vwRatio * 0.5;
        state.autoFollow = false;
        state.viewStartMs = clampViewStart((ratio - state.overviewDragOffsetRatio) * dur);
        state.needsRedraw = true;
      }
      return;
    }

    state.autoFollow = false;
    state.viewStartMs = clampViewStart((ratio - state.overviewDragOffsetRatio) * dur);
    state.needsRedraw = true;
  }

  function handleOverviewPointerDown(event) {
    if (event.button !== 0) return;
    els.overviewCanvas.setPointerCapture?.(event.pointerId);
    state.overviewDragging = true;
    applyOverviewPointer(event, true);
  }

  function handleOverviewPointerMove(event) {
    if (!state.overviewDragging) return;
    applyOverviewPointer(event, false);
  }

  function handleOverviewPointerUp(event) {
    if (!state.overviewDragging) return;
    state.overviewDragging = false;
    try {
      els.overviewCanvas.releasePointerCapture?.(event.pointerId);
    } catch {
      // 忽略
    }
  }

  // ---------------------------------------------------------------------------
  // 键盘快捷键与实时录谱模式
  // ---------------------------------------------------------------------------
  function isEditableElement(target) {
    if (!target || !(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
  }

  function isEditorVisible() {
    if (!root.isConnected) return false;
    const style = window.getComputedStyle(root);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = root.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function setTool(tool) {
    if (!["tap", "hold", "select"].includes(tool)) return;
    state.tool = tool;
    root.querySelectorAll("[data-tool]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.tool === tool);
    });
    updateCanvasCursor(state.hover);
    state.needsRedraw = true;
  }

  function isRecentPrimaryNote(lane, timeMs) {
    return state.chart.notes.some((note) => {
      if (note.lane !== lane || (note.slot ?? 0) !== 0) return false;
      const noteEndMs = note.timeMs + (note.type === "hold" ? note.durationMs : 0);
      return timeMs >= note.timeMs - MIN_SAME_LANE_GAP_MS &&
        timeMs <= noteEndMs + MIN_SAME_LANE_GAP_MS;
    });
  }

  function setRecordMode(enabled) {
    const next = Boolean(enabled);
    if (!next && (state.liveHoldMap.upper || state.liveHoldMap.lower)) {
      finalizeActiveLiveNotes();
    }
    state.recordMode = next;
    els.recordBtn.classList.toggle("is-active", next);
    els.recordBtn.setAttribute("aria-pressed", String(next));
    els.recordSnapBtn.hidden = !next;
    els.recordBanner.hidden = !next;
    state.needsRedraw = true;
  }

  function areShortcutsSuspended() {
    if (state.shortcutsSuspended) return true;
    if (callbacks.isHostModalOpen && callbacks.isHostModalOpen()) return true;
    return false;
  }

  function handleKeyDown(event) {
    if (state.destroyed || !isEditorVisible()) return;
    if (areShortcutsSuspended()) return;
    const mod = event.ctrlKey || event.metaKey;
    const keyLower = (event.key || "").toLowerCase();

    // Ctrl+S 任何位置均可保存
    if (mod && keyLower === "s") {
      event.preventDefault();
      saveChart();
      return;
    }

    if (event.key === "Escape") {
      if (state.mixerOpen) {
        setMixerOpen(false);
        return;
      }
      if (!els.leaveModal.hidden) {
        els.leaveModal.hidden = true;
        return;
      }
      if (state.offsetDragMode) {
        setOffsetDragMode(false);
        return;
      }
    }

    if (isEditableElement(event.target)) return;

    // 实时录谱模式播放中：拦截上下轨快捷键落点
    if (state.recordMode && state.isPlaying && !mod && !event.altKey) {
      const matchedLane = keyEventMatchesList(event, state.keyBindings.upper)
        ? "upper"
        : keyEventMatchesList(event, state.keyBindings.lower)
          ? "lower"
          : null;
      if (matchedLane) {
        event.preventDefault();
        if (event.repeat) return;
        const rec = state.liveHoldMap[matchedLane];
        const timeMs = state.recordSnap ? snapTimeMs(state.currentTimeMs, true) : Math.round(state.currentTimeMs);
        const occupiedPrimary = isRecentPrimaryNote(matchedLane, timeMs);
        const occupiedWing = state.chart.notes.some((note) => note.lane === matchedLane && note.slot === 1 &&
          Math.abs(note.timeMs - timeMs) < MIN_SAME_LANE_GAP_MS);
        const secondPrimaryKey = Boolean(rec && event.code !== rec.code);
        if (secondPrimaryKey || occupiedPrimary) {
          if (occupiedWing) return;
          const id = uid("rec");
          commitMutation(() => {
            state.chart.notes.push({ id, lane: matchedLane, slot: 1, type: "tap", timeMs, durationMs: 0 });
            state.selectedIds = new Set([id]);
            return true;
          });
          state.liveWingTapCodes.add(event.code);
          soundFx?.unlock?.();
          soundFx?.playHit?.(matchedLane, "perfect", true);
        } else if (!rec) {
          state.liveHoldMap[matchedLane] = { startMs: state.currentTimeMs, code: event.code, slot: 0 };
          soundFx?.unlock?.();
          soundFx?.playHit?.(matchedLane, "perfect", false);
        }
        state.needsRedraw = true;
        return;
      }
    }

    if (event.code === "Space") {
      event.preventDefault();
      togglePlay();
      return;
    }

    if (mod && keyLower === "z" && !event.shiftKey) {
      event.preventDefault();
      undo();
      return;
    }
    if ((mod && keyLower === "y") || (mod && event.shiftKey && keyLower === "z")) {
      event.preventDefault();
      redo();
      return;
    }
    if (mod && keyLower === "c") {
      event.preventDefault();
      copySelectedNotes();
      return;
    }
    if (mod && keyLower === "v") {
      event.preventDefault();
      pasteClipboardAtPlayhead();
      return;
    }
    if (mod && keyLower === "a") {
      event.preventDefault();
      state.selectedIds = new Set(state.chart.notes.map((n) => n.id));
      syncNoteInspector();
      state.needsRedraw = true;
      return;
    }

    if (event.key === "Delete" || event.key === "Backspace") {
      if (state.selectedIds.size > 0) {
        event.preventDefault();
        deleteSelectedNotes();
      }
      return;
    }

    if (!mod && !event.altKey) {
      if (event.key === "1") {
        setTool("tap");
      } else if (event.key === "2") {
        setTool("hold");
      } else if (event.key === "3") {
        setTool("select");
      } else if (keyLower === "m") {
        event.preventDefault();
        mirrorSelectedNotes();
      } else if (keyLower === "r") {
        event.preventDefault();
        setRecordMode(!state.recordMode);
      } else if (event.key === "Home") {
        event.preventDefault();
        seekTo(0, { centerView: true });
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        const stepCount = (event.shiftKey ? state.division * 4 : 1) * (event.key === "ArrowRight" ? 1 : -1);
        const nextMs = stepTimeOnTempoGrid(state.currentTimeMs, stepCount, {
          bpm: state.chart.bpm,
          offsetMs: state.chart.offsetMs,
          bpmChanges: state.chart.bpmChanges,
          division: state.division,
          minMs: 0,
          maxMs: state.totalDurationMs
        });
        seekTo(nextMs);
      }
    }
  }

  function handleKeyUp(event) {
    if (state.liveWingTapCodes.delete(event.code)) return;
    if (state.destroyed || !state.recordMode) return;
    if (areShortcutsSuspended()) return;
    for (const lane of ["upper", "lower"]) {
      const rec = state.liveHoldMap[lane];
      if (!rec) continue;
      const matchesRelease = rec.code ? rec.code === event.code : keyEventMatchesList(event, state.keyBindings[lane]);
      if (matchesRelease) {
        state.liveHoldMap[lane] = null;
        const rawEnd = Math.max(rec.startMs, state.currentTimeMs);
        const rawDur = rawEnd - rec.startMs;
        const startTime = state.recordSnap ? snapTimeMs(rec.startMs, true) : Math.round(rec.startMs);
        const id = uid("rec");
        commitMutation(() => {
          if (rawDur >= MIN_HOLD_DURATION_MS) {
            const endTime = state.recordSnap ? snapTimeMs(rawEnd, true) : Math.round(rawEnd);
            const durationMs = Math.max(MIN_HOLD_DURATION_MS, Math.round(endTime - startTime));
            state.chart.notes.push({ id, lane, slot: 0, type: "hold", timeMs: startTime, durationMs });
          } else {
            state.chart.notes.push({ id, lane, slot: 0, type: "tap", timeMs: startTime, durationMs: 0 });
          }
          state.selectedIds = new Set([id]);
          return true;
        });
      }
    }
  }

  function handleWindowBlur() {
    if (state.destroyed) return;
    if (state.liveHoldMap.upper || state.liveHoldMap.lower) {
      finalizeActiveLiveNotes();
    }
    cancelActiveInteraction();
  }

  function handleAudioLoadedMetadata() {
    if (state.destroyed) return;
    state.audioReady = true;
    state.audioError = false;
    state.totalDurationMs = computeTotalDurationMs();

    // 同步挂起的播放头位置至刚加载完成的音频元素
    const audioDurMs = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration * 1000 : null;
    if (state.currentTimeMs > 0 && (audioDurMs === null || state.currentTimeMs < audioDurMs - 15)) {
      try {
        audioEl.currentTime = state.currentTimeMs / 1000;
      } catch {
        // 忽略同步异常
      }
    }

    updateTimeReadout();
    state.needsRedraw = true;
  }

  function handleAudioEnded() {
    if (state.destroyed) return;
    // 若谱面总时长超出音频本身，保持时钟继续前进到 totalDurationMs；否则正常停止
    if (state.isPlaying && state.currentTimeMs < state.totalDurationMs - 80) {
      return;
    }
    pause();
  }

  function handleAudioError() {
    if (state.destroyed || !audioEl.getAttribute("src")) return;
    state.audioError = true;
  }

  // ---------------------------------------------------------------------------
  // 界面控件事件绑定
  // ---------------------------------------------------------------------------
  function handleDocumentPointerDown(event) {
    if (state.destroyed || !state.mixerOpen) return;
    if (els.mixerWrap && !els.mixerWrap.contains(event.target)) {
      setMixerOpen(false);
    }
  }

  function bindUIEvents() {
    root.addEventListener("click", async (event) => {
      const offsetStepBtn = event.target.closest("[data-offset-step]");
      if (offsetStepBtn) {
        const step = Number(offsetStepBtn.dataset.offsetStep);
        if (Number.isFinite(step) && step !== 0) {
          applyOffsetChange(state.chart.offsetMs + step);
        }
        return;
      }

      const bpmJumpBtn = event.target.closest("[data-bpm-jump]");
      if (bpmJumpBtn) {
        const idx = Number(bpmJumpBtn.dataset.bpmJump);
        const item = state.chart.bpmChanges?.[idx];
        if (item) {
          state.autoFollow = false;
          seekTo(item.timeMs, { centerView: true });
        }
        return;
      }

      const bpmDelBtn = event.target.closest("[data-bpm-del]");
      if (bpmDelBtn) {
        const idx = Number(bpmDelBtn.dataset.bpmDel);
        if (Number.isInteger(idx)) {
          deleteBpmChange(idx);
        }
        return;
      }

      const toolBtn = event.target.closest("[data-tool]");
      if (toolBtn) {
        setTool(toolBtn.dataset.tool);
        return;
      }

      const laneBtn = event.target.closest("[data-note-lane]");
      if (laneBtn && state.selectedIds.size === 1) {
        const nextLane = laneBtn.dataset.noteLane;
        const id = Array.from(state.selectedIds)[0];
        commitMutation(() => {
          const note = state.chart.notes.find((n) => n.id === id);
          if (!note || note.lane === nextLane) return false;
          note.lane = nextLane;
          if (note.type === "hold") note.slot = 0;
          return true;
        });
        return;
      }

      const typeBtn = event.target.closest("[data-note-type]");
      if (typeBtn && state.selectedIds.size === 1) {
        const nextType = typeBtn.dataset.noteType;
        const id = Array.from(state.selectedIds)[0];
        commitMutation(() => {
          const note = state.chart.notes.find((n) => n.id === id);
          if (!note || note.type === nextType) return false;
          note.type = nextType;
          if (nextType === "hold") note.slot = 0;
          note.durationMs = nextType === "hold" ? Math.max(MIN_HOLD_DURATION_MS, Math.round(getStepMs())) : 0;
          return true;
        });
        return;
      }

      const modalBtn = event.target.closest("[data-modal]");
      if (modalBtn) {
        const act = modalBtn.dataset.modal;
        if (act === "cancel") {
          els.leaveModal.hidden = true;
        } else if (act === "discard") {
          els.leaveModal.hidden = true;
          setDirty(false);
          callbacks.onClose?.();
        } else if (act === "saveAndClose") {
          els.leaveModal.hidden = true;
          const ok = await saveChart();
          if (ok) callbacks.onClose?.();
        }
        return;
      }

      const actionBtn = event.target.closest("[data-action]");
      if (!actionBtn) return;
      const action = actionBtn.dataset.action;

      switch (action) {
        case "close":
          requestClose();
          break;
        case "save":
          saveChart();
          break;
        case "playtest":
          handlePlaytestFrom();
          break;
        case "openSettings":
          if (state.liveHoldMap.upper || state.liveHoldMap.lower) {
            finalizeActiveLiveNotes();
          }
          setMixerOpen(false);
          callbacks.onOpenSettings?.();
          break;
        case "toggleMixer":
          setMixerOpen(!state.mixerOpen);
          break;
        case "toggleOffsetDrag":
          setOffsetDragMode(!state.offsetDragMode, { notify: true });
          break;
        case "alignOffsetToPlayhead": {
          const beatMs = getBeatMs();
          const curMs = Math.round(state.currentTimeMs);
          const nextOffset = curMs <= 10000 ? curMs : Math.round(curMs % beatMs);
          applyOffsetChange(nextOffset);
          showToast(`已对齐至第一拍（偏移 ${formatSignedMsToast(nextOffset)}）`, "success");
          break;
        }
        case "alignOffsetToSelected": {
          if (state.selectedIds.size !== 1) {
            showToast("请先选中 1 个参照音符", "warn");
            break;
          }
          const selId = Array.from(state.selectedIds)[0];
          const refNote = state.chart.notes.find((n) => n.id === selId);
          if (!refNote) {
            showToast("请先选中 1 个参照音符", "warn");
            break;
          }
          const beatMs = getBeatMs();
          const refMs = Math.round(refNote.timeMs);
          const nextOffset = refMs <= 10000 ? refMs : Math.round(refMs % beatMs);
          applyOffsetChange(nextOffset, { shiftNotes: false });
          showToast(`已对齐至第一拍（偏移 ${formatSignedMsToast(nextOffset)}）`, "success");
          break;
        }
        case "undo":
          undo();
          break;
        case "redo":
          redo();
          break;
        case "export":
          handleExportChart();
          break;
        case "import":
          els.importFileInput.value = "";
          els.importFileInput.click();
          break;
        case "togglePanel":
          state.panelCollapsed = !state.panelCollapsed;
          els.inspector.classList.toggle("is-collapsed", state.panelCollapsed);
          els.panelToggleBtn.textContent = state.panelCollapsed ? "⟨ 属性面板" : "属性面板 ⟩";
          els.panelToggleBtn.setAttribute("aria-expanded", String(!state.panelCollapsed));
          requestAnimationFrame(() => syncCanvasSize());
          break;
        case "toggleSnap":
          state.snapEnabled = !state.snapEnabled;
          els.snapBtn.classList.toggle("is-active", state.snapEnabled);
          els.snapBtn.setAttribute("aria-pressed", String(state.snapEnabled));
          break;
        case "rewind":
          seekTo(0, { centerView: true });
          break;
        case "togglePlay":
          togglePlay();
          break;
        case "toggleMetronome":
          state.metronomeEnabled = !state.metronomeEnabled;
          els.metronomeBtn.classList.toggle("is-active", state.metronomeEnabled);
          els.metronomeBtn.setAttribute("aria-pressed", String(state.metronomeEnabled));
          if (state.metronomeEnabled) soundFx?.unlock?.();
          break;
        case "toggleHitSound":
          state.hitSoundEnabled = !state.hitSoundEnabled;
          els.hitSoundBtn.classList.toggle("is-active", state.hitSoundEnabled);
          els.hitSoundBtn.setAttribute("aria-pressed", String(state.hitSoundEnabled));
          if (state.hitSoundEnabled) soundFx?.unlock?.();
          break;
        case "toggleRecord":
          setRecordMode(!state.recordMode);
          break;
        case "toggleRecordSnap":
          state.recordSnap = !state.recordSnap;
          els.recordSnapBtn.classList.toggle("is-active", state.recordSnap);
          els.recordSnapBtn.setAttribute("aria-pressed", String(state.recordSnap));
          break;
        case "locateConflict":
          if (state.firstConflictTimeMs !== null) {
            seekTo(state.firstConflictTimeMs, { centerView: true });
          }
          break;
        case "autoFixConflicts":
          autoFixConflicts();
          break;
        case "tapTempo":
          handleTapTempo();
          break;
        case "applyTapTempo":
          applyTapTempo();
          break;
        case "resetTapTempo":
          resetTapTempo();
          break;
        case "addBpmChange":
          addBpmChangeAtPlayhead();
          break;
        case "syncSongMeta":
          if (callbacks.onSaveSongMeta && state.song?.id) {
            try {
              await callbacks.onSaveSongMeta({
                songId: state.song.id,
                bpm: state.chart.bpm,
                offsetMs: state.chart.offsetMs
              });
              showToast("已将 BPM 与偏移同步至曲目信息", "success");
            } catch (err) {
              showToast(err?.message || "同步曲目信息失败", "error");
            }
          }
          break;
        case "mirrorSelected":
          mirrorSelectedNotes();
          break;
        case "snapSelected":
          snapSelectedNotes();
          break;
        case "copySelected":
          copySelectedNotes();
          break;
        case "deleteSelected":
          deleteSelectedNotes();
          break;
      }
    });

    // 导入文件选择
    els.importFileInput.addEventListener("change", () => {
      const file = els.importFileInput.files?.[0];
      if (file) handleImportFile(file);
    });

    // 节拍细分
    els.divisionSelect.addEventListener("change", () => {
      const val = Number(els.divisionSelect.value);
      if (GRID_DIVISIONS.includes(val)) {
        state.division = val;
        state.needsRedraw = true;
      }
    });

    // 缩放滑块
    els.zoomSlider.addEventListener("input", () => {
      const centerMs = state.viewStartMs + getVisibleDurationMs() * 0.5;
      const nextPx = clampNumber(els.zoomSlider.value, MIN_PX_PER_SEC, MAX_PX_PER_SEC, DEFAULT_PX_PER_SEC);
      state.pxPerSec = nextPx;
      els.zoomReadout.textContent = formatZoomPercent(nextPx);
      state.viewStartMs = clampViewStart(centerMs - getVisibleDurationMs() * 0.5);
      state.needsRedraw = true;
    });

    // 倍速切换
    els.rateSelect.addEventListener("change", () => {
      const rate = clampNumber(els.rateSelect.value, 0.5, 1.5, 1.0);
      state.playbackRate = rate;
      audioEl.playbackRate = rate;
    });

    // 谱面元信息输入
    fieldInputs.name.addEventListener("change", () => {
      const next = sanitizeText(fieldInputs.name.value, 80, "Standard");
      commitMutation(() => {
        if (state.chart.name === next) return false;
        state.chart.name = next;
        return true;
      });
      syncMetaInputs();
    });

    fieldInputs.difficulty.addEventListener("change", () => {
      const next = VALID_DIFFICULTIES.includes(fieldInputs.difficulty.value) ? fieldInputs.difficulty.value : "custom";
      commitMutation(() => {
        if (state.chart.difficulty === next) return false;
        state.chart.difficulty = next;
        return true;
      });
      syncMetaInputs();
    });

    fieldInputs.level.addEventListener("change", () => {
      const next = Math.round(clampNumber(fieldInputs.level.value, 1, 15, state.chart.level));
      commitMutation(() => {
        if (state.chart.level === next) return false;
        state.chart.level = next;
        return true;
      });
      syncMetaInputs();
    });

    fieldInputs.author.addEventListener("change", () => {
      const next = sanitizeText(fieldInputs.author.value, 60, "工作室创作者");
      commitMutation(() => {
        if (state.chart.author === next) return false;
        state.chart.author = next;
        return true;
      });
      syncMetaInputs();
    });

    fieldInputs.noteSpeed.addEventListener("input", () => {
      const val = Number(clampNumber(fieldInputs.noteSpeed.value, 0.5, 2.5, 1.0).toFixed(2));
      els.speedReadout.textContent = `${val.toFixed(2)}x`;
    });

    fieldInputs.noteSpeed.addEventListener("change", () => {
      const next = Number(clampNumber(fieldInputs.noteSpeed.value, 0.5, 2.5, 1.0).toFixed(2));
      commitMutation(() => {
        if (state.chart.noteSpeed === next) return false;
        state.chart.noteSpeed = next;
        return true;
      });
      syncMetaInputs();
    });

    fieldInputs.bpm.addEventListener("change", () => {
      const next = Number(clampNumber(fieldInputs.bpm.value, 30, 320, state.chart.bpm).toFixed(2));
      commitMutation(() => {
        if (state.chart.bpm === next) return false;
        state.chart.bpm = next;
        return true;
      });
      syncMetaInputs();
    });

    fieldInputs.offsetMs.addEventListener("change", () => {
      const next = Math.round(clampNumber(fieldInputs.offsetMs.value, -10000, 10000, 0));
      applyOffsetChange(next);
    });

    fieldInputs.offsetMs.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        const dir = event.deltaY < 0 ? 1 : -1;
        const nextOffset = Math.round(
          clampNumber(state.chart.offsetMs + dir * step, -10000, 10000, 0)
        );
        if (nextOffset === state.chart.offsetMs) return;

        if (!state.offsetWheelSession) {
          state.offsetWheelSession = {
            preSnapshot: captureSnapshot(),
            origOffsetMs: state.chart.offsetMs,
            origNotes: deepCloneNotes(state.chart.notes),
            origBpmChanges: deepCloneBpmChanges(state.chart.bpmChanges),
            shiftNotes: state.shiftNotesWithOffset,
            timer: null
          };
        } else {
          clearTimeout(state.offsetWheelSession.timer);
        }

        const session = state.offsetWheelSession;
        const appliedDelta = nextOffset - session.origOffsetMs;
        state.chart.offsetMs = nextOffset;
        if (session.shiftNotes && (session.origNotes.length > 0 || session.origBpmChanges.length > 0)) {
          shiftNotesAndBpmChanges(session.origNotes, session.origBpmChanges, appliedDelta);
        }
        sortNotesInPlace(state.chart.notes);
        recomputeDerivedState();
        syncMetaInputs();
        syncNoteInspector();
        state.needsRedraw = true;

        session.timer = setTimeout(() => {
          if (state.offsetWheelSession !== session) return;
          flushOffsetWheelSession({ commit: true });
        }, 320);
      },
      { passive: false }
    );

    if (els.bpmChangesList) {
      els.bpmChangesList.addEventListener("pointerdown", (event) => {
        if (event.target.closest("[data-bpm-jump], [data-bpm-del]")) {
          event.preventDefault();
        }
      });
      els.bpmChangesList.addEventListener("mousedown", (event) => {
        if (event.target.closest("[data-bpm-jump], [data-bpm-del]")) {
          event.preventDefault();
        }
      });
      els.bpmChangesList.addEventListener("change", (event) => {
        const input = event.target.closest("[data-bpm-field]");
        if (!input) return;
        const index = Number(input.dataset.bpmIndex);
        const field = input.dataset.bpmField;
        if (!Number.isInteger(index)) return;
        const rawText = String(input.value ?? "").trim();
        const parsed = Number(rawText);
        if (rawText === "" || !Number.isFinite(parsed)) {
          syncBpmChangesList();
          state.needsRedraw = true;
          return;
        }
        if (field === "timeMs") {
          updateBpmChange(index, { timeMs: parsed });
        } else if (field === "bpm") {
          updateBpmChange(index, { bpm: parsed });
        }
      });
    }

    if (els.shiftNotesCheck) {
      els.shiftNotesCheck.addEventListener("change", () => {
        state.shiftNotesWithOffset = els.shiftNotesCheck.checked;
      });
    }

    // 混音浮层滑块联动
    const bindMixerSlider = (sliderEl, valEl, key, playPreview) => {
      if (!sliderEl) return;
      sliderEl.addEventListener("input", () => {
        const pct = Number(sliderEl.value);
        const val = clampNumber(pct / 100, 0, 1, state.volumes[key]);
        state.volumes[key] = val;
        if (valEl) valEl.textContent = `${pct}%`;
        if (key === "music") {
          applyAudioVolumeFromState();
        } else {
          soundFx?.setVolumes?.({ [key]: val });
        }
        callbacks.onVolumesChange?.({ [key]: val });
      });
      if (playPreview) {
        sliderEl.addEventListener("change", playPreview);
      }
    };

    bindMixerSlider(els.mixSfxSlider, els.mixSfxVal, "sfx", () => {
      soundFx?.unlock?.();
      soundFx?.playHit?.("upper", "perfect", false);
    });
    bindMixerSlider(els.mixMusicSlider, els.mixMusicVal, "music", null);
    bindMixerSlider(els.mixMetroSlider, els.mixMetroVal, "metronome", () => {
      soundFx?.unlock?.();
      soundFx?.playMetronome?.(true);
    });

    noteInputs.slot.addEventListener("change", () => {
      if (state.selectedIds.size !== 1) return;
      const id = Array.from(state.selectedIds)[0];
      const nextSlot = noteInputs.slot.value === "1" ? 1 : 0;
      commitMutation(() => {
        const note = state.chart.notes.find((n) => n.id === id);
        if (!note || note.type === "hold" || note.slot === nextSlot) return false;
        note.slot = nextSlot;
        return true;
      });
    });

    // 单音符精细数值编辑
    noteInputs.timeMs.addEventListener("change", () => {
      if (state.selectedIds.size !== 1) return;
      const id = Array.from(state.selectedIds)[0];
      const nextTime = Math.round(clampNumber(noteInputs.timeMs.value, 0, state.totalDurationMs, 0));
      commitMutation(() => {
        const note = state.chart.notes.find((n) => n.id === id);
        if (!note || note.timeMs === nextTime) return false;
        note.timeMs = nextTime;
        return true;
      });
    });

    noteInputs.durationMs.addEventListener("change", () => {
      if (state.selectedIds.size !== 1) return;
      const id = Array.from(state.selectedIds)[0];
      const nextDur = Math.round(clampNumber(noteInputs.durationMs.value, MIN_HOLD_DURATION_MS, 120000, MIN_HOLD_DURATION_MS));
      commitMutation(() => {
        const note = state.chart.notes.find((n) => n.id === id);
        if (!note || note.type !== "hold" || note.durationMs === nextDur) return false;
        note.durationMs = nextDur;
        return true;
      });
    });

    // 画布事件
    els.mainCanvas.addEventListener("pointerdown", handleMainPointerDown);
    els.mainCanvas.addEventListener("pointermove", handleMainPointerMove);
    els.mainCanvas.addEventListener("pointerup", handleMainPointerUp);
    els.mainCanvas.addEventListener("pointercancel", cancelActiveInteraction);
    els.mainCanvas.addEventListener("pointerleave", () => {
      if (!state.interaction) {
        state.hover = null;
        els.cursorBadge.textContent = "光标 --:--.-";
        state.needsRedraw = true;
      }
    });
    els.mainCanvas.addEventListener("contextmenu", handleMainContextMenu);
    els.mainCanvas.addEventListener("wheel", handleMainWheel, { passive: false });

    // 总览条事件
    els.overviewCanvas.addEventListener("pointerdown", handleOverviewPointerDown);
    els.overviewCanvas.addEventListener("pointermove", handleOverviewPointerMove);
    els.overviewCanvas.addEventListener("pointerup", handleOverviewPointerUp);
    els.overviewCanvas.addEventListener("pointercancel", handleOverviewPointerUp);

    // 音频元数据与结束事件（命名监听以便 destroy 完整卸载）
    audioEl.addEventListener("loadedmetadata", handleAudioLoadedMetadata);
    audioEl.addEventListener("ended", handleAudioEnded);
    audioEl.addEventListener("error", handleAudioError);

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleWindowBlur);
    document.addEventListener("pointerdown", handleDocumentPointerDown);
  }

  // ---------------------------------------------------------------------------
  // 生命周期与公开方法
  // ---------------------------------------------------------------------------
  function load({ song, chart } = {}) {
    pause();
    state.song = song ? { ...song } : null;

    const rawChart = chart || {};
    const checked = validateNotes(Array.isArray(rawChart.notes) ? rawChart.notes : []);
    const checkedBpm = validateBpmChanges(rawChart.bpmChanges);
    state.chart = {
      id: rawChart.id || "",
      songId: rawChart.songId || song?.id || "",
      name: sanitizeText(rawChart.name, 80, "Standard"),
      difficulty: VALID_DIFFICULTIES.includes(rawChart.difficulty) ? rawChart.difficulty : "normal",
      level: Math.round(clampNumber(rawChart.level, 1, 15, 5)),
      author: sanitizeText(rawChart.author, 60, "工作室创作者"),
      bpm: Number(clampNumber(rawChart.bpm ?? song?.bpm, 30, 320, 120).toFixed(2)),
      offsetMs: Math.round(clampNumber(rawChart.offsetMs ?? song?.offsetMs, -10000, 10000, 0)),
      noteSpeed: Number(clampNumber(rawChart.noteSpeed, 0.5, 2.5, 1.0).toFixed(2)),
      version: CHART_VERSION,
      notes: deepCloneNotes(checked.notes),
      bpmChanges: checkedBpm.valid ? deepCloneBpmChanges(checkedBpm.bpmChanges) : [],
      createdAt: rawChart.createdAt,
      updatedAt: rawChart.updatedAt
    };

    state.selectedIds.clear();
    state.undoStack.length = 0;
    state.redoStack.length = 0;
    state.currentRevision = 0;
    state.savedRevision = 0;
    state.nextRevisionId = 1;
    state.currentTimeMs = 0;
    state.prevTickTimeMs = 0;
    state.viewStartMs = 0;
    resetTapTempo();
    setRecordMode(false);
    setOffsetDragMode(false);
    setMixerOpen(false);
    flushOffsetWheelSession({ commit: false });
    applyAudioVolumeFromState();
    setDirty(false);
    updateHistoryButtons();
    recomputeDerivedState();
    syncMetaInputs();
    syncNoteInspector();
    syncKeyBindingHints();
    updateTimeReadout();
    syncCanvasSize();

    loadAudioAndWaveform(state.song?.audioUrl || "");
  }

  function setKeyBindings(bindings) {
    state.keyBindings = normalizeKeyBindings(bindings);
    syncKeyBindingHints();
  }

  function setShortcutsSuspended(suspended) {
    state.shortcutsSuspended = Boolean(suspended);
  }

  function destroy() {
    if (state.destroyed) return;
    pause();
    flushOffsetWheelSession({ commit: false });
    state.destroyed = true;
    cancelAnimationFrame(rafId);
    window.removeEventListener("keydown", handleKeyDown);
    window.removeEventListener("keyup", handleKeyUp);
    window.removeEventListener("blur", handleWindowBlur);
    document.removeEventListener("pointerdown", handleDocumentPointerDown);
    audioEl.removeEventListener("loadedmetadata", handleAudioLoadedMetadata);
    audioEl.removeEventListener("ended", handleAudioEnded);
    audioEl.removeEventListener("error", handleAudioError);
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    audioEl.pause();
    audioEl.removeAttribute("src");
    audioEl.load();
    if (decodeAudioCtx) {
      decodeAudioCtx.close().catch(() => {});
      decodeAudioCtx = null;
    }
    fallbackSfx?.destroy?.();
    containerEl.innerHTML = "";
  }

  // 启动绑定与渲染循环
  bindUIEvents();
  syncKeyBindingHints();
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => syncCanvasSize());
    resizeObserver.observe(els.canvasStage);
    resizeObserver.observe(els.overviewWrap);
  }
  syncCanvasSize();
  rafId = requestAnimationFrame(animationLoop);

  return {
    load,
    getDraftChart,
    setKeyBindings,
    setVolumes,
    setShortcutsSuspended,
    seekTo,
    pause,
    destroy
  };
}

export default createChartEditor;
