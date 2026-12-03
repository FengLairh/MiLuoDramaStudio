"""Verify model routing and concurrency with temporary data and simulated providers."""

from pathlib import Path
from tempfile import TemporaryDirectory
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
import os
import socket
import sys
import threading
import time
from unittest.mock import patch
import wave


sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import seedance_audio
import server
from model_service import LocalModelService


def write_voice(output):
    with wave.open(str(output), "wb") as wav:
        wav.setparams((1, 2, 24000, 0, "NONE", "not compressed"))
        wav.writeframes(b"\0\0" * 4800)


def finish(studio, project):
    for _ in range(200):
        status = studio.progress(project)
        if status["status"] not in server.ACTIVE_JOBS:
            return status
        time.sleep(.05)
    raise AssertionError("Render test did not finish.")


def project(studio, name, length, reference=None):
    state = studio.create(name)
    if reference:
        state["speakers"][0].update(reference=reference, transcript="Reference")
    state["chapters"][0]["lines"] = [{
        "id": f"line{i}", "speaker": "s0", "text": f"Line number {i}.", "speed": 1, "gapMs": 300,
    } for i in range(length)]
    return studio.save(state["id"], state)


def verify_jobs(folder):
    server.DATA = Path(folder)
    studio = server.Studio()
    started = threading.Event()
    release = threading.Event()
    lock = threading.Lock()
    active = peak = 0

    class LocalEngine:
        state = "ready"

        def generate(self, reference, text, transcript, output):
            assert started.is_set() and not release.is_set(), "Local and cloud should overlap."
            write_voice(output)

    class CloudEngine:
        def generate(self, model, voice, text, token, output):
            nonlocal active, peak
            assert model == "qwen/qwen3-tts-1.7b" and voice == "vivian" and token == "fixture-only"
            with lock:
                active += 1
                peak = max(peak, active)
                if active == 2:
                    started.set()
            if not release.wait(8):
                raise AssertionError("Timed out awaiting local render.")
            write_voice(output)
            with lock:
                active -= 1

    studio.engine = LocalEngine()
    studio.cloud = CloudEngine()
    server.atomic_json(server.DATA / "models.json", {"keyEnv": "MILUODRAMA_MODEL_TEST", "parallel": 2})
    with patch.object(server.openapi.OpenAPIAudio, "discover", return_value=seedance_audio.catalog()):
        config = studio.test_provider({"baseUrl": seedance_audio.BASE_URL})
    assert config["provider"]["keyAvailable"] and "fixture-only" not in (server.DATA / "models.json").read_text()
    assert {entry["kind"] for entry in config["catalog"]} == {"tts", "sound", "clone", "music", "transcription"}
    ref = {"id": "a" * 64, "name": "reference.wav", "seconds": 1.0}
    write_voice(studio.reference_path(ref["id"]))
    local = project(studio, "local", 1, ref)
    remote = project(studio, "cloud", 5)
    cloud_body = {"model": "qwen/qwen3-tts-1.7b"}
    studio.start(remote["id"], cloud_body)
    try:
        assert started.wait(4)
        studio.start(local["id"], {})
        assert finish(studio, local["id"])["status"] == "done"
        assert server.fingerprint(local["chapters"][0]["lines"][0], local["speakers"][0]) in \
            studio.with_clips(studio.get(local["id"]))["clips"]["line0"]["url"]
        studio.stop(remote["id"])
    finally:
        release.set()
    result = finish(studio, remote["id"])
    assert result["status"] == "stopped" and result["completed"] == 2 and peak == 2, result
    studio.start(remote["id"], cloud_body)
    assert finish(studio, remote["id"])["completed"] == 5
    rendered = studio.with_clips(studio.get(remote["id"]))
    assert len(rendered["clips"]) == 5 and all(clip["model"] == cloud_body["model"] for clip in rendered["clips"].values())
    server.atomic_json(server.DATA / "models.json", {"enabled": False, "parallel": 1})
    assert len(studio.timeline(rendered, None)[0]) == 5
    rendered["chapters"][0]["lines"][0]["text"] = "Edited line."
    assert "line0" not in studio.save(remote["id"], rendered)["clips"]


