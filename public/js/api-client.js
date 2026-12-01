/**
 * Pelican Rhythm REST API 客户端
 * 封装后端所有接口并统一解析错误格式 { error: { code, message, details } }
 */

const STATUS_MESSAGES = Object.freeze({
  400: "请求参数有误，请检查后重试",
  401: "当前操作需要身份验证",
  403: "无权执行该操作",
  404: "未找到对应的曲目或谱面资源",
  409: "数据状态冲突，请刷新后重试",
  413: "上传音频文件体积超出限制（最大 50MB）",
  415: "不支持的文件格式，请上传 MP3、WAV、OGG、M4A 或 WebM 音频",
  422: "谱面数据校验未通过",
  429: "请求过于频繁，请稍后再试",
  500: "服务暂时出现异常，请稍后重试",
  502: "服务网关暂时不可用",
  503: "服务正在维护或启动中，请稍后重试"
});

export class ApiError extends Error {
  constructor(message, { code = "UNKNOWN_ERROR", details = [], status = 0 } = {}) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.details = Array.isArray(details) ? details : [];
    this.status = status;
  }
}

function defaultMessageForStatus(status) {
  return STATUS_MESSAGES[status] || `请求失败（状态码 ${status}）`;
}

async function parseResponseBody(response) {
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }
  try {
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return { rawText: text };
    }
  } catch {
    return null;
  }
}

async function request(url, options = {}) {
  const { method = "GET", body, headers = {}, signal } = options;
  const fetchHeaders = { ...headers };
  let fetchBody = body;

  const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
  if (body !== undefined && body !== null && !isFormData && typeof body !== "string") {
    fetchHeaders["Content-Type"] = "application/json";
    fetchBody = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(url, {
      method,
      headers: fetchHeaders,
      body: fetchBody,
      signal
    });
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new ApiError("请求已取消", { code: "REQUEST_ABORTED", details: [], status: 0 });
    }
    throw new ApiError("网络连接异常，请确认服务已正常启动", {
      code: "NETWORK_ERROR",
      details: err?.message ? [err.message] : [],
      status: 0
    });
  }

  const data = await parseResponseBody(response);

  if (!response.ok) {
    const serverError = data && typeof data === "object" ? data.error : null;
    const code = serverError?.code || `HTTP_${response.status}`;
    const message =
      (typeof serverError?.message === "string" && serverError.message.trim()) ||
      defaultMessageForStatus(response.status);
    const details = Array.isArray(serverError?.details) ? serverError.details : [];

    throw new ApiError(message, {
      code,
      details,
      status: response.status
    });
  }

  return data;
}

function encodeSegment(value, label) {
  if (value === undefined || value === null || String(value).trim() === "") {
    throw new ApiError(`缺少必要参数：${label}`, {
      code: "INVALID_ARGUMENT",
      details: [],
      status: 0
    });
  }
  return encodeURIComponent(String(value).trim());
}

/** 获取后端服务健康状态与统计 */
export function getHealth(options) {
  return request("/api/health", { method: "GET", ...options });
}

/** 获取全部曲目列表 */
export function listSongs(options) {
  return request("/api/songs", { method: "GET", ...options });
}

/** 上传本地音频并创建新曲目与默认谱面 */
export function uploadSong(formData, options) {
  if (!(formData instanceof FormData)) {
    return Promise.reject(
      new ApiError("上传数据格式无效，请重新选择音频文件", {
        code: "INVALID_FORM_DATA",
        details: [],
        status: 0
      })
    );
  }
  return request("/api/songs/upload", {
    method: "POST",
    body: formData,
    ...options
  });
}

/** 更新曲目元数据（标题、作者、BPM、偏移、时长） */
export function updateSong(songId, payload, options) {
  const id = encodeSegment(songId, "曲目编号");
  return request(`/api/songs/${id}`, {
    method: "PATCH",
    body: payload,
    ...options
  });
}

/** 删除非内置曲目及其关联谱面、成绩与音频 */
export function deleteSong(songId, options) {
  const id = encodeSegment(songId, "曲目编号");
  return request(`/api/songs/${id}`, {
    method: "DELETE",
    ...options
  });
}

/** 获取曲目下的谱面列表（未传 songId 时返回全部） */
export function listCharts(songId, options) {
  const query =
    songId !== undefined && songId !== null && String(songId).trim() !== ""
      ? `?songId=${encodeURIComponent(String(songId).trim())}`
      : "";
  return request(`/api/charts${query}`, { method: "GET", ...options });
}

/** 获取单张谱面详情 */
export function getChart(chartId, options) {
  const id = encodeSegment(chartId, "谱面编号");
  return request(`/api/charts/${id}`, { method: "GET", ...options });
}

/** 创建新谱面 */
export function createChart(payload, options) {
  return request("/api/charts", {
    method: "POST",
    body: payload,
    ...options
  });
}

/** 更新/保存指定谱面 */
export function updateChart(chartId, payload, options) {
  const id = encodeSegment(chartId, "谱面编号");
  return request(`/api/charts/${id}`, {
    method: "PUT",
    body: payload,
    ...options
  });
}

/** 删除指定谱面 */
export function deleteChart(chartId, options) {
  const id = encodeSegment(chartId, "谱面编号");
  return request(`/api/charts/${id}`, {
    method: "DELETE",
    ...options
  });
}

/**
 * 导入谱面 JSON 数据
 * 兼容直接传入单张 Chart JSON（含 songId）或 { songId, chart } 包装对象
 */
export function importChart(payload, options) {
  return request("/api/charts/import", {
    method: "POST",
    body: payload,
    ...options
  });
}

/** 获取谱面标准 JSON 导出下载地址 */
export function getChartExportUrl(chartId) {
  const id = encodeSegment(chartId, "谱面编号");
  return `/api/charts/${id}/export`;
}

/** 获取指定谱面的成绩排行与个人最佳记录 */
export function listScores(chartId, limit = 20, options) {
  const params = new URLSearchParams();
  if (chartId !== undefined && chartId !== null && String(chartId).trim() !== "") {
    params.set("chartId", String(chartId).trim());
  }
  const safeLimit = Number(limit);
  if (Number.isFinite(safeLimit) && safeLimit > 0) {
    params.set("limit", String(Math.round(safeLimit)));
  }
  const query = params.toString();
  return request(`/api/scores${query ? `?${query}` : ""}`, {
    method: "GET",
    ...options
  });
}

/** 提交游玩成绩 */
export function submitScore(payload, options) {
  return request("/api/scores", {
    method: "POST",
    body: payload,
    ...options
  });
}

export const apiClient = Object.freeze({
  ApiError,
  getHealth,
  listSongs,
  uploadSong,
  updateSong,
  deleteSong,
  listCharts,
  getChart,
  createChart,
  updateChart,
  deleteChart,
  importChart,
  getChartExportUrl,
  listScores,
  submitScore
});

export default apiClient;
