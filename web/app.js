"use strict";

const $ = id => document.getElementById(id);
const node = (tag, cls, text) => {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (text !== undefined) element.textContent = text;
  return element;
};
const uid = () => crypto.randomUUID().replaceAll("-", "");
const colors = ["#aa3c40", "#146b61", "#6942b7", "#a66421", "#345589", "#7d456f"];
const player = $("player");
const panels = ["script", "cast", "library", "settings"];
let activePanel = null, panelTrigger;
let project, selected, voiceId, nameAction, job, timer, pollTimer, noticeTimer;
let chapterToDelete;
let version = 0, saved = 0, saves = Promise.resolve();
let preview, playing, nextTimer, gapDeadline, gapRemaining, engineReady = false;
let engineState = "checking", engineName = "", featuredState = "loadingVoices";
let localService = {state: "checking", busy: true}, provider, audioModels = [], editingApiModel;
let modelPlacement;
let pickingModelFolder = false, missingModelFiles = [];
let appUpdateState;
let providerTest = 0, providerTesting = false, providerError = "";
let engineAction = false, healthTimer;
let playingFrom, playLabel = "", playName = "";
let library = null, importingVoice = false, bindingVoice, libraryTarget;
let libraryRequest;
let libraryPage = 0;
const libraryPageSize = 36;
const localVoiceFilter = "kind:local";
const unspecifiedLanguage = "__unspecified__";
let pendingLibraryFilter = "";
let voiceArchivePrompted = false;
let chapterTracks = [];
let languageNames = new Intl.DisplayNames([locale], {type: "language"});

function icon(name) {
  const element = node("i", "icon i-" + name);
  element.setAttribute("aria-hidden", "true");
  return element;
}
function labelControl(element, label) {
  element.title = label;
  element.setAttribute("aria-label", label);
}
function control(cls, glyph, label) {
  const element = node("button", cls);
  element.type = "button";
  element.append(icon(glyph));
  labelControl(element, label);
  return element;
}
function action(cls, glyph, label, tag = "button") {
  const element = node(tag, "button " + cls);
  if (tag === "button") element.type = "button";
  element.append(icon(glyph), document.createTextNode(label));
  return element;
}

async function api(url, method = "GET", data = undefined, binary = false) {
  const request = {method};
  if (data !== undefined) {
    request.headers = {"Content-Type": binary ? "application/octet-stream" : "application/json"};
    request.body = binary ? data : JSON.stringify(data);
  }
  const response = await fetch(url, request);
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || t("apiFailed"));
  return value;
}
function notice(message, error = false) {
  clearTimeout(noticeTimer);
  $("notice").textContent = error ? localizeError(message) : message;
  $("notice").classList.toggle("error", error);
  $("notice").hidden = false;
  noticeTimer = setTimeout(() => { $("notice").hidden = true; }, error ? 6500 : 3200);
}
function bind(handler) {
  return (...args) => Promise.resolve().then(() => handler(...args)).catch(e => notice(e.message, true));
}
function submit(dialog, handler) {
  const run = bind(handler);
  $(dialog).querySelector("form").onsubmit = event => {
    event.preventDefault();
    run(event);
  };
}
const here = tail => "/api/projects/" + project.id + (tail || "");
const chapter = () => project.chapters.find(c => c.id === project.activeChapter) || project.chapters[0];
const voice = id => project.speakers.find(a => a.id === id);
const line = () => chapter().lines.find(a => a.id === selected);
const running = (candidate = job) => ["queued", "running", "stopping"].includes(candidate?.status);
const currentClip = lid => project.clips[lid];
const renderModel = () => $("render-model").value || "local";
const canRender = () => renderModel() === "local" ? engineReady : Boolean(provider?.verified && provider.keyAvailable);

function option(id, name) {
  const item = node("option", "", name);
  item.value = id;
  return item;
}
function save() {
  clearTimeout(timer);
  saves = saves.catch(() => {}).then(async () => {
    if (!project || version === saved) return;
    const state = project, seq = version;
    const {clips, ...body} = structuredClone(project);
    const data = await api(here(), "PUT", body);
    if (state !== project) return;
    project.revision = data.revision;
    saved = seq;
    if (version === seq) project.clips = data.clips;
    meta();
  });
  return saves;
}
function edit(redraw = true) {
  if (preview) stopPlayer();
  ++version;
  clearTimeout(timer);
  timer = setTimeout(bind(save), 360);
  if (redraw) draw();
  else meta();
}
async function projects() {
  const list = await api("/api/projects");
  $("projects").replaceChildren(...list.map(p => option(p.id, p.title)));
  if (project) $("projects").value = project.id;
  return list;
}
async function openProject(id) {
  await save();
  project = await api("/api/projects/" + id);
  localStorage.setItem("voice-studio-last", id);
  $("projects").value = id;
  version = saved = 0;
  selected = chapter().lines[0]?.id;
  job = null;
  stopPlayer();
  draw();
  await poll();
}
function avatar(role) {
  const item = node("span", "avatar", role.name.slice(0, 1));
  item.style.background = role.color;
  return item;
}
function sidebar() {
  $("chapters").replaceChildren(...project.chapters.map(c => {
    const active = c.id === chapter().id ? " active" : "";
    const row = node("div", "chapter-row" + active);
    const button = node("button", "chapter" + active);
    const canDelete = project.chapters.length > 1;
    const remove = control("icon-button chapter-delete", "trash", canDelete ? t("deleteChapterNamed", c.title) : t("keepChapter"));
    remove.disabled = !canDelete;
    remove.onclick = () => openDeleteChapter(c);
    const mark = node("span", "chapter-icon");
    mark.append(icon("queue"));
    const copy = node("span");
    copy.append(node("strong", "", c.title), node("small", "", countText("chapterCount", c.lines.length)));
    button.append(mark, copy);
    button.setAttribute("aria-current", c.id === chapter().id ? "page" : "false");
    button.title = c.title;
    button.onclick = () => {
      project.activeChapter = c.id;
      selected = c.lines[0]?.id;
      stopPlayer();
      edit();
    };
    row.append(button, remove);
    return row;
  }));
  $("rail-cast").replaceChildren(...project.speakers.slice(0, 5).map(s => {
    const button = node("button");
    button.append(avatar(s));
    labelControl(button, t("editRole", s.name));
    button.onclick = () => openVoice(s.id);
    return button;
  }));
  $("speakers").replaceChildren(...project.speakers.map(s => {
    const button = node("button", "speaker");
    const copy = node("span", "speaker-copy");
    copy.append(node("strong", "", s.name), node("small", "",
      s.reference ? `${t("seconds", s.reference.seconds.toFixed(1))} · ${s.reference.name}` : t("setReference")));
    button.append(avatar(s), copy);
    labelControl(button, t("editRole", s.name));
    button.onclick = () => openVoice(s.id);
    return button;
  }));
}

