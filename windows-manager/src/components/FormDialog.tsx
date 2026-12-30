import { useState } from "react";
import { Check, Trash2, X } from "lucide-react";
import { Button, FieldRow, IconButton } from "./ui";

export type Field = {
  key: string;
  label: string;
  value?: string;
  placeholder?: string;
  type?: string;
  hint?: string;
  options?: { value: string; label: string }[];
};
export type DialogSpec = {
  title: string;
  description?: string;
  fields: Field[];
  danger?: boolean;
  submit?: string;
  resolve: (v: Record<string, string> | null) => void;
};

export function FormDialog({ spec, close }: { spec: DialogSpec; close: () => void }) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(spec.fields.map((f) => [f.key, f.value || ""])),
  );
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          spec.resolve(null);
          close();
        }
      }}
    >
      <form
        className="modal form-modal"
        onSubmit={(e) => {
          e.preventDefault();
          spec.resolve(values);
          close();
        }}
      >
        <div className="modal-title">
          <h2>{spec.title}</h2>
          <IconButton
            title="关闭"
            onClick={() => {
              spec.resolve(null);
              close();
            }}
          >
            <X size={20} />
          </IconButton>
        </div>
        {spec.description && (
          <p className="dialog-description">{spec.description}</p>
        )}
        {spec.fields.map((f) => (
          <FieldRow key={f.key} label={f.label} hint={f.hint}>
            {f.options ? (
              <select
                value={values[f.key]}
                onChange={(e) =>
                  setValues({ ...values, [f.key]: e.target.value })
                }
              >
                {f.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                autoFocus={f === spec.fields[0]}
                type={f.type || "text"}
                value={values[f.key]}
                placeholder={f.placeholder}
                onChange={(e) =>
                  setValues({ ...values, [f.key]: e.target.value })
                }
              />
            )}
          </FieldRow>
        ))}
        <div className="modal-actions">
          <Button
            onClick={() => {
              spec.resolve(null);
              close();
            }}
          >
            取消
          </Button>
          <Button type="submit" kind={spec.danger ? "danger" : "primary"}>
            {spec.danger ? <Trash2 size={15} /> : <Check size={16} />}{" "}
            {spec.submit || "确定"}
          </Button>
        </div>
      </form>
    </div>
  );
}
