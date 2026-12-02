/**
 * Pelican Rhythm（晚风节拍 · 鹈鹕号）主工作室调度应用
 * 串联海滨落日双轨舞台、曲库与音频上传、实机演奏 HUD 与结算榜、
 * 内嵌制谱器断点试玩无缝往返、自定义改键与音画延迟校准向导。
 */

import {
  ALLOWED_AUDIO_EXTENSIONS,
  MAX_AUDIO_SIZE_BYTES,
  clampNumber,
  sanitizeText
} from "/shared/chart-schema.js";
import { apiClient } from "./api-client.js";
import { createPelicanStage } from "./stage-renderer.js";
import { createSoundFx } from "./sound-fx.js";
import {
  DEFAULT_KEY_BINDINGS,
  createRhythmEngine,
  createCalibrationRunner
} from "./rhythm-engine.js";
import { createChartEditor } from "./chart-editor.js";

const PREFS_STORAGE_KEY = "pelican_rhythm_studio_prefs_v1";
const CALIBRATION_SAMPLE_TARGET = 10;

const DIFFICULTY_LABELS = Object.freeze({
  easy: "简单",
  normal: "标准",
  hard: "困难",
  master: "专家",
  custom: "自定义"
});

const DEFAULT_PREFS = Object.freeze({
  playerName: "海岸骑手",
  keyBindings: {
    upper: [...DEFAULT_KEY_BINDINGS.upper],
    lower: [...DEFAULT_KEY_BINDINGS.lower],
    mouseEnabled: true
  },
  volumes: {
    master: 0.85,
    music: 0.9,
    sfx: 0.8,
    metronome: 0.72
  },
  noteSpeedMultiplier: 1.0,
  calibrationMs: 0
});

// ---------------------------------------------------------------------------
// 工具函数
// ---------------------------------------------------------------------------
function byId(id) {
  return document.getElementById(id);
}

function formatScore(score) {
  const num = Math.max(0, Math.round(Number(score) || 0));
  return String(num).padStart(7, "0");
}

function formatAccuracy(acc) {
  const num = Number.isFinite(Number(acc)) ? Number(acc) : 0;
  return `${num.toFixed(2)}%`;
}

function formatDurationMs(ms) {
  const safe = Math.max(0, Math.round(Number(ms) || 0));
  const totalSec = Math.floor(safe / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatSignedMs(ms, decimals = 0) {
  const num = Number(ms);
  if (!Number.isFinite(num)) return "-- ms";
  const prefix = num > 0 ? "+" : "";
  return `${prefix}${num.toFixed(decimals)} ms`;
}

function formatKeyCode(code) {
  if (!code) return "未绑定";
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  const map = {
    Space: "空格",
    ArrowUp: "↑",
    ArrowDown: "↓",
    ArrowLeft: "←",
    ArrowRight: "→",
    Semicolon: ";",
    Quote: "'",
    Comma: ",",
    Period: ".",
    Slash: "/",
    BracketLeft: "[",
    BracketRight: "]",
    Minus: "-",
    Equal: "=",
    Backquote: "`"
  };
  return map[code] || code;
}

function getFileExtension(filename) {
  const name = String(filename || "");
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot).toLowerCase() : "";
}

function stripFileExtension(filename) {
  const name = String(filename || "").trim();
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatPlayedDate(isoString) {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hour = String(date.getHours()).padStart(2, "0");
  const minute = String(date.getMinutes()).padStart(2, "0");
  return `${month}-${day} ${hour}:${minute}`;
}

function loadPreferences() {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_PREFS);
    const parsed = JSON.parse(raw);
    const upper =
      Array.isArray(parsed?.keyBindings?.upper) && parsed.keyBindings.upper.length >= 2
        ? [String(parsed.keyBindings.upper[0]), String(parsed.keyBindings.upper[1])]
        : [...DEFAULT_PREFS.keyBindings.upper];
    const lower =
      Array.isArray(parsed?.keyBindings?.lower) && parsed.keyBindings.lower.length >= 2
        ? [String(parsed.keyBindings.lower[0]), String(parsed.keyBindings.lower[1])]
        : [...DEFAULT_PREFS.keyBindings.lower];

    return {
      playerName: sanitizeText(parsed?.playerName, 60, DEFAULT_PREFS.playerName),
      keyBindings: {
        upper,
        lower,
        mouseEnabled:
          parsed?.keyBindings?.mouseEnabled !== undefined
            ? Boolean(parsed.keyBindings.mouseEnabled)
            : true
      },
      volumes: {
        master: clampNumber(parsed?.volumes?.master, 0, 1, DEFAULT_PREFS.volumes.master),
        music: clampNumber(parsed?.volumes?.music, 0, 1, DEFAULT_PREFS.volumes.music),
        sfx: clampNumber(parsed?.volumes?.sfx, 0, 1, DEFAULT_PREFS.volumes.sfx),
        metronome: clampNumber(parsed?.volumes?.metronome, 0, 1, DEFAULT_PREFS.volumes.metronome)
      },
      noteSpeedMultiplier: Number(
        clampNumber(parsed?.noteSpeedMultiplier, 0.5, 2.5, DEFAULT_PREFS.noteSpeedMultiplier).toFixed(2)
      ),
      calibrationMs: Math.round(clampNumber(parsed?.calibrationMs, -300, 300, DEFAULT_PREFS.calibrationMs))
    };
  } catch {
    return structuredClone(DEFAULT_PREFS);
  }
}

function savePreferences(prefs) {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // 忽略隐私模式或配额异常
  }
}

/**
 * 通过临时 Audio 与 ObjectURL 探测本地音频准确时长（毫秒）
 */
function probeLocalAudioDurationMs(file) {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = "metadata";

    let settled = false;
    let timer = null;

    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      audio.removeEventListener("loadedmetadata", onLoaded);
      audio.removeEventListener("error", onError);
      audio.removeAttribute("src");
      audio.load();
      URL.revokeObjectURL(objectUrl);
    };

    const finish = (ms) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(ms);
    };

    const onLoaded = () => {
      const dur = audio.duration;
      if (Number.isFinite(dur) && dur > 0) {
        finish(Math.round(dur * 1000));
      } else {
        finish(0);
      }
    };

    const onError = () => finish(0);

    audio.addEventListener("loadedmetadata", onLoaded, { once: true });
    audio.addEventListener("error", onError, { once: true });
    timer = setTimeout(() => finish(0), 6000);
    audio.src = objectUrl;
  });
}

// ---------------------------------------------------------------------------
// DOM 元素引用集合
// ---------------------------------------------------------------------------
const dom = {
  studioShell: byId("studioShell"),
  studioHeader: byId("studioHeader"),
  headerSelectionPill: byId("headerSelectionPill"),
  headerSongTitle: byId("headerSongTitle"),
  headerChartLabel: byId("headerChartLabel"),

  bellBtn: byId("bellBtn"),
  openUploadBtn: byId("openUploadBtn"),
  openEditorTopBtn: byId("openEditorTopBtn"),
  toggleLibraryBtn: byId("toggleLibraryBtn"),
  toggleLibraryBtnText: byId("toggleLibraryBtnText"),
  openSettingsBtn: byId("openSettingsBtn"),

  stageWorkspace: byId("stageWorkspace"),
  stageFrame: byId("stageFrame"),
  pelicanStageSvg: byId("pelicanStageSvg"),

  // Play HUD
  playHud: byId("playHud"),
  hudPlaytestTag: byId("hudPlaytestTag"),
  hudSongTitle: byId("hudSongTitle"),
  hudChartMeta: byId("hudChartMeta"),
  hudScoreValue: byId("hudScoreValue"),
  hudAccuracyValue: byId("hudAccuracyValue"),
  hudStatusPill: byId("hudStatusPill"),
  hudBellBtn: byId("hudBellBtn"),
  hudBackToEditorBtn: byId("hudBackToEditorBtn"),
  hudRestartBtn: byId("hudRestartBtn"),
  hudPauseBtn: byId("hudPauseBtn"),
  hudProgressFill: byId("hudProgressFill"),
  hudCurrentTime: byId("hudCurrentTime"),
  hudDurationTime: byId("hudDurationTime"),
  hudComboBox: byId("hudComboBox"),
  hudComboNumber: byId("hudComboNumber"),
  hudKeyStrip: byId("hudKeyStrip"),
  hudUpperKeysText: byId("hudUpperKeysText"),
  hudLowerKeysText: byId("hudLowerKeysText"),

  // Lobby floating dock
  lobbyFloatingDock: byId("lobbyFloatingDock"),
  dockSongTitle: byId("dockSongTitle"),
  dockChartDesc: byId("dockChartDesc"),
  dockPlayBtn: byId("dockPlayBtn"),
  dockEditorBtn: byId("dockEditorBtn"),
  dockExpandLibBtn: byId("dockExpandLibBtn"),

  // Pause overlay
  pauseOverlay: byId("pauseOverlay"),
  pauseModeKicker: byId("pauseModeKicker"),
  pauseTitle: byId("pauseTitle"),
  pauseSubtitle: byId("pauseSubtitle"),
  pauseResumeBtn: byId("pauseResumeBtn"),
  pauseRestartBtn: byId("pauseRestartBtn"),
  pauseBackEditorBtn: byId("pauseBackEditorBtn"),
  pauseExitBtn: byId("pauseExitBtn"),

  // Result overlay
  resultOverlay: byId("resultOverlay"),
  resultKicker: byId("resultKicker"),
  resultNewBestBadge: byId("resultNewBestBadge"),
  resultSongTitle: byId("resultSongTitle"),
  resultChartMeta: byId("resultChartMeta"),
  resultGradeBadge: byId("resultGradeBadge"),
  resultClearBadge: byId("resultClearBadge"),
  resultScoreValue: byId("resultScoreValue"),
  resultAccuracyValue: byId("resultAccuracyValue"),
  resultMaxComboValue: byId("resultMaxComboValue"),
  resultPerfectCount: byId("resultPerfectCount"),
  resultGreatCount: byId("resultGreatCount"),
  resultGoodCount: byId("resultGoodCount"),
  resultMissCount: byId("resultMissCount"),
  resultAvgOffset: byId("resultAvgOffset"),
  resultEarlyCount: byId("resultEarlyCount"),
  resultLateCount: byId("resultLateCount"),
  resultSubmitBar: byId("resultSubmitBar"),
  resultSubmitStatus: byId("resultSubmitStatus"),
  resultNicknameRow: byId("resultNicknameRow"),
  resultPlayerNameInput: byId("resultPlayerNameInput"),
  resultUpdateNameBtn: byId("resultUpdateNameBtn"),
  resultPrimaryActionBtn: byId("resultPrimaryActionBtn"),
  resultSecondaryActionBtn: byId("resultSecondaryActionBtn"),
  resultBackLibraryBtn: byId("resultBackLibraryBtn"),

  // Library drawer
  libraryDrawer: byId("libraryDrawer"),
  songCountBadge: byId("songCountBadge"),
  drawerUploadBtn: byId("drawerUploadBtn"),
  drawerCloseBtn: byId("drawerCloseBtn"),
  refreshSongsBtn: byId("refreshSongsBtn"),
  songList: byId("songList"),
  selectedSongSection: byId("selectedSongSection"),
  detailSongTitle: byId("detailSongTitle"),
  detailSongSub: byId("detailSongSub"),
  openNewChartBtn: byId("openNewChartBtn"),
  deleteSongBtn: byId("deleteSongBtn"),
  chartList: byId("chartList"),
  startPlayBtn: byId("startPlayBtn"),
  openEditorBtn: byId("openEditorBtn"),
  emptyChartNotice: byId("emptyChartNotice"),
  leaderboardChartName: byId("leaderboardChartName"),
  bestScoreCard: byId("bestScoreCard"),
  bestGradeChip: byId("bestGradeChip"),
  bestClearBadge: byId("bestClearBadge"),
  bestScoreNum: byId("bestScoreNum"),
  bestAccuracyNum: byId("bestAccuracyNum"),
  bestPlayerMeta: byId("bestPlayerMeta"),
  leaderboardList: byId("leaderboardList"),

  // Editor layer
  editorLayer: byId("editorLayer"),
  editorMount: byId("editorMount"),

  // Upload modal
  uploadModal: byId("uploadModal"),
  uploadForm: byId("uploadForm"),
  uploadDropzone: byId("uploadDropzone"),
  uploadFileInput: byId("uploadFileInput"),
  dropzonePrimaryText: byId("dropzonePrimaryText"),
  dropzoneSecondaryText: byId("dropzoneSecondaryText"),
  uploadTitleInput: byId("uploadTitleInput"),
  uploadArtistInput: byId("uploadArtistInput"),
  uploadDurationReadout: byId("uploadDurationReadout"),
  uploadBpmInput: byId("uploadBpmInput"),
  uploadOffsetInput: byId("uploadOffsetInput"),
  uploadErrorText: byId("uploadErrorText"),
  uploadSubmitBtn: byId("uploadSubmitBtn"),

  // Upload success modal
  uploadSuccessModal: byId("uploadSuccessModal"),
  uploadSuccessDesc: byId("uploadSuccessDesc"),
  uploadGoEditorBtn: byId("uploadGoEditorBtn"),

  // New chart modal
  newChartModal: byId("newChartModal"),
  newChartSongHint: byId("newChartSongHint"),
  newChartForm: byId("newChartForm"),
  newChartNameInput: byId("newChartNameInput"),
  newChartDifficultySelect: byId("newChartDifficultySelect"),
  newChartLevelInput: byId("newChartLevelInput"),
  newChartAuthorInput: byId("newChartAuthorInput"),
  newChartErrorText: byId("newChartErrorText"),
  newChartSubmitBtn: byId("newChartSubmitBtn"),

  // Confirm modal
  confirmModal: byId("confirmModal"),
  confirmModalTitle: byId("confirmModalTitle"),
  confirmModalMessage: byId("confirmModalMessage"),
  confirmCancelBtn: byId("confirmCancelBtn"),
  confirmProceedBtn: byId("confirmProceedBtn"),

  // Settings modal
  settingsModal: byId("settingsModal"),
  settingPlayerName: byId("settingPlayerName"),
  resetKeysBtn: byId("resetKeysBtn"),
  keySlotUpper0: byId("keySlotUpper0"),
  keySlotUpper1: byId("keySlotUpper1"),
  keySlotLower0: byId("keySlotLower0"),
  keySlotLower1: byId("keySlotLower1"),
  keybindHint: byId("keybindHint"),
  settingMouseEnabled: byId("settingMouseEnabled"),
  settingMasterVolume: byId("settingMasterVolume"),
  masterVolumeValue: byId("masterVolumeValue"),
  settingMusicVolume: byId("settingMusicVolume"),
  musicVolumeValue: byId("musicVolumeValue"),
  settingSfxVolume: byId("settingSfxVolume"),
  sfxVolumeValue: byId("sfxVolumeValue"),
  settingMetronomeVolume: byId("settingMetronomeVolume"),
  metronomeVolumeValue: byId("metronomeVolumeValue"),
  settingNoteSpeed: byId("settingNoteSpeed"),
  noteSpeedValue: byId("noteSpeedValue"),
  settingCalibrationRange: byId("settingCalibrationRange"),
  settingCalibrationNumber: byId("settingCalibrationNumber"),

  // Calibration wizard
  calibrationRing: byId("calibrationRing"),
  calibrationTapPad: byId("calibrationTapPad"),
  calibrationPadTitle: byId("calibrationPadTitle"),
  calibrationPadSub: byId("calibrationPadSub"),
  calibrationProgressText: byId("calibrationProgressText"),
  calibrationLastDelta: byId("calibrationLastDelta"),
  calibrationRecommendedText: byId("calibrationRecommendedText"),
  calibrationSamplesList: byId("calibrationSamplesList"),
  calibrationStartBtn: byId("calibrationStartBtn"),
  calibrationStopBtn: byId("calibrationStopBtn"),
  calibrationApplyBtn: byId("calibrationApplyBtn"),

  // Toast stack
  toastStack: byId("toastStack")
};

