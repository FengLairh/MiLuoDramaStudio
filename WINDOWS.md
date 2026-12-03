# MiLuoDramaStudio Windows x64 桌面版

1. 运行 `MiLuoDramaStudio-Setup-<版本>.exe` 安装。在「选定安装位置」点击「浏览」并选择父文件夹，目标框会自动补上 `MiLuoDramaStudio`。选中已有的同名文件夹时会直接使用它。也可双击 `MiLuoDramaStudio-Portable-<版本>.exe` 使用便携版。
2. 应用会打开桌面窗口，并启动随包提供的 Python 后台。
3. 软件会自动创建项目工作区。已有工作区可通过启动参数 `--data-dir` 指定。

## 配置本地音色库

1. [从夸克网盘下载音色库 ZIP](https://pan.quark.cn/s/ef15773fed62)（提取码 `YNqY`），将它完整解压到自己选定的位置，保留包内的文件名和文件夹层级。解压出的 `voices` 文件夹里是逐个音色的子文件夹。
2. 在资源管理器中打开 `voices`，点击地址栏，复制完整路径。即使解压工具多创建了一层外部文件夹，也以能看到各音色子文件夹的这一层为准。
3. 在 Windows 开始菜单搜索「编辑帐户的环境变量」。在「用户变量」中新建或编辑 `MILUODRAMA_VOICE_ARCHIVE`，把复制的路径粘贴为变量值，并确定保存。
4. 完全退出工作台，再从开始菜单或资源管理器启动。若从终端启动，请新开一个终端。进入「声音库」，选一条带试听的音色播放；点「用于配音」可选择角色并核对参考录音原文。

包中有 1,000 个音色条目，其中 980 个带本地试听，共 1,024 段音频。若能看到音色名称却没有本地试听，请先核对变量指定的层级，再确认应用已重启。自己的录音也可以从「声音库 → 导入音色」单独添加。

## 软件更新

打开「设置 → 软件更新」，检查版本后选择「下载并重启」。安装版会下载对应的 `Setup.exe` 并更新原安装目录。单文件便携版会替换当前便携 EXE。应用会校验 GitHub 提供的 SHA-256，保存工作区后重启。配音任务完成或停止后即可更新。

更新源为公开的 [GitHub Releases](https://github.com/FengLairh/MiLuoDramaStudio/releases)。从 0.1.9 起，可以直接检查和下载更新。若 0.1.8 提示需要登录 GitHub CLI，可从发布页下载一次新版本。更新日志写在当前数据目录的 `updates` 下。

## 本机依赖

「导入剧本 / 台词」支持 TXT、MD、DOCX 和粘贴文本。直接导入、原文编辑和手动标注可离线使用。点击「自动分析」会将当前文本交给工作区选定的智能体处理。

打开「设置 → 智能体连接」，选择 Codex、WorkBuddy / CodeBuddy 或 DeepSeek。点击「测试连接并使用」，软件会发送一句内置示例验证调用。成功后，导入和逐句分析共用此配置，密钥保存在 Windows 凭据管理器。测试失败时会保留上一次可用配置。

- **Codex** 使用本机 Codex CLI 登录或 OpenAI API Key，两种方式都需要安装 Codex CLI。
- **WorkBuddy / CodeBuddy** 可使用 CodeBuddy Code API Key，或点击「打开登录终端」完成 WorkBuddy Code CLI 登录。若终端已显示输入框，可输入 `/login` 切换账号。登录后关闭终端并回到设置重试。
- **DeepSeek** 填入[官网 API Key](https://platform.deepseek.com/api_keys)。模型可留空使用 `deepseek-flash`，也可以填写 `deepseek-v4-pro`。软件直连 `api.deepseek.com`。

- 导入或处理音频使用 `ffmpeg.exe` 和 `ffprobe.exe`，请将 FFmpeg 的 `bin` 目录加入 PATH。
- 使用本地配音时，按[模型配置说明](model/README.md)准备两份 GGUF 和配套运行时，再到「设置 → 本地配音引擎」启动模型。音色库与推理模型分别设置。
- 第三方 API 通过设置页连接，API Key 由当前 Windows 用户的凭据管理器保存。

工作台使用 `127.0.0.1:8768`，本地模型使用 `127.0.0.1:8767`。如果设置页提示模型端口已被占用，请在原工作区停止模型，或关闭占用端口的应用，再重试。启动日志位于所用数据目录的 `desktop-server.log`。
