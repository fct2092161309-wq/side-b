import { useRef, useState, type PointerEvent } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { JournalEntry, MoodId } from '../types/journal';
import { MOOD_MAP } from '../types/journal';
import { buildMonthlyMoodDots } from '../lib/date';

export interface DateRange {
  start: string;
  end: string;
}

interface MonthlyMoodRibbonProps {
  entries: JournalEntry[];
  /** 每日心情优先于条目心情点亮当月圆点 */
  dailyMoods?: Record<string, MoodId>;
  /** 当前日期区间筛选（null = 全部） */
  dateRange: DateRange | null;
  onDateRangeChange: (range: DateRange | null) => void;
}

/**
 * 本月点阵合并日期筛选（Side B spec §2 层 2）：点击单日或按住横向划选
 * 一段日期区间即时过滤照片堆；再点已选单日 / 点空白 / 月份旁小叉恢复全部。
 * 点阵为单色暖墨系统（无心情彩色）：无记录极淡暖灰、有记录暖咖墨色、
 * 多条更深一档、今天带柔和暖墨外环；选中区间以暖色连接胶囊呈现。
 */
export function MonthlyMoodRibbon({
  entries,
  dailyMoods,
  dateRange,
  onDateRangeChange,
}: MonthlyMoodRibbonProps) {
  const now = new Date();
  const [cursor, setCursor] = useState({ year: now.getFullYear(), month: now.getMonth() });
  const [drag, setDrag] = useState<{ anchor: number; current: number } | null>(null);

  const rowRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef({ active: false, pointerId: -1, downX: 0, moved: false, lastIndex: 0 });

  const dots = buildMonthlyMoodDots(entries, cursor.year, cursor.month, now, dailyMoods);

  const shiftMonth = (delta: number): void => {
    setCursor(({ year, month }) => {
      const next = new Date(year, month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  const indexFromX = (clientX: number): number => {
    const row = rowRef.current;
    if (!row || dots.length === 0) return 0;
    const rect = row.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = (clientX - rect.left) / rect.width;
    return Math.max(0, Math.min(Math.floor(ratio * dots.length), dots.length - 1));
  };

  const selectDay = (dayKey: string): void => {
    if (dateRange && dateRange.start === dayKey && dateRange.end === dayKey) {
      onDateRangeChange(null);
    } else {
      onDateRangeChange({ start: dayKey, end: dayKey });
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const gesture = gestureRef.current;
    gesture.active = true;
    gesture.pointerId = event.pointerId;
    gesture.downX = event.clientX;
    gesture.moved = false;
    gesture.lastIndex = indexFromX(event.clientX);
    setDrag({ anchor: gesture.lastIndex, current: gesture.lastIndex });
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const gesture = gestureRef.current;
    if (!gesture.active || event.pointerId !== gesture.pointerId) return;
    if (!gesture.moved && Math.abs(event.clientX - gesture.downX) > 4) gesture.moved = true;
    const index = indexFromX(event.clientX);
    gesture.lastIndex = index;
    setDrag((prev) => (prev ? { ...prev, current: index } : prev));
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    const gesture = gestureRef.current;
    if (!gesture.active || event.pointerId !== gesture.pointerId) return;
    gesture.active = false;
    setDrag(null);
    if (gesture.moved) {
      const anchor = indexFromX(gesture.downX);
      const from = Math.min(anchor, gesture.lastIndex);
      const to = Math.max(anchor, gesture.lastIndex);
      if (dots[from] && dots[to]) {
        onDateRangeChange({ start: dots[from].dayKey, end: dots[to].dayKey });
      }
      return;
    }
    const dot = dots[indexFromX(gesture.downX)];
    if (dot) selectDay(dot.dayKey);
  };

  const onPointerCancel = (): void => {
    gestureRef.current.active = false;
    setDrag(null);
  };

  const tooltipFor = (index: number): string => {
    const dot = dots[index];
    return `${cursor.month + 1}月${dot.day}日${dot.mood ? ` · ${MOOD_MAP[dot.mood].label}` : ''}`;
  };

  /* 高亮胶囊：拖动中显示临时区间，否则显示已提交筛选与当月的交集 */
  const rangeStartKey = drag ? dots[Math.min(drag.anchor, drag.current)]?.dayKey : dateRange?.start;
  const rangeEndKey = drag ? dots[Math.max(drag.anchor, drag.current)]?.dayKey : dateRange?.end;
  let capStart = -1;
  let capEnd = -1;
  if (rangeStartKey && rangeEndKey) {
    capStart = dots.findIndex((dot) => dot.dayKey >= rangeStartKey);
    for (let i = dots.length - 1; i >= 0; i--) {
      if (dots[i].dayKey <= rangeEndKey) {
        capEnd = i;
        break;
      }
    }
    if (capStart < 0 || capEnd < capStart) {
      capStart = -1;
      capEnd = -1;
    }
  }
  const hasCap = capStart >= 0;
  const inRange = (dayKey: string): boolean =>
    Boolean(rangeStartKey && rangeEndKey && dayKey >= rangeStartKey && dayKey <= rangeEndKey);

  const dragLabel = drag
    ? drag.anchor === drag.current
      ? tooltipFor(drag.current)
      : `${cursor.month + 1}月${dots[Math.min(drag.anchor, drag.current)].day}日 – ${
          cursor.month + 1
        }月${dots[Math.max(drag.anchor, drag.current)].day}日`
    : null;

  return (
    <div
      className="flex h-7 items-center gap-2"
      aria-label="本月印记点阵"
      onClick={(event) => {
        if (event.target === event.currentTarget && dateRange) onDateRangeChange(null);
      }}
    >
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={() => shiftMonth(-1)}
          aria-label="上个月"
          className="rounded-full p-0.5 text-muted transition-colors hover:text-primary"
        >
          <ChevronLeft size={14} />
        </button>
        <span className="min-w-[64px] text-center text-meta tabular-nums text-muted">
          {cursor.year}年{cursor.month + 1}月
        </span>
        <button
          type="button"
          onClick={() => shiftMonth(1)}
          aria-label="下个月"
          className="rounded-full p-0.5 text-muted transition-colors hover:text-primary"
        >
          <ChevronRight size={14} />
        </button>
        {dateRange && !drag && (
          <button
            type="button"
            onClick={() => onDateRangeChange(null)}
            aria-label="清除日期筛选"
            className="ml-0.5 rounded-full p-0.5 text-muted transition-colors hover:text-primary"
          >
            <X size={12} strokeWidth={1.5} />
          </button>
        )}
      </div>
      <div
        ref={rowRef}
        role="group"
        aria-label="日期筛选：点选单日或按住横向划选区间，过滤下方照片堆"
        className={`relative flex min-w-0 flex-1 touch-none select-none items-center justify-between ${
          drag ? 'cursor-grabbing' : 'cursor-grab'
        }`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        {hasCap && (
          <span
            aria-hidden
            className="ribbon-range pointer-events-none absolute top-1/2 h-6 -translate-y-1/2 rounded-full"
            style={{
              left: `${(capStart / dots.length) * 100}%`,
              width: `${((capEnd - capStart + 1) / dots.length) * 100}%`,
            }}
          />
        )}
        {dots.map((dot, index) => {
          const tooltip = tooltipFor(index);
          const selected = inRange(dot.dayKey);
          const scrubbed = drag?.current === index;
          /* 单色暖墨：浅/深主题分别映射 --text-secondary / --text-primary */
          const inkColor = dot.count > 1 ? 'var(--text-primary)' : 'var(--text-secondary)';
          const todayRing = '0 0 0 1.5px var(--bg-canvas), 0 0 0 3px color-mix(in srgb, var(--text-secondary) 42%, transparent)';
          return (
            <div key={dot.dayKey} className="group/dot relative flex min-w-0 flex-1 justify-center">
              {dot.count > 0 ? (
                <button
                  type="button"
                  aria-pressed={selected}
                  aria-label={`筛选 ${tooltip}`}
                  onClick={(event) => {
                    // 鼠标/触摸由划选手势处理；这里只响应键盘触发的 click
                    if (event.detail !== 0) return;
                    selectDay(dot.dayKey);
                  }}
                  className="flex h-7 w-full items-center justify-center"
                >
                  <span
                    className={`relative z-10 h-2 w-2 rounded-full transition-transform duration-200 ease-soft group-hover/dot:scale-125 ${
                      scrubbed ? 'scale-150' : selected ? 'scale-125' : ''
                    }`}
                    style={{
                      backgroundColor: inkColor,
                      boxShadow: dot.isToday
                        ? todayRing
                        : selected
                          ? '0 0 0 2px color-mix(in srgb, var(--accent-bg) 22%, transparent)'
                          : undefined,
                    }}
                  />
                </button>
              ) : (
                <span className="flex h-7 w-full items-center justify-center" aria-hidden>
                  <span
                    className={`relative z-10 h-2 w-2 rounded-full transition-transform duration-200 ease-soft ${
                      scrubbed ? 'scale-150' : ''
                    }`}
                    style={{
                      backgroundColor: 'color-mix(in srgb, var(--text-muted) 26%, transparent)',
                      boxShadow: dot.isToday ? todayRing : undefined,
                    }}
                  />
                </span>
              )}
              {dot.count > 0 && !drag && (
                <span
                  role="tooltip"
                  className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1 -translate-x-1/2 whitespace-nowrap rounded-md border border-hairline bg-surface px-2 py-0.5 text-meta text-secondary opacity-0 shadow-warm-sm transition-opacity duration-150 group-hover/dot:opacity-100"
                >
                  {tooltip}
                </span>
              )}
            </div>
          );
        })}
        {drag && dragLabel && (
          <span
            role="status"
            className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-1 -translate-x-1/2 whitespace-nowrap rounded-md border border-hairline bg-surface px-2 py-0.5 text-meta text-secondary shadow-warm-sm"
          >
            {dragLabel}
          </span>
        )}
      </div>
    </div>
  );
}