// ---------------------------------------------------------------------------
// 主应用全局状态
// ---------------------------------------------------------------------------
const appState = {
  mode: "lobby", // "lobby" | "playing" | "editor"
  libraryOpen: true,
  prefs: loadPreferences(),

  songs: [],
  selectedSongId: null,
  selectedChartId: null,
  chartDetailCache: new Map(), // chartId -> full Chart object
  chartBestScoreCache: new Map(), // chartId -> ScoreRecord | null
  chartBestFetchToken: 0,
  scoresToken: 0,

  // 当前演奏会话上下文
  activePlayContext: null, // { song, chart, startTimeMs, isPlaytest, fromEditor }
  lastComboRendered: 0,
  displayedScore: 0,
  targetScore: 0,
  scoreAnimRaf: null,
  keyHintFadeTimer: null,

  // 内嵌制谱器实例（断点试玩时隐藏保活，绝不销毁）
  editorInstance: null,
  editorLoadedChartId: null,
  editorLoadedSongId: null,
  editorSuspendedForPlaytest: false,

  // 上传表单临时状态
  pendingUploadFile: null,
  pendingUploadDurationMs: 0,
  uploadProbing: false,
  uploadSubmitting: false,

  // 确认弹窗回调
  confirmCallback: null,

  // 改键录制状态
  recordingBind: null, // { lane: "upper"|"lower", slot: 0|1 }

  // 延迟校准器状态
  calibrationRunner: null,
  calibrationRecommendedMs: null,
  calibrationPulseTimer: null
};

// ---------------------------------------------------------------------------
// 核心引擎与舞台初始化
// ---------------------------------------------------------------------------
const soundFx = createSoundFx(appState.prefs.volumes);
const stage = createPelicanStage(dom.pelicanStageSvg);
stage.setIdlePreview(true);

const rhythmEngine = createRhythmEngine({
  stage,
  soundFx,
  onHudUpdate: handleHudUpdate,
  onFinish: handlePlayFinish,
  onStateChange: handleEngineStateChange
});

rhythmEngine.setKeyBindings(appState.prefs.keyBindings);
rhythmEngine.setCalibrationMs(appState.prefs.calibrationMs);
rhythmEngine.setNoteSpeedMultiplier(appState.prefs.noteSpeedMultiplier);
rhythmEngine.setMusicVolume(
  clampNumber(appState.prefs.volumes.master * appState.prefs.volumes.music, 0, 1, 0.765)
);

// ---------------------------------------------------------------------------
// 空闲预览单 RAF 循环（与节奏引擎严格互斥，杜绝双循环叠加）
// ---------------------------------------------------------------------------
let idleRafId = null;
let idleLastPerf = 0;

function idleStageTick(nowPerf) {
  if (appState.mode !== "lobby") {
    idleRafId = null;
    return;
  }
  const dt = idleLastPerf > 0 ? Math.min(0.05, Math.max(0.001, (nowPerf - idleLastPerf) / 1000)) : 0.016;
  idleLastPerf = nowPerf;
  stage.update(dt, { isPlaying: false, combo: 0 });
  idleRafId = requestAnimationFrame(idleStageTick);
}

function startIdleStageLoop() {
  if (appState.mode !== "lobby") return;
  if (idleRafId !== null) return;
  stage.setIdlePreview(true);
  stage.renderNotes([], 0, 1500);
  idleLastPerf = performance.now();
  idleRafId = requestAnimationFrame(idleStageTick);
}

function stopIdleStageLoop() {
  if (idleRafId !== null) {
    cancelAnimationFrame(idleRafId);
    idleRafId = null;
  }
  idleLastPerf = 0;
}

// ---------------------------------------------------------------------------
// Toast 提示系统
// ---------------------------------------------------------------------------
function showToast(message, type = "info", durationMs = 3200) {
  const item = document.createElement("div");
  item.className = `toast-item toast-${type}`;
  item.textContent = message;
  dom.toastStack.appendChild(item);

  setTimeout(() => {
    item.style.opacity = "0";
    item.style.transform = "translateY(6px)";
    item.style.transition = "opacity 0.2s ease, transform 0.2s ease";
    setTimeout(() => item.remove(), 220);
  }, durationMs);
}

function blurActiveElement() {
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
}

