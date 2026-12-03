"""Script import, performance annotations and the local agent SDK bridge."""

import io
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
import tomllib
from xml.etree import ElementTree
import zipfile


ROOT = Path(__file__).resolve().parent
AGENTS = ("codex", "workbuddy", "deepseek")
AGENT_ERRORS = {"agentFailure", "agentLogin", "agentFormat", "agentTimeout", "buddyLoginRequired", "buddyKeyRejected",
                "deepseekRequest", "deepseekKeyRejected", "deepseekBalance", "deepseekRateLimit", "deepseekTruncated",
                "deepseekUnavailable"}
KINDS = {"emotion", "delivery", "emphasis", "pause"}
SCRIPT_LIMIT = 48000
LINE_LIMIT = 2000


def utf16_length(text):
    return len(text.encode("utf-16-le")) // 2


def annotations(text, tags):
    """Browser selection offsets are UTF-16 code units, including for emoji."""
    if not isinstance(tags, list) or len(tags) > 128:
        raise ValueError("agentFormat")
    points = {0}
    offset = 0
    for char in text:
        offset += 2 if ord(char) > 0xffff else 1
        points.add(offset)
    result = []
    for tag in tags:
        if not isinstance(tag, dict):
            raise ValueError("agentFormat")
        start, end, kind, label = (tag.get(k) for k in ("start", "end", "kind", "label"))
        if (type(start) is not int or type(end) is not int or start not in points or end not in points
                or end <= start or kind not in KINDS or not isinstance(label, str) or not 0 < len(label.strip()) <= 48):
            raise ValueError("agentFormat")
        result.append(dict(start=start, end=end, kind=kind, label=label.strip()))
    result.sort(key=lambda t: t["start"])
    if any(a["end"] > b["start"] for a, b in zip(result, result[1:])):
        raise ValueError("agentFormat")
    return result


def normalize_result(payload, mode):
    lines = payload.get("lines") if isinstance(payload, dict) else None
    if not isinstance(lines, list) or len(lines) > 800 or (mode == "line" and len(lines) != 1):
        raise ValueError("agentFormat")
    if not lines:
        raise ValueError("noDialogue")
    result = []
    for line in lines:
        if not isinstance(line, dict):
            raise ValueError("agentFormat")
        speaker, text, tags = (line.get(k) for k in ("speaker", "text", "tags"))
        if (not isinstance(speaker, str) or len(speaker) > 40 or not isinstance(text, str)
                or not text.strip() or utf16_length(text) > LINE_LIMIT or not isinstance(tags, list) or len(tags) > 128):
            raise ValueError("agentFormat")
        anchored = []
        for tag in tags:
            if not isinstance(tag, dict):
                raise ValueError("agentFormat")
            quote, nth = tag.get("quote"), tag.get("occurrence")
            if not isinstance(quote, str) or not quote or type(nth) is not int or not 1 <= nth <= len(text):
                raise ValueError("agentFormat")
            end = 0
            for _ in range(nth):
                start = text.find(quote, end)
                if start < 0:
                    raise ValueError("agentFormat")
                end = start + len(quote)
            anchored.append(dict(start=utf16_length(text[:start]), end=utf16_length(text[:end]),
                                 kind=tag.get("kind"), label=tag.get("label")))
        result.append(dict(speaker=speaker.strip(), text=text, tags=annotations(text, anchored)))
    return result


def docx_text(data):
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as doc:
            main = doc.getinfo("word/document.xml")
            if main.file_size > 5_000_000:
                raise ValueError("scriptTooLong")
            xml = doc.read(main)
            if b"<!DOCTYPE" in xml.upper():
                raise ValueError("scriptFileInvalid")
            root = ElementTree.fromstring(xml)
        ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
        paragraphs = ["".join((el.text or "") if el.tag == ns+"t" else "\t" if el.tag == ns+"tab" else "\n"
                              for el in p.iter() if el.tag in (ns+"t", ns+"tab", ns+"br"))
                      for p in root.iter(ns+"p")]
        text = "\n".join(paragraphs)
        if len(text) > SCRIPT_LIMIT:
            raise ValueError("scriptTooLong")
        return text
    except (zipfile.BadZipFile, KeyError, ElementTree.ParseError, RuntimeError) as error:
        raise ValueError("scriptFileInvalid") from error


def codex_executable():
    paths = [os.environ.get("MILUODRAMA_CODEX_EXE"), shutil.which("codex.exe")]
    vendor = Path(os.environ.get("APPDATA", "")) / "npm/node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc"
    paths.extend([vendor / "bin/codex.exe", vendor / "codex/codex.exe", Path.home() / ".local/bin/codex.exe"])
    for path in paths:
        if path and Path(path).is_absolute() and Path(path).is_file():
            return str(path)
    return None


