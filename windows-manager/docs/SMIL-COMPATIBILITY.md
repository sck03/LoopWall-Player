# Garlic 2.x SMIL 支持与时间语义

管理器独立实现了 Garlic Player 2.x 支持的 SMIL 子集，核心在 `src-tauri/src/model.rs`、`smil.rs` 和 `smil/generated.rs`。输出面向该播放器，未做全部 W3C SMIL 配置或其他厂商播放器的合规认证。

管理器 0.1.5 与 LoopWall Player 1083 已在 RK3288 / Android 7.1.2 上完成临时目录投放、回读、图像、视频、网页和一次墙钟触发的实播检查。详情见 [设备验证](DEVICE-VALIDATION.md)。Windows 预览仅用于检查素材和布局。

## 新建工程的输出范围

| 界面内容 | SMIL 输出 |
| --- | --- |
| 横屏/竖屏与自定义画布尺寸 | `head/layout/root-layout`；宽高分别写入，默认 1080 × 1920，可交换为 1920 × 1080 |
| 分区位置、大小、层级、适应方式 | `region` 的 `left/top/width/height/z-index/fit`；`id`、`regionName` 与媒体 `region` 引用保持一致 |
| 图片、视频、网页 | `img`、`video`、`ref type="text/html"` |
| 单区播放顺序、列表循环 | `seq` 与 `repeatCount` |
| 多区同时播放 | 外层 `par`，各分区有独立播放容器 |
| 项目时长、循环 | `dur`、`repeatCount`。视频“完整播放”省略 `dur`，由媒体结束事件推进 |
| 图片和视频的切换保留 | 默认不写 `fill`。可选输出 `fill="transition"`，请求播放器在切换时保留前一项画面 |
| 日历排期、重叠与默认节目 | 每个分区独立的 `excl`、`priorityClass` 与绝对 `wallclock` 开始/结束触发器 |

本地素材输出设备绝对路径，在线素材输出 HTTP(S) URL。Windows 路径不会写入播放器使用的 `src`。中文、空格、引号及 `&` 等字符按 XML 规则转义。网页包投放后引用其 HTML 入口，并保留内部目录；普通 ZIP 先在电脑解压后再投放。

图片与网页需要明确时长或 `indefinite`。视频可以设为完整播放，也可指定时长。某项或其循环为 `indefinite` 时，默认顺序列表后面的内容无法开始，编译器会提示。列表循环与单项循环分别保存。

Android 原生图片解码不保证支持 SVG 或 SVGZ。导出时会提示，随包示例使用 PNG。视频建议使用目标设备支持的 H.264 MP4。部分轮播和切换采样曾看到主区短暂黑屏。可选的切换保留不会延长时长或改变排期，只对图片、视频生效。该属性已验证编译、导入和回写，硬件效果仍需复测。

## 日期、星期与跨午夜

日期格式为 `YYYY-MM-DD`，时间为设备本地时区的 `HH:mm`；星期为 ISO 编号，周一 1 至周日 7。空星期列表表示每天；空开始/结束日期表示不设置相应边界。空开始日期在 SMIL 内以 2000-01-03 作为周循环锚点，不代表需要 Windows 定时运行。

开始与结束日期均按**时段开始的那一天**判断。例如“周一 22:00 至次日 06:00”，周二凌晨 02:00 属于周一启动的时段。起止时间相同解释为连续 24 小时。结束日期为周一时，该周一启动的跨午夜窗口仍延续到周二的结束时间。

每个选定星期生成一组周循环 `begin`/`end`。例如 2026-12-28 至 2027-01-04 的周一 22:00–06:00：

```xml
<seq begin="wallclock(R1/2026-12-28T22:00:00/P7D)"
     end="wallclock(R1/2026-12-29T06:00:00/P7D)"
     dur="indefinite">
  <seq repeatCount="indefinite">
    <!-- 本时段内容 -->
  </seq>
</seq>
```

Garlic 的 `Rn` 表示**首次触发加 n 次重复**，因此上例有两次周一窗口。只匹配一次时不写 `R`，无结束日期时使用无限周循环 `R/…/P7D`。该方式没有一年或若干天的预生成期限，排期会随导出的 SMIL 在设备上继续执行。

日历窗口位于 `priorityClass` 下，不能把墙钟开始时间直接附到普通 `seq` 的子项。Garlic 对后者只接受非负偏移；错误的位置会把墙钟条件视作默认 `0s`。窗口内部再使用无限循环的顺序容器，其媒体时长与循环由正常播放模型控制；窗口绝对 `end` 到达时终止该容器。

## 重叠与默认节目

