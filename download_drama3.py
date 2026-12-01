"""Download the selected ModelScope GGUF in resumable ranges and verify its digest."""

from concurrent.futures import ThreadPoolExecutor, as_completed
from hashlib import sha256
from pathlib import Path
from subprocess import run


ROOT = Path("E:/AI/Drama3-Local/models")
MODEL = "drama-3.Q5_K_S.gguf"
LENGTH = 23993652544
DIGEST = "0bb20994986afeb7b9cdeabd6799ce05b1277cb02071884ecfc9579dac97c53a"
URL = ("https://modelscope.cn/api/v1/models/prithivMLmods/drama-3-TTS-GGUF/"
       "repo?Revision=master&FilePath=drama-3.Q5_K_S.gguf")
BLOCK = 256 * 1024 * 1024
PARTS = ROOT / "Q5_K_S.ranges"


def digest(path):
    checksum = sha256()
    with path.open("rb") as file:
        for block in iter(lambda: file.read(16 * 1024 * 1024), b""):
            checksum.update(block)
    return checksum.hexdigest()


def download(index):
    first = index * BLOCK
    last = min(LENGTH, first + BLOCK) - 1
    size = last - first + 1
    filename = PARTS / f"{index:04}.range"
    if filename.is_file() and filename.stat().st_size == size:
        return filename
    temporary = filename.with_suffix(".partial")
    result = run([
        "curl.exe", "--fail", "--silent", "--show-error", "--location", "--retry", "3",
        "--retry-delay", "2", "--connect-timeout", "15", "--max-time", "180",
        "--max-filesize", str(size), "--range", f"{first}-{last}", "--output",
        str(temporary), "--write-out", "%{http_code}", URL,
    ], check=True, capture_output=True, text=True)
    if result.stdout.strip() != "206" or temporary.stat().st_size != size:
        raise RuntimeError(f"Unexpected HTTP result or size for range {index}.")
    temporary.replace(filename)
    return filename


def main():
    target = ROOT / MODEL
    if target.is_file():
        assert target.stat().st_size == LENGTH and digest(target) == DIGEST
        print("The selected file is already verified.", flush=True)
        return
    PARTS.mkdir(parents=True, exist_ok=True)
    count = (LENGTH + BLOCK - 1) // BLOCK
    with ThreadPoolExecutor(max_workers=6) as pool:
        tasks = [pool.submit(download, i) for i in range(count)]
        for done, future in enumerate(as_completed(tasks), 1):
            future.result()
            if done % 5 == 0 or done == count:
                print(f"{done}/{count} verified-length ranges available", flush=True)
    checksum = sha256()
    merged = ROOT / (MODEL + ".merge.part")
    with merged.open("wb") as output:
        for i in range(count):
            with (PARTS / f"{i:04}.range").open("rb") as file:
                for block in iter(lambda: file.read(16 * 1024 * 1024), b""):
                    output.write(block)
                    checksum.update(block)
    if checksum.hexdigest() != DIGEST or merged.stat().st_size != LENGTH:
        raise RuntimeError("The reassembled GGUF failed the ModelScope SHA-256 check.")
    if target.is_file():
        assert target.stat().st_size == LENGTH and digest(target) == DIGEST
        merged.unlink()
    else:
        merged.rename(target)
    for i in range(count):
        (PARTS / f"{i:04}.range").unlink()
    PARTS.rmdir()
    print(f"SHA-256 verified: {target}", flush=True)


if __name__ == "__main__":
    main()
