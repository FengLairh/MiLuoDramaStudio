"use strict";

const tagKinds = {emotion: "tagEmotion", delivery: "tagDelivery", emphasis: "tagEmphasis", pause: "tagPause"};
let composition, tagTarget, importDraft = "";
const agentNames = {codex: "Codex", workbuddy: "WorkBuddy / CodeBuddy", deepseek: "DeepSeek"};
let connections, connecting = false, connectionError = "", connectionStatus = "", agentLoadSequence = 0;

function currentAgent() {
  // Retain the previous per-browser preference until the first workspace connection is saved.
  return connections?.active || (localStorage.getItem("miluodrama-dialogue-agent") === "workbuddy" ? "workbuddy" : "codex");
}

function drawAgentSettings() {
  const selected = $("settings-agent").value, profile = connections?.profiles[selected];
  const auth = $("agent-auth"), isDeepSeek = selected === "deepseek";
  auth.options[0].disabled = isDeepSeek;
  if (isDeepSeek) auth.value = "key";
  const withKey = auth.value === "key";
  const matches = profile && profile.auth === $("agent-auth").value && profile.model === $("agent-model").value.trim() && !$("agent-key").value;
  const verified = Boolean(matches && !connecting && !connectionError);
  $("agent-fields").disabled = !connections || connecting;
  $("active-agent").textContent = $("dialogue-agent").textContent = t("activeAgent", agentNames[currentAgent()]);
  $("agent-key-field").hidden = !withKey;
  $("workbuddy-login").hidden = selected !== "workbuddy" || withKey;
  $("deepseek-keys").hidden = !isDeepSeek;
  $("agent-model").placeholder = t(isDeepSeek ? "deepseekModelDefault" : "agentModelDefault");
  $("agent-key").placeholder = t(profile?.auth === "key" ? "savedAgentKey" : "enterAgentKey");
  $("agent-auth-help").textContent = t(isDeepSeek ? "deepseekAuthHelp" : withKey ? "agentKeyHelp" : selected === "codex" ? "codexAuthHelp" : "buddyAuthHelp");
  const status = $("agent-status");
  status.classList.toggle("verified", verified);
  status.textContent = connectionError ? localizeError(connectionError) : connecting ? t("agentTestPending") :
    connectionStatus ? t(connectionStatus) :
    verified ? t("agentLastTest", new Date(profile.testedAt).toLocaleString(locale)) : t("agentNotTested");
}

function fillAgentProfile() {
  const profile = connections?.profiles[$("settings-agent").value];
  $("agent-auth").value = profile?.auth || "local";
  $("agent-model").value = profile?.model || "";
  $("agent-key").value = connectionError = connectionStatus = "";
  drawAgentSettings();
}

async function openWorkBuddyLogin() {
  const button = $("workbuddy-login");
  if (button.disabled) return;
  button.disabled = true;
  try {
    await api("/api/agents/workbuddy/login", "POST", {});
    connectionError = "";
    connectionStatus = "buddyTerminalOpened";
  } catch (error) {
    connectionError = error.message;
  } finally {
    button.disabled = false;
    drawAgentSettings();
  }
}

async function loadAgentConnections(syncForm = false) {
  if (connecting) return;
  const sequence = ++agentLoadSequence;
  try {
    const result = await api("/api/agents");
    if (sequence !== agentLoadSequence || connecting) return;
    const first = !connections;
    connections = result;
    if (first || syncForm) {
      $("settings-agent").value = currentAgent();
      fillAgentProfile();
    } else drawAgentSettings();
  } catch (error) {
    if (sequence === agentLoadSequence) { connectionError = error.message; drawAgentSettings(); }
  }
}

async function testAgentConnection() {
  if (connecting || !connections) return;
  ++agentLoadSequence;
  connecting = true;
  connectionError = connectionStatus = "";
  drawAgentSettings();
  try {
    connections = await api("/api/agents/test", "POST", {provider: $("settings-agent").value, auth: $("agent-auth").value,
      model: $("agent-model").value.trim(), apiKey: $("agent-auth").value === "key" ? $("agent-key").value : ""});
    fillAgentProfile();
  } catch (error) {
    connectionError = error.message;
  } finally {
    connecting = false;
    drawAgentSettings();
  }
}

