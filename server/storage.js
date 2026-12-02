import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeAccuracy, computeBadge, computeGrade, computeScoreFromCounts,
  sanitizeText, validateChartPayload
} from "../shared/chart-schema.js";
import { createDemoWav, DEMO_CHART, DEMO_SONG } from "./demo-audio.js";
import { audioMimeForFilename } from "./multipart.js";

export const projectRoot = fileURLToPath(new URL("../", import.meta.url));
export const MEDIA_FILENAME = /^[A-Za-z0-9][A-Za-z0-9-]*\.[A-Za-z0-9]+$/;

export class StorageError extends Error {
  constructor(status, code, message, details = []) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const songMissing = () => new StorageError(404, "SONG_NOT_FOUND", "未找到所选曲目。");
const chartMissing = () => new StorageError(404, "CHART_NOT_FOUND", "未找到所选谱面。");
const invalidSong = (details = []) => new StorageError(400, "INVALID_SONG", "请检查曲目信息。", details);
const invalidChart = (details = []) => new StorageError(400, "INVALID_CHART", "请检查谱面内容。", details);
const invalidScore = (details = []) => new StorageError(400, "INVALID_SCORE", "成绩不符合当前谱面的结算要求。", details);

function hasRecordShape(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function removeFile(filename) {
  try {
    await unlink(filename);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function writeAtomic(filename, content) {
  const temporary = `${filename}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { flag: "wx" });
    await rename(temporary, filename);
  } finally {
    await removeFile(temporary);
  }
}

function songMetadata(raw, defaults, { fromUpload = false } = {}) {
  if (!hasRecordShape(raw)) throw invalidSong();
  const normalized = {};
  for (const [key, label, maxLength] of [["title", "曲名", 120], ["artist", "作者", 80]]) {
    const provided = Object.hasOwn(raw, key);
    if (provided && typeof raw[key] !== "string") throw invalidSong([`${label}应为文本。`]);
    normalized[key] = provided ? sanitizeText(raw[key], maxLength) : defaults[key];
    if (key === "title" && !normalized[key]) {
      if (!fromUpload) throw invalidSong(["曲名不能为空。"]);
      normalized[key] = defaults[key];
    }
  }
  for (const [key, label, min, max] of [
    ["bpm", "每分钟拍数", 30, 320],
    ["offsetMs", "节拍偏移", -10_000, 10_000],
    ["durationMs", "音频时长", 0, Number.MAX_SAFE_INTEGER]
  ]) {
    const value = Object.hasOwn(raw, key) ? raw[key] : defaults[key];
    let number = value;
    if (fromUpload && typeof value === "string") number = value.trim() ? Number(value) : defaults[key];
    if (!Number.isFinite(number) || number < min || number > max) {
      throw invalidSong([`${label}须在 ${min} 至 ${max} 之间。`]);
    }
    normalized[key] = key === "bpm" ? Number(number.toFixed(2)) : Math.round(number);
  }
  return normalized;
}

function chartData(raw) {
  if (!hasRecordShape(raw)) throw invalidChart();
  if (Object.hasOwn(raw, "notes") && !Array.isArray(raw.notes)) throw invalidChart(["音符列表必须为数组。"]);
  if (raw.notes?.some(note => note?.type === "tap" && note.durationMs !== undefined && Number(note.durationMs) !== 0)) {
    throw invalidChart(["单点音符的时长必须为零。"]);
  }
  const result = validateChartPayload(raw);
  if (!result.valid) throw invalidChart(result.errors);
  return result.chart;
}

function newChart(raw, state, now, id = `chart-${randomUUID()}`) {
  const chart = chartData(raw);
  if (!state.songs.some(song => song.id === chart.songId)) throw songMissing();
  return { id, ...chart, createdAt: now, updatedAt: now };
}

function rankedBefore(first, second) {
  return second.score - first.score || second.accuracy - first.accuracy || first.playedAt.localeCompare(second.playedAt);
}

export class PelicanStorage {
  #data;
  #initialization;
  #writes = Promise.resolve();

  constructor({ dataDir } = {}) {
    this.dataDir = path.resolve(dataDir ?? (process.env.PELICAN_DATA_DIR || path.resolve(projectRoot, "data")));
    this.mediaDir = path.resolve(this.dataDir, "media");
    this.catalogFile = path.join(this.dataDir, "catalog.json");
  }

  initialize() {
    this.#initialization ??= this.#initialize();
    return this.#initialization;
  }

  async #initialize() {
    await mkdir(this.mediaDir, { recursive: true });
    let catalog;
    let changed = false;
    try {
      catalog = JSON.parse(await readFile(this.catalogFile, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      catalog = { songs: [], charts: [], scores: [] };
      changed = true;
    }
    if (![catalog?.songs, catalog?.charts, catalog?.scores].every(Array.isArray)) throw new Error("Invalid catalog");
    for (const chart of catalog.charts) {
      if (chart.bpmChanges === undefined || chart.bpmChanges === null) {
        chart.bpmChanges = [];
        changed = true;
      }
    }

    const file = this.mediaPath(DEMO_SONG.audioFilename);
    try {
      const info = await stat(file);
      if (!info.isFile()) throw new Error("Invalid demo media");
      if (!info.size) await writeAtomic(file, createDemoWav());
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await writeAtomic(file, createDemoWav());
    }
    const now = new Date().toISOString();
    if (!catalog.songs.some(song => song.id === DEMO_SONG.id)) {
      catalog.songs.unshift({ ...DEMO_SONG, createdAt: now, updatedAt: now });
      changed = true;
    }
    if (!catalog.charts.some(chart => chart.id === DEMO_CHART.id)) {
      catalog.charts.unshift(newChart(DEMO_CHART, catalog, now, DEMO_CHART.id));
      changed = true;
    }
    if (changed) await this.#persist(catalog);
    this.#data = catalog;
  }

  mediaPath(filename) {
    if (!MEDIA_FILENAME.test(filename) || !audioMimeForFilename(filename)) return null;
    return path.join(this.mediaDir, filename);
  }

  #persist(data) {
    return writeAtomic(this.catalogFile, JSON.stringify(data));
  }

  // Serialize mutations so each operation sees the last committed catalog.
  #mutate(operation) {
    const pending = this.#writes.then(async () => {
      await this.initialize();
      const current = this.#data;
      const next = { songs: [...current.songs], charts: [...current.charts], scores: [...current.scores] };
      const { result, rollback, afterCommit } = await operation(next);
      try {
        await this.#persist(next);
      } catch (error) {
        if (rollback) await rollback();
        throw error;
      }
      this.#data = next;
      if (afterCommit) await afterCommit();
      return structuredClone(result);
    });
    this.#writes = pending.catch(() => {});
    return pending;
  }

  async listSongs() {
    await this.initialize();
    return structuredClone(this.#data.songs.map(song => ({
      ...song,
      charts: this.#data.charts.filter(chart => chart.songId === song.id).map(chart => {
        const { notes, ...summary } = chart;
        return { ...summary, noteCount: notes.length };
      })
    })));
  }

  async counts() {
    await this.initialize();
    return { songCount: this.#data.songs.length, chartCount: this.#data.charts.length };
  }

  addSong(fields, file) {
    return this.#mutate(async state => {
      const defaultTitle = sanitizeText(path.parse(file.originalName).name, 120, "未命名曲目");
      const metadata = songMetadata(fields, {
        title: defaultTitle, artist: "", bpm: 120, offsetMs: 0, durationMs: 0
      }, { fromUpload: true });
      const now = new Date().toISOString();
      const filePath = this.mediaPath(file.filename);
      if (!filePath) throw invalidSong(["音频文件名无效。"]);
      const song = {
        id: `song-${randomUUID()}`,
        ...metadata,
        audioUrl: `/media/${file.filename}`,
        audioFilename: file.filename,
        audioMime: audioMimeForFilename(file.filename),
        builtin: false,
        createdAt: now,
        updatedAt: now
      };
      state.songs.push(song);
      const defaultChart = newChart({
        songId: song.id, name: "Standard", difficulty: "normal", bpm: song.bpm,
        offsetMs: song.offsetMs, notes: []
      }, state, now);
      state.charts.push(defaultChart);
      await writeAtomic(filePath, file.data);
      return { result: { song, defaultChart }, rollback: () => removeFile(filePath) };
    });
  }

  updateSong(id, payload) {
    return this.#mutate(state => {
      const index = state.songs.findIndex(song => song.id === id);
      if (index < 0) throw songMissing();
      const previous = state.songs[index];
      const song = { ...previous, ...songMetadata(payload, previous), updatedAt: new Date().toISOString() };
      state.songs[index] = song;
      return { result: song };
    });
  }

  deleteSong(id) {
    return this.#mutate(state => {
      const song = state.songs.find(item => item.id === id);
      if (!song) throw songMissing();
      if (song.builtin || song.id === DEMO_SONG.id) {
        throw new StorageError(400, "BUILTIN_SONG", "内置演示曲目不可删除。");
      }
      state.songs = state.songs.filter(item => item.id !== id);
      state.charts = state.charts.filter(item => item.songId !== id);
      state.scores = state.scores.filter(item => item.songId !== id);
      const file = this.mediaPath(song.audioFilename);
      return { result: true, afterCommit: file ? () => removeFile(file) : undefined };
    });
  }

  async listCharts(songId) {
    await this.initialize();
    return structuredClone(this.#data.charts.filter(chart => !songId || chart.songId === songId));
  }

  async getChart(id) {
    await this.initialize();
    const chart = this.#data.charts.find(item => item.id === id);
    if (!chart) throw chartMissing();
    return structuredClone(chart);
  }

  addChart(payload) {
    return this.#mutate(state => {
      const chart = newChart(payload, state, new Date().toISOString());
      state.charts.push(chart);
      return { result: chart };
    });
  }

  importChart(payload) {
    if (!hasRecordShape(payload)) throw invalidChart();
    if (!Object.hasOwn(payload, "chart")) return this.addChart(payload);
    if (!hasRecordShape(payload.chart)) throw invalidChart();
    return this.addChart({ ...payload.chart, songId: payload.songId ?? payload.chart.songId });
  }

  exportChart(id) {
    return this.getChart(id);
  }

  updateChart(id, payload) {
    return this.#mutate(state => {
      const index = state.charts.findIndex(chart => chart.id === id);
      if (index < 0) throw chartMissing();
      const previous = state.charts[index];
      if (!hasRecordShape(payload)) throw invalidChart();
      const chart = chartData({ ...payload, songId: payload.songId ?? previous.songId });
      if (chart.songId !== previous.songId) throw invalidChart(["已保存的谱面不能更改所属曲目。"]);
      const updated = { ...previous, ...chart, updatedAt: new Date().toISOString() };
      state.charts[index] = updated;
      return { result: updated };
    });
  }

  deleteChart(id) {
    return this.#mutate(state => {
      if (!state.charts.some(chart => chart.id === id)) throw chartMissing();
      if (id === DEMO_CHART.id) {
        throw new StorageError(400, "BUILTIN_CHART", "内置演示谱面不可删除。");
      }
      state.charts = state.charts.filter(chart => chart.id !== id);
      state.scores = state.scores.filter(score => score.chartId !== id);
      return { result: true };
    });
  }

  async listScores(chartId, limit = 20) {
    await this.initialize();
    const scores = this.#data.scores.filter(record => !chartId || record.chartId === chartId).sort(rankedBefore);
    return structuredClone({ scores: scores.slice(0, limit), best: scores[0] ?? null });
  }

  addScore(payload) {
    return this.#mutate(state => {
      if (!hasRecordShape(payload) || typeof payload.chartId !== "string" || !payload.chartId) {
        throw invalidScore(["请选择成绩对应的谱面。"]);
      }
      const chart = state.charts.find(item => item.id === payload.chartId);
      if (!chart) throw chartMissing();
      if (Object.hasOwn(payload, "songId") && payload.songId !== chart.songId) {
        throw invalidScore(["成绩所属曲目与谱面不一致。"]);
      }
      const expectedTotal = chart.notes.reduce((count, note) => count + (note.type === "hold" ? 2 : 1), 0);
      if (!expectedTotal) throw invalidScore(["空谱面不参与成绩排行。"]);
      const { perfect, great, good, miss, maxCombo } = payload;
      const counts = [perfect, great, good, miss];
      if (!counts.every(count => Number.isSafeInteger(count) && count >= 0) ||
          counts.reduce((total, count) => total + count, 0) !== expectedTotal) {
        throw invalidScore(["判定次数必须与完整谱面的音符数量一致。"]);
      }
      if (!Number.isSafeInteger(maxCombo) || maxCombo < 0 || maxCombo > expectedTotal) {
        throw invalidScore(["最高连击次数超出有效范围。"]);
      }
      const judgements = { perfect, great, good, miss, maxCombo };
      const accuracy = computeAccuracy(judgements);
      const record = {
        id: `score-${randomUUID()}`,
        songId: chart.songId,
        chartId: chart.id,
        playerName: sanitizeText(payload.playerName, 60, "海岸骑手"),
        score: computeScoreFromCounts(judgements),
        accuracy,
        ...judgements,
        grade: computeGrade(accuracy),
        badge: computeBadge(judgements),
        playedAt: new Date().toISOString()
      };
      const isNewBest = !state.scores.some(other => other.chartId === chart.id && other.score >= record.score);
      state.scores.push(record);
      return { result: { record, isNewBest } };
    });
  }
}