每个分区的日历项按优先级从高到低排列为 `priorityClass`；同优先级时，播放列表靠前的项目优先。不同分区相互独立，同时执行自己的排期。

日历优先级类使用 `higher="pause" lower="defer" peers="stop"`。高优先级窗口到来时，低优先级内容暂停；结束后恢复仍然有效的低优先级窗口或默认播放列表。没有排期的项目组成最低优先级的默认列表，按分区所设列表循环次数播放。没有默认项目时，排期外显示画布背景。

绝对 `end` 很重要：Garlic 的暂停会冻结内容和时长计时，但开始/结束触发器继续计时。因此暂停期间已到结束时间的低优先级窗口，在恢复时会立即终止，避免延长到预定时段外。运行时还会在启动时比较上一组墙钟开始/结束事件：设备在时段中途启动时，应进入尚未关闭的窗口，而不是等待下一周。

这些边界已按文档生成并建立结构测试。设备时钟、时区、夏令时变化、中途启动、两窗口同时交接、被高优先级遮住直到过期的窗口，仍需以目标构建专项实播确认。

## 导入与未知语法保留

0.1.5 不向 SMIL 写入工程 JSON。保留 `.garlic.json` 和素材目录，可完整恢复编辑用的分区名、素材库、本机路径和设备设置。

1. **可视化编辑**。从实际布局、媒体与时序节点重建工程，再用同一编译器重新生成并比对文档，允许换行格式和首尾空白差异。可恢复分区、轮播、完整视频、排期先后和切换保留。时段日期可能收窄为首末实际触发日，优先级按实际顺序重建。原始数值或未写入 XML 的本机信息需从工程恢复。
2. **原文保留**。重建结果与输入不一致时保留原文，包括未知元素、属性、命名空间、注释和空白。画布只显示摘要。可以在 XML 页编辑并验证，导出与投放使用原文。

旧版 `gm:project` 仅在完整符合旧版 v1 序列化且整份播放结构可重建时识别并剥离。不会采用其中的本机文件、连接信息或播放时序。扩展、损坏或无法识别的元数据随原文保留。分享历史文件前仍应检查其中是否有本机信息。

当前全屏网页 `bridge.smil` 可直接导入、查看、原样导出或投放。若要通过画布改它，可选择“创建可视化副本”，确认只带入已识别布局与媒体；原文仍保存在工程 `importedXml` 中，另存工程后继续编辑。高级触发器、状态、订阅、未知节点和复杂时序不会在副本中自动重建，界面会先说明这个边界。

可视化摘要不等于任意 SMIL 的完整语义转换；尤其嵌套高级容器、动态占位、事件、订阅、Widget 参数与自定义媒体，使用原文模式保留。文本读入要求 UTF-8，读入函数会去掉文件开头的 UTF-8 BOM；原文 XML 其余内容不格式化。XML 解析拒绝 DTD/外部实体，并设置大小与节点数限制。

## 自动验证与未覆盖边界

从管理器目录运行 `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib smil::tests`。测试覆盖 XML 转义、未知扩展原文保留、旧元数据、本地路径隔离、多分区、有限与无限周循环、跨午夜、优先级和默认列表、完整视频、切换保留、SVG 提示、无效路径和时长、DTD 与错误根元素。

示例回归测试逐个编译两种 `.garlic.json`，比对随包 `.smil`，再检查回读重编译及素材实际路径。维护示例时，通过 `node scripts/create-examples.mjs` 生成工程、PNG 和网页，需 Playwright 的 Chromium 或指定 `GARLIC_EXAMPLE_BROWSER`。视频来源见 [测试媒体](TEST-MEDIA.md)。用管理器打开工程并导出同名 SMIL 后再运行上述测试。

本地预览的网页运行于单独的 loopback 源，不授予 Tauri 文件或 ADB 桥接权限。视频使用按需读取与 Range 响应；视频扩展名不保证编码受 WebView2 或 Android 支持。H.264/AAC 等实际素材仍需分别检查 Windows 预览和设备播放。

## 核查来源

- [Garlic 官方 SMIL 文档](https://github.com/garlic-signage/garlic-player/blob/master/src/core/docs/smil.md) 与 [开发时的文档快照](https://github.com/sck03/LoopWall-Player/blob/main/windows-manager/docs/reference/smil-reference.md)。重点核对 `seq/par/body`、`priorityClass`、`wallclock`、分区引用、排他容器与暂停。
- [Android 前端说明](https://github.com/garlic-signage/garlic-player/blob/master/src/player-ui/android/README.md)。
- [参考快照来源及许可说明](https://github.com/sck03/LoopWall-Player/blob/main/windows-manager/docs/reference/README.md)。
