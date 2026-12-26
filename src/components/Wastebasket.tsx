import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { JournalEntry, SongAttachment } from '../types/journal';
import { MOOD_MAP } from '../types/journal';
import { formatCompactDateTime } from '../lib/date';
import { normalizeExternalUrl } from '../lib/text';
import { useStoredImageUrl } from '../hooks/useObjectUrl';
import { ContentBody, PhotoGrid } from './EntryCard';
import {
  BASKET_CAPACITY,
  isOutsideRim,
  layoutPaperBalls,
  layoutTopDownBalls,
  sampleParabolicArc,
  type PaperBall,
  type Point2D,
  type TopDownBallLayout,
  type TrashedNote,
} from '../lib/trash';

export interface TossRequest {
  id: string;
  ball: PaperBall;
  origin: Point2D;
  /** 单调递增，区分两次投递 */
  token: number;
}

export interface WastebasketProps {
  items: readonly TrashedNote[];
  toss: TossRequest | null;
  /** CardStack 下拖进度 0..1：>0.1 预热探出，>=1 陶土高亮 */
  dragDeleteProgress: number;
  onRestore: (entry: JournalEntry) => void;
  onEmpty: () => void;
}

/* 投递两段式：前 28% 揉皱，后 72% 抛物线旋飞（总 520ms） */
const TOSS_MS = 520;
const CRUMPLE_RATIO = 0.28;
const DOUBLE_CLICK_MS = 230;
const EMPTY_ANIM_MS = 480;
const ROLL_MS = 480;
const FOLD_MS = 170;

/* 侧视舞台几何：篓体 88×95 锚右下角；纸团布局原点与篓口（场景坐标） */
const CENTER = { x: 146, y: 63 };
const MOUTH = { x: 146, y: 24 };
const BODY_CENTER = { x: 44, y: 54 };

const TINT_FILL: Record<PaperBall['tint'], string> = {
  warm: 'var(--ball-warm)',
  oat: 'var(--ball-oat)',
  kraft: 'var(--ball-kraft)',
};

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function seedUnit(seed: number, salt: number): number {
  let x = (seed ^ Math.imul(salt, 0x9e3779b1)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  return (x >>> 0) / 0x100000000;
}

/** 揉皱纸团：不规则多边形 + 确定性折痕 + 顶面高光，配色走昼夜变量 */
function BallSprite({ ball, size }: { ball: PaperBall; size: number }) {
  const cx = 11 + seedUnit(ball.seed, 7) * 6;
  const cy = 10 + seedUnit(ball.seed, 13) * 6;
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" aria-hidden>
      <path
        d="M14 2.4 L21.6 5.2 L25.6 12 L24 19.8 L17.4 25.2 L9 24.4 L3.2 18.6 L2.6 10.6 L7.4 4.2 Z"
        fill={TINT_FILL[ball.tint]}
        stroke="var(--ball-line)"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <path
        d={`M7.4 4.2 L${cx.toFixed(1)} ${cy.toFixed(1)} L24 19.8 M${cx.toFixed(1)} ${cy.toFixed(1)} L9 24.4 M${cx.toFixed(1)} ${cy.toFixed(1)} L25.6 12 M${cx.toFixed(1)} ${cy.toFixed(1)} L2.6 10.6 M${cx.toFixed(1)} ${cy.toFixed(1)} L21.6 5.2`}
        fill="none"
        stroke="var(--ball-crease)"
        strokeWidth="0.9"
        strokeLinecap="round"
        opacity="0.55"
      />
      <path
        d={`M14 2.4 L21.6 5.2 L${cx.toFixed(1)} ${cy.toFixed(1)} Z`}
        fill="rgb(255 255 255 / 0.28)"
      />
    </svg>
  );
}

