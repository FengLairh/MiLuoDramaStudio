"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { checkRelease, downloadPackage, findUpdate } = require("../updater.cjs");

const bytes = Buffer.from("MZ fixture package");
const sha256 = createHash("sha256").update(bytes).digest("hex");
const release = { tag_name: "v0.1.12", draft: false, prerelease: false, assets: [
  { id: 91, state: "uploaded", name: "MiLuoDramaStudio-Setup-0.1.12.exe", size: bytes.length, digest: `sha256:${sha256}` },
  { id: 92, state: "uploaded", name: "MiLuoDramaStudio-Portable-0.1.12.exe", size: bytes.length, digest: `sha256:${sha256}` },
] };

test("selects a newer stable release and the matching package kind", () => {
  assert.equal(findUpdate(release, "0.1.3", "installed").asset.id, 91);
  assert.equal(findUpdate(release, "0.1.3", "portable").asset.id, 92);
  assert.equal(findUpdate(release, "0.1.12", "portable").asset, null);
  assert.equal(findUpdate(release, "0.2.0", "portable").asset, null);
  assert.throws(() => findUpdate({ ...release, prerelease: true }, "0.1.3", "portable"), { key: "updateInvalidRelease" });
  assert.throws(() => findUpdate({ ...release, assets: [] }, "0.1.3", "portable"), { key: "updateMissingPackage" });
  assert.throws(() => findUpdate({ ...release, assets: [{ ...release.assets[1], digest: null }] }, "0.1.3", "portable"),
    { key: "updateMissingDigest" });
});

test("checks the private release through the pinned GitHub API", async () => {
  const options = { currentVersion: "0.1.3", mode: "portable", token: "fixture" };
  const result = await checkRelease({ ...options, request: async (url, request) => {
    assert.equal(url, "https://api.github.com/repos/FengLairh/MiLuoDramaStudio/releases/latest");
    assert.equal(request.headers.Authorization, "Bearer fixture");
    assert.equal(request.redirect, "error");
    return Response.json(release);
  } });
  assert.equal(result.asset.id, 92);
  await assert.rejects(checkRelease({ ...options, request: async () => new Response(null, { status: 404 }) }),
    { key: "updateAccess" });
});

test("reads public releases and downloads the matching asset without signing in", async t => {
  const result = await checkRelease({ currentVersion: "0.1.8", mode: "installed", request: async (_url, request) => {
    assert.equal(request.headers.Authorization, undefined);
    // Download endpoints are derived locally, never accepted from release JSON.
    return Response.json({ ...release, assets: release.assets.map(item => ({
      ...item, browser_download_url: "https://example.org/untrusted.exe",
    })) });
  } });
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "miluodrama-test-public-"));
  t.after(async () => {
    await fs.rm(path.join(folder, result.asset.fileName), { force: true });
    await fs.rmdir(folder);
  });
  const visited = [];
  const downloaded = await downloadPackage({ asset: result.asset, directory: folder, progress() {}, request: async (url, request) => {
    assert.equal(request.headers?.Authorization, undefined);
    visited.push(String(url));
    return visited.length === 1
      ? new Response(null, { status: 302, headers: { Location: "https://release-assets.githubusercontent.com/public" } })
      : new Response(bytes);
  } });
  assert.equal(visited[0], "https://github.com/FengLairh/MiLuoDramaStudio/releases/download/v0.1.12/MiLuoDramaStudio-Setup-0.1.12.exe");
  assert.deepEqual(await fs.readFile(downloaded), bytes);
});

test("downloads a signed CDN asset without the GitHub token and checks its digest", async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "miluodrama-test-update-"));
  const asset = findUpdate(release, "0.1.3", "portable").asset;
  t.after(async () => {
    await fs.rm(path.join(folder, asset.fileName), { force: true });
    await fs.rm(path.join(folder, asset.fileName + ".partial"), { force: true });
    await fs.rmdir(folder);
  });
  const progress = [], visited = [];
  const downloaded = await downloadPackage({ asset, token: "fixture", directory: folder, progress: value => progress.push(value),
    request: async (url, request) => {
      visited.push(String(url));
      if (visited.length === 1) {
        assert.equal(request.headers.Authorization, "Bearer fixture");
        return new Response(null, { status: 302, headers: { Location: "https://release-assets.githubusercontent.com/fixture" } });
      }
      assert.equal(request.headers, undefined);
      return new Response(bytes, { headers: { "Content-Type": "application/octet-stream" } });
    } });
  assert.deepEqual(await fs.readFile(downloaded), bytes);
  assert.equal(progress.at(-1), 100);
  assert.equal(visited.length, 2);
  await fs.rm(downloaded);
  await assert.rejects(downloadPackage({ asset: { ...asset, sha256: "0".repeat(64) }, token: "fixture", directory: folder,
    progress() {}, request: async () => new Response(bytes) }), { key: "updateIntegrity" });
  assert.deepEqual(await fs.readdir(folder), []);
  await assert.rejects(downloadPackage({ asset, token: "fixture", directory: folder, progress() {},
    request: async () => new Response(null, { status: 302, headers: { Location: "https://example.org/invalid" } }) }),
  { key: "updateInvalidRelease" });
});
