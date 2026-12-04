// BHSSS Exam desktop app (Windows, macOS, Linux): opens the live portal in a locked window.
// While an exam is open the portal calls BHExamApp.lock(): kiosk fullscreen, always on top,
// screenshots hidden (content protection), system/devtools shortcuts swallowed, closing refused.
const { app, BrowserWindow, ipcMain, shell, globalShortcut } = require("electron");
const path = require("node:path");

const PORTAL = "https://bhss-exam-hub.lovable.app/student";
const ORIGIN = new URL(PORTAL).origin;
const VERSION = "1.3";
let win; let locked = false;

const BLOCKED_GLOBAL = ["Alt+Tab", "Alt+F4", "CommandOrControl+Tab", "Super", "Meta", "PrintScreen", "CommandOrControl+Shift+3", "CommandOrControl+Shift+4", "CommandOrControl+Shift+5", "Command+H", "Command+M", "Command+Q", "CommandOrControl+W", "F11"];

function setLocked(on) {
  if (!win || locked === on) return;
  locked = on;
  win.setKiosk(on);
  win.setAlwaysOnTop(on, "screen-saver");
  win.setVisibleOnAllWorkspaces(on);
  win.setClosable(!on); win.setMinimizable(!on);
  if (on) { for (const k of BLOCKED_GLOBAL) { try { globalShortcut.register(k, () => {}); } catch {} } win.focus(); }
  else globalShortcut.unregisterAll();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, autoHideMenuBar: true, title: "BHSSS Exam",
    backgroundColor: "#0c1222",
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: false, spellcheck: false },
  });
  win.removeMenu();
  win.setContentProtection(true); // screenshots / screen recording show a black window (Windows, macOS)
  const ua = win.webContents.getUserAgent().replace(/Electron\/\S+\s?/, "");
  win.webContents.setUserAgent(`${ua} BHSSSExamApp/${VERSION} BHSSSDesktop`);

  win.webContents.on("before-input-event", (e, i) => {
    const k = (i.key || "").toLowerCase();
    const mod = i.control || i.meta;
    if (k === "f12" || (mod && i.shift && ["i", "j", "c"].includes(k)) || (mod && k === "u")) return e.preventDefault();
    if (locked && (i.alt || i.meta || k === "f11" || k === "escape" || (mod && ["w", "q", "r", "n", "t", "tab", "p", "s"].includes(k)))) e.preventDefault();
  });
  win.on("close", (e) => { if (locked) e.preventDefault(); });
  win.on("blur", () => { if (locked) setTimeout(() => { win?.show(); win?.focus(); }, 150); });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith(ORIGIN)) { e.preventDefault(); if (!locked && /^https?:/.test(url)) shell.openExternal(url); } });
  win.webContents.setWindowOpenHandler(({ url }) => { if (!locked && /^https?:/.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("did-fail-load", (_e, code, _d, url, main) => {
    if (!main || code === -3) return;
    win.loadURL("data:text/html," + encodeURIComponent(`<body style="background:#0c1222;color:#f1f5f9;font-family:sans-serif;display:grid;place-items:center;height:100vh;margin:0;text-align:center"><div><h2>No internet connection</h2><p style="color:#94a3b8">Connect to Wi-Fi, then press Try again.</p><button onclick="location.href='${PORTAL}'" style="padding:12px 24px;border:0;border-radius:10px;background:#38bdf8;font-weight:600">Try again</button></div></body>`));
  });
  win.webContents.session.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === "fullscreen" || perm === "media"));
  win.loadURL(PORTAL);
}

ipcMain.on("bh-lock", () => setLocked(true));
ipcMain.on("bh-unlock", () => setLocked(false));
ipcMain.on("bh-open", (_e, u) => { if (!locked && /^https?:/.test(u)) shell.openExternal(u); });

if (!app.requestSingleInstanceLock()) app.exit(0);
app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on("window-all-closed", () => app.quit());
app.on("will-quit", () => globalShortcut.unregisterAll());
app.whenReady().then(createWindow);
