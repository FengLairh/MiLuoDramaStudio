## MiLuoDramaStudio 0.1.13

### Resource setup

- The installer does not bundle the Fish voice archive. The Voice Library checks local paths first and shows the Quark download URL, access code, and recommended extraction folder when the archive is missing.
- Voice archive download: https://pan.quark.cn/s/ef15773fed62
- Access code: `YNqY`
- The local Drama 3 engine checks for the official llama.cpp b12651 CUDA 12.4 runtime and downloads and verifies it when no local runtime is found.
- FFmpeg and ffprobe are bundled in `tools/ffmpeg`.

### Model setup

The two Drama 3 GGUF files remain separate because they are about 26 GB. Put `drama-3.Q5_K_S.gguf` and `drama-3.mmproj-bf16-with-encoder.gguf` in one folder and select it in Settings → Local dubbing engine.

### Verification

- Windows x64 installer and portable artifacts built successfully.
- Packaged backend and asset-path checks passed.
