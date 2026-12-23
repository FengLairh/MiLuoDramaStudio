"""Local chapter-based dubbing workbench with a persistent offline TTS worker."""

import argparse
import base64
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import suppress
from datetime import datetime, timezone
import hashlib
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
import threading
from urllib.parse import parse_qs, quote, urlsplit
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, Request, build_opener
import uuid
import wave
import zipfile

from model_service import LocalModelService
import dialogue
import openapi_audio as openapi
import provider_credentials as credentials
import seedance_audio as cloud


ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
WEB = ROOT / "web"
CATALOG = ROOT / "catalog" / "fish-zh.json"
PACKAGED_VOICES = ROOT.parent / "voice-library" / "voices"
LEGACY_VOICES = Path(r"D:\WorkSpace\DSH_Space\fish_audio_voice_library\voices")
VOICE_ARCHIVE_DOWNLOAD_URL = os.environ.get("MILUODRAMA_VOICE_ARCHIVE_URL") or "https://pan.quark.cn/s/ef15773fed62"
VOICE_ARCHIVE_DOWNLOAD_CODE = os.environ.get("MILUODRAMA_VOICE_ARCHIVE_CODE") or "YNqY"
ARCHIVED_VOICES = PACKAGED_VOICES if PACKAGED_VOICES.is_dir() else LEGACY_VOICES
PACKAGED_MEDIA = ROOT.parent / "tools" / "ffmpeg"
ARCHIVE_GROUP = "Fish 本地试听"
ENGINE_URL = "http://127.0.0.1:8767"
MODEL_NAME = "Drama 3 Q5_K_S"
LOCAL_MODEL_FILES = ("drama-3.Q5_K_S.gguf", "drama-3.mmproj-bf16-with-encoder.gguf")
LOCAL_MODEL_ROOT = Path(os.environ.get("MILUODRAMA_MODEL_ROOT") or "E:/AI/Drama3-Local")
PCM_RATE = 44100
UPLOAD_MAX = 48 * 1024 * 1024
REFERENCE_FORMATS = {".mp3", ".wav", ".ogg", ".m4a", ".flac", ".aac", ".webm"}
IDENTIFIER = re.compile(r"[a-z0-9_-]{1,64}\Z")
HASH = re.compile(r"[0-9a-f]{64}\Z")
FISH_VOICE_ID = re.compile(r"[0-9a-f]{32}\Z")
FISH_SAMPLE = re.compile(r"sample-([0-9]+)\.(?:mp3|wav)\Z")
COLORS = ("#aa3c40", "#146b61", "#6942b7", "#a66421", "#345589", "#7d456f")
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
ACTIVE_JOBS = {"queued", "running", "stopping"}


def select_voice_archive(data_dir=None):
    configured = os.environ.get("MILUODRAMA_VOICE_ARCHIVE")
    candidates = [
        Path(configured) if configured else None,
        Path(data_dir) / "voice-library" / "voices" if data_dir else None,
        PACKAGED_VOICES,
        LEGACY_VOICES,
    ]
    for candidate in candidates:
        if candidate and candidate.is_dir():
            return candidate.resolve()
    for candidate in candidates:
        if candidate:
            return candidate.resolve()
    return PACKAGED_VOICES.resolve()


class ClientError(Exception):
    def __init__(self, message, status=400):
        self.status = status
        super().__init__(message)


class RenderStopped(Exception):
    pass


def key():
    return uuid.uuid4().hex


def safe_id(value):
    if not isinstance(value, str) or not IDENTIFIER.fullmatch(value):
        raise ClientError("无效的项目、章节或台词编号。")
    return value


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def archive_media(voice_id, filename):
    if not FISH_VOICE_ID.fullmatch(voice_id):
        raise ClientError("找不到这项试听资源。", 404)
    folder = ARCHIVED_VOICES / voice_id
    if filename == "cover.jpg":
        path, mime = folder / filename, "image/jpeg"
    elif FISH_SAMPLE.fullmatch(filename):
        path = folder / "samples" / filename
        mime = "audio/wav" if path.suffix == ".wav" else "audio/mpeg"
    else:
        raise ClientError("找不到这项试听资源。", 404)
    path = path.resolve()
    if not path.is_relative_to(ARCHIVED_VOICES.resolve()) or not path.is_file() or not path.stat().st_size:
        raise ClientError("找不到这项试听资源。", 404)
    return path, mime


def archived_voices():
    if not ARCHIVED_VOICES.is_dir():
        return []
    entries = []
    for folder in ARCHIVED_VOICES.iterdir():
        if not FISH_VOICE_ID.fullmatch(folder.name) or not folder.is_dir():
            continue
        try:
            meta = read_json(folder / "meta.json")
            original_samples = meta.get("samples") or []
            samples = []
            for path in sorted((folder / "samples").glob("sample-*")):
                match = FISH_SAMPLE.fullmatch(path.name)
                if not match or not path.is_file() or not path.stat().st_size:
                    continue
                number = int(match[1])
                entry = {"name": path.name, "url": f"/api/library/media/{folder.name}/{path.name}"}
                if isinstance(original_samples, list) and 1 <= number <= len(original_samples):
                    original = original_samples[number - 1]
                    if isinstance(original, dict) and isinstance(original.get("text"), str):
                        entry["transcript"] = original["text"].strip()[:6000]
                samples.append(entry)
        except (OSError, ValueError):
            continue
        cover = folder / "cover.jpg"
        entry = {
            "id": folder.name,
            "name": title(meta.get("title"), folder.name),
            "description": meta.get("description") or "",
            "group": ARCHIVE_GROUP,
            "kind": "fish-archive",
            "tags": meta.get("tags") or [],
            "languages": meta.get("languages") or [],
            "coverUrl": f"/api/library/media/{folder.name}/{cover.name}" if cover.is_file() else None,
            "samples": samples,
        }
        entries.append(((bool(samples), meta.get("like_count") or 0, folder.name), entry))
    return [entry for _, entry in sorted(entries, key=lambda pair: pair[0], reverse=True)]


def atomic_json(path, value):
    staging = path.with_name(f"{path.stem}.{key()}.tmp")
    try:
        staging.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
        staging.replace(path)
    finally:
        staging.unlink(missing_ok=True)


def title(value, fallback):
    return str(value or "").strip()[:100] or fallback


def as_number(value, minimum, maximum, default):
    try:
        number = float(value)
    except (ValueError, TypeError):
        return default
    if not minimum <= number <= maximum:
        return default
    return number


