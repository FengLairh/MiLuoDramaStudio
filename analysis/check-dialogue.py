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


if __name__ == "__main__":
    check()
    print("Dialogue regression checks passed.")
