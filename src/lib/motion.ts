/**
 * Side B 触感物理与 FLIP 几何工具（零依赖，可独立单测）。
 * 约定：位移单位为 px，时间单位为 s，速度单位为 px/s（力矩为 deg）。
 */

export interface SpringConfig {
  stiffness: number;
  damping: number;
  mass?: number;
  restDelta?: number;
  restSpeed?: number;
}

export interface SpringState {
  value: number;
  velocity: number;
}

/** 卡片回位弹簧：克制轻弹（略低于临界阻尼） */
export const SPRING_CARD: SpringConfig = {
  stiffness: 320,
  damping: 28,
  mass: 1,
  restDelta: 0.2,
  restSpeed: 0.5,
};

/** 利落跟手弹簧：更快收敛，用于前卡推就位等快速衔接 */
export const SPRING_SNAPPY: SpringConfig = {
  stiffness: 420,
  damping: 32,
  mass: 1,
  restDelta: 0.2,
  restSpeed: 0.5,
};

/** 单步积分最大步长：页面切后台后 rAF 时间差可能极大，钳制防止数值发散 */
const MAX_DT_SEC = 0.032;
const DEFAULT_REST_DELTA = 0.2;
const DEFAULT_REST_SPEED = 0.5;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function clampDt(dtSec: number): number {
  if (Number.isNaN(dtSec) || dtSec <= 0) return 0;
  if (dtSec >= MAX_DT_SEC) return MAX_DT_SEC;
  return dtSec;
}

/**
 * 半隐式欧拉单步积分：先更新速度，再用新速度更新位置。
 * dtSec 钳制到 [0, 0.032]；进入静止阈值后吸附到 target 且速度清零。
 */
export function stepSpring(
  state: SpringState,
  target: number,
  dtSec: number,
  config: SpringConfig = SPRING_CARD,
): SpringState & { done: boolean } {
  const dt = clampDt(dtSec);
  const mass = config.mass !== undefined && config.mass > 0 ? config.mass : 1;
  const restDelta = config.restDelta ?? DEFAULT_REST_DELTA;
  const restSpeed = config.restSpeed ?? DEFAULT_REST_SPEED;

  const acceleration =
    (-config.stiffness * (state.value - target) - config.damping * state.velocity) / mass;
  const velocity = state.velocity + acceleration * dt;
  const value = state.value + velocity * dt;

  if (Math.abs(target - value) <= restDelta && Math.abs(velocity) <= restSpeed) {
    return { value: target, velocity: 0, done: true };
  }
  return { value, velocity, done: false };
}

export interface Spring2DPoint {
  x: number;
  y: number;
}

export interface Spring2DFrom extends Spring2DPoint {
  vx?: number;
  vy?: number;
}

export interface Spring2DRunner {
  start(from: Spring2DFrom, to: Spring2DPoint, config?: SpringConfig): void;
  stop(): void;
  isRunning(): boolean;
  current(): Spring2DPoint;
}

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

interface ScheduledFrame {
  cancel(): void;
}

/** 每次调度时动态读取 rAF，便于运行时/单测注入实现，并带 setTimeout 兜底 */
function scheduleFrame(callback: (timestampMs: number) => void): ScheduledFrame {
  if (typeof globalThis.requestAnimationFrame === 'function') {
    const id = globalThis.requestAnimationFrame(callback);
    return {
      cancel() {
        if (typeof globalThis.cancelAnimationFrame === 'function') {
          globalThis.cancelAnimationFrame(id);
        }
      },
    };
  }
  const timer = setTimeout(() => callback(nowMs()), 16);
  return {
    cancel() {
      clearTimeout(timer);
    },
  };
}

/**
 * 基于 requestAnimationFrame 的 2D 弹簧运行器。
 * - 携带松手真实初速度 (vx, vy) 自然回位；
 * - start() 可随时打断上一轮并从传入的 from 坐标零跳变接管；
 * - stop() 取消挂起帧，保留当前坐标且不触发 onComplete。
 */
