# LoopWall 启动器

LoopWall 独立维护的 Android HOME 应用。它负责开机进入播放器、异常返回后的重试和维护暂停。播放、节目库和定时切回由 Player 执行。Windows 管理器单独运行。

## 安装和使用

1. 从同一次 [LoopWall 配套构建](https://github.com/sck03/LoopWall-Player/actions/workflows/build-launcher.yml) 或交付目录中取出通用 Launcher 和符合设备 ABI 的 Player。核对 `PAIRING.txt` 中的包名、版本和签名。旧版预发布包可能使用不同证书。
2. 先确认播放器可以手动播放，再把普通版启动器选为默认桌面，保留原厂桌面。普通模式无需 root 或 Device Owner。缺少播放器时，启动器显示安装提示，由管理员选择并安装配套包。
3. 在启动器中暂停、恢复或临时返回系统桌面。设置入口、受管模式、同签名通信和固件限制见 [Launcher 操作说明](../docs/LAUNCHER.md) 和 [应用维护](../docs/APP-MAINTENANCE.md)。

## 开发

- 正式源码位于 [src/main/kotlin](src/main/kotlin)，原生控件和中文资源位于 [src/main/res](src/main/res)。保留原应用 ID、组件名和 `GarlicLauncher` 构建变体，现有升级、测试和打包流程继续使用它们。
- 编译 SDK 36，Build Tools 36.0.0，最低 API 25，目标 API 29。完整 Robolectric 测试使用 JDK 21。Java 和 Kotlin 测试位于 `src/test/`，不随 APK 分发。
- 在本目录运行 `./gradlew testGarlicLauncherDebugUnitTest`。配套构建、独立签名和发布步骤见 [构建说明](../docs/BUILD-RELEASE.md)。界面和模块约定见 [架构说明](../docs/ARCHITECTURE.md)。
- Launcher 无上游同步任务。仅播放器 [C++ 核心](../docs/UPSTREAM-SYNC.md) 有自动检查。

本项目基于 Nikolaos Sagiadinos 的 Garlic Launcher，保留原作者版权和 [AGPLv3](LICENSE)。详见 [来源与修改记录](LOOPWALL.md) 和 [第三方声明](THIRD-PARTY-NOTICES.md)。
