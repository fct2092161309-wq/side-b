import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { MoodId } from '../types/journal';
import { MOODS, MOOD_MAP } from '../types/journal';

interface DailyMoodBarProps {
  /** 当前条目心情（未选为 undefined） */
  mood?: MoodId;
  /** null = 清除这条的心情 */
  onChange: (mood: MoodId | null) => void;
  /** true = 弹层内复用：滑轨浮在记录框内侧，避免被弹层裁切 */
  popoverInside?: boolean;
}

const COUNT = MOODS.length;

function clampIndex(index: number): number {
  return Math.max(0, Math.min(index, COUNT - 1));
}

/**
 * 记录框左缘心情色条（Side B spec §2）：5px 莫兰迪胶囊显示“这一条”的心情，
 * 轻点或按住拖动展开内置竖排圆珠滑轨；圆珠可点选 / 纵向划选，再点已选清除，
 * 选完自动收起。零提示文字，色条与圆珠均为键盘可达的按钮。
 */
export function DailyMoodBar({ mood, onChange, popoverInside }: DailyMoodBarProps) {
  const [expanded, setExpanded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const stripGesture = useRef({ active: false, pointerId: -1, downX: 0, downY: 0, moved: false });
  const railGesture = useRef({ active: false, pointerId: -1, downY: 0, moved: false, lastIndex: -1 });

  const selectedIndex = mood ? MOODS.findIndex((m) => m.id === mood) : -1;
  const current = mood ? MOOD_MAP[mood] : undefined;

  // 点击滑轨以外区域即收起
  useEffect(() => {
    if (!expanded) return;
    const onPointerDown = (event: globalThis.PointerEvent): void => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setExpanded(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [expanded]);

  const indexFromY = (clientY: number): number => {
    const rail = railRef.current;
    if (!rail) return 0;
    const rect = rail.getBoundingClientRect();
    if (rect.height <= 0) return 0;
    return clampIndex(Math.floor(((clientY - rect.top) / rect.height) * COUNT));
  };

  /* ---------- 左缘色条：轻点展开/收起，按住拖动展开 ---------- */

  const onStripPointerDown = (event: PointerEvent<HTMLButtonElement>): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const gesture = stripGesture.current;
    gesture.active = true;
    gesture.pointerId = event.pointerId;
    gesture.downX = event.clientX;
    gesture.downY = event.clientY;
    gesture.moved = false;
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onStripPointerMove = (event: PointerEvent<HTMLButtonElement>): void => {
    const gesture = stripGesture.current;
    if (!gesture.active || event.pointerId !== gesture.pointerId || gesture.moved) return;
    if (Math.hypot(event.clientX - gesture.downX, event.clientY - gesture.downY) > 6) {
      gesture.moved = true;
      setExpanded(true);
    }
  };

  const onStripPointerUp = (event: PointerEvent<HTMLButtonElement>): void => {
    const gesture = stripGesture.current;
    if (!gesture.active || event.pointerId !== gesture.pointerId) return;
    gesture.active = false;
    if (!gesture.moved) setExpanded((open) => !open);
  };

  const onStripPointerCancel = (): void => {
    stripGesture.current.active = false;
  };

  /* ---------- 圆珠滑轨：纵向划选实时切换，轻点选中 / 再点已选清除 ---------- */

  const onRailPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const gesture = railGesture.current;
    gesture.active = true;
    gesture.pointerId = event.pointerId;
    gesture.downY = event.clientY;
    gesture.moved = false;
    gesture.lastIndex = selectedIndex;
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onRailPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const gesture = railGesture.current;
    if (!gesture.active || event.pointerId !== gesture.pointerId) return;
    if (!gesture.moved && Math.abs(event.clientY - gesture.downY) > 4) {
      gesture.moved = true;
      setDragging(true);
    }
    if (!gesture.moved) return;
    const index = indexFromY(event.clientY);
    if (index !== gesture.lastIndex) {
      gesture.lastIndex = index;
      navigator.vibrate?.(6);
      onChange(MOODS[index].id);
    }
  };

  const onRailPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    const gesture = railGesture.current;
    if (!gesture.active || event.pointerId !== gesture.pointerId) return;
    gesture.active = false;
    setDragging(false);
    if (!gesture.moved) {
      const index = indexFromY(gesture.downY);
      navigator.vibrate?.(6);
      onChange(MOODS[index].id === mood ? null : MOODS[index].id);
    }
    setExpanded(false);
  };

  const onRailPointerCancel = (): void => {
    railGesture.current.active = false;
    setDragging(false);
  };

  const onRailKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setExpanded(false);
      return;
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    event.stopPropagation();
    const base = selectedIndex >= 0 ? selectedIndex : event.key === 'ArrowDown' ? -1 : COUNT;
    const next = clampIndex(base + (event.key === 'ArrowDown' ? 1 : -1));
    navigator.vibrate?.(6);
    onChange(MOODS[next].id);
    railRef.current?.querySelectorAll<HTMLButtonElement>('button')[next]?.focus();
  };

  const stripLabel = current ? `这条的心情：${current.label}` : '这条的心情未选择';

  return (
    <div ref={rootRef} className="absolute inset-y-0 left-0 z-20">
      <button
        type="button"
        aria-expanded={expanded}
        aria-label={`${stripLabel}，点按展开心情滑轨`}
        title={stripLabel}
        onPointerDown={onStripPointerDown}
        onPointerMove={onStripPointerMove}
        onPointerUp={onStripPointerUp}
        onPointerCancel={onStripPointerCancel}
        onClick={(event) => {
          // 鼠标/触摸由指针手势处理；这里只响应键盘触发的 click
          if (event.detail === 0) setExpanded((open) => !open);
        }}
        className="absolute inset-y-4 left-1 flex w-6 touch-none select-none items-stretch justify-center rounded-full"
      >
        <span
          aria-hidden
          className="w-[5px] rounded-full transition-colors duration-200"
          style={{ backgroundColor: current ? current.color : 'var(--border-hairline)' }}
        />
      </button>

      {expanded && (
        <div
          role="group"
          aria-label="这条的心情滑轨：点选或纵向划选圆珠，再点已选清除"
          onPointerDown={onRailPointerDown}
          onPointerMove={onRailPointerMove}
          onPointerUp={onRailPointerUp}
          onPointerCancel={onRailPointerCancel}
          onKeyDown={onRailKeyDown}
          className={`modal-enter absolute left-2 top-1/2 z-30 -translate-y-1/2 touch-none select-none rounded-2xl border border-hairline bg-surface p-1.5 shadow-warm ${
            popoverInside ? '' : 'sm:-left-[104px]'
          } ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div ref={railRef} className="relative flex flex-col gap-0.5">
            {MOODS.map((item, index) => {
              const selected = mood === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={selected}
                  aria-label={`这条的心情：${item.label}`}
                  onClick={(event) => {
                    if (event.detail !== 0) return;
                    navigator.vibrate?.(6);
                    onChange(selected ? null : item.id);
                    setExpanded(false);
                  }}
                  className={`flex h-8 items-center gap-2 whitespace-nowrap rounded-xl px-2.5 text-meta transition duration-150 ease-soft active:scale-[0.97] ${
                    selected
                      ? 'font-medium text-primary'
                      : 'text-secondary hover:bg-subtle/70 hover:text-primary'
                  }`}
                  style={
                    selected
                      ? { backgroundColor: `color-mix(in srgb, ${item.color} 14%, transparent)` }
                      : undefined
                  }
                  data-index={index}
                >
                  <span
                    key={selected ? 'on' : 'off'}
                    className={`shrink-0 rounded-full transition-transform duration-200 ease-soft ${
                      selected ? 'bead-detent scale-125' : ''
                    }`}
                    style={{
                      width: 9,
                      height: 9,
                      backgroundColor: item.color,
                      boxShadow: selected
                        ? `0 0 0 3px color-mix(in srgb, ${item.color} 22%, transparent)`
                        : undefined,
                    }}
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <span aria-live="polite" className="sr-only">
        {current ? `这条的心情：${current.label}` : '这条的心情已清除'}
      </span>
    </div>
  );
}