function nextChapterTitle() {
  const existing = new Set(project.chapters.map(c => c.title));
  let number = project.chapters.length + 1;
  while (existing.has(t("chapterName", number))) number++;
  return t("chapterName", number);
}

function openDeleteChapter(chapter) {
  if (running()) return notice(t("deleteAfterRender"), true);
  chapterToDelete = chapter.id;
  $("delete-chapter-detail").textContent = t("deleteChapterDetail", chapter.title);
  $("delete-chapter-dialog").showModal();
}

async function deleteChapter() {
  const confirm = $("confirm-delete-chapter");
  if (confirm.disabled) return;
  if (project.chapters.length < 2) throw new Error(t("keepChapter"));
  const index = project.chapters.findIndex(c => c.id === chapterToDelete);
  if (index < 0) return;
  confirm.disabled = $("cancel-delete-chapter").disabled = true;
  try {
    await save();
    if (running(await api(here("/jobs")))) throw new Error(t("deleteAfterRender"));
    const removed = project.chapters[index];
    const chapters = project.chapters.filter(c => c.id !== removed.id);
    const neighbor = chapters[Math.min(index, chapters.length - 1)];
    const switching = project.activeChapter === removed.id;
    const activeChapter = switching ? neighbor.id : project.activeChapter;
    const {clips, ...body} = {...project, chapters, activeChapter};
    const updated = await api(here(), "PUT", body);
    if (switching) stopPlayer();
    Object.assign(project, {chapters, activeChapter, revision: updated.revision, clips: updated.clips});
    if (switching) selected = neighbor.lines[0]?.id;
    $("delete-chapter-dialog").close();
    draw();
    $("chapters").children[Math.min(index, chapters.length - 1)]?.querySelector(".chapter").focus({preventScroll: true});
    notice(t("chapterDeleted", removed.title));
  } finally {
    confirm.disabled = $("cancel-delete-chapter").disabled = false;
  }
}

function meta() {
  if (!project) return;
  chapterTracks = makeTracks(chapter().lines);
  $("chapter-title").textContent = chapter().title;
  $("chapter-meta").textContent = t("chapterMeta", countText("chapterCount", chapter().lines.length), chapterTracks.length,
    t(version === saved ? "saved" : "saving"));
  $("generate").disabled = !canRender() || running() || !chapter().lines.some(x => x.text.trim());
  updateTransport();
}
function select(id) {
  selected = id;
  for (const item of $("lines").children) item.classList.toggle("selected", item.dataset.line === id);
  settings();
}
function rows() {
  const script = chapter().lines;
  $("lines").replaceChildren(...script.map((item, i) => {
    const role = voice(item.speaker), clip = currentClip(item.id);
    const row = node("article", "line" + (selected === item.id ? " selected" : ""));
    row.dataset.line = item.id;
    row.classList.toggle("line-active", playing === item.id);
    const body = node("div"), details = node("div", "row-meta");
    details.append(node("span", "", String(i + 1).padStart(2, "0")), node("strong", "", role.name),
                   node("span", "", clip ? t("seconds", clip.seconds.toFixed(2)) : t("pendingLine")));
    const input = node("textarea");
    input.value = item.text;
    input.maxLength = 2000;
    input.rows = Math.min(5, Math.max(1, Math.ceil(item.text.length / 40)));
    input.placeholder = t("inputLine");
    input.setAttribute("aria-label", t("lineLabel", i + 1, role.name));
    const editor = lineEditor(item, input);
    input.onfocus = () => select(item.id);
    input.oninput = () => {
      item.text = input.value;
      delete project.clips[item.id];
      details.lastChild.textContent = t("pendingLine");
      row.querySelector(".line-preview")?.remove();
      row.querySelector(".line-play").disabled = true;
      settings();
      edit(false);
    };
    const tools = node("div", "line-tools");
    const analyze = node("button", "line-action", t("lineWorkshop"));
    analyze.type = "button";
    analyze.onclick = () => { select(item.id); showComposer(item); };
    const tag = node("button", "line-action", t("editAnnotation"));
    tag.type = "button";
    tag.onclick = () => openTag(item, input);
    tools.append(tag, analyze);
    body.append(details, editor, tools);
    if (clip) {
      const peaks = node("div", "line-preview");
      peaks.setAttribute("aria-hidden", "true");
      for (const amplitude of clip.peaks) {
        const bar = node("i");
        bar.style.setProperty("--size", Math.max(2, amplitude * 23) + "px");
        peaks.append(bar);
      }
      body.append(peaks);
    }
    const actions = node("div", "line-options");
    const play = control("line-play icon-button", "play", t("playLine", i + 1));
    play.disabled = !clip;
    play.onclick = bind(() => playLines([item]));
    const more = control("icon-button", "dots-three", t("selectLine", i + 1));
    more.onclick = () => {
      select(item.id);
      navigatePanel(null);
      $("studio-stage").scrollIntoView({block: "start"});
      $("line-speaker").focus({preventScroll: true});
    };
    actions.append(play, more);
    row.append(avatar(role), body, actions);
    return row;
  }));
  if (!script.length) $("lines").append(node("div", "empty-lines", t("addFirstLine")));
}
function settings() {
  const item = line();
  const index = item ? chapter().lines.indexOf(item) : -1;
  $("line-settings").hidden = !item;
  $("empty-settings").hidden = !!item;
  $("selected-index").textContent = item ? String(index + 1).padStart(2, "0") : "";
  if (!item) return;
  paintDialogue($("line-quote"), item.text || t("wordless"), item.tags);
  $("line-speaker").replaceChildren(...project.speakers.map(x => option(x.id, x.name)));
  $("line-speaker").value = item.speaker;
  $("speed").value = item.speed;
  $("speed-val").value = item.speed.toFixed(2) + "×";
  $("gap").value = item.gapMs;
  $("regenerate-label").textContent = t(currentClip(item.id) ? "regenerateLine" : "generateLine");
  $("regenerate").disabled = !canRender() || running() || !item.text.trim();
  $("move-up").disabled = index === 0;
  $("move-down").disabled = index === chapter().lines.length - 1;
}
function showJob() {
  drawEngine();
  $("job-panel").hidden = !job || ["done", "stopped"].includes(job.status);
  if (!job) return;
  $("job-title").textContent = t(job.status) + (job.model && job.model !== "local" ? ` · ${job.model}` : "");
  $("job-detail").textContent = localizeError(job.error) || t("rendered", job.completed, job.total);
  $("job-progress").max = job.total || 1;
  $("job-progress").value = job.completed || 0;
  $("stop").disabled = !["running", "queued"].includes(job.status);
}
function draw() {
  meta(); sidebar(); rows(); settings(); showJob();
}

function newLine(text = "", role = project.speakers[0].id) {
  return {id: uid(), speaker: role, text, gapMs: 240, speed: 1};
}

