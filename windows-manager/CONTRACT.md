# 管理器接口约定

架构、模块职责、界面与扩展规范统一维护在 [架构与维护](../docs/ARCHITECTURE.md)。下方为现有接口记录；开发分工不构成架构边界。

Rust/Tauri 2 desktop application. Frontend React/TypeScript, Chinese UI. All serde structs use camelCase. All commands return Result<T,String>. Native dialogs via @tauri-apps/plugin-dialog.

Project JSON: `{version:1,name,width,height,background,regions:Region[],assets:Asset[],device:DeviceConfig,importedXml?:string,smilMode:'generated'|'preserve',rawSmil?:string}`.
Region: `{id,name,x,y,width,height,z,fit:'meet'|'slice'|'fill',repeat:string,items:PlaylistItem[]}`.
PlaylistItem: `{id,assetId,duration:string,repeat:string,schedule?:Schedule}`.
Asset: `{id,name,kind:'image'|'video'|'web',source:string,entry:string,devicePath:string,isDirectory:boolean}`. Online source http(s) URL; directory source is folder and entry relative HTML; file source is absolute file. DevicePath is final media entry path (directory target = parent minus entry).
Schedule: `{startDate:string,endDate:string,weekdays:number[],startTime:string,endTime:string,priority:number}`. Dates YYYY-MM-DD; weekdays ISO Monday=1..Sunday=7; empty list=all; times HH:mm. Higher priority wins, stable list order for ties. Unscheduled items are fallback playlist.
DeviceConfig: `{adbPath,address,root,smilPath,packageName,activity}`. Defaults address empty (the user must enter their own device address), root /sdcard/garlic-player, smilPath /sdcard/garlic-player/manager.smil, packageName com.sagiadinos.garlic.player, activity empty (resolve via monkey).

## 模块接口

`src-tauri/src/model.rs` 为共享模型；`smil.rs` 处理 SMIL，提供普通函数 `compile_project(&Project)->Result<CompileResult,String>`、`import_smil(&str)->Result<Project,String>`、`validate_xml(&str)->Result<(),String>`。`CompileResult` 为 `{xml,warnings:string[]}`。原文保留模式校验后保留 XML，不能因视觉修改静默丢弃高级节点。

`device.rs` 使用共享 `DeviceConfig` 与 `Asset`，实现普通同步函数；Tauri 层通过 `spawn_blocking` 调度。设备修改限制在规范化的根目录，拒绝根删除、越界和符号链接逃逸。资源暂存校验完成后再提交 SMIL，使用真实播放器入口设置接口；测试不切换现场播放入口。ADB 默认从 EXE 旁 `tools/adb.exe` 查找。

`src/api.ts` 和 `types.ts` 负责前端调用与类型，`local.rs`、`preview.rs`、`storage.rs` 分别处理本机素材、受限预览与便携存储，`lib.rs` 负责命令装配。

`src/App.tsx` 协调工作区状态与操作；`src/components/ui.tsx` 提供 `Button`、`IconButton`、`Empty`、`FieldRow`、`Num`，`FormDialog.tsx` 定义 `Field`、`DialogSpec` 并渲染对话框，`PreviewMedia.tsx` 渲染隔离素材预览和分区模拟，`ScheduleFields.tsx` 提供受控排期表单与星期显示标签。组件不依赖 `App.tsx`；既有排期判定、工程变换、关闭保护和许可状态继续由各自纯逻辑模块负责。

## Tauri command API
`compile_smil({project}) -> {xml,warnings}`; `import_smil({xml}) -> Project`; `validate_smil({xml}) -> true`; `read_text({path}) -> string`; `write_text({path,content}) -> void`; `save_project({path,project})`; `load_project({path}) -> Project`; `inspect_asset({path,entry?}) -> {name,kind,isDirectory,entry,source,bytes,fileCount,warnings:string[]}`; `extract_zip({path}) -> {same asset info}`; `preview_url({path,entry?}) -> string` (isolated localhost file server, supports Range); `open_external({url})`; `connect_device({config})`; `list_directory({config,path})`; `directory_usage({config,path})`; `create_directory({config,path})`; `move_remote({config,from,to})`; `delete_remote({config,path})`; `upload_path({config,local,remote})`; `download_path({config,remote,local})`; `deploy_project({config,project,xml,apply})`; `apply_player({config,smilPath})`; `get_settings()->DeviceConfig`; `save_settings({config})`. Operations return Result errors. Deployment progress optional event `task-progress` payload `{message}`. main window permissions only. Native open/save dialog filters through frontend plugin-dialog. Browser dev may mock via api.ts only if !isTauri; clearly label demo environment, no fake device success.

UX full editor (regions draggable numeric, playlist order & item timing/repeat, schedules), assets import file/folder/zip/URL with device targets, project save/open, SMIL import/raw preservation/edit/export, sandbox content preview + simulated sequence, device config/connect, file table full operations incl confirmation affected paths/references, deployment validation/apply, logs/errors, undo/redo & dirty prompt. UI default disconnected; no automatic writes to device.
