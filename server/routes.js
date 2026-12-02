import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { MultipartError, audioMimeForFilename, parseAudioUpload } from "./multipart.js";
import { projectRoot, StorageError } from "./storage.js";

const MAX_JSON_BYTES = 8 * 1024 * 1024;
const UTF8 = new TextDecoder("utf-8", { fatal: true });
const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpeg": "image/jpeg", ".jpg": "image/jpeg",
  ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".avif": "image/avif",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf"
};

class HttpError extends StorageError {
  constructor(status, code, message, { details, headers } = {}) {
    super(status, code, message, details);
    this.headers = headers;
  }
}

const notFound = () => new HttpError(404, "NOT_FOUND", "未找到所请求的内容。");
const badPath = () => new HttpError(400, "INVALID_PATH", "请求地址无效。");
const invalidJson = () => new HttpError(400, "INVALID_JSON", "提交的内容不是有效的 JSON 数据。");
const jsonTooLarge = () => new HttpError(413, "REQUEST_TOO_LARGE", "提交的数据超过大小限制。");

function json(req, res, status, data, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(data));
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    ...extraHeaders
  });
  res.end(req.method === "HEAD" ? undefined : body);
}

function methodNotAllowed(...methods) {
  return new HttpError(405, "METHOD_NOT_ALLOWED", "此地址不支持当前请求方式。", { headers: { Allow: methods.join(", ") } });
}

async function readJson(req) {
  const contentType = req.headers["content-type"];
  if (contentType && !/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|\s*$)/i.test(contentType)) {
    throw new HttpError(415, "INVALID_CONTENT_TYPE", "请以 JSON 格式提交数据。");
  }
  if (Number(req.headers["content-length"]) > MAX_JSON_BYTES) throw jsonTooLarge();
  let length = 0;
  const chunks = [];
  try {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      length += chunk.length;
      if (length > MAX_JSON_BYTES) throw jsonTooLarge();
      chunks.push(chunk);
    }
    return JSON.parse(UTF8.decode(Buffer.concat(chunks, length)));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw invalidJson();
  }
}

function parseTarget(target) {
  const query = target.indexOf("?");
  const pathname = query === -1 ? target : target.slice(0, query);
  if (!pathname.startsWith("/")) throw badPath();
  let segments;
  try {
    segments = pathname === "/" ? [] : pathname.slice(1).split("/").map(decodeURIComponent);
  } catch {
    throw badPath();
  }
  for (const segment of segments) {
    // Reject Windows path separators, device streams and aliases for dot segments, too.
    if (!segment || /[\\/:\x00-\x1f\x7f]|[. ]$/.test(segment)) throw badPath();
  }
  return { segments, query: new URLSearchParams(query === -1 ? "" : target.slice(query + 1)) };
}