function isTextInputElement(target) {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

// ---------------------------------------------------------------------------
// 视图模式切换
// ---------------------------------------------------------------------------
function setStudioMode(nextMode) {
  appState.mode = nextMode;
  document.body.classList.remove("mode-lobby", "mode-playing", "mode-editor");
  document.body.classList.add(`mode-${nextMode}`);

  if (nextMode === "lobby") {
    dom.studioHeader.inert = false;
    dom.playHud.hidden = true;
    dom.pauseOverlay.hidden = true;
    dom.resultOverlay.hidden = true;
    dom.editorLayer.hidden = true;
    updateLibraryDrawerVisibility();
    startIdleStageLoop();
  } else if (nextMode === "playing") {
    blurActiveElement();
    dom.studioHeader.inert = true;
    dom.libraryDrawer.inert = true;
    stopIdleStageLoop();
    stage.setIdlePreview(false);
    dom.lobbyFloatingDock.hidden = true;
    dom.editorLayer.hidden = true;
    dom.playHud.hidden = false;
  } else if (nextMode === "editor") {
    blurActiveElement();
    dom.studioHeader.inert = true;
    dom.libraryDrawer.inert = true;
    stopIdleStageLoop();
    dom.playHud.hidden = true;
    dom.pauseOverlay.hidden = true;
    dom.resultOverlay.hidden = true;
    dom.lobbyFloatingDock.hidden = true;
    dom.editorLayer.hidden = false;
  }
}

function updateLibraryDrawerVisibility() {
  const isOpen = appState.libraryOpen && appState.mode === "lobby";
  dom.libraryDrawer.classList.toggle("is-collapsed", !isOpen);
  dom.libraryDrawer.inert = !isOpen;
  dom.toggleLibraryBtn.setAttribute("aria-expanded", String(isOpen));
  dom.toggleLibraryBtnText.textContent = isOpen ? "收起曲库" : "展开曲库";
  dom.lobbyFloatingDock.hidden = appState.mode !== "lobby" || isOpen;
}

// ---------------------------------------------------------------------------
// 曲库数据查询辅助
// ---------------------------------------------------------------------------
function getSelectedSong() {
  return appState.songs.find((s) => s.id === appState.selectedSongId) || null;
}

function getSelectedChartSummary() {
  const song = getSelectedSong();
  if (!song || !Array.isArray(song.charts)) return null;
  return song.charts.find((c) => c.id === appState.selectedChartId) || null;
}

async function ensureFullChart(chartId, { forceRefresh = false } = {}) {
  if (!chartId) return null;
  if (!forceRefresh && appState.chartDetailCache.has(chartId)) {
    return appState.chartDetailCache.get(chartId);
  }
  const { chart } = await apiClient.getChart(chartId);
  if (chart) {
    appState.chartDetailCache.set(chart.id, chart);
  }
  return chart || null;
}

function patchChartInSongsCache(savedChart) {
  if (!savedChart || !savedChart.id) return;
  appState.chartDetailCache.set(savedChart.id, savedChart);
  const song = appState.songs.find((s) => s.id === savedChart.songId);
  if (!song) return;
  if (!Array.isArray(song.charts)) song.charts = [];

  const summary = {
    id: savedChart.id,
    songId: savedChart.songId,
    name: savedChart.name,
    difficulty: savedChart.difficulty,
    level: savedChart.level,
    author: savedChart.author,
    bpm: savedChart.bpm,
    offsetMs: savedChart.offsetMs,
    noteSpeed: savedChart.noteSpeed,
    version: savedChart.version,
    bpmChanges: Array.isArray(savedChart.bpmChanges) ? savedChart.bpmChanges : [],
    createdAt: savedChart.createdAt,
    updatedAt: savedChart.updatedAt,
    noteCount: Array.isArray(savedChart.notes) ? savedChart.notes.length : 0
  };

  const idx = song.charts.findIndex((c) => c.id === savedChart.id);
  if (idx >= 0) {
    song.charts[idx] = summary;
  } else {
    song.charts.push(summary);
  }
}

function patchSongInCache(updatedSong) {
  if (!updatedSong || !updatedSong.id) return;
  const idx = appState.songs.findIndex((s) => s.id === updatedSong.id);
  if (idx >= 0) {
    const prevCharts = appState.songs[idx].charts || [];
    appState.songs[idx] = { ...appState.songs[idx], ...updatedSong, charts: prevCharts };
  }
}

// ---------------------------------------------------------------------------
// 曲库加载与界面渲染
// ---------------------------------------------------------------------------
async function refreshLibrary({ preferSongId = null, preferChartId = null, silent = false } = {}) {
  try {
    const data = await apiClient.listSongs();
    const songs = Array.isArray(data?.songs) ? data.songs : [];
    appState.songs = songs;

    // 确定选中的曲目
    let nextSongId = preferSongId || appState.selectedSongId;
    if (!songs.some((s) => s.id === nextSongId)) {
      nextSongId = songs[0]?.id || null;
    }
    appState.selectedSongId = nextSongId;

    // 确定选中的谱面
    const activeSong = getSelectedSong();
    const charts = activeSong?.charts || [];
    let nextChartId = preferChartId || appState.selectedChartId;
    if (!charts.some((c) => c.id === nextChartId)) {
      nextChartId = charts[0]?.id || null;
    }
    appState.selectedChartId = nextChartId;

    renderSongList();
    renderSelectedSongDetails();
    await Promise.all([loadBestScoresForSelectedSong(), loadLeaderboardForSelectedChart()]);
  } catch (err) {
    if (!silent) {
      showToast(err?.message || "加载曲库失败，请确认服务正常运行", "error");
    }
  }
}

function renderSongList() {
  const songs = appState.songs;
  dom.songCountBadge.textContent = `${songs.length} 首曲目`;

  if (!songs.length) {
    dom.songList.innerHTML = `<div class="leaderboard-empty">曲库暂无曲目，请先上传本地音频。</div>`;
    return;
  }

  dom.songList.innerHTML = songs
    .map((song) => {
      const selected = song.id === appState.selectedSongId;
      const chartCount = Array.isArray(song.charts) ? song.charts.length : 0;
      const sourceLabel = song.builtin ? "内置演示" : "自定义上传";
      const sourceClass = song.builtin ? "is-builtin" : "is-custom";
      const artistText = song.artist || "未署名创作者";
      const durationText = song.durationMs > 0 ? formatDurationMs(song.durationMs) : "未知时长";

      return `
        <button
          type="button"
          class="song-card ${selected ? "is-selected" : ""}"
          role="option"
          aria-selected="${selected}"
          data-song-id="${escapeHtml(song.id)}"
        >
          <div class="song-card-top">
            <span class="song-card-title">${escapeHtml(song.title)}</span>
            <span class="song-source-tag ${sourceClass}">${sourceLabel}</span>
          </div>
          <div class="song-card-meta">
            <span>${escapeHtml(artistText)}</span>
            <span>·</span>
            <span>${Number(song.bpm || 120)} BPM</span>
            <span>·</span>
            <span>${durationText}</span>
            <span>·</span>
            <span>${chartCount} 谱面</span>
          </div>
        </button>
      `;
    })
    .join("");
}

function renderSelectedSongDetails() {
  const song = getSelectedSong();
  const chart = getSelectedChartSummary();

  if (!song) {
    dom.headerSongTitle.textContent = "未选择曲目";
    dom.headerChartLabel.textContent = "请上传音频";
    dom.dockSongTitle.textContent = "未选择曲目";
    dom.dockChartDesc.textContent = "请先上传本地音频";
    dom.detailSongTitle.textContent = "未选择曲目";
    dom.detailSongSub.textContent = "点击上方按钮上传本地音频";
    dom.deleteSongBtn.hidden = true;
    dom.openNewChartBtn.disabled = true;
    dom.startPlayBtn.disabled = true;
    dom.openEditorBtn.disabled = true;
    dom.openEditorTopBtn.disabled = true;
    dom.dockPlayBtn.disabled = true;
    dom.dockEditorBtn.disabled = true;
    dom.emptyChartNotice.hidden = true;
    dom.chartList.innerHTML = `<div class="leaderboard-empty">暂无可用谱面</div>`;
    return;
  }

  const artistText = song.artist || "未署名创作者";
  const durationText = song.durationMs > 0 ? formatDurationMs(song.durationMs) : "未知时长";
  dom.detailSongTitle.textContent = song.title;
  dom.detailSongSub.textContent = `${artistText} · ${song.bpm} BPM · ${durationText}`;
  dom.deleteSongBtn.hidden = Boolean(song.builtin);
  dom.openNewChartBtn.disabled = false;

  const charts = Array.isArray(song.charts) ? song.charts : [];
  if (!charts.length) {
    dom.chartList.innerHTML = `<div class="leaderboard-empty">当前曲目尚无谱面，点击「新建谱面」开始创作。</div>`;
  } else {
    dom.chartList.innerHTML = charts
      .map((item) => {
        const selected = item.id === appState.selectedChartId;
        const diffLabel = DIFFICULTY_LABELS[item.difficulty] || "自定义";
        const diffClass = `diff-${item.difficulty || "custom"}`;
        const noteCount = Number(item.noteCount ?? item.notes?.length ?? 0);
        const isBuiltinDemoChart = song.builtin && item.id === "chart-demo-normal";
        const bestRec = appState.chartBestScoreCache.get(item.id) || null;
        const bestBadgesHtml = bestRec
          ? `<span class="chart-best-cluster">
               <span class="chart-best-grade grade-${escapeHtml(bestRec.grade || "C")}">${escapeHtml(bestRec.grade || "C")}</span>
               ${
                 bestRec.badge && bestRec.badge !== "CLEAR"
                   ? `<span class="chart-best-badge badge-${escapeHtml(bestRec.badge)}">${escapeHtml(bestRec.badge)}</span>`
                   : ""
               }
             </span>`
          : "";

        return `
          <div
            class="chart-card ${selected ? "is-selected" : ""}"
            role="option"
            tabindex="0"
            aria-selected="${selected}"
            data-chart-id="${escapeHtml(item.id)}"
          >
            <div class="chart-card-main">
              <div class="chart-card-header">
                <span class="diff-pill ${diffClass}">${escapeHtml(diffLabel)}</span>
                <span class="chart-card-name">${escapeHtml(item.name)}</span>
              </div>
              <div class="chart-card-stats">
                <span>${noteCount} 音符</span>
                <span>·</span>
                <span>谱师 ${escapeHtml(item.author || "工作室创作者")}</span>
              </div>
            </div>
            <div class="chart-card-side">
              ${bestBadgesHtml}
              <span class="chart-level-badge">Lv.${item.level}</span>
              ${
                isBuiltinDemoChart
                  ? ""
                  : `<button type="button" class="chart-delete-btn" data-delete-chart-id="${escapeHtml(item.id)}" title="删除谱面" aria-label="删除谱面">✕</button>`
              }
            </div>
          </div>
        `;
      })
      .join("");
  }

  const hasChart = Boolean(chart);
  const selectedNoteCount = Number(chart?.noteCount ?? 0);

  dom.startPlayBtn.disabled = !hasChart;
  dom.openEditorBtn.disabled = !hasChart;
  dom.openEditorTopBtn.disabled = !hasChart;
  dom.dockPlayBtn.disabled = !hasChart;
  dom.dockEditorBtn.disabled = !hasChart;
  dom.emptyChartNotice.hidden = !(hasChart && selectedNoteCount === 0);

  if (chart) {
    const diffLabel = DIFFICULTY_LABELS[chart.difficulty] || "自定义";
    dom.headerSongTitle.textContent = song.title;
    dom.headerChartLabel.textContent = `${chart.name} · ${diffLabel} Lv.${chart.level}`;
    dom.dockSongTitle.textContent = song.title;
    dom.dockChartDesc.textContent = `${chart.name} · ${diffLabel} Lv.${chart.level} · ${selectedNoteCount} 音符`;
    dom.leaderboardChartName.textContent = `${chart.name} · 前 10 名`;
  } else {
    dom.headerSongTitle.textContent = song.title;
    dom.headerChartLabel.textContent = "未选择谱面";
    dom.dockSongTitle.textContent = song.title;
    dom.dockChartDesc.textContent = "请先新建谱面";
    dom.leaderboardChartName.textContent = "前 10 名记录";
  }
}

async function loadBestScoresForSelectedSong() {
  const song = getSelectedSong();
  const charts = Array.isArray(song?.charts) ? song.charts : [];
  if (!charts.length) return;

  const token = ++appState.chartBestFetchToken;
  const results = await Promise.allSettled(
    charts.map(async (item) => {
      const data = await apiClient.listScores(item.id, 1);
      return { chartId: item.id, best: data?.best || null };
    })
  );

  if (token !== appState.chartBestFetchToken) return;
  let updated = false;
  for (const res of results) {
    if (res.status !== "fulfilled") continue;
    const { chartId, best } = res.value;
    const prev = appState.chartBestScoreCache.get(chartId);
    if (prev?.id !== best?.id || prev?.score !== best?.score) {
      appState.chartBestScoreCache.set(chartId, best);
      updated = true;
    }
  }
  if (updated && appState.mode === "lobby") {
    renderSelectedSongDetails();
  }
}

async function loadLeaderboardForSelectedChart() {
  const chart = getSelectedChartSummary();
  const token = ++appState.scoresToken;

  if (!chart) {
    dom.bestScoreCard.hidden = true;
    dom.leaderboardList.innerHTML = `<div class="leaderboard-empty">选择谱面后查看排行榜记录</div>`;
    return;
  }

  try {
    const data = await apiClient.listScores(chart.id, 10);
    if (token !== appState.scoresToken) return;
    const best = data?.best || null;
    const prevBest = appState.chartBestScoreCache.get(chart.id);
    appState.chartBestScoreCache.set(chart.id, best);
    if (prevBest?.id !== best?.id || prevBest?.score !== best?.score) {
      renderSelectedSongDetails();
    }
    renderLeaderboard(data?.scores || [], best);
  } catch {
    if (token !== appState.scoresToken) return;
    dom.bestScoreCard.hidden = true;
    dom.leaderboardList.innerHTML = `<div class="leaderboard-empty">暂时无法读取排行榜记录</div>`;
  }
}

function renderLeaderboard(scores, best) {
  if (best) {
    dom.bestScoreCard.hidden = false;
    dom.bestGradeChip.textContent = best.grade || "S";
    dom.bestClearBadge.textContent = best.badge || "CLEAR";
    dom.bestScoreNum.textContent = formatScore(best.score);
    dom.bestAccuracyNum.textContent = formatAccuracy(best.accuracy);
    dom.bestPlayerMeta.textContent = `${best.playerName || "海岸骑手"} · 最大连击 ${best.maxCombo}`;
  } else {
    dom.bestScoreCard.hidden = true;
  }

  if (!scores.length) {
    dom.leaderboardList.innerHTML = `<div class="leaderboard-empty">暂无完奏记录</div>`;
    return;
  }

  dom.leaderboardList.innerHTML = scores
    .map((item, idx) => {
      const rank = idx + 1;
      const rankClass = rank <= 3 ? `rank-${rank}` : "";
      return `
        <div class="leaderboard-row">
          <span class="lb-rank ${rankClass}">#${rank}</span>
          <div class="lb-player">
            <span class="lb-player-name">${escapeHtml(item.playerName || "海岸骑手")}</span>
            <span class="lb-player-sub">最大连击 ${item.maxCombo} · ${formatPlayedDate(item.playedAt)}</span>
          </div>
          <div class="lb-score-col">
            <span class="lb-score">${formatScore(item.score)}</span>
            <span class="lb-tags">
              <span>${formatAccuracy(item.accuracy)}</span>
              <span>${escapeHtml(item.grade)}</span>
              <span>${escapeHtml(item.badge)}</span>
            </span>
          </div>
        </div>
      `;
    })
    .join("");
}

// ---------------------------------------------------------------------------
// 实机演奏与 HUD 动画闭环
// ---------------------------------------------------------------------------
function updateHudKeyStripLabels() {
  const kb = appState.prefs.keyBindings;
  const upperParts = kb.upper.map(formatKeyCode);
  const lowerParts = kb.lower.map(formatKeyCode);
  if (kb.mouseEnabled) {
    upperParts.push("鼠标左键");
    lowerParts.push("鼠标右键");
  }
  dom.hudUpperKeysText.textContent = upperParts.join(" / ");
  dom.hudLowerKeysText.textContent = lowerParts.join(" / ");
}

function animateHudScoreTo(nextScore) {
  appState.targetScore = Math.max(0, Math.round(Number(nextScore) || 0));
  if (appState.scoreAnimRaf !== null) return;

  const step = () => {
    const diff = appState.targetScore - appState.displayedScore;
    if (Math.abs(diff) <= 12) {
      appState.displayedScore = appState.targetScore;
      dom.hudScoreValue.textContent = formatScore(appState.displayedScore);
      appState.scoreAnimRaf = null;
      return;
    }
    appState.displayedScore += Math.round(diff * 0.34);
    dom.hudScoreValue.textContent = formatScore(appState.displayedScore);
    appState.scoreAnimRaf = requestAnimationFrame(step);
  };

  appState.scoreAnimRaf = requestAnimationFrame(step);
}

function resetHudDisplay(song, chart, isPlaytest) {
  if (appState.scoreAnimRaf !== null) {
    cancelAnimationFrame(appState.scoreAnimRaf);
    appState.scoreAnimRaf = null;
  }
  appState.displayedScore = 0;
  appState.targetScore = 0;
  appState.lastComboRendered = 0;

  const diffLabel = DIFFICULTY_LABELS[chart.difficulty] || "自定义";
  dom.hudSongTitle.textContent = song?.title || "未命名曲目";
  dom.hudChartMeta.textContent = `${chart.name} · ${diffLabel} · Lv.${chart.level}`;
  dom.hudPlaytestTag.hidden = !isPlaytest;
  dom.hudBackToEditorBtn.hidden = !isPlaytest;
  dom.hudScoreValue.textContent = formatScore(0);
  dom.hudAccuracyValue.textContent = "100.00%";
  dom.hudStatusPill.textContent = "ALL PERFECT";
  dom.hudStatusPill.className = "hud-badge-pill";
  dom.hudProgressFill.style.width = "0%";
  dom.hudCurrentTime.textContent = "00:00";
  dom.hudDurationTime.textContent = formatDurationMs(song?.durationMs || 0);
  dom.hudComboBox.hidden = true;
  dom.hudComboNumber.textContent = "0";
  dom.hudPauseBtn.textContent = "暂停";

  updateHudKeyStripLabels();
  dom.hudKeyStrip.classList.remove("is-subtle");
  clearTimeout(appState.keyHintFadeTimer);
  appState.keyHintFadeTimer = setTimeout(() => {
    dom.hudKeyStrip.classList.add("is-subtle");
  }, 4500);
}

function handleHudUpdate(hud) {
  if (appState.mode !== "playing") return;

  animateHudScoreTo(hud.score);
  dom.hudAccuracyValue.textContent = formatAccuracy(hud.accuracy);

  const pct = Math.min(100, Math.max(0, (hud.progress || 0) * 100));
  dom.hudProgressFill.style.width = `${pct.toFixed(2)}%`;
  dom.hudCurrentTime.textContent = formatDurationMs(Math.max(0, hud.currentTimeMs));
  if (hud.durationMs > 0) {
    dom.hudDurationTime.textContent = formatDurationMs(hud.durationMs);
  }

  // 状态徽章（AP / FC / 进行中）
  if (hud.miss > 0) {
    dom.hudStatusPill.textContent = "演奏中";
    dom.hudStatusPill.className = "hud-badge-pill is-clear";
  } else if (hud.great > 0 || hud.good > 0) {
    dom.hudStatusPill.textContent = "FULL COMBO";
    dom.hudStatusPill.className = "hud-badge-pill is-fc";
  } else {
    dom.hudStatusPill.textContent = "ALL PERFECT";
    dom.hudStatusPill.className = "hud-badge-pill";
  }

  // 动态大号连击
  if (hud.combo >= 2) {
    dom.hudComboBox.hidden = false;
    if (hud.combo !== appState.lastComboRendered) {
      dom.hudComboNumber.textContent = String(hud.combo);
      dom.hudComboBox.classList.remove("is-pop");
      void dom.hudComboBox.offsetWidth;
      dom.hudComboBox.classList.add("is-pop");
    }
  } else {
    dom.hudComboBox.hidden = true;
  }
  appState.lastComboRendered = hud.combo;
}

function handleEngineStateChange({ state }) {
  if (appState.mode !== "playing") return;

  if (state === "paused") {
    const isPlaytest = Boolean(appState.activePlayContext?.isPlaytest);
    dom.hudPauseBtn.textContent = "继续";
    dom.pauseModeKicker.textContent = isPlaytest ? "断点试玩已暂停" : "演奏已暂停";
    dom.pauseBackEditorBtn.hidden = !isPlaytest;
    dom.pauseRestartBtn.textContent = isPlaytest ? "重玩本段" : "重新开始";
    dom.pauseOverlay.hidden = false;
  } else if (state === "playing") {
    dom.hudPauseBtn.textContent = "暂停";
    dom.pauseOverlay.hidden = true;
  }
}

async function startPlaySession({ song, chart, startTimeMs = 0, isPlaytest = false, fromEditor = false }) {
  if (!song || !chart) {
    showToast("请先选择有效的曲目与谱面", "warn");
    return;
  }

  blurActiveElement();
  closeAllModals();
  dom.pauseOverlay.hidden = true;
  dom.resultOverlay.hidden = true;

  appState.activePlayContext = {
    song,
    chart,
    startTimeMs: Math.max(0, Math.round(Number(startTimeMs) || 0)),
    isPlaytest: Boolean(isPlaytest || startTimeMs > 0),
    fromEditor: Boolean(fromEditor)
  };

  setStudioMode("playing");
  resetHudDisplay(song, chart, appState.activePlayContext.isPlaytest);

  try {
    await rhythmEngine.start({
      chart,
      song,
      audioUrl: song.audioUrl,
      startTimeMs: appState.activePlayContext.startTimeMs,
      isPlaytest: appState.activePlayContext.isPlaytest,
      calibrationMs: appState.prefs.calibrationMs,
      noteSpeedMultiplier: appState.prefs.noteSpeedMultiplier,
      inputTarget: dom.stageFrame
    });
    blurActiveElement();
  } catch (err) {
    showToast(err?.message || "启动演奏引擎失败", "error");
    exitPlayToPreviousView();
  }
}

async function startSelectedChartPlay() {
  blurActiveElement();
  const song = getSelectedSong();
  const chartSummary = getSelectedChartSummary();
  if (!song || !chartSummary) {
    showToast("请先选择一张谱面", "warn");
    return;
  }

  try {
    const fullChart = await ensureFullChart(chartSummary.id, { forceRefresh: true });
    if (!fullChart) {
      showToast("未能载入谱面数据", "error");
      return;
    }
    await startPlaySession({
      song,
      chart: fullChart,
      startTimeMs: 0,
      isPlaytest: false,
      fromEditor: false
    });
  } catch (err) {
    showToast(err?.message || "读取谱面失败，请稍后重试", "error");
  }
}

async function restartActivePlay() {
  blurActiveElement();
  const ctx = appState.activePlayContext;
  if (!ctx) return;
  await startPlaySession(ctx);
}

function exitPlayToLobby() {
  blurActiveElement();
  rhythmEngine.stop();
  clearTimeout(appState.keyHintFadeTimer);
  appState.activePlayContext = null;

  // 若先前从制谱器进入试玩且现在用户明确返回曲库，则关闭挂起的制谱器状态
  if (appState.editorSuspendedForPlaytest) {
    appState.editorSuspendedForPlaytest = false;
  }

  setStudioMode("lobby");
  refreshLibrary({ silent: true });
}

function returnFromPlaytestToEditor() {
  blurActiveElement();
  rhythmEngine.stop();
  clearTimeout(appState.keyHintFadeTimer);
  appState.activePlayContext = null;
  appState.editorSuspendedForPlaytest = false;

  if (appState.editorInstance) {
    setStudioMode("editor");
    // 在恢复显示后的动画帧中触发窗口尺寸同步，确保 Canvas 重新测量并高清重绘
    requestAnimationFrame(() => {
      window.dispatchEvent(new Event("resize"));
    });
  } else {
    setStudioMode("lobby");
  }
}

function exitPlayToPreviousView() {
  if (appState.activePlayContext?.fromEditor && appState.editorInstance) {
    returnFromPlaytestToEditor();
  } else {
    exitPlayToLobby();
  }
}

async function handlePlayFinish(result) {
  const ctx = appState.activePlayContext;
  if (!ctx) return;

  const { song, chart, isPlaytest, fromEditor } = ctx;
  const diffLabel = DIFFICULTY_LABELS[chart.difficulty] || "自定义";

  dom.pauseOverlay.hidden = true;
  dom.resultKicker.textContent = isPlaytest ? "断点试玩结算" : "演奏结算";
  dom.resultNewBestBadge.hidden = true;
  dom.resultSongTitle.textContent = song.title;
  dom.resultChartMeta.textContent = `${chart.name} · ${diffLabel} · Lv.${chart.level}`;

  dom.resultGradeBadge.textContent = result.grade;
  dom.resultGradeBadge.className = `result-grade-emblem grade-${result.grade}`;

  dom.resultClearBadge.textContent = result.badge;
  dom.resultClearBadge.className = `result-clear-badge badge-${result.badge}`;

  dom.resultScoreValue.textContent = formatScore(result.score);
  dom.resultAccuracyValue.textContent = formatAccuracy(result.accuracy);
  dom.resultMaxComboValue.textContent = String(result.maxCombo);

  dom.resultPerfectCount.textContent = String(result.perfect);
  dom.resultGreatCount.textContent = String(result.great);
  dom.resultGoodCount.textContent = String(result.good);
  dom.resultMissCount.textContent = String(result.miss);

  dom.resultAvgOffset.textContent = formatSignedMs(result.avgOffsetMs, 1);
  dom.resultEarlyCount.textContent = String(result.earlyCount);
  dom.resultLateCount.textContent = String(result.lateCount);

  // 根据完整演奏与断点试玩分别排版行动按钮
  if (isPlaytest || fromEditor) {
    dom.resultPrimaryActionBtn.textContent = "返回制谱器";
    dom.resultPrimaryActionBtn.dataset.resultAction = "backEditor";
    dom.resultSecondaryActionBtn.textContent = "重玩本段";
    dom.resultSecondaryActionBtn.dataset.resultAction = "replay";
  } else {
    dom.resultPrimaryActionBtn.textContent = "再来一局";
    dom.resultPrimaryActionBtn.dataset.resultAction = "replay";
    dom.resultSecondaryActionBtn.textContent = "在制谱器中编辑";
    dom.resultSecondaryActionBtn.dataset.resultAction = "openEditor";
  }

  dom.resultPlayerNameInput.value = appState.prefs.playerName;
  dom.resultNicknameRow.hidden = isPlaytest;
  dom.resultOverlay.hidden = false;

  // 断点试玩或空谱面不提交排行榜
  if (isPlaytest) {
    dom.resultSubmitStatus.textContent = "断点试玩成绩不计入正式排行榜，可随时返回制谱器继续调整。";
    return;
  }

  const totalNotes = Array.isArray(chart.notes) ? chart.notes.length : 0;
  if (totalNotes === 0 || result.expectedJudgements <= 0) {
    dom.resultSubmitStatus.textContent = "当前谱面尚未包含音符，本次演奏不计入排行榜。";
    return;
  }

  dom.resultSubmitStatus.textContent = `正在以「${appState.prefs.playerName}」身份提交成绩…`;

  try {
    const res = await apiClient.submitScore({
      songId: song.id,
      chartId: chart.id,
      playerName: appState.prefs.playerName,
      perfect: result.perfect,
      great: result.great,
      good: result.good,
      miss: result.miss,
      maxCombo: result.maxCombo
    });

    if (res?.record) {
      const prevBest = appState.chartBestScoreCache.get(chart.id);
      if (res.isNewBest || !prevBest || res.record.score > prevBest.score) {
        appState.chartBestScoreCache.set(chart.id, res.record);
      }
    }

    if (res?.isNewBest) {
      dom.resultNewBestBadge.hidden = false;
      dom.resultSubmitStatus.textContent = `成绩已入榜（${appState.prefs.playerName}）——恭喜刷新个人纪录！`;
      showToast("恭喜刷新个人纪录！", "success");
    } else {
      dom.resultSubmitStatus.textContent = `成绩已记录至排行榜（玩家：${appState.prefs.playerName}）。`;
    }

    if (chart.id === appState.selectedChartId) {
      loadLeaderboardForSelectedChart();
    }
  } catch (err) {
    dom.resultSubmitStatus.textContent = err?.message || "成绩提交未成功，请稍后重试。";
  }
}

// ---------------------------------------------------------------------------
// 内嵌制谱器管理（支持断点试玩无损往返）
// ---------------------------------------------------------------------------
function isAnyHostModalOpen() {
  return [
    dom.uploadModal,
    dom.uploadSuccessModal,
    dom.newChartModal,
    dom.confirmModal,
    dom.settingsModal
  ].some((el) => el && !el.hidden);
}

function ensureEditorInstance() {
  if (appState.editorInstance) return appState.editorInstance;

  appState.editorInstance = createChartEditor(dom.editorMount, {
    soundFx,
    keyBindings: appState.prefs.keyBindings,
    volumes: appState.prefs.volumes,
    isHostModalOpen: isAnyHostModalOpen,

    onOpenSettings() {
      syncSettingsUI();
      resetCalibrationDisplay();
      switchSettingsTab("keys");
      openModal(dom.settingsModal);
    },

    onVolumesChange(partialVolumes) {
      if (!partialVolumes || typeof partialVolumes !== "object") return;
      if (partialVolumes.master !== undefined) {
        appState.prefs.volumes.master = clampNumber(partialVolumes.master, 0, 1, appState.prefs.volumes.master);
      }
      if (partialVolumes.music !== undefined) {
        appState.prefs.volumes.music = clampNumber(partialVolumes.music, 0, 1, appState.prefs.volumes.music);
      }
      if (partialVolumes.sfx !== undefined) {
        appState.prefs.volumes.sfx = clampNumber(partialVolumes.sfx, 0, 1, appState.prefs.volumes.sfx);
      }
      if (partialVolumes.metronome !== undefined) {
        appState.prefs.volumes.metronome = clampNumber(
          partialVolumes.metronome,
          0,
          1,
          appState.prefs.volumes.metronome
        );
      }
      syncSettingsUI();
      applyPreferencesLive();
    },

    async onSaveChart(draftChart) {
      if (!draftChart?.id) {
        throw new Error("当前谱面信息无效，无法保存");
      }
      const res = await apiClient.updateChart(draftChart.id, draftChart);
      const saved = res?.chart || res;
      if (saved) {
        patchChartInSongsCache(saved);
        appState.editorLoadedChartId = saved.id;
        renderSelectedSongDetails();
      }
      return saved;
    },

    async onSaveSongMeta({ songId, bpm, offsetMs }) {
      const res = await apiClient.updateSong(songId, { bpm, offsetMs });
      const updated = res?.song || res;
      if (updated) {
        patchSongInCache(updated);
        renderSongList();
        renderSelectedSongDetails();
      }
      return updated;
    },

    onExportChart(chartId) {
      if (!chartId) {
        showToast("当前谱面尚未入库，无法导出", "warn");
        return;
      }
      const url = apiClient.getChartExportUrl(chartId);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      showToast("已开始下载标准谱面文件", "success");
    },

    async onImportChart(file) {
      const text = await file.text();
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error("所选谱面文件格式无效，请选择标准谱面文件");
      }
      const songId = appState.editorLoadedSongId || appState.selectedSongId;
      if (!songId) {
        throw new Error("缺少当前所属曲目信息");
      }
      const rawChart =
        parsed && typeof parsed === "object" && parsed.chart && typeof parsed.chart === "object"
          ? parsed.chart
          : parsed;
      const res = await apiClient.importChart({ songId, chart: rawChart });
      const imported = res?.chart;
      if (imported) {
        patchChartInSongsCache(imported);
        appState.selectedSongId = imported.songId;
        appState.selectedChartId = imported.id;
        appState.editorLoadedChartId = imported.id;
        await refreshLibrary({
          preferSongId: imported.songId,
          preferChartId: imported.id,
          silent: true
        });
      }
      return imported;
    },

    onPlaytestFrom(draftChart, playtestStartMs) {
      const song =
        appState.songs.find((s) => s.id === (draftChart.songId || appState.editorLoadedSongId)) ||
        getSelectedSong();
      if (!song) {
        showToast("未找到对应曲目音频，无法试玩", "error");
        return;
      }
      // 暂停并隐藏制谱器层，保留实例、编辑草稿与完整 Undo 栈
      appState.editorInstance?.pause();
      appState.editorSuspendedForPlaytest = true;
      startPlaySession({
        song,
        chart: draftChart,
        startTimeMs: Math.max(0, Math.round(Number(playtestStartMs) || 0)),
        isPlaytest: true,
        fromEditor: true
      });
    },

    onClose() {
      appState.editorSuspendedForPlaytest = false;
      setStudioMode("lobby");
      refreshLibrary({
        preferSongId: appState.editorLoadedSongId || appState.selectedSongId,
        preferChartId: appState.editorLoadedChartId || appState.selectedChartId,
        silent: true
      });
    }
  });

  return appState.editorInstance;
}

