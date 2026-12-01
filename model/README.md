# Drama 3 模型放置位置

## 下载

[夸克网盘下载两份 GGUF](https://pan.quark.cn/s/6335d51abfcd)。提取码 `MDjc`。

将两份模型文件放到同一个 `model` 目录，保留原文件名。

| 文件 | 用途 | 文件字节数 |
|---|---|---:|
| `drama-3.Q5_K_S.gguf` | 主模型权重 | 23,993,652,544 |
| `drama-3.mmproj-bf16-with-encoder.gguf` | 配套音频编码器 | 3,444,029,952 |

## 放在哪里

- 源码启动时放在仓库的 `model/`，与 `Start.ps1` 同级。
- Windows 安装版或便携版默认放在 `%LOCALAPPDATA%\MiLuoDramaStudio\data\model`。
- 使用 `--data-dir` 打开自定义工作区时，放在该数据目录下的 `model/`。用 `Open-Packaged-Workspace.cmd` 打开本源码工程时，使用仓库的 `model/`。
- 应用「设置 → 模型放置位置」会显示实际目录。想改用其他位置，可在启动前设置 `MILUODRAMA_MODEL_DIR`。

两份文件齐全时，工作台优先用新目录。旧部署也可继续使用 `E:\AI\Drama3-Local\models`。运行时需要支持参考音频的 [llama.cpp CUDA b12651](https://github.com/ggml-org/llama.cpp/releases/tag/b12651)，默认从 `E:\AI\Drama3-Local\runtime\b12651-cuda12.4` 读取，可通过 `MILUODRAMA_MODEL_ROOT` 修改运行时根目录。

文件就位后，到设置页启动本地模型。

## SHA-256 校验

| 文件 | SHA-256 |
|---|---|
| `drama-3.Q5_K_S.gguf` | `0bb20994986afeb7b9cdeabd6799ce05b1277cb02071884ecfc9579dac97c53a` |
| `drama-3.mmproj-bf16-with-encoder.gguf` | `df55ad82e50e8e50c37f9426839b07e1d2a50eb6a8419ebc54193e6892ee264d` |

## 来源

- 主模型为 [prithivMLmods 的 Drama 3 GGUF](https://modelscope.cn/models/prithivMLmods/drama-3-TTS-GGUF) 的 Q5_K_S 版本。
- 配套文件由 Drama 3 原投影和 [s2-pro GGUF 的 Fish DAC 编码器](https://modelscope.cn/models/ggml-org/s2-pro-GGUF) 组合得到。
