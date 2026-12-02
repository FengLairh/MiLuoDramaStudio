# Drama 3 模型放置位置

## 下载

[夸克网盘下载两份 GGUF](https://pan.quark.cn/s/6335d51abfcd)。提取码 `MDjc`。

将两份模型文件放到同一个文件夹，保留原文件名。

| 文件 | 用途 | 文件字节数 |
|---|---|---:|
| `drama-3.Q5_K_S.gguf` | 主模型权重 | 23,993,652,544 |
| `drama-3.mmproj-bf16-with-encoder.gguf` | 配套音频编码器 | 3,444,029,952 |

## 放在哪里

打开「设置 → 本地配音引擎 → 选择模型目录」，选中包含这两个文件的文件夹，可位于任意本地磁盘。文件齐全后，工作台会记住选择，并在下次启动模型时使用该目录。已加载的引擎可在当前配音任务结束后停止并重新启动。

## 首次配置推理运行时

1. 下载 Windows x64 的 [llama.cpp b12651 推理程序](https://github.com/ggml-org/llama.cpp/releases/download/b12651/llama-b12651-bin-win-cuda-12.4-x64.zip) 和[配套 CUDA 12.4 运行库](https://github.com/ggml-org/llama.cpp/releases/download/b12651/cudart-llama-bin-win-cuda-12.4-x64.zip)。
2. 任选一个文件夹作为运行时根目录，在其中创建 `runtime`，再在这一层中创建 `b12651-cuda12.4`。将 `llama-server.exe` 和配套 DLL 解压到最后这一层，保留运行包内的依赖文件。
3. 在 Windows 的「编辑帐户的环境变量 → 用户变量」中新建或编辑 `MILUODRAMA_MODEL_ROOT`，值填第 2 步选定的根目录，也就是能直接看到 `runtime` 的那一层。
4. 完全退出并重新打开工作台，核对「下次启动的模型目录」显示的是存放两份 GGUF 的文件夹，再点击「启动模型」。进入就绪状态后，可在工作台生成一句对白验证。

需要本地试听及角色参考录音时，另行[下载和配置音色库](../WINDOWS.md#配置本地音色库)。

## SHA-256 校验

| 文件 | SHA-256 |
|---|---|
| `drama-3.Q5_K_S.gguf` | `0bb20994986afeb7b9cdeabd6799ce05b1277cb02071884ecfc9579dac97c53a` |
| `drama-3.mmproj-bf16-with-encoder.gguf` | `df55ad82e50e8e50c37f9426839b07e1d2a50eb6a8419ebc54193e6892ee264d` |

## 来源

- 主模型为 [prithivMLmods 的 Drama 3 GGUF](https://modelscope.cn/models/prithivMLmods/drama-3-TTS-GGUF) 的 Q5_K_S 版本。
- 配套文件包含 Drama 3 原投影和 [s2-pro GGUF 音频编码器](https://modelscope.cn/models/ggml-org/s2-pro-GGUF)。