function openVoice(id) {
  importingVoice = false;
  voiceId = id;
  const s = voice(id);
  $("voice-heading").textContent = t("cast");
  $("voice-name").value = s?.name || t("numberedRole", project.speakers.length + 1);
  $("voice-transcript").value = s?.transcript || "";
  $("voice-current").textContent = s?.reference?.name || t("missingReference");
  $("voice-file").value = "";
  editingApiModel = audioModels.find(model => model.kind === "tts" && model.id === renderModel());
  $("voice-api-field").hidden = !editingApiModel;
  if (editingApiModel) {
    $("voice-api-id").value = s?.apiVoices?.[editingApiModel.id] || "";
    $("voice-api-model").textContent = editingApiModel.defaultVoice ?
      t("apiVoiceDefault", editingApiModel.id, editingApiModel.defaultVoice) : t("apiVoiceRequired", editingApiModel.id);
  }
  $("voice-tags-field").hidden = true;
  $("pick-library-voice").hidden = !id;
  $("voice-dialog").showModal();
}

function newLibraryVoice() {
  openVoice(null);
  importingVoice = true;
  editingApiModel = null;
  $("voice-api-field").hidden = true;
  $("voice-heading").textContent = t("importLocalVoice");
  $("voice-name").value = "";
  $("voice-tags").value = "";
  $("voice-tags-field").hidden = false;
}

async function storeVoice() {
  if (!importingVoice && !voiceId && project.speakers.length >= 16) throw new Error(t("roleLimit"));
  $("save-voice").disabled = true;
  try {
    const old = voice(voiceId), file = $("voice-file").files[0];
    const reference = file ? await api("/api/references?name=" + encodeURIComponent(file.name), "POST", file, true)
      : old?.reference || null;
    const s = {id: voiceId || uid(), name: $("voice-name").value.trim() || t("unnamedRole"),
      reference, transcript: $("voice-transcript").value,
      color: old?.color || colors[project.speakers.length % colors.length], language: "zh"};
    if (old?.apiVoices || editingApiModel) {
      s.apiVoices = {...old?.apiVoices};
      if (editingApiModel) {
        const value = $("voice-api-id").value.trim();
        if (value) s.apiVoices[editingApiModel.id] = value;
        else delete s.apiVoices[editingApiModel.id];
      }
    }
    if (importingVoice) {
      await api("/api/library/voices", "POST", {...s, tags: $("voice-tags").value});
      $("voice-dialog").close();
      setLibraryFilter(localVoiceFilter);
      $("library-query").value = "";
      setLibraryPage(0);
      await loadLibrary();
      notice(t("addedVoice"));
      return;
    }
    if (old) Object.assign(old, s);
    else project.speakers.push(s);
    for (const c of project.chapters) for (const item of c.lines)
      if (item.speaker === s.id) delete project.clips[item.id];
    $("voice-dialog").close();
    edit();
    await save();
    notice(t("savedVoice"));
  } finally {
    $("save-voice").disabled = false;
  }
}

async function loadLibrary() {
  libraryRequest ??= api("/api/library").finally(() => { libraryRequest = null; });
  try {
    library = await libraryRequest;
  } catch (error) {
    featuredState = "libraryLoadError";
    if (!library) $("library-count").textContent = t(featuredState);
    drawFeatured();
    throw error;
  }
  if (!library.archiveAvailable && !voiceArchivePrompted) showVoiceArchiveDialog();
  featuredState = "noPreviews";
  rebuildLanguageFilter();
  drawLibrary();
  drawFeatured();
}

function showVoiceArchiveDialog() {
  voiceArchivePrompted = true;
  const dialog = $("voice-archive-dialog");
  if (!dialog || !library) return;
  $("voice-archive-path").textContent = library.archivePath || "";
  $("voice-archive-code").textContent = library.archiveDownloadCode || "";
  $("voice-archive-download").href = library.archiveDownloadUrl || "";
  dialog.showModal();
}

function setLibraryPage(page) {
  libraryPage = page;
  drawLibrary();
  $("library-results").scrollTop = 0;
}

function voiceCover(item) {
  const frame = node("span", "cover");
  if (item.coverUrl) {
    const cover = node("img");
    cover.alt = "";
    cover.loading = "lazy";
    cover.onerror = () => cover.remove();
    cover.src = item.coverUrl;
    frame.append(cover);
  }
  return frame;
}

function drawFeatured() {
  const items = library?.voices || [];
  const pictured = items.filter(item => item.coverUrl && item.samples?.length);
  const previews = [...pictured, ...items.filter(item => item.kind === "local")].slice(0, 6);
  $("featured-status").hidden = previews.length > 0;
  $("featured-status").textContent = t(featuredState);
  $("featured-voices").replaceChildren(...previews.map(item => {
    const button = node("button", "preview-card");
    button.type = "button";
    button.dataset.voice = item.id;
    labelControl(button, t("previewVoice", item.name));
    const mark = node("span", "preview-indicator");
    mark.append(icon("play"));
    const copy = node("span", "preview-copy");
    copy.append(node("strong", "", item.name), node("small", "", item.kind === "local" ? t("localVoice") :
      [...voiceLanguages(item).slice(0, 2), countText("sampleCount", item.samples.length)].join(" · ")));
    button.append(voiceCover(item), mark, copy);
    button.onclick = bind(() => {
      if (playingFrom === item.id) return togglePlayback();
      if (item.kind === "local") return listenReference(item);
      const sample = item.samples[0];
      return listenLibraryAudio(item.name, sample.name, sample.url, item.id);
    });
    return button;
  }));
  updateFeaturedPlayback();
}

function updateFeaturedPlayback() {
  for (const button of $("featured-voices").children) {
    const active = playingFrom === button.dataset.voice && !player.paused;
    button.setAttribute("aria-pressed", String(active));
    button.querySelector(".icon").className = "icon i-" + (active ? "pause" : "play");
  }
}

function voiceLanguageCodes(item) {
  const codes = Array.isArray(item.languages) ? item.languages.filter(code => typeof code === "string" && code.trim()) : [];
  return codes.length || item.kind === "local" ? codes : [unspecifiedLanguage];
}

function languageLabel(code) {
  if (code === unspecifiedLanguage) return t("untaggedLanguage");
  try { return languageNames.of(code); }
  catch { return code; }
}

function setLibraryFilter(value) {
  const select = $("library-group");
  if (!select) return;
  if ([...select.options].some(option => option.value === value)) select.value = value;
  else pendingLibraryFilter = value;
}

