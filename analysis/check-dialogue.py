"""Regression checks for spoken text, cue offsets, DOCX and legacy project saves."""
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import sys
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import dialogue
import server


def check():
    entry = {"speaker": "Mira", "text": "😀去吧，去吧", "tags": [
        {"quote": "去吧", "occurrence": 2, "kind": "delivery", "label": "低声"}]}
    lines = dialogue.normalize_result({"lines": [entry]}, "import")
    assert lines[0]["tags"] == [{"start": 5, "end": 7, "kind": "delivery", "label": "低声"}]
    for tags in ([{"start": 1, "end": 2, "kind": "delivery", "label": "x"}],
                 [{"start": 0, "end": 3, "kind": "emotion", "label": "x"},
                  {"start": 2, "end": 4, "kind": "pause", "label": "y"}]):
        try:
            dialogue.annotations(entry["text"], tags)
        except ValueError:
            pass
        else:
            raise AssertionError("Accepted invalid cue offsets")
    data = BytesIO()
    with zipfile.ZipFile(data, "w") as doc:
        doc.writestr("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
                     '<w:body><w:p><w:r><w:t>阿岚：</w:t></w:r><w:r><w:t>等等。</w:t></w:r></w:p>'
                     '<w:p><w:r><w:t>小江：好。</w:t></w:r></w:p></w:body></w:document>'.encode())
    assert dialogue.docx_text(data.getvalue()) == "阿岚：等等。\n小江：好。"
    with TemporaryDirectory() as tmp, patch.object(server, "DATA", Path(tmp)):
        studio = server.Studio()
        project = studio.create("test")
        row = dict(id="line1", speaker="s0", text=entry["text"])
        project["chapters"][0]["lines"] = [row]
        saved = studio.save(project["id"], project)
        assert saved["chapters"][0]["lines"][0]["tags"] == []
        saved["chapters"][0]["lines"][0]["tags"] = lines[0]["tags"]
        studio.save(project["id"], saved)
        loaded = server.Studio().get(project["id"])["chapters"][0]["lines"][0]
        assert loaded["text"] == row["text"] and loaded["tags"] == lines[0]["tags"]


def check_connections():
    from contextlib import ExitStack
    import json
    store = {}
    with ExitStack() as stack:
        root = Path(stack.enter_context(TemporaryDirectory()))
        stack.enter_context(patch.object(server, "DATA", root))
        run = stack.enter_context(patch.object(dialogue, "analyze", return_value=[]))
        stack.enter_context(patch.object(server.credentials, "write", side_effect=store.__setitem__))
        stack.enter_context(patch.object(server.credentials, "read", side_effect=lambda k: store.get(k, "")))
        stack.enter_context(patch.object(server.credentials, "remove", side_effect=store.pop))
        studio = server.Studio()
        assert studio.agent_connections()["active"] is None
        studio.analyze_dialogue({"provider": "workbuddy", "mode": "line", "text": "Test"})
        assert run.call_args.args[0]["provider"] == "workbuddy"  # Existing browser preference.
        codex = {"provider": "codex", "auth": "local", "model": ""}
        buddy = {"provider": "workbuddy", "auth": "key", "apiKey": "fixture-voice-key", "model": "custom-model"}
        studio.test_agent(codex)
        run.side_effect = ValueError("agentLogin")
        try:
            studio.test_agent(buddy)
        except ValueError as error:
            assert str(error) == "agentLogin"
        else:
            raise AssertionError("Failed connection was accepted")
        assert studio.agent_connections()["active"] == "codex" and not store
        run.side_effect = None
        state = studio.test_agent(buddy)
        assert state["active"] == "workbuddy" and set(state["profiles"]) == {"codex", "workbuddy"}
        assert "fixture-voice-key" not in json.dumps(state) + (root / "agent-connections.json").read_text()
        reopened = server.Studio()
        reopened.analyze_dialogue({"provider": "codex", "mode": "line", "text": "Another line"})
        assert run.call_args.args[0]["provider"] == "workbuddy"
        assert run.call_args.kwargs == {"model": "custom-model", "api_key": "fixture-voice-key"}
        reopened.test_agent({**buddy, "apiKey": ""})
        assert len(store) == 1 and run.call_args.kwargs["api_key"] == "fixture-voice-key"
        with patch.object(server, "atomic_json", side_effect=OSError("disk full")):
            try:
                reopened.test_agent({**buddy, "apiKey": "fixture-new-key"})
            except OSError:
                pass
            else:
                raise AssertionError("Failed write was accepted")
        assert list(store.values()) == ["fixture-voice-key"]
        reopened.test_agent({**buddy, "auth": "local", "apiKey": ""})
        assert not store
        deepseek = {"provider": "deepseek", "auth": "key", "apiKey": "fixture-deepseek-key", "model": ""}
        try:
            reopened.test_agent({**deepseek, "auth": "local"})
        except server.ClientError as error:
            assert str(error) == "agentKeyNeeded"
        else:
            raise AssertionError("DeepSeek accepted CLI authentication")
        assert reopened.test_agent(deepseek)["active"] == "deepseek"
        reopened.analyze_dialogue({"mode": "import", "text": "Test"})
        assert run.call_args.args[0]["provider"] == "deepseek"
        assert run.call_args.kwargs["api_key"] == "fixture-deepseek-key"
        with patch.object(dialogue, "open_workbuddy_login") as login:
            login.return_value.poll.return_value = None
            assert reopened.start_buddy_login() == {"started": True}
            assert reopened.start_buddy_login() == {"started": False}
            login.assert_called_once_with(root / "agent-login")


if __name__ == "__main__":
    check()
    check_connections()
    print("Dialogue regression checks passed.")
