import type { Project, Schedule } from "./types";

/** Project orientation changes layout coordinates, never Android display rotation. */
export function resizeProject(
  project: Project,
  width: number,
  height: number,
): Project {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 16 ||
    height < 16 ||
    width > 16384 ||
    height > 16384
  ) {
    throw new Error("画布尺寸应为 16–16384 之间的整数像素");
  }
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
  if (start > end && minute < end) anchor.setDate(anchor.getDate() - 1);
  const date = localDate(anchor);
  const inTime =
    start === end ||
    (start < end
      ? minute >= start && minute < end
      : minute >= start || minute < end);
  return (
    inTime &&
    (!schedule.startDate || date >= schedule.startDate) &&
    (!schedule.endDate || date <= schedule.endDate) &&
    (!schedule.weekdays.length ||
      schedule.weekdays.includes(anchor.getDay() || 7))
  );
}

export function localDate(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
