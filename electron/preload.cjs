// Same bridge as the Android app: the exam screen calls lock() while a paper is open and unlock() after.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("BHExamApp", {
  lock: () => ipcRenderer.send("bh-lock"),
  unlock: () => ipcRenderer.send("bh-unlock"),
  openUrl: (u) => ipcRenderer.send("bh-open", String(u)),
  desktop: true,
});
