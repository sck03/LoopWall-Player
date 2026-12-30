# 随包组件

应用通过 Cargo/npm 依赖构建。具体版本以 `src-tauri/Cargo.lock` 和 `package-lock.json` 为准；完整依赖许可列表由发布脚本生成于 `licenses/DEPENDENCIES.json`。

- Tauri / Wry / Tao：MIT 或 Apache-2.0。https://github.com/tauri-apps/tauri
- Rust crates：各依赖的许可见 `licenses/DEPENDENCIES.json` 及随包许可证文本。
- React / React DOM：MIT。https://github.com/facebook/react
- Lucide：ISC。https://github.com/lucide-icons/lucide
- Android SDK Platform Tools（ADB + AdbWinApi.dll + AdbWinUsbApi.dll）：源自本工作区此前已下载的 Android Platform Tools，许可文本见 `tools/NOTICE.txt`。https://developer.android.com/tools/releases/platform-tools
- Microsoft Edge WebView2 Fixed Version x64 **159.0.4402.78**：Microsoft 官方分发；精确 Fixed Runtime 许可原文见 [HTML](licenses/runtime/Microsoft-WebView2-Fixed-Runtime-License.html) / [文本](licenses/runtime/Microsoft-WebView2-Fixed-Runtime-License.txt)，获取来源与摘要见 `licenses/runtime/MICROSOFT-SOURCE.json`。随原始运行时保留全部第三方声明。官方下载页：https://developer.microsoft.com/en-us/microsoft-edge/webview2/
- `WebView2Loader.dll` x64 **1.0.3800.47**：来自 Microsoft.Web.WebView2 官方 SDK 的原始文件，许可独立于 Rust 绑定。完整版权、条件、免责声明与第三方声明保留在 `licenses/runtime/Microsoft-WebView2-SDK-1.0.3800.47-LICENSE.txt`、`-NOTICE.txt`。官方对应版本许可：https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3800.47/License 。Cargo 内置 DLL 与 NuGet SDK 原 DLL 的 SHA256 一致：`86545b66cdb0603bc26b626fb9ad610cb6e71f28d468f5ea66df23b03dda96d5`。

WebView2 CAB 官方下载：
https://msedge.sf.dl.delivery.mp.microsoft.com/filestreamingservice/files/bedba21e-005c-4139-81c2-3d01146d4940/Microsoft.WebView2.FixedVersionRuntime.159.0.4402.78.x64.cab

Microsoft 分发要求：https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution#the-fixed-version-runtime-distribution-mode

本工具包含 Microsoft Defender SmartScreen。WebView2 可能收集并向 Microsoft 发送终端用户信息，详见 [Microsoft 隐私声明](https://aka.ms/privacy) 和 [SmartScreen 说明](https://learn.microsoft.com/en-us/microsoft-edge/privacy-whitepaper#smartscreen)。WebView2 受微软独立条款约束；使用随包运行时表示接受上述 Runtime 许可。重新分发整个工具时也必须向接收方提供这些条款与通知。

依赖清单包含构建、开发以及其他平台可选包，因此不是最终可执行文件的静态链接清单。少数上游包只有许可声明、未携带独立许可全文：清单的 `canonicalFallback` 会明确说明，随包提供规范 SPDX 全文和原始包元数据声明；不伪造上游版权信息。平台二进制 npm 包使用同版本家族原始许可，并在 `familyLicense` 标明。

Garlic Player 为独立外部应用，本便携包不包含播放器 APK，也没有将其源码链接到本程序。`docs/reference` 中的官方代码片段仅用于开发核查，不随便携包分发。播放器项目：https://github.com/garlic-signage/garlic-player