def agent_runtime():
    bundled = os.environ.get("MILUODRAMA_AGENT_NODE")
    node = bundled or shutil.which("node")
    if not node:
        raise ValueError("agentUnavailable")
    env = os.environ.copy()
    if bundled:
        env["ELECTRON_RUN_AS_NODE"] = "1"
    return node, env


def open_workbuddy_login(workspace):
    node, env = agent_runtime()
    override = os.environ.get("CODEBUDDY_CODE_PATH")
    cli = Path(override) if override else None
    if not cli or not cli.is_absolute() or not cli.is_file():
        cli = ROOT / "agents/node_modules/@tencent-ai/agent-sdk/cli/bin/codebuddy"
    if not cli.is_file() or not hasattr(subprocess, "CREATE_NEW_CONSOLE"):
        raise ValueError("buddyTerminalFailed")
    for name in ("CODEBUDDY_API_KEY", "CODEBUDDY_AUTH_TOKEN"):
        env.pop(name, None)
    # Values pass through the environment, so paths are never interpolated into a command.
    env.update(MILUODRAMA_LOGIN_NODE=node, MILUODRAMA_LOGIN_CLI=str(cli))
    powershell = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    invoke = ('$Host.UI.RawUI.WindowTitle = "MiLuoDramaStudio - WorkBuddy Code CLI"; '
              'if ($env:MILUODRAMA_LOGIN_CLI.EndsWith(".exe", [StringComparison]::OrdinalIgnoreCase)) { '
              '& $env:MILUODRAMA_LOGIN_CLI --permission-mode dontAsk --strict-mcp-config --tools=; '
              '} else { & $env:MILUODRAMA_LOGIN_NODE $env:MILUODRAMA_LOGIN_CLI '
              '--permission-mode dontAsk --strict-mcp-config --tools=; }')
    try:
        return subprocess.Popen([str(powershell), "-NoProfile", "-Command", invoke], cwd=workspace, env=env,
                                creationflags=subprocess.CREATE_NEW_CONSOLE)
    except OSError:
        raise ValueError("buddyTerminalFailed") from None


def analyze(body, *, model="", api_key=""):
    mode, provider, text = (body.get(k) for k in ("mode", "provider", "text"))
    if mode not in ("import", "line") or provider not in AGENTS or not isinstance(text, str) or not text.strip():
        raise ValueError("agentInput")
    if len(text) > (LINE_LIMIT if mode == "line" else SCRIPT_LIMIT):
        raise ValueError("scriptTooLong")
    bridge = ROOT / "agents/analyze.mjs"
    if provider == "deepseek" and not api_key:
        raise ValueError("agentKeyNeeded")
    node, env = agent_runtime()
    if provider != "deepseek" and not (bridge.parent / "node_modules").is_dir():
        raise ValueError("agentUnavailable")
    request = {"provider": provider, "model": model, "apiKey": api_key,
               "material": {"mode": mode, "text": text, "speaker": str(body.get("speaker", ""))[:40],
               "instruction": str(body.get("instruction", ""))[:500], "language": "en" if body.get("language") == "en" else "zh"}}
    if provider == "codex":
        request["codexPath"] = codex_executable()
        if not request["codexPath"]:
            raise ValueError("codexUnavailable")
        config = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex") / "config.toml"
        with config.open("rb") if config.is_file() and not api_key else io.BytesIO() as stream:
            request["mcpNames"] = list(tomllib.load(stream).get("mcp_servers", {}))
    with TemporaryDirectory(prefix="miluodrama-dialogue-") as cwd:
        if api_key and provider == "codex":
            # Keep this explicit API-key connection independent of local CLI provider and login overrides.
            home = Path(cwd) / "codex"
            home.mkdir()
            env["CODEX_HOME"] = str(home)
        if api_key and provider == "workbuddy":
            for name in ("CODEBUDDY_AUTH_TOKEN", "CODEBUDDY_BASE_URL", "BASE_URL", "ANTHROPIC_BASE_URL"):
                env.pop(name, None)
        proc = subprocess.Popen([node, str(bridge)], cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        try:
            output, _ = proc.communicate(json.dumps(request, ensure_ascii=False).encode("utf-8"), timeout=165)
        except subprocess.TimeoutExpired:
            if os.name == "nt":
                subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True,
                               creationflags=subprocess.CREATE_NO_WINDOW)
            proc.kill()
            proc.communicate()
            raise ValueError("agentTimeout") from None
    try:
        result = json.loads(output)
    except (ValueError, UnicodeError):
        raise ValueError("agentFailure") from None
    if proc.returncode:
        code = result.get("error") if isinstance(result, dict) else None
        raise ValueError(code if code in AGENT_ERRORS else "agentFailure")
    return normalize_result(result, mode)
