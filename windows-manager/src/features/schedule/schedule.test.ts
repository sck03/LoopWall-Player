import { expect, it } from "vitest";
import { newProject } from "../../types";
import { weekPlan } from "./schedule";

it("detects Sunday spillover only within the same region, and chooses the highest priority", () => {
  const base = newProject().regions[0];
  const row = (id: string, day: number, startTime: string, endTime: string, priority: number) => ({
    id,
    assetId: id,
    duration: "10s",
    repeat: "1",
    schedule: { weekdays: [day], startDate: "", endDate: "", startTime, endTime, priority },
  });
  const overnight = row("a", 7, "21:00", "02:00", 1);
  const morning = row("b", 1, "01:00", "03:00", 4);
  const plan = weekPlan(
    [
      { ...base, items: [overnight, morning] },
      { ...base, id: "2", items: [{ ...morning, id: "c" }] },
    ],
    new Date(2027, 0, 4, 1, 10),
  );
  expect(plan.conflicts).toEqual(new Set(["a", "b"]));
  expect(plan.active).toEqual(new Set(["b", "c"]));
  expect(plan.counts[0]).toBe(2);
});