async function openEditorForChart(song, chart) {
  if (!song || !chart) {
    showToast("请先选择有效的曲目与谱面", "warn");
    return;
  }

  closeAllModals();
  rhythmEngine.stop();
  appState.activePlayContext = null;
  appState.editorSuspendedForPlaytest = false;

  // 先显示制谱器层，再调用 load，确保 Canvas 测量宽高非零
  setStudioMode("editor");

  const editor = ensureEditorInstance();
  editor.setKeyBindings(appState.prefs.keyBindings);
  editor.setVolumes?.(appState.prefs.volumes);
  editor.load({ song, chart });
  appState.editorLoadedSongId = song.id;
  appState.editorLoadedChartId = chart.id;
}

async function openEditorForSelectedChart() {
  const song = getSelectedSong();
  const chartSummary = getSelectedChartSummary();
  if (!song || !chartSummary) {
    showToast("请先选择一张谱面", "warn");
    return;
  }

  try {
    const fullChart = await ensureFullChart(chartSummary.id, { forceRefresh: true });
    if (!fullChart) {
      showToast("未能载入谱面数据", "error");
      return;
    }
    await openEditorForChart(song, fullChart);
  } catch (err) {
    showToast(err?.message || "载入谱面失败，请稍后重试", "error");
  }
}

