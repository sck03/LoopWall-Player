import { useCallback, useRef, useState } from "react";
import { changeHistory, initialHistory } from "./history";
import type { Project } from "../../types";

export function useProjectHistory() {
  const [state, setState] = useState(initialHistory);
  const current = useRef(state);
  const projectRef = useRef(state.project);
  const dirtyRef = useRef(false);
  const dispatch = useCallback((action: Parameters<typeof changeHistory>[1]) => {
    const next = changeHistory(current.current, action);
    current.current = next;
    projectRef.current = next.project;
    dirtyRef.current = next.project !== next.saved;
    setState(next);
  }, []);
  const edit = useCallback(
    (transform: (p: Project) => Project) => dispatch({ kind: "edit", transform }),
    [dispatch],
  );
  const reset = useCallback(
    (project: Project, clean = true) => dispatch({ kind: "load", project, clean }),
    [dispatch],
  );
  return {
    ...state,
    projectRef,
    dirtyRef,
    dirty: state.project !== state.saved,
    edit,
    reset,
    undo: () => dispatch({ kind: "undo" }),
    redo: () => dispatch({ kind: "redo" }),
    markSaved: (snapshot: Project) => dispatch({ kind: "saved", snapshot }),
    current,
  };
}
