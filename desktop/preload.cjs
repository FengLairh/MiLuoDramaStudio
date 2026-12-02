"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("studioModelFolder", {
  choose: (directory, language) => ipcRenderer.invoke("studio-model:choose-folder", directory, language),
});

contextBridge.exposeInMainWorld("studioUpdates", {
  getState: () => ipcRenderer.invoke("studio-update:state"),
  check: () => ipcRenderer.invoke("studio-update:check"),
  downloadAndRestart: () => ipcRenderer.invoke("studio-update:install"),
  onState: listener => {
    if (typeof listener !== "function") return;
    ipcRenderer.on("studio-update:state-changed", (_event, state) => listener(state));
  },
});