/** 后壁 + 网线 + 篓口内腔（zIndex 0，纸团层之下） */
function BasketBack() {
  const diagonals: string[] = [];
  for (let i = 0; i < 15; i++) {
    diagonals.push(`M${i * 8 - 40} 8 L${i * 8 + 8} 98`);
    diagonals.push(`M${i * 8 + 40} 8 L${i * 8 - 8} 98`);
  }
  return (
    <svg
      aria-hidden
      className="absolute inset-0"
      style={{ zIndex: 0 }}
      width="88"
      height="95"
      viewBox="0 0 88 95"
      fill="none"
    >
      <defs>
        <clipPath id="basket-weave-clip">
          <path d="M8 14 L20 89 Q44 96 68 89 L80 14 Z" />
        </clipPath>
      </defs>
      <path d="M8 14 L20 89 Q44 96 68 89 L80 14 Z" fill="var(--basket-back)" />
      <g clipPath="url(#basket-weave-clip)" stroke="var(--basket-mesh)" strokeWidth="1" opacity="0.5">
        {diagonals.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </g>
      <ellipse cx="44" cy="14" rx="36" ry="6.5" fill="var(--basket-mouth)" />
    </svg>
  );
}

/** 前壁半透明竖肋 + 横箍 + 篓口环（zIndex 2，纸团层之上；currentColor 承接陶土高亮） */
function BasketFront() {
  const ribs = [14, 24, 34, 44, 54, 64, 74];
  const bands = [36, 56, 76];
  return (
    <svg
      aria-hidden
      className="absolute inset-0"
      style={{ zIndex: 2 }}
      width="88"
      height="95"
      viewBox="0 0 88 95"
      fill="none"
    >
      <path d="M8 14 L20 89 Q44 96 68 89 L80 14 Z" fill="var(--basket-front)" fillOpacity="0.5" />
      {ribs.map((x) => {
        const bottom = 44 + (x - 44) * 0.6;
        return (
          <path
            key={x}
            d={`M${x} 16 Q${(x + bottom) / 2} 55 ${bottom.toFixed(1)} 90`}
            stroke="var(--basket-rib)"
            strokeWidth="1.3"
            opacity="0.75"
          />
        );
      })}
      {bands.map((y) => {
        const half = 36 - (y - 14) * 0.16;
        return (
          <path
            key={y}
            d={`M${(44 - half).toFixed(1)} ${y} Q44 ${y + 5} ${(44 + half).toFixed(1)} ${y}`}
            stroke="var(--basket-rib)"
            strokeWidth="1.1"
            opacity="0.5"
          />
        );
      })}
      <ellipse cx="44" cy="14" rx="36" ry="6.5" stroke="currentColor" strokeWidth="2.4" />
      <ellipse cx="44" cy="14" rx="31" ry="4.6" stroke="var(--basket-rib)" strokeWidth="1" opacity="0.6" />
    </svg>
  );
}

/** 展开便签里的歌曲行：离线封面优先，外链仅 http(s) */
function SongRow({ song }: { song: SongAttachment }) {
  const offlineCover = useStoredImageUrl(song.coverImageId);
  const cover = offlineCover ?? normalizeExternalUrl(song.coverUrl);
  const href = normalizeExternalUrl(song.url);
  return (
    <div className="mt-2.5 flex items-center gap-2 rounded-lg bg-subtle/60 px-2.5 py-1.5">
      <span className="h-7 w-7 shrink-0 overflow-hidden rounded-[4px] border border-hairline bg-stack-2">
        {cover && <img src={cover} alt="" className="h-full w-full object-cover" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ui font-medium text-primary">{song.title}</span>
        {song.artist && <span className="block truncate text-meta text-muted">{song.artist}</span>}
      </span>
      {href && (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="在新窗口打开原曲"
          className="shrink-0 rounded-full p-1 text-muted transition-colors duration-150 hover:text-primary"
        >
          <ArrowUpRight size={13} />
        </a>
      )}
    </div>
  );
}

interface InspectorItemProps {
  layout: TopDownBallLayout;
  entry: JournalEntry;
  expanded: boolean;
  folding: boolean;
  rimRadius: number;
  onToggle: () => void;
  onRestore: () => void;
  onHot: (hot: boolean) => void;
}

/**
 * 俯视篓内单颗纸团：单击原地展开便签；按住拖出圆环外松手恢复，
 * 未越界弹簧回落（overshoot 曲线），越界时圆环柔亮、纸团舒展放大。
 */
function InspectorItem({
  layout,
  entry,
  expanded,
  folding,
  rimRadius,
  onToggle,
  onRestore,
  onHot,
}: InspectorItemProps) {
  const [offset, setOffset] = useState<Point2D | null>(null);
  const [dragging, setDragging] = useState(false);
  const gestureRef = useRef({ active: false, id: -1, sx: 0, sy: 0, moved: false });

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if ((event.target as HTMLElement).closest('a')) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    gestureRef.current = {
      active: true,
      id: event.pointerId,
      sx: event.clientX,
      sy: event.clientY,
      moved: false,
    };
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const gesture = gestureRef.current;
    if (!gesture.active || event.pointerId !== gesture.id) return;
    const dx = event.clientX - gesture.sx;
    const dy = event.clientY - gesture.sy;
    if (!gesture.moved && Math.hypot(dx, dy) > 7) {
      gesture.moved = true;
      setDragging(true);
    }
    if (gesture.moved) {
      setOffset({ x: dx, y: dy });
      onHot(isOutsideRim(layout.x + dx, layout.y + dy, rimRadius));
    }
  };

  const finish = (event: PointerEvent<HTMLDivElement>, cancelled: boolean): void => {
    const gesture = gestureRef.current;
    if (!gesture.active || event.pointerId !== gesture.id) return;
    gesture.active = false;
    const dx = event.clientX - gesture.sx;
    const dy = event.clientY - gesture.sy;
    const outside = gesture.moved && isOutsideRim(layout.x + dx, layout.y + dy, rimRadius);
    setDragging(false);
    setOffset(null);
    onHot(false);
    if (cancelled) return;
    if (!gesture.moved) {
      onToggle();
      return;
    }
    if (outside) onRestore();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!expanded && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      onToggle();
    }
  };

  const mood = entry.mood ? MOOD_MAP[entry.mood] : undefined;
  const wrapperStyle: CSSProperties = {
    left: `calc(50% + ${layout.x}px)`,
    top: `calc(50% + ${layout.y}px)`,
    zIndex: dragging ? 60 : expanded ? 50 : layout.zIndex + 1,
    transform: offset ? `translate3d(${offset.x}px, ${offset.y}px, 0)` : undefined,
    transition: dragging ? 'none' : 'transform 320ms cubic-bezier(0.34, 1.56, 0.64, 1)',
    touchAction: 'none',
  };

  return (
    <div
      className="absolute"
      style={wrapperStyle}
      role={expanded ? undefined : 'button'}
      tabIndex={expanded ? -1 : 0}
      aria-label={expanded ? undefined : `展开 ${formatCompactDateTime(entry.createdAt)} 的便签`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => finish(event, false)}
      onPointerCancel={(event) => finish(event, true)}
      onKeyDown={onKeyDown}
    >
      {expanded ? (
        <div className="trash-centerer">
          <div className={`trash-note ${folding ? 'note-fold' : 'note-unfold'}`}>
            <div className="flex items-center gap-2.5 text-meta text-muted">
              <span className="tabular-nums">{formatCompactDateTime(entry.createdAt)}</span>
              {mood && (
                <span className="flex items-center gap-1.5 text-secondary">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: mood.color }} />
                  {mood.label}
                </span>
              )}
            </div>
            {entry.imageIds.length > 0 && (
              <div className="pt-2">
                <PhotoGrid imageIds={entry.imageIds} flush />
              </div>
            )}
            {entry.content.trim() && (
              <div className="pt-2">
                <ContentBody content={entry.content} className="text-ui text-primary" />
              </div>
            )}
            {entry.song && <SongRow song={entry.song} />}
          </div>
        </div>
      ) : (
        <div
          className="topdown-ball"
          style={{
            transform: `translate(-50%, -50%) rotate(${layout.rot}deg) scale(${(layout.scale * (dragging ? 1.15 : 1)).toFixed(3)})`,
          }}
        >
          <BallSprite ball={layout.ball} size={30} />
        </div>
      )}
    </div>
  );
}

