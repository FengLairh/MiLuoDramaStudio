"""Seedance audio catalog and asynchronous dialogue synthesis."""

import ipaddress
import json
import os
import re
import socket
import time
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


BASE_URL = "https://api.seedance.nz"
USER_AGENT = "MiLuoDramaStudio/1.0"
AUDIO_PATH = "/v1/audio/generations"
DEFAULT_ENV = "MILUODRAMA_SEEDANCE_API_KEY"
ENV_NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_]{0,63}\Z")
TASK_ID = re.compile(r"[A-Za-z0-9_-]{1,160}\Z")
MAX_PARALLEL = 4
MAX_AUDIO = 48 * 1024 * 1024
DEFAULTS = {"enabled": False, "keyEnv": DEFAULT_ENV, "parallel": 2}

# Metadata fields and default voice IDs come from the supplied gateway documentation.
TTS = {
    "doubao-seed-tts-2.0": ("speaker", "zh_female_vv_uranus_bigtts", 1),
    "doubao-seed-icl-2.0": ("speaker", "", 1),
    "qwen-audio-3.1-tts-flash": ("voice", "yuxiaoyun_v3.1", 1),
    "qwen-audio-3.1-tts-plus": ("voice", "", 1),
    "qwen3-tts-flash": ("voice", "Cherry", 5),
    "qwen/qwen3-tts-1.7b": ("voice", "vivian", 1),
    "zhenzhen/gm-2.5-flash-tts": ("voice", "Kore", 1),
    "zhenzhen/gm-2.5-pro-tts": ("voice", "Kore", 1),
    "bytedance-seed/seed-tts-3-0": ("voice", "sarah", 1),
    "minimax-speech-2.8-turbo": ("voice_id", "", 1),
    "minimax-speech-2.8-hd": ("voice_id", "", 1),
    "kling-lip-sync-tts": ("voiceId", "", 1),
}
OTHER_AUDIO = {
    "sound": ("doubao-seed-audio-1.0", "qwen-audio-3.1-tts-next"),
    "clone": ("doubao-voice-clone", "minimax-voice-clone"),
    "music": ("mureka-v8-bgm", "mureka-v9-bgm", "mureka-v9-song", "mureka-o2-song",
              "mureka-v9.5-song", "mureka-v9.5-instrumental", "mureka-v9.5-soundtrack",
              "minimax-music-2.6", "suno"),
    "transcription": ("whisper-1",),
}


def catalog():
    return ([{"id": model, "kind": "tts", "defaultVoice": spec[1]} for model, spec in TTS.items()]
            + [{"id": model, "kind": kind} for kind, models in OTHER_AUDIO.items() for model in models])


def credential(name):
    token = os.environ.get(name, "").strip()
    if not token and os.name == "nt":
        import winreg

        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as environment:
                value, _ = winreg.QueryValueEx(environment, name)
                token = value.strip() if isinstance(value, str) else ""
        except OSError:
            pass
    return token if token and len(token) <= 4096 and token.isascii() and not re.search(r"\s", token) else ""


def normalize_settings(value):
    name = value.get("keyEnv", DEFAULT_ENV)
    parallel = value.get("parallel", DEFAULTS["parallel"])
    if not isinstance(name, str) or not ENV_NAME.fullmatch(name):
        raise ValueError("API Key 环境变量名无效。")
    if type(parallel) is not int or not 1 <= parallel <= MAX_PARALLEL:
        raise ValueError("第三方并行数应为 1–4。")
    return {"enabled": value.get("enabled") is True, "keyEnv": name, "parallel": parallel}


def voice_id(speaker, model, default=None):
    return (speaker.get("apiVoices") or {}).get(model) or (TTS[model][1] if default is None else default)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def public_media(url):
    try:
        parts = urlsplit(url)
        if (parts.scheme != "https" or not parts.hostname or parts.username is not None
                or parts.password is not None or parts.port not in (None, 443)):
            raise ValueError()
        addresses = socket.getaddrinfo(parts.hostname, 443, type=socket.SOCK_STREAM)
        if not addresses or any(not ipaddress.ip_address(item[4][0]).is_global for item in addresses):
            raise ValueError()
    except (ValueError, OSError, TypeError):
        raise RuntimeError("第三方返回的音频地址不可用。") from None
    return url


class MediaRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, public_media(newurl))


class SeedanceAudio:
    def __init__(self):
        self.api = build_opener(NoRedirect())
        self.media = build_opener(MediaRedirect())

    def request(self, path, token, payload=None):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload else None
        request = Request(BASE_URL + path, data=body, headers={
            "Authorization": f"Bearer {token}", "Content-Type": "application/json",
            "User-Agent": USER_AGENT, "Accept": "application/json",
        })
        with self.api.open(request, timeout=30) as response:
            value = json.loads(response.read(1024 * 1024 + 1))
        if not isinstance(value, dict):
            raise ValueError()
        return value

    def generate(self, model, voice, text, token, output):
        field, _, minimum = TTS[model]
        if len(text) < minimum:
            raise RuntimeError("台词低于该第三方模型的最短文本长度。")
        try:
            submitted = self.request(AUDIO_PATH, token, {"model": model, "prompt": text, "metadata": {field: voice}})
        except HTTPError as error:
            task = error.headers.get("X-Task-Id", "") if error.code in (408, 500, 502, 503, 504) else ""
            if not TASK_ID.fullmatch(task):
                raise RuntimeError(f"第三方音频提交返回 HTTP {error.code}。") from None
            submitted = {"task_id": task}
        except (URLError, TimeoutError, OSError, ValueError):
            raise RuntimeError("第三方音频提交结果未确认，请先在服务商控制台核对任务。") from None
        data = submitted.get("data") if isinstance(submitted.get("data"), dict) else submitted
        task = data.get("task_id") or data.get("id") or submitted.get("task_id")
        if not isinstance(task, str) or not TASK_ID.fullmatch(task):
            raise RuntimeError("第三方音频提交未返回有效任务编号。")
        result = self.wait_for_audio(task, token)
        self.download(result, output)

    def wait_for_audio(self, task, token):
        until = time.monotonic() + 480
        while time.monotonic() < until:
            time.sleep(3)
            try:
                response = self.request(AUDIO_PATH + "/" + quote(task, safe=""), token)
            except HTTPError as error:
                if error.code in (408, 429, 500, 502, 503, 504):
                    continue
                raise RuntimeError(f"第三方任务查询返回 HTTP {error.code}。任务 {task}") from None
            except (URLError, TimeoutError, OSError, ValueError):
                continue
            data = response.get("data") if isinstance(response.get("data"), dict) else response
            status = str(data.get("status", "")).upper()
            if status in ("SUCCESS", "SUCCEEDED", "COMPLETED"):
                url = data.get("result_url") or data.get("audio_url")
                nested = data.get("data")
                content = nested.get("content") if isinstance(nested, dict) else data.get("content")
                if not url and isinstance(content, dict):
                    url = content.get("audio_url")
                if isinstance(url, str) and url:
                    return url
                raise RuntimeError(f"第三方任务完成但未返回音频。任务 {task}")
            if status in ("FAILURE", "FAILED", "CANCELED", "CANCELLED"):
                raise RuntimeError(f"第三方音频任务失败。任务 {task}")
        raise RuntimeError(f"第三方音频任务等待超时。任务 {task}")

    def download(self, url, output):
        try:
            request = Request(public_media(url), headers={"User-Agent": USER_AGENT})
            with self.media.open(request, timeout=30) as response:
                save_audio(response, output)
        except (OSError, URLError, TimeoutError):
            raise RuntimeError("下载第三方音频失败。") from None


def save_audio(response, output):
    head = response.read(12)
    is_audio = (head.startswith((b"ID3", b"OggS", b"fLaC", b"\x1a\x45\xdf\xa3"))
                or head.startswith(b"RIFF") and head[8:12] == b"WAVE"
                or len(head) >= 2 and head[0] == 0xff and head[1] & 0xe0 == 0xe0
                or head[4:8] == b"ftyp")
    if not is_audio:
        raise RuntimeError("第三方返回的文件不是受支持的音频。")
    size = len(head)
    with output.open("wb") as stream:
        stream.write(head)
        while block := response.read(256 * 1024):
            size += len(block)
            if size > MAX_AUDIO:
                raise RuntimeError("第三方音频文件过大。")
            stream.write(block)
