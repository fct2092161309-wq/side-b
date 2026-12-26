import type { JournalEntry } from '../types/journal';

export type PaperTint = 'warm' | 'oat' | 'kraft';

export interface Point2D {
  x: number;
  y: number;
}

export interface PaperBall {
  id: string;
  seed: number;
  tint: PaperTint;
  rot: number;
  scale: number;
  createdAt: number;
}

export interface TrashedNote {
  entry: JournalEntry;
  ball: PaperBall;
  trashedAt: number;
}

export interface BallLayout {
  id: string;
  ball: PaperBall;
  x: number;
  y: number;
  rot: number;
  scale: number;
  zone: 'inside' | 'overflow';
  zIndex: number;
}

export interface TopDownBallLayout {
  id: string;
  ball: PaperBall;
  x: number;
  y: number;
  rot: number;
  scale: number;
  zIndex: number;
}

export interface ArcSample {
  x: number;
  y: number;
  rot: number;
  scale: number;
}

/** 篓内最多叠放 6 颗可见纸团；第 7+ 颗滚落到篓外桌面 */
export const BASKET_CAPACITY = 6;
/** 桌面最多渲染 8 颗溢出纸团，避免遮挡正文 */
export const MAX_VISIBLE_OVERFLOW = 8;
export const TRASH_STORAGE_KEY = 'sideb-trash-items-v1';

/** 侧视篓内区域 64×68（以篓中心为原点） */
const BASKET_HALF_WIDTH = 32;
const BASKET_HALF_HEIGHT = 34;
/** 纸团自身半径留白，保证圆心在篓内时纸团不越出 64×68 */
const BALL_MARGIN = 12;
const OVERFLOW_MIN_X = -98;
const OVERFLOW_MAX_X = -18;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

const TINTS: readonly PaperTint[] = ['warm', 'oat', 'kraft'];
const TINT_SET: ReadonlySet<string> = new Set<string>(TINTS);

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** FNV-1a + 末轮混淆，跨运行确定性 */
function hashString(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return h >>> 0;
}

function unitFromHash(hash: number): number {
  return (hash >>> 0) / 0x100000000;
}

