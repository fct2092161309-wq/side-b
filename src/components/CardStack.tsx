import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import type { JournalEntry } from '../types/journal';
import { usePinch } from '../hooks/usePinch';
import { formatCompactDateTime } from '../lib/date';
import { hapticImpact } from '../lib/native';
import {
  createSpring2D,
  SPRING_CARD,
  computeDragTorque,
  rubberBand,
  type Spring2DRunner,
} from '../lib/motion';

export interface StackFocusRequest {
  entryId: string;
  /** 单调递增，区分两次指向同一条目的跳转 */
  token: number;
}

export type StackCardTone = 'hero' | 'back';

interface CardStackProps {
  entries: JournalEntry[];
  renderCard: (entry: JournalEntry, tone: StackCardTone) => ReactNode;
  focusRequest: StackFocusRequest | null;
  onFocused: () => void;
  /** 顶卡双击 / 双指张开 / Enter → 全部展开（spread） */
  onExpand: () => void;
  /** 上拖松手 / ↑ → 切换置顶 */
  onTogglePin: (entry: JournalEntry) => void;
  /** 下拖松手 / Delete → 移除（App 侧抛物线投入废纸篓） */
  onDelete: (entry: JournalEntry) => void;
  /** 下拖进度 0..1 实时上报（废纸篓预热）；松手 / 取消归 0 */
  onDeleteDragProgress?: (p: number) => void;
  /** 前卡变化上报：收拢回堆叠时把这张放回最前 */
  onFrontChange: (entryId: string) => void;
}

/** 背卡五层有机散落（Side B spec §2 层 3）：数值化以便拖拽视差插值 */
const BACK_LAYERS = [
  { tx: -10, ty: 10, tz: -22, rot: -3.2, scale: 0.97, bgClass: 'bg-stack-1' },
  { tx: 12, ty: 16, tz: -44, rot: 2.8, scale: 0.94, bgClass: 'bg-stack-2' },
  { tx: -7, ty: 24, tz: -66, rot: -1.9, scale: 0.91, bgClass: 'bg-stack-3' },
  { tx: 9, ty: 30, tz: -88, rot: 3.6, scale: 0.88, bgClass: 'stack-paper-4' },
  { tx: -12, ty: 36, tz: -110, rot: -4.4, scale: 0.85, bgClass: 'stack-paper-5' },
] as const;

const PEEK_KEY = 'sideb-peeked';
const PEEK_IDLE_MS = 800;
const PEEK_HOLD_MS = 640;
const HOVER_FAN_MS = 600;
const FAN_DISTANCE = 6;
const RING_SHOW_DISTANCE = 12;
const PIN_HEIGHT_RATIO = 0.35;
const DELETE_HEIGHT_RATIO = 0.38;
const SWIPE_DISTANCE = 72;
const FLICK_VELOCITY = 0.55; // px/ms
const EXIT_MS = 190;
const PARALLAX_RANGE = 110;

/** 对数增长的背卡堆厚度：以物理层数表达数量，最多 5 层 */
function backLayerCount(count: number): number {
  if (count <= 1) return 0;
  if (count === 2) return 1;
  if (count <= 4) return 2;
  if (count <= 9) return 3;
  if (count <= 19) return 4;
  return 5;
}

function clampIndex(index: number, length: number): number {
  return Math.max(0, Math.min(index, length - 1));
}