def media_executable(name):
    executable = f"{name}.exe" if os.name == "nt" else name
    configured = os.environ.get("MILUODRAMA_FFMPEG_DIR")
    candidates = ([Path(configured) / executable] if configured else []) + [PACKAGED_MEDIA / executable]
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    return shutil.which(name) or name


def run_media(name, *args):
    try:
        return subprocess.run(
            [media_executable(name), *args], capture_output=True, check=True, timeout=180,
            creationflags=NO_WINDOW,
        ).stdout
    except FileNotFoundError:
        raise ClientError(f"缺少 {name}。请安装 FFmpeg，或设置 MILUODRAMA_FFMPEG_DIR 指向包含 ffmpeg.exe 和 ffprobe.exe 的 bin 目录。", 503) from None


def fingerprint(line, speaker):
    reference = speaker.get("reference")
    if not reference or not line["text"].strip():
        return None
    inputs = [reference["id"], speaker["transcript"].strip(), line["text"].strip(), line["speed"], MODEL_NAME]
    return hashlib.sha256(json.dumps(inputs, ensure_ascii=False).encode("utf-8")).hexdigest()


def speech_chunks(text):
    text = re.sub(r"<\|speaker:\d+\|>", "", text).strip()
    limit = 220
    while len(text) > limit:
        split = max(text.rfind(mark, 100, limit) for mark in "。！？!?；;，,\n")
        end = split + 1 if split >= 100 else limit
        yield text[:end].strip()
        text = text[end:].strip()
    if text:
        yield text


def speech_parts(text):
    for part in re.split(r"(\[pause(?::[0-9.]+)?\])", text.strip(), flags=re.I):
        if part.lower().startswith("[pause"):
            yield as_number(part[7:-1] if ":" in part else "0.4", 0, 10, 0.4)
        else:
            yield from speech_chunks(part)


def render_key(pid, line, speaker, model, route=None):
    if model == "local":
        return fingerprint(line, speaker)
    voice = cloud.voice_id(speaker, model, route["defaultVoice"] if route else None)
    if not voice or not line["text"].strip():
        return None
    values = [model, pid, line["id"], speaker["id"], voice, line["text"].strip(), line["speed"]]
    if route and route["baseUrl"] != openapi.SEEDANCE_BASE:
        values.append(route["baseUrl"])
    return hashlib.sha256(json.dumps(values, ensure_ascii=False).encode("utf-8")).hexdigest()


class Engine:
    def __init__(self):
        self.client = build_opener(ProxyHandler({}))

    def headers(self):
        token = (DATA / "engine-key.txt").read_text(encoding="ascii").strip()
        return {"Content-Type": "application/json", "Authorization": f"Bearer {token}"}

    @property
    def state(self):
        try:
            req = Request(ENGINE_URL + "/health", headers=self.headers())
            with self.client.open(req, timeout=1.5) as response:
                return "ready" if response.status == 200 else "stopped"
        except HTTPError as error:
            return "loading" if error.code == 503 else "stopped"
        except (URLError, TimeoutError, OSError):
            return "stopped"

    def generate(self, reference, text, transcript, output):
        payload = {
            "input": "<|speaker:0|>" + text,
            "speaker_ref_b64": base64.b64encode(reference.read_bytes()).decode("ascii"),
            "speaker_ref_text": transcript,
            "response_format": "wav", "n_predict": max(160, min(1800, len(text) * 12)),
        }
        req = Request(ENGINE_URL + "/tts", json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                      headers=self.headers())
        try:
            with self.client.open(req, timeout=480) as response:
                audio = response.read()
        except HTTPError as error:
            raise RuntimeError(f"本地 Drama 3 返回 {error.code}。{error.read(450).decode('utf-8', 'replace')}") from error
        except (URLError, TimeoutError) as error:
            raise RuntimeError("本地 Drama 3 不可用或推理超时。") from error
        if not audio.startswith(b"RIFF"):
            raise RuntimeError("Drama 3 未返回 WAV 音频。")
        output.write_bytes(audio)


