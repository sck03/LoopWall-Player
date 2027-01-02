import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

export function visibleRange(total: number, top: number, height: number, rowHeight: number) {
  const start = Math.max(
    0,
    Math.min(total - Math.ceil(height / rowHeight), Math.floor(top / rowHeight)) - 4,
  );
  return [start, Math.min(total, start + Math.ceil(height / rowHeight) + 9)] as const;
}

type Options<T> = {
  items: readonly T[];
  height: number;
  label: string;
  className?: string;
  active?: number;
  getKey: (item: T) => string;
  children: (item: T, index: number) => ReactNode;
};

// Fixed row geometry keeps a 4,096-file listing keyboard-accessible without mounting every row.
export function VirtualList<T>({
  items,
  height,
  label,
  className = "",
  active,
  getKey,
  children,
}: Options<T>) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [viewport, setViewport] = useState(320);
  useLayoutEffect(() => {
    const host = ref.current!;
    const resize = new ResizeObserver(() => setViewport(host.clientHeight));
    resize.observe(host);
    return () => resize.disconnect();
  }, []);
  useLayoutEffect(() => {
    const host = ref.current!;
    if (active == null || active < 0) return;
    if (active * height < host.scrollTop) host.scrollTop = active * height;
    else if ((active + 1) * height > host.scrollTop + host.clientHeight)
      host.scrollTop = (active + 1) * height - host.clientHeight;
    setTop(host.scrollTop);
  }, [active, height]);
  const [start, end] = visibleRange(items.length, top, viewport, height);
  return (
    <div
      ref={ref}
      className={`virtual-list ${className}`}
      role="list"
      aria-label={label}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
      onKeyDown={(e) => {
        const step = { ArrowDown: 1, ArrowUp: -1, Home: -items.length, End: items.length }[e.key];
        if (!step || !(e.target instanceof HTMLElement) || e.target.closest("input,select,textarea"))
          return;
        const row = e.target.closest<HTMLElement>("[data-row]");
        if (!row) return;
        e.preventDefault();
        const index = Math.min(items.length - 1, Math.max(0, Number(row.dataset.row) + step));
        const host = ref.current!;
        if (
          index * height < host.scrollTop ||
          (index + 1) * height > host.scrollTop + host.clientHeight
        ) {
          host.scrollTop = Math.max(0, index * height - host.clientHeight / 2);
          setTop(host.scrollTop);
        }
        requestAnimationFrame(() =>
          host
            .querySelector<HTMLElement>(
              `[data-row="${index}"] :is(button:not(:disabled),input,[tabindex="0"])`,
            )
            ?.focus(),
        );
      }}
    >
      <div style={{ height: items.length * height, position: "relative" }}>
        {items.slice(start, end).map((item, i) => {
          const index = start + i;
          return (
            <div
              key={getKey(item)}
              data-row={index}
              role="listitem"
              aria-posinset={index + 1}
              aria-setsize={items.length}
              style={{ position: "absolute", top: index * height, left: 0, right: 0, height }}
            >
              {children(item, index)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
