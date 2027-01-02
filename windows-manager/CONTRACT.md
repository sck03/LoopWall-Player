# 管理器接口约定

管理器为独立的 Windows 桌面应用。界面使用 React 和 TypeScript，命令由 Tauri 2 调用 Rust 后端。[架构与维护](../docs/ARCHITECTURE.md)规定模块边界、视觉与交互要求。

## 工程与 SMIL

[前端类型](src/types.ts)和 [Rust 模型](src-tauri/src/model.rs)使用 camelCase 交换 JSON。工程版本为 1，默认画布为 1080 × 1920。变更模型时同时复验旧工程打开、保存、SMIL 导入和重新编译。

- `Project` 保存画布、分区、素材、设备投放设置和 SMIL 模式。设备地址默认为空。配对凭据、密码与证书记录由管理器单独保管，不属于工程。
- `Region` 使用设计像素记录坐标和尺寸。列表项用 `assetId` 引用素材，支持时长、重复、可选的 `transitionFill` 及 `schedule`。星期从周一 1 到周日 7，空列表表示每天。时段按优先级和列表顺序选择，无排期项组成后备播放列表。
- `Asset` 区分图片、视频和网页。网页目录的 `entry` 为相对入口。工程可保留本机路径，编译播放文件时只写目标设备可访问的路径或在线地址。
- [SMIL 编译器](src-tauri/src/smil.rs)返回 XML 和警告。无法无损还原时进入原文保留模式，未经确认不把高级节点改写成可视化工程。详见[兼容性与排期](docs/SMIL-COMPATIBILITY.md)。

工程 JSON 读写共用 96 MiB 限制。未编辑且一致的 `rawSmil` 和 `importedXml` 保存时只留导入原文，分歧时两份都保留。原文模式读取顺序为编辑值、导入原文。编排生成结果随工程修订号失效。画布宽高各为 1–32768 设计像素。文本读取上限 32 MiB，本机 XML 验证上限 20 MiB，远程节目入口上限 1 MiB。

## 界面与命令

视图使用 [api.ts](src/api.ts) 调用后端，文件选择使用 Tauri 对话框。命令注册以 [lib.rs](src-tauri/src/lib.rs) 为准。阻塞任务移出 UI 线程，进度通过 `task-progress` 的 `message` 显示。浏览器预览不执行真实设备操作，测试模拟仅用于独立夹具。

| 功能 | 入口 | 责任 |
| --- | --- | --- |
| 工程与本机文件 | `save_project`、`load_project`、`inspect_asset`、`missing_sources`、`extract_zip`、`preview_url` | 保存相对引用，检查本地素材类型，限制预览访问范围 |
| 编排 | `compile_smil`、`import_smil`、`validate_smil` | 在后端校验模型和 XML，界面负责显示警告和确认 |
| 设备文件与备份 | `connect_device`、`list_directory`、`list_backups`、`remove_backups` | 操作限管理根。按原路径计算保留数量，重新扫描后才删除可清理的选中项 |
| ADB 投放 | `deploy_project`、`apply_player` | 校验、暂存、提交 SMIL 和请求切换分开，见下表 |
| 应用维护 | `list_android_releases`、`inspect_apk`、`install_apk`、`control_launcher` | 校验应用身份与兼容性，分别确认安装、普通桌面和设备管理权限 |
| 远程节目库 | `manage_programs({address, action})` | 执行限定的操作，区分主管理和密码登录，校验文件清单及下载摘要 |

### ADB 投放结果

`deploy_project` 接收 `config`、`project`、`xml`、`apply` 和可选的 `includeUnused`。默认按最终 XML 的实际引用挑选本机素材，保留网页目录依赖。大小和 SHA-1 用于传输比对。预检计入暂存和旧普通文件的备份。提交阶段推迟取消，失败时尝试回滚。成功返回 `log` 与 `smilPath`，提交后应用失败时另带 `applicationError`，界面保留上传回执并允许单独重试应用。

| 广播结果 | 界面含义 |
| --- | --- |
| 210 | 核心配置已回读，首帧仍需核对 |
| 211 | 冷启动已入队，用 `loopwall_check_index` 有限次查询，不重复发切换命令 |
| 212 | 请求被拒绝或已被更新的请求取代 |
| 旧版无回读码 | 只显示广播已送出，提示核对设备 |

