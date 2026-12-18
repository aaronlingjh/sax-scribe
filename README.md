# Sax Scribe 🎷

把视频、音频或 YouTube 链接转换成萨克斯乐谱，支持：
- **视频/音频同步播放 + 乐谱光标实时跟随 + 自动翻页**
- **双音量调节**（原视频音量 + 萨克斯合成音音量）与 **播放速度调节**（0.5x–1.25x）
- **两种转谱引擎**：
  - 快速：`Basic Pitch` + `Demucs` 人声/乐器分离
  - 精准：`SheetSage2-Refined`（旋律与调性更准；模型权重为 CC BY-NC 4.0，仅限非商业使用）
- **萨克斯自动移调**：Alto (Eb)、Tenor (Bb)、Soprano (Bb)、Baritone (Eb)
- **自动识别调性与和弦** + **随时升/降调**（谱、Solo、BGM、音阶提示同步变化）
- **按风格生成随机 Solo 与循环 BGM 伴奏**（Pop / Rock / Blues / Jazz / Funk / Bossa / Ballad）

## Windows 本地运行（推荐，支持 NVIDIA GPU 加速 + 手机浏览器打开）

1. 安装 [Python 3.11](https://www.python.org/downloads/release/python-3119/)（安装时勾选 **Add Python to PATH**）与 [Git](https://git-scm.com/downloads/win)。
2. 下载本仓库：
   ```cmd
   git clone https://github.com/aaronlingjh/sax-scribe.git
   cd sax-scribe
   ```
3. 双击运行 **`start-windows.bat`**：
   - 自动检测 NVIDIA GPU（如 Helios 16S 的 RTX 显卡）并安装 CUDA 版 PyTorch。
   - 首次启动会安装依赖并在第一次使用 SheetSage 2 时下载约 2.9 GB 模型。
   - 启动后命令行会显示电脑地址 `http://localhost:8000` 和手机地址 `http://192.168.x.x:8000`。
4. **手机使用**：手机和电脑连同一个 Wi-Fi，打开命令行里显示的 `http://192.168.x.x:8000` 即可。如果外出也想连回家里的电脑，可以搭配 [Tailscale](https://tailscale.com/) 使用。
