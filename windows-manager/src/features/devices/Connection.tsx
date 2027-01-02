import { useState } from "react";
import { FolderOpen, Monitor, Save, Settings2 } from "lucide-react";
import { chooseFiles } from "../../api";
import { Button, IconButton, FieldRow } from "../../components/ui";
import { deviceIdentity } from "../../project";
import type { Workspace } from "../editor/useWorkspace";
import type { DeviceSession } from "./useDeviceSession";

export function Connection({
  work,
  device,
  localDataDir,
}: {
  work: Workspace;
  device: DeviceSession;
  localDataDir: string;
}) {
  const { project, edit, updateDevice, run, log } = work;
  const {
    profiles,
    directory: { info: deviceInfo },
  } = device;
  const [expanded, setExpanded] = useState(false);
  const index = profiles.findIndex((p) => deviceIdentity(p) === deviceIdentity(project.device));
  return (
    <section className="panel connection">
      <div className="connection-main">
        <FieldRow label="常用设备">
          <select
            aria-label="常用设备"
            value={index}
            onChange={(event) => {
              const config = profiles[Number(event.target.value)];
              if (config) edit((p) => ({ ...p, device: { ...config } }));
            }}
          >
            <option value={-1}>自定义地址</option>
            {profiles.map((p, i) => (
              <option key={i} value={i}>
                {p.address} · {p.root}
              </option>
            ))}
          </select>
        </FieldRow>
        <FieldRow label="ADB 设备地址 / 序列号">
          <input
            value={project.device.address}
            placeholder="192.0.2.10:5555"
            onChange={(e) => updateDevice("address", e.target.value)}
          />
        </FieldRow>
        <FieldRow label="广告机存储根目录">
          <input
            value={project.device.root}
            placeholder="/sdcard/garlic-player"
            onChange={(e) => updateDevice("root", e.target.value)}
          />
        </FieldRow>
        <Button
          title="保存到本机常用设备"
          onClick={() =>
            void run("保存设备设置", async () => {
              await device.remember();
              log("已保存设备设置");
            })
          }
        >
          <Save size={15} />
          保存
        </Button>
        <Button onClick={() => setExpanded(!expanded)}>
          <Settings2 size={15} />
          {expanded ? "收起" : "高级设置"}
        </Button>
      </div>
      {expanded && (
        <div className="connection-details">
          <div className="device-fields">
            <FieldRow label="ADB 路径（留空使用随包工具）">
              <div className="input-with-button">
                <input
                  value={project.device.adbPath}
                  placeholder="便携目录 / tools / adb.exe"
                  onChange={(e) => updateDevice("adbPath", e.target.value)}
                />
                <IconButton
                  title="选择 adb.exe"
                  onClick={() =>
                    void run("选择 ADB", async () => {
                      const paths = await chooseFiles(
                        [{ name: "ADB 程序", extensions: ["exe"] }],
                        false,
                      );
                      if (paths[0]) updateDevice("adbPath", paths[0]);
                    })
                  }
                >
                  <FolderOpen size={16} />
                </IconButton>
              </div>
            </FieldRow>
            <FieldRow label="播放器包名">
              <input
                value={project.device.packageName}
                onChange={(e) => updateDevice("packageName", e.target.value)}
              />
            </FieldRow>
          </div>
          <div className="local-storage-info">
            <strong>本机数据目录</strong>
            <code>{localDataDir}</code>
            <p>移动程序时一并保留 data 目录。设备设置、工程资源与授权数据分别存放。</p>
            <Button disabled={index < 0} kind="small" onClick={device.forget}>
              移除当前预设
            </Button>
          </div>
        </div>
      )}
      {deviceInfo && (
        <div className="device-info-strip">
          <span>
            <Monitor size={15} />
            {deviceInfo.model || "Android 广告机"} · Android {deviceInfo.androidVersion}
          </span>
          <span>Player {deviceInfo.playerVersion || "未知版本"}</span>
          <span>设备时间：{deviceInfo.clock}</span>
          <details>
            <summary>存储空间</summary>
            <pre>{deviceInfo.space}</pre>
          </details>
        </div>
      )}
    </section>
  );
}
