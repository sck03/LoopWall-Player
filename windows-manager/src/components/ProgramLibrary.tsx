import { useEffect, useState } from "react";
import type { Project } from "../types";
import { PlayerConnection } from "./programs/PlayerConnection";
import { PlayerStatus } from "./programs/PlayerStatus";
import { PlayerPreview } from "./programs/PlayerPreview";
import { ProgramList } from "./programs/ProgramList";
import { useProgramSession, type LibraryHost } from "./programs/useProgramSession";
import "./ProgramLibrary.css";

type Props = LibraryHost & {
  visible: boolean;
  onTarget: (address: string) => void;
  project: Project;
  onDeviceSettings: () => void;
};

export function ProgramLibrary({ visible, project, onDeviceSettings, onTarget, ...host }: Props) {
  const { run, log, ask, confirm } = host;
  const session = useProgramSession({ visible, adb: project.device.address, run, log, confirm });
  const { library, error } = session;
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => onTarget(library ? session.address : ""), [library, session.address, onTarget]);

  if (!library)
    return visible ? (
      <PlayerConnection
        session={session}
        device={project.device}
        onDeviceSettings={onDeviceSettings}
        ask={ask}
        confirm={confirm}
        log={log}
      />
    ) : null;

  return (
    <div className="pl pl-session">
      {visible && (
        <PlayerStatus session={session} library={library} ask={ask} confirm={confirm} log={log} />
      )}
      {error && (
        <div className="pl-error" role="alert">
          {error}
        </div>
      )}
      <div className={collapsed ? "library-split collapsed" : "library-split"}>
        <ProgramList visible={visible} session={session} library={library} project={project} {...host} />
        <aside className="preview-rail">
          <button
            className="preview-toggle"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? "显示播放器画面" : "收起画面并停止刷新"}
          </button>
          <PlayerPreview
            visible={visible && !collapsed}
            address={session.address}
            config={project.device}
            currentIndex={library.currentIndex}
            supported={library.previewSupported === true}
            operationBusy={session.operationBusy}
            mutation={session.mutation}
          />
        </aside>
      </div>
    </div>
  );
}
