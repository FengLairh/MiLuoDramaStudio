"use strict";

const { execFile } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { promisify } = require("node:util");

const repository = "https://api.github.com/repos/FengLairh/MiLuoDramaStudio";
const execFileAsync = promisify(execFile);
const maxBytes = 600 * 1024 * 1024;
const downloadHosts = new Set(["release-assets.githubusercontent.com", "objects.githubusercontent.com", "github-releases.githubusercontent.com"]);

class UpdateError extends Error {
  constructor(key) {
    super(key);
    this.key = key;
  }
}

function parts(value) {
  const match = /^v?(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.exec(value);
  if (!match) throw new UpdateError("updateInvalidRelease");
  return match.slice(1).map(Number);
}

function findUpdate(release, currentVersion, mode) {
  if (release.draft || release.prerelease) throw new UpdateError("updateInvalidRelease");
  const latest = parts(release.tag_name), current = parts(currentVersion);
  const difference = latest.map((value, index) => value - current[index]).find(value => value !== 0) || 0;
  const latestVersion = latest.join(".");
  if (difference <= 0) return { latestVersion, asset: null };
  const fileName = `MiLuoDramaStudio-${mode === "portable" ? "Portable" : "Setup"}-${latestVersion}.exe`;
  const entry = release.assets?.find(item => item.name === fileName && item.state === "uploaded");
  if (!entry || !Number.isSafeInteger(entry.id) || entry.id < 1 || !Number.isSafeInteger(entry.size) || entry.size < 1 || entry.size > maxBytes) {
    throw new UpdateError("updateMissingPackage");
  }
  if (!/^sha256:[a-f0-9]{64}$/i.test(entry.digest || "")) throw new UpdateError("updateMissingDigest");
  return { latestVersion, asset: { id: entry.id, fileName, size: entry.size, sha256: entry.digest.slice(7).toLowerCase() } };
}

function validToken(value) {
  return typeof value === "string" && /^[\x21-\x7E]{20,2048}$/.test(value.trim()) ? value.trim() : "";
}

async function githubToken() {
  const supplied = validToken(process.env.MILUODRAMA_GITHUB_TOKEN);
  if (supplied) return supplied;
  const folders = [
    path.join(os.homedir(), ".agent-reach", "tools", "gh"),
    path.join(process.env.ProgramFiles || "C:\\Program Files", "GitHub CLI"),
    ...(process.env.Path || process.env.PATH || "").split(path.delimiter),
  ];
  for (const folder of new Set(folders.filter(value => path.isAbsolute(value)))) {
    try {
      const executable = path.join(folder, "gh.exe");
      await fs.access(executable);
      const { stdout } = await execFileAsync(executable, ["auth", "token", "--hostname", "github.com"], {
        windowsHide: true, timeout: 5000, maxBuffer: 8192,
      });
      const token = validToken(stdout);
      if (token) return token;
    } catch { /* Try another installed GitHub CLI. */ }
  }
  throw new UpdateError("updateAuth");
}

function githubHeaders(token, accept) {
  return { Authorization: `Bearer ${token}`, Accept: accept, "User-Agent": "MiLuoDramaStudio-updater" };
}

async function checkRelease({ currentVersion, mode, token, request = fetch }) {
  let response;
  try {
    response = await request(`${repository}/releases/latest`, {
      headers: githubHeaders(token, "application/vnd.github+json"), redirect: "error", signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new UpdateError("updateNetwork");
  }
  if ([401, 403, 404].includes(response.status)) throw new UpdateError("updateAccess");
  if (!response.ok) throw new UpdateError("updateNetwork");
  let release;
  try { release = await response.json(); } catch { throw new UpdateError("updateInvalidRelease"); }
  if (!release || typeof release !== "object") throw new UpdateError("updateInvalidRelease");
  return findUpdate(release, currentVersion, mode);
}

async function downloadPackage({ asset, token, directory, progress, request = fetch }) {
  const signal = AbortSignal.timeout(15 * 60 * 1000);
  let response;
  try {
    response = await request(`${repository}/releases/assets/${asset.id}`, {
      headers: githubHeaders(token, "application/octet-stream"), redirect: "manual", signal,
    });
    if (response.status === 302) {
      const target = new URL(response.headers.get("Location"));
      if (target.protocol !== "https:" || target.username || target.password || !downloadHosts.has(target.hostname)) {
        throw new UpdateError("updateInvalidRelease");
      }
      // GitHub issues a signed asset URL. The repository token is only sent to api.github.com.
      response = await request(target, { redirect: "error", signal });
    }
  } catch (error) {
    throw error instanceof UpdateError ? error : new UpdateError("updateNetwork");
  }
  if ([401, 403, 404].includes(response.status)) throw new UpdateError("updateAccess");
  if (!response.ok || !response.body || /json/i.test(response.headers.get("Content-Type") || "")) {
    throw new UpdateError("updateNetwork");
  }
  const temp = path.join(directory, asset.fileName + ".partial"), target = path.join(directory, asset.fileName);
  const digest = createHash("sha256");
  let bytes = 0, previous = -1;
  const count = new Transform({
    transform(chunk, _encoding, callback) {
      bytes += chunk.length;
      if (bytes > asset.size) return callback(new UpdateError("updateIntegrity"));
      digest.update(chunk);
      const percent = Math.floor(bytes * 100 / asset.size);
      if (percent !== previous) { previous = percent; progress(percent); }
      callback(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(response.body), count, (await fs.open(temp, "wx")).createWriteStream(), { signal });
    if (bytes !== asset.size || digest.digest("hex") !== asset.sha256) throw new UpdateError("updateIntegrity");
    await fs.rename(temp, target);
    return target;
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    if (error instanceof UpdateError) throw error;
    throw new UpdateError(error.code === "ENOSPC" ? "updateDiskSpace" : "updateDownloadFailed");
  }
}

module.exports = { UpdateError, checkRelease, downloadPackage, findUpdate, githubToken };
