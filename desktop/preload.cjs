"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("studioUpdates", {
  getState: () => ipcRenderer.invoke("studio-update:state"),
  check: () => ipcRenderer.invoke("studio-update:check"),
  downloadAndRestart: () => ipcRenderer.invoke("studio-update:install"),
  onState: listener => {
    if (typeof listener !== "function") return;
    ipcRenderer.on("studio-update:state-changed", (_event, state) => listener(state));
  },
});
