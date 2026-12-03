"""Manage the studio's Windows-owned Drama 3 worker independently of the web server."""

import os
from pathlib import Path
import subprocess
import threading
import time


POWERSHELL = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32/WindowsPowerShell/v1.0/powershell.exe"
PORT_CONFLICT_EXIT = 17  # Start.ps1 reserves this code for an occupied model port.


class LocalModelService:
    def __init__(self, launcher, data_dir, model_dir, probe):
        self.launcher = launcher
        self.data_dir = data_dir
        self.model_dir = model_dir
        self.probe = probe
        self.lock = threading.Lock()
        self.action = None
        self.loading_until = 0
        self.error = None

    def pick_directory(self, start, english):
        # The localhost web version also needs a native picker to obtain an absolute path.
        title = "Select model folder" if english else "选择模型目录"
        result = subprocess.run([str(POWERSHELL), "-NoProfile", "-NonInteractive", "-STA", "-File",
                                 str(self.launcher.with_name("Pick-ModelDirectory.ps1")), str(start), title],
                                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                encoding="utf-8", check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return result.stdout.rstrip("\r\n")

    def status(self):
        with self.lock:
            if self.action:
                return {"state": "loading" if self.action == "start" else "stopping", "busy": True, "error": None}
            probe = self.probe()
            if probe == "ready":
                self.loading_until = 0
                self.error = None
                return {"state": "ready", "busy": False, "error": None}
            if probe == "loading" or time.monotonic() < self.loading_until:
                return {"state": "loading", "busy": False, "error": None}
            if self.loading_until:
                self.loading_until = 0
                self.error = "engineStartFailed"
            return {"state": "error" if self.error else "stopped", "busy": False, "error": self.error}

    def request(self, action):
        with self.lock:
            if self.action or action == "start" and (self.probe() in ("ready", "loading") or time.monotonic() < self.loading_until):
                return
            self.action = action
            self.error = None
            self.loading_until = 0
            threading.Thread(target=self.run, args=(action,), daemon=True).start()

    def run(self, action):
        error = None
        try:
            flag = "-EngineOnly" if action == "start" else "-StopEngine"
            log = self.data_dir / "model-control.log"
            with log.open("ab") as output:
                subprocess.run([str(POWERSHELL), "-NoProfile", "-NonInteractive", "-File", str(self.launcher),
                                flag, "-DataDir", str(self.data_dir), "-ModelDir", str(self.model_dir)],
                               stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT,
                               timeout=55, check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except (OSError, subprocess.SubprocessError) as failure:
            error = "engineStartFailed" if action == "start" else "engineStopFailed"
            if isinstance(failure, subprocess.CalledProcessError) and failure.returncode == PORT_CONFLICT_EXIT:
                error = "enginePortInUse"
        with self.lock:
            self.action = None
            self.error = error
            if action == "start" and not error:
                self.loading_until = time.monotonic() + 180
