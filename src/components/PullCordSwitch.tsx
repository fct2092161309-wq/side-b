import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { Theme } from '../hooks/useTheme';
import {
  createSpring2D,
  rubberBand,
  type Spring2DRunner,
  type SpringConfig,
} from '../lib/motion';

interface PullCordSwitchProps {
  theme: Theme;
  onToggle: () => void;
}

/** 静止垂长：顶栏上缘至拉绳末端（适配 h-14 顶栏，不遮挡下方内容） */
const CORD_REST_PX = 34;
/** 轻点拉拽位移 */
const TUG_PX = 10;
/** 下拉阻尼参数：rubberBand(dy, 40, 0.72) */
const DRAG_RANGE_PX = 40;
const DRAG_FACTOR = 0.72;
/** 切换档位：阻尼位移 ≥ 18px 即到位（拉珠微亮 + 轻震） */
const ARM_THRESHOLD_PX = 18;
/** 原始位移超过该值视为拖拽（否则走点击轻拉） */
const DRAG_SLOP_PX = 4;

/** 阻尼回弹弹簧：略低于临界阻尼，保留一丝弹性微过冲 */
const RECOIL_SPRING: SpringConfig = {
  stiffness: 360,
  damping: 22,
  mass: 1,
  restDelta: 0.15,
  restSpeed: 0.4,
};
/** 轻拉下拽段：快速到位 10px，随后交棒回弹 */
const TUG_DOWN_SPRING: SpringConfig = {
  stiffness: 700,
  damping: 42,
  mass: 1,
  restDelta: 0.1,
  restSpeed: 2,
};

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface DragState {
  pointerId: number;
  startY: number;
  lastStretch: number;
  lastT: number;
  vy: number;
  moved: boolean;
}

/**
 * 台灯小拉绳主题开关（Task 12 spec §2）：
 * - 自顶栏上缘自然垂下：1.5px 拉绳 + 极细金属环 + 11×13 水滴拉珠；
 * - 轻点：下拽 10px 弹性微晃并立即切换白天/黑夜；
 * - 按住下拉：rubberBand 阻尼实时伸长，18px 档位微亮 + 轻震，
 *   松手切换主题并带阻尼弹簧回弹与极轻钟摆微晃；
 * - Enter/Space 原生键盘可达；prefers-reduced-motion 取消回弹微晃。
 */
export function PullCordSwitch({ theme, onToggle }: PullCordSwitchProps) {
  const [armed, setArmed] = useState(false);
  const armedRef = useRef(false);
  const assemblyRef = useRef<HTMLSpanElement>(null);
  const lineRef = useRef<HTMLSpanElement>(null);
  const pendantRef = useRef<HTMLSpanElement>(null);

  const posRef = useRef({ x: 0, y: 0 });
  const dragRef = useRef<DragState | null>(null);
  const suppressClickRef = useRef(false);
  const phaseRef = useRef<'idle' | 'tug' | 'recoil'>('idle');
  const springRef = useRef<Spring2DRunner | null>(null);

  /* 直写三元素 transform（合成器友好，避免逐帧 setState 重渲染） */
  const render = (x: number, y: number): void => {
    posRef.current = { x, y };
    if (assemblyRef.current) {
      assemblyRef.current.style.transform = `rotate(${x.toFixed(3)}deg)`;
    }
    if (lineRef.current) {
      const scale = Math.max(0.15, (CORD_REST_PX + y) / CORD_REST_PX);
      lineRef.current.style.transform = `scaleY(${scale.toFixed(4)})`;
    }
    if (pendantRef.current) {
      pendantRef.current.style.transform = `translateY(${y.toFixed(2)}px)`;
    }
  };

  const getSpring = (): Spring2DRunner => {
    if (!springRef.current) {
      springRef.current = createSpring2D(
        (p) => render(p.x, p.y),
        () => {
          // 轻拉两段式：下拽到 10px → 带极轻钟摆微晃回弹
          if (phaseRef.current === 'tug') {
            phaseRef.current = 'recoil';
            springRef.current?.start({ x: 1.6, y: TUG_PX }, { x: 0, y: 0 }, RECOIL_SPRING);
          } else {
            phaseRef.current = 'idle';
          }
        },
      );
    }
    return springRef.current;
  };

  useEffect(() => () => springRef.current?.stop(), []);

  const setArmedState = (next: boolean): void => {
    if (armedRef.current === next) return;
    armedRef.current = next;
    setArmed(next);
    if (next) navigator.vibrate?.(10);
  };

  /** 松手回弹：携带松手真实初速度；减弱动效直接归位（取消微晃） */
  const recoil = (vy: number, swayDeg: number): void => {
    if (prefersReducedMotion()) {
      phaseRef.current = 'idle';
      springRef.current?.stop();
      render(0, 0);
      return;
    }
    phaseRef.current = 'recoil';
    getSpring().start({ x: swayDeg, y: posRef.current.y, vy }, { x: 0, y: 0 }, RECOIL_SPRING);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (!event.isPrimary || dragRef.current) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    // 新手势开始：清掉上一轮拖拽可能残留的 click 抑制标志
    suppressClickRef.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    springRef.current?.stop();
    phaseRef.current = 'idle';
    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      lastStretch: posRef.current.y,
      lastT: performance.now(),
      vy: 0,
      moved: false,
    };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const raw = Math.max(0, event.clientY - drag.startY);
    if (!drag.moved && raw > DRAG_SLOP_PX) drag.moved = true;
    if (!drag.moved) return;
    const stretch = rubberBand(raw, DRAG_RANGE_PX, DRAG_FACTOR);
    const now = performance.now();
    const dt = now - drag.lastT;
    if (dt > 0) {
      drag.vy = Math.max(-1200, Math.min(1200, ((stretch - drag.lastStretch) / dt) * 1000));
    }
    drag.lastStretch = stretch;
    drag.lastT = now;
    render(0, stretch);
    setArmedState(stretch >= ARM_THRESHOLD_PX);
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const wasArmed = armedRef.current;
    const { vy, moved } = drag;
    dragRef.current = null;
    setArmedState(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (!moved) return; // 未拖动 → 交给原生 click 轻拉
    suppressClickRef.current = true;
    if (wasArmed) onToggle();
    recoil(vy, wasArmed ? 1.8 : 0.9);
  };

  const onPointerCancel = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    dragRef.current = null;
    setArmedState(false);
    suppressClickRef.current = true;
    recoil(0, 0);
  };

  /* 兜底：捕获被浏览器意外收回时静默回弹（不切换） */
  const onLostPointerCapture = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    dragRef.current = null;
    setArmedState(false);
    recoil(0, 0);
  };

  const onClick = (): void => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onToggle();
    if (prefersReducedMotion()) return;
    phaseRef.current = 'tug';
    getSpring().start({ x: 0, y: posRef.current.y }, { x: 0, y: TUG_PX }, TUG_DOWN_SPRING);
  };

  return (
    <div className="relative h-14 w-7 shrink-0">
      <button
        type="button"
        aria-label={theme === 'dark' ? '切换为浅色主题' : '切换为深色主题'}
        className="pull-cord-btn absolute inset-x-0 top-0 h-[52px] cursor-pointer touch-none select-none rounded-lg"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onLostPointerCapture}
        onClick={onClick}
      >
        <span ref={assemblyRef} aria-hidden className="pull-cord-assembly">
          <span ref={lineRef} className="pull-cord-line" />
          <span ref={pendantRef} className="pull-cord-pendant">
            <span className="pull-cord-ring" />
            <span className="pull-cord-bead" data-armed={armed || undefined} />
          </span>
        </span>
      </button>
    </div>
  );
}
