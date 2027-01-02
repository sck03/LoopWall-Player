# 示例媒体来源与验证

`examples/assets/test-h264.mp4` 是本项目为导入、预览和部署测试生成的程序化动态图形。输入为 FFmpeg `lavfi` 的 `testsrc2`，未使用外部视频、录音或音乐。生成时明确使用 `-an`，成品没有音频流。FFmpeg 可执行程序及其依赖不随本项目分发，也不是管理工具的运行依赖。

## 生成方法

本次使用开发机已安装的 FFmpeg；以下复现命令使用 PATH 中的 `ffmpeg`。实际版本输出为：

```text
ffmpeg version 16.6.0-52334467e0
libavformat 58.76.100
libavcodec 58.134.100
Microsoft Visual C++ x64 19.29.30147
```

使用 Windows Media Foundation 软件 H.264 编码器 `h264_mf`。可通过项目中的 PowerShell 脚本重新生成，并完整解码验证：

```powershell
.\scripts\generate-test-video.ps1 -FfmpegPath 'ffmpeg'
```

实际生成命令：

```powershell
& 'ffmpeg' -y -hide_banner -f lavfi `
  -i 'testsrc2=size=640x360:rate=24:duration=4' `
  -an -c:v h264_mf -b:v 800k -pix_fmt yuv420p -movflags +faststart `
  '.\examples\assets\test-h264.mp4'
```

编码器与容器可能写入生成时间，重新生成后文件哈希可能变化。

## 成品与无音轨证据

2026-12-30 生成的成品大小为 **453,932 字节**。完整解码命令退出码为 0，共处理 96 帧：

SHA-256：`8f6316053536dd9684de091512f3f059d90d311f8bb0748d143d048329cbeaf9`。

```powershell
& 'ffmpeg' -hide_banner `
  -i '.\examples\assets\test-h264.mp4' -f null -
```

实际探测和解码输出的关键内容：

```text
Duration: 00:00:04.00, start: 0.000000, bitrate: 907 kb/s
Stream #0:0(und): Video: h264 (Constrained Baseline), yuv420p, 640x360,
  905 kb/s, SAR 1:1 DAR 16:9, 24 fps
Stream mapping:
  Stream #0:0 -> #0:0 (h264 (native) -> wrapped_avframe (native))
frame=96 ... time=00:00:04.00
video:50kB audio:0kB subtitle:0kB other streams:0kB
```

输入只有 `Stream #0:0` 这一条视频流，没有 `Audio:` 流。生成输出同样记录 `audio:0kB`。这证明该示例为无声视频，而非将现有音轨静音。

## 示例工程

`portrait.garlic.json` 与 `landscape.garlic.json` 均使用相对素材路径 `assets/test-h264.mp4`。打开工程时由管理工具按工程所在目录解析路径。主区域按“欢迎画面 6 秒 → H.264 视频 4 秒”循环，另一独立区域持续显示离线网页时钟。视频使用区域的 `slice` 适配方式，可在可视化编辑器改成 `meet` 以显示完整画面。

两种工程和对应的 `.smil` 使用相同素材。欢迎图为 PNG，避免依赖 Android 原生图片解码器读取 SVG。视频、旧版欢迎图和离线时钟已在 LoopWall Player 1083 上实播。当前欢迎图更新了管理器名称，保留 1080 × 1500 像素和 PNG 格式，尚未在现场复测。维护时可对生成的 PNG 做无损压缩，复核解码后的 RGB 像素一致。个别主区切换采样短黑，源视频解码未见黑帧。详见 [实机验证](DEVICE-VALIDATION.md)。
