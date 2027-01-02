# 独立 Android 视频画面预览验证

这是可丢弃的 instrumentation 测试应用，包名为 `com.loopwall.previewvalidation`，不会覆盖 Player，也不会启动 JNI/SMIL 引擎、Launcher、管理端口或读取现场节目。生产构建不引用此目录。Gradle 仅在 `build/generated` 复制当前生产的画面采集、Media、Stage、PlaybackPass 和 ImageRequest 等源码；无声 H.264 素材直接取自仓库 `windows-manager/examples/assets/test-h264.mp4`，不重复入库。素材来源见管理器的 `docs/TEST-MEDIA.md`。

仅在独立模拟器运行。明确指定 `emulator-*` 序列号，禁止以现场广告机或任何默认 ADB 目标执行这些命令。API 25（现场 Android 7.1 对应）与一个现代 API 各运行一次更有价值；模拟器需要解锁且测试 Activity 保持可见。

在本目录的父目录 `android` 使用 JDK 17 和已安装 SDK 36：

```powershell
java -classpath gradle/wrapper/gradle-wrapper.jar org.gradle.wrapper.GradleWrapperMain -p preview-validation assembleDebug --offline --console=plain
$serial = 'emulator-5554' # 替换为独立测试模拟器序列号
if ($serial -notmatch '^emulator-\d+$') { throw '仅允许独立模拟器' }
adb -s $serial install -r preview-validation/build/outputs/apk/debug/loopwall-preview-validation-debug.apk
adb -s $serial shell input keyevent KEYCODE_WAKEUP
adb -s $serial shell wm dismiss-keyguard
adb -s $serial shell am instrument -w com.loopwall.previewvalidation/com.sagiadinos.garlic.player.java.PreviewInstrumentation
```

通过时输出 `PASS` 和 `INSTRUMENTATION_CODE: -1`。测试对 `meet` 与 `slice` 两种适配分别检查：真实 SurfaceView 视频帧经生产 `PlayerPreviewSource` / `PlaybackCompositor` 编码为可解码且有非黑像素的 JPEG；两帧间视频进度推进且解码像素变化；`missingLayers=0`；暂停状态回读正确；黑屏图层覆盖视频；Activity 结束后拒绝采集。测试视频只有 4 秒且不循环，两帧相隔约 0.9 秒；若模拟器过慢导致播放结束或进度未推进，测试会失败。没有绘制测试标记或彩色背景来冒充视频画面。

报告和 6 张 JPEG 在测试应用私有目录 `files/preview-evidence`。可用已指定的模拟器执行 `adb -s $serial shell run-as com.loopwall.previewvalidation cat files/preview-evidence/report.json` 查看报告；若要导出 JPEG，使用二进制安全的 `adb exec-out run-as ... cat ...` 重定向工具。验收后卸载 `com.loopwall.previewvalidation` 即可删除这些数据。

此验证证明 Android 视图/视频 Surface 捕获链路，不能证明 C++ SMIL 排期、局域网 TLS 端到端、实体屏幕输出、声音或 RK3288 硬件解码。那些需要已有单元/接口测试和单独现场验收。

2026-12-31 本轮状态：测试 APK 已离线编译通过。随后已按 Google 官方摘要校验并安装 Android Emulator 37.3.10，但 `emulator.exe -accel-check` 返回退出码 6，报告 `Android Emulator hypervisor driver is not installed on this machine`。因此在缺少加速驱动的实际阻碍处停止；未下载系统镜像、创建 AVD、启动模拟器或执行 instrumentation。上述 Android 图像检查仍待补，不能将其描述为“视频图层实测通过”；此次模拟器准备未接触现场设备。
