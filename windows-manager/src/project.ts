import type { Project, Region, Schedule } from "./types";

/** Project orientation changes layout coordinates, never Android display rotation. */
export function resizeProject(project: Project, width: number, height: number): Project {
  if (!validDimensions(width, height)) throw new Error("画布尺寸应为 1–32768 之间的整数像素");
  const sx = width / project.width,
    sy = height / project.height;
  return {
    ...project,
    width,
    height,
    regions: project.regions.map((region) => ({
      ...region,
      x: Math.round(region.x * sx),
      y: Math.round(region.y * sy),
      width: Math.max(1, Math.round(region.width * sx)),
      height: Math.max(1, Math.round(region.height * sy)),
    })),
  };
}

/** Overnight windows belong to the date and weekday on which they start. */
export function scheduleActive(schedule: Schedule, now: Date): boolean {
  const [sh, sm] = (schedule.startTime || "00:00").split(":").map(Number);
  const [eh, em] = (schedule.endTime || "23:59").split(":").map(Number);
  const minute = now.getHours() * 60 + now.getMinutes(),
    start = sh * 60 + sm,
    end = eh * 60 + em;
  const anchor = new Date(now);
  if (start >= end && minute < end) anchor.setDate(anchor.getDate() - 1);
  const date = localDate(anchor);
  const inTime =
    start === end || (start < end ? minute >= start && minute < end : minute >= start || minute < end);
  return (
    inTime &&
    (!schedule.startDate || date >= schedule.startDate) &&
    (!schedule.endDate || date <= schedule.endDate) &&
    (!schedule.weekdays.length || schedule.weekdays.includes(anchor.getDay() || 7))
  );
}

export function localDate(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function validDimensions(width: number, height: number) {
  return [width, height].every((n) => Number.isInteger(n) && n >= 1 && n <= 32768);
}

export function moveItem(region: Region, id: string, offset: -1 | 1): Region {
  const from = region.items.findIndex((item) => item.id === id);
  const to = from + offset;
  if (from < 0 || to < 0 || to >= region.items.length) return region;
  const items = region.items.slice();
  [items[from], items[to]] = [items[to], items[from]];
  return { ...region, items };
}

export function assetUsage(regions: Region[]) {
  const usage = new Map<string, number>();
  for (const region of regions) {
    for (const item of region.items) usage.set(item.assetId, (usage.get(item.assetId) ?? 0) + 1);
  }
  return usage;
}

export function projectXml(project: Project, generated?: string) {
  return project.smilMode === "preserve"
    ? (project.rawSmil ?? project.importedXml ?? "")
    : (generated ?? "");
}

export function deviceIdentity({
  address,
  root,
  adbPath,
  activity,
  packageName,
  smilPath,
}: Project["device"]) {
  return JSON.stringify([address, root, adbPath, activity, packageName, smilPath]);
}
