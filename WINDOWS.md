# MiLuoDramaStudio Windows x64 桌面版

1. 运行发行目录中的 `MiLuoDramaStudio-Setup-<版本>.exe` 安装，或双击 `MiLuoDramaStudio-Portable-<版本>.exe` 直接使用。
2. 应用会打开桌面窗口，并启动随包提供的 Python 后台。
3. 默认项目数据位于 `%LOCALAPPDATA%\MiLuoDramaStudio\data`，安装卸载不清理这个目录。已有项目可用 `MiLuoDramaStudio.exe --data-dir "已有数据目录"` 打开。

## 软件更新

打开「设置 → 软件更新」，检查版本后选择「下载并重启」。安装版会下载对应的 `Setup.exe` 并更新原安装目录。单文件便携版会替换当前便携 EXE。应用会校验 GitHub 提供的 SHA-256，保存工作区后重启。配音任务完成或停止后即可更新。

更新源为 [GitHub Releases](https://github.com/FengLairh/MiLuoDramaStudio/releases)。仓库是私有的，请使用已登录且有仓库读取权限的 GitHub CLI，或在启动前配置只读的 `MILUODRAMA_GITHUB_TOKEN`。安装包无需内置账户凭据。更新日志写在当前数据目录的 `updates` 下。

## 本机依赖

「导入剧本 / 台词」支持 TXT、MD、DOCX 和粘贴文本。直接导入、原文编辑和手动标注可离线使用。点击「自动分析」会将当前文本交给选定智能体处理。Codex 需要本机已登录的 Codex CLI，WorkBuddy 使用 CodeBuddy Code CLI 的登录状态。导入和逐句调整都先显示分析预览。

- 导入或处理音频使用 `ffmpeg.exe` 和 `ffprobe.exe`，请将 FFmpeg 的 `bin` 目录加入 PATH。
- 在「设置 → 本地配音引擎 → 选择模型目录」选中已有 Drama 3 GGUF 和配套音频编码器的文件夹。工作台记住这个目录，下次启动模型时直接从中读取。CUDA 运行时默认读取 `E:\AI\Drama3-Local`，可通过 `MILUODRAMA_MODEL_ROOT` 指定。
- Fish 本地试听默认读取 `D:\WorkSpace\DSH_Space\fish_audio_voice_library\voices`，可通过 `MILUODRAMA_VOICE_ARCHIVE` 指定已有试听目录。
- 第三方 API 通过设置页连接，API Key 由当前 Windows 用户的凭据管理器保存。

工作台使用 `127.0.0.1:8768`，本地模型使用 `127.0.0.1:8767`。启动日志位于所用数据目录的 `desktop-server.log`。本地模型通过设置页的开关单独管理。
