import { createServer as createHttpServer } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequestHandler } from "./routes.js";
import { PelicanStorage, projectRoot } from "./storage.js";

function createApplication({ dataDir, publicDir, sharedDir } = {}) {
  const storage = new PelicanStorage({ dataDir });
  const server = createHttpServer(createRequestHandler({
    storage,
    publicDir: path.resolve(publicDir ?? path.join(projectRoot, "public")),
    sharedDir: path.resolve(sharedDir ?? path.join(projectRoot, "shared"))
  }));
  return { server, storage };
}

export function createAppServer(options = {}) {
  return createApplication(options).server;
}

export const createServer = createAppServer;

export async function startServer(options = {}) {
  const { server, storage } = createApplication(options);
  const port = Number(options.port ?? (process.env.PORT || 3456));
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RangeError("端口须为 0 至 65535 之间的整数。");
  await storage.initialize();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen({ port, host: options.host }, () => {
      server.off("error", reject);
      resolve();
    });
  });
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const server = await startServer();
    console.log(`晚风节拍 · 鹈鹕号已启动：http://localhost:${server.address().port}`);
  } catch {
    console.error("无法启动工作室，请检查端口和曲库目录设置。");
    process.exitCode = 1;
  }
}
