import { randomUUID } from "node:crypto";
import { posix } from "node:path";
import { ALLOWED_AUDIO_EXTENSIONS, MAX_AUDIO_SIZE_BYTES } from "../shared/chart-schema.js";

const MAX_MULTIPART_OVERHEAD = 64 * 1024;
const MAX_REQUEST_BYTES = MAX_AUDIO_SIZE_BYTES + MAX_MULTIPART_OVERHEAD;
const MAX_PART_HEADER_BYTES = 8 * 1024;
const MAX_FIELD_BYTES = 8 * 1024;
const MAX_PARTS = 16;
const CRLF = Buffer.from("\r\n");
const HEADER_END = Buffer.from("\r\n\r\n");
const UTF8 = new TextDecoder("utf-8", { fatal: true });
const AUDIO_MIME_BY_EXTENSION = Object.freeze({
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".webm": "audio/webm"
});

export class MultipartError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function invalidMultipart() {
  return new MultipartError(400, "INVALID_UPLOAD", "上传表单格式无效，请重新选择音频文件。");
}

function tooLarge() {
  return new MultipartError(413, "UPLOAD_TOO_LARGE", "上传音频不能超过 50 MB，表单信息也须符合大小限制。");
}

export function audioMimeForFilename(filename) {
  const extension = posix.extname(filename).toLowerCase();
  return Object.hasOwn(AUDIO_MIME_BY_EXTENSION, extension) ? AUDIO_MIME_BY_EXTENSION[extension] : null;
}

