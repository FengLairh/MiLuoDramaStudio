# MiLuoDramaStudio

Windows 上的剧本配音工作台。把剧本拆成角色对白，标出每句的语气和重音，逐句试听，最后导出混音、角色分轨和字幕。界面支持简体中文和 English。

**Windows x64 · v0.1.7**　 [下载安装版](https://github.com/FengLairh/MiLuoDramaStudio/releases/download/v0.1.7/MiLuoDramaStudio-Setup-0.1.7.exe) · [下载单文件便携版](https://github.com/FengLairh/MiLuoDramaStudio/releases/download/v0.1.7/MiLuoDramaStudio-Portable-0.1.7.exe) · [查看最新版本](https://github.com/FengLairh/MiLuoDramaStudio/releases/latest) · [配置本地模型与音色库](#下载模型与音色库)

![MiLuoDramaStudio 0.1.6 工作台，演示项目《雾港来信》打开在第一章，可切换项目和章节、导入剧本、选择配音模型并试听](docs/screenshots/workbench.jpg)

## 从剧本到配音

1. **导入剧本。** 在「项目管理」新建项目，再打开「导入剧本 / 台词」。可粘贴原文或打开 TXT、Markdown、Word（DOCX）文件。已有角色前缀时可以直接导入，例如 `林遥：你听，雾里还有一声汽笛。`；完整剧本可选「自动分析」，先预览提取的角色和对白，再加入当前章。
2. **逐句调整。** 在「章节台词」里直接修改对白，或用「分析与调整」按要求改写。选中文字点「编辑标注」，用四种颜色区分情绪、语气、重音和停顿。表演提示随项目保存，配音时只读正文。要让音频真正停顿 0.4 秒，可在句内输入 `[pause:0.4]`。
3. **配音和导出。** 给角色绑定音色，生成单句或整章后，在时间线上试听。可以导出混合 WAV，也可以按章节或整个项目导出 ZIP，内含混音、同一时间轴上的角色分轨、SRT 字幕和逐句时间码。

![《雾港来信》的章节台词编辑器，林遥和周驰的对白按顺序排列，彩色片段标出表演提示](docs/screenshots/dialogue.jpg)

<details>
<summary>查看剧本导入窗口</summary>

![剧本导入窗口，显示虚构角色的对白、Codex 智能体选择框，以及自动分析和直接导入按钮](docs/screenshots/import.jpg)

</details>

以上为 v0.1.6 Windows 桌面版实际运行截图，使用虚构演示项目《雾港来信》。

## 下载模型与音色库

| 资源 | 下载后如何设置 |
| --- | --- |
| [Drama 3 模型下载](https://pan.quark.cn/s/6335d51abfcd)（提取码 `MDjc`） | 把两份 GGUF 放在同一文件夹。在「设置 → 本地配音引擎 → 选择模型目录」选中该文件夹。首次部署还需安装推理运行时。[模型配置与校验](model/README.md) |
| [音色库 ZIP 下载](https://pan.quark.cn/s/ef15773fed62)（提取码 `YNqY`） | 解压后找到 `voices` 文件夹，把它的完整路径设为 Windows 用户变量 `MILUODRAMA_VOICE_ARCHIVE`。完全退出工作台并重新打开，即可在「声音库」试听。[分步配置](WINDOWS.md#配置本地音色库) |

## 选择配音方式

| 使用场景 | 在哪里设置 |
| --- | --- |
| 用本地 Drama 3 配音 | 文件配置完成后，在「设置 → 本地配音引擎」启动模型。可在本地任务结束后停止并卸载模型。 |
| 用第三方语音服务 | 在「设置 → 第三方音频」填写 Base URL 和 API Key，测试连接后，在工作台选择可用的配音模型。已验证的模型显示绿点，密钥保存在 Windows 凭据管理器中。 |
| 给角色选音色 | 在「声音库」按名称、分类搜索并试听，点「用于配音」绑定角色。也可导入 0.5–30 秒的参考录音并填写原话。 |
| 用智能体整理台词 | 在导入或逐句调整时选择 Codex 或 WorkBuddy。仅在点击「自动分析」时将文本交给所选智能体；直接导入和手工标注可离线使用。Codex 需要本机 Codex CLI 登录，WorkBuddy 使用 CodeBuddy Code CLI 登录。 |

**首次使用**请确认 FFmpeg 和 ffprobe 已加入 PATH。已有版本可在「设置 → 软件更新」检查、下载并重启。私有仓库更新需要有读取权限的 GitHub CLI 登录状态或 `MILUODRAMA_GITHUB_TOKEN`。[Windows 安装与配置](WINDOWS.md)

<details>
<summary>源码启动、构建与开发验证</summary>

- **启动工作台。** 在 Windows 上运行 `Start-Voice-Studio.cmd`。只启动网页可用 `.\Start.ps1 -WebOnly`，随后打开 [本地工作台](http://127.0.0.1:8768)。推理服务默认监听 8767 端口。
- **本地推理。** 显存有限时，启动器支持 `-SingleGpu` 与 `-CpuMoeLayers` 参数。
- **智能体 SDK。** Windows 发行版自带两套 SDK 和 JavaScript 运行环境。源码网页版需安装 Node.js，再在 `agents/` 中运行 `npm ci --omit=optional --ignore-scripts`。自定义 Codex CLI 路径可通过 `MILUODRAMA_CODEX_EXE` 指定。
- **第三方配音。** Seedance 使用异步音频接口；其他兼容服务通过 `GET /models` 发现模型，并用 `/audio/speech` 生成对白。第三方任务默认并行生成 2 句，本机最多 4 句。设置页可筛选音效生成和声音克隆模型。
- **Windows 打包。** 在 Windows x64 的 Node.js 构建环境运行 `Build-Windows.ps1`，生成安装版和便携版。可用 `Open-Packaged-Workspace.cmd` 让打包版打开本工程数据。
- **回归测试。** 运行 `python -B analysis/check-dialogue.py` 验证剧本和标注，运行 `python -B analysis/check-models.py` 验证模型路由、并行配音和导出。

</details>