function unitFromSeed(seed: number, salt: number): number {
  let x = (seed ^ Math.imul(salt, 0x9e3779b1)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return (x >>> 0) / 0x100000000;
}

/** 基于 id 确定性生成纸团外观（seeded 哈希，不依赖随机数） */
export function createPaperBall(id: string, now: number = Date.now()): PaperBall {
  const seed = hashString(id);
  const tint = TINTS[seed % TINTS.length];
  const rot = (unitFromHash(hashString(`${id}:rot`)) * 2 - 1) * 18;
  const scale = 0.88 + unitFromHash(hashString(`${id}:scale`)) * 0.2;
  return { id, seed, tint, rot, scale, createdAt: now };
}

function orderChronologically(balls: readonly PaperBall[]): PaperBall[] {
  return balls
    .map((ball, index) => ({
      ball,
      index,
      time: Number.isFinite(ball.createdAt) ? ball.createdAt : 0,
    }))
    .sort((a, b) => a.time - b.time || a.index - b.index)
    .map((item) => item.ball);
}

function insidePosition(ball: PaperBall, index: number): Point2D {
  const angle = index * GOLDEN_ANGLE + unitFromSeed(ball.seed, 11) * 0.7;
  const ring = index % 3;
  const radius = 10 + ring * 4;
  const x = clamp(Math.cos(angle) * radius * 0.75, -BASKET_HALF_WIDTH + BALL_MARGIN, BASKET_HALF_WIDTH - BALL_MARGIN);
  const y = clamp(
    Math.sin(angle) * radius * 0.7 + 6,
    -BASKET_HALF_HEIGHT + BALL_MARGIN,
    BASKET_HALF_HEIGHT - BALL_MARGIN,
  );
  return { x, y };
}

function overflowPosition(ball: PaperBall, slot: number): Point2D {
  // slot ∈ [0, 7]：在篓左侧 [-98,-18] 区间按槽位均匀展开并叠加确定性抖动
  const span = OVERFLOW_MAX_X - OVERFLOW_MIN_X;
  const baseX = OVERFLOW_MAX_X - ((slot + 0.5) / MAX_VISIBLE_OVERFLOW) * span;
  const jitterX = (unitFromSeed(ball.seed, 101) - 0.5) * (span / MAX_VISIBLE_OVERFLOW) * 0.7;
  const x = clamp(baseX + jitterX, OVERFLOW_MIN_X, OVERFLOW_MAX_X);
  const y = 2 + unitFromSeed(ball.seed, 211) * 34;
  return { x, y };
}

/**
 * 侧视废纸篓布局：前 6 颗叠放于 64×68 篓内（zone 'inside'）；
 * 其余纸团中取最新最多 8 颗散落于篓左侧（zone 'overflow'，x ∈ [-98,-18]）。
 */
export function layoutPaperBalls(balls: readonly PaperBall[]): BallLayout[] {
  const ordered = orderChronologically(balls);
  const insideBalls = ordered.slice(0, BASKET_CAPACITY);
  const overflowCandidates = ordered.slice(BASKET_CAPACITY);
  const overflowBalls = overflowCandidates.slice(-MAX_VISIBLE_OVERFLOW);

  const layouts: BallLayout[] = [];
  insideBalls.forEach((ball, index) => {
    const pos = insidePosition(ball, index);
    layouts.push({
      id: ball.id,
      ball,
      x: pos.x,
      y: pos.y,
      rot: ball.rot,
      scale: ball.scale,
      zone: 'inside',
      zIndex: index,
    });
  });

  overflowBalls.forEach((ball, index) => {
    const pos = overflowPosition(ball, index);
    layouts.push({
      id: ball.id,
      ball,
      x: pos.x,
      y: pos.y,
      rot: ball.rot,
      scale: ball.scale,
      zone: 'overflow',
      zIndex: index,
    });
  });

  return layouts;
}

/**
 * 俯视圆形废纸篓布局：黄金角 + 确定性抖动有机平铺在圆形篓底内，
 * 超过容量时外圈略贴近篓沿；所有圆心 + 留白都保证在 radius 内，可点选抓取。
 */
export function layoutTopDownBalls(
  balls: readonly PaperBall[],
  radius: number,
): TopDownBallLayout[] {
  const ordered = orderChronologically(balls);
  const count = ordered.length;
  if (count === 0) return [];

  const safeRadius = Number.isFinite(radius) ? Math.max(0, radius) : 0;
  const ballRadius = Math.min(14, Math.max(3, safeRadius * 0.16));
  const usable = Math.max(0, safeRadius - ballRadius);
  const overflowMode = count > BASKET_CAPACITY;

  return ordered.map((ball, index) => {
    let factor: number;
    if (count === 1) {
      factor = 0;
    } else {
      const base = Math.sqrt((index + 0.5) / count);
      const radialJitter =
        (unitFromSeed(ball.seed, 47) - 0.5) * (0.6 / Math.sqrt(count));
      factor = base + radialJitter;
      if (overflowMode) {
        // 超过容量时外圈（后入场的纸团）略贴近篓沿
        if (index >= BASKET_CAPACITY) {
          factor = Math.max(factor, 0.78) +
            (unitFromSeed(ball.seed, 59) - 0.5) * 0.05;
        }
      }
      factor = clamp(factor, 0.12, 0.98);
    }

    const angle =
      index * GOLDEN_ANGLE + (unitFromSeed(ball.seed, 31) - 0.5) * 0.45;
    const distance = usable * factor;
    const rawX = clamp(Math.cos(angle) * distance, -safeRadius, safeRadius);
    const rawY = clamp(Math.sin(angle) * distance, -safeRadius, safeRadius);
    // 归一化 -0，避免样式序列化出现负零
    const x = rawX === 0 ? 0 : rawX;
    const y = rawY === 0 ? 0 : rawY;

    return {
      id: ball.id,
      ball,
      x,
      y,
      rot: ball.rot,
      scale: ball.scale,
      zIndex: index,
    };
  });
}

/**
 * 二次贝塞尔抛物线：控制点抬高 max(110, |dx| * 0.36) px。
 * t 钳制到 [0,1]；t=0 起点，t=1 终点；飞行过程自转一周并轻微收缩。
 */
export function sampleParabolicArc(start: Point2D, end: Point2D, t: number): ArcSample {
  const tt = Number.isFinite(t) ? clamp(t, 0, 1) : 0;
  const lift = Math.max(110, Math.abs(end.x - start.x) * 0.36);
  const control: Point2D = {
    x: (start.x + end.x) / 2,
    y: Math.min(start.y, end.y) - lift,
  };
  const inv = 1 - tt;
  const x =
    inv * inv * start.x +
    2 * inv * tt * control.x +
    tt * tt * end.x;
  const y =
    inv * inv * start.y +
    2 * inv * tt * control.y +
    tt * tt * end.y;
  const rot = tt * 360;
  const scale = 1 - 0.18 * Math.sin(Math.PI * tt);
  return { x, y, rot, scale };
}

/** 拖动手势是否拖出圆形废纸篓口 */
export function isOutsideRim(dx: number, dy: number, rimRadius: number): boolean {
  return Math.hypot(dx, dy) > rimRadius;
}

function getStorage(): Storage | null {
  try {
    const storage = (globalThis as { localStorage?: Storage }).localStorage;
    return storage ?? null;
  } catch {
    return null;
  }
}

function isValidEntry(value: unknown): value is JournalEntry {
  if (!isRecord(value)) return false;
  if (typeof value.id !== 'string' || !value.id) return false;
  if (typeof value.content !== 'string') return false;
  if (!Array.isArray(value.imageIds) || value.imageIds.some((id) => typeof id !== 'string')) {
    return false;
  }
  if (!Array.isArray(value.tags) || value.tags.some((tag) => typeof tag !== 'string')) {
    return false;
  }
  if (typeof value.pinned !== 'boolean') return false;
  if (typeof value.createdAt !== 'number' || !Number.isFinite(value.createdAt)) return false;
  if (typeof value.updatedAt !== 'number' || !Number.isFinite(value.updatedAt)) return false;
  return true;
}

function isValidBall(value: unknown): value is PaperBall {
  if (!isRecord(value)) return false;
  if (typeof value.id !== 'string' || !value.id) return false;
  if (typeof value.seed !== 'number' || !Number.isFinite(value.seed)) return false;
  if (typeof value.tint !== 'string' || !TINT_SET.has(value.tint)) return false;
  if (typeof value.rot !== 'number' || !Number.isFinite(value.rot)) return false;
  if (typeof value.scale !== 'number' || !Number.isFinite(value.scale)) return false;
  if (typeof value.createdAt !== 'number' || !Number.isFinite(value.createdAt)) return false;
  return true;
}

/** 安全读取废纸篓（损坏 JSON / 非法条目 / 无 localStorage 均容错） */
export function loadTrashedNotes(): TrashedNote[] {
  const storage = getStorage();
  if (!storage) return [];
  let raw: string | null;
  try {
    raw = storage.getItem(TRASH_STORAGE_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const notes: TrashedNote[] = [];
  for (const item of parsed) {
    if (!isRecord(item)) continue;
    if (!isValidEntry(item.entry)) continue;
    if (!isValidBall(item.ball)) continue;
    if (typeof item.trashedAt !== 'number' || !Number.isFinite(item.trashedAt)) continue;
    notes.push({
      entry: item.entry,
      ball: item.ball,
      trashedAt: item.trashedAt,
    });
  }
  return notes;
}

/** 安全写入废纸篓（配额 / 隐私模式异常静默忽略，不打断删除流程） */
export function saveTrashedNotes(items: readonly TrashedNote[]): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(TRASH_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // quota exceeded / storage disabled
  }
}