// Preserve quoted semicolons and consume each parameter in full.
function parseParameters(value) {
  const first = value.indexOf(";");
  const type = (first === -1 ? value : value.slice(0, first)).trim().toLowerCase();
  const parameters = new Map();
  const parameter = /;[ \t]*([!#$%&'*+.^_`|~0-9A-Za-z-]+)[ \t]*=[ \t]*(?:"((?:[^"\\\r\n]|\\[^\r\n])*)"|([^ \t;"\r\n]+))[ \t]*/y;
  let offset = first;
  while (offset >= 0 && offset < value.length) {
    parameter.lastIndex = offset;
    const match = parameter.exec(value);
    if (!match) throw invalidMultipart();
    const key = match[1].toLowerCase();
    if (parameters.has(key)) throw invalidMultipart();
    parameters.set(key, match[2] === undefined ? match[3] : match[2].replace(/\\(["\\])/g, "$1"));
    offset = parameter.lastIndex;
  }
  return { type, parameters };
}

function getBoundary(contentType = "") {
  if (!/^multipart\/form-data(?:\s*;|\s*$)/i.test(contentType)) {
    throw new MultipartError(415, "INVALID_UPLOAD_TYPE", "请选择音频文件后提交上传表单。");
  }
  const boundary = parseParameters(contentType.trim()).parameters.get("boundary");
  if (!boundary || !/^[0-9A-Za-z'()+_,\-./:=? ]{1,70}$/.test(boundary) || boundary.endsWith(" ")) {
    throw invalidMultipart();
  }
  return boundary;
}

async function readRequest(req) {
  if (Number(req.headers["content-length"]) > MAX_REQUEST_BYTES) throw tooLarge();
  const chunks = [];
  let length = 0;
  try {
    // Do not destroy the socket on a limit error; the caller still sends an HTTP response.
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      length += chunk.length;
      if (length > MAX_REQUEST_BYTES) throw tooLarge();
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof MultipartError) throw error;
    throw invalidMultipart();
  }
  return Buffer.concat(chunks, length);
}

function findBoundary(body, marker, from, allowFirstByte = false) {
  for (let start = body.indexOf(marker, from); start !== -1; start = body.indexOf(marker, start + marker.length)) {
    if (!(allowFirstByte && start === 0) && !(start >= 2 && body[start - 2] === 13 && body[start - 1] === 10)) {
      continue;
    }
    let end = start + marker.length;
    const closed = body[end] === 45 && body[end + 1] === 45;
    if (closed) end += 2;
    while (body[end] === 32 || body[end] === 9) end++;
    if (closed && end === body.length) return { start, next: end, closed };
    if (body[end] === 13 && body[end + 1] === 10) return { start, next: end + 2, closed };
  }
  return null;
}

function readDisposition(headerBytes) {
  // Read raw bytes losslessly until individual filename parameters are decoded.
  const headers = new Map();
  for (const line of headerBytes.toString("latin1").split("\r\n")) {
    const header = /^([!#$%&'*+.^_`|~0-9A-Za-z-]+):([^\r\n]*)$/.exec(line);
    if (!header) throw invalidMultipart();
    const name = header[1].toLowerCase();
    if (headers.has(name)) throw invalidMultipart();
    headers.set(name, header[2].trim());
  }
  const { type, parameters } = parseParameters(headers.get("content-disposition") ?? "");
  if (type !== "form-data" || !parameters.get("name")) throw invalidMultipart();
  return parameters;
}

function readFilename(parameters) {
  const encoded = parameters.get("filename*");
  if (encoded !== undefined) {
    const match = /^utf-8'[a-z0-9-]*'([!#$&+.^_`|~%0-9a-z-]*)$/i.exec(encoded);
    if (!match) throw invalidMultipart();
    try {
      return decodeURIComponent(match[1]);
    } catch {
      throw invalidMultipart();
    }
  }
  const filename = parameters.get("filename");
  if (filename === undefined) return null;
  try {
    return UTF8.decode(Buffer.from(filename, "latin1"));
  } catch {
    return filename;
  }
}

export async function parseAudioUpload(req) {
  const marker = Buffer.from(`--${getBoundary(req.headers["content-type"])}`);
  const body = await readRequest(req);
  let boundary = findBoundary(body, marker, 0, true);
  if (!boundary) throw invalidMultipart();

  const fields = Object.create(null);
  let file;
  let partCount = 0;
  while (!boundary.closed) {
    if (++partCount > MAX_PARTS) throw tooLarge();
    const headerStart = boundary.next;
    const headerEnd = body.indexOf(HEADER_END, headerStart);
    if (headerEnd < 0 || headerEnd - headerStart > MAX_PART_HEADER_BYTES) throw invalidMultipart();
    const disposition = readDisposition(body.subarray(headerStart, headerEnd));
    const name = disposition.get("name");
    const contentStart = headerEnd + HEADER_END.length;
    boundary = findBoundary(body, marker, contentStart + CRLF.length);
    if (!boundary) throw invalidMultipart();
    const content = body.subarray(contentStart, boundary.start - CRLF.length);
    const sentFilename = readFilename(disposition);
    if (sentFilename !== null) {
      if (name !== "audio" || file || !sentFilename || /[\x00-\x1f\x7f]/.test(sentFilename)) throw invalidMultipart();
      if (content.length > MAX_AUDIO_SIZE_BYTES) throw tooLarge();
      if (!content.length) {
        throw new MultipartError(400, "EMPTY_AUDIO", "所选音频文件为空，请选择其他文件。");
      }
      const originalName = sentFilename.split(/[\\/]/).pop();
      const extension = posix.extname(originalName).toLowerCase();
      if (!ALLOWED_AUDIO_EXTENSIONS.includes(extension)) {
        throw new MultipartError(415, "UNSUPPORTED_AUDIO", "请选择 MP3、WAV、OGG、M4A 或 WebM 格式的音频文件。");
      }
      const filename = `${randomUUID()}${extension}`;
      file = { filename, originalName, mime: audioMimeForFilename(filename), data: content };
    } else {
      if (name === "audio" || Object.hasOwn(fields, name)) throw invalidMultipart();
      if (content.length > MAX_FIELD_BYTES) throw tooLarge();
      try {
        fields[name] = UTF8.decode(content);
      } catch {
        throw invalidMultipart();
      }
    }
  }

  if (!file) throw new MultipartError(400, "MISSING_AUDIO", "请选择要上传的音频文件。");
  if (body.length - file.data.length > MAX_MULTIPART_OVERHEAD) throw tooLarge();
  return { fields, file };
}
