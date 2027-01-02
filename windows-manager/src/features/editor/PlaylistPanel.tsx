import { Play, Plus, Film, CalendarDays, ChevronRight, ArrowUp, ArrowDown, Trash2 } from "lucide-react";
import { Button, Empty, IconButton, FieldRow } from "../../components/ui";
import { VirtualList } from "../../components/VirtualList";
import { prettyTime, assetIcon } from "../../components/mediaLabels";
import { ScheduleFields } from "../../components/ScheduleFields";
import { durationMs } from "../../timing";
import { moveItem } from "../../project";
import type { Workspace } from "./useWorkspace";

export function PlaylistPanel({ work }: { work: Workspace }) {
  const {
    region,
    locked,
    item,
    itemAsset,
    setPage,
    setSelectedItem,
    assetMap,
    updateRegion,
    updateItem,
    setSchedule,
    setPreview,
    setPlaying,
  } = work;
  return (
    <section className="panel playlist-panel">
      <div className="panel-heading">
        <div>
          <Play size={17} />
          <b>播放列表</b>
          <span className="counter">{region?.items.length || 0}</span>
        </div>
        <button className="text-btn" onClick={() => setPage("assets")}>
          选择素材 <Plus size={14} />
        </button>
      </div>
      {!region?.items.length ? (
        <Empty
          icon={<Film size={25} />}
          title="播放列表还是空的"
          detail="导入图片、视频或网页，然后添加到此分区。"
          action={
            <Button kind="soft" onClick={() => setPage("assets")}>
              <Plus size={15} />
              选择素材
            </Button>
          }
        />
      ) : (
        <VirtualList
          className="playlist"
          label="分区播放列表"
          items={region.items}
          height={62}
          active={region.items.findIndex((i) => i.id === item?.id)}
          getKey={(i) => i.id}
        >
          {(i, index) => {
            const a = assetMap.get(i.assetId);
            return (
              <button
                key={i.id}
                className={`playlist-item ${i.id === item?.id ? "selected" : ""}`}
                onClick={() => setSelectedItem(i.id)}
              >
                <span className="playlist-index">{String(index + 1).padStart(2, "0")}</span>
                <span className={`asset-icon ${a?.kind}`}>{assetIcon(a?.kind || "web")}</span>
                <span className="playlist-copy">
                  <b>{a?.name || "资源缺失"}</b>
                  <small>
                    {prettyTime(i.duration)}
                    {i.schedule ? " · 定时播放" : ""}
                    {i.repeat !== "1" ? " · ×" + i.repeat : ""}
                  </small>
                </span>
                {i.schedule ? <CalendarDays size={15} /> : <ChevronRight size={15} />}
              </button>
            );
          }}
        </VirtualList>
      )}
      {item && itemAsset && (
        <div className="item-properties">
          <div className="section-line">
            <span>播放项设置</span>
            <div>
              <IconButton
                title="上移播放项"
                disabled={locked || region.items[0]?.id === item.id}
                onClick={() => updateRegion((r) => moveItem(r, item.id, -1))}
              >
                <ArrowUp size={14} />
              </IconButton>
              <IconButton
                title="下移播放项"
                disabled={locked || region.items.at(-1)?.id === item.id}
                onClick={() => updateRegion((r) => moveItem(r, item.id, 1))}
              >
                <ArrowDown size={14} />
              </IconButton>
              <IconButton
                title="移除此播放项"
                disabled={locked}
                danger
                onClick={() => {
                  updateRegion((r) => ({
                    ...r,
                    items: r.items.filter((i) => i.id !== item.id),
                  }));
                  setSelectedItem("");
                }}
              >
                <Trash2 size={14} />
              </IconButton>
            </div>
          </div>
          <div className="field-grid">
            <FieldRow label="播放时长">
              <select
                value={
                  ["", "media", "indefinite"].includes(item.duration)
                    ? item.duration || "media"
                    : "custom"
                }
                disabled={locked}
                onChange={(e) =>
                  updateItem((i) => ({
                    ...i,
                    duration: e.target.value === "custom" ? "10s" : e.target.value,
                  }))
                }
              >
                <option value="custom">指定时长</option>
                {itemAsset.kind === "video" && <option value="media">视频完整播放</option>}
                <option value="indefinite">持续显示</option>
              </select>
            </FieldRow>
            <FieldRow label="单项循环">
              <input
                value={item.repeat}
                disabled={locked}
                placeholder="1 / indefinite"
                onChange={(e) =>
                  updateItem((i) => ({
                    ...i,
                    repeat: e.target.value,
                  }))
                }
              />
            </FieldRow>
          </div>
          {!["", "media", "indefinite"].includes(item.duration) && (
            <FieldRow label="时长（秒）">
              <input
                type="number"
                min="0.001"
                step="0.001"
                value={durationMs(item.duration) ? durationMs(item.duration)! / 1000 : ""}
                disabled={locked}
                onChange={(e) =>
                  updateItem((i) => ({
                    ...i,
                    duration: e.target.value + "s",
                  }))
                }
              />
            </FieldRow>
          )}
          {itemAsset.kind !== "web" && (
            <label
              className="check-row"
              title={'导出 fill="transition"。由播放器保留画面，实际效果取决于设备。'}
            >
              <input
                type="checkbox"
                checked={!!item.transitionFill}
                disabled={locked}
                onChange={(e) => {
                  const transitionFill = e.target.checked;
                  updateItem((i) => ({ ...i, transitionFill }));
                }}
              />
              <span>切换时保留画面至下一项</span>
            </label>
          )}
          <label className="check-row">
            <input
              type="checkbox"
              checked={!!item.schedule}
              disabled={locked}
              onChange={(e) => void setSchedule(e.target.checked)}
            />
            <span>为此内容指定日期与时段</span>
            <CalendarDays size={15} />
          </label>
          {item.schedule && (
            <ScheduleFields
              value={item.schedule}
              disabled={locked}
              onChange={(schedule) => updateItem((i) => ({ ...i, schedule }))}
            />
          )}
          <Button
            className="full"
            onClick={() => {
              setPreview({ asset: itemAsset });
              setPlaying(true);
            }}
          >
            <Play size={15} />
            预览此内容
          </Button>
        </div>
      )}
    </section>
  );
}