`cancel_task` 只作用于正在执行且支持取消的任务，空闲调用返回错误。预览请求不消费全局取消标志。

## 节目库

[类型化请求](src/programs.ts)的 `LibraryAction` 与 [Rust Action](src-tauri/src/programs/mod.rs) 通过 `op` 分派。前端只提交业务参数，不能指定任意 HTTP 请求。已授权 ADB 开通与证书复核、TLS、凭据存储、节目打包分属独立模块。授权和指纹变更见[操作指南](docs/PROGRAM-LIBRARY.md)。

- `profiles` 读取本机地址。首次配对或固定密码登录先调用 `probe` 核对设备指纹。已保存授权使用 `list` 连接。断开会话与删除本机记录由 `forget.permanent` 区分。
- `check` 仅在本机进行打包预检，返回 `count`、`bytes` 和 `warnings`。不读取整份媒体内容，不上传。确认后 `upload` 重新检查并计算正式摘要，创建独立副本。播放、下载、隐藏、恢复和永久删除均使用设备返回的节目编号。节目名称可以重复，当前节目和定时返回目标在两端都受保护。
- `play.until` 为毫秒时间戳，0 表示立即切换且不设置返回计划。Player 持有定时状态，界面按设备快照安排刷新。手动取消使用 `cancelReturn`。
- `preview` 是已授权的只读操作，不接受文件路径、URL 或输出位置。快照的可选 `previewSupported` 宣告支持能力；缺失时按旧 Player 处理，节目库操作仍可用，画面面板提示升级。

### 播放器画面

预览经现有 `manage_programs` 调用。Android 返回 TLS 元数据与最长边 960 像素、上限 1 MiB 的 JPEG。可选 `thumbnail: true` 请求最长边 480 像素的应用缩略图，旧版可以忽略此提示。常规应用画面用原视口宽高，缩略图用输出宽高。Rust 校验状态、尺寸、格式和长度，再选择显示来源。

- `source: "application"` 返回经验证的应用 JPEG。无 ADB 配置或请求缩略图时，直接走此路径。
- `source: "screen"` 需有效的应用帧和同 IP、已授权的 ADB。PNG 上限 8 MiB、最长边 8192 像素、总像素不超过 32 × 1024²。整屏使用自身的宽高与电脑截图时间，`playbackCapturedAt` 保留设备报告时间。失败时用应用画面并返回 `screenError`。

`preview` 的 `capturedAt` 为毫秒时间戳。另含 `width`、`height`、`state`（`showing`、`paused`、`loading`、`blank`、`idle`）、`missingLayers`、`dataUrl` 和可选的 `video: {positionMs, durationMs, playing}`。视频进度和缺失层来自 Player，无法单独判断实体屏或声音。管理器只在内存显示图片，不自动落盘。

采集单项串行，默认间隔 5 秒，可选 10 秒、30 秒或手动。失败退避到最多 30 秒。离开页面、收起面板、窗口不可见、变更设备或节目时丢弃旧会话画面。新鲜度按电脑接收时间计算，15 秒后标注旧图。独立预览锁不占用任务进度与日志。

## 扩展和复验

- 新增命令时同步更新 Rust 注册、权限、参数类型和实际界面入口。[权限测试](src-tauri/tests/command_permissions.rs)核对后端注册、构建清单和本地权限。
- 在管理器目录运行 `npm test`。[接口测试](tests/ipc-contract.test.mjs)从 `src/main.tsx` 的导入关系收集命令调用，核对权限、顶层必填参数及多余参数。另核对界面发出的节目库操作、`LibraryAction` 与 Rust `Action` 的操作名、字段名和可选性。检查基于当前的 Tauri 函数、`blocking_command!` 和枚举声明格式。修改声明方式时同步调整测试。
- 上述静态检查不覆盖所有返回值、嵌套数据或设备行为。新增节目库操作还应更新 Android 分派、权限判断及跨端测试。页面只负责输入、确认和状态展示，最终校验由后端和 Player 执行。
