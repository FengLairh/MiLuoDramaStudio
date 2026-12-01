"use strict";

const { app, BrowserWindow, dialog, Menu, shell } = require("electron");
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

const title = "MiLuoDramaStudio";
const args = process.argv.slice(1);
const argument = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const smoke = args.includes("--desktop-smoke");
const data = path.resolve(argument("--data-dir") || path.join(process.env.LOCALAPPDATA || app.getPath("appData"), title, "data"));
const port = Number(argument("--port") || 8768);
const url = `http://127.0.0.1:${port}`;
let window, backend, closing = false, allowExit = false;

async function health() {
  try {
    const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1800) });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

async function startBackend() {
  const workspace = createHash("sha256").update(fs.realpathSync.native(data).toLowerCase(), "utf8").digest("hex");
  const belongsHere = state => state?.app === title && state.workspace === workspace;
  const existing = await health();
  if (existing) {
    if (!belongsHere(existing)) throw new Error(`端口 ${port} 已被其他程序或工作区占用。`);
    return existing;
  }

  const compiled = app.isPackaged;
  const root = compiled ? path.join(process.resourcesPath, "studio") : path.join(__dirname, ".build", "studio");
  const python = path.join(root, "python", "python.exe");
  const backendDir = compiled ? path.join(root, "backend") : path.resolve(__dirname, "..");
  const log = fs.openSync(path.join(data, "desktop-server.log"), "a");
  let childError;
  try {
    backend = spawn(python, ["-B", "-u", path.join(backendDir, "server.py"), "--port", String(port), "--data-dir", data], {
      cwd: backendDir, windowsHide: true, stdio: ["ignore", log, log],
    });
    backend.on("error", error => { childError = error; });
  } finally {
    fs.closeSync(log);
  }

  for (let attempt = 0; attempt < 36; attempt++) {
    if (childError || backend.exitCode !== null) break;
    const state = await health();
    if (belongsHere(state)) return state;
    if (state) throw new Error(`端口 ${port} 已被其他程序或工作区占用。`);
    await delay(250);
  }
  throw new Error(`工作台后台启动失败，请查看 ${path.join(data, "desktop-server.log")}。`);
}

function openExternal(target) {
  try {
    if (new URL(target).protocol === "https:") void shell.openExternal(target).catch(() => {});
  } catch { /* Ignore invalid page links. */ }
}

function restrictNavigation(event, target) {
  try {
    if (new URL(typeof target === "string" ? target : event.url).origin === url) return;
  } catch { /* Block malformed destinations. */ }
  event.preventDefault();
}

function createWindow() {
  window = new BrowserWindow({
    title, width: 1360, height: 900, minWidth: 380, minHeight: 520,
    show: false, backgroundColor: "#101114",
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    openExternal(target);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", restrictNavigation);
  window.webContents.on("will-redirect", restrictNavigation);
  window.on("close", event => {
    if (allowExit) return;
    event.preventDefault();
    void closeApplication();
  });
}

function stopOwnedBackend() {
  if (backend && backend.exitCode === null && !backend.killed) backend.kill();
}

async function closeApplication() {
  if (closing) return;
  closing = true;
  try {
    const state = await health();
    if (backend && state?.activeJobs) {
      await dialog.showMessageBox(window, { title, message: "配音任务仍在运行。任务完成或停止后即可退出。" });
      return;
    }
    if (state && window && !window.isDestroyed()) {
      await window.webContents.executeJavaScript("typeof save === 'function' ? save() : undefined");
    }
    allowExit = true;
    stopOwnedBackend();
    app.quit();
  } catch {
    await dialog.showMessageBox(window, { title, type: "error", message: "工作区保存失败。请检查页面提示后重试。" });
  } finally {
    closing = false;
  }
}

async function smokeReport(state) {
  const measure = () => window.webContents.executeJavaScript(`(() => {
    const frame = document.querySelector('.app-frame').getBoundingClientRect();
    const viewport = document.documentElement;
    return {
      width: viewport.clientWidth, height: viewport.clientHeight,
      fillsWindow: Math.abs(frame.left) < 1 && Math.abs(frame.top) < 1 &&
        Math.abs(frame.right - viewport.clientWidth) < 1 && frame.bottom >= viewport.clientHeight - 1 &&
        viewport.scrollWidth === viewport.clientWidth,
    };
  })()`);
  for (let attempt = 0; attempt < 32; attempt++) {
    const result = await window.webContents.executeJavaScript(`({
      title: document.title,
      ready: !!document.querySelector('#chapter-meta')?.textContent,
      library: !!document.querySelector('#nav-library'),
      modelPlacement: !!document.querySelector('#model-folder')?.value && document.querySelectorAll('#model-files li').length === 2,
      sharedGlobalsDisabled: typeof require === 'undefined' && typeof process === 'undefined',
    })`);
    if (result.ready && result.library && result.modelPlacement && result.sharedGlobalsDisabled && result.title === title) {
      const initial = await measure();
      window.setContentSize(800, 620);
      await delay(250);
      const resized = await measure();
      if (!initial.fillsWindow || !resized.fillsWindow || resized.width >= initial.width) {
        throw new Error("工作台未铺满原生窗口，或缩放检查失败。");
      }
      fs.writeFileSync(path.join(data, "desktop-smoke.json"), JSON.stringify({ ...result, health: state.app === title, initial, resized }));
      stopOwnedBackend();
      app.exit(0);
      return;
    }
    await delay(250);
  }
  throw new Error("桌面窗口未达到可用状态。");
}

if (smoke) {
  const profile = path.join(data, "desktop-profile");
  fs.mkdirSync(profile, { recursive: true });
  app.setPath("userData", profile);
}

if (!app.requestSingleInstanceLock({ data })) {
  app.exit(0);
} else {
  app.on("second-instance", (_event, _argv, _cwd, requested) => {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
    if (requested.data && requested.data.toLowerCase() !== data.toLowerCase()) {
      void dialog.showMessageBox(window, { title, message: "请先退出当前工作区，再打开另一个数据目录。" });
    }
  });
  app.on("before-quit", event => {
    if (!allowExit) {
      event.preventDefault();
      void closeApplication();
    }
  });
  app.whenReady().then(async () => {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("端口无效。");
    fs.mkdirSync(data, { recursive: true });
    Menu.setApplicationMenu(null);
    const state = await startBackend();
    createWindow();
    await window.loadURL(url);
    if (smoke) await smokeReport(state);
    else window.show();
  }).catch(error => {
    stopOwnedBackend();
    if (smoke) {
      fs.writeFileSync(path.join(data, "desktop-smoke.json"), JSON.stringify({ error: error.message }));
    } else {
      dialog.showErrorBox(title, error.message);
    }
    app.exit(1);
  });
}