function paintDialogue(element, text, tags = []) {
  const content = document.createDocumentFragment();
  let at = 0;
  for (const tag of tags) {
    content.append(text.slice(at, tag.start));
    const mark = node("mark", "cue-" + tag.kind, text.slice(tag.start, tag.end));
    mark.title = tag.label;
    content.append(mark);
    at = tag.end;
  }
  content.append(text.slice(at));
  element.replaceChildren(content);
}

function shiftDialogueTags(tags, before, after, selection) {
  if (!tags?.length || before === after) return tags || [];
  let start = 0, oldEnd = before.length, newEnd = after.length;
  // Respect the actual cursor in repeated words when the edit is a normal replacement.
  if (selection && after.startsWith(before.slice(0, selection[0])) && after.endsWith(before.slice(selection[1])) &&
      after.length >= selection[0] + before.length - selection[1]) {
    start = selection[0]; oldEnd = selection[1];
  } else {
    while (start < oldEnd && start < newEnd && before[start] === after[start]) start++;
    while (oldEnd > start && newEnd > start && before[oldEnd - 1] === after[newEnd - 1]) { oldEnd--; newEnd--; }
  }
  const delta = after.length - before.length;
  const shifted = [];
  for (const tag of tags) {
    if (tag.end <= start) shifted.push(tag);
    else if (tag.start >= oldEnd) shifted.push({...tag, start: tag.start + delta, end: tag.end + delta});
    else if (tag.start <= start && tag.end >= oldEnd && tag.end + delta > tag.start)
      shifted.push({...tag, end: tag.end + delta});
  }
  return shifted;
}

function lineEditor(item, input) {
  const wrapper = node("div", "annotated-input"), mirror = node("div", "cue-mirror");
  mirror.setAttribute("aria-hidden", "true");
  const sync = () => { mirror.scrollTop = input.scrollTop; mirror.scrollLeft = input.scrollLeft; };
  function paint() {
    paintDialogue(mirror, input.value + "\n", item.tags);
    sync();
  }
  let selection;
  input.addEventListener("beforeinput", event => {
    let a = input.selectionStart, b = input.selectionEnd;
    if (a === b && event.inputType === "deleteContentBackward") a = Math.max(0, a - 1);
    if (a === b && event.inputType === "deleteContentForward") b = Math.min(input.value.length, b + 1);
    selection = [a, b];
  });
  input.addEventListener("input", () => {
    item.tags = shiftDialogueTags(item.tags, item.text, input.value, selection);
    selection = null;
    paint();
  });
  input.addEventListener("scroll", sync);
  wrapper.append(mirror, input);
  paint();
  return wrapper;
}

function openTag(item, input) {
  select(item.id);
  let start = input.selectionStart, end = input.selectionEnd;
  const tags = item.tags || [];
  const touched = tags.filter(tag => start === end ? tag.start <= start && start < tag.end : tag.start < end && tag.end > start);
  if (touched.length > 1) return notice(t("oneTagAtATime"), true);
  const existing = touched[0];
  if (start === end) {
    if (!existing) { input.focus(); return notice(t("selectWords"), true); }
    ({start, end} = existing);
  }
  tagTarget = {item, start, end, existing};
  $("tag-quote").textContent = item.text.slice(start, end);
  $("tag-kind").value = existing?.kind || "emotion";
  $("tag-label").value = existing?.label || "";
  $("remove-tag").hidden = !existing;
  $("tag-dialog").showModal();
}

function saveTag(remove) {
  const {item, start, end, existing} = tagTarget;
  const tags = (item.tags || []).filter(tag => tag !== existing);
  if (!remove) {
    const kind = $("tag-kind").value;
    if (tags.length >= 128) return notice(t("tagLimit"), true);
    tags.push({start, end, kind, label: $("tag-label").value.trim() || t(tagKinds[kind])});
  }
  item.tags = tags.sort((a, b) => a.start - b.start);
  $("tag-dialog").close();
  edit();
  $("lines").querySelector('[data-line="' + item.id + '"] textarea')?.focus();
}

