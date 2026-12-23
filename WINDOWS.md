# MiLuoDramaStudio Windows x64 桌面版

1. 运行 `MiLuoDramaStudio-Setup-<版本>.exe` 安装。在「选定安装位置」点击「浏览」并选择父文件夹，目标框会自动补上 `MiLuoDramaStudio`。选中已有的同名文件夹时会直接使用它。也可双击 `MiLuoDramaStudio-Portable-<版本>.exe` 使用便携版。
2. 应用会打开桌面窗口，并启动随包提供的 Python 后台。
3. 软件会自动创建项目工作区。已有工作区可通过启动参数 `--data-dir` 指定。

## 本地音色库

安装完成后首次打开「声音库」，程序会先检查 `MILUODRAMA_VOICE_ARCHIVE`、用户数据目录和安装目录中的 `voice-library/voices`。找到本地音色库后直接使用。没有找到时，界面会弹出夸克下载地址、提取码和推荐解压位置。

当前下载地址是 [音色库 ZIP](https://pan.quark.cn/s/ef15773fed62)，提取码为 `YNqY`。推荐解压到弹窗显示的目录，通常是当前数据目录下的 `voice-library/voices`。完整解压后重新打开工作台即可。也可以将 `MILUODRAMA_VOICE_ARCHIVE` 设置为其他 `voices` 目录。自己的录音可以从「声音库 → 导入音色」单独添加。

## 软件更新

打开「设置 → 软件更新」，检查版本后选择「下载并重启」。安装版会下载对应的 `Setup.exe` 并更新原安装目录。单文件便携版会替换当前便携 EXE。应用会校验 GitHub 提供的 SHA-256，保存工作区后重启。配音任务完成或停止后即可更新。

更新源为公开的 [GitHub Releases](https://github.com/FengLairh/MiLuoDramaStudio/releases)。从 0.1.9 起，可以直接检查和下载更新。若 0.1.8 提示需要登录 GitHub CLI，可从发布页下载一次新版本。更新日志写在当前数据目录的 `updates` 下。

## 本机依赖

「导入剧本 / 台词」支持 TXT、MD、DOCX 和粘贴文本。直接导入、原文编辑和手动标注可离线使用。点击「自动分析」会将当前文本交给工作区选定的智能体处理。

打开「设置 → 智能体连接」，选择 Codex、WorkBuddy / CodeBuddy 或 DeepSeek。点击「测试连接并使用」，软件会发送一句内置示例验证调用。成功后，导入和逐句分析共用此配置，密钥保存在 Windows 凭据管理器。测试失败时会保留上一次可用配置。

- **Codex** 使用本机 Codex CLI 登录或 OpenAI API Key，两种方式都需要安装 Codex CLI。
- **WorkBuddy / CodeBuddy** 可使用 CodeBuddy Code API Key，或点击「打开登录终端」完成 WorkBuddy Code CLI 登录。若终端已显示输入框，可输入 `/login` 切换账号。登录后关闭终端并回到设置重试。
- **DeepSeek** 填入[官网 API Key](https://platform.deepseek.com/api_keys)。模型可留空使用 `deepseek-flash`，也可以填写 `deepseek-v4-pro`。软件直连 `api.deepseek.com`。

- 导入或处理音频使用 `ffmpeg.exe` 和 `ffprobe.exe`。0.1.11 发布包已经内置这两个文件，软件会优先使用包内版本。自定义安装也可以把 FFmpeg 的 `bin` 目录加入 PATH，或设置 `MILUODRAMA_FFMPEG_DIR` 指向同时包含两个文件的目录。
- 本地配音仍需准备 `drama-3.Q5_K_S.gguf` 和 `drama-3.mmproj-bf16-with-encoder.gguf` 两个模型文件。模型文件约 26 GB，因体积和显卡适配原因不放入安装包。把两个文件放进同一个目录，在「设置 → 本地配音引擎」选择该目录后启动模型。也可以用 `MILUODRAMA_MODEL_DIR` 指定目录。
- 启动模型时会先查找官方 `b12651-cuda12.4` runtime，顺序包括 `MILUODRAMA_RUNTIME_DIR`、`MILUODRAMA_MODEL_ROOT`、常用安装目录和当前电脑的固定磁盘目录。找不到时，软件会从 llama.cpp 官方 b12651 发布页自动下载两个 ZIP，保存到当前数据目录的 `runtime-cache`，并校验 SHA-256。安装包不会使用其他目录中的旧版 `llama-server.exe` 代替官方 runtime。
- 第三方 API 通过设置页连接，API Key 由当前 Windows 用户的凭据管理器保存。

工作台使用 `127.0.0.1:8768`，本地模型使用 `127.0.0.1:8767`。如果设置页提示模型端口已被占用，请在原工作区停止模型，或关闭占用端口的应用，再重试。启动日志位于所用数据目录的 `desktop-server.log`。
