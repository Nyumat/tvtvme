"use client";

import { cn } from "@/lib/utils";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

const WINDOW_THRESHOLD = 60;
const OVERSCAN_ROWS = 4;

type WindowedContentGridProps = {
  count: number;
  accessibleCount?: number;
  renderItem: (index: number) => ReactNode;
  getItemKey: (index: number) => string;
  className?: string;
  itemClassName?: string;
  style?: CSSProperties;
  /** Changing presentation invalidates measurements of previous card rows. */
  layoutKey?: string;
};

/** Window whole measured CSS-grid rows, keeping their scroll space and focused card. */
export function WindowedContentGrid({
  count,
  accessibleCount = count,
  renderItem,
  getItemKey,
  className,
  itemClassName,
  style,
  layoutKey = "grid",
}: WindowedContentGridProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const heightsRef = useRef(new Map<number, number>());
  const measuredColumnsRef = useRef(1);
  const [geometry, setGeometry] = useState({
    columns: 1,
    gap: 16,
    estimate: 320,
  });
  const [viewport, setViewport] = useState({ top: 0, bottom: 1000 });
  const [measured, setMeasured] = useState(false);
  const [allVisible, setAllVisible] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const [measurementVersion, setMeasurementVersion] = useState(0);
  const windowed = count > WINDOW_THRESHOLD && measured && !allVisible;
  const rowCount = Math.ceil(count / geometry.columns);

  const offsets = useMemo(() => {
    const result = [0];
    for (let row = 0; row < rowCount; row += 1) {
      result.push(
        result[row]! +
          (heightsRef.current.get(row) ?? geometry.estimate) +
          geometry.gap,
      );
    }
    return result;
  }, [rowCount, geometry, measurementVersion]);

  let startRow = 0;
  let endRow = rowCount;
  if (windowed) {
    // Binary search keeps scroll handling independent of the loaded card count.
    const rowAt = (position: number) => {
      let low = 0;
      let high = rowCount;
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (offsets[middle + 1]! <= position) low = middle + 1;
        else high = middle;
      }
      return low;
    };
    startRow = Math.max(0, rowAt(viewport.top) - OVERSCAN_ROWS);
    endRow = Math.min(rowCount, rowAt(viewport.bottom) + OVERSCAN_ROWS + 1);
  } else if (!measured && count > WINDOW_THRESHOLD && !allVisible) {
    endRow = Math.min(rowCount, WINDOW_THRESHOLD);
  }

  const rows: number[] = [];
  for (let row = startRow; row < endRow; row += 1) rows.push(row);
  if (windowed && focusedIndex !== null && focusedIndex < count) {
    const focusedRow = Math.floor(focusedIndex / geometry.columns);
    // Keep adjacent rows mounted so keyboard Tab can move across window boundaries.
    for (
      let row = Math.max(0, focusedRow - 1);
      row <= Math.min(rowCount - 1, focusedRow + 1);
      row += 1
    ) {
      if (!rows.includes(row)) rows.push(row);
    }
    rows.sort((a, b) => a - b);
  }
  const renderedRowsKey = rows.join(",");

  useEffect(() => {
    const node = gridRef.current;
    if (!node) return;
    heightsRef.current.clear();
    setMeasurementVersion((version) => version + 1);
    let frame: number | null = null;
    let lastColumns = 0;
    let lastWidth = -1;
    let stableEstimate = 320;
    const update = () => {
      frame = null;
      const styles = getComputedStyle(node);
      const columns = Math.max(
        1,
        styles.gridTemplateColumns.split(" ").filter(Boolean).length,
      );
      const gap = Number.parseFloat(styles.rowGap) || 0;
      const rect = node.getBoundingClientRect();
      if (lastColumns !== columns || Math.abs(lastWidth - rect.width) >= 1) {
        const first = node.querySelector<HTMLElement>("[data-window-index]");
        stableEstimate = Math.max(
          1,
          first?.getBoundingClientRect().height ?? 320,
        );
        lastColumns = columns;
        lastWidth = rect.width;
        heightsRef.current.clear();
        setMeasurementVersion((version) => version + 1);
      }
      setGeometry((current) =>
        current.columns === columns &&
        current.gap === gap &&
        Math.abs(current.estimate - stableEstimate) < 1
          ? current
          : { columns, gap, estimate: stableEstimate },
      );
      const step = stableEstimate + gap;
      const top = Math.floor(Math.max(0, -rect.top) / step) * step;
      const bottom =
        Math.ceil(Math.max(0, window.innerHeight - rect.top) / step) * step;
      setViewport((current) =>
        current.top === top && current.bottom === bottom
          ? current
          : { top, bottom },
      );
      setMeasured(true);
    };
    const schedule = () => {
      if (frame === null) frame = requestAnimationFrame(update);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(node);
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      observer.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [layoutKey]);

  useEffect(() => {
    const node = gridRef.current;
    if (!node) return;
    const measure = () => {
      if (measuredColumnsRef.current !== geometry.columns) {
        heightsRef.current.clear();
        measuredColumnsRef.current = geometry.columns;
      }
      const rowHeights = new Map<number, number>();
      node
        .querySelectorAll<HTMLElement>("[data-window-index]")
        .forEach((item) => {
          const row = Math.floor(
            Number(item.dataset.windowIndex) / geometry.columns,
          );
          rowHeights.set(
            row,
            Math.max(
              rowHeights.get(row) ?? 0,
              item.getBoundingClientRect().height,
            ),
          );
        });
      let changed = false;
      rowHeights.forEach((height, row) => {
        if (
          height > 0 &&
          Math.abs((heightsRef.current.get(row) ?? 0) - height) >= 1
        ) {
          heightsRef.current.set(row, height);
          changed = true;
        }
      });
      if (changed) setMeasurementVersion((version) => version + 1);
    };
    const observer = new ResizeObserver(measure);
    node
      .querySelectorAll<HTMLElement>("[data-window-index]")
      .forEach((item) => observer.observe(item));
    measure();
    return () => observer.disconnect();
  }, [geometry.columns, renderedRowsKey, count, layoutKey]);

  const children: ReactNode[] = [];
  let previousRow = -1;
  const appendSpacer = (fromRow: number, toRow: number) => {
    if (toRow <= fromRow) return;
    children.push(
      <div
        key={`space-${fromRow}`}
        aria-hidden="true"
        style={{
          gridColumn: "1 / -1",
          height: Math.max(
            0,
            offsets[toRow]! - offsets[fromRow]! - geometry.gap,
          ),
        }}
      />,
    );
  };
  for (const row of rows) {
    if (windowed) appendSpacer(previousRow + 1, row);
    for (
      let index = row * geometry.columns;
      index < Math.min(count, (row + 1) * geometry.columns);
      index += 1
    ) {
      children.push(
        <div
          key={getItemKey(index)}
          data-window-index={index}
          role={index < accessibleCount ? "listitem" : undefined}
          aria-hidden={index >= accessibleCount || undefined}
          aria-posinset={index < accessibleCount ? index + 1 : undefined}
          aria-setsize={index < accessibleCount ? accessibleCount : undefined}
          className={cn("min-w-0", itemClassName)}
        >
          {renderItem(index)}
        </div>,
      );
    }
    previousRow = row;
  }
  if (windowed) appendSpacer(previousRow + 1, rowCount);

  return (
    <>
      {accessibleCount > WINDOW_THRESHOLD ? (
        <button
          type="button"
          className="sr-only focus:not-sr-only focus:mb-4 focus:rounded-md focus:px-3 focus:py-2 focus:outline-2"
          onClick={() => setAllVisible((current) => !current)}
        >
          {allVisible ? "Show titles as you scroll" : "Show all loaded titles"}
        </button>
      ) : null}
      <div
        ref={gridRef}
        className={className}
        style={style}
        role="list"
        onFocusCapture={(event) => {
          const item = event.target.closest<HTMLElement>("[data-window-index]");
          if (item) setFocusedIndex(Number(item.dataset.windowIndex));
        }}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            setFocusedIndex(null);
        }}
      >
        {children}
      </div>
    </>
  );
}