function isInside(root, file) {
  const relative = path.relative(root, file);
  return relative !== "" && !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`);
}

async function getFile(root, segments, { bundled = false } = {}) {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(resolvedRoot, ...segments);
  if (!isInside(resolvedRoot, resolvedTarget)) throw notFound();
  try {
    let filename;
    try {
      const realRoot = await realpath(resolvedRoot);
      filename = await realpath(path.join(realRoot, ...segments));
      if (!isInside(realRoot, filename)) throw notFound();
    } catch (error) {
      if (!bundled || !["ENOENT", "ENOTDIR"].includes(error.code)) throw error;
      // Some Electron versions cannot canonicalize virtual ASAR paths. Reject
      // archive links at every level before reading via the lexical path.
      let entry = resolvedRoot;
      if (!(await lstat(entry)).isDirectory()) throw notFound();
      for (const segment of segments) {
        entry = path.join(entry, segment);
        if ((await lstat(entry)).isSymbolicLink()) throw notFound();
      }
      filename = resolvedTarget;
    }
    const info = await stat(filename);
    if (!info.isFile()) throw notFound();
    return { filename, info };
  } catch (error) {
    if (["ENOENT", "ENOTDIR", "EACCES", "EPERM", "ELOOP", "EINVAL"].includes(error.code)) throw notFound();
    throw error;
  }
}

function rangeError(size) {
  return new HttpError(416, "UNSATISFIABLE_RANGE", "所请求的音频范围超出文件长度或格式无效。", {
    headers: { "Accept-Ranges": "bytes", "Content-Range": `bytes */${size}` }
  });
}

function parseRanges(value, size) {
  const match = /^bytes\s*=\s*(.*)$/i.exec(value);
  if (!match) return null; // Ignore range units other than bytes.
  const specifications = match[1].split(",");
  if (specifications.length > 16) return null; // A server may ignore excessive range sets.
  const ranges = [];
  for (const specification of specifications) {
    const parts = /^(\d{0,18})-(\d{0,18})$/.exec(specification.trim());
    if (!parts || !(parts[1] || parts[2])) throw rangeError(size);
    const total = BigInt(size);
    let start;
    let end;
    if (!parts[1]) {
      const suffixLength = BigInt(parts[2]);
      if (!suffixLength || !size) continue;
      start = suffixLength < total ? total - suffixLength : 0n;
      end = total - 1n;
    } else {
      start = BigInt(parts[1]);
      end = parts[2] ? BigInt(parts[2]) : total - 1n;
      if (parts[2] && end < start) throw rangeError(size);
      if (start >= total) continue;
      if (end >= total) end = total - 1n;
    }
    ranges.push({ start: Number(start), end: Number(end) });
  }
  if (!ranges.length) throw rangeError(size);
  return ranges;
}

async function sendFile(req, res, { filename, info }, mime, allowRange = false) {
  const size = info.size;
  const headers = { "Content-Type": mime, "Content-Length": size, "X-Content-Type-Options": "nosniff" };
  if (allowRange) {
    headers["Accept-Ranges"] = "bytes";
    headers["Last-Modified"] = info.mtime.toUTCString();
  }
  const ifRange = req.headers["if-range"];
  const ranges = allowRange && req.headers.range && (!ifRange || ifRange === headers["Last-Modified"])
    ? parseRanges(req.headers.range, size) : null;

  if (!ranges) {
    res.writeHead(200, headers);
    if (req.method === "HEAD") res.end();
    else await pipeline(createReadStream(filename), res);
    return;
  }
  if (ranges.length === 1) {
    const { start, end } = ranges[0];
    res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
    if (req.method === "HEAD") res.end();
    else await pipeline(createReadStream(filename, { start, end }), res);
    return;
  }
  const boundary = `pelican-${randomUUID()}`;
  const parts = ranges.map(({ start, end }) => ({
    start, end, prefix: Buffer.from(`--${boundary}\r\nContent-Type: ${mime}\r\nContent-Range: bytes ${start}-${end}/${size}\r\n\r\n`)
  }));
  const closing = Buffer.from(`--${boundary}--\r\n`);
  const length = parts.reduce((sum, { start, end, prefix }) => sum + prefix.length + end - start + 1 + 2, closing.length);
  res.writeHead(206, { ...headers, "Content-Type": `multipart/byteranges; boundary=${boundary}`, "Content-Length": length });
  if (req.method === "HEAD") return res.end();
  async function* multipartBody() {
    for (const { start, end, prefix } of parts) {
      yield prefix;
      yield* createReadStream(filename, { start, end });
      yield "\r\n";
    }
    yield closing;
  }
  await pipeline(multipartBody(), res);
}

function limitFrom(query) {
  const value = query.get("limit");
  if (value === null) return 20;
  const limit = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(limit) || limit < 1) {
    throw new HttpError(400, "INVALID_LIMIT", "成绩显示数量须为正整数。");
  }
  return limit;
}

async function api(req, res, storage, segments, query) {
  const [resource, id, operation] = segments;
  const method = req.method;
  const send = (data, status = 200, headers) => json(req, res, status, data, headers);
  if (segments.length > 3) throw notFound();

  if (resource === "health" && !id) {
    if (method !== "GET") throw methodNotAllowed("GET");
    return send({ ok: true, version: "1.1.0", ...(await storage.counts()) });
  }
  if (resource === "songs" && !operation) {
    if (!id) {
      if (method === "GET") return send({ songs: await storage.listSongs() });
      throw methodNotAllowed("GET");
    }
    if (id === "upload") {
      if (method !== "POST") throw methodNotAllowed("POST");
      const { fields, file } = await parseAudioUpload(req);
      return send(await storage.addSong(fields, file), 201);
    }
    if (method === "PATCH") return send({ song: await storage.updateSong(id, await readJson(req)) });
    if (method === "DELETE") return send({ deleted: await storage.deleteSong(id) });
    throw methodNotAllowed("PATCH", "DELETE");
  }
  if (resource === "charts") {
    if (!id) {
      if (method === "GET") return send({ charts: await storage.listCharts(query.get("songId")) });
      if (method === "POST") return send({ chart: await storage.addChart(await readJson(req)) }, 201);
      throw methodNotAllowed("GET", "POST");
    }
    if (operation) {
      if (operation !== "export") throw notFound();
      if (method !== "GET") throw methodNotAllowed("GET");
      const chart = await storage.exportChart(id);
      const safeName = chart.id.replace(/[^a-zA-Z0-9_-]/g, "-");
      return send(chart, 200, { "Content-Disposition": `attachment; filename="${safeName}.json"` });
    }
    if (id === "import") {
      if (method !== "POST") throw methodNotAllowed("POST");
      return send({ chart: await storage.importChart(await readJson(req)) }, 201);
    }
    if (method === "GET") return send({ chart: await storage.getChart(id) });
    if (method === "PUT") return send({ chart: await storage.updateChart(id, await readJson(req)) });
    if (method === "DELETE") return send({ deleted: await storage.deleteChart(id) });
    throw methodNotAllowed("GET", "PUT", "DELETE");
  }
  if (resource === "scores" && !id) {
    if (method === "GET") return send(await storage.listScores(query.get("chartId"), limitFrom(query)));
    if (method === "POST") return send(await storage.addScore(await readJson(req)), 201);
    throw methodNotAllowed("GET", "POST");
  }
  throw notFound();
}

export function createRequestHandler({ storage, publicDir, sharedDir }) {
  const archiveRoot = process.versions.electron && process.resourcesPath && path.join(process.resourcesPath, "app.asar");
  const bundled = (root, directory) => Boolean(archiveRoot &&
    path.relative(archiveRoot, projectRoot) === "" &&
    path.relative(path.join(archiveRoot, directory), root) === "");
  const publicAssets = { bundled: bundled(publicDir, "public") };
  const sharedAssets = { bundled: bundled(sharedDir, "shared") };

  return async (req, res) => {
    try {
      const { segments, query } = parseTarget(req.url);
      const [section, ...remaining] = segments;
      if (section === "api") return await api(req, res, storage, remaining, query);
      if (req.method !== "GET" && req.method !== "HEAD") throw methodNotAllowed("GET", "HEAD");
      if (section === "media") {
        const [filename] = remaining;
        if (remaining.length !== 1 || !storage.mediaPath(filename)) throw notFound();
        await storage.initialize();
        return await sendFile(req, res, await getFile(storage.mediaDir, remaining), audioMimeForFilename(filename), true);
      }
      if (section === "shared") {
        if (!remaining.length || path.extname(remaining.at(-1)) !== ".js") throw notFound();
        const file = await getFile(sharedDir, remaining, sharedAssets);
        if (path.extname(file.filename) !== ".js") throw notFound();
        return await sendFile(req, res, file, MIME[".js"]);
      }
      const names = segments.length ? segments : ["index.html"];
      const file = await getFile(publicDir, names, publicAssets);
      const extension = path.extname(names.at(-1)).toLowerCase();
      return await sendFile(req, res, file, audioMimeForFilename(names.at(-1)) ?? MIME[extension] ?? "application/octet-stream");
    } catch (error) {
      if (res.destroyed) return;
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const expected = error instanceof StorageError || error instanceof MultipartError;
      if (!req.readableEnded) req.resume();
      json(req, res, expected ? error.status : 500, {
        error: {
          code: expected ? error.code : "INTERNAL_ERROR",
          message: expected ? error.message : "暂时无法完成请求，请稍后重试。",
          details: expected ? error.details ?? [] : []
        }
      }, error instanceof HttpError ? error.headers : undefined);
    }
  };
}
