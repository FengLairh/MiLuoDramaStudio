import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const service = `http://127.0.0.1:${process.env.MILUODRAMA_UI_PORT || 8768}`;
const debugPort = process.env.MILUODRAMA_CDP_PORT || 9227;
const pid = (await readFile(new URL("./demo-project-id.txt", import.meta.url), "utf8")).trim();
const pages = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
const target = pages.find(page => page.url.startsWith(service));
assert.ok(target, "Open the local studio in an isolated Chromium test session first.");
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});
const pending = new Map();
const errors = [];
let requestId = 0;
socket.addEventListener("message", event => {
  const message = JSON.parse(event.data);
  if (message.method === "Runtime.exceptionThrown") {
    const details = message.params.exceptionDetails;
    errors.push(details.exception?.description || details.text);
  }
  if (message.method === "Log.entryAdded" && message.params.entry.level === "error") {
    errors.push(message.params.entry.text);
  }
  if (!pending.has(message.id)) return;
  const { resolve, reject } = pending.get(message.id);
  pending.delete(message.id);
  if (message.error) reject(new Error(message.error.message));
  else resolve(message.result);
});
function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++requestId;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await cdp("Runtime.evaluate", { expression, returnByValue: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  return result.result.value;
}
async function expect(expression, expected) {
  for (let i = 0; i < 40; i++) {
    if (await evaluate(expression) === expected) return;
    await delay(200);
  }
  assert.equal(await evaluate(expression), expected, expression);
}
const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
const change = (selector, value, event = "change") => evaluate(`(() => {
  const field = document.querySelector(${JSON.stringify(selector)});
  field.value = ${JSON.stringify(value)};
  field.dispatchEvent(new Event(${JSON.stringify(event)}, {bubbles: true}));
})()`);
const view = (width, height, mobile = false) => cdp("Emulation.setDeviceMetricsOverride", {
  width, height, deviceScaleFactor: 1, mobile,
});
const noOverflow = "document.documentElement.scrollWidth === document.documentElement.clientWidth";
async function checkFullFrame(fitHeight = false) {
  const layout = await evaluate(`(() => {
    const frame = document.querySelector('.app-frame').getBoundingClientRect();
    const viewport = document.documentElement;
    const stage = document.querySelector('.stage').getBoundingClientRect();
    const transport = document.querySelector('.transport').getBoundingClientRect();
    const shelf = document.querySelector('.shelf').getBoundingClientRect();
    const fullWidth = Math.abs(frame.left) < 1 && Math.abs(frame.right - viewport.clientWidth) < 1;
    const fullHeight = Math.abs(frame.top) < 1 && frame.bottom >= viewport.clientHeight - 1;
    const fits = Math.abs(shelf.bottom - viewport.clientHeight) < 1 && viewport.scrollHeight === viewport.clientHeight;
    const phased = stage.bottom <= transport.top + 1 && transport.bottom <= shelf.top + 1;
    return {fullWidth, fullHeight, fits, phased, stageHeight: stage.height};
  })()`);
  assert.equal(layout.fullWidth, true);
  assert.equal(layout.fullHeight, true);
  assert.equal(layout.phased, true);
  if (fitHeight) assert.equal(layout.fits, true);
  assert.equal(await evaluate(noOverflow), true);
  return layout.stageHeight;
}
const drawerEdge = `(() => {
  const frame = document.querySelector('.app-frame');
  return Math.min(frame.getBoundingClientRect().bottom - frame.clientTop, innerHeight);
})()`;
const drawerOpen = name => `(() => {
  const drawer = document.querySelector('#${name}-section');
  return !drawer.inert && Math.abs(drawer.getBoundingClientRect().bottom - ${drawerEdge}) < 1;
})()`;
const pageLayout = () => evaluate(`({ height: document.documentElement.scrollHeight, scroll: scrollY,
  shelfBottom: document.querySelector('.shelf').getBoundingClientRect().bottom })`);
async function checkDrawer(name) {
  const before = await pageLayout();
  const motion = await evaluate(`(() => {
    const drawer = document.querySelector('#${name}-section');
    const from = drawer.getBoundingClientRect().top;
    const edge = ${drawerEdge};
    document.querySelector('#nav-${name}').click();
    const transition = drawer.getAnimations().find(animation => animation.transitionProperty === 'transform');
    if (!transition) return { from, edge };
    transition.pause();
    transition.currentTime = 25;
    const partial = drawer.getBoundingClientRect();
    const outside = document.elementFromPoint(partial.left + partial.width / 2, edge + 2);
    transition.play();
    return { from, edge, lift: edge - partial.top, height: partial.height, clipped: !drawer.contains(outside) };
  })()`);
  assert.ok(Math.abs(motion.from - motion.edge) < 1, `${name} drawer should start at the frame's bottom edge.`);
  assert.ok(motion.lift > 0 && motion.lift < motion.height / 8, `${name} should start sliding near the frame edge.`);
  assert.equal(motion.clipped, true);
  await expect(drawerOpen(name), true);
  assert.equal(await evaluate(`document.querySelector('#nav-${name}').getAttribute('aria-expanded')`), "true");
  assert.deepEqual(await pageLayout(), before);
}
async function capture(filename) {
  const shot = await cdp("Page.captureScreenshot", { format: "png" });
  await writeFile(new URL(filename, import.meta.url), Buffer.from(shot.data, "base64"));
}

async function checkSettingsLayout() {
  await expect("document.querySelectorAll('.audio-model').length", 4);
  const layout = await evaluate(`(() => {
    const body = document.querySelector('.settings-body');
    const catalog = body.querySelector('.model-catalog-block');
    const close = document.querySelector('#close-settings');
    const last = catalog.querySelector('.audio-model:last-child');
    body.scrollTop = 0;
    const sections = [...body.children].map(section => section.getBoundingClientRect());
    const split = catalog.querySelector('.setting-title').getBoundingClientRect();
    const firstRow = catalog.querySelector('.audio-model').getBoundingClientRect();
    const headerTop = close.getBoundingClientRect().top;
    const ordered = sections.every((section, index) => !index || section.top >= sections[index - 1].bottom - 1);
    const catalogContained = firstRow.top >= split.bottom - 1 && last.getBoundingClientRect().bottom <= sections.at(-1).bottom + 1;
    body.scrollTop = body.scrollHeight;
    const tail = last.getBoundingClientRect();
    const viewport = body.getBoundingClientRect();
    const tailVisible = tail.top >= viewport.top - 1 && tail.bottom <= viewport.bottom + 1;
    const headerFixed = close.getBoundingClientRect().top === headerTop;
    body.scrollTop = 0;
    return { ordered, catalogContained, tailVisible, headerFixed };
  })()`);
  assert.deepEqual(layout, { ordered: true, catalogContained: true, tailVisible: true, headerFixed: true });
}

try {
  await cdp("Runtime.enable");
  await cdp("Log.enable");
  await view(1200, 900);
  await expect("Boolean(document.querySelector('#chapter-meta')?.textContent)", true);
  await evaluate(`localStorage.setItem('voice-studio-last', ${JSON.stringify(pid)});
    localStorage.setItem('miluodrama-language', 'zh-CN'); location.hash = '#dubbing'`);
  await cdp("Page.reload", { ignoreCache: true });
  await expect("document.querySelector('#chapter-title')?.textContent", "开场试录");
  await expect("document.querySelectorAll('.preview-card .cover img').length", 6);
  await expect("[...document.querySelectorAll('.preview-card img')].every(img => img.complete && img.naturalWidth > 0)", true);
  assert.equal(await evaluate("document.title"), "MiLuoDramaStudio");
  assert.equal(await evaluate("document.querySelectorAll('.line').length"), 4);
  assert.equal(await evaluate("document.querySelector('.chapter-delete').disabled"), true);
  assert.equal(await evaluate("document.querySelector('#script-section').inert"), true);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#script-section')).visibility"), "hidden");
  const stageAt1200 = await checkFullFrame(true);
  await capture("miluodrama-studio-desktop.png");
  await view(1920, 1080);
  assert.ok(await checkFullFrame(true) > stageAt1200);
  await capture("miluodrama-studio-fullhd.png");
  await view(2560, 1080);
  await checkFullFrame(true);
  await checkDrawer("settings");
  await click("#close-settings");
  await expect("getComputedStyle(document.querySelector('#settings-section')).visibility", "hidden");
  await view(900, 560);
  await checkFullFrame();
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.featured-voices')).gridAutoFlow"), "column");
  assert.equal(await evaluate("document.querySelector('#nav-settings').getBoundingClientRect().bottom <= innerHeight"), true);
  await capture("miluodrama-studio-compact.png");
  await view(1200, 900);

  await checkDrawer("settings");
  await expect("document.querySelector('#cloud-base-url').value", "https://api.seedance.nz/v1");
  assert.equal(await evaluate("document.querySelector('#cloud-api-key').type"), "password");
  await checkSettingsLayout();
  await capture("miluodrama-settings-desktop.png");
  const listedModelIds = () => evaluate("[...document.querySelectorAll('#audio-models code')].map(model => model.textContent)");
  const soundModels = ["doubao-seed-audio-1.0", "qwen-audio-3.1-tts-next"];
  const cloneModels = ["doubao-voice-clone", "minimax-voice-clone"];
  assert.deepEqual(await evaluate("[...document.querySelector('#audio-kind').options].map(option => option.value)"), ["", "sound", "clone"]);
  assert.deepEqual(await listedModelIds(), [...soundModels, ...cloneModels]);
  await change("#audio-kind", "sound");
  assert.deepEqual(await listedModelIds(), soundModels);
  await change("#audio-kind", "clone");
  assert.deepEqual(await listedModelIds(), cloneModels);
  await change("#audio-kind", "");
  assert.ok(await evaluate(`document.querySelector('.app-frame').getBoundingClientRect().bottom -
    document.querySelector('#nav-settings').getBoundingClientRect().bottom < 20`));
  assert.equal(await evaluate("document.querySelector('#settings-engine-copy').textContent === document.querySelector('#engine-copy').textContent"), true);
  await change("#settings-language", "en");
  assert.equal(await evaluate("document.querySelector('#language').value"), "en");
  await click("#settings-mute");
  await expect("document.querySelector('#player').muted", true);
  await click("#settings-mute");
  await expect("document.querySelector('#player').muted", false);
  await change("#settings-language", "zh-CN");
  await click("#close-settings");
  assert.equal(await evaluate("document.activeElement.id"), "nav-settings");

  await click("#open-import");
  assert.equal(await evaluate("document.querySelector('#import-dialog').open"), true);
  await click("#import-dialog [data-dismiss]");
  assert.equal(await evaluate("document.querySelector('#import-dialog').open"), false);
  const beforeDrawer = await pageLayout();
  await checkDrawer("script");
  await capture("miluodrama-script-drawer.png");
  assert.equal(await evaluate(`(() => {
    const lines = document.querySelector('#lines');
    const row = lines.firstElementChild;
    const copies = Array.from({ length: 12 }, () => row.cloneNode(true));
    lines.append(...copies);
    const before = scrollY;
    lines.scrollTop = 120;
    const containedScroll = lines.scrollTop > 0 && scrollY === before;
    copies.forEach(copy => copy.remove());
    lines.scrollTop = 0;
    return containedScroll;
  })()`), true);
  await cdp("Input.dispatchKeyEvent", {type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27});
  await cdp("Input.dispatchKeyEvent", {type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27});
  await expect("document.querySelector('#script-section').inert", true);
  assert.equal(await evaluate("document.activeElement.id"), "nav-script");
  await expect("getComputedStyle(document.querySelector('#script-section')).visibility", "hidden");
  await click("#open-script");
  await expect(drawerOpen("script"), true);
  await evaluate("document.querySelectorAll('.line textarea')[1].focus()");
  assert.equal(await evaluate("document.querySelector('#line-speaker').value"), "s1");
  await click("#close-script");
  assert.equal(await evaluate("document.activeElement.id"), "open-script");
  assert.deepEqual(await pageLayout(), beforeDrawer);
  await checkDrawer("cast");
  await capture("miluodrama-cast-drawer.png");
  await click(".speaker:nth-child(2)");
  assert.equal(await evaluate("document.querySelector('#voice-dialog').open"), true);
  assert.equal(await evaluate("document.querySelector('#voice-transcript').value.includes('有半辈子了')"), true);
  await click("#voice-dialog [data-dismiss]");
  await click("#close-cast");
  assert.equal(await evaluate("document.activeElement.id"), "nav-cast");

  assert.equal(await evaluate("document.querySelector('#chapter-meta').textContent.includes('4 段已生成')"), true);
  await click("#play-chapter");
  await expect("document.querySelector('#player').currentTime > .05", true);
  await expect("document.querySelector('#selected-index').textContent", "01");
  await click("#play-chapter");
  await expect("document.querySelector('#player').paused", true);
  const demo = await (await fetch(`${service}/api/projects/${pid}`)).json();
  const [first, second, third, fourth] = demo.chapters.find(chapter => chapter.id === demo.activeChapter).lines;
  const secondPosition = demo.clips[first.id].seconds + first.gapMs / 1000 + 0.1;
  await change("#scrub", secondPosition, "input");
  await expect("document.querySelector('#selected-index').textContent", "02");
  assert.equal(await evaluate("document.querySelector('#line-quote').textContent"), second.text.trim());
  assert.equal(await evaluate("document.querySelector('#line-speaker').value"), second.speaker);
  assert.equal(await evaluate("Number(document.querySelector('#speed').value)"), second.speed);
  assert.equal(await evaluate("Number(document.querySelector('#gap').value)"), second.gapMs);
  assert.equal(await evaluate("document.querySelector('.line.selected').dataset.line"), second.id);
  await click("#skip-clip");
  await expect("document.querySelector('#selected-index').textContent", "03");
  assert.equal(await evaluate("document.querySelector('#line-quote').textContent"), third.text.trim());
  await expect("Number.isFinite(document.querySelector('#player').duration)", true);
  await evaluate("{const player = document.querySelector('#player'); player.currentTime = player.duration - .1;}");
  await expect("document.querySelector('#selected-index').textContent", "04");
  assert.equal(await evaluate("document.querySelector('#line-quote').textContent"), fourth.text.trim());
  await click("#play-chapter");
  await expect("document.querySelector('#player').paused", true);
  await click("#mute");
  await expect("document.querySelector('#player').muted", true);
  await click("#mute");
  await click("#export");
  assert.equal(await evaluate("document.querySelector('#export-dialog').open"), true);
  await click("#export-dialog [data-dismiss]");
  for (const [kind, contentType] of [["srt", "application/x-subrip"], ["wav", "audio/wav"], ["zip", "application/zip"]]) {
    const exported = await fetch(`${service}/api/projects/${pid}/export?kind=${kind}`);
    assert.equal(exported.status, 200);
    assert.equal(exported.headers.get("content-type"), contentType);
    assert.ok((await exported.arrayBuffer()).byteLength > 50);
  }
  await click(".preview-card");
  await expect("document.querySelector('#player').currentTime > .05 && document.querySelector('#player').src.includes('/api/library/media/')", true);
  await click(".preview-card");
  await expect("document.querySelector('#player').paused", true);

  await change("#language", "en");
  await expect("document.documentElement?.lang", "en");
  assert.equal(await evaluate("document.querySelector('#generate').textContent.trim()"), "Render chapter");
  assert.equal(await evaluate("document.querySelector('#chapter-title').textContent"), "开场试录");
  await checkDrawer("library");
  await expect("document.querySelectorAll('.voice-card').length", 36);
  assert.equal(await evaluate("[...document.querySelectorAll('.voice-card')].every(card => card.querySelector('.voice-card-actions button.primary'))"), true);
  assert.equal(await evaluate(`(() => {
    const results = document.querySelector('#library-results');
    results.scrollTop = 120;
    return results.scrollTop > 0 && scrollY === 0;
  })()`), true);
  assert.equal(await evaluate("document.querySelector('#library-title').textContent"), "Voice library");
  await click("#library-next");
  await expect("document.querySelector('#library-page').textContent.startsWith('Page 2 of ')", true);
  assert.equal(await evaluate("document.querySelector('#library-results').scrollTop"), 0);
  await change("#library-group", "默认语音");
  await change("#library-query", "建国", "input");
  await expect("document.querySelectorAll('.voice-card').length", 1);
  assert.equal(await evaluate("document.querySelector('#library-count').textContent"), "1 voice");
  assert.equal(await evaluate("document.querySelector('.voice-card a').href.endsWith('fdc29e5149ea49c7b21c2556c5f05ce2')"), true);
  await change("#library-query", "", "input");
  await change("#library-group", "我的音色");
  assert.equal(await evaluate("document.querySelectorAll('.voice-card.local').length >= 2"), true);
  await click(".voice-card.local .voice-card-actions .ghost");
  await expect("document.querySelector('#player').currentTime > .05 && document.querySelector('#player').src.includes('/api/references/')", true);
  await click("#library-play");
  await expect("document.querySelector('#player').paused", true);
  await change("#library-scrub", 0.1, "input");
  assert.ok(Math.abs(await evaluate("document.querySelector('#player').currentTime") - 0.1) < 0.05);
  await click("#library-mute");
  await expect("document.querySelector('#player').muted", true);
  await click("#library-mute");
  await click(".voice-card.local .primary");
  assert.equal(await evaluate("document.querySelector('#bind-voice-dialog').open"), true);
  assert.equal(await evaluate("document.querySelector('#bind-voice-role').options.length"), 2);
  await click("#bind-voice-dialog [data-dismiss]");
  await change("#library-group", "Fish 本地试听");
  await expect("document.querySelectorAll('.voice-card').length", 36);
  await evaluate("window.scrollTo(0, 0)");
  await delay(300);
  await capture("miluodrama-library-desktop-en.png");

  await cdp("Page.reload", { ignoreCache: true });
  await expect("document.documentElement?.lang", "en");
  await expect(drawerOpen("library"), true);
  await click("#nav-dubbing");
  await expect("document.querySelector('#library-section').inert", true);
  await evaluate("history.back()");
  await expect(drawerOpen("library"), true);
  await click("#close-library");
  assert.equal(await evaluate("document.activeElement.id"), "nav-library");
  await expect("document.querySelectorAll('.preview-card').length", 6);
  await view(390, 844, true);
  await evaluate("window.scrollTo(0, 0)");
  await delay(250);
  await checkFullFrame();
  assert.equal(await evaluate("document.querySelector('#generate').getBoundingClientRect().right <= innerWidth"), true);
  await capture("miluodrama-studio-mobile-en.png");
  const mobileLayout = await pageLayout();
  for (const name of ["script", "cast", "library", "settings"]) {
    await click(`#nav-${name}`);
    await expect(drawerOpen(name), true);
    assert.deepEqual(await pageLayout(), mobileLayout);
    assert.equal(await evaluate(noOverflow), true);
    if (name === "settings") {
      await checkSettingsLayout();
      await capture("miluodrama-settings-mobile.png");
    }
    await click(`#close-${name}`);
  }
  await view(320, 780, true);
  await checkFullFrame();
  await view(768, 920);
  await expect(noOverflow, true);
  assert.equal(await evaluate("performance.getEntriesByType('resource').every(r => new URL(r.name).origin === location.origin)"), true);

  // Intercept writes in this page after the screenshots. Exercise the real forms without changing the demo project.
  const modelFixture = await (await fetch(`${service}/api/models`)).json();
  const libraryFixture = await (await fetch(`${service}/api/library`)).json();
  const archived = libraryFixture.voices.find(item => item.kind === "fish-archive" && item.samples.length && item.samples[0].transcript);
  const original = libraryFixture.voices.find(item => item.kind === "fish");
  assert.ok(archived && original);
  await evaluate(`(() => {
    const original = window.fetch.bind(window);
    const draftUrl = '/api/projects/' + document.querySelector('#projects').value;
    const modelFixture = ${JSON.stringify(modelFixture)};
    window.testDraft = null;
    window.fetch = async (url, request = {}) => {
      if (url === '/api/models/test' && request.method === 'POST') {
        window.testProviderPayload = JSON.parse(request.body);
        if (window.testProviderPayload.apiKey === 'invalid-fixture') {
          return Response.json({error: '测试连接失败，模型接口返回 HTTP 401。'}, {status: 400});
        }
        Object.assign(modelFixture.provider, {baseUrl: 'https://api.seedance.nz/v1', keyAvailable: true, verified: true});
        for (const model of modelFixture.catalog) {
          model.available = ['qwen/qwen3-tts-1.7b', 'whisper-1', 'doubao-seed-audio-1.0', 'doubao-voice-clone'].includes(model.id);
          model.renderable = model.available && model.kind === 'tts';
        }
        return Response.json(modelFixture);
      }
      if (url === '/api/models') return Response.json(modelFixture);
      if (url.startsWith('/api/library/reference/') && request.method === 'POST') {
        window.testReferencePath = url;
        return Response.json({id: 'a'.repeat(64), seconds: 3, name: 'sample-01.mp3'});
      }
      if (url.startsWith('/api/references?') && request.method === 'POST') {
        if (!(request.body instanceof File)) throw new Error('Expected a reference file.');
        window.testReferenceUpload = request.body.name;
        return Response.json({id: 'b'.repeat(64), seconds: 3, name: request.body.name});
      }
      if (url === draftUrl && request.method === 'PUT') {
        if (window.rejectNextWrite) {
          window.rejectNextWrite = false;
          return Response.json({error: '此项目已在另一个窗口更新，刷新后再编辑。'}, {status: 409});
        }
        window.testDraft = JSON.parse(request.body);
        return Response.json({ revision: window.testDraft.revision + 1, clips: {} });
      }
      if (request.method && request.method !== 'GET') throw new Error('Unexpected test write: ' + url);
      return original(url, request);
    };
  })()`);
  await click("#new-chapter");
  await change("#name-input", "UI test chapter");
  await click("#save-name");
  await expect("document.querySelector('#chapter-title').textContent", "UI test chapter");
  await click("#open-import");
  await change("#import-text", "S0: First test line.\nS1: Second test line.");
  await click("#do-import");
  await expect("document.querySelectorAll('.line').length", 2);
  await expect("window.testDraft?.chapters.find(c => c.id === window.testDraft.activeChapter).lines.length", 2);
  await click("#new-line");
  await expect("document.querySelectorAll('.line').length", 3);
  await expect("window.testDraft?.chapters.find(c => c.id === window.testDraft.activeChapter).lines.length", 3);
  await click("#delete-line");
  await expect("window.testDraft?.chapters.find(c => c.id === window.testDraft.activeChapter).lines.length", 2);
  await click("#nav-cast");
  await click("#new-speaker");
  await change("#voice-name", "UI test role");
  await click("#save-voice");
  await expect("window.testDraft?.speakers.some(s => s.name === 'UI test role')", true);
  await click(".speaker:nth-child(2)");
  await click("#pick-library-voice");
  await expect(drawerOpen("library"), true);
  await click(".voice-card.local .primary");
  assert.equal(await evaluate("document.querySelector('#bind-voice-role').value"), "s1");
  await click("#bind-voice-confirm");
  await expect(drawerOpen("cast"), true);
  await click("#close-cast");
  await click(".chapter-row.active .chapter-delete");
  assert.equal(await evaluate("document.querySelector('#delete-chapter-dialog').open"), true);
  assert.ok(await evaluate("document.querySelector('#delete-chapter-detail').textContent.includes('UI test chapter')"));
  await click("#cancel-delete-chapter");
  assert.equal(await evaluate("document.querySelectorAll('.chapter-row').length"), 2);
  await click(".chapter-row.active .chapter-delete");
  await evaluate("window.rejectNextWrite = true");
  await click("#confirm-delete-chapter");
  await expect("document.querySelector('#notice').textContent.includes('Another window updated')", true);
  assert.equal(await evaluate("document.querySelector('#delete-chapter-dialog').open"), true);
  assert.equal(await evaluate("document.querySelector('#chapter-title').textContent"), "UI test chapter");
  await click("#confirm-delete-chapter");
  await expect("document.querySelector('#chapter-title').textContent", "开场试录");
  await expect("window.testDraft.chapters.length", 1);
  assert.equal(await evaluate("window.testDraft.activeChapter"), demo.activeChapter);
  assert.equal(await evaluate("document.querySelector('.chapter-delete').disabled"), true);
  await click("#nav-settings");
  await expect(drawerOpen("settings"), true);
  await change("#cloud-base-url", "https://api.seedance.nz", "input");
  await change("#cloud-api-key", "invalid-fixture", "input");
  await click("#test-cloud");
  await expect("document.querySelector('#cloud-status').textContent.includes('401')", true);
  assert.equal(await evaluate("document.querySelectorAll('.model-ready').length"), 0);
  await change("#cloud-api-key", "fixture-openapi", "input");
  await click("#test-cloud");
  await expect("document.querySelectorAll('.model-ready').length", 2);
  assert.equal(await evaluate("window.testProviderPayload.baseUrl"), "https://api.seedance.nz");
  assert.equal(await evaluate("document.querySelector('#cloud-api-key').value"), "");
  assert.equal(await evaluate("document.querySelector('#cloud-status').textContent"), "Connected · 2 sound or cloning models available");
  assert.deepEqual(await listedModelIds(), [...soundModels, ...cloneModels]);
  await change("#audio-kind", "clone");
  assert.equal(await evaluate("document.querySelectorAll('.model-ready').length"), 1);
  assert.equal(await evaluate("document.querySelector('#render-model').value"), "local");
  assert.equal(await evaluate("[...document.querySelector('#render-model').options].some(option => option.value === 'whisper-1')"), false);
  await change("#render-model", "qwen/qwen3-tts-1.7b");
  await click("#close-settings");
  await click("#nav-cast");
  await click(".speaker:first-child");
  assert.equal(await evaluate("document.querySelector('#voice-api-field').hidden"), false);
  await change("#voice-api-id", "serena");
  await click("#save-voice");
  await expect("window.testDraft.speakers[0].apiVoices?.['qwen/qwen3-tts-1.7b']", "serena");
  await click("#nav-library");
  await expect(drawerOpen("library"), true);
  await change("#library-query", "", "input");
  await change("#library-group", "Fish 本地试听");
  await click(".voice-card:first-of-type .voice-card-actions button.primary");
  assert.equal(await evaluate("document.querySelector('#bind-sample-player').getAttribute('src')"), archived.samples[0].url);
  assert.equal(await evaluate("document.querySelector('#bind-voice-transcript').value"), archived.samples[0].transcript);
  await change("#bind-voice-role", "s0");
  await click("#bind-voice-confirm");
  await expect("window.testReferencePath", `/api/library/reference/${archived.id}/${archived.samples[0].name}`);
  await expect("window.testDraft.speakers[0].reference.id", "a".repeat(64));
  await click("#nav-library");
  await expect(drawerOpen("library"), true);
  await change("#library-group", original.group);
  await change("#library-query", original.name, "input");
  const originalCard = `.voice-card:has(a[href=${JSON.stringify(original.sourceUrl)}])`;
  await click(originalCard + " .voice-card-actions button.primary");
  assert.equal(await evaluate("document.querySelector('#bind-voice-file').required"), true);
  assert.equal(await evaluate("document.querySelector('#bind-voice-source').href"), original.sourceUrl);
  await click("#bind-voice-confirm");
  assert.equal(await evaluate("document.querySelector('#bind-voice-dialog').open"), true);
  await evaluate(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['test'], 'user-reference.wav', {type: 'audio/wav'}));
    document.querySelector('#bind-voice-file').files = transfer.files;
  })()`);
  await change("#bind-voice-transcript", "Sample reference text.");
  await change("#bind-voice-role", "s1");
  await click("#bind-voice-confirm");
  await expect("window.testReferenceUpload", "user-reference.wav");
  await expect("window.testDraft.speakers[1].transcript", "Sample reference text.");
  assert.deepEqual(errors, []);
  console.log("Browser PASS: all voice cards offer dubbing, with isolated local, archive and source-only bindings, plus the existing playback and settings flows.");
} finally {
  socket.close();
}
