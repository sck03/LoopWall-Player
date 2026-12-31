# 管理器接口约定

管理器为独立的 Windows 桌面应用。界面使用 React 和 TypeScript，命令由 Tauri 2 调用 Rust 后端。[架构与维护](../docs/ARCHITECTURE.md)规定模块边界、视觉与交互要求。

## 工程与 SMIL

[前端类型](src/types.ts)和 [Rust 模型](src-tauri/src/model.rs)使用 camelCase 交换 JSON。工程版本为 1，默认画布为 1080 × 1920。变更模型时同时复验旧工程打开、保存、SMIL 导入和重新编译。

- `Project` 保存画布、分区、素材、设备投放设置和 SMIL 模式。设备地址默认为空。配对凭据、密码与证书记录由管理器单独保管，不属于工程。
- `Region` 使用设计像素记录坐标和尺寸。列表项用 `assetId` 引用素材，支持时长、重复、可选的 `transitionFill` 及 `schedule`。星期从周一 1 到周日 7，空列表表示每天。时段按优先级和列表顺序选择，无排期项组成后备播放列表。
- `Asset` 区分图片、视频和网页。网页目录的 `entry` 为相对入口。工程可保留本机路径，编译播放文件时只写目标设备可访问的路径或在线地址。
- [SMIL 编译器](src-tauri/src/smil.rs)返回 XML 和警告。无法无损还原时进入原文保留模式，未经确认不把高级节点改写成可视化工程。详见[兼容性与排期](docs/SMIL-COMPATIBILITY.md)。

## 界面与命令

视图使用 [api.ts](src/api.ts) 调用后端，文件选择使用 Tauri 对话框。命令注册以 [lib.rs](src-tauri/src/lib.rs) 为准。阻塞任务移出 UI 线程，进度通过 `task-progress` 的 `message` 显示。浏览器预览不执行真实设备操作，测试模拟仅用于独立夹具。

| 功能 | 入口 | 责任 |
| --- | --- | --- |
| 工程与本机文件 | `save_project`、`load_project`、`inspect_asset`、`extract_zip`、`preview_url` | 保留相对引用，限制预览访问范围 |
| 编排 | `compile_smil`、`import_smil`、`validate_smil` | 在后端校验模型和 XML，界面负责显示警告和确认 |
| 设备文件与 ADB 投放 | `connect_device`、`list_directory`、`deploy_project`、`apply_player` | 限制设备根目录，先校验资源再提交 SMIL。切换入口需要明确操作 |
| 应用维护 | `list_android_releases`、`inspect_apk`、`install_apk`、`control_launcher` | 校验应用身份与兼容性，分别确认安装、普通桌面和设备管理权限 |
| 远程节目库 | `manage_programs({address, action})` | 执行限定的操作，区分主管理和密码登录，校验文件清单及下载摘要 |

## 节目库

[类型化请求](src/programs.ts)的 `LibraryAction` 与 [Rust Action](src-tauri/src/programs/mod.rs) 通过 `op` 分派。前端只提交业务参数，不能指定任意 HTTP 请求。已授权 ADB 开通与证书复核、TLS、凭据存储、节目打包分属独立模块。授权和指纹变更见[操作指南](docs/PROGRAM-LIBRARY.md)。

- `profiles` 读取本机地址。首次配对或固定密码登录先调用 `probe` 核对设备指纹。已保存授权使用 `list` 连接。断开会话与删除本机记录由 `forget.permanent` 区分。
- `upload` 创建独立副本。播放、下载、隐藏、恢复和永久删除均使用设备返回的节目编号。节目名称可以重复。当前节目和定时返回目标在两端都受保护。
- `play.until` 为毫秒时间戳，0 表示立即切换且不设置返回计划。Player 持有定时状态，界面按设备快照安排刷新。手动取消使用 `cancelReturn`。

新增命令须同步更新注册、权限、参数类型和[权限测试](src-tauri/tests/command_permissions.rs)。新增节目库操作还应更新 Android 分派、权限判断及跨端测试。页面只负责输入、确认和状态展示，最终校验由后端和 Player 执行。