function rebuildLanguageFilter() {
  const select = $("library-group");
  if (!select || !library) return;
  const previous = pendingLibraryFilter || select.value;
  pendingLibraryFilter = "";
  const counts = new Map();
  let ownCount = 0;
  for (const item of library.voices || []) {
    if (item.kind === "local") {
      ownCount++;
      continue;
    }
    for (const code of voiceLanguageCodes(item)) counts.set(code, (counts.get(code) || 0) + 1);
  }
  select.replaceChildren(new Option(t("allLanguages"), ""));
  if (counts.has("zh")) select.append(new Option(`${languageLabel("zh")} (${counts.get("zh")})`, "language:zh"));
  if (ownCount) select.append(new Option(`${t("ownVoices")} (${ownCount})`, localVoiceFilter));
  const entries = [...counts.entries()].sort((a, b) => {
    const countOrder = b[1] - a[1];
    return countOrder || languageLabel(a[0]).localeCompare(languageLabel(b[0]), locale);
  });
  for (const [code, count] of entries) {
    if (code === "zh") continue;
    select.append(new Option(`${languageLabel(code)} (${count})`, `language:${code}`));
  }
  if ([...select.options].some(option => option.value === previous)) select.value = previous;
}

function drawLibrary() {
  if (!library) return;
  const query = $("library-query").value.trim().toLocaleLowerCase();
  const words = query ? query.split(/\s+/) : [];
  const group = $("library-group").value;
  const local = library.voices.filter(item => item.kind === "local").length;
  $("library-summary").textContent = t("librarySummary", local, library.archiveCount, library.count);
  const items = library.voices.filter(item => {
    if (group === localVoiceFilter && item.kind !== "local") return false;
    if (group.startsWith("language:") && !voiceLanguageCodes(item).includes(group.slice("language:".length))) return false;
    if (!words.length) return true;
    const text = [item.name, item.group, item.description, ...item.tags, ...(item.languages || []),
      ...voiceLanguages(item), ...(item.catalogGroups || []), t(groupKeys[item.group] || item.group)]
      .join(" ").toLocaleLowerCase();
    return words.every(word => text.includes(word));
  });
  const pages = Math.max(1, Math.ceil(items.length / libraryPageSize));
  libraryPage = Math.min(Math.max(libraryPage, 0), pages - 1);
  const start = libraryPage * libraryPageSize;
  const visible = items.slice(start, start + libraryPageSize);
  $("library-count").textContent = countText("voiceCount", items.length);
  $("library-pagination").hidden = pages === 1;
  $("library-page").textContent = t("pageNumber", libraryPage + 1, pages);
  $("library-prev").disabled = libraryPage === 0;
  $("library-next").disabled = libraryPage + 1 === pages;
  const cards = visible.map(item => {
    const isLocal = item.kind === "local";
    const isArchived = item.kind === "fish-archive";
    const card = node("article", "voice-card" + (isLocal ? " local" : ""));
    const name = node("div", "voice-card-name");
    const title = node("strong", "", item.name);
    title.title = item.name;
    let detail = t(groupKeys[item.group] || item.group) + " · Fish Audio";
    if (isLocal) detail = `${t("localVoice")} · ${t("seconds", item.reference.seconds.toFixed(1))}`;
    if (isArchived) detail = [...voiceLanguages(item), item.samples.length ? countText("sampleCount", item.samples.length) : t("noSamples")].join(" · ");
    name.append(title, node("small", "", detail));
    const tags = node("div", "tag-row");
    tags.append(...item.tags.slice(0, 6).map(tag => node("span", "tag", tag)));
    const actions = node("div", "voice-card-actions");
    let sampleSelect;
    const sample = () => item.samples?.[sampleSelect?.selectedIndex ?? 0];
    if (isLocal) {
      const play = action("ghost", "play", t("previewReference"));
      play.onclick = bind(() => listenReference(item));
      actions.append(play);
    } else if (isArchived && item.samples.length) {
      if (item.samples.length > 1) {
        sampleSelect = node("select", "voice-sample");
        sampleSelect.setAttribute("aria-label", t("sampleFor", item.name));
        sampleSelect.append(...item.samples.map((sample, index) => option(String(index), t("sampleNumber", index + 1))));
        actions.append(sampleSelect);
      }
      const play = action("ghost", "play", t("preview"));
      play.setAttribute("aria-label", t("previewVoice", item.name));
      play.onclick = bind(() => {
        const selectedSample = sample();
        return listenLibraryAudio(item.name, selectedSample.name, selectedSample.url, item.id);
      });
      actions.append(play);
    }
    const use = action("primary", "arrow-right", t("useInStudio"));
    use.onclick = () => openBind(item, sample());
    actions.append(use);
    if (item.sourceUrl) {
      const source = action("ghost", "arrow-up-right", t("openSource"), "a");
      source.href = item.sourceUrl;
      source.target = "_blank";
      source.rel = "noopener noreferrer";
      actions.append(source);
    }
    card.append(voiceCover(item), name, tags, actions);
    return card;
  });
  if (!cards.length) cards.push(node("div", "empty-lines", t("noVoices")));
  $("library-grid").replaceChildren(...cards);
}

function voiceLanguages(item) {
  return (item.languages || []).map(code => {
    try { return languageNames.of(code); }
    catch { return code; }
  });
}

function listenReference(item) {
  return listenLibraryAudio(item.name, item.reference.name, "/api/references/" + item.reference.id, item.id);
}

async function listenLibraryAudio(name, label, url, id) {
  stopPlayer();
  playingFrom = id;
  player.src = url;
  playName = name;
  playLabel = label;
  updateTransport();
  await playAudio();
}

function openBind(item, sample) {
  bindingVoice = {item, sample};
  $("bind-voice-summary").textContent = t("bindSummary", item.name, project.title);
  $("bind-voice-role").replaceChildren(...project.speakers.map(s => option(s.id, s.name)));
  $("bind-voice-role").value = libraryTarget || line()?.speaker || project.speakers[0].id;
  $("bind-reference-fields").hidden = Boolean(item.reference);
  $("bind-reference-help").textContent = t(sample ? "bindSampleHelp" : "bindUploadHelp");
  $("bind-file-label").textContent = t(sample ? "bindReplaceSample" : "referenceAudio");
  const file = $("bind-voice-file"), transcript = $("bind-voice-transcript"), audio = $("bind-sample-player");
  file.value = "";
  file.required = !item.reference && !sample;
  transcript.value = sample?.transcript || "";
  transcript.required = !item.reference;
  audio.hidden = !sample;
  if (sample) audio.src = sample.url;
  const source = $("bind-voice-source");
  const sourceUrl = item.sourceUrl || (item.kind === "fish-archive" ? "https://fish.audio/app/m/" + encodeURIComponent(item.id) : "");
  source.hidden = Boolean(sample) || !sourceUrl;
  if (sourceUrl) source.href = sourceUrl;
  $("bind-voice-dialog").showModal();
}

function changeBindRecording() {
  const sample = bindingVoice?.sample;
  if (!sample) return;
  const file = $("bind-voice-file").files[0], transcript = $("bind-voice-transcript"), audio = $("bind-sample-player");
  if (file && transcript.value === sample.transcript) transcript.value = "";
  if (!file && !transcript.value) transcript.value = sample.transcript || "";
  audio.pause();
  audio.hidden = Boolean(file);
}

