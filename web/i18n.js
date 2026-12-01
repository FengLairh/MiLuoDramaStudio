"use strict";

const strings = {
  navigation: ["工作台导航", "Studio navigation"],
  studio: ["工作台", "Studio"], library: ["声音库", "Voice library"],
  script: ["章节台词", "Chapter script"], cast: ["角色音色", "Cast"],
  language: ["界面语言", "Interface language"],
  studioSettings: ["设置", "Settings"], localEngine: ["本地配音引擎", "Local voice engine"],
  modelLocation: ["模型放置位置", "Model placement"], modelFolder: ["模型目录", "Model folder"],
  modelLocationHelp: ["把下面两个 GGUF 文件放入同一个目录后启动模型。", "Place both GGUF files in the same folder, then start the model."],
  modelLoadFrom: ["下次启动将读取 {0}", "The next start will load from {0}"],
  modelLocationMissing: ["等待两个模型文件齐全。", "Waiting for both model files."],
  localModel: ["本地 · Drama 3", "Local · Drama 3"], renderModel: ["配音模型", "Dubbing model"],
  startEngine: ["启动模型", "Start model"], stopEngine: ["停止并卸载", "Stop and unload"],
  engineStopped: ["已停止", "Stopped"], engineLoading: ["加载中", "Loading"], engineStopping: ["正在卸载", "Unloading"],
  engineStartFailed: ["启动失败，请查看本地引擎日志", "Start failed. Check the local engine log"],
  engineStopFailed: ["卸载失败，请检查模型进程", "Unload failed. Check the model process"],
  engineInUse: ["本地配音正在运行，完成后可卸载。", "Wait for local dubbing to finish before unloading."],
  cloudProvider: ["第三方音频 · OpenAPI", "Third-party audio · OpenAPI"], cloudBaseUrl: ["Base URL", "Base URL"],
  cloudKeyPlaceholder: ["输入服务商 API Key", "Enter the provider API key"],
  cloudKeyStored: ["已检测到密钥，可留空复测", "Key detected. Leave blank to retest"],
  testConnection: ["测试连接", "Test connection"], cloudTesting: ["正在测试连接…", "Testing connection…"],
  cloudUntested: ["等待测试连接", "Connection awaiting a test"],
  cloudTestPassed: ["连接成功 · {0} 个可用音效或克隆模型", "Connected · {0} sound or cloning models available"],
  modelAvailable: ["可用", "Available"],
  audioModels: ["音效与克隆模型", "Sound and cloning models"], allAudioModels: ["全部类型", "All types"],
  kindSound: ["生成音效", "Sound generation"], kindClone: ["声音克隆", "Voice cloning"],
  noListedModels: ["这个分类暂无模型。", "No models in this category."],
  apiVoiceId: ["第三方音色 ID", "Third-party voice ID"], apiVoiceDefault: ["{0} · 默认 {1}", "{0} · Default {1}"],
  apiVoiceRequired: ["{0} · 需要填写音色 ID", "{0} · Voice ID required"],
  checking: ["检查引擎", "Checking engine"], ready: ["引擎就绪", "Engine ready"],
  waiting: ["等待引擎", "Waiting for engine"], offline: ["工作台连接中断", "Studio connection lost"],
  switchProject: ["切换项目", "Switch project"], newProject: ["新建项目", "New project"],
  projectSettings: ["重命名项目", "Rename project"], newProjectTitle: ["新建配音项目", "New dubbing project"],
  defaultProject: ["我的配音项目", "My dubbing project"],
  chapterSettings: ["重命名章节", "Rename chapter"], addChapter: ["添加章节", "Add chapter"],
  deleteChapter: ["删除章节", "Delete chapter"], deleteChapterNamed: ["删除章节「{0}」", "Delete chapter {0}"],
  deleteChapterDetail: ["删除「{0}」及本章台词？此操作无法撤销。", "Delete {0} and its dialogue? This cannot be undone."],
  chapterDeleted: ["已删除章节「{0}」。", "Deleted chapter {0}."],
  keepChapter: ["项目至少要保留一章。", "Keep at least one chapter in the project."],
  deleteAfterRender: ["当前项目正在生成配音，请完成或停止后再删除章节。", "Finish or stop the current render before deleting a chapter."],
  chapters: ["章节队列", "Chapter queue"], chapterName: ["第 {0} 章", "Chapter {0}"],
  chapterCount: ["{0} 句台词", "{0} lines"], chapterCountOne: ["1 句台词", "1 line"],
  chapterMeta: ["{0} · {1} 段已生成 · {2}", "{0} · {1} rendered · {2}"],
  saved: ["已保存", "Saved"], saving: ["保存中", "Saving"],
  importScript: ["导入台词", "Import script"], generateChapter: ["生成本章", "Render chapter"],
  lineSettings: ["台词参数", "Line settings"], emptySettings: ["从章节台词选择一句，调整角色、语速与停顿。", "Select a line to adjust its role, speed and pause."],
  currentRole: ["当前角色", "Current role"], speed: ["语速", "Speed"], gap: ["段后停顿（毫秒）", "Pause after (ms)"],
  generateLine: ["生成这一句", "Render line"], regenerateLine: ["重生成这一句", "Render again"],
  wordless: ["空白台词", "Empty line"], pendingLine: ["待生成", "Pending"],
  inputLine: ["输入台词", "Enter dialogue"], lineLabel: ["第 {0} 句，{1}", "Line {0}, {1}"],
  playLine: ["试听第 {0} 句", "Play line {0}"], selectLine: ["设置第 {0} 句", "Select line {0}"],
  addFirstLine: ["添加第一句台词，或导入带角色标签的脚本。", "Add your first line or import a script with speaker tags."],
  addLine: ["添加台词", "Add line"], moveUp: ["上移台词", "Move line up"], moveDown: ["下移台词", "Move line down"],
  removeLine: ["移除台词", "Remove line"], pauseHint: ["用 [pause:0.4] 在句内插入 0.4 秒停顿。", "Use [pause:0.4] to insert a 0.4-second pause."],
  queued: ["排队中", "Queued"], running: ["生成中", "Rendering"], stopping: ["正在停止", "Stopping"],
  failed: ["生成失败", "Render failed"], done: ["已完成", "Complete"], stop: ["停止", "Stop"],
  jobProgress: ["生成进度", "Render progress"], rendered: ["已完成 {0} / {1} 句", "Rendered {0} of {1} lines"],
  jobFinished: ["已完成 {0} 句。", "Rendered {0} lines."],
  importHelp: ["支持每行一个 S0:、S1:、甲：或乙：标签。没有标签的换行会接在上一句后面。", "Start each line with S0:, S1:, 甲： or 乙：. Untagged lines continue the preceding entry."],
  importExample: ["S0: 各位朋友，大家好！\nS1: 大家好。", "S0: Welcome, everyone!\nS1: Thanks for joining us."],
  pasteFirst: ["请先粘贴台词。", "Paste the script first."], append: ["追加到本章", "Append to chapter"],
  appended: ["已追加 {0} 句台词。", "Added {0} lines."], lineLimit: ["本章最多 800 句。", "A chapter can have up to 800 lines."],
  roleLimit: ["项目最多支持 16 个角色。", "A project can have up to 16 roles."], chapterLimit: ["项目最多支持 100 章。", "A project can have up to 100 chapters."],
  role: ["角色", "Role"], addRole: ["添加角色", "Add role"], roleName: ["角色名", "Role name"],
  numberedRole: ["角色 {0}", "Role {0}"], unnamedRole: ["未命名角色", "Unnamed role"],
  editRole: ["设置 {0} 的音色", "Voice settings for {0}"], referenceAudio: ["参考音频", "Reference audio"],
  referenceText: ["参考音频原文", "Reference transcript"], referenceHint: ["填参考录音实际说出的文字", "Enter the words spoken in the recording"],
  missingReference: ["尚未上传参考音频", "No reference audio yet"], setReference: ["设置参考音频", "Set reference audio"],
  saveVoice: ["保存音色", "Save voice"], savedVoice: ["角色音色已保存。", "Cast voice saved."],
  tags: ["标签", "Tags"], tagExample: ["用逗号分隔，例如旁白，温暖", "Comma-separated, e.g. narration, warm"],
  pickVoice: ["从声音库选择", "Choose from library"], importVoice: ["导入音色", "Import voice"],
  importLocalVoice: ["导入本地音色", "Import local voice"], addedVoice: ["已添加到声音库。", "Added to the voice library."],
  bindTitle: ["绑定到配音角色", "Assign to cast"], bindVoice: ["绑定音色", "Assign voice"],
  bindSummary: ["将「{0}」应用到 {1} 中的角色。", "Assign {0} to a role in {1}."],
  bindSampleHelp: ["使用选中的试听作参考。请核对录音原文。", "Use the selected preview as the reference. Check its transcript."],
  bindUploadHelp: ["上传该音色 0.5–30 秒的参考录音，并填写录音原文。", "Upload a 0.5–30 second reference for this voice and enter its transcript."],
  bindReplaceSample: ["更换参考录音（可选）", "Replace the reference audio (optional)"],
  bindMissingTranscript: ["请填写这段参考录音的原文。", "Enter the transcript of this reference recording."],
  bindMissingAudio: ["请上传该音色的参考录音。", "Upload a reference recording for this voice."],
  voiceApplied: ["已将音色应用到 {0}。", "Voice assigned to {0}."],
  close: ["关闭", "Close"], cancel: ["取消", "Cancel"], name: ["名称", "Name"], save: ["保存", "Save"],
  search: ["搜索声音", "Search voices"], searchHint: ["搜索名称、标签或语言", "Search by name, tag or language"],
  category: ["按分类筛选", "Filter by category"], allCategories: ["全部分类", "All categories"],
  ownVoices: ["我的音色", "My voices"], fishArchive: ["Fish 本地试听", "Fish local previews"],
  trending: ["热门推荐", "Trending"], popular: ["热门声音", "Popular"], defaults: ["默认语音", "Default voices"],
  voices: ["音色浏览", "Browse voices"], voiceCount: ["{0} 个音色", "{0} voices"], voiceCountOne: ["1 个音色", "1 voice"],
  librarySummary: ["{0} 个我的音色 · {1} 个 Fish 本地条目 · {2} 个原站条目", "{0} personal voices · {1} local Fish entries · {2} source entries"],
  pagination: ["音色分页", "Voice pages"], previous: ["上一页", "Previous"], next: ["下一页", "Next"],
  pageNumber: ["第 {0} / {1} 页", "Page {0} of {1}"], noVoices: ["没有匹配的音色。", "No matching voices."],
  voicePreviews: ["音色快听", "Voice previews"], browseLibrary: ["浏览声音库", "Browse library"],
  loadingVoices: ["正在加载音色…", "Loading voices…"], noPreviews: ["导入音色后，可在这里快速试听。", "Import a voice to preview it here."],
  libraryLoadError: ["声音库暂时无法加载。", "The voice library could not be loaded."],
  localVoice: ["本地音色", "Local voice"], seconds: ["{0} 秒", "{0} s"], sampleCount: ["{0} 段试听", "{0} samples"],
  sampleCountOne: ["1 段试听", "1 sample"],
  noSamples: ["暂无本地试听", "No local samples"], previewReference: ["试听参考", "Play reference"],
  useInStudio: ["用于配音", "Use in studio"], preview: ["试听", "Preview"],
  previewVoice: ["试听 {0}", "Preview {0}"], sampleFor: ["{0} 的试听样本", "Samples for {0}"],
  sampleNumber: ["样本 {0}", "Sample {0}"], openSource: ["打开原站", "Open source"],
  transport: ["播放和导出", "Playback and export"], seek: ["跳转播放位置", "Seek playback"],
  play: ["播放", "Play"], pause: ["暂停", "Pause"], nextClip: ["下一段", "Next clip"], mute: ["静音", "Mute"], unmute: ["取消静音", "Unmute"],
  chapterPreview: ["本章试听", "Chapter playback"], chooseLine: ["生成台词后可播放和拖动时间线", "Render dialogue to play and scrub the timeline"],
  previewVoiceTitle: ["音色试听", "Voice playback"], chooseVoice: ["选择有试听的音色", "Choose a voice with a sample"],
  export: ["导出", "Export"], exportScope: ["导出范围", "Export scope"],
  currentChapter: ["当前章节", "Current chapter"], wholeProject: ["整个项目", "Whole project"], exportTitle: ["导出配音", "Export dialogue"],
  exportWav: ["混合对白 WAV", "Mixed dialogue WAV"], exportZip: ["角色分轨与时间码 ZIP", "Cast stems and timecodes ZIP"],
  exportSrt: ["对白字幕 SRT", "Dialogue subtitles SRT"], exportFailed: ["导出失败", "Export failed"],
  playbackFailed: ["音频无法播放。", "The audio could not be played."],
  apiFailed: ["本地请求失败", "Local request failed"],
};

