"""Discover audio models through the OpenAI-compatible models endpoint."""

import json
import re
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit, urlunsplit
from urllib.request import Request, build_opener

from seedance_audio import BASE_URL, USER_AGENT, NoRedirect, catalog, save_audio


SEEDANCE_BASE = BASE_URL + "/v1"
MODEL_ID = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.:/-]{0,159}\Z")
AUDIO_KINDS = {"tts", "sound", "music", "clone", "transcription"}
SEEDANCE_CATALOG = {model["id"]: model for model in catalog()}
SIGNALS = {
    "tts": {"tts", "text-to-speech", "audio/speech", "speech-synthesis"},
    "transcription": {"transcription", "audio/transcriptions", "asr", "speech-to-text"},
    "clone": {"voice-clone", "voice-cloning"},
    "music": {"music", "music-generation"},
    "sound": {"audio", "audio-generation", "sound", "sound-generation"},
}


def normalize_base(value):
    try:
        if not isinstance(value, str) or re.search(r"[\x00-\x20\\]", value.strip()):
            raise ValueError()
        url = urlsplit(value.strip())
        loopback = url.hostname in {"localhost", "127.0.0.1", "::1"}
        if (not url.hostname or url.scheme not in ({"http", "https"} if loopback else {"https"})
                or url.username is not None or url.password is not None or url.query or url.fragment):
            raise ValueError()
        path = url.path.rstrip("/") or "/v1"
        if not re.fullmatch(r"(/[A-Za-z0-9_.~-]+)+", path) or any(part in (".", "..") for part in path.split("/")):
            raise ValueError()
        if path.endswith(("/models", "/audio/speech")):
            raise ValueError()
        host = f"[{url.hostname}]" if ":" in url.hostname else url.hostname
        port = url.port
        if port and port != (443 if url.scheme == "https" else 80):
            host += f":{port}"
        return urlunsplit((url.scheme, host, path, "", ""))
    except ValueError:
        raise ValueError("请输入有效的 Base URL，例如 https://api.seedance.nz/v1。") from None


def normalize_key(value):
    if not isinstance(value, str):
        raise ValueError("请输入有效的 API Key。")
    token = value.strip()
    if token and (len(token) > 2048 or not re.fullmatch(r"[!-~]+", token)):
        raise ValueError("请输入有效的 API Key。")
    return token


def audio_entry(item):
    model = item.get("id") if isinstance(item, dict) else None
    if not isinstance(model, str) or not MODEL_ID.fullmatch(model):
        return None
    if item.get("available") is False or str(item.get("status", "")).lower() in {"disabled", "offline", "unavailable"}:
        return None
    if model in SEEDANCE_CATALOG:
        return dict(SEEDANCE_CATALOG[model])
    signals = set()
    for key in ("type", "modality", "capabilities", "supported_endpoints"):
        value = item.get(key)
        if isinstance(value, dict):
            value = [name for name, enabled in value.items() if enabled is True]
        for entry in value if isinstance(value, list) else [value]:
            if isinstance(entry, str):
                signals.add(entry.lower().replace("_", "-").removeprefix("/v1/").lstrip("/"))
    name = model.lower()
    if re.search(r"(^|[/_.-])tts([/_.-]|$)", name):
        signals.add("tts")
    if name.startswith("whisper") or re.search(r"(^|[/_.-])transcribe([/_.-]|$)", name):
        signals.add("transcription")
    if name.startswith(("suno", "mureka")):
        signals.add("music")
    if re.search(r"(^|[/_.-])(audio-preview|realtime)([/_.-]|$)", name):
        signals.add("audio")
    kind = next((kind for kind, options in SIGNALS.items() if signals & options), None)
    if not kind:
        return None
    result = {"id": model, "kind": kind}
    if kind == "tts":
        default = item.get("default_voice")
        if not isinstance(default, str) or len(default) > 120:
            default = "alloy" if name.startswith(("tts-1", "gpt-4o-mini-tts")) else ""
        result["defaultVoice"] = default.strip()
    return result


class OpenAPIAudio:
    def __init__(self, base):
        self.base = base
        self.client = build_opener(NoRedirect())

    def request(self, path, token, payload=None, timeout=12):
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
        return self.client.open(Request(self.base + path, data=data, headers={
            "Authorization": f"Bearer {token}", "Content-Type": "application/json",
            "User-Agent": USER_AGENT, "Accept": "application/json" if payload is None else "audio/wav",
        }), timeout=timeout)

    def discover(self, token):
        try:
            with self.request("/models", token) as response:
                value = json.loads(response.read(4 * 1024 * 1024 + 1))
        except HTTPError as error:
            raise ValueError(f"测试连接失败，模型接口返回 HTTP {error.code}。") from None
        except (URLError, TimeoutError, OSError):
            raise ValueError("无法连接模型接口，请检查 Base URL 和网络。") from None
        except (ValueError, UnicodeError):
            raise ValueError("连接返回的内容不是有效的 OpenAPI 模型列表。") from None
        if not isinstance(value, dict) or not isinstance(value.get("data"), list):
            raise ValueError("连接返回的内容不是有效的 OpenAPI 模型列表。")
        entries = {}
        for item in value["data"]:
            model = audio_entry(item)
            if model:
                entries[model["id"]] = model
        return list(entries.values())

    def generate(self, model, voice, text, token, output):
        try:
            with self.request("/audio/speech", token, {
                "model": model, "input": text, "voice": voice, "response_format": "wav",
            }, timeout=180) as response:
                save_audio(response, output)
        except HTTPError as error:
            raise RuntimeError(f"第三方配音返回 HTTP {error.code}。") from None
        except (URLError, TimeoutError, OSError):
            raise RuntimeError("第三方配音请求失败。") from None
