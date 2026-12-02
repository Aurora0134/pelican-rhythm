import electron from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startDesktopServer } from "./desktop-server.js";

const { app, BrowserWindow, dialog, Menu, session, shell } = electron;

const title = "晚风节拍 · 鹈鹕号";
const dirname = path.dirname(fileURLToPath(import.meta.url));
const iconPath = path.join(dirname, "assets", "icon.png");
let mainWindow;
let serverStarting;
let quitting = false;
let shutdownComplete = false;
let windowReady = false;

function parseUrl(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function openExternal(url) {
  if (["http:", "https:"].includes(url?.protocol) && !url.username && !url.password) {
    void shell.openExternal(url.href).catch(error => console.error("无法打开外部链接。", error));
  }
}

function focusMainWindow() {
  if (!windowReady || !mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createWindow(origin) {
  const window = new BrowserWindow({
    width: 1360,
    height: 840,
    minWidth: 1024,
    minHeight: 640,
    center: true,
    backgroundColor: "#0d1328",
    icon: iconPath,
    title,
    show: false,
    webPreferences: {
      preload: path.join(dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      devTools: !app.isPackaged
    }
  });
  mainWindow = window;
  window.once("ready-to-show", () => {
    windowReady = true;
    if (!quitting) focusMainWindow();
  });
  window.on("page-title-updated", event => event.preventDefault());
  window.on("closed", () => {
    mainWindow = undefined;
    windowReady = false;
  });

  const contents = window.webContents;
  const isStudioPage = url => url?.protocol === "http:" && url.origin === origin;
  const guardNavigation = (event, legacyUrl, handOff) => {
    const url = parseUrl(event.url ?? legacyUrl);
    if (isStudioPage(url)) return;
    event.preventDefault();
    if (handOff) openExternal(url);
  };
  contents.on("will-navigate", (event, url) => guardNavigation(event, url, true));
  contents.on("will-frame-navigate", (event, url, _isInPlace, isMainFrame) => {
    if (!(event.isMainFrame ?? isMainFrame)) guardNavigation(event, url, false);
  });
  contents.on("will-redirect", (event, url) => guardNavigation(event, url, false));
  contents.setWindowOpenHandler(({ url: value }) => {
    const url = parseUrl(value);
    if (isStudioPage(url)) {
      // Keep same-origin links in the existing, secured window.
      void window.loadURL(url.href).catch(error => console.error("无法打开工作室页面。", error));
    } else {
      openExternal(url);
    }
    return { action: "deny" };
  });
  contents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    if (input.key === "F11") {
      event.preventDefault();
      if (!input.isAutoRepeat) window.setFullScreen(!window.isFullScreen());
    } else if (!app.isPackaged && input.control && input.shift && input.key.toLowerCase() === "i") {
      event.preventDefault();
      if (!input.isAutoRepeat) contents.toggleDevTools();
    }
  });
  return window;
}

function configureDownloads(origin) {
  session.defaultSession.on("will-download", (_event, item, contents) => {
    const url = parseUrl(item.getURL());
    if (url?.origin !== origin) {
      item.cancel();
      return;
    }

    if (!mainWindow || contents !== mainWindow.webContents) return;
    const isChartExport = url.protocol === "http:" && /^\/api\/charts\/[^/]+\/export$/.test(url.pathname);
    if (!isChartExport) return;

    const filename = path.basename(item.getFilename());
    item.setSaveDialogOptions({
      title: "保存谱面",
      defaultPath: path.join(app.getPath("downloads"), filename),
      filters: [{ name: "谱面文件", extensions: ["json"] }]
    });
  });
}

async function launch() {
  if (quitting) return;
  Menu.setApplicationMenu(null);
  const root = app.getAppPath();
  const dataDir = path.resolve(process.env.PELICAN_DATA_DIR || path.join(app.getPath("userData"), "studio-data"));
  if (app.isPackaged && dataDir.slice(path.parse(dataDir).root.length).split(path.sep).some(part => /\.asar$/i.test(part))) {
    throw new Error("曲库目录不可位于应用资源包内。");
  }
  serverStarting = startDesktopServer({
    host: "127.0.0.1",
    portFile: path.join(app.getPath("userData"), "studio.port"),
    dataDir,
    publicDir: path.join(root, "public"),
    sharedDir: path.join(root, "shared")
  });
  const serverHandle = await serverStarting;
  if (quitting) return;
  const origin = serverHandle.url;
  configureDownloads(origin);
  const window = createWindow(origin);
  await window.loadURL(origin);
}

async function stopServer() {
  const serverHandle = await serverStarting?.catch(() => undefined);
  if (!serverHandle) return;
  // Allow pending requests to finish, then release any stalled connections.
  const timeout = setTimeout(() => serverHandle.server.closeAllConnections(), 5000);
  try {
    await serverHandle.close();
  } finally {
    clearTimeout(timeout);
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", focusMainWindow);
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", event => {
    if (shutdownComplete) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    void stopServer().catch(error => console.error("工作室停止时发生错误。", error)).finally(() => {
      shutdownComplete = true;
      app.quit();
    });
  });
  void app.whenReady().then(launch).catch(error => {
    if (quitting) return;
    console.error(error);
    dialog.showErrorBox("工作室启动失败", "无法启动晚风节拍 · 鹈鹕号。请确认曲库目录可写后重新启动。");
    app.quit();
  });
}
