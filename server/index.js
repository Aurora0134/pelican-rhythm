import { createServer as createHttpServer } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequestHandler } from "./routes.js";
import { PelicanStorage, projectRoot } from "./storage.js";

export function createAppServer(options = {}) {
  const port = Number(options.port ?? (process.env.PORT || 3456));
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RangeError("端口须为 0 至 65535 之间的整数。");
  const storage = new PelicanStorage({ dataDir: options.dataDir });
  const config = Object.freeze({
    port,
    host: options.host,
    dataDir: storage.dataDir,
    publicDir: path.resolve(options.publicDir ?? path.join(projectRoot, "public")),
    sharedDir: path.resolve(options.sharedDir ?? path.join(projectRoot, "shared"))
  });
  const server = createHttpServer(createRequestHandler({ storage, ...config }));
  let starting;

  function start() {
    starting ??= (async () => {
      await storage.initialize();
      if (!server.listening) {
        await new Promise((resolve, reject) => {
          const onError = error => {
            server.off("listening", onListening);
            reject(error);
          };
          const onListening = () => {
            server.off("error", onError);
            resolve();
          };
          server.once("error", onError);
          server.once("listening", onListening);
          try {
            server.listen({ port: config.port, host: config.host });
          } catch (error) {
            server.off("error", onError);
            onError(error);
          }
        });
      }
      const address = server.address();
      const host = config.host ?? address.address;
      const reachableHost = host === "::" ? "::1" : host === "0.0.0.0" ? "127.0.0.1" : host;
      const urlHost = reachableHost.includes(":") ? `[${reachableHost}]` : reachableHost;
      return { server, storage, config, host, port: address.port, url: `http://${urlHost}:${address.port}`, close };
    })().finally(() => { starting = undefined; });
    return starting;
  }

  async function close() {
    await starting;
    if (server.listening) {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  }

  return { server, storage, config, start, close };
}

export const createServer = createAppServer;

export async function startServer(options = {}) {
  return await createAppServer(options).start();
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const { url } = await startServer();
    console.log(`晚风节拍 · 鹈鹕号已启动：${url}`);
  } catch {
    console.error("无法启动工作室，请检查端口和曲库目录设置。");
    process.exitCode = 1;
  }
}