export function createSpring2D(
  onUpdate: (pos: Spring2DPoint) => void,
  onComplete?: () => void,
): Spring2DRunner {
  let position: Spring2DPoint = { x: 0, y: 0 };
  let velocity: Spring2DPoint = { x: 0, y: 0 };
  let target: Spring2DPoint = { x: 0, y: 0 };
  let config: SpringConfig = SPRING_CARD;
  let running = false;
  let generation = 0;
  let lastTimestamp = 0;
  let pending: ScheduledFrame | null = null;

  const cancelPending = (): void => {
    if (pending) {
      pending.cancel();
      pending = null;
    }
  };

  const stop = (): void => {
    generation += 1;
    running = false;
    cancelPending();
  };

  const start: Spring2DRunner['start'] = (from, to, nextConfig = SPRING_CARD) => {
    // 打断上一轮：取消挂起帧，旧 onComplete 不再触发
    cancelPending();
    generation += 1;
    const myGeneration = generation;

    position = { x: from.x, y: from.y };
    velocity = { x: from.vx ?? 0, y: from.vy ?? 0 };
    target = { x: to.x, y: to.y };
    config = nextConfig;
    running = true;
    lastTimestamp = nowMs();

    const tick = (timestampMs: number): void => {
      if (!running || myGeneration !== generation) return;
      pending = null;
      const frameTime = Number.isFinite(timestampMs) ? timestampMs : nowMs();
      const dtSec = (frameTime - lastTimestamp) / 1000;
      lastTimestamp = frameTime;

      const nextX = stepSpring(
        { value: position.x, velocity: velocity.x },
        target.x,
        dtSec,
        config,
      );
      const nextY = stepSpring(
        { value: position.y, velocity: velocity.y },
        target.y,
        dtSec,
        config,
      );
      position = { x: nextX.value, y: nextY.value };
      velocity = { x: nextX.velocity, y: nextY.velocity };

      onUpdate({ x: position.x, y: position.y });
      // onUpdate 内可能再次 start()/stop()：重新校验本轮是否仍有效
      if (!running || myGeneration !== generation) return;

      if (nextX.done && nextY.done) {
        running = false;
        onComplete?.();
        return;
      }
      pending = scheduleFrame(tick);
    };

    pending = scheduleFrame(tick);
  };

  return {
    start,
    stop,
    isRunning: () => running,
    current: () => ({ x: position.x, y: position.y }),
  };
}

export interface RectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface FlipDelta {
  dx: number;
  dy: number;
  sx: number;
  sy: number;
}

const MIN_FLIP_DELTA_PX = 0.5;
const FLIP_SCALE_EPSILON = 0.001;

function isValidRect(rect: RectLike): boolean {
  return (
    Number.isFinite(rect.left) &&
    Number.isFinite(rect.top) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

/**
 * 由 last（切换后布局）逆推 first（切换前布局）的 FLIP 变换：
 * 对 last 施加 translate(dx, dy) scale(sx, sy)（以左上角为原点）即可回到 first 位置。
 * 任一方尺寸为 0（或非法）返回 null；位移 < 0.5px 且缩放几乎为 1 时也返回 null。
 */
export function computeFlipDelta(first: RectLike, last: RectLike): FlipDelta | null {
  if (!isValidRect(first) || !isValidRect(last)) return null;

  const dx = first.left - last.left;
  const dy = first.top - last.top;
  const sx = first.width / last.width;
  const sy = first.height / last.height;

  if (
    Math.abs(dx) < MIN_FLIP_DELTA_PX &&
    Math.abs(dy) < MIN_FLIP_DELTA_PX &&
    Math.abs(sx - 1) < FLIP_SCALE_EPSILON &&
    Math.abs(sy - 1) < FLIP_SCALE_EPSILON
  ) {
    return null;
  }

  return { dx, dy, sx, sy };
}

const DEFAULT_MAX_TORQUE_DEG = 14;
/** 水平位移达到该参考距离且抓点为满偏移（±1）时，力矩达到上限 */
const TORQUE_REFERENCE_DISTANCE_PX = 160;

/**
 * 拖拽自然力矩：由水平位移 dx 与抓点相对卡片中心的归一化纵向偏移
 * grabOffsetYNorm（屏幕坐标，向下为正，建议 [-1, 1]）决定旋转角度（deg）。
 * 抓点越靠下向右拖，底部先行 → 逆时针（负角）；结果钳制在 ±maxDeg（默认 14°）。
 */
export function computeDragTorque(
  dx: number,
  grabOffsetYNorm: number,
  maxDeg: number = DEFAULT_MAX_TORQUE_DEG,
): number {
  if (
    !Number.isFinite(dx) ||
    !Number.isFinite(grabOffsetYNorm) ||
    !Number.isFinite(maxDeg) ||
    maxDeg <= 0
  ) {
    return 0;
  }

  const normDx = clamp(dx / TORQUE_REFERENCE_DISTANCE_PX, -1, 1);
  const offset = clamp(grabOffsetYNorm, -1, 1);
  const torque = -normDx * offset * maxDeg;
  return torque === 0 ? 0 : torque;
}

const DEFAULT_RUBBER_FACTOR = 0.55;

/**
 * 越界软阻尼（iOS 风格橡皮筋）：起点斜率为 factor，随距离增大渐进逼近 maxRange
 * 但永不超过它；支持正负方向对称。
 */
export function rubberBand(
  distance: number,
  maxRange: number,
  factor: number = DEFAULT_RUBBER_FACTOR,
): number {
  if (!Number.isFinite(distance) || !Number.isFinite(maxRange) || maxRange <= 0) return 0;
  if (distance === 0) return 0;

  const f = Number.isFinite(factor) ? Math.max(0, factor) : DEFAULT_RUBBER_FACTOR;
  const abs = Math.abs(distance);
  const damped = (maxRange * abs * f) / (maxRange + abs * f);
  const result = distance < 0 ? -damped : damped;
  return result === 0 ? 0 : result;
}
