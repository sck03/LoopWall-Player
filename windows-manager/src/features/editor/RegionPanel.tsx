import { Layers3, Plus, Trash2 } from "lucide-react";
import { IconButton, FieldRow, Num } from "../../components/ui";
import { colors } from "../../components/mediaLabels";
import type { Region } from "../../types";
import type { Workspace } from "./useWorkspace";

export function RegionPanel({ work }: { work: Workspace }) {
  const {
    project,
    locked,
    region,
    addRegion,
    setSelectedRegion,
    setSelectedItem,
    removeRegion,
    updateRegion,
  } = work;
  return (
    <section className="panel regions-panel">
      <div className="panel-heading">
        <div>
          <Layers3 size={17} />
          <b>播放分区</b>
          <span className="counter">{project.regions.length}</span>
        </div>
        <IconButton title="添加分区" onClick={() => void addRegion()} disabled={locked}>
          <Plus size={18} />
        </IconButton>
      </div>
      <div className="region-tabs">
        {project.regions.map((r, i) => (
          <button
            key={r.id}
            className={r.id === region?.id ? "selected" : ""}
            onClick={() => {
              setSelectedRegion(r.id);
              setSelectedItem("");
            }}
          >
            <i style={{ background: colors[i % colors.length] }} />
            <span>{r.name}</span>
            <small>{r.items.length}</small>
          </button>
        ))}
      </div>
      {region && (
        <details key={region.id} className="region-properties" open={!region.items.length}>
          <summary>
            分区属性 · {region.width} × {region.height}　({region.x}, {region.y})
          </summary>
          <div className="section-line">
            <span>位置、显示与循环</span>
            <IconButton title="删除分区" onClick={() => void removeRegion()} disabled={locked} danger>
              <Trash2 size={14} />
            </IconButton>
          </div>
          <FieldRow label="名称">
            <input
              value={region.name}
              disabled={locked}
              onChange={(e) =>
                updateRegion((r) => ({
                  ...r,
                  name: e.target.value,
                }))
              }
            />
          </FieldRow>
          <div className="field-grid four">
            <FieldRow label="X">
              <Num
                disabled={locked}
                value={region.x}
                max={project.width - 1}
                onChange={(x) => updateRegion((r) => ({ ...r, x }))}
              />
            </FieldRow>
            <FieldRow label="Y">
              <Num
                disabled={locked}
                value={region.y}
                max={project.height - 1}
                onChange={(y) => updateRegion((r) => ({ ...r, y }))}
              />
            </FieldRow>
            <FieldRow label="宽度">
              <Num
                disabled={locked}
                value={region.width}
                min={1}
                onChange={(width) => updateRegion((r) => ({ ...r, width }))}
              />
            </FieldRow>
            <FieldRow label="高度">
              <Num
                disabled={locked}
                value={region.height}
                min={1}
                onChange={(height) => updateRegion((r) => ({ ...r, height }))}
              />
            </FieldRow>
          </div>
          <div className="field-grid">
            <FieldRow label="缩放方式">
              <select
                value={region.fit}
                disabled={locked}
                onChange={(e) =>
                  updateRegion((r) => ({
                    ...r,
                    fit: e.target.value as Region["fit"],
                  }))
                }
              >
                <option value="meet">完整显示（留边）</option>
                <option value="slice">填满裁切</option>
                <option value="fill">拉伸填满</option>
              </select>
            </FieldRow>
            <FieldRow label="层次 Z">
              <Num
                disabled={locked}
                value={region.z}
                min={-999}
                max={999}
                onChange={(z) => updateRegion((r) => ({ ...r, z }))}
              />
            </FieldRow>
          </div>
          <FieldRow label="列表循环">
            <select
              value={region.repeat}
              disabled={locked}
              onChange={(e) =>
                updateRegion((r) => ({
                  ...r,
                  repeat: e.target.value,
                }))
              }
            >
              {!["indefinite", "1", "2", "3", "5", "10"].includes(region.repeat) && (
                <option value={region.repeat}>循环 {region.repeat} 次</option>
              )}
              <option value="indefinite">持续循环</option>
              <option value="1">播放一次</option>
              <option value="2">循环 2 次</option>
              <option value="3">循环 3 次</option>
              <option value="5">循环 5 次</option>
              <option value="10">循环 10 次</option>
            </select>
          </FieldRow>
        </details>
      )}
    </section>
  );
}
