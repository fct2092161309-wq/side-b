import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import {
  PET_CATALOG,
  getUnlockedSpecies,
  resolveLandingSurface,
  stepPetWander,
  type PetPerch,
  type PetSpecies,
  type PetState,
  type SurfaceRect,
  type WanderAgent,
} from '../lib/pets';
import type { Theme } from '../hooks/useTheme';
import { PetSprite, type PetPose } from './PetSprites';

export interface FeedRequest {
  species: PetSpecies;
  /** 单调递增，区分两次投喂 */
  token: number;
}

export interface DeskPetsProps {
  state: PetState;
  theme: Theme;
  entryCount: number;
  /** audioPlayer 正在播放（含起转）→ 随乐摇摆 */
  playing: boolean;
  /** 最近一次丢纸团时间戳：变化时朝右下张望 */
  lastTossAt: number | null;
  feedRequest: FeedRequest | null;
  onPet: (species: PetSpecies) => void;
  onFeed: (species: PetSpecies) => void;
  onFeedRequest: (species: PetSpecies) => void;
}

const SPRITE = 50;
const HALF = SPRITE / 2;
const ENTRY_PAW_OVERLAP = 6;
const PAD_X = 12;
/** 右下角废纸篓舞台宽约 190 + 右边距 14，底部巡游避开这片区域 */
const BASKET_EXCLUDE = 214;
const TAP_MOVE_PX = 6;
const DOUBLE_TAP_MS = 280;
const HAPPY_MS = 700;
const EAT_MS = 1600;
const WAKE_MS = 4000;
const GLANCE_MS = 1300;
const RUN_SPEED = 96;
const SNACK_AHEAD = 46;

type Mode = 'wander' | 'run' | 'eat';

interface Runtime {
  agent: WanderAgent;
  perch: PetPerch;
  mode: Mode;
  snackX: number | null;
  eatUntil: number;
  happyUntil: number;
  awakeUntil: number;
  glanceUntil: number;
  dragging: boolean;
  moved: boolean;
  dragX: number;
  dragY: number;
  grabDX: number;
  grabDY: number;
  startX: number;
  startY: number;
  lastTap: number;
  fed: boolean;
}

interface PetView {
  pose: PetPose;
  facing: 1 | -1;
  glancing: boolean;
  burst: number;
}

const IDLE_VIEW: PetView = { pose: 'idle', facing: 1, glancing: false, burst: 0 };

function freshRuntime(x: number, y: number, perch: PetPerch): Runtime {
  return {
    agent: { x, y, vx: 0, vy: 0, facing: 1, moving: false, timer: 0.6 + Math.random() },
    perch,
    mode: 'wander',
    snackX: null,
    eatUntil: 0,
    happyUntil: 0,
    awakeUntil: 0,
    glanceUntil: 0,
    dragging: false,
    moved: false,
    dragX: x - HALF,
    dragY: y - SPRITE,
    grabDX: HALF,
    grabDY: HALF,
    startX: 0,
    startY: 0,
    lastTap: 0,
    fed: false,
  };
}

function getEntryRect(): SurfaceRect | null {
  const el = document.querySelector('.composer-card');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}

function getViewport(): SurfaceRect {
  return { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
}

/** 某停驻面的水平巡游边界（y 固定，height=0） */
function wanderBounds(perch: PetPerch, entryRect: SurfaceRect | null, vp: SurfaceRect): SurfaceRect {
  if (perch === 'entry' && entryRect) {
    const width = Math.max(0, entryRect.width - PAD_X * 2);
    return { x: entryRect.x + PAD_X, y: entryRect.y, width, height: 0 };
  }
  const width = Math.max(0, vp.width - PAD_X - BASKET_EXCLUDE);
  return { x: PAD_X, y: vp.height, width, height: 0 };
}

function surfaceY(perch: PetPerch, entryRect: SurfaceRect | null, vp: SurfaceRect): number {
  if (perch === 'entry' && entryRect) return entryRect.y;
  return vp.height;
}

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 零食小鱼干 */
function SnackIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <ellipse cx="11" cy="12" rx="8" ry="5.5" fill="#e2a05f" />
      <path d="M19 12 l4 -3.5 v7 Z" fill="#d98e5f" />
      <circle cx="7.5" cy="11" r="1.1" fill="#2b2118" />
      <path d="M11 9.5 q2 2.5 0 5" fill="none" stroke="#c48078" strokeWidth="1" strokeLinecap="round" />
    </svg>
  );
}

/**
 * 桌面互动层：外层 pointer-events-none 绝不挡卡/输入，仅宠物本体可点可拖。
 * 巡游于记录框上沿（entry）或屏幕底部（bottom，避开右下废纸篓）。
 */