def verify_provider():
    adapter = seedance_audio.SeedanceAudio()
    with patch.object(adapter, "request", side_effect=[{"task_id": "task_test"}, {"data": {"status": "IN_PROGRESS"}},
                      {"data": {"status": "SUCCESS", "result_url": "https://example.com/sample.wav"}}]) as request, \
         patch.object(adapter, "download") as download, patch("seedance_audio.time.sleep"):
        adapter.generate("minimax-speech-2.8-turbo", "test-voice", "Sample test phrase", "test-token", Path("sample.wav"))
    request.assert_any_call("/v1/audio/generations", "test-token", {
        "model": "minimax-speech-2.8-turbo", "prompt": "Sample test phrase", "metadata": {"voice_id": "test-voice"},
    })
    assert request.call_count == 3
    download.assert_called_once_with("https://example.com/sample.wav", Path("sample.wav"))


def verify_openapi(folder):
    server.DATA = Path(folder)
    sample = BytesIO()
    with wave.open(sample, "wb") as wav:
        wav.setparams((1, 2, 24000, 0, "NONE", "not compressed"))
        wav.writeframes(b"\0\0" * 4800)
    calls = []

    class Provider(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def respond(self, code, data, content_type="application/json"):
            self.send_response(code)
            self.send_header("Content-Type", content_type)
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            calls.append(self.path)
            assert self.headers.get("User-Agent") == seedance_audio.USER_AGENT
            if self.headers.get("Authorization") != "Bearer fixture-openapi":
                return self.respond(401, b"{}")
            assert self.path == "/v1/models"
            models = [{"id": "tts-1"}, {"id": "whisper-1"}, {"id": "chat-only"},
                      {"id": "disabled-tts", "available": False}]
            self.respond(200, json.dumps({"data": models}).encode())

        def do_POST(self):
            calls.append(self.path)
            assert self.headers.get("User-Agent") == seedance_audio.USER_AGENT
            assert self.path == "/v1/audio/speech" and self.headers.get("Authorization") == "Bearer fixture-openapi"
            payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            assert payload == {"input": "Line number 0.", "model": "tts-1", "voice": "alloy", "response_format": "wav"}
            self.respond(200, sample.getvalue(), "audio/wav")

    with ThreadingHTTPServer(("127.0.0.1", 0), Provider) as endpoint:
        worker = threading.Thread(target=endpoint.serve_forever, daemon=True)
        worker.start()
        studio = server.Studio()
        base = f"http://127.0.0.1:{endpoint.server_port}"
        identifier = None
        try:
            try:
                studio.test_provider({"baseUrl": base, "apiKey": "invalid-fixture"})
            except server.ClientError as error:
                assert "401" in str(error) and "invalid-fixture" not in str(error)
            else:
                raise AssertionError("Wrong credentials were accepted.")
            assert not (server.DATA / "models.json").exists()
            result = studio.test_provider({"baseUrl": base, "apiKey": "fixture-openapi"})
            identifier = studio.cloud_config()["credentialId"]
            assert result["provider"]["verified"] and result["provider"]["baseUrl"] == base + "/v1"
            assert {entry["id"] for entry in result["catalog"] if entry["available"]} == {"tts-1", "whisper-1"}
            assert {entry["id"] for entry in result["catalog"] if entry["renderable"]} == {"tts-1"}
            assert "fixture-openapi" not in json.dumps(result)
            assert "fixture-openapi" not in (server.DATA / "models.json").read_text()
            studio = server.Studio()
            assert studio.test_provider({"baseUrl": base})["provider"]["verified"]
            assert calls == ["/v1/models"] * 3
            data = project(studio, "OpenAPI render", 1)
            studio.start(data["id"], {"model": "tts-1"})
            assert finish(studio, data["id"])["status"] == "done"
            assert len(studio.timeline(studio.get(data["id"]), None)[0]) == 1
            assert calls[-1] == "/v1/audio/speech"
        finally:
            endpoint.shutdown()
            worker.join()
            if identifier:
                server.credentials.remove(identifier)


def verify_model_placement(folder):
    root = Path(folder).resolve()
    fallback = root / "legacy" / "models"
    with patch.object(server, "DATA", root / "data"), patch.object(server, "LOCAL_MODEL_ROOT", fallback.parent), \
         patch.dict(os.environ):
        os.environ.pop("MILUODRAMA_MODEL_DIR", None)
        studio = server.Studio()
        directory = root / "data" / "model"
        assert directory.is_dir()
        assert studio.model_placement()["selected"] is None
        fallback.mkdir(parents=True)
        for filename in server.LOCAL_MODEL_FILES:
            (fallback / filename).touch()
        (directory / server.LOCAL_MODEL_FILES[0]).touch()
        assert studio.model_placement()["selected"] == str(fallback)
        (directory / server.LOCAL_MODEL_FILES[1]).touch()
        assert studio.model_placement()["selected"] == str(directory)
        assert studio.local_model.model_dir == directory

        chosen = root / "配音 模型"
        chosen.mkdir()
        for filename in server.LOCAL_MODEL_FILES:
            (chosen / filename).touch()
        with patch.object(studio.local_model, "pick_directory", return_value="") as pick:
            assert studio.choose_model_directory("en") == {"canceled": True}
            pick.assert_called_once_with(str(directory), True)
        with patch.object(studio.local_model, "pick_directory", return_value=str(chosen)):
            selected = studio.choose_model_directory("zh")["modelPlacement"]
            assert selected["selected"] == selected["configured"] == str(chosen)
        reopened = server.Studio()
        assert reopened.model_placement() == selected
        for invalid in ("relative", "", None):
            try:
                reopened.set_model_directory(invalid)
            except server.ClientError:
                pass
            else:
                raise AssertionError("Invalid directory accepted")
        (directory / server.LOCAL_MODEL_FILES[1]).unlink()
        assert reopened.set_model_directory(directory) == {"missing": [server.LOCAL_MODEL_FILES[1]]}
        assert reopened.model_placement() == selected
        (chosen / server.LOCAL_MODEL_FILES[0]).unlink()
        assert reopened.model_placement()["configured"] == str(chosen)
        assert reopened.model_placement()["selected"] is None


def verify_model_port_conflict(folder):
    root = Path(folder)
    launcher = root / "Start.ps1"
    original = (Path(server.__file__).parent / launcher.name).read_text(encoding="utf-8-sig")
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen(16)
        port = listener.getsockname()[1]
        fixture = original.replace("$enginePort = 8767", f"$enginePort = {port}", 1)
        assert fixture != original
        launcher.write_text(fixture, encoding="utf-8-sig")
        service = LocalModelService(launcher, root, root / "models", lambda: "stopped")
        for action in ("start", "stop"):
            service.run(action)
            assert service.status() == {"state": "error", "busy": False, "error": "enginePortInUse"}
            with socket.create_connection(("127.0.0.1", port), timeout=3):
                pass
        assert not (root / "engine.pid").exists()


with TemporaryDirectory(prefix="miluodrama-models-") as root, patch.dict(os.environ, {"MILUODRAMA_MODEL_TEST": "fixture-only"}):
    verify_jobs(root)
    verify_provider()
with TemporaryDirectory(prefix="miluodrama-openapi-") as root:
    verify_openapi(root)
with TemporaryDirectory(prefix="miluodrama-model-placement-") as root:
    verify_model_placement(root)
with TemporaryDirectory(prefix="miluodrama-model-conflict-") as root:
    verify_model_port_conflict(root)
print("Model PASS: port conflict protection, folder placement, OpenAPI, protected keys, both TTS routes, parallel tasks and cache/export compatibility.")