function parseDialogue(text) {
  const entries = [];
  for (const raw of text.split(/\r?\n/)) {
    const part = raw.trim();
    if (!part) continue;
    const match = /^([^：:\n]{1,40})\s*[:：]\s*(.*)$/.exec(part);
    if (match) entries.push({speaker: match[1].trim(), text: match[2], tags: []});
    else if (entries.length) entries.at(-1).text += "\n" + part;
    else entries.push({speaker: "", text: part, tags: []});
  }
  return entries;
}

function appendDialogue(entries) {
  if (chapter().lines.length + entries.length > 800) throw new Error(t("lineLimit"));
  const roles = [...project.speakers];
  function addRole(name) {
    if (roles.length >= 16) throw new Error(t("roleLimit"));
    const role = {id: uid(), name, color: colors[roles.length % colors.length], language: "zh", reference: null, transcript: ""};
    roles.push(role);
    return role;
  }
  const lines = entries.map(entry => {
    if (entry.text.length > 2000) throw new Error(t("lineTooLong"));
    const name = entry.speaker;
    const indexed = /^S(1[0-5]|[0-9])$/i.exec(name);
    let role;
    if (indexed) {
      const index = Number(indexed[1]);
      while (roles.length <= index) addRole(t("numberedRole", roles.length + 1));
      role = roles[index];
    } else if (name) {
      role = roles.find(s => s.name === name);
      const index = ["甲", "乙", "丙", "丁"].indexOf(name);
      if (!role && index >= 0) {
        while (roles.length <= index) addRole("甲乙丙丁"[roles.length]);
        role = roles[index];
      }
      role ||= addRole(name);
    }
    return {...newLine(entry.text, (role || roles[0]).id), tags: entry.tags};
  });
  project.speakers = roles;
  chapter().lines.push(...lines);
  selected = lines[0]?.id;
}

function showComposer(item = null) {
  composition = {project: project.id, chapter: chapter().id, item, sequence: 0, proposal: null, busy: false};
  $("import-title").textContent = t(item ? "lineWorkshop" : "importScript");
  $("source-label").textContent = t(item ? "inputLine" : "scriptSource");
  $("script-file-row").hidden = !!item;
  $("revision-field").hidden = !item;
  $("revision-note").value = "";
  $("import-text").maxLength = item ? 2000 : 48000;
  $("import-text").value = item ? item.text : importDraft;
  $("script-file").value = "";
  $("file-caption").textContent = "TXT · MD · DOCX";
  drawAgentSettings();
  void loadAgentConnections();
  resetProposal();
  $("import-dialog").showModal();
}

function resetProposal() {
  if (!composition) return;
  composition.sequence++;
  composition.proposal = null;
  composition.busy = false;
  $("analysis-preview").hidden = true;
  $("analysis-status").textContent = t("analysisRouting");
  $("do-import").textContent = t(composition.item ? "saveLine" : "directImport");
  $("do-import").disabled = $("analyze-dialogue").disabled = false;
}

async function readScriptFile(file) {
  if (!file) return;
  resetProposal();
  const context = composition, generation = context.sequence;
  try {
    if (file.size > 8000000) throw new Error(t("scriptFileSize"));
    const ext = file.name.split(".").at(-1).toLowerCase();
    let text;
    if (ext === "docx") text = (await api("/api/dialogue/docx", "POST", file, true)).text;
    else {
      if (!["md", "txt"].includes(ext)) throw new Error(t("scriptFileInvalid"));
      const bytes = new Uint8Array(await file.arrayBuffer());
      const encoding = bytes[0] === 255 && bytes[1] === 254 ? "utf-16le" :
        bytes[0] === 254 && bytes[1] === 255 ? "utf-16be" : "utf-8";
      try { text = new TextDecoder(encoding, {fatal: true}).decode(bytes); }
      catch { text = new TextDecoder("gb18030").decode(bytes); }
    }
    if (text.length > 48000) throw new Error(t("scriptTooLong"));
    if (composition !== context || generation !== context.sequence) return;
    $("import-text").value = text;
    $("file-caption").textContent = file.name;
  } catch (error) {
    if (composition === context && generation === context.sequence) $("analysis-status").textContent = localizeError(error.message);
  }
}

