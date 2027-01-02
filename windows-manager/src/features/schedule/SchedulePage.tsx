import { useEffect, useMemo, useState } from "react";
import { CalendarDays, Pencil } from "lucide-react";
import { weekdayLabels } from "../../components/ScheduleFields";
import { VirtualList } from "../../components/VirtualList";
import { Button, Empty } from "../../components/ui";
import { localDate } from "../../project";
import { prettyTime, assetIcon } from "../../components/mediaLabels";
import type { Workspace } from "../editor/useWorkspace";
import { weekPlan } from "./schedule";

export function SchedulePage({ work }: { work: Workspace }) {
  const { project, assetMap, setPage, setSelectedItem, setSelectedRegion } = work;
  const [now, setNow] = useState(() => new Date());
  const [mode, setMode] = useState("all");
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(timer);
  }, []);
  const { days, counts, active, conflicts } = useMemo(
    () => weekPlan(project.regions, now),
    [project.regions, now],
  );
  const rows = project.regions
    .flatMap((region) => region.items.map((item) => ({ region, item })))
    .filter(
      ({ item }) =>
        mode === "all" ||
        (mode === "active"
          ? active.has(item.id)
          : mode === "conflict"
            ? conflicts.has(item.id)
            : !!item.schedule),
    );
  return (
    <section className="panel schedule-page">
      <div className="week-strip">
        {days.map((d, i) => (
          <div className={localDate(d) === localDate(now) ? "today" : ""} key={i}>
            <small>
              周{weekdayLabels[i]} · {d.getMonth() + 1}/{d.getDate()}
            </small>
            <b>{counts[i]} 项开始</b>
          </div>
        ))}
      </div>
      <div className="schedule-options">
        <strong>本周排期</strong>
        <span>按电脑当地时间估算，跨日时段归开始日。不同分区可同时播放。</span>
        <select aria-label="筛选排期" value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="all">全部播放项</option>
          <option value="active">当前生效</option>
          <option value="timed">仅定时</option>
          <option value="conflict">本周重叠 · {conflicts.size} 项</option>
        </select>
      </div>
      {rows.length ? (
        <VirtualList
          className="schedule-list"
          items={rows}
          label="节目排期"
          height={78}
          getKey={(r) => r.item.id}
        >
          {({ region, item }) => {
            const s = item.schedule,
              asset = assetMap.get(item.assetId);
            return (
              <div className="schedule-row">
                <span>{assetIcon(asset?.kind ?? "web")}</span>
                <div>
                  <b title={asset?.name}>{asset?.name || "缺失素材"}</b>
                  <small title={region.name}>
                    {region.name} · {prettyTime(item.duration)}
                  </small>
                </div>
                <div>
                  {s ? (s.startDate || "不限") + " 至 " + (s.endDate || "不限") : "默认轮播"}
                  <small>
                    {s?.weekdays.length
                      ? "周" + s.weekdays.map((d) => weekdayLabels[d - 1]).join("、")
                      : "每天"}
                  </small>
                </div>
                <div>
                  {s
                    ? s.startTime + " – " + s.endTime + (s.startTime >= s.endTime ? " 次日" : "")
                    : "指定时段外"}
                  {s && <small>优先级 {s.priority}</small>}
                </div>
                <div>
                  {active.has(item.id) ? <b className="current-tag">当前生效</b> : "待播"}
                  {conflicts.has(item.id) && <small className="amber-text">本周有重叠</small>}
                </div>
                <Button
                  kind="small"
                  onClick={() => {
                    setSelectedRegion(region.id);
                    setSelectedItem(item.id);
                    setPage("editor");
                  }}
                >
                  <Pencil size={14} />
                  编辑
                </Button>
              </div>
            );
          }}
        </VirtualList>
      ) : (
        <Empty
          icon={<CalendarDays size={24} />}
          title="没有对应播放项"
          detail="在播放列表中为素材设置日期、星期和时段。"
        />
      )}
      <p>同一分区重叠时优先播放数值较高的排期。相同优先级按列表顺序选择，定时切回由播放器独立执行。</p>
    </section>
  );
}
