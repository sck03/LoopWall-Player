import type { Schedule } from "../types";
import { FieldRow, Num } from "./ui";

export const weekdayLabels = ["一", "二", "三", "四", "五", "六", "日"];

export function ScheduleFields({
  value: s,
  onChange,
  disabled,
}: {
  value: Schedule;
  onChange: (s: Schedule) => void;
  disabled: boolean;
}) {
  return (
    <div className="schedule-fields">
      <div className="field-grid">
        <FieldRow label="开始日期">
          <input
            type="date"
            value={s.startDate}
            disabled={disabled}
            onChange={(e) => onChange({ ...s, startDate: e.target.value })}
          />
        </FieldRow>
        <FieldRow label="结束日期">
          <input
            type="date"
            value={s.endDate}
            disabled={disabled}
            onChange={(e) => onChange({ ...s, endDate: e.target.value })}
          />
        </FieldRow>
      </div>
      <span className="small-label">播放星期（全不选表示每天）</span>
      <div className="weekdays">
        {weekdayLabels.map((d, i) => (
          <button
            key={d}
            disabled={disabled}
            className={s.weekdays.includes(i + 1) ? "selected" : ""}
            onClick={() =>
              onChange({
                ...s,
                weekdays: s.weekdays.includes(i + 1)
                  ? s.weekdays.filter((n) => n !== i + 1)
                  : [...s.weekdays, i + 1].sort(),
              })
            }
          >
            {d}
          </button>
        ))}
      </div>
      <div className="field-grid">
        <FieldRow label="每日开始">
          <input
            type="time"
            value={s.startTime}
            disabled={disabled}
            onChange={(e) => onChange({ ...s, startTime: e.target.value })}
          />
        </FieldRow>
        <FieldRow label="每日结束">
          <input
            type="time"
            value={s.endTime}
            disabled={disabled}
            onChange={(e) => onChange({ ...s, endTime: e.target.value })}
          />
        </FieldRow>
      </div>
      {s.startTime && s.endTime && s.startTime >= s.endTime && (
        <p className="field-hint amber-text">
          {s.startTime === s.endTime ? "起止时间相同，从开始时刻持续 24 小时。" : "跨午夜，结束于次日。"}
          日期与星期按开始日计算。
        </p>
      )}
      {s.startDate && s.endDate && s.startDate > s.endDate && (
        <p role="alert">结束日期不能早于开始日期。</p>
      )}
      <FieldRow label="重叠时的优先级（高数值优先）">
        <Num
          disabled={disabled}
          value={s.priority}
          min={0}
          max={999}
          onChange={(priority) => onChange({ ...s, priority })}
        />
      </FieldRow>
    </div>
  );
}
