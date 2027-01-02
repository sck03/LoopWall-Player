import { useLayoutEffect, useRef, type ReactNode } from "react";

type Props = { title: string; children: ReactNode; dismiss: () => void; preview?: boolean };

// Native dialogs trap tab focus and restore the launching control when closed.
export function Modal({ title, children, dismiss, preview = false }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const host = ref.current!;
    host.showModal();
    host.querySelector<HTMLElement>("input,select,textarea")?.focus();
    return () => host.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={preview ? "modal-backdrop preview-backdrop" : "modal-backdrop"}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      onMouseDown={(event) => {
        if (!preview && event.target === event.currentTarget) dismiss();
      }}
    >
      {children}
    </dialog>
  );
}
