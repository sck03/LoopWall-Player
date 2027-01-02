import { localDate, scheduleActive } from "../../project";
import type { Region, Schedule } from "../../types";

export function weekOf(now: Date) {
  const first = new Date(now);
  first.setHours(12, 0, 0, 0);
  first.setDate(first.getDate() - ((first.getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => {
    const day = new Date(first);
    day.setDate(first.getDate() + i);
    return day;
  });
}

function minutes(value: string) {
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
}

function interval(s: Schedule, day: Date) {
  const date = localDate(day);
  if (
    (s.startDate && date < s.startDate) ||
    (s.endDate && date > s.endDate) ||
    (s.weekdays.length && !s.weekdays.includes(day.getDay() || 7))
  )
    return;
  const start = minutes(s.startTime || "00:00");
  const end = minutes(s.endTime || "23:59");
  return { start, end: end <= start ? end + 1440 : end };
}

// Include Sunday spill-over into Monday. Different regions may play simultaneously.
export function weekPlan(regions: Region[], now: Date) {
  const days = weekOf(now);
  const previous = new Date(days[0]);
  previous.setDate(previous.getDate() - 1);
  const conflicts = new Set<string>(),
    active = new Set<string>();
  const counts = days.map(() => 0);
  for (const region of regions) {
    const spans: { id: string; start: number; end: number }[] = [];
    let winner: Region["items"][number] | undefined;
    for (const item of region.items) {
      const schedule = item.schedule;
      if (!schedule) continue;
      if (scheduleActive(schedule, now) && (!winner || schedule.priority > winner.schedule!.priority))
        winner = item;
      for (const [i, day] of [previous, ...days].entries()) {
        const slot = interval(schedule, day);
        if (!slot) continue;
        const start = Math.max(0, (i - 1) * 1440 + slot.start);
        const end = Math.min(7 * 1440, (i - 1) * 1440 + slot.end);
        if (end <= start) continue;
        if (i > 0) counts[i - 1]++;
        spans.push({ id: item.id, start, end });
      }
    }
    if (winner) active.add(winner.id);
    else for (const i of region.items) if (!i.schedule) active.add(i.id);
    spans.sort((a, b) => a.start - b.start);
    let last: (typeof spans)[number] | undefined;
    for (const span of spans) {
      if (last && span.start < last.end && span.id !== last.id) {
        conflicts.add(last.id);
        conflicts.add(span.id);
      }
      if (!last || last.end < span.end) last = span;
    }
  }
  return { days, counts, active, conflicts };
}