async function confirmBind() {
  const dialog = $("bind-voice-dialog"), confirm = $("bind-voice-confirm");
  const actor = voice($("bind-voice-role").value);
  if (!actor || !bindingVoice || confirm.disabled) return;
  const {item, sample} = bindingVoice;
  const transcript = item.reference ? item.transcript : $("bind-voice-transcript").value.trim();
  const file = $("bind-voice-file").files[0];
  if (!transcript) throw new Error(t("bindMissingTranscript"));
  if (!item.reference && !file && !sample) throw new Error(t("bindMissingAudio"));

  const controls = [...dialog.querySelectorAll("button, select, input, textarea")];
  for (const control of controls) control.disabled = true;
  $("bind-sample-player").pause();
  try {
    await save();
    let reference = item.reference;
    if (!reference && file) reference = await api("/api/references?name=" + encodeURIComponent(file.name), "POST", file, true);
    if (!reference) {
      const path = "/api/library/reference/" + encodeURIComponent(item.id) + "/" + encodeURIComponent(sample.name);
      reference = await api(path, "POST", {});
    }
    const speakers = project.speakers.map(speaker => speaker.id === actor.id ? {...speaker, reference, transcript} : speaker);
    const {clips, ...body} = {...project, speakers};
    const updated = await api(here(), "PUT", body);
    Object.assign(project, {speakers, revision: updated.revision, clips: updated.clips});
    dialog.close();
    if (preview) stopPlayer();
    draw();
    navigatePanel(libraryTarget ? "cast" : null);
    notice(t("voiceApplied", actor.name));
  } finally {
    for (const control of controls) control.disabled = false;
  }
}

function openPanelFromLocation() {
  const name = location.hash.slice(1);
  openPanel(panels.includes(name) ? name : null);
}

function navigatePanel(name, trigger) {
  const hash = "#" + (name || "dubbing");
  if (location.hash !== hash) history.pushState(null, "", hash);
  openPanel(name, trigger);
}

function openPanel(name, trigger) {
  if (name === activePanel) return;
  if (activePanel === "library") libraryTarget = null;
  if (activePanel === "library" || name === "library") stopPlayer();
  activePanel = name;
  panelTrigger = trigger || (name && $("nav-" + name));
  for (const panel of panels) {
    const selected = panel === name;
    $(panel + "-section").inert = !selected;
    $(panel + "-section").classList.toggle("is-open", selected);
    $("nav-" + panel).classList.toggle("active", selected);
    $("nav-" + panel).setAttribute("aria-expanded", String(selected));
  }
  $("open-script").setAttribute("aria-expanded", String(name === "script"));
  $("browse-library").setAttribute("aria-expanded", String(name === "library"));
  if (name) $(name + "-title").focus({preventScroll: true});
  updateTransport();
  if (name === "settings") { bind(loadModels)(); void loadAgentConnections(true); }
  if (name !== "library") return;
  if (!library) $("library-count").textContent = t("loadingVoices");
  bind(loadLibrary)();
}

function closePanel() {
  const trigger = panelTrigger;
  navigatePanel(null);
  trigger?.focus({preventScroll: true});
}

function openName(heading, value, callback) {
  $("name-heading").textContent = heading;
  $("name-input").value = value;
  nameAction = callback;
  $("name-dialog").showModal();
}
function move(offset) {
  const list = chapter().lines, from = list.findIndex(a => a.id === selected);
  if (list[from + offset] && from >= 0) {
    [list[from], list[from + offset]] = [list[from + offset], list[from]];
    edit();
  }
}

async function poll() {
  clearTimeout(pollTimer);
  const pid = project.id, old = job;
  const next = await api(here("/jobs"));
  if (pid !== project.id) return;
  job = next;
  if (old?.completed !== next?.completed || old?.status !== next?.status) {
    await save();
    const updated = await api(here());
    if (pid !== project.id) return;
    if (version === saved) project.clips = updated.clips;
    if (!document.activeElement.closest(".line textarea")) rows();
    meta(); settings();
    if (next?.status === "done") notice(t("jobFinished", next.total));
  }
  showJob();
  if (running()) pollTimer = setTimeout(bind(poll), 1400);
}
async function generate(single) {
  await save();
  if (single && !line()) return;
  const body = {chapter: chapter().id, force: single, model: renderModel()};
  if (single) body.line = line().id;
  job = await api(here("/jobs"), "POST", body);
  meta(); settings(); showJob();
  await poll();
}

function makeTracks(items) {
  let start = 0;
  const tracks = [];
  for (const item of items) {
    const clip = currentClip(item.id);
    if (!clip) continue;
    tracks.push({item, clip, start});
    start += clip.seconds + item.gapMs / 1000;
  }
  return tracks;
}