export function DeskPets({
  state,
  theme,
  entryCount,
  playing,
  lastTossAt,
  feedRequest,
  onPet,
  onFeed,
  onFeedRequest,
}: DeskPetsProps) {
  const unlocked = useMemo(() => getUnlockedSpecies(entryCount), [entryCount]);
  const active = useMemo(
    () => state.activeIds.filter((id) => unlocked.includes(id)),
    [state.activeIds, unlocked],
  );
  const activeKey = active.join(',');

  const runtimes = useRef(new Map<PetSpecies, Runtime>());
  const petEls = useRef(new Map<PetSpecies, HTMLButtonElement>());
  const snackEls = useRef(new Map<PetSpecies, HTMLDivElement>());
  const [views, setViews] = useState<Partial<Record<PetSpecies, PetView>>>({});
  const viewsRef = useRef(views);
  viewsRef.current = views;
  /** 摸头飘心计数独立于姿态，避免 rAF 姿态更新覆盖 */
  const burstRef = useRef<Partial<Record<PetSpecies, number>>>({});
  const [snackTick, setSnackTick] = useState(0);

  /** rAF 与事件回调读取最新 props，避免闭包过期 */
  const propsRef = useRef({ playing, dark: theme === 'dark', onPet, onFeed, onFeedRequest });
  propsRef.current = { playing, dark: theme === 'dark', onPet, onFeed, onFeedRequest };
  const activeRef = useRef(active);
  activeRef.current = active;
  const reducedRef = useRef(prefersReducedMotion());

  /* 同步运行时：新增伙伴初始化停驻面，移除伙伴清理 */
  useEffect(() => {
    const map = runtimes.current;
    const entryRect = getEntryRect();
    const vp = getViewport();
    active.forEach((species, index) => {
      if (map.has(species)) return;
      const perch: PetPerch = index === 0 ? 'entry' : 'bottom';
      const bounds = wanderBounds(perch, entryRect, vp);
      const ratio = 0.25 + (index % 4) * 0.18;
      const x = bounds.x + bounds.width * Math.min(0.9, ratio);
      map.set(species, freshRuntime(x, bounds.y, perch));
    });
    for (const species of [...map.keys()]) {
      if (!active.includes(species)) {
        map.delete(species);
        petEls.current.delete(species);
        snackEls.current.delete(species);
      }
    }
    setViews((prev) => {
      const next: Partial<Record<PetSpecies, PetView>> = {};
      for (const species of active) {
        next[species] = prev[species] ?? { ...IDLE_VIEW, burst: burstRef.current[species] ?? 0 };
      }
      return next;
    });
  }, [activeKey, active]);

  /* 主循环：巡游 / 跑去啃食 / 拖动定位 / 姿态判定 */
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const frame = (now: number): void => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const entryRect = getEntryRect();
      const vp = getViewport();
      const { playing: isPlaying, dark, onFeed: feedDone } = propsRef.current;
      const reduced = reducedRef.current;
      let changed = false;
      const nextViews: Partial<Record<PetSpecies, PetView>> = {};
      let snackDirty = false;

      for (const species of activeRef.current) {
        const rt = runtimes.current.get(species);
        const el = petEls.current.get(species);
        if (!rt || !el) continue;
        const bounds = wanderBounds(rt.perch, entryRect, vp);
        const groundY = surfaceY(rt.perch, entryRect, vp);
        let px: number;
        let py: number;

        if (rt.dragging) {
          px = rt.dragX;
          py = rt.dragY;
        } else if (rt.mode === 'run' && rt.snackX !== null) {
          const target = Math.min(Math.max(rt.snackX, bounds.x), bounds.x + bounds.width);
          const dx = target - rt.agent.x;
          rt.agent.facing = dx >= 0 ? 1 : -1;
          if (reduced || Math.abs(dx) < 3) {
            rt.agent.x = target;
            rt.mode = 'eat';
            rt.eatUntil = now + EAT_MS;
            rt.fed = false;
            snackDirty = true;
          } else {
            const step = Math.sign(dx) * Math.min(Math.abs(dx), RUN_SPEED * dt);
            rt.agent.x += step;
            rt.agent.moving = true;
          }
          rt.agent.y = groundY;
          px = rt.agent.x - HALF;
          py = groundY - SPRITE + (rt.perch === 'entry' ? ENTRY_PAW_OVERLAP : 0);
        } else if (rt.mode === 'eat') {
          if (now >= rt.eatUntil) {
            rt.mode = 'wander';
            rt.snackX = null;
            rt.agent.moving = false;
            rt.agent.timer = 0.6;
            snackDirty = true;
            if (!rt.fed) {
              rt.fed = true;
              feedDone(species);
            }
          }
          rt.agent.y = groundY;
          px = rt.agent.x - HALF;
          py = groundY - SPRITE + (rt.perch === 'entry' ? ENTRY_PAW_OVERLAP : 0);
        } else {
          if (!reduced) {
            rt.agent = stepPetWander(rt.agent, dt, bounds);
          } else {
            rt.agent.x = Math.min(Math.max(rt.agent.x, bounds.x), bounds.x + bounds.width);
            rt.agent.moving = false;
          }
          rt.agent.y = groundY;
          px = rt.agent.x - HALF;
          py = groundY - SPRITE + (rt.perch === 'entry' ? ENTRY_PAW_OVERLAP : 0);
        }

        el.style.transform = `translate(${px}px, ${py}px)`;

        /* 姿态优先级：拖动 > 啃食 > 摸头 > 随乐 > 黑夜打盹 > 行走 > 静息 */
        let pose: PetPose;
        if (rt.dragging) pose = 'drag';
        else if (rt.mode === 'eat') pose = 'eat';
        else if (now < rt.happyUntil) pose = 'happy';
        else if (isPlaying) pose = 'groove';
        else if (dark && now >= rt.awakeUntil) pose = 'sleep';
        else if (rt.agent.moving) pose = 'walk';
        else pose = 'idle';

        const glancing = now < rt.glanceUntil;
        const facing = rt.agent.facing;
        const prev = viewsRef.current[species];
        nextViews[species] = {
          pose,
          facing,
          glancing,
          burst: burstRef.current[species] ?? 0,
        };
        if (!prev || prev.pose !== pose || prev.facing !== facing || prev.glancing !== glancing) {
          changed = true;
        }

        /* 零食跟随停驻面 */
        const snackEl = snackEls.current.get(species);
        if (snackEl && rt.snackX !== null) {
          const sx = Math.min(Math.max(rt.snackX, bounds.x), bounds.x + bounds.width);
          snackEl.style.transform = `translate(${sx - 9}px, ${groundY - 16}px)`;
          snackEl.dataset.eaten = rt.mode === 'eat' ? 'true' : 'false';
        }
      }

      if (changed) {
        viewsRef.current = nextViews;
        setViews(nextViews);
      }
      if (snackDirty) setSnackTick((t) => t + 1);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  /* 投喂信号：前方落零食，跑去啃食 */
  const lastFeedToken = useRef(0);
  useEffect(() => {
    if (!feedRequest || feedRequest.token === lastFeedToken.current) return;
    lastFeedToken.current = feedRequest.token;
    const rt = runtimes.current.get(feedRequest.species);
    if (!rt) return;
    const entryRect = getEntryRect();
    const vp = getViewport();
    const bounds = wanderBounds(rt.perch, entryRect, vp);
    const ahead = rt.agent.x + rt.agent.facing * SNACK_AHEAD;
    rt.snackX = Math.min(Math.max(ahead, bounds.x), bounds.x + bounds.width);
    rt.mode = 'run';
    rt.awakeUntil = performance.now() + WAKE_MS;
    rt.happyUntil = 0;
    rt.fed = false;
    setSnackTick((t) => t + 1);
  }, [feedRequest]);

  /* 丢纸团：朝右下张望 */
  const lastTossRef = useRef<number | null>(null);
  useEffect(() => {
    if (lastTossAt === null || lastTossAt === lastTossRef.current) return;
    lastTossRef.current = lastTossAt;
    const now = performance.now();
    for (const rt of runtimes.current.values()) {
      rt.glanceUntil = now + GLANCE_MS;
      rt.awakeUntil = now + GLANCE_MS;
      rt.agent.facing = 1;
      rt.agent.moving = false;
      rt.agent.timer = GLANCE_MS / 1000;
    }
  }, [lastTossAt]);

  /* 减弱动效偏好实时同步 */
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (): void => {
      reducedRef.current = mq.matches;
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const petSpecies = useCallback((species: PetSpecies): void => {
    const rt = runtimes.current.get(species);
    if (!rt) return;
    const now = performance.now();
    rt.happyUntil = now + HAPPY_MS;
    rt.awakeUntil = now + WAKE_MS;
    rt.lastTap = Date.now();
    propsRef.current.onPet(species);
    const burst = (burstRef.current[species] ?? 0) + 1;
    burstRef.current[species] = burst;
    setViews((prev) => ({
      ...prev,
      [species]: { ...(prev[species] ?? IDLE_VIEW), burst },
    }));
  }, []);

  const onPointerDown = useCallback((species: PetSpecies, e: PointerEvent<HTMLButtonElement>): void => {
    const rt = runtimes.current.get(species);
    const el = petEls.current.get(species);
    if (!rt || !el) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    const rect = el.getBoundingClientRect();
    rt.moved = false;
    rt.dragging = false;
    rt.startX = e.clientX;
    rt.startY = e.clientY;
    rt.grabDX = e.clientX - rect.left;
    rt.grabDY = e.clientY - rect.top;
    rt.dragX = rect.left;
    rt.dragY = rect.top;
  }, []);

  const onPointerMove = useCallback((species: PetSpecies, e: PointerEvent<HTMLButtonElement>): void => {
    const rt = runtimes.current.get(species);
    const el = petEls.current.get(species);
    if (!rt || !el || !el.hasPointerCapture(e.pointerId)) return;
    const dist = Math.hypot(e.clientX - rt.startX, e.clientY - rt.startY);
    if (!rt.moved && dist > TAP_MOVE_PX) {
      rt.moved = true;
      rt.dragging = true;
      rt.mode = 'wander';
      rt.snackX = null;
    }
    if (rt.dragging) {
      rt.dragX = e.clientX - rt.grabDX;
      rt.dragY = e.clientY - rt.grabDY;
      el.style.transform = `translate(${rt.dragX}px, ${rt.dragY}px)`;
    }
  }, []);

  const onPointerUp = useCallback((species: PetSpecies, e: PointerEvent<HTMLButtonElement>): void => {
    const rt = runtimes.current.get(species);
    const el = petEls.current.get(species);
    if (!rt || !el) return;
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    if (rt.dragging) {
      const landing = resolveLandingSurface({ x: e.clientX, y: e.clientY }, getEntryRect(), getViewport());
      rt.agent.x = landing.x;
      rt.agent.y = landing.y;
      rt.perch = landing.perch;
      rt.agent.moving = false;
      rt.agent.timer = 0.5;
      rt.dragging = false;
      rt.moved = false;
      return;
    }
    rt.moved = false;
    const now = Date.now();
    if (now - rt.lastTap < DOUBLE_TAP_MS) {
      rt.lastTap = 0;
      propsRef.current.onFeedRequest(species);
    } else {
      petSpecies(species);
    }
  }, [petSpecies]);

  const onPointerCancel = useCallback((species: PetSpecies): void => {
    const rt = runtimes.current.get(species);
    if (!rt) return;
    rt.dragging = false;
    rt.moved = false;
  }, []);

  const onKeyDown = useCallback((species: PetSpecies, e: KeyboardEvent<HTMLButtonElement>): void => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      petSpecies(species);
    }
  }, [petSpecies]);

  const dark = theme === 'dark';

  return (
    <div className="pointer-events-none fixed inset-0 z-[35]">
      {active.map((species) => {
        const view = views[species] ?? IDLE_VIEW;
        const rt = runtimes.current.get(species);
        const showSnack = rt != null && rt.snackX !== null;
        const label = `${PET_CATALOG[species].label}：单击摸头，双击喂零食，可拖动`;
        return (
          <div key={species}>
            <button
              type="button"
              ref={(el) => {
                if (el) petEls.current.set(species, el);
                else petEls.current.delete(species);
              }}
              aria-label={label}
              className="desk-pet pointer-events-auto absolute left-0 top-0 cursor-grab touch-none select-none border-0 bg-transparent p-0 active:cursor-grabbing"
              style={{ width: SPRITE, height: SPRITE }}
              onPointerDown={(e) => onPointerDown(species, e)}
              onPointerMove={(e) => onPointerMove(species, e)}
              onPointerUp={(e) => onPointerUp(species, e)}
              onPointerCancel={() => onPointerCancel(species)}
              onKeyDown={(e) => onKeyDown(species, e)}
            >
              <span className="block h-full w-full" style={{ transform: `scaleX(${view.facing})` }}>
                <PetSprite
                  species={species}
                  style={state.style}
                  pose={view.pose}
                  dark={dark}
                  size={SPRITE}
                  className={view.glancing ? 'pet-glance' : undefined}
                />
              </span>
              {view.burst > 0 && (
                <span
                  key={view.burst}
                  className="pointer-events-none absolute inset-x-0 top-0 flex justify-center gap-1"
                >
                  {[0, 1, 2].map((i) => (
                    <svg
                      key={i}
                      className="pet-heart"
                      style={{ animationDelay: `${i * 120}ms` }}
                      width="12"
                      height="12"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <path
                        d="M12 21 C5 15 2 11 2 7.5 C2 4.5 4.5 2 7.5 2 C9.5 2 11 3 12 4.5 C13 3 14.5 2 16.5 2 C19.5 2 22 4.5 22 7.5 C22 11 19 15 12 21 Z"
                        fill="#c48078"
                      />
                    </svg>
                  ))}
                </span>
              )}
            </button>
            {showSnack && (
              <div
                ref={(el) => {
                  if (el) snackEls.current.set(species, el);
                  else snackEls.current.delete(species);
                }}
                className="pet-snack pointer-events-none absolute left-0 top-0"
                style={{ width: 18, height: 18 }}
                data-eaten="false"
                data-snack-tick={snackTick}
              >
                <SnackIcon />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default DeskPets;