// ---------------------------------------------------------------------------
// 弹窗管理
// ---------------------------------------------------------------------------
function openModal(modalEl) {
  if (!modalEl) return;
  modalEl.hidden = false;
}

function closeModal(modalEl) {
  if (!modalEl || modalEl.hidden) return;
  if (modalEl === dom.settingsModal) {
    cancelKeyRecording();
    stopCalibrationWizard();
  }
  modalEl.hidden = true;
}

function closeAllModals() {
  closeModal(dom.uploadModal);
  closeModal(dom.uploadSuccessModal);
  closeModal(dom.newChartModal);
  closeModal(dom.confirmModal);
  closeModal(dom.settingsModal);
}

function openConfirmDialog({ title, message, confirmLabel = "确认删除", onConfirm }) {
  dom.confirmModalTitle.textContent = title;
  dom.confirmModalMessage.textContent = message;
  dom.confirmProceedBtn.textContent = confirmLabel;
  appState.confirmCallback = onConfirm;
  openModal(dom.confirmModal);
}

// ---------------------------------------------------------------------------
// 上传本地音频闭环
// ---------------------------------------------------------------------------
function resetUploadModal() {
  appState.pendingUploadFile = null;
  appState.pendingUploadDurationMs = 0;
  appState.uploadProbing = false;
  appState.uploadSubmitting = false;

  dom.uploadForm.reset();
  dom.uploadFileInput.value = "";
  dom.uploadBpmInput.value = "120";
  dom.uploadOffsetInput.value = "0";
  dom.uploadDurationReadout.value = "待选择音频";
  dom.dropzonePrimaryText.textContent = "点击选择音频文件，或将音频拖拽至此";
  dom.dropzoneSecondaryText.textContent = "系统将自动读取音频准确时长并生成初始谱面";
  dom.uploadErrorText.hidden = true;
  dom.uploadErrorText.textContent = "";
  dom.uploadSubmitBtn.disabled = false;
  dom.uploadSubmitBtn.textContent = "上传并创建谱面";
}

function setUploadError(message) {
  if (!message) {
    dom.uploadErrorText.hidden = true;
    dom.uploadErrorText.textContent = "";
    return;
  }
  dom.uploadErrorText.textContent = message;
  dom.uploadErrorText.hidden = false;
}

async function handleSelectedUploadFile(file) {
  setUploadError("");
  if (!file) return;

  const ext = getFileExtension(file.name);
  if (!ALLOWED_AUDIO_EXTENSIONS.includes(ext)) {
    setUploadError("不支持该音频格式，请选择 MP3、WAV、OGG、M4A 或 WebM 文件。");
    return;
  }

  if (file.size > MAX_AUDIO_SIZE_BYTES) {
    setUploadError("音频文件体积超过 50MB 上限，请压缩后再试。");
    return;
  }

  appState.pendingUploadFile = file;
  appState.pendingUploadDurationMs = 0;
  appState.uploadProbing = true;

  const sizeMb = (file.size / (1024 * 1024)).toFixed(2);
  dom.dropzonePrimaryText.textContent = file.name;
  dom.dropzoneSecondaryText.textContent = `${sizeMb} MB · 正在探测音频时长…`;
  dom.uploadDurationReadout.value = "探测中…";

  if (!dom.uploadTitleInput.value.trim()) {
    dom.uploadTitleInput.value = stripFileExtension(file.name);
  }

  const durationMs = await probeLocalAudioDurationMs(file);
  // 若用户在探测期间切换了文件则忽略旧结果
  if (appState.pendingUploadFile !== file) return;

  appState.uploadProbing = false;
  appState.pendingUploadDurationMs = durationMs;

  if (durationMs > 0) {
    dom.uploadDurationReadout.value = `${formatDurationMs(durationMs)}（${durationMs} ms）`;
    dom.dropzoneSecondaryText.textContent = `${sizeMb} MB · 已读取时长 ${formatDurationMs(durationMs)}`;
  } else {
    dom.uploadDurationReadout.value = "将在制谱器中自动解析";
    dom.dropzoneSecondaryText.textContent = `${sizeMb} MB · 已就绪`;
  }
}