function timeLabel(seconds) {
  const minutes = Math.floor(seconds / 60);
  return `${String(minutes).padStart(2, "0")}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

function isPlaying() {
  return Boolean(nextTimer || (!player.paused && !player.ended));
}

function timelinePosition() {
  if (playingFrom) return Number.isFinite(player.duration) ? [player.currentTime, player.duration] : [0, 0];
  const tracks = preview?.tracks || chapterTracks;
  const last = tracks.at(-1);
  if (!last) return [0, 0, tracks];
  const active = preview && tracks[preview.index];
  const position = active ? active.start + Math.min(player.currentTime, active.clip.seconds) : 0;
  return [position, last.start + last.clip.seconds, tracks];
}

function drawWaveform(position, total, tracks) {
  const canvas = $("waveform");
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height) return;
  const scale = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const progress = total ? Math.max(0, Math.min(width, position / total * width)) : 0;
  ctx.fillStyle = "#32343e";
  ctx.fillRect(0, height - 4, width, 3);
  ctx.fillStyle = "#60f0bc";
  ctx.fillRect(0, height - 4, progress, 3);
  if (!total) return;
  for (const {start, clip} of tracks || []) {
    const left = start / total * width;
    const span = clip.seconds / total * width;
    const bins = Math.max(1, Math.min(clip.peaks.length, Math.floor(span / 2)));
    if (left > 0) {
      ctx.fillStyle = "#e3b279";
      ctx.fillRect(left, height - 5, 2, 5);
    }
    for (let i = 0; i < bins; i++) {
      const amplitude = clip.peaks[Math.floor(i * clip.peaks.length / bins)] || 0;
      const x = left + i * span / bins;
      const bar = 2 + amplitude * (height - 9);
      ctx.fillStyle = x <= progress ? "#71e4bb" : "#7774bc";
      ctx.fillRect(x, height - 6 - bar, Math.min(2, span / bins), bar);
    }
  }
}

function drawSeek(id, position, total) {
  const scrub = $(id);
  scrub.max = total;
  scrub.value = position;
  scrub.disabled = !total;
  scrub.setAttribute("aria-valuetext", `${timeLabel(position)} / ${timeLabel(total)}`);
}

function drawPlaybackButtons(play, playIcon, mute, volumeIcon, active) {
  $(playIcon).className = "icon i-" + (active ? "pause" : "play");
  labelControl($(play), t(active ? "pause" : "play"));
  labelControl($(mute), t(player.muted ? "unmute" : "mute"));
  $(mute).setAttribute("aria-pressed", String(player.muted));
  $(volumeIcon).className = "icon i-" + (player.muted ? "speaker-slash" : "speaker-high");
}

function updateLibraryPlayback() {
  const [position, total] = playingFrom ? timelinePosition() : [0, 0];
  $("library-play").disabled = !playingFrom;
  $("library-playing").textContent = playingFrom ? playName : t("chooseVoice");
  $("library-playing").title = playingFrom ? playName : "";
  $("library-time").textContent = `${timeLabel(position)} / ${timeLabel(total)}`;
  drawSeek("library-scrub", position, total);
  drawPlaybackButtons("library-play", "library-play-icon", "library-mute", "library-volume-icon", Boolean(playingFrom && isPlaying()));
}

function updateTransport() {
  $("settings-mute").checked = player.muted;
  updateFeaturedPlayback();
  if (activePanel === "library") {
    updateLibraryPlayback();
    if (playingFrom) return;
  }
  const [position, total, tracks] = timelinePosition();
  drawSeek("scrub", position, total);
  $("time-current").textContent = timeLabel(position);
  $("time-total").textContent = timeLabel(total);
  $("play-chapter").disabled = !total && !playingFrom;
  $("skip-clip").disabled = Boolean(playingFrom) || (tracks?.length || 0) < 2 || Boolean(preview && preview.index >= tracks.length - 1);
  drawPlaybackButtons("play-chapter", "play-icon", "mute", "volume-icon", isPlaying());
  $("now-title").textContent = playName || t("chapterPreview");
  $("play-status").textContent = playLabel || (total ? chapter().title : t("chooseLine"));
  drawWaveform(position, total, tracks);
}

function highlightPlaying() {
  for (const row of $("lines").children) row.classList.toggle("line-active", row.dataset.line === playing && !!playing);
}

function stopPlayer() {
  clearTimeout(nextTimer);
  nextTimer = gapRemaining = 0;
  preview = playing = playingFrom = null;
  playName = playLabel = "";
  player.pause();
  if (player.hasAttribute("src")) {
    player.removeAttribute("src");
    player.load();
  }
  highlightPlaying();
  updateTransport();
}

async function playAudio() {
  try { await player.play(); }
  catch (error) { if (error.name !== "AbortError") throw error; }
}

function playTrack(index, offset = 0, resume = true) {
  clearTimeout(nextTimer);
  nextTimer = gapRemaining = 0;
  const {item, clip} = preview.tracks[index];
  preview.index = index;
  playing = item.id;
  if (selected !== item.id) select(item.id);
  playName = voice(item.speaker).name;
  playLabel = item.text;
  if (player.getAttribute("src") !== clip.url) player.src = clip.url;
  player.currentTime = offset;
  highlightPlaying();
  updateTransport();
  if (resume) return playAudio();
  player.pause();
}

function playLines(items) {
  stopPlayer();
  const tracks = makeTracks(items);
  if (!tracks.length) return;
  preview = {tracks, index: 0};
  return playTrack(0);
}

function queueNext(delay) {
  gapDeadline = performance.now() + delay;
  nextTimer = setTimeout(bind(() => playTrack(preview.index + 1)), delay);
  updateTransport();
}

function ended() {
  if (preview && preview.index + 1 < preview.tracks.length) {
    queueNext(preview.tracks[preview.index].item.gapMs);
  } else {
    stopPlayer();
  }
}

function togglePlayback() {
  if (nextTimer) {
    clearTimeout(nextTimer);
    nextTimer = 0;
    gapRemaining = Math.max(1, gapDeadline - performance.now());
    updateTransport();
  } else if (gapRemaining) {
    queueNext(gapRemaining);
  } else if (isPlaying()) {
    player.pause();
  } else if (preview || playingFrom) {
    return playAudio();
  } else {
    return playLines(chapter().lines);
  }
}

function seekChapter(position) {
  const resume = isPlaying();
  preview ??= {tracks: chapterTracks, index: 0};
  const tracks = preview.tracks;
  if (!tracks.length) { preview = null; return; }
  const index = tracks.findIndex(({start, clip}) => position < start + clip.seconds);
  const target = index < 0 ? tracks.length - 1 : index;
  const {start, clip} = tracks[target];
  return playTrack(target, Math.max(0, Math.min(position - start, clip.seconds)), resume);
}
async function exportFile(kind) {
  await save();
  const args = new URLSearchParams({kind});
  if ($("export-scope").value === "chapter") args.set("chapter", chapter().id);
  const response = await fetch(here("/export") + "?" + args);
  if (!response.ok) throw new Error((await response.json()).error || t("exportFailed"));
  const filename = response.headers.get("Content-Disposition")?.split("''").at(-1);
  const url = URL.createObjectURL(await response.blob());
  const link = node("a");
  link.href = url;
  link.download = filename ? decodeURIComponent(filename) : "dialogue." + kind;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  $("export-dialog").close();
}

function wire() {
  window.addEventListener("hashchange", openPanelFromLocation);
  document.querySelectorAll("[data-dismiss]").forEach(button => {
    button.onclick = () => button.closest("dialog").close();
  });
  $("nav-library").onclick = $("browse-library").onclick = event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    libraryTarget = null;
    navigatePanel("library", event.currentTarget);
  };
  $("nav-script").onclick = $("open-script").onclick = event => navigatePanel("script", event.currentTarget);
  $("nav-cast").onclick = $("nav-settings").onclick = event => navigatePanel(event.currentTarget.id.slice(4), event.currentTarget);
  for (const panel of panels) $("close-" + panel).onclick = closePanel;
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && activePanel && !document.querySelector("dialog[open]")) {
      event.preventDefault();
      closePanel();
    }
  });
  $("language").onchange = $("settings-language").onchange = event => {
    locale = event.target.value;
    $("language").value = $("settings-language").value = locale;
    localStorage.setItem("miluodrama-language", locale);
    languageNames = new Intl.DisplayNames([locale], {type: "language"});
    translateStatic();
    rebuildLanguageFilter();
    drawAgentSettings();
    drawEngine();
    drawModelPlacement();
    drawAppUpdate();
    drawModelCatalog();
    if (project) draw();
    drawFeatured();
    if (activePanel === "library") drawLibrary();
  };
  $("render-model").onchange = () => { meta(); settings(); };
  $("audio-kind").onchange = drawModelCatalog;
  $("start-engine").onclick = bind(() => switchModel("start"));
  $("choose-model-folder").onclick = bind(chooseModelFolder);
  $("stop-engine").onclick = bind(() => switchModel("stop"));
  wireAppUpdate();
  $("cloud-settings").onsubmit = event => {
    event.preventDefault();
    bind(testProvider)();
  };
  $("cloud-base-url").oninput = $("cloud-api-key").oninput = () => { providerError = ""; drawModelCatalog(); };
  $("library-query").oninput = $("library-group").onchange = () => setLibraryPage(0);
  $("library-prev").onclick = () => setLibraryPage(libraryPage - 1);
  $("library-next").onclick = () => setLibraryPage(libraryPage + 1);
  $("add-library-voice").onclick = newLibraryVoice;
  submit("bind-voice-dialog", confirmBind);
  $("bind-voice-file").onchange = changeBindRecording;
  $("bind-sample-player").addEventListener("play", stopPlayer);
  $("bind-voice-dialog").addEventListener("cancel", event => {
    if ($("bind-voice-confirm").disabled) event.preventDefault();
  });
  $("bind-voice-dialog").addEventListener("close", () => {
    if ($("bind-voice-dialog").open) return;
    const audio = $("bind-sample-player");
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    bindingVoice = null;
  });
  $("pick-library-voice").onclick = () => {
    libraryTarget = voiceId;
    $("voice-dialog").close();
    setLibraryFilter(localVoiceFilter);
    $("library-query").value = "";
    setLibraryPage(0);
    navigatePanel("library");
  };
  $("projects").onchange = bind(event => openProject(event.target.value));
  $("new-project").onclick = () => openName(t("newProject"), t("newProjectTitle"), async value => {
    await save();
    const p = await api("/api/projects", "POST", {title: value});
    await projects();
    await openProject(p.id);
  });
  $("rename-project").onclick = () => openName(t("projectSettings"), project.title, async value => {
    project.title = value; edit(); await save(); await projects();
  });
  $("new-chapter").onclick = () => openName(t("addChapter"), nextChapterTitle(), value => {
    if (project.chapters.length >= 100) throw new Error(t("chapterLimit"));
    const next = {id: uid(), title: value, lines: []};
    project.chapters.push(next); project.activeChapter = next.id; selected = null; edit();
  });
  $("rename-chapter").onclick = () => openName(t("chapterSettings"), chapter().title, value => {
    chapter().title = value; edit();
  });
  submit("delete-chapter-dialog", deleteChapter);
  $("delete-chapter-dialog").addEventListener("cancel", event => {
    if ($("confirm-delete-chapter").disabled) event.preventDefault();
  });
  submit("name-dialog", async () => {
    const value = $("name-input").value.trim();
    if (!value) return;
    $("name-dialog").close();
    await nameAction(value);
  });
  $("new-speaker").onclick = () => openVoice(null);
  submit("voice-dialog", storeVoice);
  wireDialogue();
  $("new-line").onclick = () => {
    if (chapter().lines.length >= 800) return notice(t("lineLimit"), true);
    const item = newLine("", line()?.speaker);
    chapter().lines.push(item); selected = item.id; edit();
    $("lines").lastElementChild.querySelector("textarea").focus();
  };
  $("line-speaker").onchange = e => {
    line().speaker = e.target.value; delete project.clips[selected]; edit();
  };
  $("speed").oninput = e => {
    line().speed = Number(e.target.value);
    $("speed-val").value = line().speed.toFixed(2) + "×";
    delete project.clips[selected]; rows(); edit(false);
  };
  $("gap").onchange = e => {
    line().gapMs = Math.min(10000, Math.max(0, Number(e.target.value) || 0)); edit(false);
  };
  $("move-up").onclick = () => move(-1);
  $("move-down").onclick = () => move(1);
  $("delete-line").onclick = () => {
    chapter().lines = chapter().lines.filter(x => x.id !== selected);
    selected = chapter().lines[0]?.id; edit();
  };
  $("generate").onclick = bind(() => generate(false));
  $("regenerate").onclick = bind(() => generate(true));
  $("stop").onclick = bind(async () => { job = await api(here("/stop"), "POST", {}); showJob(); });
  $("play-chapter").onclick = $("library-play").onclick = bind(togglePlayback);
  $("skip-clip").onclick = bind(() => {
    preview ??= {tracks: chapterTracks, index: 0};
    return playTrack(preview.index + 1);
  });
  $("mute").onclick = $("library-mute").onclick = () => { player.muted = !player.muted; };
  $("settings-mute").onchange = event => { player.muted = event.target.checked; };
  $("library-scrub").oninput = event => { player.currentTime = Number(event.target.value); };
  $("scrub").oninput = bind(event => {
    const position = Number(event.target.value);
    if (playingFrom) player.currentTime = position;
    else return seekChapter(position);
  });
  for (const event of ["loadedmetadata", "play", "pause", "timeupdate", "volumechange"]) {
    player.addEventListener(event, updateTransport);
  }
  player.addEventListener("ended", ended);
  player.addEventListener("error", () => {
    if (!player.getAttribute("src")) return;
    stopPlayer();
    notice(t("playbackFailed"), true);
  });
  new ResizeObserver(updateTransport).observe($("timeline"));
  $("export").onclick = () => {
    $("export-label").textContent = $("export-scope").value === "chapter" ? chapter().title : project.title;
    $("export-dialog").showModal();
  };
  document.querySelectorAll("[data-format]").forEach(button => {
    button.onclick = bind(() => exportFile(button.dataset.format));
  });
}
const kindLabels = {sound: "kindSound", clone: "kindClone"};

function drawAppUpdate() {
  if (!appUpdateState) return;
  const {version, supported, status, latestVersion, percent = 0, error} = appUpdateState;
  const check = $("app-update-check"), install = $("app-update-install"), progress = $("app-update-progress");
  const busy = ["checking", "downloading", "restarting"].includes(status);
  $("app-update-section").hidden = false;
  $("app-update-version").textContent = t("updateVersion", version);
  check.disabled = busy || !supported;
  install.hidden = !supported || !latestVersion || !["available", "error", "downloading", "restarting"].includes(status);
  install.disabled = busy;
  progress.hidden = status !== "downloading";
  progress.value = percent;
  const labels = {checking: "updateChecking", current: "updateCurrent", available: "updateAvailable",
    downloading: "updateProgress", restarting: "updateRestarting", error: error || "updateInstallFailed"};
  const message = supported ? labels[status] || "updateGithub" : "updateUnavailable";
  $("app-update-status").textContent = t(message, status === "downloading" ? percent : latestVersion);
}

function wireAppUpdate() {
  const bridge = window.studioUpdates;
  if (!bridge) return;
  const show = state => { appUpdateState = state; drawAppUpdate(); };
  bridge.onState(show);
  bind(async () => show(await bridge.getState()))();
  $("app-update-check").onclick = bind(async () => show(await bridge.check()));
  $("app-update-install").onclick = bind(async () => show(await bridge.downloadAndRestart()));
}

function drawModelCatalog() {
  const kind = $("audio-kind").value;
  const verified = provider?.verified && !providerTesting && !providerError &&
    $("cloud-base-url").value.trim() === provider.baseUrl && !$("cloud-api-key").value;
  const listedModels = audioModels.filter(model => Object.hasOwn(kindLabels, model.kind));
  const visibleModels = listedModels.filter(model => !kind || model.kind === kind);
  const rows = visibleModels.map(model => {
    const row = node("div", "audio-model");
    const meta = node("span", "model-meta");
    meta.append(node("span", "tag", t(kindLabels[model.kind])));
    if (verified && model.available) {
      const dot = node("span", "model-ready");
      dot.setAttribute("role", "img");
      labelControl(dot, t("modelAvailable"));
      meta.append(dot);
    }
    row.append(node("code", "", model.id), meta);
    return row;
  });
  if (provider && !rows.length) rows.push(node("p", "subtle", t("noListedModels")));
  $("audio-models").replaceChildren(...rows);
  $("cloud-status").textContent = providerTesting ? t("cloudTesting") : localizeError(providerError) ||
    (verified ? t("cloudTestPassed", listedModels.filter(model => model.available).length) : t("cloudUntested"));
}

function drawModelPlacement() {
  if (!modelPlacement) return;
  const {configured, files, selected} = modelPlacement;
  $("model-folder").value = $("model-folder").title = selected || configured || "";
  $("choose-model-folder").disabled = pickingModelFolder;
  $("model-files").replaceChildren(...files.map(name => node("li", "", name)));
  const status = $("model-folder-status");
  status.textContent = missingModelFiles.length ? t("modelFolderRejected", missingModelFiles.join(", ")) :
    configured && !selected ? t("modelFolderIncomplete") : "";
  status.hidden = !status.textContent;
}

async function chooseModelFolder() {
  if (pickingModelFolder) return;
  pickingModelFolder = true;
  missingModelFiles = [];
  drawModelPlacement();
  try {
    let request = {language: locale};
    if (window.studioModelFolder) {
      const current = modelPlacement.selected || modelPlacement.configured || "";
      const directory = await window.studioModelFolder.choose(current, locale);
      if (!directory) return;
      request = {directory};
    }
    const result = await api("/api/models/directory", "POST", request);
    if (result.modelPlacement) {
      modelPlacement = result.modelPlacement;
      notice(t("modelFolderSaved"));
    } else if (result.missing) {
      missingModelFiles = result.missing;
    }
  } finally {
    pickingModelFolder = false;
    drawModelPlacement();
    drawEngine();
  }
}

function applyModels(result, syncForm = false) {
  modelPlacement = result.modelPlacement;
  drawModelPlacement();
  audioModels = result.catalog;
  provider = result.provider;
  const select = $("render-model"), previous = renderModel();
  select.replaceChildren(option("local", t("localModel")));
  $("render-model").options[0].dataset.t = "localModel";
  select.append(...audioModels.filter(model => model.renderable).map(model => option(model.id, model.id)));
  select.value = [...select.options].some(value => value.value === previous) ? previous : "local";
  if (syncForm) {
    $("cloud-base-url").value = provider.baseUrl;
    $("cloud-api-key").value = "";
    $("cloud-api-key").dataset.placeholder = provider.keyAvailable ? "cloudKeyStored" : "cloudKeyPlaceholder";
    $("cloud-api-key").placeholder = t($("cloud-api-key").dataset.placeholder);
    $("test-cloud").disabled = false;
  }
  applyEngine(result.local);
  drawModelCatalog();
  if (project) { meta(); settings(); }
}

async function loadModels() {
  const started = providerTest;
  const result = await api("/api/models");
  if (!providerTesting && started === providerTest) applyModels(result, true);
}

async function testProvider() {
  const button = $("test-cloud"), base = $("cloud-base-url"), key = $("cloud-api-key");
  if (button.disabled) return;
  providerTest++;
  providerTesting = button.disabled = base.readOnly = key.readOnly = true;
  providerError = "";
  drawModelCatalog();
  try {
    const result = await api("/api/models/test", "POST", {baseUrl: base.value.trim(), apiKey: key.value});
    applyModels(result, true);
  } catch (error) {
    providerError = error.message;
  } finally {
    providerTesting = button.disabled = base.readOnly = key.readOnly = false;
    drawModelCatalog();
  }
}

async function switchModel(action) {
  if (engineAction) return;
  engineAction = true;
  drawEngine();
  try {
    const result = await api("/api/models/local", "POST", {action});
    applyModels(result);
  } finally {
    engineAction = false;
    await health();
  }
}

function drawEngine() {
  $("engine-copy").textContent = t(engineState);
  $("engine").classList.toggle("ready", engineReady);
  $("engine").title = engineName;
  $("settings-engine-copy").textContent = t(localService.error || engineState);
  const engineHelp = $("settings-engine-help");
  engineHelp.hidden = localService.error !== "enginePortInUse";
  engineHelp.textContent = engineHelp.hidden ? "" : t("enginePortInUseHelp");
  $("settings-engine").classList.toggle("ready", engineReady);
  $("settings-engine-name").textContent = engineName;
  $("start-engine").disabled = engineAction || localService.busy || !modelPlacement?.selected || !["stopped", "error"].includes(localService.state);
  const inUse = localService.inUse || running() && (!job.model || job.model === "local");
  $("stop-engine").disabled = engineAction || localService.busy || inUse || !["ready", "loading"].includes(localService.state);
  $("stop-engine").title = inUse ? t("engineInUse") : "";
}

function applyEngine(value) {
  const wasReady = engineReady;
  localService = value;
  engineReady = localService.state === "ready";
  engineState = {ready: "ready", stopped: "engineStopped", loading: "engineLoading", stopping: "engineStopping",
    error: localService.error || "engineStartFailed"}[localService.state] || "offline";
  drawEngine();
  if (project && wasReady !== engineReady) { meta(); settings(); }
}

async function health() {
  clearTimeout(healthTimer);
  try {
    const result = await api("/api/health");
    engineName = result.engine;
    applyEngine(result.service || {state: result.available ? "ready" : "stopped"});
  } catch {
    applyEngine({state: "offline", busy: true});
  }
  healthTimer = setTimeout(health, engineReady && activePanel !== "settings" ? 12000 : 2200);
}

translateStatic();
$("language").value = $("settings-language").value = locale;
bind(async () => {
  await health();
  let list = await projects();
  if (!list.length) {
    await api("/api/projects", "POST", {title: t("defaultProject")});
    list = await projects();
  }
  wire();
  const last = localStorage.getItem("voice-studio-last");
  await openProject(list.find(x => x.id === last)?.id || list[0].id);
  openPanelFromLocation();
  if (activePanel !== "settings") bind(loadModels)();
  if (activePanel !== "library") bind(loadLibrary)();
})();
