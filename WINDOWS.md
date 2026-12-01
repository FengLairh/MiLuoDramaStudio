# MiLuoDramaStudio Windows x64 桌面版

1. 运行发行目录中的 `MiLuoDramaStudio-Setup-<版本>.exe` 安装，或双击 `MiLuoDramaStudio-Portable-<版本>.exe` 直接使用。
2. 应用会打开桌面窗口，并启动随包提供的 Python 后台。
3. 默认项目数据位于 `%LOCALAPPDATA%\MiLuoDramaStudio\data`，安装卸载不清理这个目录。已有项目可用 `MiLuoDramaStudio.exe --data-dir "已有数据目录"` 打开。

## 本机依赖

- 导入或处理音频使用 `ffmpeg.exe` 和 `ffprobe.exe`，请将 FFmpeg 的 `bin` 目录加入 PATH。
- 本地配音使用 Drama 3 GGUF 和配套音频编码器。把两份文件放在「设置 → 模型放置位置」显示的 `model` 目录。桌面版默认使用 `%LOCALAPPDATA%\MiLuoDramaStudio\data\model`。CUDA 运行时默认读取 `E:\AI\Drama3-Local`，可通过 `MILUODRAMA_MODEL_ROOT` 指定。
- Fish 本地试听默认读取 `D:\WorkSpace\DSH_Space\fish_audio_voice_library\voices`，可通过 `MILUODRAMA_VOICE_ARCHIVE` 指定已有试听目录。
- 第三方 API 通过设置页连接，API Key 由当前 Windows 用户的凭据管理器保存。

工作台使用 `127.0.0.1:8768`，本地模型使用 `127.0.0.1:8767`。启动日志位于所用数据目录的 `desktop-server.log`。本地模型通过设置页的开关单独管理。
