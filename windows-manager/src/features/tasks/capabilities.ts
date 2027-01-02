// Cancellation is advertised only while a cooperative backend operation is actually in flight.
const cancellableCommands = new Set([
  "connect_device",
  "list_directory",
  "directory_usage",
  "list_backups",
  "get_app_status",
  "upload_path",
  "download_path",
  "deploy_project",
  "list_android_releases",
  "download_android_asset",
]);
export function supportsCancel(command: string, args?: Record<string, unknown>) {
  if (command !== "manage_programs") return cancellableCommands.has(command);
  const op = (args?.action as { op?: string } | undefined)?.op;
  return op === "check" || op === "upload" || op === "download";
}

type Listener = (active: boolean) => void;
const listeners = new Set<Listener>();
let active = 0;
export function watchActivity(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function activity(start: boolean) {
  active = Math.max(0, active + (start ? 1 : -1));
  for (const notify of listeners) notify(active > 0);
}
