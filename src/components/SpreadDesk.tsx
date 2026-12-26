import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import type { JournalEntry } from '../types/journal';
import {
  computeDragTorque,
  createSpring2D,
  type Spring2DRunner,
  type SpringConfig,
} from '../lib/motion';

/** 平铺照片的交替静置倾角（由内层 .spread-card 承载，拖拽力矩在外层包装上） */
const SPREAD_TILTS = ['-1.1deg', '0.9deg', '-0.6deg'] as const;

/** 拖拽磁吸半径：卡片中心距底座中心 < 90px 即点亮底座，松手整桌收拢 */
const DOCK_MAGNET_RADIUS = 90;
const DOCK_PULL_MAX = 14;
const DRAG_SCALE = 1.02;
const MOVE_THRESHOLD = 6;

/** 回正弹簧：角度与缩放同轮停稳（restDelta 需小于 0.02 的缩放行程） */
const SPRING_SETTLE: SpringConfig = {
  stiffness: 320,
  damping: 28,
  mass: 1,
  restDelta: 0.004,
  restSpeed: 0.02,
};

interface CardPose {
  x: number;
  y: number;
  z: number;
  rot: number;
  scale: number;
}

const REST_POSE: CardPose = { x: 0, y: 0, z: 1, rot: 0, scale: 1 };

function transformOf(pose: CardPose): string {
  return `translate3d(${pose.x.toFixed(2)}px, ${pose.y.toFixed(2)}px, 0) rotate(${pose.rot.toFixed(3)}deg) scale(${pose.scale.toFixed(4)})`;
}