async function handleUploadSubmit(event) {
  event.preventDefault();
  if (appState.uploadSubmitting) return;
  setUploadError("");

  if (!appState.pendingUploadFile) {
    setUploadError("请先选择或拖入需要上传的本地音频文件。");
    return;
  }

  const title = sanitizeText(dom.uploadTitleInput.value, 120, "");
  if (!title) {
    setUploadError("请填写曲目名称。");
    dom.uploadTitleInput.focus();
    return;
  }

  const bpm = Number(dom.uploadBpmInput.value);
  if (!Number.isFinite(bpm) || bpm < 30 || bpm > 320) {
    setUploadError("基准 BPM 须在 30 至 320 之间。");
    dom.uploadBpmInput.focus();
    return;
  }

  const offsetMs = Math.round(Number(dom.uploadOffsetInput.value) || 0);
  if (offsetMs < -10000 || offsetMs > 10000) {
    setUploadError("初始偏移须在 -10000 至 10000 毫秒之间。");
    dom.uploadOffsetInput.focus();
    return;
  }

  const artist = sanitizeText(dom.uploadArtistInput.value, 80, "");

  const formData = new FormData();
  formData.append("audio", appState.pendingUploadFile, appState.pendingUploadFile.name);
  formData.append("title", title);
  formData.append("artist", artist);
  formData.append("bpm", String(bpm));
  formData.append("offsetMs", String(offsetMs));
  formData.append("durationMs", String(appState.pendingUploadDurationMs || 0));

  appState.uploadSubmitting = true;
  dom.uploadSubmitBtn.disabled = true;
  dom.uploadSubmitBtn.textContent = "上传中…";

  try {
    const res = await apiClient.uploadSong(formData);
    const createdSong = res?.song;
    const defaultChart = res?.defaultChart;

    if (defaultChart) {
      appState.chartDetailCache.set(defaultChart.id, defaultChart);
    }

    closeModal(dom.uploadModal);
    await refreshLibrary({
      preferSongId: createdSong?.id,
      preferChartId: defaultChart?.id,
      silent: true
    });

    showToast(`曲目「${createdSong?.title || title}」已入库`, "success");
    dom.uploadSuccessDesc.textContent = `已为「${createdSong?.title || title}」创建初始谱面（${defaultChart?.name || "Standard"}）`;
    openModal(dom.uploadSuccessModal);
  } catch (err) {
    setUploadError(err?.message || "上传音频失败，请稍后重试。");
  } finally {
    appState.uploadSubmitting = false;
    dom.uploadSubmitBtn.disabled = false;
    dom.uploadSubmitBtn.textContent = "上传并创建谱面";
  }
}

// ---------------------------------------------------------------------------
// 新建谱面与删除曲目/谱面
// ---------------------------------------------------------------------------
function openNewChartModal() {
  const song = getSelectedSong();
  if (!song) {
    showToast("请先选择所属曲目", "warn");
    return;
  }
  dom.newChartForm.reset();
  dom.newChartSongHint.textContent = `所属曲目：${song.title}（${song.bpm} BPM）`;
  dom.newChartNameInput.value = `Custom ${(song.charts?.length || 0) + 1}`;
  dom.newChartDifficultySelect.value = "normal";
  dom.newChartLevelInput.value = "6";
  dom.newChartAuthorInput.value = appState.prefs.playerName || "工作室创作者";
  dom.newChartErrorText.hidden = true;
  dom.newChartErrorText.textContent = "";
  openModal(dom.newChartModal);
  dom.newChartNameInput.focus();
}

async function handleNewChartSubmit(event) {
  event.preventDefault();
  const song = getSelectedSong();
  if (!song) return;

  const name = sanitizeText(dom.newChartNameInput.value, 80, "");
  if (!name) {
    dom.newChartErrorText.textContent = "请输入谱面名称。";
    dom.newChartErrorText.hidden = false;
    return;
  }

  const difficulty = dom.newChartDifficultySelect.value || "normal";
  const level = Math.round(clampNumber(dom.newChartLevelInput.value, 1, 15, 5));
  const author = sanitizeText(dom.newChartAuthorInput.value, 60, appState.prefs.playerName || "工作室创作者");

  dom.newChartSubmitBtn.disabled = true;
  dom.newChartSubmitBtn.textContent = "创建中…";
  dom.newChartErrorText.hidden = true;

  try {
    const res = await apiClient.createChart({
      songId: song.id,
      name,
      difficulty,
      level,
      author,
      bpm: song.bpm,
      offsetMs: song.offsetMs || 0,
      noteSpeed: 1.0,
      notes: [],
      bpmChanges: []
    });

    const createdChart = res?.chart;
    closeModal(dom.newChartModal);

    if (createdChart) {
      appState.chartDetailCache.set(createdChart.id, createdChart);
      await refreshLibrary({
        preferSongId: song.id,
        preferChartId: createdChart.id,
        silent: true
      });
      showToast(`谱面「${createdChart.name}」已创建`, "success");
      const latestSong = getSelectedSong() || song;
      await openEditorForChart(latestSong, createdChart);
    }
  } catch (err) {
    dom.newChartErrorText.textContent = err?.message || "创建谱面失败，请检查表单内容。";
    dom.newChartErrorText.hidden = false;
  } finally {
    dom.newChartSubmitBtn.disabled = false;
    dom.newChartSubmitBtn.textContent = "创建并打开";
  }
}

function requestDeleteSelectedSong() {
  const song = getSelectedSong();
  if (!song || song.builtin) return;

  openConfirmDialog({
    title: "删除曲目",
    message: `确定永久删除曲目「${song.title}」吗？该操作将同时清理关联的全部谱面、排行榜成绩与本地音频文件，且无法撤销。`,
    confirmLabel: "确认删除曲目",
    async onConfirm() {
      try {
        await apiClient.deleteSong(song.id);
        for (const c of song.charts || []) {
          appState.chartDetailCache.delete(c.id);
          appState.chartBestScoreCache.delete(c.id);
        }
        if (appState.editorLoadedSongId === song.id && appState.editorInstance) {
          appState.editorInstance.destroy();
          appState.editorInstance = null;
          appState.editorLoadedSongId = null;
          appState.editorLoadedChartId = null;
        }
        showToast(`已删除曲目「${song.title}」`, "success");
        await refreshLibrary({ silent: true });
      } catch (err) {
        showToast(err?.message || "删除曲目失败", "error");
      }
    }
  });
}

function requestDeleteChart(chartId) {
  const song = getSelectedSong();
  const chart = song?.charts?.find((c) => c.id === chartId);
  if (!song || !chart) return;
  if (song.builtin && chart.id === "chart-demo-normal") {
    showToast("内置演示谱面不可删除", "warn");
    return;
  }

  openConfirmDialog({
    title: "删除谱面",
    message: `确定删除谱面「${chart.name}」及其全部排行榜记录吗？此操作无法撤销。`,
    confirmLabel: "确认删除谱面",
    async onConfirm() {
      try {
        await apiClient.deleteChart(chart.id);
        appState.chartDetailCache.delete(chart.id);
        appState.chartBestScoreCache.delete(chart.id);
        if (appState.editorLoadedChartId === chart.id && appState.editorInstance) {
          appState.editorInstance.destroy();
          appState.editorInstance = null;
          appState.editorLoadedSongId = null;
          appState.editorLoadedChartId = null;
        }
        showToast(`已删除谱面「${chart.name}」`, "success");
        await refreshLibrary({ preferSongId: song.id, silent: true });
      } catch (err) {
        showToast(err?.message || "删除谱面失败", "error");
      }
    }
  });
}

// ---------------------------------------------------------------------------
// 设置面板：自定义改键、音效音量、流速偏移与延迟校准向导
// ---------------------------------------------------------------------------
function syncSettingsUI() {
  const p = appState.prefs;
  dom.settingPlayerName.value = p.playerName;

  dom.keySlotUpper0.textContent = formatKeyCode(p.keyBindings.upper[0]);
  dom.keySlotUpper1.textContent = formatKeyCode(p.keyBindings.upper[1]);
  dom.keySlotLower0.textContent = formatKeyCode(p.keyBindings.lower[0]);
  dom.keySlotLower1.textContent = formatKeyCode(p.keyBindings.lower[1]);
  dom.settingMouseEnabled.checked = Boolean(p.keyBindings.mouseEnabled);

  const masterPct = Math.round(p.volumes.master * 100);
  const musicPct = Math.round(p.volumes.music * 100);
  const sfxPct = Math.round(p.volumes.sfx * 100);
  const metroPct = Math.round(p.volumes.metronome * 100);

  dom.settingMasterVolume.value = String(masterPct);
  dom.masterVolumeValue.textContent = `${masterPct}%`;
  dom.settingMusicVolume.value = String(musicPct);
  dom.musicVolumeValue.textContent = `${musicPct}%`;
  dom.settingSfxVolume.value = String(sfxPct);
  dom.sfxVolumeValue.textContent = `${sfxPct}%`;
  dom.settingMetronomeVolume.value = String(metroPct);
  dom.metronomeVolumeValue.textContent = `${metroPct}%`;

  dom.settingNoteSpeed.value = String(p.noteSpeedMultiplier);
  dom.noteSpeedValue.textContent = `${p.noteSpeedMultiplier.toFixed(2)}x`;

  dom.settingCalibrationRange.value = String(p.calibrationMs);
  dom.settingCalibrationNumber.value = String(p.calibrationMs);
}

function applyPreferencesLive() {
  savePreferences(appState.prefs);
  soundFx.setVolumes(appState.prefs.volumes);
  const effectiveMusic = clampNumber(
    appState.prefs.volumes.master * appState.prefs.volumes.music,
    0,
    1,
    0.765
  );
  rhythmEngine.setMusicVolume(effectiveMusic);
  rhythmEngine.setKeyBindings(appState.prefs.keyBindings);
  rhythmEngine.setCalibrationMs(appState.prefs.calibrationMs);
  rhythmEngine.setNoteSpeedMultiplier(appState.prefs.noteSpeedMultiplier);
  if (appState.editorInstance) {
    appState.editorInstance.setKeyBindings(appState.prefs.keyBindings);
    appState.editorInstance.setVolumes?.(appState.prefs.volumes);
  }
  updateHudKeyStripLabels();
}

