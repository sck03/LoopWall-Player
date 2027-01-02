# LoopWall Player 修改记录

修改日期 2027-01-02。基于 Nikolaos Sagiadinos / SmilControl 的 Garlic Player，由 LoopWall 独立维护。保留 AGPLv3、原作者署名与导入历史。[同步记录](../config/garlic-upstream.json) 仅适用于播放器 C++ 核心。Android 界面、业务逻辑和原生接口声明已迁移到 Kotlin，JNI 适配和系统解码路径由本项目维护。

Android 和 SDL 桌面版的菜单、设置、信息、统计及错误提示默认使用中文。信息页保留原作者、AGPLv3 和本项目源码入口。SDL 支持系统中文字体或自选字体，Android 使用系统字体。用户媒体、网页内容和 JS/WebAssembly 前端保持原样。

已移除旧 Qt 1.x 前端、配套安装包、旧测试数据库和重复字体。历史实现可在 [原始基线](https://github.com/garlic-signage/garlic-player/tree/755856e2a203fecab9d7a3f4f25f019facd63c98/legacy) 查阅。保留当前 C++ 测试夹具、桌面字体和旧配置读取逻辑。

Android 包名、Activity/JNI 类名、缓存和配置位置保持上游兼容。与 Launcher 的配置、命令和正常退出接口改经签名保护的 ContentProvider，要求两个应用使用同一证书；不使用未认证广播回退。后台操作先检查调用 UID/签名，再切换到应用身份执行，完成后恢复调用身份。配套工作流在一次构建内给 Launcher 与两种 ABI 的 Player 使用同一证书，并附配对报告。

保持包名不能绕过 Android 签名校验：本项目自行签名的 APK 无法覆盖不同签名的官方 APK。未配置长期密钥时，不同 CI 构建的临时密钥也不能保证覆盖升级或跨包联动。不要为了尝试修改版直接卸载正在使用的官方播放器；应先备份、在独立设备验证并制定迁移方案。

Windows 管理器使用 SMIL、专用 TLS 管理端口和可选 ADB 与播放器交互，不直接链接 C++ 核心。管理器编排的宽高与播放器 SMIL 布局对应，横屏/竖屏都受支持；Android 系统方向、分辨率和设备解码能力仍由设备配置决定。

播放器新增可关闭的[节目库](../docs/PROGRAM-LIBRARY.md)，包括配对、授权管理、多份独立 SMIL、回读、试播定时返回及删除保护。

本次调整让图片按目标区域和像素预算在后台解码，隔离复播轮次、过期回调与视频首帧。Android 和 SDL 都在最后一个待机请求结束后恢复显示。Android 的冷启动入口可排队并回读，节目清单可在重启后核验恢复，画面接口支持可选缩略图。C++ 测试补齐 Windows 回环与同路径更新验证，保留 POSIX 路径。

源码构建入口与 GitHub Actions 见 [`../docs/BUILD-RELEASE.md`](../docs/BUILD-RELEASE.md)。可下载成品的判定以对应 Actions 成功记录为准；资源编译、语法检查不等于 APK 或桌面完整编译。上游 README 中的自有硬件测试记录不作为 LoopWall 的测试结果。

播放器继续按 [AGPL-3.0-only](LICENSE) 发布。二进制分发应附准确源码版本、构建脚本、完整许可证及第三方声明。网络交互用户的源码获取入口同样需要维护。不要把原作者改写为本项目，也不要删除上游许可声明。