function writeTransform(el: HTMLElement, pose: CardPose): void {
  el.style.transform = transformOf(pose);
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

type PinchHandlers = {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
};

interface SpreadDeskProps {
  entries: JournalEntry[];
  renderCard: (entry: JournalEntry) => ReactNode;
  /** 收拢成叠；topEntryId = 刚拖入底座的卡（放回堆顶），缺省用展开前的前卡 */
  onGather: (topEntryId?: string) => void;
  /** 点击空白桌面（App 侧收拢 / 清筛选） */
  onBackgroundClick: (event: MouseEvent<HTMLDivElement>) => void;
  /** 双指捏合收拢（App 持有 usePinch） */
  pinch: PinchHandlers;
}

/**
 * 展开态拍立得暖色桌面（Side B spec §3）：1/2/3 列整齐铺开 + 极微交替倾角，
 * 每张卡可自由抓起拖动（排除按钮/链接/唱片/图片），按下提升 z-index、
 * 微放大 1.02、computeDragTorque 自然力矩，松手保留位置并弹簧回正倾角，
 * 再抓无缝接续。data-flip-id 绑定在最外层带偏移包装上，收拢时从真实拖到的
 * 坐标 FLIP 飞回照片堆。底部居中零文字「3 纸卡扇形 → 齐叠」聚拢底座：
 * 悬停或拖卡靠近（<90px）磁吸合拢，点击 / 拖入松手即整桌收拢。
 */
export function SpreadDesk({
  entries,
  renderCard,
  onGather,
  onBackgroundClick,
  pinch,
}: SpreadDeskProps) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dockHot, setDockHot] = useState(false);
  const [dockHover, setDockHover] = useState(false);
  /** 渲染版本号：拖拽/弹簧期间直接写 DOM，仅在抓取/松手时同步 React */
  const [, bump] = useState(0);
  const rerender = useCallback((): void => bump((n) => n + 1), []);

  const posesRef = useRef<Map<string, CardPose>>(new Map());
  const cardElsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const springsRef = useRef<Map<string, Spring2DRunner>>(new Map());
  const zCounterRef = useRef(10);
  const dockRef = useRef<HTMLButtonElement>(null);
  const gestureRef = useRef({
    active: false,
    id: '',
    pointerId: -1,
    startX: 0,
    startY: 0,
    baseX: 0,
    baseY: 0,
    grabOffsetYNorm: 0,
    moved: false,
    torque: 0,
    torqueV: 0,
    lastTorque: 0,
    lastTorqueT: 0,
    dockHot: false,
  });

  const poseOf = (id: string): CardPose => {
    let pose = posesRef.current.get(id);
    if (!pose) {
      pose = { ...REST_POSE };
      posesRef.current.set(id, pose);
    }
    return pose;
  };

  /** 每卡一个可打断弹簧：x=力矩角(deg) y=缩放，松手携真实角速度回正 */
  const springFor = (id: string): Spring2DRunner => {
    let runner = springsRef.current.get(id);
    if (!runner) {
      runner = createSpring2D(
        (pos) => {
          const pose = posesRef.current.get(id);
          const el = cardElsRef.current.get(id);
          if (!pose || !el) return;
          pose.rot = pos.x;
          pose.scale = pos.y;
          writeTransform(el, pose);
        },
        () => {
          const pose = posesRef.current.get(id);
          const el = cardElsRef.current.get(id);
          if (!pose || !el) return;
          pose.rot = 0;
          pose.scale = 1;
          writeTransform(el, pose);
        },
      );
      springsRef.current.set(id, runner);
    }
    return runner;
  };

  useEffect(
    () => () => {
      springsRef.current.forEach((runner) => runner.stop());
      gestureRef.current.active = false;
    },
    [],
  );

  const settleNow = (id: string): void => {
    springsRef.current.get(id)?.stop();
    const pose = poseOf(id);
    pose.rot = 0;
    pose.scale = 1;
    const el = cardElsRef.current.get(id);
    if (el) writeTransform(el, pose);
  };

  const onCardPointerDown = (event: PointerEvent<HTMLDivElement>, id: string): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, a, input, textarea, select, [role="menu"], [role="menuitem"]')) {
      return;
    }
    const gesture = gestureRef.current;
    if (gesture.active) {
      // 第二指落下：取消单指拖拽，让位给双指捏合
      const prevId = gesture.id;
      gesture.active = false;
      settleNow(prevId);
      setDraggingId(null);
      if (gesture.dockHot) {
        gesture.dockHot = false;
        setDockHot(false);
      }
      return;
    }
    const pose = poseOf(id);
    // 再抓回正中的卡：stop() 保留当前角度/缩放，零跳变接续
    springsRef.current.get(id)?.stop();
    pose.z = ++zCounterRef.current;
    // 按下即抬升：微放大 1.02（抬升阴影由 .spread-lift 承担）
    pose.scale = DRAG_SCALE;
    const el = cardElsRef.current.get(id);
    if (el) {
      // 打断可能仍在进行的入场 FLIP：清掉其过渡/原点，拖拽 1:1 跟手
      el.style.transition = 'none';
      el.style.transformOrigin = '';
      el.style.willChange = '';
      writeTransform(el, pose);
    }
    gesture.active = true;
    gesture.id = id;
    gesture.pointerId = event.pointerId;
    gesture.startX = event.clientX;
    gesture.startY = event.clientY;
    gesture.baseX = pose.x;
    gesture.baseY = pose.y;
    gesture.moved = false;
    gesture.torque = pose.rot;
    gesture.torqueV = 0;
    gesture.lastTorque = pose.rot;
    gesture.lastTorqueT = performance.now();
    gesture.dockHot = false;
    const rect = event.currentTarget.getBoundingClientRect();
    gesture.grabOffsetYNorm =
      rect.height > 0
        ? Math.max(-1, Math.min(1, (event.clientY - (rect.top + rect.height / 2)) / (rect.height / 2)))
        : 0;
    setDraggingId(id);
    rerender();
    // 抑制文本选中与图片原生拖拽，保证 1:1 跟手
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onCardPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const gesture = gestureRef.current;
    if (!gesture.active || event.pointerId !== gesture.pointerId) return;
    const el = cardElsRef.current.get(gesture.id);
    if (!el) return;
    const pose = poseOf(gesture.id);
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (!gesture.moved && Math.hypot(dx, dy) > MOVE_THRESHOLD) gesture.moved = true;
    pose.x = gesture.baseX + dx;
    pose.y = gesture.baseY + dy;

    const now = performance.now();
    const torque = computeDragTorque(dx, gesture.grabOffsetYNorm);
    const dt = now - gesture.lastTorqueT;
    if (dt > 0) {
      gesture.torqueV = Math.max(-300, Math.min(300, ((torque - gesture.lastTorque) / dt) * 1000));
    }
    gesture.lastTorque = torque;
    gesture.lastTorqueT = now;
    pose.rot = torque;
    pose.scale = DRAG_SCALE;
    writeTransform(el, pose);

    // 底座磁吸：<90px 点亮 + 轻震动 + 向底座中心轻微牵引
    const dock = dockRef.current;
    if (dock) {
      const dockRect = dock.getBoundingClientRect();
      const dockCx = dockRect.left + dockRect.width / 2;
      const dockCy = dockRect.top + dockRect.height / 2;
      const cardRect = el.getBoundingClientRect();
      const cardCx = cardRect.left + cardRect.width / 2;
      const cardCy = cardRect.top + cardRect.height / 2;
      const dist = Math.hypot(dockCx - cardCx, dockCy - cardCy);
      const hot = dist < DOCK_MAGNET_RADIUS;
      if (hot && dist > 0.5) {
        const pull = (1 - dist / DOCK_MAGNET_RADIUS) * DOCK_PULL_MAX;
        pose.x += ((dockCx - cardCx) / dist) * pull;
        pose.y += ((dockCy - cardCy) / dist) * pull;
        writeTransform(el, pose);
      }
      if (hot !== gesture.dockHot) {
        gesture.dockHot = hot;
        setDockHot(hot);
        if (hot) navigator.vibrate?.(8);
      }
    }
  };

  const onCardPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    const gesture = gestureRef.current;
    if (!gesture.active || event.pointerId !== gesture.pointerId) return;
    gesture.active = false;
    const id = gesture.id;
    const pose = poseOf(id);
    setDraggingId(null);
    if (gesture.dockHot) {
      // 拖入底座：整桌 FLIP 收拢，这张放回堆顶
      gesture.dockHot = false;
      setDockHot(false);
      rerender();
      onGather(id);
      return;
    }
    // 松手保留位置，携真实角速度弹簧回正到静置微倾角
    if (prefersReducedMotion()) {
      settleNow(id);
    } else {
      springFor(id).start(
        { x: pose.rot, y: pose.scale, vx: gesture.torqueV, vy: 0 },
        { x: 0, y: 1 },
        SPRING_SETTLE,
      );
    }
    rerender();
  };

  const onCardPointerCancel = (): void => {
    const gesture = gestureRef.current;
    if (!gesture.active) return;
    gesture.active = false;
    settleNow(gesture.id);
    setDraggingId(null);
    if (gesture.dockHot) {
      gesture.dockHot = false;
      setDockHot(false);
    }
    rerender();
  };

  const dockActive = dockHot || dockHover;

  return (
    <div
      className="fade-in relative isolate grid min-h-[40vh] grid-cols-1 content-start gap-7 pb-10 sm:grid-cols-2 lg:grid-cols-3"
      style={{ touchAction: 'pan-y' }}
      onClick={onBackgroundClick}
      {...pinch}
    >
      {entries.map((entry, index) => {
        const pose = posesRef.current.get(entry.id) ?? REST_POSE;
        const dragging = draggingId === entry.id;
        return (
          <div
            key={entry.id}
            data-flip-id={entry.id}
            ref={(el) => {
              if (el) cardElsRef.current.set(entry.id, el);
              else cardElsRef.current.delete(entry.id);
            }}
            className={`self-start ${dragging ? 'spread-lift cursor-grabbing' : 'cursor-grab'}`}
            style={{
              position: 'relative',
              zIndex: pose.z,
              transform: transformOf(pose),
              touchAction: 'none',
              userSelect: dragging ? 'none' : undefined,
            }}
            onPointerDown={(event) => onCardPointerDown(event, entry.id)}
            onPointerMove={onCardPointerMove}
            onPointerUp={onCardPointerUp}
            onPointerCancel={onCardPointerCancel}
            onDragStart={(event) => event.preventDefault()}
          >
            <div
              className="spread-card card-enter"
              style={
                {
                  '--tilt': SPREAD_TILTS[index % SPREAD_TILTS.length],
                  animationDelay: `${Math.min(index, 8) * 45}ms`,
                } as CSSProperties
              }
            >
              {renderCard(entry)}
            </div>
          </div>
        );
      })}

      {/* 零文字聚拢底座：3 片微缩纸卡 扇形 → 齐叠，纯图形演示“点我或拖给我” */}
      <button
        type="button"
        ref={dockRef}
        aria-label="把散开的照片收拢成一叠"
        onClick={() => onGather()}
        onPointerEnter={(event) => {
          if (event.pointerType === 'mouse') setDockHover(true);
        }}
        onPointerLeave={() => setDockHover(false)}
        data-active={dockActive ? 'true' : undefined}
        data-hot={dockHot ? 'true' : undefined}
        className="gather-dock fixed bottom-6 left-1/2 z-50 flex h-12 w-16 -translate-x-1/2 items-center justify-center rounded-2xl border border-hairline bg-surface/85 shadow-warm-sm backdrop-blur-md"
      >
        <svg width="40" height="32" viewBox="0 0 40 32" fill="none" aria-hidden>
          <g className="dock-card dock-card-1">
            <rect x="12" y="6" width="16" height="22" rx="2.5" fill="var(--bg-stack-2)" stroke="var(--border-hairline)" strokeWidth="1" />
          </g>
          <g className="dock-card dock-card-2">
            <rect x="12" y="6" width="16" height="22" rx="2.5" fill="var(--bg-stack-1)" stroke="var(--border-hairline)" strokeWidth="1" />
          </g>
          <g className="dock-card dock-card-3">
            <rect x="12" y="6" width="16" height="22" rx="2.5" fill="var(--bg-surface)" stroke="var(--border-hairline)" strokeWidth="1" />
            <rect x="15" y="9.5" width="10" height="7" rx="1" fill="var(--bg-subtle)" />
          </g>
        </svg>
      </button>
    </div>
  );
}