function switchSettingsTab(tabName) {
  if (tabName !== "calibration") {
    stopCalibrationWizard();
  }
  if (tabName !== "keys") {
    cancelKeyRecording();
  }
  document.querySelectorAll("[data-settings-tab]").forEach((btn) => {
    const active = btn.dataset.settingsTab === tabName;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll("[data-settings-pane]").forEach((pane) => {
    pane.hidden = pane.dataset.settingsPane !== tabName;
  });
}

function getKeySlotButton(lane, slot) {
  if (lane === "upper") return slot === 0 ? dom.keySlotUpper0 : dom.keySlotUpper1;
  return slot === 0 ? dom.keySlotLower0 : dom.keySlotLower1;
}

function cancelKeyRecording() {
  if (!appState.recordingBind) return;
  const { lane, slot } = appState.recordingBind;
  const btn = getKeySlotButton(lane, slot);
  btn.classList.remove("is-recording");
  appState.recordingBind = null;
  syncSettingsUI();
  dom.keybindHint.textContent = "点击任意键位按钮后按下新按键即可完成绑定，按 Esc 可取消录制。";
}

function beginKeyRecording(lane, slot) {
  cancelKeyRecording();
  appState.recordingBind = { lane, slot };
  const btn = getKeySlotButton(lane, slot);
  btn.classList.add("is-recording");
  btn.textContent = "请按下按键…";
  dom.keybindHint.textContent = "正在等待按键输入（Esc 取消，自动避免与其它轨道按键冲突）。";
}

function handleKeyRecordingKeyDown(event) {
  if (!appState.recordingBind) return false;
  event.preventDefault();
  event.stopPropagation();

  if (event.code === "Escape") {
    cancelKeyRecording();
    return true;
  }

  // 忽略纯修饰键与系统功能键
  if (
    !event.code ||
    event.code.startsWith("Shift") ||
    event.code.startsWith("Control") ||
    event.code.startsWith("Alt") ||
    event.code.startsWith("Meta") ||
    event.code === "Tab"
  ) {
    dom.keybindHint.textContent = "请使用字母、数字、方向键或标点键作为演奏按键。";
    return true;
  }

  const { lane, slot } = appState.recordingBind;
  const newCode = event.code;
  const kb = appState.prefs.keyBindings;

  // 冲突检测：检查其余 3 个槽位是否已占用
  const conflicts = [
    { lane: "upper", slot: 0, code: kb.upper[0] },
    { lane: "upper", slot: 1, code: kb.upper[1] },
    { lane: "lower", slot: 0, code: kb.lower[0] },
    { lane: "lower", slot: 1, code: kb.lower[1] }
  ].some((item) => !(item.lane === lane && item.slot === slot) && item.code === newCode);

  if (conflicts) {
    dom.keybindHint.textContent = `按键「${formatKeyCode(newCode)}」已被其他键位占用，请选择其他按键。`;
    return true;
  }

  kb[lane][slot] = newCode;
  cancelKeyRecording();
  applyPreferencesLive();
  showToast(`已将${lane === "upper" ? "上轨" : "下轨"}键位 ${slot + 1} 设置为 ${formatKeyCode(newCode)}`, "success");
  return true;
}

// ---------------------------------------------------------------------------
// 音画延迟校准向导（基于 createCalibrationRunner）
// ---------------------------------------------------------------------------
function flashCalibrationRing(className) {
  dom.calibrationRing.classList.remove("is-beat", "is-tap");
  void dom.calibrationRing.offsetWidth;
  dom.calibrationRing.classList.add(className);
  clearTimeout(appState.calibrationPulseTimer);
  appState.calibrationPulseTimer = setTimeout(() => {
    dom.calibrationRing.classList.remove("is-beat", "is-tap");
  }, 150);
}

function renderCalibrationSamples(samples) {
  dom.calibrationSamplesList.innerHTML = samples
    .map((delta) => {
      const cls = delta <= -10 ? "is-fast" : delta >= 10 ? "is-late" : "";
      return `<span class="cal-sample-chip ${cls}">${formatSignedMs(delta, 0)}</span>`;
    })
    .join("");
}

function resetCalibrationDisplay() {
  appState.calibrationRecommendedMs = null;
  dom.calibrationPadTitle.textContent = "等待开始";
  dom.calibrationPadSub.textContent = "点击「开始校准」后随稳定节拍敲击空格键或此处 10 次";
  dom.calibrationProgressText.textContent = `0 / ${CALIBRATION_SAMPLE_TARGET}`;
  dom.calibrationLastDelta.textContent = "-- ms";
  dom.calibrationRecommendedText.textContent = `${appState.prefs.calibrationMs} ms`;
  dom.calibrationSamplesList.innerHTML = "";
  dom.calibrationStartBtn.hidden = false;
  dom.calibrationStopBtn.hidden = true;
  dom.calibrationApplyBtn.disabled = true;
}

function stopCalibrationWizard() {
  if (appState.calibrationRunner) {
    appState.calibrationRunner.stop();
    appState.calibrationRunner = null;
  }
  dom.calibrationStartBtn.hidden = false;
  dom.calibrationStopBtn.hidden = true;
}

async function startCalibrationWizard() {
  if (appState.mode === "editor" && appState.editorInstance) {
    appState.editorInstance.pause();
  }
  blurActiveElement();
  stopCalibrationWizard();
  appState.calibrationRecommendedMs = null;
  dom.calibrationSamplesList.innerHTML = "";
  dom.calibrationProgressText.textContent = `0 / ${CALIBRATION_SAMPLE_TARGET}`;
  dom.calibrationLastDelta.textContent = "-- ms";
  dom.calibrationApplyBtn.disabled = true;
  dom.calibrationStartBtn.hidden = true;
  dom.calibrationStopBtn.hidden = false;
  dom.calibrationPadTitle.textContent = "准备预备拍…";
  dom.calibrationPadSub.textContent = "先聆听 4 拍稳定节拍，随后跟随敲击";

  const runner = createCalibrationRunner({
    soundFx,
    bpm: 120,
    sampleTarget: CALIBRATION_SAMPLE_TARGET,
    warmupBeats: 4,
    onBeat({ isWarmup, remainingWarmup, sampleCount, sampleTarget }) {
      flashCalibrationRing("is-beat");
      if (isWarmup) {
        dom.calibrationPadTitle.textContent = `预备 ${remainingWarmup}`;
        dom.calibrationPadSub.textContent = "感受节拍节奏，预备结束后开始敲击";
      } else {
        dom.calibrationPadTitle.textContent = `请随节拍敲击`;
        dom.calibrationPadSub.textContent = `按空格键或点击圆盘（已完成 ${sampleCount} / ${sampleTarget}）`;
      }
    },
    onSample({ deltaMs, sampleCount, sampleTarget, recommendedOffsetMs, samples }) {
      flashCalibrationRing("is-tap");
      dom.calibrationProgressText.textContent = `${sampleCount} / ${sampleTarget}`;
      dom.calibrationLastDelta.textContent = formatSignedMs(deltaMs, 0);
      dom.calibrationRecommendedText.textContent = formatSignedMs(recommendedOffsetMs, 0);
      appState.calibrationRecommendedMs = recommendedOffsetMs;
      dom.calibrationApplyBtn.disabled = false;
      renderCalibrationSamples(samples);
    },
    onComplete({ recommendedOffsetMs, avgOffsetMs, samples }) {
      appState.calibrationRunner = null;
      appState.calibrationRecommendedMs = recommendedOffsetMs;
      dom.calibrationStartBtn.hidden = false;
      dom.calibrationStartBtn.textContent = "重新校准";
      dom.calibrationStopBtn.hidden = true;
      dom.calibrationApplyBtn.disabled = false;
      dom.calibrationPadTitle.textContent = "校准完成";
      dom.calibrationPadSub.textContent = `平均偏移 ${formatSignedMs(avgOffsetMs, 1)}，点击下方按钮即可应用`;
      dom.calibrationRecommendedText.textContent = formatSignedMs(recommendedOffsetMs, 0);
      renderCalibrationSamples(samples);
      showToast(`延迟校准完成，推荐偏移 ${formatSignedMs(recommendedOffsetMs, 0)}`, "success");
    }
  });

  appState.calibrationRunner = runner;
  await runner.start();
}

// ---------------------------------------------------------------------------
// 统一事件绑定
// ---------------------------------------------------------------------------
function bindEvents() {
  // 按车铃互动（大厅与演奏 HUD 均可触发）
  const ringBell = () => {
    blurActiveElement();
    soundFx.unlock();
    stage.triggerBell();
    soundFx.playBell();
  };
  dom.bellBtn.addEventListener("click", ringBell);
  dom.hudBellBtn.addEventListener("click", ringBell);

  // 顶栏按钮
  dom.openUploadBtn.addEventListener("click", () => {
    resetUploadModal();
    openModal(dom.uploadModal);
  });
  dom.drawerUploadBtn.addEventListener("click", () => {
    resetUploadModal();
    openModal(dom.uploadModal);
  });

  dom.openEditorTopBtn.addEventListener("click", openEditorForSelectedChart);
  dom.openEditorBtn.addEventListener("click", openEditorForSelectedChart);
  dom.dockEditorBtn.addEventListener("click", openEditorForSelectedChart);

  dom.toggleLibraryBtn.addEventListener("click", () => {
    appState.libraryOpen = !appState.libraryOpen;
    updateLibraryDrawerVisibility();
  });
  dom.drawerCloseBtn.addEventListener("click", () => {
    appState.libraryOpen = false;
    updateLibraryDrawerVisibility();
  });
  dom.dockExpandLibBtn.addEventListener("click", () => {
    appState.libraryOpen = true;
    updateLibraryDrawerVisibility();
  });

  dom.openSettingsBtn.addEventListener("click", () => {
    syncSettingsUI();
    resetCalibrationDisplay();
    switchSettingsTab("keys");
    openModal(dom.settingsModal);
  });

  // 曲库列表与谱面选择委托
  dom.refreshSongsBtn.addEventListener("click", () => refreshLibrary());

  dom.songList.addEventListener("click", async (event) => {
    const card = event.target.closest("[data-song-id]");
    if (!card) return;
    const nextSongId = card.dataset.songId;
    if (nextSongId === appState.selectedSongId) return;

    appState.selectedSongId = nextSongId;
    const song = getSelectedSong();
    appState.selectedChartId = song?.charts?.[0]?.id || null;
    renderSongList();
    renderSelectedSongDetails();
    await Promise.all([loadBestScoresForSelectedSong(), loadLeaderboardForSelectedChart()]);
  });

  dom.chartList.addEventListener("click", async (event) => {
    const delBtn = event.target.closest("[data-delete-chart-id]");
    if (delBtn) {
      event.stopPropagation();
      requestDeleteChart(delBtn.dataset.deleteChartId);
      return;
    }
    const card = event.target.closest("[data-chart-id]");
    if (!card) return;
    const nextChartId = card.dataset.chartId;
    if (nextChartId === appState.selectedChartId) return;

    appState.selectedChartId = nextChartId;
    renderSelectedSongDetails();
    await loadLeaderboardForSelectedChart();
  });

  dom.chartList.addEventListener("keydown", async (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const card = event.target.closest("[data-chart-id]");
    if (!card) return;
    event.preventDefault();
    const nextChartId = card.dataset.chartId;
    if (nextChartId === appState.selectedChartId) return;
    appState.selectedChartId = nextChartId;
    renderSelectedSongDetails();
    await loadLeaderboardForSelectedChart();
  });

  dom.startPlayBtn.addEventListener("click", startSelectedChartPlay);
  dom.dockPlayBtn.addEventListener("click", startSelectedChartPlay);
  dom.openNewChartBtn.addEventListener("click", openNewChartModal);
  dom.deleteSongBtn.addEventListener("click", requestDeleteSelectedSong);

  // 演奏 HUD 按钮（点击后立即失焦，避免 button 焦点拦截演奏键盘输入）
  dom.hudPauseBtn.addEventListener("click", () => {
    blurActiveElement();
    const engState = rhythmEngine.getState();
    if (engState === "playing") rhythmEngine.pause();
    else if (engState === "paused") rhythmEngine.resume();
  });
  dom.hudRestartBtn.addEventListener("click", () => {
    blurActiveElement();
    restartActivePlay();
  });
  dom.hudBackToEditorBtn.addEventListener("click", () => {
    blurActiveElement();
    returnFromPlaytestToEditor();
  });

  // 暂停遮罩按钮
  dom.pauseResumeBtn.addEventListener("click", () => {
    blurActiveElement();
    rhythmEngine.resume();
  });
  dom.pauseRestartBtn.addEventListener("click", () => {
    blurActiveElement();
    restartActivePlay();
  });
  dom.pauseBackEditorBtn.addEventListener("click", () => {
    blurActiveElement();
    returnFromPlaytestToEditor();
  });
  dom.pauseExitBtn.addEventListener("click", () => {
    blurActiveElement();
    exitPlayToLobby();
  });

  // 结算弹窗玩家昵称快速修改
  const applyResultNickname = () => {
    const nextName = sanitizeText(dom.resultPlayerNameInput.value, 60, DEFAULT_PREFS.playerName);
    appState.prefs.playerName = nextName;
    dom.resultPlayerNameInput.value = nextName;
    dom.settingPlayerName.value = nextName;
    applyPreferencesLive();
    showToast(`玩家昵称已更新为「${nextName}」，将在后续演奏生效`, "success");
  };
  dom.resultUpdateNameBtn.addEventListener("click", applyResultNickname);
  dom.resultPlayerNameInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      applyResultNickname();
    }
  });

  // 结算弹窗按钮
  dom.resultPrimaryActionBtn.addEventListener("click", () => {
    const action = dom.resultPrimaryActionBtn.dataset.resultAction;
    if (action === "backEditor") {
      returnFromPlaytestToEditor();
    } else {
      restartActivePlay();
    }
  });

  dom.resultSecondaryActionBtn.addEventListener("click", () => {
    const action = dom.resultSecondaryActionBtn.dataset.resultAction;
    if (action === "replay") {
      restartActivePlay();
    } else if (appState.activePlayContext) {
      const { song, chart } = appState.activePlayContext;
      openEditorForChart(song, chart);
    } else {
      openEditorForSelectedChart();
    }
  });

  dom.resultBackLibraryBtn.addEventListener("click", exitPlayToLobby);

  // 上传音频弹窗交互
  dom.uploadDropzone.addEventListener("click", () => dom.uploadFileInput.click());
  dom.uploadDropzone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      dom.uploadFileInput.click();
    }
  });
  dom.uploadFileInput.addEventListener("change", () => {
    const file = dom.uploadFileInput.files?.[0];
    if (file) handleSelectedUploadFile(file);
  });

  dom.uploadDropzone.addEventListener("dragover", (event) => {
    event.preventDefault();
    dom.uploadDropzone.classList.add("is-dragover");
  });
  dom.uploadDropzone.addEventListener("dragleave", () => {
    dom.uploadDropzone.classList.remove("is-dragover");
  });
  dom.uploadDropzone.addEventListener("drop", (event) => {
    event.preventDefault();
    dom.uploadDropzone.classList.remove("is-dragover");
    const file = event.dataTransfer?.files?.[0];
    if (file) handleSelectedUploadFile(file);
  });

  dom.uploadForm.addEventListener("submit", handleUploadSubmit);

  dom.uploadGoEditorBtn.addEventListener("click", () => {
    closeModal(dom.uploadSuccessModal);
    openEditorForSelectedChart();
  });

  // 新建谱面表单
  dom.newChartForm.addEventListener("submit", handleNewChartSubmit);

  // 确认删除弹窗
  dom.confirmCancelBtn.addEventListener("click", () => {
    appState.confirmCallback = null;
    closeModal(dom.confirmModal);
  });
  dom.confirmProceedBtn.addEventListener("click", async () => {
    const fn = appState.confirmCallback;
    appState.confirmCallback = null;
    closeModal(dom.confirmModal);
    if (typeof fn === "function") {
      await fn();
    }
  });

  // 通用关闭弹窗按钮与遮罩点击
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = byId(btn.dataset.closeModal);
      closeModal(target);
    });
  });

  [dom.uploadModal, dom.uploadSuccessModal, dom.newChartModal, dom.confirmModal, dom.settingsModal].forEach(
    (backdrop) => {
      backdrop.addEventListener("click", (event) => {
        if (event.target === backdrop) {
          closeModal(backdrop);
        }
      });
    }
  );

  // 设置面板分页切换
  document.querySelectorAll("[data-settings-tab]").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => switchSettingsTab(tabBtn.dataset.settingsTab));
  });

  // 玩家昵称
  dom.settingPlayerName.addEventListener("change", () => {
    appState.prefs.playerName = sanitizeText(dom.settingPlayerName.value, 60, DEFAULT_PREFS.playerName);
    dom.settingPlayerName.value = appState.prefs.playerName;
    applyPreferencesLive();
  });

  // 键位槽位录制与恢复默认
  [dom.keySlotUpper0, dom.keySlotUpper1, dom.keySlotLower0, dom.keySlotLower1].forEach((btn) => {
    btn.addEventListener("click", () => {
      const lane = btn.dataset.bindLane;
      const slot = Number(btn.dataset.bindSlot);
      if (
        appState.recordingBind &&
        appState.recordingBind.lane === lane &&
        appState.recordingBind.slot === slot
      ) {
        cancelKeyRecording();
      } else {
        beginKeyRecording(lane, slot);
      }
    });
  });

  dom.resetKeysBtn.addEventListener("click", () => {
    cancelKeyRecording();
    appState.prefs.keyBindings = {
      upper: [...DEFAULT_KEY_BINDINGS.upper],
      lower: [...DEFAULT_KEY_BINDINGS.lower],
      mouseEnabled: true
    };
    syncSettingsUI();
    applyPreferencesLive();
    showToast("已恢复默认双轨键位（F / D 与 J / K）", "success");
  });

  dom.settingMouseEnabled.addEventListener("change", () => {
    appState.prefs.keyBindings.mouseEnabled = dom.settingMouseEnabled.checked;
    applyPreferencesLive();
  });

  // 音频与手感滑块
  dom.settingMasterVolume.addEventListener("input", () => {
    const pct = Number(dom.settingMasterVolume.value);
    appState.prefs.volumes.master = clampNumber(pct / 100, 0, 1, 0.85);
    dom.masterVolumeValue.textContent = `${pct}%`;
    applyPreferencesLive();
  });

  dom.settingMusicVolume.addEventListener("input", () => {
    const pct = Number(dom.settingMusicVolume.value);
    appState.prefs.volumes.music = clampNumber(pct / 100, 0, 1, 0.9);
    dom.musicVolumeValue.textContent = `${pct}%`;
    applyPreferencesLive();
  });

  dom.settingSfxVolume.addEventListener("input", () => {
    const pct = Number(dom.settingSfxVolume.value);
    appState.prefs.volumes.sfx = clampNumber(pct / 100, 0, 1, 0.8);
    dom.sfxVolumeValue.textContent = `${pct}%`;
    applyPreferencesLive();
  });
  dom.settingSfxVolume.addEventListener("change", () => {
    soundFx.unlock();
    soundFx.playHit("upper", "perfect", false);
  });

  dom.settingMetronomeVolume.addEventListener("input", () => {
    const pct = Number(dom.settingMetronomeVolume.value);
    appState.prefs.volumes.metronome = clampNumber(pct / 100, 0, 1, 0.72);
    dom.metronomeVolumeValue.textContent = `${pct}%`;
    applyPreferencesLive();
  });
  dom.settingMetronomeVolume.addEventListener("change", () => {
    soundFx.unlock();
    soundFx.playMetronome(true);
  });

  dom.settingNoteSpeed.addEventListener("input", () => {
    const val = Number(clampNumber(dom.settingNoteSpeed.value, 0.5, 2.5, 1.0).toFixed(2));
    appState.prefs.noteSpeedMultiplier = val;
    dom.noteSpeedValue.textContent = `${val.toFixed(2)}x`;
    applyPreferencesLive();
  });

  dom.settingCalibrationRange.addEventListener("input", () => {
    const ms = Math.round(clampNumber(dom.settingCalibrationRange.value, -300, 300, 0));
    appState.prefs.calibrationMs = ms;
    dom.settingCalibrationNumber.value = String(ms);
    applyPreferencesLive();
  });

  dom.settingCalibrationNumber.addEventListener("change", () => {
    const ms = Math.round(clampNumber(dom.settingCalibrationNumber.value, -300, 300, 0));
    appState.prefs.calibrationMs = ms;
    dom.settingCalibrationRange.value = String(ms);
    dom.settingCalibrationNumber.value = String(ms);
    applyPreferencesLive();
  });

  // 延迟校准向导按钮
  dom.calibrationStartBtn.addEventListener("click", startCalibrationWizard);
  dom.calibrationStopBtn.addEventListener("click", () => {
    blurActiveElement();
    stopCalibrationWizard();
    dom.calibrationPadTitle.textContent = "校准已停止";
    dom.calibrationPadSub.textContent = "点击「开始校准」重新测算音画偏移";
  });
  dom.calibrationTapPad.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    blurActiveElement();
    if (appState.calibrationRunner?.isRunning()) {
      flashCalibrationRing("is-tap");
      appState.calibrationRunner.recordTap(performance.now());
    }
  });
  dom.calibrationApplyBtn.addEventListener("click", () => {
    if (appState.calibrationRecommendedMs === null) return;
    const ms = Math.round(clampNumber(appState.calibrationRecommendedMs, -300, 300, 0));
    appState.prefs.calibrationMs = ms;
    syncSettingsUI();
    applyPreferencesLive();
    showToast(`已应用音画延迟校准值：${formatSignedMs(ms, 0)}`, "success");
  });

  // 全局键盘快捷键（捕获阶段优先接管改键录制与延迟校准向导敲击，避免按钮焦点拦截）
  window.addEventListener(
    "keydown",
    (event) => {
      if (appState.recordingBind) {
        handleKeyRecordingKeyDown(event);
        return;
      }

      if (appState.calibrationRunner?.isRunning() && !dom.settingsModal.hidden) {
        if (event.code === "Escape") {
          event.preventDefault();
          event.stopImmediatePropagation();
          closeModal(dom.settingsModal);
          return;
        }
        if (
          !event.repeat &&
          !event.ctrlKey &&
          !event.altKey &&
          !event.metaKey &&
          event.code !== "Tab" &&
          !event.code.startsWith("Shift") &&
          !event.code.startsWith("Control") &&
          !event.code.startsWith("Alt") &&
          !event.code.startsWith("Meta") &&
          !isTextInputElement(event.target)
        ) {
          event.preventDefault();
          event.stopImmediatePropagation();
          flashCalibrationRing("is-tap");
          appState.calibrationRunner.recordTap(performance.now());
          return;
        }
      }

      if (event.code === "Escape") {
        // 优先关闭顶层弹窗
        const openModalEl = [
          dom.confirmModal,
          dom.uploadSuccessModal,
          dom.uploadModal,
          dom.newChartModal,
          dom.settingsModal
        ].find((el) => !el.hidden);

        if (openModalEl) {
          event.preventDefault();
          event.stopImmediatePropagation();
          closeModal(openModalEl);
          return;
        }

        // 演奏模式下切换暂停/继续
        if (appState.mode === "playing" && dom.resultOverlay.hidden) {
          const engState = rhythmEngine.getState();
          if (engState === "playing") {
            event.preventDefault();
            rhythmEngine.pause();
          } else if (engState === "paused") {
            event.preventDefault();
            blurActiveElement();
            rhythmEngine.resume();
          }
        }
      }
    },
    { capture: true }
  );
}

// ---------------------------------------------------------------------------
// 启动入口
// ---------------------------------------------------------------------------
async function bootstrap() {
  syncSettingsUI();
  updateHudKeyStripLabels();
  bindEvents();
  setStudioMode("lobby");
  await refreshLibrary();
}

bootstrap();