/** 拖拽进度 → 背卡轻微回正 / 前移；悬停微散沿各层散落方向再外扩 6px */
function backTransform(
  layer: (typeof BACK_LAYERS)[number],
  progress: number,
  fan: boolean,
  boost: number,
): string {
  let tx = layer.tx * boost;
  let ty = layer.ty * boost;
  const rot = layer.rot * boost;
  if (fan) {
    const len = Math.hypot(layer.tx, layer.ty) || 1;
    tx += (layer.tx / len) * FAN_DISTANCE;
    ty += (layer.ty / len) * FAN_DISTANCE;
  }
  tx *= 1 - 0.55 * progress;
  ty *= 1 - 0.55 * progress;
  const tz = layer.tz * (1 - 0.5 * progress);
  const straightened = rot * (1 - 0.7 * progress);
  const scale = layer.scale + (1 - layer.scale) * 0.4 * progress;
  return `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, ${tz.toFixed(2)}px) rotate(${straightened.toFixed(2)}deg) scale(${scale.toFixed(3)})`;
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent): void => setReduced(event.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

/** 置顶：↑ 箭头指向一叠纸顶层（1.5px 单线，严禁 Emoji） */
function StackTopIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M12 10.5V3.5" />
      <path d="m8.5 6.5 3.5-3.5 3.5 3.5" />
      <path d="M5 14.5h14" />
      <path d="M6.5 17.5h11" />
      <path d="M8 20.5h8" />
    </svg>
  );
}

/** 移除：极简回收轮廓（1.5px 单线） */
function RemoveIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M4.5 6.5h15" />
      <path d="M9.5 6.5V5A1.5 1.5 0 0 1 11 3.5h2A1.5 1.5 0 0 1 14.5 5v1.5" />
      <path d="m6.5 6.5.9 12.6a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4l.9-12.6" />
      <path d="M10 10.5v6" />
      <path d="M14 10.5v6" />
    </svg>
  );
}

/**
 * 3D 照片堆主角（Side B spec §2 层 3）：对数背卡厚度表达数量、首访一次性
 * 微晃预演、悬停 600ms 微散、grab/grabbing 光标、距离驱动的放大/褪色、
 * 1.5px 单线 SVG 置顶/移除环、双击仅顶卡展开、点背卡零延迟抽前、
 * 双指张开展开；← / → 翻卡、↑ 置顶、Delete 移除、Enter 展开。
 */
