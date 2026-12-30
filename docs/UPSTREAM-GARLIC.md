# Garlic Player 2.x 上游源码与许可核查

查询与修改日期：**2026-12-30**。先通过 GitHub API、官方原始文件及官网下载页核查，随后按用户要求将下述固定提交通过 Git subtree 引入本仓库 `player/`，开始以 LoopWall 品牌维护中文修改版。没有向官方仓库写入内容。

**可以修改 Garlic Player 2.x、改为自己的产品名称并自行维护和收费分发，但基于其代码的衍生播放器须继续遵守 AGPLv3。** 本仓库现包含独立 Rust + Tauri 管理器、AGPL 衍生播放器及独立 Android Launcher 三个模块；管理器通过 SMIL 和 ADB 与 Android 应用互通。中文化与构建边界见 [Player 修改说明](../player/LOOPWALL.md) 和 [Launcher 说明](LAUNCHER.md)。

## 2.x 源码在哪里

官方仓库为 [garlic-signage/garlic-player](https://github.com/garlic-signage/garlic-player)。查询时默认分支为 **`master`**，该分支当前提交为：

`755856e2a203fecab9d7a3f4f25f019facd63c98`

该提交时间为 `2026-12-28T11:01:41Z`，提交说明为 `docs: limit of videos playing at the same time`。证据为 [仓库 API](https://api.github.com/repos/garlic-signage/garlic-player)、[master 提交 API](https://api.github.com/repos/garlic-signage/garlic-player/commits/master) 和[固定提交页面](https://github.com/garlic-signage/garlic-player/commit/755856e2a203fecab9d7a3f4f25f019facd63c98)。后续分支会变化，复现本次核查应使用这个固定提交。

2.x 没有单独的 `2.x` 分支。当前 [README 第 7–8 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/README.md#L7-L8) 明确写着 `This README describes version 2.0 (beta)`；[版本文件](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/src/player-ui/VERSION) 内容为 `v2.0.0-dev`。可以从 GitHub 的 Code 菜单获取 `master`，或下载[本次固定提交的源码 ZIP](https://github.com/garlic-signage/garlic-player/archive/755856e2a203fecab9d7a3f4f25f019facd63c98.zip)。这里列出地址，没有下载该 ZIP。

| 2.0 代码位置 | 当前实现与直接证据 |
| --- | --- |
| [`src/core`](https://github.com/garlic-signage/garlic-player/tree/755856e2a203fecab9d7a3f4f25f019facd63c98/src/core) | `garlic-core` 为不依赖 Qt 的 C++23 核心，处理下载、缓存、SMIL 与时序、REST、配置和日志。核心的 [CMake 公共选项第 15 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/src/core/cmake/GarlicCoreOptions.cmake#L15) 实际设置 `target_compile_features(${target} PUBLIC cxx_std_23)`，第 16 行关闭编译器扩展，构成 C++23 的构建证据。 |
| [`src/player-ui/sdl`](https://github.com/garlic-signage/garlic-player/tree/755856e2a203fecab9d7a3f4f25f019facd63c98/src/player-ui/sdl) | Linux/Windows/macOS 桌面前端为 SDL3，视频与音频使用 libmpv，网页使用 CEF；[CMake 第 76 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/src/player-ui/sdl/CMakeLists.txt#L76) 也要求 `cxx_std_23`。 |
| [`src/player-ui/android`](https://github.com/garlic-signage/garlic-player/tree/755856e2a203fecab9d7a3f4f25f019facd63c98/src/player-ui/android) | Java 界面通过 JNI 调用核心。该目录的 [README 第 3–8 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/src/player-ui/android/README.md#L3-L8) 和 [Media.java 第 26 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/src/player-ui/android/app/src/main/java/com/sagiadinos/garlic/player/java/Media.java#L26) 显示实际使用系统 `android.media.MediaPlayer` 与系统 WebView，最低 API 25 / Android 7.1.1。 |
| [`src/player-ui/js`](https://github.com/garlic-signage/garlic-player/tree/755856e2a203fecab9d7a3f4f25f019facd63c98/src/player-ui/js) | 核心编译为 WebAssembly，搭配 JavaScript 播放前端，用于浏览器、Tizen 与 webOS。 |
| [`legacy`](https://github.com/garlic-signage/garlic-player/tree/755856e2a203fecab9d7a3f4f25f019facd63c98/legacy) | 旧的 1.x Qt5 / garlic-lib 代码保留作参考；根 [README 第 49–50 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/README.md#L49-L50) 和根 [CMake 第 1–2 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/CMakeLists.txt#L1-L2) 明确说明不再构建。 |

上游存在一处文档差异：根 README 第 44–45 行将 Android 视频写成 Media3 / ExoPlayer，但同一提交的 Android 专用 README 与实际 Java 导入为 `android.media.MediaPlayer`。本记录按专用文档与源码说明，没有将根 README 的 Media3 描述当成已核实的实现。

上游[构建说明](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/README.md#L85-L110) 要求 CMake 3.31+ 和 C++23 编译器；桌面依赖包含 libcurl、libmicrohttpd、SQLite、libxml2、SDL3、libmpv 和 CEF。Android 另有 NDK、JDK、Gradle 与 vcpkg 步骤。最初核查仅确认源码；后续本项目已完成 Android 双 ABI 构建及中文预发布，见 [发布验证](VALIDATION.md)。SDL 桌面未在本轮交付完整成品；源码存在或 Android 构建成功不等于所有平台或目标硬件播放已经验证。

## Tags、Release 与 2.0 开发版下载

查询时 [tags API](https://api.github.com/repos/garlic-signage/garlic-player/tags?per_page=100) 返回 8 个 tag，最高为 `v1.0.1`；[releases API](https://api.github.com/repos/garlic-signage/garlic-player/releases?per_page=30) 也没有 2.x Release，最新为 [`v1.0.1`](https://github.com/garlic-signage/garlic-player/releases/tag/v1.0.1)，发布时间为 `2026-09-09T13:06:42Z`。因此只看 GitHub Releases 会找不到 2.x 二进制；**2.x 源码已在 master，开发版二进制通过官网下载页与 CI 目录提供。**

- [官方各平台下载页](https://garlic-signage.com/garlic-player/downloads/)
- [官方 CI 开发构建目录](https://garlic-signage.com/downloads/ci-builds/)
- [官方 Android 下载说明](https://garlic-signage.com/garlic-player/downloads/android/)
- [2.0 Android Multi-ABI 开发版](https://garlic-signage.com/downloads/ci-builds/latest_android_multiabi_player.apk)
- [2.0 Android armeabi-v7a 开发版](https://garlic-signage.com/downloads/ci-builds/latest_android_armeabi-v7a_player.apk)，适合 ARMv7 架构；是否适合具体设备仍需核对。
- [2.0 Android arm64-v8a 开发版](https://garlic-signage.com/downloads/ci-builds/latest_android_arm64-v8a_player.apk)

查询时 Android 页将这些文件列在 `Garlic-Player 2.0 developer releases (testing)` 下，标注日期为 2026-12-28，并说明开发版正在测试。`latest_*` 会被替换，不能用 URL 推断固定版本、签名或对应源码提交。设备上既有的 `v2.0.0-dev.1081` 与本次 master HEAD 的精确构建对应关系没有在本次核查中确认；自行分发时应记录实际文件摘要、版本、签名及准确源码基线。

## AGPLv3 允许什么、要求什么

仓库根 [`LICENSE`](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/LICENSE) 为 GNU Affero General Public License Version 3。GitHub API 识别为 `AGPL-3.0`，核心 [`vcpkg.json` 第 6 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/src/core/vcpkg.json#L6) 明确为 **`AGPL-3.0-only`**；实际[源码头第 6–8 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/src/core/common/version.hpp#L6-L8) 指定 AGPL version 3。没有据此推定获得未来版本许可或闭源商业例外。

| 条款与准确引用 | 对自行维护的播放器的含义 |
| --- | --- |
| [§4，第 185–194 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/LICENSE#L185-L194)：`keep intact all notices`；`give all recipients a copy of this License`；`You may charge any price or no price` | 可以商用、收费、提供付费服务，但保留原作者版权、许可证和无担保声明，并附许可证全文。自己的新增代码可以补自己的版权声明，不能把原始代码作者改成自己。 |
| [§5(a–c)，第 202–216 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/LICENSE#L202-L216)：`prominent notices stating that you modified it, and giving a relevant date`；`license the entire work, as a whole, under this License` | 改名和修改可以进行；分发修改版应显著标明修改及日期，整个受覆盖的衍生作品继续按 AGPLv3 提供。不能仅改名后把它重新声明成专有闭源软件。§5(d) 还规定适用的交互界面法律声明要求。 |
| [§1，第 122–133 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/LICENSE#L122-L133)：`all the source code needed to generate, install ... run ... and to modify the work, including scripts` | 对应源码应匹配实际交付二进制，包含修改及必要的构建、安装脚本和相关接口；只给一个不断变化的上游 master 链接或仅给补丁说明通常不足以表达完整交付内容。 |
| [§6(d)，第 263–274 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/LICENSE#L263-L274)：`offer equivalent access to the Corresponding Source ... at no further charge` | 在线发布 EXE/APK 时，可在下载处清楚提供同版本完整源码及构建说明，并维持条款要求的可获取性；不能用只有内部账号才能访问的私有仓库代替对接收方应有的源码提供。§6 对适用的 User Product 还可能要求安装修改版本所需的信息。 |
| [§13，第 542–551 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/LICENSE#L542-L551)：修改版须 `prominently offer all users interacting with it remotely through a computer network ... an opportunity to receive the Corresponding Source` | 若修改版支持远程网络交互，向所有这类远程用户显著提供免费获取该版本对应源码的入口；不能仅以“没有分发安装包”为由省略。可以在相关管理界面/信息页及远程服务说明中给出清晰入口，并确保实际可下载。 |

AGPL 是版权许可，不能把代码许可当作对 Garlic 名称、Logo 或其他商标的概括授权；[§7(e)，第 367–368 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/LICENSE#L367-L368) 也专门区分商标法权利。自家品牌应清楚标为独立维护、基于 Garlic Player，避免让用户误认是官方版本，同时保留法律声明中的原始归属。本次没有核查具体商标登记或另行获得商标许可。

独立管理器仅通过标准 SMIL 或 ADB 与播放器互通，不会因此自动继承播放器的 AGPL。许可证 [§2，第 147–150 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/LICENSE#L147-L150) 明确输出只有在其内容本身构成受覆盖作品时才受该许可证覆盖；[§5，第 223–231 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/LICENSE#L223-L231) 也区分独立作品的聚合。若后续复制 Garlic 源码、直接链接核心或形成单一衍生程序，应重新依据实际集成方式评估；不把当前的文件互通判断直接套到将来的代码集成。

## Qt 与第三方组件分别核查

**当前 2.0 新架构不以 Qt 为基础，Qt5 在 `legacy/` 中。** 不能因为旧版曾使用 Qt，就宣称当前 2.0 fork 必须购买 Qt 商业许可。若选择旧版代码、重新启用 Qt 模块或另行捆绑 Qt，则要按实际 Qt 版本、模块和构建方式检查其 LGPL/GPL/商业许可；Qt 官方说明有些模块只以 GPL 提供，其 LGPL 路径还包含库源码、替换/重新链接与安装信息等义务。参考 [Qt 5.15 Licensing](https://doc.qt.io/qt-5/licensing.html) 与 [Qt 官方 LGPL/GPL 义务说明](https://www.qt.io/development/open-source-lgpl-obligations)。

上游 AGPL 不能替代第三方组件自己的许可。本次已确认需要关注：

- **SDL3**：当前 CMake 固定下载 `release-3.2.26`，其 [zlib 风格许可证](https://github.com/libsdl-org/SDL/blob/release-3.2.26/LICENSE.txt) 允许商用和修改，但不得虚报来源，改动版须明确标识，源码分发不得移除该声明。SDL_image、SDL_ttf 以及实际引入的 FreeType、HarfBuzz 等还要分别保留相应声明。
- **libmpv / FFmpeg**：上游 [Windows CMake 第 164–170 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/src/player-ui/sdl/CMakeLists.txt#L164-L170) 指向官方 `libmpv-v0.42.0-x86_64-w64-mingw32-lgpl.zip`。[mpv v0.42.0 Copyright](https://github.com/mpv-player/mpv/blob/v0.42.0/Copyright) 说明默认 GPLv2+、排除 GPL-only 文件时可有 LGPLv2.1+ 构建，并明确仅设置 `-Dgpl=false` 并不自动构成许可授予。最终须核对实际二进制及其 FFmpeg/关联库的版本、构建选项、源码与许可，不凭 DLL 文件名推定所有分发义务都已满足。
- **CEF / Chromium**：当前上游 [CMake 第 258–264 行](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/src/player-ui/sdl/CMakeLists.txt#L258-L264) 指定 CEF `156.0.30+g6028375+chromium-156.0.8078.96`。[CEF 许可证](https://github.com/chromiumembedded/cef/blob/master/LICENSE.txt) 要求源码保留版权与条款，二进制在文档/随附材料中重现，未经许可不得用 Google/CEF/贡献者名称背书。实际 CEF 包的 Chromium 第三方声明和许可也应一起核对，不能只附 CEF 这一份文本。
- **核心依赖、字体与平台库**：[`src/core/vcpkg.json`](https://github.com/garlic-signage/garlic-player/blob/755856e2a203fecab9d7a3f4f25f019facd63c98/src/core/vcpkg.json) 列有 curl/OpenSSL、SQLite、libmicrohttpd、nlohmann-json、libxml2、miniz；另有 DejaVu 字体、Android/NDK 及前端组件。应以实际锁定与随包内容生成许可清单，记录来源、版本、修改、源码获取方式和相应声明。

本记录核实了上游代码位置、许可证条款与构建依赖入口，播放器源码现已纳入本项目并增加中文界面。二进制发布仍应按实际产物核对对应源码、构建说明和第三方许可；不能把静态检查或上游测试记录当作本项目 APK、桌面播放器或目标硬件验收。自动同步规则见 [UPSTREAM-SYNC.md](UPSTREAM-SYNC.md)，构建入口见 [BUILD-RELEASE.md](BUILD-RELEASE.md)。管理器继续按自身实际依赖与源码归属维护许可清单。
