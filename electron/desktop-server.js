import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { startServer } from "../server/index.js";

async function readSavedPort(portFile) {
  try {
    const saved = (await readFile(portFile, "utf8")).trim();
    if (!/^\d+$/.test(saved)) return null;
    const port = Number(saved);
    return Number.isSafeInteger(port) && port >= 1 && port <= 65535 ? port : null;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export async function startDesktopServer({ portFile, ...options }) {
  if (typeof portFile !== "string" || !portFile.trim()) {
    throw new TypeError("须指定桌面工作室端口文件路径。");
  }

  const resolvedPortFile = path.resolve(portFile);
  await mkdir(path.dirname(resolvedPortFile), { recursive: true });
  const savedPort = await readSavedPort(resolvedPortFile);
  let server;
  try {
    server = await startServer({ ...options, port: savedPort ?? 0 });
  } catch (error) {
    if (!savedPort || error.code !== "EADDRINUSE") throw error;
    server = await startServer({ ...options, port: 0 });
  }

  try {
    await writeFile(resolvedPortFile, `${server.port}\n`, "utf8");
  } catch (error) {
    try {
      await server.close();
    } catch (closeError) {
      error.closeError = closeError;
    }
    throw error;
  }

  return server;
}