/**
 * 实体废纸篓（Side B spec §2.2）：右下角侧视分层 SVG 篓 + 抛物线投递 +
 * 溢出纸团滚落 + 下拖预热微倾；单击（230ms 区分双击）开俯视舞台，
 * 双击倾倒消散清空；俯视内单击展开折痕便签、拖出篓口恢复。
 */
export function Wastebasket({
  items,
  toss,
  dragDeleteProgress,
  onRestore,
  onEmpty,
}: WastebasketProps) {
  const [flight, setFlight] = useState<{
    x: number;
    y: number;
    rot: number;
    scale: number;
    crumple: number;
  } | null>(null);
  const [thumpToken, setThumpToken] = useState(0);
  const [rolling, setRolling] = useState<{ id: string; x: number; y: number } | null>(null);
  const [emptying, setEmptying] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [foldingId, setFoldingId] = useState<string | null>(null);
  const [rimHot, setRimHot] = useState(false);
  const [rimSize, setRimSize] = useState(340);

  const bodyRef = useRef<HTMLDivElement>(null);
  const rimRef = useRef<HTMLDivElement>(null);
  const clickTimerRef = useRef<number | null>(null);
  const emptyTimerRef = useRef<number | null>(null);
  const rollTimerRef = useRef<number | null>(null);
  const foldTimerRef = useRef<number | null>(null);
  const tossTokenRef = useRef(0);

  const balls = useMemo(() => items.map((item) => item.ball), [items]);
  const entryById = useMemo(() => {
    const map = new Map<string, JournalEntry>();
    for (const item of items) map.set(item.entry.id, item.entry);
    return map;
  }, [items]);

  /* 飞行中的纸团先从篓内布局隐去，落篓一刻才现身 */
  const layouts = useMemo(() => {
    const settled = flight && toss ? balls.filter((ball) => ball.id !== toss.id) : balls;
    return layoutPaperBalls(settled);
  }, [balls, flight, toss]);

  const mouthPoint = useCallback((): Point2D => {
    const rect = bodyRef.current?.getBoundingClientRect();
    if (rect && rect.width > 0) {
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height * 0.16 };
    }
    return { x: window.innerWidth - 60, y: window.innerHeight - 90 };
  }, []);

  /* 抛物线投递：rAF 驱动 transform/opacity；落篓触发 Q 弹回震，超容量滚落左侧 */
  useLayoutEffect(() => {
    if (!toss || toss.token === tossTokenRef.current) return;
    tossTokenRef.current = toss.token;
    const { origin, ball, id } = toss;
    const end = mouthPoint();
    const total = items.length;
    const settledBalls = items.map((item) => item.ball);

    const land = (): void => {
      setFlight(null);
      setThumpToken((token) => token + 1);
      if (total > BASKET_CAPACITY) {
        const target = layoutPaperBalls(settledBalls).find(
          (layout) => layout.id === id && layout.zone === 'overflow',
        );
        if (target) {
          setRolling({
            id,
            x: MOUTH.x - (CENTER.x + target.x),
            y: MOUTH.y - (CENTER.y + target.y),
          });
          if (rollTimerRef.current !== null) window.clearTimeout(rollTimerRef.current);
          rollTimerRef.current = window.setTimeout(() => {
            rollTimerRef.current = null;
            setRolling(null);
          }, ROLL_MS);
        }
      }
    };

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      land();
      return;
    }

    setFlight({ x: origin.x, y: origin.y, rot: 0, scale: 1, crumple: 0 });
    const start = performance.now();
    let raf = 0;
    const step = (now: number): void => {
      const t = Math.min(1, (now - start) / TOSS_MS);
      if (t <= CRUMPLE_RATIO) {
        const u = t / CRUMPLE_RATIO;
        setFlight({ x: origin.x, y: origin.y, rot: 16 * u, scale: 1, crumple: u });
      } else {
        const u = (t - CRUMPLE_RATIO) / (1 - CRUMPLE_RATIO);
        const sample = sampleParabolicArc(origin, end, u);
        setFlight({
          x: sample.x,
          y: sample.y,
          rot: sample.rot + ball.rot,
          scale: sample.scale * ball.scale,
          crumple: 1,
        });
      }
      if (t < 1) raf = requestAnimationFrame(step);
      else land();
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [toss, items, mouthPoint]);

  /* 俯视舞台：测量圆环实际尺寸（min(82vw,340px)），Esc 关闭 */
  useLayoutEffect(() => {
    if (!inspectorOpen) return;
    const measure = (): void => {
      const el = rimRef.current;
      if (el) setRimSize(el.getBoundingClientRect().width);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [inspectorOpen]);

  useEffect(() => {
    if (!inspectorOpen) return;
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setInspectorOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectorOpen]);

  /* 篓被捞空 / 清空后俯视舞台自动隐退 */
  useEffect(() => {
    if (inspectorOpen && items.length === 0) setInspectorOpen(false);
  }, [inspectorOpen, items.length]);

  useEffect(
    () => () => {
      if (clickTimerRef.current !== null) window.clearTimeout(clickTimerRef.current);
      if (emptyTimerRef.current !== null) window.clearTimeout(emptyTimerRef.current);
      if (rollTimerRef.current !== null) window.clearTimeout(rollTimerRef.current);
      if (foldTimerRef.current !== null) window.clearTimeout(foldTimerRef.current);
    },
    [],
  );

  const requestCollapse = useCallback((): void => {
    if (expandedId === null || foldingId !== null) return;
    setFoldingId(expandedId);
    if (foldTimerRef.current !== null) window.clearTimeout(foldTimerRef.current);
    foldTimerRef.current = window.setTimeout(() => {
      foldTimerRef.current = null;
      setExpandedId(null);
      setFoldingId(null);
    }, FOLD_MS);
  }, [expandedId, foldingId]);

  const toggleExpand = useCallback(
    (id: string): void => {
      if (expandedId === id) {
        requestCollapse();
        return;
      }
      if (foldTimerRef.current !== null) {
        window.clearTimeout(foldTimerRef.current);
        foldTimerRef.current = null;
      }
      setFoldingId(null);
      setExpandedId(id);
    },
    [expandedId, requestCollapse],
  );

  /* 单击 vs 双击（230ms）：单击开俯视舞台；双击倾倒消散 → onEmpty */
  const onBasketClick = (): void => {
    if (emptying || items.length === 0) return;
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
      setEmptying(true);
      if (emptyTimerRef.current !== null) window.clearTimeout(emptyTimerRef.current);
      emptyTimerRef.current = window.setTimeout(() => {
        emptyTimerRef.current = null;
        setEmptying(false);
        onEmpty();
      }, EMPTY_ANIM_MS);
      return;
    }
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null;
      setInspectorOpen(true);
    }, DOUBLE_CLICK_MS);
  };

  const progress = clamp01(dragDeleteProgress);
  const visible = items.length > 0 || flight !== null || emptying || progress > 0.1;
  const peekLift = items.length === 0 && !flight ? (1 - progress) * 34 : (1 - progress) * 3;

  const rimRadius = Math.max(40, rimSize / 2 - 10);
  const topDownLayouts = useMemo(
    () => layoutTopDownBalls(balls, Math.max(30, rimSize / 2 - 24)),
    [balls, rimSize],
  );

  const noteOpacity = flight
    ? flight.crumple < 0.55
      ? 1
      : 1 - (flight.crumple - 0.55) / 0.45
    : 0;
  const ballOpacity = flight
    ? flight.crumple < 0.45
      ? 0
      : (flight.crumple - 0.45) / 0.55
    : 1;

  const insideLayouts = layouts.filter((layout) => layout.zone === 'inside');
  const overflowLayouts = layouts.filter((layout) => layout.zone === 'overflow');

  return (
    <>
      <div
        className="wastebasket"
        data-visible={visible}
        data-hot={progress >= 1}
        data-emptying={emptying}
        style={{
          transform: visible
            ? `translateY(${peekLift.toFixed(1)}px) rotate(${(-5 * progress).toFixed(2)}deg)`
            : 'translateY(30px)',
          transition: progress > 0 ? 'opacity 180ms ease-out' : undefined,
        }}
      >
        <div key={thumpToken} className={`basket-scene ${thumpToken > 0 ? 'basket-thump' : ''}`}>
          <div className="basket-shadow" aria-hidden />

          {/* 溢出纸团：篓左侧桌面，新溢出者从篓口滚落 */}
          {overflowLayouts.map((layout, index) => (
            <div
              key={layout.id}
              className={`basket-ball ${rolling?.id === layout.id ? 'basket-ball-rolling' : ''} ${emptying ? 'ball-dissolve' : ''}`}
              style={
                {
                  left: CENTER.x + layout.x,
                  top: CENTER.y + layout.y,
                  zIndex: 1,
                  '--roll-x': `${rolling?.id === layout.id ? rolling.x : 0}px`,
                  '--roll-y': `${rolling?.id === layout.id ? rolling.y : 0}px`,
                  animationDelay: emptying ? `${index * 24}ms` : undefined,
                } as CSSProperties
              }
            >
              <div style={{ transform: `rotate(${layout.rot}deg) scale(${layout.scale})` }}>
                <BallSprite ball={layout.ball} size={22} />
              </div>
            </div>
          ))}

          {/* 侧视篓体：后网 → 篓内纸团 → 前肋 + 篓口 */}
          <div ref={bodyRef} className="basket-body">
            <BasketBack />
            {insideLayouts.map((layout, index) => (
              <div
                key={layout.id}
                className={`basket-ball ${emptying ? 'ball-dissolve' : ''}`}
                style={{
                  left: BODY_CENTER.x + layout.x,
                  top: BODY_CENTER.y + layout.y,
                  zIndex: 1,
                  animationDelay: emptying ? `${index * 24}ms` : undefined,
                }}
              >
                <div style={{ transform: `rotate(${layout.rot}deg) scale(${layout.scale})` }}>
                  <BallSprite ball={layout.ball} size={22} />
                </div>
              </div>
            ))}
            <BasketFront />
          </div>

          <button
            type="button"
            className="basket-hit"
            aria-label={`废纸篓，共 ${items.length} 颗纸团：单击打开俯视查看，双击清空`}
            onClick={onBasketClick}
          />
        </div>
      </div>

      {/* 投递飞行层：前 28% 微缩便签揉成纸团，后 72% 抛物线旋飞入篓口 */}
      {flight && toss && (
        <div
          aria-hidden
          className="toss-flight"
          style={{ transform: `translate3d(${flight.x}px, ${flight.y}px, 0)` }}
        >
          <div
            style={{
              transform: `translate(-50%, -50%) rotate(${flight.rot.toFixed(1)}deg) scale(${flight.scale.toFixed(3)})`,
            }}
          >
            {flight.crumple < 1 ? (
              <div className="relative h-[56px] w-[46px]">
                <div
                  className="toss-note absolute inset-0"
                  style={{
                    opacity: noteOpacity,
                    transform: `scale(${(1 - 0.72 * flight.crumple).toFixed(3)}) rotate(${(10 * flight.crumple).toFixed(1)}deg)`,
                  }}
                >
                  <span />
                  <span />
                  <span />
                </div>
                <div
                  className="absolute inset-0 flex items-center justify-center"
                  style={{
                    opacity: ballOpacity,
                    transform: `scale(${(0.5 + 0.5 * flight.crumple).toFixed(3)})`,
                  }}
                >
                  <BallSprite ball={toss.ball} size={26} />
                </div>
              </div>
            ) : (
              <BallSprite ball={toss.ball} size={26} />
            )}
          </div>
        </div>
      )}

      {/* 俯视废纸篓舞台：居中圆形篓口 + 平铺纸团 + 展开/拖出恢复 */}
      {inspectorOpen && (
        <div className="trash-backdrop" onClick={() => setInspectorOpen(false)}>
          <div
            ref={rimRef}
            role="dialog"
            aria-modal="true"
            aria-label="俯视废纸篓"
            className="topdown-rim"
            data-hot={rimHot}
            onClick={(event) => {
              event.stopPropagation();
              if (expandedId && event.target === event.currentTarget) requestCollapse();
            }}
          >
            {topDownLayouts.map((layout) => {
              const entry = entryById.get(layout.id);
              if (!entry) return null;
              return (
                <InspectorItem
                  key={layout.id}
                  layout={layout}
                  entry={entry}
                  expanded={expandedId === layout.id}
                  folding={foldingId === layout.id}
                  rimRadius={rimRadius}
                  onToggle={() => toggleExpand(layout.id)}
                  onRestore={() => onRestore(entry)}
                  onHot={setRimHot}
                />
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}