class Studio:
    def __init__(self):
        self.lock = threading.RLock()
        self.engine = Engine()
        default_model_dir = ROOT / "model" if DATA == ROOT / "data" else DATA / "model"
        self.model_dir = Path(os.environ.get("MILUODRAMA_MODEL_DIR") or default_model_dir).resolve()
        self.model_dir.mkdir(parents=True, exist_ok=True)
        self.local_model = LocalModelService(ROOT / "Start.ps1", DATA, self.model_dir, lambda: self.engine.state)
        self.folder_picker_lock = threading.Lock()
        self.agent_busy = threading.Lock()
        self.buddy_login = None
        self.cloud = cloud.SeedanceAudio()
        self.cloud_slots = threading.BoundedSemaphore(cloud.MAX_PARALLEL)
        self.provider_lock = threading.Lock()
        self.jobs = {}
        for name in ("projects", "references", "clips", "voices", "rendered"):
            (DATA / name).mkdir(parents=True, exist_ok=True)

    def cloud_config(self):
        path = DATA / "models.json"
        with self.lock:
            raw = read_json(path) if path.is_file() else {}
        return {**cloud.normalize_settings(raw), "baseUrl": openapi.normalize_base(raw.get("baseUrl", openapi.SEEDANCE_BASE)),
                "credentialId": raw.get("credentialId", ""), "verified": raw.get("verified") is True,
                "models": raw.get("models", [])}

    def provider_token(self, config):
        identifier = config["credentialId"]
        if identifier:
            if isinstance(identifier, str) and FISH_VOICE_ID.fullmatch(identifier):
                with suppress(OSError, UnicodeError):
                    return credentials.read(identifier)
            return ""
        return cloud.credential(config["keyEnv"]) if config["baseUrl"] == openapi.SEEDANCE_BASE else ""

    def agent_config(self):
        path = DATA / "agent-connections.json"
        return read_json(path) if path.is_file() else {"active": None, "profiles": {}}

    def agent_connections(self):
        config = self.agent_config()
        return {"active": config["active"], "profiles": {
            name: {"model": profile["model"], "auth": profile["auth"], "testedAt": profile["testedAt"]}
            for name, profile in config["profiles"].items()}}

    def agent_key(self, profile):
        if profile.get("auth") != "key":
            return ""
        identifier = profile.get("credentialId", "")
        if not re.fullmatch(r"agent-[0-9a-f]{32}", identifier):
            raise ClientError("agentKeyNeeded")
        try:
            token = credentials.read(identifier)
        except OSError:
            raise ClientError("agentKeyStoreFailed", 500) from None
        if not token:
            raise ClientError("agentKeyNeeded")
        return token

    def start_buddy_login(self):
        with self.lock:
            if self.buddy_login is not None and self.buddy_login.poll() is None:
                return {"started": False}
            workspace = DATA / "agent-login"
            workspace.mkdir(exist_ok=True)
            self.buddy_login = dialogue.open_workbuddy_login(workspace)
            return {"started": True}

    def test_agent(self, body):
        name, auth = body.get("provider"), body.get("auth")
        model = body.get("model", "")
        if name not in dialogue.AGENTS or auth not in ("local", "key"):
            raise ClientError("agentInput")
        if name == "deepseek" and auth != "key":
            raise ClientError("agentKeyNeeded")
        if not isinstance(model, str) or (model and not re.fullmatch(r"[\w][\w./:-]{0,127}", model, re.ASCII)):
            raise ClientError("agentModelInvalid")
        config = self.agent_config()
        old = config["profiles"].get(name, {})
        supplied = openapi.normalize_key(body.get("apiKey", "")) if auth == "key" else ""
        token = (supplied or self.agent_key(old)) if auth == "key" else ""
        if auth == "key" and not token:
            raise ClientError("agentKeyNeeded")
        # Exercise the same SDK, authentication, model and response parser used for a real dialogue analysis.
        dialogue.analyze({"provider": name, "mode": "line", "text": "Hello.", "language": "en"},
                         model=model, api_key=token)
        previous = old.get("credentialId", "")
        identifier = previous if auth == "key" else ""
        if supplied:
            identifier = "agent-" + key()
            try:
                credentials.write(identifier, token)
            except OSError:
                raise ClientError("agentKeyStoreFailed", 500) from None
        try:
            config["profiles"][name] = {"model": model, "auth": auth, "credentialId": identifier,
                                         "testedAt": datetime.now(timezone.utc).isoformat()}
            config["active"] = name
            atomic_json(DATA / "agent-connections.json", config)
        except OSError:
            if supplied:
                with suppress(OSError):
                    credentials.remove(identifier)
            raise
        if previous and previous != identifier:
            with suppress(OSError):
                credentials.remove(previous)
        return self.agent_connections()

    def analyze_dialogue(self, body):
        config = self.agent_config()
        name = config["active"] or body.get("provider", "codex")
        if name not in dialogue.AGENTS:
            raise ClientError("agentInput")
        profile = config["profiles"].get(name, {})
        return {"lines": dialogue.analyze({**body, "provider": name}, model=profile.get("model", ""),
                                           api_key=self.agent_key(profile))}

    def local_status(self):
        local = self.local_model.status()
        with self.lock:
            local["inUse"] = any(job["model"] == "local" and job["status"] in ACTIVE_JOBS for job in self.jobs.values())
        return local

    def active_job_count(self):
        with self.lock:
            return sum(job["status"] in ACTIVE_JOBS for job in self.jobs.values()) + int(self.agent_busy.locked())

    def model_placement(self):
        settings_file = DATA / "model-directory.json"
        chosen = Path(read_json(settings_file)["directory"]) if settings_file.is_file() else None
        fallback = LOCAL_MODEL_ROOT.resolve() / "models"
        candidates = (chosen,) if chosen else (self.model_dir, fallback)
        selected = next((folder for folder in candidates
                         if all((folder / filename).is_file() for filename in LOCAL_MODEL_FILES)), None)
        return {"directory": str(self.model_dir), "files": LOCAL_MODEL_FILES, "configured": str(chosen) if chosen else None,
                "selected": str(selected) if selected else None}

    def set_model_directory(self, directory):
        if not isinstance(directory, (str, Path)) or "\0" in str(directory):
            raise ClientError("请选择本机磁盘上的模型目录。")
        folder = Path(directory)
        if not folder.is_absolute() or folder.drive.startswith("\\\\"):
            raise ClientError("请选择本机磁盘上的模型目录。")
        folder = folder.resolve()
        missing = [name for name in LOCAL_MODEL_FILES if not (folder / name).is_file()]
        if missing:
            return {"missing": missing}
        with self.lock:
            atomic_json(DATA / "model-directory.json", {"directory": str(folder)})
            return {"modelPlacement": self.model_placement()}

    def choose_model_directory(self, language):
        if not self.folder_picker_lock.acquire(blocking=False):
            raise ClientError("模型目录选择窗口已打开。", 409)
        try:
            placement = self.model_placement()
            start = placement["selected"] or placement["configured"] or self.model_dir
            directory = self.local_model.pick_directory(start, language == "en")
            return self.set_model_directory(directory) if directory else {"canceled": True}
        except (OSError, subprocess.SubprocessError):
            raise ClientError("无法打开或保存模型目录，请重试。", 500) from None
        finally:
            self.folder_picker_lock.release()

    def models(self):
        config = self.cloud_config()
        key_available = bool(self.provider_token(config))
        verified = config["enabled"] and config["verified"] and key_available
        known = {entry["id"]: entry for entry in cloud.catalog()} if config["baseUrl"] == openapi.SEEDANCE_BASE else {}
        confirmed = {entry["id"]: entry for entry in config["models"]} if verified else {}
        entries = [{**entry, "available": model in confirmed,
                    "renderable": model in confirmed and entry["kind"] == "tts"
                    and (config["baseUrl"] != openapi.SEEDANCE_BASE or model in cloud.TTS)}
                   for model, entry in {**known, **confirmed}.items()]
        return {"local": self.local_status(), "modelPlacement": self.model_placement(),
                "provider": {"baseUrl": config["baseUrl"], "parallel": config["parallel"],
                                               "keyAvailable": key_available, "verified": verified}, "catalog": entries}

    def test_provider(self, body):
        try:
            base = openapi.normalize_base(body.get("baseUrl"))
            supplied = openapi.normalize_key(body.get("apiKey", ""))
        except ValueError as error:
            raise ClientError(str(error)) from None
        with self.provider_lock:
            current = self.cloud_config()
            same_base = current["baseUrl"] == base
            token = supplied or (self.provider_token(current) if same_base else "")
            if not token:
                raise ClientError("请输入 API Key 后测试连接。")
            try:
                entries = openapi.OpenAPIAudio(base).discover(token)
            except ValueError as error:
                raise ClientError(str(error)) from None
            previous = current["credentialId"]
            identifier = key() if supplied else previous
            if supplied:
                try:
                    credentials.write(identifier, token)
                except OSError:
                    raise ClientError("无法保存 API Key，请检查 Windows 凭据管理器。", 500) from None
            try:
                with self.lock:
                    atomic_json(DATA / "models.json", {**current, "baseUrl": base, "enabled": True,
                                                       "verified": True, "models": entries, "credentialId": identifier})
            except OSError:
                if supplied:
                    with suppress(OSError):
                        credentials.remove(identifier)
                raise
            if supplied and previous:
                with suppress(OSError):
                    credentials.remove(previous)
        return self.models()

    def control_model(self, action):
        if action not in ("start", "stop"):
            raise ClientError("无效的模型操作。")
        with self.lock:
            if action == "stop" and any(job["model"] == "local" and job["status"] in ACTIVE_JOBS
                                        for job in self.jobs.values()):
                raise ClientError("请等待或停止本地配音任务后，再卸载模型。", 409)
            self.local_model.request(action)
        return self.models()

    def reference_path(self, rid):
        if not isinstance(rid, str) or not HASH.fullmatch(rid):
            raise ClientError("无效的参考音频编号。")
        return DATA / "references" / f"{rid}.wav"

    def save_reference(self, stream, length, label):
        if length < 1 or length > UPLOAD_MAX:
            raise ClientError("请上传小于 48 MB 的音频。")
        if Path(label).suffix.lower() not in REFERENCE_FORMATS:
            raise ClientError("请选择 WAV、MP3、FLAC、M4A 或 OGG 音频。")
        with TemporaryDirectory(dir=DATA, prefix="upload-") as tmp:
            incoming = Path(tmp) / ("input" + Path(label).suffix.lower())
            remaining = length
            with incoming.open("wb") as out:
                while remaining:
                    chunk = stream.read(min(remaining, 1024 * 1024))
                    if not chunk:
                        raise ClientError("上传中断。")
                    out.write(chunk)
                    remaining -= len(chunk)
            try:
                value = run_media("ffprobe", "-v", "error", "-show_entries",
                                  "format=duration", "-of", "csv=p=0", str(incoming))
                duration = float(value.strip())
                if not 0.5 <= duration <= 30:
                    raise ClientError("参考音频需在 0.5–30 秒之间，建议使用清晰的 5–15 秒单人录音。")
                normalized = Path(tmp) / "reference.wav"
                run_media("ffmpeg", "-v", "error", "-nostdin", "-i", str(incoming),
                          "-map", "0:a:0", "-ac", "1", "-ar", str(PCM_RATE), "-c:a",
                          "pcm_s16le", str(normalized))
            except (subprocess.SubprocessError, ValueError) as error:
                raise ClientError("参考音频无法解码。") from error
            rid = hashlib.sha256(normalized.read_bytes()).hexdigest()
            with self.lock:
                path = self.reference_path(rid)
                if not path.exists():
                    normalized.replace(path)
        return {"id": rid, "name": Path(label).name[:160], "seconds": round(duration, 3)}

    def projects(self):
        data = [read_json(path) for path in (DATA / "projects").glob("*.json")]
        return [
            {"id": d["id"], "title": d["title"], "updated": d["updated"]}
            for d in sorted(data, key=lambda row: row["updated"], reverse=True)
        ]

    @staticmethod
    def voice_key(reference, transcript):
        source = f"{reference['id']}\0{transcript.strip()}"
        return hashlib.sha256(source.encode("utf-8")).hexdigest()[:24]

    def add_library_voice(self, value):
        reference = value.get("reference")
        transcript = str(value.get("transcript") or "").strip()[:6000]
        if not isinstance(reference, dict) or not self.reference_path(reference.get("id")).is_file():
            raise ClientError("请先上传可用的参考音频。")
        if not transcript:
            raise ClientError("请填写参考录音里实际说出的文字。")
        voice_id = self.voice_key(reference, transcript)
        entry = {
            "id": voice_id,
            "name": title(value.get("name"), "未命名音色"),
            "group": "我的音色",
            "kind": "local",
            "reference": {
                "id": reference["id"],
                "name": title(reference.get("name"), "参考录音"),
                "seconds": as_number(reference.get("seconds"), 0, 30, 0),
            },
            "transcript": transcript,
            "tags": [
                tag.strip()[:20] for tag in re.split(r"[，,、]", str(value.get("tags", "")))
                if tag.strip()
            ][:8],
        }
        with self.lock:
            atomic_json(DATA / "voices" / f"{voice_id}.json", entry)
        return entry

    def library(self):
        local = {p.stem: read_json(p) for p in sorted((DATA / "voices").glob("*.json"))}
        for project in self.projects():
            for speaker in self.get(project["id"])["speakers"]:
                ref = speaker.get("reference")
                transcript = speaker.get("transcript", "").strip()
                if not (ref and transcript and self.reference_path(ref["id"]).is_file()):
                    continue
                voice_id = self.voice_key(ref, transcript)
                local.setdefault(voice_id, {
                    "id": voice_id,
                    "name": speaker["name"],
                    "group": "我的音色",
                    "kind": "local",
                    "reference": ref,
                    "transcript": transcript,
                    "tags": [project["title"]],
                })
        catalog = read_json(CATALOG)
        remote = [
            {
                "id": voice_id,
                "name": name,
                "group": group["name"],
                "kind": "fish",
                "tags": ["中文", *tags],
                "sourceUrl": f"https://fish.audio/app/m/{voice_id}",
            }
            for group in catalog["groups"]
            for voice_id, name, *tags in group["voices"]
        ]
        archive = archived_voices()
        archived_by_id = {entry["id"]: entry for entry in archive}
        online_only = []
        for item in remote:
            entry = archived_by_id.get(item["id"])
            if entry is None:
                online_only.append(item)
                continue
            entry.setdefault("catalogGroups", []).append(item["group"])
            entry["tags"] = list(dict.fromkeys([*entry["tags"], *item["tags"]]))
            entry["sourceUrl"] = item["sourceUrl"]
        return {"voices": [*local.values(), *archive, *online_only], "source": catalog["source"],
                "snapshot": catalog["snapshot"], "count": len(online_only), "archiveCount": len(archive),
                "archiveAvailable": ARCHIVED_VOICES.is_dir(), "archivePath": str(ARCHIVED_VOICES),
                "archiveDownloadUrl": VOICE_ARCHIVE_DOWNLOAD_URL, "archiveDownloadCode": VOICE_ARCHIVE_DOWNLOAD_CODE}

    def create(self, name):
        pid, chapter = key(), key()
        data = {
            "id": pid, "title": title(name, "新建配音项目"), "revision": 0,
            "updated": datetime.now(timezone.utc).isoformat(), "activeChapter": chapter,
            "speakers": [
                {"id": f"s{i}", "name": n, "color": COLORS[i], "language": "zh",
                 "reference": None, "transcript": ""}
                for i, n in enumerate(("甲", "乙"))
            ],
            "chapters": [{"id": chapter, "title": "第一章", "lines": []}],
        }
        atomic_json(DATA / "projects" / f"{pid}.json", data)
        return self.with_clips(data)

    def get(self, pid):
        path = DATA / "projects" / f"{safe_id(pid)}.json"
        if not path.is_file():
            raise ClientError("找不到这个项目。", 404)
        return read_json(path)

    def save(self, pid, value):
        with self.lock:
            current = self.get(pid)
            if value.get("revision") != current["revision"]:
                raise ClientError("此项目已在另一个窗口更新，刷新后再编辑。", 409)
            speakers, chapters = value.get("speakers"), value.get("chapters")
            if not isinstance(speakers, list) or not 1 <= len(speakers) <= 16:
                raise ClientError("每个项目可设置 1–16 个角色。")
            if not isinstance(chapters, list) or not 1 <= len(chapters) <= 100:
                raise ClientError("每个项目可设置 1–100 章。")
            clean_speakers = []
            for i, speaker in enumerate(speakers):
                ref = speaker.get("reference")
                if ref:
                    rid = ref.get("id")
                    if not self.reference_path(rid).is_file():
                        raise ClientError("参考音频已找不到，请重新上传。")
                    ref = {
                        "id": rid, "name": title(ref.get("name"), "参考音频"),
                        "seconds": as_number(ref.get("seconds"), 0, 30, 0),
                    }
                lang = speaker.get("language", "zh")
                api_voices = speaker.get("apiVoices")
                api_voices = {model: value.strip()[:120] for model, value in api_voices.items()
                              if openapi.MODEL_ID.fullmatch(model) and isinstance(value, str) and value.strip()} if isinstance(api_voices, dict) else {}
                clean_speakers.append({
                    "id": safe_id(speaker.get("id")), "name": title(speaker.get("name"), f"角色 {i+1}"),
                    "reference": ref, "color": COLORS[i % len(COLORS)],
                    "language": lang if lang in ("zh", "en", "ja", "yue") else "zh",
                    "transcript": str(speaker.get("transcript", ""))[:6000],
                    **({"apiVoices": api_voices} if api_voices else {}),
                })
            ids = {speaker["id"] for speaker in clean_speakers}
            if len(ids) != len(clean_speakers):
                raise ClientError("角色编号不能重复。")
            clean_chapters, chapter_ids, line_ids = [], set(), set()
            for i, chapter in enumerate(chapters):
                cid = safe_id(chapter.get("id"))
                raw_lines = chapter.get("lines")
                if cid in chapter_ids or not isinstance(raw_lines, list) or len(raw_lines) > 800:
                    raise ClientError("章节编号重复，或章节台词已超过 800 条。")
                chapter_ids.add(cid)
                lines = []
                for line in raw_lines:
                    lid = safe_id(line.get("id"))
                    if lid in line_ids or line.get("speaker") not in ids:
                        raise ClientError("台词编号重复或角色无效。")
                    line_ids.add(lid)
                    text = str(line.get("text", ""))[:2000]
                    try:
                        tags = dialogue.annotations(text, line.get("tags", []))
                    except ValueError:
                        raise ClientError("invalidTags") from None
                    lines.append({
                        "id": lid, "speaker": line["speaker"], "text": text, "tags": tags,
                        "gapMs": round(as_number(line.get("gapMs"), 0, 10000, 240)),
                        "speed": round(as_number(line.get("speed"), 0.6, 1.7, 1), 2),
                    })
                clean_chapters.append({"id": cid, "title": title(chapter.get("title"), f"第 {i+1} 章"),
                                       "lines": lines})
            data = {
                "id": pid, "title": title(value.get("title"), current["title"]),
                "revision": current["revision"] + 1, "updated": datetime.now(timezone.utc).isoformat(),
                "speakers": clean_speakers, "chapters": clean_chapters,
                "activeChapter": value.get("activeChapter") if value.get("activeChapter") in chapter_ids
                else clean_chapters[0]["id"],
            }
            atomic_json(DATA / "projects" / f"{pid}.json", data)
        return self.with_clips(data)

    def clip_choice(self, pid, line, speaker):
        selected = DATA / "rendered" / f"{pid}-{line['id']}.json"
        if selected.is_file():
            pick = read_json(selected)
            model = pick.get("model")
            route = pick.get("route")
            if model == "local" or model in cloud.TTS or route:
                clip = render_key(pid, line, speaker, model, route)
                if clip and clip == pick.get("clip") and (DATA / "clips" / f"{clip}.wav").is_file():
                    return clip
        return fingerprint(line, speaker)

    def with_clips(self, data):
        speakers = {voice["id"]: voice for voice in data["speakers"]}
        clips = {}
        for chapter in data["chapters"]:
            for line in chapter["lines"]:
                clip = self.clip_choice(data["id"], line, speakers[line["speaker"]])
                meta = DATA / "clips" / f"{clip}.json"
                if clip and meta.is_file():
                    clips[line["id"]] = read_json(meta)
        return {**data, "clips": clips}

    def selected(self, data, chapter=None):
        speakers = {voice["id"]: voice for voice in data["speakers"]}
        chapters = [c for c in data["chapters"] if chapter is None or c["id"] == chapter]
        if not chapters:
            raise ClientError("找不到这个章节。", 404)
        return [(line, speakers[line["speaker"]]) for c in chapters for line in c["lines"]
                if line["text"].strip()]

    def syllables(self, line, speaker, temp, model, token, stopped, route=None):
        pcm = bytearray()
        provider = openapi.OpenAPIAudio(route["baseUrl"]) if route and route["baseUrl"] != openapi.SEEDANCE_BASE else self.cloud
        for i, part in enumerate(speech_parts(line["text"])):
            if not isinstance(part, str):
                pcm.extend(bytes(2 * round(PCM_RATE * part)))
                continue
            raw = temp / f"part{i}.audio"
            if model == "local":
                self.engine.generate(
                    self.reference_path(speaker["reference"]["id"]), part,
                    speaker["transcript"].strip(), raw,
                )
            else:
                if stopped():
                    raise RenderStopped()
                voice = cloud.voice_id(speaker, model, route["defaultVoice"] if route else None)
                provider.generate(model, voice, part, token, raw)
            pcm.extend(run_media(
                "ffmpeg", "-v", "error", "-nostdin", "-protocol_whitelist", "file,pipe", "-i", str(raw), "-af",
                f"atempo={line['speed']}", "-ac", "1", "-ar", str(PCM_RATE), "-f", "s16le", "-",
            ))
        return bytes(pcm)

    def render(self, line, speaker, clip, model, token, stopped, route):
        with TemporaryDirectory(dir=DATA, prefix="cue-") as tmp:
            temp = Path(tmp)
            pcm = self.syllables(line, speaker, temp, model, token, stopped, route)
            if not pcm:
                raise RuntimeError("这一句没有生成可播放的声音。")
            pending = temp / "line.wav"
            with wave.open(str(pending), "wb") as file:
                file.setparams((1, 2, PCM_RATE, 0, "NONE", "not compressed"))
                file.writeframes(pcm)
            first = memoryview(pcm).cast("h")
            chunk = max(1, len(first) // 72)
            peaks = [round(max((abs(s) for s in first[i:i+chunk]), default=0) / 32768, 3)
                     for i in range(0, len(first), chunk)][:72]
            pending.replace(DATA / "clips" / f"{clip}.wav")
            atomic_json(DATA / "clips" / f"{clip}.json", {
                "id": clip, "seconds": len(first) / PCM_RATE, "peaks": peaks,
                "url": f"/api/audio/{clip}", "model": model,
            })

    def start(self, pid, body):
        with self.lock:
            if self.jobs.get(pid, {}).get("status") in ACTIVE_JOBS:
                raise ClientError("配音队列正在运行，请等待或停止。", 409)
            model = body.get("model", "local")
            if not isinstance(model, str) or not openapi.MODEL_ID.fullmatch(model):
                raise ClientError("请选择支持配音的模型。")
            data = self.get(pid)
            lines = self.selected(data, body.get("chapter"))
            selected = body.get("line")
            lines = [(line, speaker) for line, speaker in lines if selected is None or line["id"] == selected]
            if not lines:
                raise ClientError("请先输入台词。")
            token, parallel, route = "", 1, None
            if model == "local":
                self.check_local_job(lines)
            else:
                config = self.cloud_config()
                token = self.provider_token(config) if config["enabled"] and config["verified"] else ""
                if not token:
                    raise ClientError("请先在设置中测试第三方 API 连接。")
                matched = next((entry for entry in config["models"] if entry["id"] == model and entry["kind"] == "tts"), None)
                seedance = config["baseUrl"] == openapi.SEEDANCE_BASE
                if not matched or seedance and model not in cloud.TTS:
                    raise ClientError("请选择连接测试已确认的配音模型。")
                route = {"baseUrl": config["baseUrl"], "defaultVoice": matched.get("defaultVoice", "")}
                parallel = config["parallel"]
                missing = sorted({speaker["name"] for _, speaker in lines if not cloud.voice_id(speaker, model, route["defaultVoice"])})
                if missing:
                    raise ClientError(f"请为这些角色填写所选模型的音色 ID：{'、'.join(missing)}")
                minimum = cloud.TTS[model][2] if seedance else 1
                if any(len(part) < minimum for item, _ in lines for part in speech_parts(item["text"])
                       if isinstance(part, str)):
                    raise ClientError("部分台词低于该第三方模型的最短文本长度，请选择支持短句的模型。")
            job = {
                "id": key(), "project": pid, "model": model, "status": "queued", "total": len(lines),
                "completed": 0, "current": None, "error": None, "stop": False,
            }
            self.jobs[pid] = job
            thread = threading.Thread(target=self.perform, args=(job, lines, bool(body.get("force")), token, parallel, route),
                                      daemon=True)
            thread.start()
            return dict(job)

    def check_local_job(self, lines):
        if any(job["model"] == "local" and job["status"] in ACTIVE_JOBS for job in self.jobs.values()):
            raise ClientError("本地模型正在处理另一个项目。", 409)
        absent = sorted({speaker["name"] for _, speaker in lines if not speaker.get("reference")})
        if absent:
            raise ClientError(f"请为这些角色上传参考音频：{'、'.join(absent)}")
        missing_text = sorted({speaker["name"] for _, speaker in lines if not speaker["transcript"].strip()})
        if missing_text:
            raise ClientError(f"请为这些角色填写参考录音原文：{'、'.join(missing_text)}")
        if self.local_model.status()["state"] != "ready":
            raise ClientError("本机 Drama 3 仍在加载，或推理服务未启动。", 503)

    def perform_line(self, job, line, speaker, force, token, route):
        with self.lock:
            if job["stop"]:
                return
            job["current"] = line["id"]
        model = job["model"]
        clip = render_key(job["project"], line, speaker, model, route)
        if force or not all((DATA / "clips" / f"{clip}.{suffix}").is_file() for suffix in ("json", "wav")):
            try:
                self.render(line, speaker, clip, model, token, lambda: job["stop"], route)
            except RenderStopped:
                return
        atomic_json(DATA / "rendered" / f"{job['project']}-{line['id']}.json", {"clip": clip, "model": model, "route": route})
        with self.lock:
            job["completed"] += 1

    def perform_cloud_line(self, job, line, speaker, force, token, route):
        with self.cloud_slots:
            self.perform_line(job, line, speaker, force, token, route)

    def perform(self, job, lines, force, token, parallel, route):
        failure = None
        try:
            with self.lock:
                if not job["stop"]:
                    job["status"] = "running"
            if job["model"] == "local":
                for line, speaker in lines:
                    self.perform_line(job, line, speaker, force, token, route)
            else:
                with ThreadPoolExecutor(max_workers=parallel) as workers:
                    pending = [workers.submit(self.perform_cloud_line, job, line, speaker, force, token, route)
                               for line, speaker in lines]
                    for future in as_completed(pending):
                        try:
                            future.result()
                        except Exception as error:
                            failure = failure or error
                            with self.lock:
                                job.update(stop=True, status="stopping")
        except Exception as error:
            failure = error
        with self.lock:
            job["current"] = None
            if failure:
                job["error"] = str(failure) if isinstance(failure, (RuntimeError, ClientError)) else "配音处理失败，请检查模型和音频。"
                job["status"] = "failed"
            else:
                job["status"] = "stopped" if job["stop"] else "done"

    def progress(self, pid):
        with self.lock:
            return dict(self.jobs[pid]) if pid in self.jobs else None

    def stop(self, pid):
        with self.lock:
            job = self.jobs.get(pid)
            if job and job["status"] in ACTIVE_JOBS:
                job.update(stop=True, status="stopping")
            return self.progress(pid)

    def timeline(self, data, chapter):
        rows, cursor = [], 0
        for line, speaker in self.selected(data, chapter):
            clip = self.clip_choice(data["id"], line, speaker)
            path = DATA / "clips" / f"{clip}.wav"
            if not clip or not path.is_file():
                raise ClientError("请先生成当前导出范围内的全部台词。")
            with wave.open(str(path), "rb") as file:
                end = cursor + file.getnframes()
            rows.append((cursor, end, line, speaker, path))
            cursor = end + round(PCM_RATE * line["gapMs"] / 1000)
        if not rows:
            raise ClientError("导出范围没有台词。")
        return rows, cursor


def write_track(path, rows, frames, speaker=None):
    def silent(file, count):
        while count > 0:
            part = min(count, PCM_RATE * 4)
            file.writeframesraw(bytes(part * 2))
            count -= part

    with wave.open(str(path), "wb") as dest:
        dest.setparams((1, 2, PCM_RATE, 0, "NONE", "not compressed"))
        cursor = 0
        for start, end, _, voice, clip in rows:
            if speaker is not None and voice["id"] != speaker:
                continue
            silent(dest, start - cursor)
            with wave.open(str(clip), "rb") as source:
                dest.writeframesraw(source.readframes(end - start))
            cursor = end
        silent(dest, frames - cursor)


def srt_time(frame):
    ms = round(frame * 1000 / PCM_RATE)
    seconds, ms = divmod(ms, 1000)
    minutes, seconds = divmod(seconds, 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours:02}:{minutes:02}:{seconds:02},{ms:03}"


def subtitles(rows):
    return "\n\n".join(
        f"{index}\n{srt_time(start)} --> {srt_time(end)}\n"
        f"{voice['name']}　{line['text']}"
        for index, (start, end, line, voice, _) in enumerate(rows, 1)
    ) + "\n"


class API(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, pattern, *args):
        if os.environ.get("LOCAL_VOICE_LOG_HTTP"):
            super().log_message(pattern, *args)

    def raw(self, payload, mime, code=200, extra=None):
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; "
                                                   "media-src 'self' blob:; img-src 'self' data:; frame-ancestors 'none'")
        for name, value in (extra or {}).items():
            self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(payload)

    def json(self, value, code=200):
        self.raw(json.dumps(value, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", code)

    def body(self):
        try:
            count = int(self.headers.get("Content-Length", 0))
            if not 0 < count <= 6 * 1024 * 1024:
                raise ClientError("项目数据超出大小限制。")
            data = json.loads(self.rfile.read(count))
            if not isinstance(data, dict):
                raise ClientError("请求内容无效。")
            return data
        except (ValueError, UnicodeError) as error:
            raise ClientError("请求内容格式无效。") from error

    def file(self, path, mime=None, download=None):
        if not path.is_file():
            raise ClientError("找不到音频文件。", 404)
        size = path.stat().st_size
        start, end, code = 0, size - 1, 200
        request = self.headers.get("Range")
        if request:
            match = re.fullmatch(r"bytes=(\d*)-(\d*)", request)
            if not match or not any(match.groups()):
                raise ClientError("音频字节范围无效。", 416)
            left, right = match.groups()
            if left:
                start, end = int(left), min(end, int(right)) if right else end
            else:
                start = max(0, size - int(right))
            if start > end:
                raise ClientError("音频字节范围无效。", 416)
            code = 206
        self.send_response(code)
        self.send_header("Content-Type", mime or mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("X-Content-Type-Options", "nosniff")
        if code == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        if download:
            self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{quote(download)}")
        self.end_headers()
        if self.command == "HEAD":
            return
        with path.open("rb") as stream:
            stream.seek(start)
            remaining = end - start + 1
            while remaining:
                chunk = stream.read(min(remaining, 1024 * 1024))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)

    def export(self, data, query):
        chapter = query.get("chapter", [None])[0]
        kind = query.get("kind", ["wav"])[0]
        if kind not in {"wav", "zip", "srt"}:
            raise ClientError("请选择 WAV、ZIP 或 SRT 导出格式。")
        rows, frames = self.server.studio.timeline(data, chapter)
        label = re.sub(r'[<>:"/\\|?*\x00-\x1F]', "_", data["title"])[:70]
        if kind == "srt":
            self.raw(subtitles(rows).encode("utf-8-sig"), "application/x-subrip", extra={
                "Content-Disposition": f"attachment; filename*=UTF-8''{quote(label + '.srt')}",
            })
            return
        with TemporaryDirectory(dir=DATA, prefix="export-") as folder:
            folder = Path(folder)
            mix = folder / "mix.wav"
            write_track(mix, rows, frames)
            if kind == "wav":
                self.file(mix, "audio/wav", label + ".wav")
                return
            bundle = folder / "stems.zip"
            with zipfile.ZipFile(bundle, "w", compression=zipfile.ZIP_DEFLATED) as zip_out:
                zip_out.write(mix, "混合对白.wav")
                zip_out.writestr("对白字幕.srt", subtitles(rows).encode("utf-8-sig"))
                timeline = [
                    {"start": start / PCM_RATE, "end": end / PCM_RATE, "role": voice["name"],
                     "text": line["text"], "pauseAfterMs": line["gapMs"]}
                    for start, end, line, voice, _ in rows
                ]
                zip_out.writestr("逐句时间码.json", json.dumps(timeline, ensure_ascii=False, indent=2))
                for i, speaker in enumerate(data["speakers"], start=1):
                    if any(voice["id"] == speaker["id"] for _, _, _, voice, _ in rows):
                        track = folder / f"track-{i}.wav"
                        write_track(track, rows, frames, speaker["id"])
                        name = re.sub(r'[<>:"/\\|?*]', "_", speaker["name"])
                        zip_out.write(track, f"分轨/{i:02}_{name}.wav")
            self.file(bundle, "application/zip", f"{label}·分轨.zip")

    def route(self):
        allowed = {f"localhost:{self.server.server_port}", f"127.0.0.1:{self.server.server_port}"}
        host = self.headers.get("Host", "")
        origin = self.headers.get("Origin")
        if host not in allowed or (origin and origin != f"http://{host}"):
            raise ClientError("此工作台仅接受本机来源。", 403)
        url = urlsplit(self.path)
        query = parse_qs(url.query)
        parts = url.path.strip("/").split("/")
        method = "GET" if self.command == "HEAD" else self.command
        studio = self.server.studio
        if parts[0] != "api":
            files = {"": "index.html", "app.js": "app.js", "dialogue.js": "dialogue.js", "i18n.js": "i18n.js", "style.css": "style.css"}
            if method != "GET":
                raise ClientError("页面不存在。", 404)
            if len(parts) == 1 and parts[0] in files:
                file = WEB / files[parts[0]]
                mime = (mimetypes.guess_type(file.name)[0] or "text/plain") + "; charset=utf-8"
            elif parts == ["assets", "studio-hero-v001.webp"]:
                file, mime = WEB / "assets" / parts[1], "image/webp"
            elif parts == ["assets", "studio-icon.png"]:
                file, mime = WEB / "assets" / parts[1], "image/png"
            elif len(parts) == 3 and parts[:2] == ["assets", "icons"] and re.fullmatch(r"[a-z-]+\.svg", parts[2]):
                file, mime = WEB / "assets" / "icons" / parts[2], "image/svg+xml"
            else:
                raise ClientError("页面不存在。", 404)
            if not file.is_file():
                raise ClientError("页面不存在。", 404)
            self.raw(file.read_bytes(), mime)
            return
        if parts == ["api", "health"] and method == "GET":
            local = studio.local_status()
            self.json({"app": "MiLuoDramaStudio", "workspace": workspace_id(), "local": True, "engine": MODEL_NAME,
                       "available": local["state"] == "ready", "service": local, "activeJobs": studio.active_job_count()})
        elif parts == ["api", "models"] and method == "GET":
            self.json(studio.models())
        elif parts == ["api", "agents"] and method == "GET":
            self.json(studio.agent_connections())
        elif parts == ["api", "agents", "workbuddy", "login"] and method == "POST":
            self.body()
            try:
                self.json(studio.start_buddy_login())
            except ValueError as error:
                raise ClientError(str(error)) from None
        elif parts in (["api", "agents", "test"], ["api", "dialogue", "analyze"]) and method == "POST":
            body = self.body()
            if not studio.agent_busy.acquire(blocking=False):
                raise ClientError("agentBusy", 409)
            try:
                result = studio.test_agent(body) if parts[1] == "agents" else studio.analyze_dialogue(body)
            except ValueError as error:
                raise ClientError(str(error)) from None
            finally:
                studio.agent_busy.release()
            self.json(result)
        elif parts == ["api", "dialogue", "docx"] and method == "POST":
            length = int(self.headers.get("Content-Length", 0))
            if not 0 < length <= 8_000_000:
                raise ClientError("scriptFileSize")
            try:
                text = dialogue.docx_text(self.rfile.read(length))
            except ValueError as error:
                raise ClientError(str(error)) from None
            self.json({"text": text})
        elif parts == ["api", "models", "test"] and method == "POST":
            self.json(studio.test_provider(self.body()))
        elif parts == ["api", "models", "local"] and method == "POST":
            self.json(studio.control_model(self.body().get("action")), 202)
        elif parts == ["api", "models", "directory"] and method == "POST":
            body = self.body()
            if "directory" in body:
                self.json(studio.set_model_directory(body["directory"]))
            else:
                self.json(studio.choose_model_directory(body.get("language")))
        elif parts == ["api", "library"] and method == "GET":
            self.json(studio.library())
        elif len(parts) == 5 and parts[:3] == ["api", "library", "media"] and method == "GET":
            path, mime = archive_media(parts[3], parts[4])
            self.file(path, mime)
        elif len(parts) == 5 and parts[:3] == ["api", "library", "reference"] and method == "POST":
            self.body()
            if not FISH_SAMPLE.fullmatch(parts[4]):
                raise ClientError("找不到这项试听资源。", 404)
            path, _ = archive_media(parts[3], parts[4])
            with path.open("rb") as audio:
                self.json(studio.save_reference(audio, path.stat().st_size, path.name), 201)
        elif parts == ["api", "library", "voices"] and method == "POST":
            self.json(studio.add_library_voice(self.body()), 201)
        elif parts == ["api", "projects"] and method == "GET":
            self.json(studio.projects())
        elif parts == ["api", "projects"] and method == "POST":
            self.json(studio.create(self.body().get("title")), 201)
        elif parts == ["api", "references"] and method == "POST":
            self.json(studio.save_reference(self.rfile, int(self.headers.get("Content-Length", "0")),
                                            query.get("name", ["recording.wav"])[0]), 201)
        elif len(parts) == 3 and parts[1] in ("audio", "references") and method == "GET":
            rid = parts[2]
            if not HASH.fullmatch(rid):
                raise ClientError("无效的音频编号。")
            folder = "clips" if parts[1] == "audio" else "references"
            self.file(DATA / folder / f"{rid}.wav", "audio/wav")
        elif len(parts) >= 3 and parts[1] == "projects":
            pid = safe_id(parts[2])
            if len(parts) == 3 and method == "GET":
                self.json(studio.with_clips(studio.get(pid)))
            elif len(parts) == 3 and method == "PUT":
                self.json(studio.save(pid, self.body()))
            elif parts[3:] == ["jobs"] and method == "GET":
                self.json(studio.progress(pid))
            elif parts[3:] == ["jobs"] and method == "POST":
                self.json(studio.start(pid, self.body()), 202)
            elif parts[3:] == ["stop"] and method == "POST":
                self.body()
                self.json(studio.stop(pid))
            elif parts[3:] == ["export"] and method == "GET":
                self.export(studio.get(pid), query)
            else:
                raise ClientError("接口不存在。", 404)
        else:
            raise ClientError("接口不存在。", 404)

    def dispatch(self):
        try:
            self.route()
        except ClientError as error:
            self.close_connection = True
            self.json({"error": str(error)}, error.status)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as error:
            self.close_connection = True
            self.log_error("%s: %s", type(error).__name__, error)
            self.json({"error": "本地服务处理失败，请查看服务日志。"}, HTTPStatus.INTERNAL_SERVER_ERROR)

    do_GET = do_HEAD = do_POST = do_PUT = dispatch


def workspace_id():
    return hashlib.sha256(os.path.normcase(str(DATA.resolve())).encode("utf-8")).hexdigest()


def create_server(port):
    studio = Studio()
    server = ThreadingHTTPServer(("127.0.0.1", port), API)
    server.studio = studio
    return server


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--port", type=int, default=8768)
    cli.add_argument("--data-dir", type=Path, default=DATA)
    args = cli.parse_args()
    DATA = args.data_dir.resolve()
    ARCHIVED_VOICES = select_voice_archive(DATA)
    server = create_server(args.port)
    print(f"MiLuoDramaStudio listening on http://127.0.0.1:{args.port}", flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()