let locale = localStorage.getItem("miluodrama-language") === "en" ? "en" : "zh-CN";
function t(key, ...values) {
  return strings[key]?.[locale === "en" ? 1 : 0].replace(/\{(\d+)\}/g, (_, index) => values[index] ?? "") ?? key;
}
function countText(key, count) {
  return t(count === 1 ? `${key}One` : key, count);
}

function translateStatic() {
  document.documentElement.lang = locale;
  document.querySelectorAll("[data-t]").forEach(element => { element.textContent = t(element.dataset.t); });
  for (const [key, attribute] of [["aria", "aria-label"], ["title", "title"], ["placeholder", "placeholder"]]) {
    document.querySelectorAll(`[data-${key}]`).forEach(element => element.setAttribute(attribute, t(element.dataset[key])));
  }
}

const groupKeys = {"我的音色": "ownVoices", "Fish 本地试听": "fishArchive", "热门推荐": "trending", "热门声音": "popular", "默认语音": "defaults"};
const messages = {
  "找不到这个项目。": "This project could not be found.",
  "此项目已在另一个窗口更新，刷新后再编辑。": "Another window updated this project. Reload before editing.",
  "请先上传可用的参考音频。": "Upload a usable reference recording first.",
  "请填写参考录音里实际说出的文字。": "Enter the words spoken in the reference recording.",
  "参考音频需在 0.5–30 秒之间，建议使用清晰的 5–15 秒单人录音。": "Reference audio must be 0.5–30 seconds. A clear 5–15 second single-speaker recording works best.",
  "参考音频无法解码。": "The reference audio could not be decoded.",
  "请上传小于 48 MB 的音频。": "Choose an audio file smaller than 48 MB.",
  "请选择 WAV、MP3、FLAC、M4A 或 OGG 音频。": "Choose a WAV, MP3, FLAC, M4A or OGG file.",
  "参考音频已找不到，请重新上传。": "The reference audio is missing. Upload it again.",
  "请先输入台词。": "Enter dialogue first.",
  "配音队列正在运行，请等待或停止。": "A render is active. Wait for it to finish or stop it.",
  "本机 Drama 3 仍在加载，或推理服务未启动。": "Drama 3 is loading or the local engine is offline.",
  "请先生成当前导出范围内的全部台词。": "Render every line in the export range first.",
  "导出范围没有台词。": "The export range contains no dialogue.",
  "找不到音频文件。": "The audio file could not be found.",
  "找不到这项试听资源。": "The preview could not be found.",
  "本地服务处理失败，请查看服务日志。": "The local request failed. Check the studio logs.",
  "请等待或停止本地配音任务后，再卸载模型。": "Finish or stop the local render before unloading the model.",
  "本地模型正在处理另一个项目。": "The local model is rendering another project.",
  "请在设置中启用第三方服务并配置 API Key 环境变量。": "Enable the provider and configure its API key environment variable in Settings.",
  "API Key 环境变量名无效。": "The API key environment variable name is invalid.",
  "第三方并行数应为 1–4。": "Set third-party parallelism to 1–4.",
  "请输入有效的 Base URL，例如 https://api.seedance.nz/v1。": "Enter a valid Base URL, such as https://api.seedance.nz/v1.",
  "请输入有效的 API Key。": "Enter a valid API key.",
  "请输入 API Key 后测试连接。": "Enter an API key to test the connection.",
  "无法保存 API Key，请检查 Windows 凭据管理器。": "Could not save the API key. Check Windows Credential Manager.",
  "无法连接模型接口，请检查 Base URL 和网络。": "Could not reach the models endpoint. Check the Base URL and network.",
  "连接返回的内容不是有效的 OpenAPI 模型列表。": "The endpoint did not return a valid OpenAPI model list.",
  "请先在设置中测试第三方 API 连接。": "Test the third-party API connection in Settings first.",
  "请选择连接测试已确认的配音模型。": "Choose a dubbing model confirmed by the connection test.",
  "请选择支持配音的模型。": "Choose a dubbing model.",
  "部分台词低于该第三方模型的最短文本长度，请选择支持短句的模型。": "Some lines are too short for the selected model. Choose a model that supports shorter text.",
  "第三方音频提交结果未确认，请先在服务商控制台核对任务。": "The provider response was inconclusive. Check its task console before resubmitting.",
  "第三方音频提交未返回有效任务编号。": "The provider did not return a valid task ID.",
  "下载第三方音频失败。": "Could not download the provider audio.",
};
function localizeError(message) {
  if (locale !== "en" || !message) return message;
  if (messages[message]) return messages[message];
  const connection = message.match(/^测试连接失败，模型接口返回 HTTP (\d+)。$/);
  if (connection) return `The model endpoint returned HTTP ${connection[1]}.`;
  const reference = message.match(/^请为这些角色上传参考音频：(.*)$/);
  if (reference) return `Upload reference audio for ${reference[1]}.`;
  const transcript = message.match(/^请为这些角色填写参考录音原文：(.*)$/);
  if (transcript) return `Enter the reference transcript for ${transcript[1]}.`;
  const apiVoice = message.match(/^请为这些角色填写所选模型的音色 ID：(.*)$/);
  if (apiVoice) return `Enter a voice ID for ${apiVoice[1]} for this model.`;
  return message;
}
