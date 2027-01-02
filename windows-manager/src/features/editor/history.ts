import { deviceIdentity } from "../../project";
import { newProject, type Project } from "../../types";

export function initialHistory(project = newProject(), clean = true) {
  return {
    project,
    past: [] as Project[],
    future: [] as Project[],
    saved: clean ? project : null,
    revision: 0,
    deviceEpoch: 0,
  };
}
export type History = ReturnType<typeof initialHistory>;
type Change =
  | { kind: "edit"; transform: (p: Project) => Project }
  | { kind: "load"; project: Project; clean: boolean }
  | { kind: "saved"; snapshot: Project }
  | { kind: "undo" | "redo" };

function trim(past: Project[]) {
  // Changed raw XML strings cannot share storage. Cap those separately from cheap geometry edits.
  const raw = new Set<string>();
  let size = 0;
  for (let i = past.length - 1; i >= 0; i--) {
    const text = past[i].rawSmil;
    if (text && !raw.has(text)) {
      size += text.length;
      if (size > 24 * 1024 * 1024 && i < past.length - 1) return past.slice(i + 1);
      raw.add(text);
    }
  }
  return past;
}

export function changeHistory(state: History, action: Change): History {
  const { project, past, future, deviceEpoch, revision } = state;
  if (action.kind === "load")
    return {
      ...initialHistory(action.project, action.clean),
      revision: revision + 1,
      deviceEpoch: deviceEpoch + 1,
    };
  if (action.kind === "saved") return { ...state, saved: action.snapshot };
  const next =
    action.kind === "undo"
      ? past.at(-1)
      : action.kind === "edit"
        ? action.transform(project)
        : future[0];
  if (!next || next === project) return state;
  const changed =
    project.device !== next.device && deviceIdentity(project.device) !== deviceIdentity(next.device);
  return {
    ...state,
    project: next,
    revision: revision + 1,
    deviceEpoch: deviceEpoch + Number(changed),
    past: action.kind === "undo" ? past.slice(0, -1) : trim([...past.slice(-49), project]),
    future:
      action.kind === "undo" ? [project, ...future] : action.kind === "redo" ? future.slice(1) : [],
  };
}