async function analyzeDialogue() {
  const c = composition, text = $("import-text").value;
  if (!text.trim()) { $("analysis-status").textContent = t("pasteFirst"); return; }
  if (c.busy) return;
  resetProposal();
  const generation = c.sequence;
  c.busy = true;
  $("analyze-dialogue").disabled = true;
  $("analysis-status").textContent = t("agentThinking", agentNames[currentAgent()]);
  try {
    const {lines} = await api("/api/dialogue/analyze", "POST", {
      mode: c.item ? "line" : "import", text, speaker: c.item ? voice(c.item.speaker).name : "",
      provider: currentAgent(), language: locale, instruction: c.item ? $("revision-note").value : "",
    });
    if (composition !== c || c.sequence !== generation) return;
    c.proposal = lines;
    $("analysis-lines").replaceChildren(...lines.map(entry => {
      const row = node("div", "proposal-line"), words = node("span");
      paintDialogue(words, entry.text, entry.tags);
      row.append(node("strong", "", entry.speaker || t("currentRole")), words);
      return row;
    }));
    $("analysis-preview").hidden = false;
    $("analysis-status").textContent = t("reviewAnalysis", lines.length);
    $("do-import").textContent = t(c.item ? "applyLine" : "importAnalyzed");
  } catch (error) {
    if (composition === c && c.sequence === generation) $("analysis-status").textContent = localizeError(error.message);
  } finally {
    if (composition === c && c.sequence === generation) { c.busy = false; $("analyze-dialogue").disabled = false; }
  }
}

function applyComposition() {
  const c = composition, raw = $("import-text").value;
  if (!raw.trim()) { $("analysis-status").textContent = t("pasteFirst"); return; }
  if (c.project !== project.id || c.chapter !== chapter().id) return;
  try {
    if (c.item) {
      const item = c.item, next = c.proposal?.[0];
      const text = next?.text ?? raw;
      item.tags = next ? next.tags : shiftDialogueTags(item.tags, item.text, text);
      if (item.text !== text) delete project.clips[item.id];
      item.text = text;
      selected = item.id;
    } else {
      appendDialogue(c.proposal || parseDialogue(raw));
      importDraft = "";
    }
    c.applied = true;
    $("import-dialog").close();
    edit();
    navigatePanel("script", $("open-import"));
  } catch (error) { $("analysis-status").textContent = error.message; }
}

function wireDialogue() {
  $("open-import").onclick = $("script-import").onclick = () => showComposer();
  $("pick-script").onclick = () => $("script-file").click();
  $("script-file").onchange = () => readScriptFile($("script-file").files[0]);
  $("analyze-dialogue").onclick = bind(analyzeDialogue);
  $("settings-agent").onchange = fillAgentProfile;
  $("agent-auth").onchange = () => { $("agent-key").value = connectionError = connectionStatus = ""; drawAgentSettings(); };
  $("agent-model").oninput = $("agent-key").oninput = () => { connectionError = connectionStatus = ""; drawAgentSettings(); };
  $("workbuddy-login").onclick = () => { void openWorkBuddyLogin(); };
  $("agent-settings").onsubmit = event => { event.preventDefault(); void testAgentConnection(); };
  void loadAgentConnections(true);
  $("import-text").oninput = $("revision-note").oninput = $("use-original").onclick = resetProposal;
  $("import-dialog").addEventListener("close", () => {
    // A close event can arrive after the dialog was reopened for a different line.
    if ($("import-dialog").open) return;
    if (composition && !composition.item && !composition.applied) importDraft = $("import-text").value;
    composition = null;
  });
  submit("import-dialog", applyComposition);
  submit("tag-dialog", () => saveTag(false));
  $("remove-tag").onclick = () => saveTag(true);
}
