import type { Project } from "../types";
import { PlayerConnection } from "./programs/PlayerConnection";
import { PlayerStatus } from "./programs/PlayerStatus";
import { PlayerPreview } from "./programs/PlayerPreview";
import { ProgramList } from "./programs/ProgramList";
import { useProgramSession, type LibraryHost } from "./programs/useProgramSession";
import "./ProgramLibrary.css";

type Props = LibraryHost & {
  visible: boolean;
  project: Project;
  onDeviceSettings: () => void;
};

export function ProgramLibrary({ visible, project, onDeviceSettings, ...host }: Props) {
  const { run, log, ask, confirm } = host;
  const session = useProgramSession({visible, adb:project.device.address, run, log, confirm});
  const { library, error } = session;

  if (!library) return <PlayerConnection session={session} device={project.device}
    onDeviceSettings={onDeviceSettings} ask={ask} confirm={confirm} log={log}/>;

  return <div className="pl">
    <PlayerStatus session={session} library={library} ask={ask} confirm={confirm} log={log}/>
    {error && <div className="pl-error" role="alert">{error}</div>}
    <PlayerPreview visible={visible} address={session.address} config={project.device} currentIndex={library.currentIndex}
      supported={library.previewSupported === true} operationBusy={session.operationBusy} mutation={session.mutation}/>
    <ProgramList session={session} library={library} project={project} {...host}/>
  </div>;
}