export function CardStack({
  entries,
  renderCard,
  focusRequest,
  onFocused,
  onExpand,
  onTogglePin,
  onDelete,
  onDeleteDragProgress,
  onFrontChange,
}: CardStackProps) {
  const reducedMotion = useReducedMotion();
  const [index, setIndex] = useState(0);
  const [drag, setDrag] = useState<{ dx: number; dy: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [exit, setExit] = useState<{ indexDelta: 1 | -1; distance: number } | null>(null);
  const [lastDir, setLastDir] = useState<1 | -1 | 0>(0);
  const [peek, setPeek] = useState(false);
  const [fan, setFan] = useState(false);
  /** 弹簧回位进行中：transform 逐帧由弹簧驱动，关闭 CSS 过渡 */
  const [springing, setSpringing] = useState(false);
  /** 双指捏合实时跟手缩放预演（rubberBand 阻尼） */
  const [pinchScale, setPinchScale] = useState(1);

  const stageRef = useRef<HTMLDivElement>(null);
  const frontRef = useRef<HTMLDivElement>(null);
  const tiltRef = useRef<HTMLDivElement>(null);
  const exitTimerRef = useRef<number | null>(null);
  const peekIdleTimerRef = useRef<number | null>(null);
  const peekHoldTimerRef = useRef<number | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const consumedTokenRef = useRef(0);
  const suppressDblClickRef = useRef(false);
  const backJumpAtRef = useRef(0);
  const hasDraggedRef = useRef(false);
  const armedRef = useRef({ pin: false, del: false });
  const dragRef = useRef({
    active: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    lastT: 0,
    vx: 0,
    vy: 0,
    dx: 0,
    dy: 0,
    moved: false,
    height: 340,
    grabOffsetYNorm: 0,
  });

  /* 可打断 2D 弹簧：松手携真实速度回位，再抓时 stop()+current() 零跳变接管 */
  const springRef = useRef<Spring2DRunner | null>(null);
  if (springRef.current === null) {
    springRef.current = createSpring2D(
      (pos) => setDrag({ dx: pos.x, dy: pos.y }),
      () => {
        setSpringing(false);
        setDrag(null);
      },
    );
  }

  /* 下拖删除进度上报：仅拖拽中按 downProgress 口径计算；松手 / 取消 / 回弹一律归 0 */
  const deleteProgressCbRef = useRef(onDeleteDragProgress);
  deleteProgressCbRef.current = onDeleteDragProgress;
  useEffect(() => {
    if (!onDeleteDragProgress) return;
    let p = 0;
    if (dragging && drag) {
      const vertical = Math.abs(drag.dy) > Math.abs(drag.dx);
      const height = dragRef.current.height || 340;
      if (vertical && drag.dy > 0) {
        p = Math.min(1, drag.dy / (height * DELETE_HEIGHT_RATIO));
      }
    }
    onDeleteDragProgress(p);
  }, [drag, dragging, onDeleteDragProgress]);
  useEffect(() => () => deleteProgressCbRef.current?.(0), []);

  /* 双指实时缩放跟踪（与 usePinch 阈值触发并行，提供跟手预演） */
  const pinchTrackRef = useRef({ pointers: new Map<number, { x: number; y: number }>(), base: 0 });
  const pinchDist = (): number => {
    const [a, b] = [...pinchTrackRef.current.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const trackPinchDown = (event: PointerEvent<HTMLDivElement>): void => {
    const track = pinchTrackRef.current;
    track.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (track.pointers.size === 2) {
      track.base = pinchDist();
      springRef.current?.stop();
      setSpringing(false);
    }
  };
  const trackPinchMove = (event: PointerEvent<HTMLDivElement>): void => {
    const track = pinchTrackRef.current;
    if (!track.pointers.has(event.pointerId)) return;
    track.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (track.pointers.size !== 2 || track.base <= 0) return;
    const ratio = pinchDist() / track.base;
    const offset = rubberBand((ratio - 1) * 120, 30) / 120;
    setPinchScale(Math.max(0.88, Math.min(1.18, 1 + offset)));
  };
  const trackPinchUp = (event: PointerEvent<HTMLDivElement>): void => {
    const track = pinchTrackRef.current;
    track.pointers.delete(event.pointerId);
    if (track.pointers.size < 2) {
      track.base = 0;
      setPinchScale(1);
    }
  };

  const current = clampIndex(index, entries.length);
  const front = entries[current];
  const frontId = front?.id;

  const pinch = usePinch({ onPinchOut: onExpand });

  useEffect(
    () => () => {
      if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current);
      if (peekIdleTimerRef.current !== null) window.clearTimeout(peekIdleTimerRef.current);
      if (peekHoldTimerRef.current !== null) window.clearTimeout(peekHoldTimerRef.current);
      if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
      springRef.current?.stop();
    },
    [],
  );

  useEffect(() => {
    if (frontId) onFrontChange(frontId);
  }, [frontId, onFrontChange]);

  /** 用户一旦先拖过：立刻标记跳过首访微晃 */
  const markDragged = useCallback((): void => {
    if (hasDraggedRef.current) return;
    hasDraggedRef.current = true;
    try {
      localStorage.setItem(PEEK_KEY, '1');
    } catch {
      /* localStorage 不可用时仅本次会话生效 */
    }
    if (peekIdleTimerRef.current !== null) {
      window.clearTimeout(peekIdleTimerRef.current);
      peekIdleTimerRef.current = null;
    }
    if (peekHoldTimerRef.current !== null) {
      window.clearTimeout(peekHoldTimerRef.current);
      peekHoldTimerRef.current = null;
    }
    setPeek(false);
  }, []);

  /* 首访微晃预演（仅 1 次）：进入视口且停手 800ms 后顶卡轻滑露出第二张背卡一角 */
  useEffect(() => {
    if (reducedMotion || entries.length < 2) return;
    let peeked = false;
    try {
      peeked = localStorage.getItem(PEEK_KEY) === '1';
    } catch {
      /* 视为未演过 */
    }
    if (peeked) return;
    const stage = stageRef.current;
    if (!stage || typeof IntersectionObserver === 'undefined') return;
    const cancelIdle = (): void => {
      if (peekIdleTimerRef.current !== null) {
        window.clearTimeout(peekIdleTimerRef.current);
        peekIdleTimerRef.current = null;
      }
    };
    const observer = new IntersectionObserver(
      (observerEntries) => {
        for (const observerEntry of observerEntries) {
          if (observerEntry.isIntersecting) {
            cancelIdle();
            peekIdleTimerRef.current = window.setTimeout(() => {
              peekIdleTimerRef.current = null;
              if (hasDraggedRef.current) return;
              try {
                localStorage.setItem(PEEK_KEY, '1');
              } catch {
                /* 忽略 */
              }
              setPeek(true);
              peekHoldTimerRef.current = window.setTimeout(() => {
                peekHoldTimerRef.current = null;
                setPeek(false);
              }, PEEK_HOLD_MS);
            }, PEEK_IDLE_MS);
          } else {
            cancelIdle();
          }
        }
      },
      { threshold: 0.35 },
    );
    observer.observe(stage);
    return () => {
      observer.disconnect();
      cancelIdle();
    };
  }, [reducedMotion, entries.length]);

  const beginExit = useCallback(
    (delta: 1 | -1): void => {
      if (exitTimerRef.current !== null) return;
      springRef.current?.stop();
      setSpringing(false);
      const width = stageRef.current?.offsetWidth ?? 360;
      const length = entries.length;
      setExit({ indexDelta: delta, distance: Math.max(340, Math.round(width * 0.8)) });
      exitTimerRef.current = window.setTimeout(
        () => {
          exitTimerRef.current = null;
          setExit(null);
          setDrag(null);
          setLastDir(delta);
          setIndex((i) => (i + delta + length) % length);
        },
        reducedMotion ? 0 : EXIT_MS,
      );
    },
    [entries.length, reducedMotion],
  );

  /** 循环无限翻：多于 1 张时永不撞死胡同 */
  const go = useCallback(
    (delta: 1 | -1): void => {
      if (exit || entries.length <= 1) return;
      beginExit(delta);
    },
    [entries.length, exit, beginExit],
  );

  const jumpTo = useCallback(
    (target: number): void => {
      if (exit || target === current || target < 0 || target >= entries.length) return;
      springRef.current?.stop();
      setSpringing(false);
      setDrag(null);
      setLastDir(target > current ? 1 : -1);
      setIndex(target);
    },
    [exit, current, entries.length],
  );

  /* 新条目 / 筛选跳转：定位到目标卡。请求与 entries 变更同批提交，未命中即丢弃。 */
  useEffect(() => {
    if (!focusRequest || focusRequest.token === consumedTokenRef.current) return;
    const target = entries.findIndex((entry) => entry.id === focusRequest.entryId);
    consumedTokenRef.current = focusRequest.token;
    if (target >= 0) {
      setLastDir(target >= current ? 1 : -1);
      setIndex(target);
    }
    onFocused();
  }, [focusRequest, entries, current, onFocused]);

  /* 全局 ← / → / ↑ / Delete：输入态与弹层让行 */
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const key = event.key;
      if (key !== 'ArrowLeft' && key !== 'ArrowRight' && key !== 'ArrowUp' && key !== 'Delete') {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      event.preventDefault();
      if (key === 'ArrowLeft') go(-1);
      else if (key === 'ArrowRight') go(1);
      else if (key === 'ArrowUp' && front) onTogglePin(front);
      else if (key === 'Delete' && front) onDelete(front);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [go, front, onTogglePin, onDelete]);

  if (!front) return null;

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (exit) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, a, input, textarea, select, [role="menu"], [role="menuitem"]')) {
      return;
    }
    const gesture = dragRef.current;
    if (gesture.active) {
      // 第二指落下：取消单指拖拽，让位给双指捏合
      gesture.active = false;
      setDragging(false);
      setDrag(null);
      return;
    }
    // 再抓回弹中的卡片：stop() 取当前坐标，零跳变接管
    const runner = springRef.current;
    let resumeX = 0;
    let resumeY = 0;
    if (runner && runner.isRunning()) {
      const pos = runner.current();
      runner.stop();
      resumeX = pos.x;
      resumeY = pos.y;
      setSpringing(false);
    }
    gesture.active = true;
    gesture.pointerId = event.pointerId;
    gesture.startX = event.clientX - resumeX;
    gesture.startY = event.clientY - resumeY;
    gesture.lastX = event.clientX;
    gesture.lastY = event.clientY;
    gesture.lastT = performance.now();
    gesture.vx = 0;
    gesture.vy = 0;
    gesture.dx = resumeX;
    gesture.dy = resumeY;
    gesture.moved = false;
    gesture.height = frontRef.current?.offsetHeight || stageRef.current?.offsetHeight || 340;
    const grabRect = frontRef.current?.getBoundingClientRect();
    gesture.grabOffsetYNorm =
      grabRect && grabRect.height > 0
        ? Math.max(
            -1,
            Math.min(
              1,
              (event.clientY - (grabRect.top + grabRect.height / 2)) / (grabRect.height / 2),
            ),
          )
        : 0;
    armedRef.current = { pin: false, del: false };
    suppressDblClickRef.current = false;
    setPinchScale(1);
    setDragging(true);
    setDrag({ dx: resumeX, dy: resumeY });
    setFan(false);
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    // 抑制文本选中与图片原生拖拽，保证 1:1 跟手
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const gesture = dragRef.current;
    if (gesture.active && event.pointerId === gesture.pointerId) {
      const now = performance.now();
      const dt = now - gesture.lastT;
      if (dt > 0) {
        gesture.vx = (event.clientX - gesture.lastX) / dt;
        gesture.vy = (event.clientY - gesture.lastY) / dt;
      }
      gesture.lastX = event.clientX;
      gesture.lastY = event.clientY;
      gesture.lastT = now;
      gesture.dx = event.clientX - gesture.startX;
      gesture.dy = event.clientY - gesture.startY;
      if (!gesture.moved && Math.hypot(gesture.dx, gesture.dy) > 10) {
        gesture.moved = true;
        markDragged();
      }
      // 越过阈值一刻：描边转实心 + 轻震动（每侧只震一次）
      const vertical = Math.abs(gesture.dy) > Math.abs(gesture.dx);
      const pinNow =
        vertical &&
        (gesture.dy <= -gesture.height * PIN_HEIGHT_RATIO ||
          (gesture.vy < -FLICK_VELOCITY && gesture.dy < -28));
      const delNow = vertical && gesture.dy >= gesture.height * DELETE_HEIGHT_RATIO;
      if (pinNow && !armedRef.current.pin) hapticImpact('light');
      if (delNow && !armedRef.current.del) hapticImpact('light');
      armedRef.current = { pin: pinNow, del: delNow };
      setDrag({ dx: gesture.dx, dy: gesture.dy });
      return;
    }
    // 指针 3D 倾斜 + 暖光泽跟随；减弱动效时关闭
    if (reducedMotion || event.pointerType !== 'mouse') return;
    const rect = event.currentTarget.getBoundingClientRect();
    const px = Math.max(-0.5, Math.min(0.5, (event.clientX - rect.left) / rect.width - 0.5));
    const py = Math.max(-0.5, Math.min(0.5, (event.clientY - rect.top) / rect.height - 0.5));
    if (tiltRef.current) {
      tiltRef.current.style.transform = `rotateX(${(-py * 7).toFixed(2)}deg) rotateY(${(px * 7).toFixed(2)}deg)`;
    }
    event.currentTarget.style.setProperty('--sheen-x', `${event.clientX - rect.left}px`);
    event.currentTarget.style.setProperty('--sheen-y', `${event.clientY - rect.top}px`);
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    const gesture = dragRef.current;
    if (!gesture.active || event.pointerId !== gesture.pointerId) return;
    gesture.active = false;
    setDragging(false);
    suppressDblClickRef.current = gesture.moved;
    const { dx, dy, vx, vy, height } = gesture;
    const horizontal = Math.abs(dx) > Math.abs(dy);
    const flick = Math.abs(vx) > FLICK_VELOCITY && Math.abs(dx) > 28;
    if (entries.length > 1 && horizontal && (Math.abs(dx) > SWIPE_DISTANCE || flick)) {
      springRef.current?.stop();
      setSpringing(false);
      beginExit(dx < 0 ? 1 : -1);
      return;
    }
    const vertical = Math.abs(dy) > Math.abs(dx);
    const pinArmed =
      vertical && (dy <= -height * PIN_HEIGHT_RATIO || (vy < -FLICK_VELOCITY && dy < -28));
    const deleteArmed = vertical && dy >= height * DELETE_HEIGHT_RATIO;
    if (pinArmed || deleteArmed) {
      springRef.current?.stop();
      setSpringing(false);
      setDrag(null);
      if (pinArmed) onTogglePin(front);
      else onDelete(front);
      return;
    }
    // 未过阈值：携真实松手速度 (px/s) 弹簧回位，途中可被再抓无缝打断
    if (reducedMotion) {
      setDrag(null);
      return;
    }
    const runner = springRef.current;
    if (runner) {
      setSpringing(true);
      runner.start({ x: dx, y: dy, vx: vx * 1000, vy: vy * 1000 }, { x: 0, y: 0 }, SPRING_CARD);
    } else {
      setDrag(null);
    }
  };

  const onPointerCancel = (): void => {
    dragRef.current.active = false;
    springRef.current?.stop();
    setSpringing(false);
    setDragging(false);
    setDrag(null);
  };

  const onPointerLeave = (): void => {
    if (!dragRef.current.active && tiltRef.current) tiltRef.current.style.transform = '';
  };

  /* 桌面端停悬 ~600ms：背卡温柔外散 6px 暗示可摊开；移开回拢 */
  const onStagePointerEnter = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.pointerType !== 'mouse' || reducedMotion || dragRef.current.active) return;
    if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      setFan(true);
    }, HOVER_FAN_MS);
  };

  const onStagePointerLeave = (): void => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setFan(false);
  };

  const onStageDoubleClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (suppressDblClickRef.current) {
      suppressDblClickRef.current = false;
      return;
    }
    if (exit) return;
    // 背卡刚被单击抽前：紧随的第二次点击不构成“顶卡双击”
    if (performance.now() - backJumpAtRef.current < 400) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, a, input, textarea, select, [role="menu"], [role="menuitem"]')) {
      return;
    }
    // 双击仅对顶卡生效；背卡单击零延迟抽前
    if (!frontRef.current?.contains(target)) return;
    onExpand();
  };

  const onStageKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Enter' && event.target === event.currentTarget) {
      event.preventDefault();
      onExpand();
    }
  };

  const dx = drag?.dx ?? 0;
  const dy = drag?.dy ?? 0;
  const progress = Math.min(1, Math.hypot(dx, dy) / PARALLAX_RANGE);
  const vertical = Math.abs(dy) > Math.abs(dx);
  const cardHeight = dragRef.current.height || 340;
  const upProgress = vertical && dy < 0 ? Math.min(1, -dy / (cardHeight * PIN_HEIGHT_RATIO)) : 0;
  const downProgress =
    vertical && dy > 0 ? Math.min(1, dy / (cardHeight * DELETE_HEIGHT_RATIO)) : 0;
  const ringsShow = dragging && Math.hypot(dx, dy) > RING_SHOW_DISTANCE;
  const pinArmed =
    ringsShow &&
    vertical &&
    (upProgress >= 1 || (dragRef.current.vy < -FLICK_VELOCITY && dy < -28));
  const deleteArmed = ringsShow && vertical && downProgress >= 1;

  let frontTransform: string;
  let frontTransition: string;
  let frontOpacity = 1;
  let frontShadow: string | undefined;
  if (exit) {
    const screenDir = -exit.indexDelta;
    frontTransform = `translateX(${screenDir * exit.distance}px) rotate(${screenDir * 6}deg)`;
    frontTransition = 'transform 190ms cubic-bezier(0.4, 0, 1, 1), opacity 190ms ease-in';
    frontOpacity = 0;
  } else if (peek && !dragging) {
    frontTransform = 'translate3d(28px, 0, 0) rotate(2.6deg)';
    frontTransition = 'transform 420ms var(--ease-soft)';
  } else {
    let scale = 1;
    if (upProgress > 0) {
      scale = 1 + 0.03 * upProgress;
      frontShadow = `0 ${Math.round(10 + 16 * upProgress)}px ${Math.round(
        34 + 40 * upProgress,
      )}px -${Math.round(10 + 4 * upProgress)}px rgb(var(--shadow-rgb) / ${(0.3 + 0.24 * upProgress).toFixed(3)})`;
    } else if (downProgress > 0) {
      scale = 1 - 0.06 * downProgress;
      frontOpacity = 1 - 0.45 * downProgress;
      frontShadow = `0 6px 18px -12px rgb(var(--shadow-rgb) / ${(0.2 * (1 - downProgress)).toFixed(3)})`;
    }
    const torque = computeDragTorque(dx, dragRef.current.grabOffsetYNorm);
    frontTransform = `translate3d(${dx}px, ${dy}px, 0) rotate(${torque.toFixed(2)}deg) scale(${(scale * pinchScale).toFixed(3)})`;
    frontTransition =
      dragging || springing
        ? 'none'
        : 'transform 260ms var(--ease-soft), opacity 200ms ease-out';
  }

  const enterClass = exit ? '' : lastDir === -1 ? 'stack-enter-left' : 'stack-enter-right';

  /* 循环取背卡目标（去重，避免少量条目时重复露出同一张） */
  const layerCount = backLayerCount(entries.length);
  const backTargets: number[] = [];
  if (entries.length > 1) {
    for (let i = 0; i < layerCount; i++) {
      const target = (current + 1 + i) % entries.length;
      if (target !== current && !backTargets.includes(target)) backTargets.push(target);
    }
  }
  const scatterBoost = reducedMotion ? 1.3 : 1;

  const onBackKeyDown = (event: KeyboardEvent<HTMLDivElement>, target: number): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      jumpTo(target);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[min(88vw,380px)] sm:max-w-[380px]">
      <div
        ref={stageRef}
        className="stack-stage relative"
        role="group"
        aria-roledescription="照片堆"
        aria-label={`印记照片堆，共 ${entries.length} 张`}
        tabIndex={0}
        data-stack-anchor
        onDoubleClick={onStageDoubleClick}
        onKeyDown={onStageKeyDown}
        onPointerEnter={onStagePointerEnter}
        onPointerLeave={onStagePointerLeave}
        onPointerDown={(event) => {
          pinch.onPointerDown(event);
          trackPinchDown(event);
        }}
        onPointerMove={(event) => {
          pinch.onPointerMove(event);
          trackPinchMove(event);
        }}
        onPointerUp={(event) => {
          pinch.onPointerUp(event);
          trackPinchUp(event);
        }}
        onPointerCancel={(event) => {
          pinch.onPointerCancel(event);
          trackPinchUp(event);
        }}
      >
        {/* 上拖置顶 / 下拖移除：1.5px 单线 SVG 环，过阈值描边转实心 */}
        <div
          aria-hidden
          className={`pointer-events-none absolute -top-14 left-1/2 z-40 flex h-11 w-11 -translate-x-1/2 items-center justify-center rounded-full border-[1.5px] transition-all duration-200 ease-soft ${
            ringsShow
              ? pinArmed
                ? 'ring-pop border-primary bg-primary text-canvas opacity-100'
                : 'border-current text-primary opacity-[0.16]'
              : 'translate-y-2 border-current text-primary opacity-0'
          }`}
        >
          <StackTopIcon />
        </div>
        <div
          aria-hidden
          className={`pointer-events-none absolute -bottom-14 left-1/2 z-40 flex h-11 w-11 -translate-x-1/2 items-center justify-center rounded-full border-[1.5px] transition-all duration-200 ease-soft ${
            ringsShow
              ? deleteArmed
                ? 'ring-pop border-terracotta bg-terracotta text-[#fdfbf7] opacity-100'
                : 'border-current text-primary opacity-[0.16]'
              : '-translate-y-2 border-current text-primary opacity-0'
          }`}
        >
          <RemoveIcon />
        </div>

        {backTargets.map((target, i) => {
          const layer = BACK_LAYERS[i];
          const entry = entries[target];
          return (
            <div
              key={entry.id}
              role="button"
              tabIndex={0}
              aria-label={`把第 ${target + 1} 张印记抽到最前`}
              onClick={() => {
                backJumpAtRef.current = performance.now();
                jumpTo(target);
              }}
              onKeyDown={(event) => onBackKeyDown(event, target)}
              className={`absolute inset-0 cursor-pointer overflow-hidden rounded-[20px] border border-hairline/75 shadow-warm-sm ${layer.bgClass}`}
              style={{
                transform: backTransform(layer, progress, fan && !dragging, scatterBoost),
                transformOrigin: '50% 60%',
                zIndex: 20 - i * 4,
                transition: dragging ? 'transform 80ms linear' : 'transform 300ms var(--ease-soft)',
              }}
            >
              <div className="stack-back-fade h-full" inert aria-hidden>
                {renderCard(entry, 'back')}
              </div>
            </div>
          );
        })}

        {/* 仅一条时的纸唇：保留“一叠相纸”的隐喻 */}
        {entries.length === 1 && (
          <div
            aria-hidden
            className="absolute inset-0 rounded-[20px] border border-hairline/60 bg-stack-1 shadow-warm-sm"
            style={{
              transform: 'translate3d(-8px, 12px, -20px) rotate(-2.4deg) scale(0.97)',
              transformOrigin: '50% 60%',
              zIndex: 0,
            }}
          />
        )}

        <div data-flip-id={front.id} className="relative z-30">
          <div
            key={front.id}
            ref={frontRef}
            className={`stack-front rounded-[20px] ${
              dragging ? 'cursor-grabbing' : 'cursor-grab'
            } ${enterClass}`}
            style={{
              transform: frontTransform,
              transition: frontTransition,
              opacity: frontOpacity,
              boxShadow: frontShadow,
              touchAction: 'none',
              userSelect: dragging ? 'none' : undefined,
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onPointerLeave={onPointerLeave}
            onDragStart={(event) => event.preventDefault()}
          >
            <div ref={tiltRef} className="stack-tilt">
              {renderCard(front, 'hero')}
              <span className="stack-sheen" aria-hidden />
            </div>
          </div>
        </div>

        {/* 屏幕阅读器翻卡播报（视觉零文字） */}
        <span aria-live="polite" className="sr-only">
          当前第 {current + 1} 张，共 {entries.length} 张：{formatCompactDateTime(front.createdAt)}
        </span>
      </div>
    </div>
  );
}
