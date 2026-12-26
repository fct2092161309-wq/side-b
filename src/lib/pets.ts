export type PetStyle = 'ink' | 'silhouette' | 'pixel' | 'sticker';

export type PetSpecies = 'cat' | 'shiba' | 'bird' | 'bunny';

/** 宠物停驻表面：记录框上沿 / 桌面底部 */
export type PetPerch = 'entry' | 'bottom';

export interface PetMeta {
  id: PetSpecies;
  label: string;
  unlockAt: number;
}

export interface PetStyleMeta {
  id: PetStyle;
  label: string;
}

export interface PetState {
  style: PetStyle;
  activeIds: PetSpecies[];
  affection: Record<PetSpecies, number>;
  snacks: number;
}

export interface SurfaceRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WanderAgent {
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  moving: boolean;
  /** 当前行走 / 停歇阶段剩余秒数 */
  timer: number;
}

export interface PetLanding {
  x: number;
  y: number;
  perch: PetPerch;
}

export const PET_STYLES: readonly PetStyleMeta[] = [
  { id: 'ink', label: '暖墨线稿' },
  { id: 'silhouette', label: '极简剪影' },
  { id: 'pixel', label: '暖色像素' },
  { id: 'sticker', label: '纸片贴纸' },
] as const;

export const PET_CATALOG: Readonly<Record<PetSpecies, PetMeta>> = {
  cat: { id: 'cat', label: '橘白猫', unlockAt: 0 },
  shiba: { id: 'shiba', label: '小柴犬', unlockAt: 1 },
  bird: { id: 'bird', label: '圆团雀', unlockAt: 3 },
  bunny: { id: 'bunny', label: '垂耳兔', unlockAt: 6 },
} as const;

export const PETS_STORAGE_KEY = 'sideb-pets-v1';

export const DEFAULT_PET_STATE: PetState = {
  style: 'ink',
  activeIds: ['cat'],
  affection: { cat: 0, shiba: 0, bird: 0, bunny: 0 },
  snacks: 5,
};

const PET_SPECIES: readonly PetSpecies[] = ['cat', 'shiba', 'bird', 'bunny'];
const MAX_AFFECTION = 25;
const MAX_HEARTS = 5;
const AFFECTION_PER_HEART = 5;
const MAX_SNACKS = 99;
const SNACKS_PER_ENTRY = 2;
const COMPANION_AFFECTION = 1;
const FEED_AFFECTION = 3;

const WALK_SPEED = 30;
const MIN_WALK_TIME = 1.4;
const MAX_WALK_TIME = 3.2;
const MIN_IDLE_TIME = 0.7;
const MAX_IDLE_TIME = 1.8;
const DIRECTION_FLIP_CHANCE = 0.35;
const ENTRY_SNAP_MARGIN_X = 16;
const ENTRY_SNAP_ABOVE = 32;
const ENTRY_SNAP_BELOW = 16;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPetStyle(value: unknown): value is PetStyle {
  return value === 'ink' || value === 'silhouette' || value === 'pixel' || value === 'sticker';
}

function isPetSpecies(value: unknown): value is PetSpecies {
  return value === 'cat' || value === 'shiba' || value === 'bird' || value === 'bunny';
}

function sanitizeAffection(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return clamp(Math.floor(value), 0, MAX_AFFECTION);
}

function sanitizeSnacks(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return clamp(Math.floor(value), 0, MAX_SNACKS);
}

function cloneDefaultState(): PetState {
  return {
    style: DEFAULT_PET_STATE.style,
    activeIds: [...DEFAULT_PET_STATE.activeIds],
    affection: { ...DEFAULT_PET_STATE.affection },
    snacks: DEFAULT_PET_STATE.snacks,
  };
}

function cloneState(state: PetState): PetState {
  const activeIds: PetSpecies[] = [];
  const seen = new Set<PetSpecies>();
  if (Array.isArray(state.activeIds)) {
    for (const id of state.activeIds) {
      if (isPetSpecies(id) && !seen.has(id)) {
        seen.add(id);
        activeIds.push(id);
      }
    }
  }
  const rawAffection: Record<string, unknown> = isRecord(state.affection)
    ? state.affection
    : {};
  return {
    style: isPetStyle(state.style) ? state.style : DEFAULT_PET_STATE.style,
    activeIds,
    affection: {
      cat: sanitizeAffection(rawAffection.cat),
      shiba: sanitizeAffection(rawAffection.shiba),
      bird: sanitizeAffection(rawAffection.bird),
      bunny: sanitizeAffection(rawAffection.bunny),
    },
    snacks: sanitizeSnacks(state.snacks),
  };
}

function getStorage(): Storage | null {
  try {
    const storage = (globalThis as { localStorage?: Storage }).localStorage;
    return storage ?? null;
  } catch {
    return null;
  }
}

/** 当前条目数下已解锁的伙伴（按目录顺序） */
export function getUnlockedSpecies(entryCount: number): PetSpecies[] {
  const count =
    typeof entryCount === 'number' && Number.isFinite(entryCount)
      ? Math.max(0, entryCount)
      : 0;
  return PET_SPECIES.filter((species) => PET_CATALOG[species].unlockAt <= count);
}

/** 每 5 点亲密 1 颗心，0..5 颗 */
export function getAffectionHearts(affection: number): number {
  if (typeof affection !== 'number' || !Number.isFinite(affection) || affection <= 0) {
    return 0;
  }
  return clamp(Math.floor(affection / AFFECTION_PER_HEART), 0, MAX_HEARTS);
}

/** 安全读取小宠状态（损坏 JSON / 缺字段 / 无 localStorage 时回退默认值并清洗非法字段） */
export function loadPetState(): PetState {
  const storage = getStorage();
  if (!storage) return cloneDefaultState();
  let raw: string | null;
  try {
    raw = storage.getItem(PETS_STORAGE_KEY);
  } catch {
    return cloneDefaultState();
  }
  if (!raw) return cloneDefaultState();

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return cloneDefaultState();
  }
  if (!isRecord(parsed)) return cloneDefaultState();

  const state = cloneDefaultState();
  if (isPetStyle(parsed.style)) state.style = parsed.style;

  // activeIds: 缺失/类型错误回退默认；合法空数组保留（允许 0 只上桌）
  if (Array.isArray(parsed.activeIds)) {
    const seen = new Set<PetSpecies>();
    const ids: PetSpecies[] = [];
    for (const id of parsed.activeIds) {
      if (isPetSpecies(id) && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    state.activeIds = ids;
  }

  if (isRecord(parsed.affection)) {
    for (const species of PET_SPECIES) {
      state.affection[species] = sanitizeAffection(parsed.affection[species]);
    }
  }

  if (typeof parsed.snacks === 'number' && Number.isFinite(parsed.snacks)) {
    state.snacks = sanitizeSnacks(parsed.snacks);
  }
  return state;
}

/** 安全写入小宠状态（配额 / 隐私模式异常静默忽略） */
export function savePetState(state: PetState): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(PETS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // quota exceeded / storage disabled
  }
}

function dedupeSpecies(ids: readonly PetSpecies[]): PetSpecies[] {
  const seen = new Set<PetSpecies>();
  const result: PetSpecies[] = [];
  for (const id of ids) {
    if (isPetSpecies(id) && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

/** 切换画风（纯函数，返回新状态） */
export function setPetStyle(state: PetState, style: PetStyle): PetState {
  const next = cloneState(state);
  if (isPetStyle(style)) next.style = style;
  return next;
}

/** 上桌 / 收起某只伙伴（纯函数，返回新状态；可同时上桌 0–4 只） */
export function togglePetActive(state: PetState, species: PetSpecies): PetState {
  const next = cloneState(state);
  if (!isPetSpecies(species)) return next;
  next.activeIds = dedupeSpecies(next.activeIds);
  if (next.activeIds.includes(species)) {
    next.activeIds = next.activeIds.filter((id) => id !== species);
  } else {
    next.activeIds.push(species);
  }
  return next;
}

/** 摸头陪伴：该伙伴亲密 +1（上限 25），不消耗零食 */
export function petCompanion(state: PetState, species: PetSpecies): PetState {
  const next = cloneState(state);
  if (!isPetSpecies(species)) return next;
  next.affection[species] = clamp(
    next.affection[species] + COMPANION_AFFECTION,
    0,
    MAX_AFFECTION,
  );
  return next;
}

/** 喂零食：消耗 1 份零食，亲密 +3；零食不足时不变化 */
export function feedPet(state: PetState, species: PetSpecies): PetState {
  const next = cloneState(state);
  if (!isPetSpecies(species)) return next;
  if (next.snacks <= 0) return next;
  next.snacks -= 1;
  next.affection[species] = clamp(
    next.affection[species] + FEED_AFFECTION,
    0,
    MAX_AFFECTION,
  );
  return next;
}

/** 每写 1 条印记奖励 2 份零食，上限 99 */
export function grantEntrySnacks(state: PetState, entryCount = 1): PetState {
  const next = cloneState(state);
  const count =
    typeof entryCount === 'number' && Number.isFinite(entryCount)
      ? Math.max(0, Math.floor(entryCount))
      : 0;
  if (count === 0) return next;
  next.snacks = clamp(
    next.snacks + count * SNACKS_PER_ENTRY,
    0,
    MAX_SNACKS,
  );
  return next;
}

function nextRandom(rng: () => number): number {
  try {
    const value = rng();
    if (!Number.isFinite(value)) return 0.5;
    return clamp(value, 0, 1);
  } catch {
    return 0.5;
  }
}

/**
 * 小宠桌面漫步：走走停停（由 rng 驱动阶段切换）、触边折返、永不越界。
 * 仅沿水平方向行走，返回新对象且不修改入参。
 */
export function stepPetWander(
  agent: WanderAgent,
  dtSeconds: number,
  bounds: SurfaceRect,
  rng: () => number = Math.random,
): WanderAgent {
  const width = Number.isFinite(bounds.width) ? Math.max(0, bounds.width) : 0;
  const height = Number.isFinite(bounds.height) ? Math.max(0, bounds.height) : 0;
  const minX = Number.isFinite(bounds.x) ? bounds.x : 0;
  const minY = Number.isFinite(bounds.y) ? bounds.y : 0;
  const maxX = minX + width;
  const maxY = minY + height;

  const facing: 1 | -1 = agent.facing === -1 ? -1 : 1;
  const startX = Number.isFinite(agent.x) ? agent.x : minX;
  const startY = Number.isFinite(agent.y) ? agent.y : minY;
  const next: WanderAgent = {
    x: clamp(startX, minX, maxX),
    y: clamp(startY, minY, maxY),
    vx: 0,
    vy: 0,
    facing,
    moving: Boolean(agent.moving),
    timer: Number.isFinite(agent.timer) ? Math.max(0, agent.timer) : 0,
  };

  const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? dtSeconds : 0;
  if (dt === 0) return next;

  next.timer -= dt;
  if (next.timer <= 0) {
    next.moving = !next.moving;
    const roll = nextRandom(rng);
    if (next.moving) {
      next.timer = MIN_WALK_TIME + roll * (MAX_WALK_TIME - MIN_WALK_TIME);
      if (nextRandom(rng) < DIRECTION_FLIP_CHANCE) {
        next.facing = next.facing === 1 ? -1 : 1;
      }
    } else {
      next.timer = MIN_IDLE_TIME + roll * (MAX_IDLE_TIME - MIN_IDLE_TIME);
    }
  }

  if (next.moving) {
    let nx = next.x + next.facing * WALK_SPEED * dt;
    if (nx < minX) {
      nx = minX;
      next.facing = 1;
    } else if (nx > maxX) {
      nx = maxX;
      next.facing = -1;
    }
    next.x = clamp(nx, minX, maxX);
    next.vx = next.facing * WALK_SPEED;
    next.vy = 0;
  } else {
    next.vx = 0;
    next.vy = 0;
  }

  next.y = clamp(next.y, minY, maxY);
  return next;
}

/**
 * 拖动松手落点：指针在记录框范围内（含上沿/左右少量容差）→ 吸附记录框上沿；
 * 否则吸附屏幕底部。x 始终钳制在对应表面上。
 */
export function resolveLandingSurface(
  pointer: { x: number; y: number },
  entryRect: SurfaceRect | null,
  viewport: SurfaceRect,
): PetLanding {
  const vx = Number.isFinite(viewport.x) ? viewport.x : 0;
  const vy = Number.isFinite(viewport.y) ? viewport.y : 0;
  const vw = Number.isFinite(viewport.width) ? Math.max(0, viewport.width) : 0;
  const vh = Number.isFinite(viewport.height) ? Math.max(0, viewport.height) : 0;
  const viewMaxX = vx + vw;
  const viewMaxY = vy + vh;

  const px = Number.isFinite(pointer.x) ? pointer.x : vx + vw / 2;
  const py = Number.isFinite(pointer.y) ? pointer.y : viewMaxY;

  const bottomX = clamp(px, vx, viewMaxX);
  const bottom: PetLanding = { x: bottomX, y: viewMaxY, perch: 'bottom' };

  if (
    !entryRect ||
    !Number.isFinite(entryRect.x) ||
    !Number.isFinite(entryRect.y) ||
    !Number.isFinite(entryRect.width) ||
    !Number.isFinite(entryRect.height) ||
    entryRect.width <= 0 ||
    entryRect.height <= 0
  ) {
    return bottom;
  }

  const insideX =
    px >= entryRect.x - ENTRY_SNAP_MARGIN_X &&
    px <= entryRect.x + entryRect.width + ENTRY_SNAP_MARGIN_X;
  const insideY =
    py >= entryRect.y - ENTRY_SNAP_ABOVE &&
    py <= entryRect.y + entryRect.height + ENTRY_SNAP_BELOW;
  if (!insideX || !insideY) return bottom;

  return {
    x: clamp(px, entryRect.x, entryRect.x + entryRect.width),
    y: entryRect.y,
    perch: 'entry',
  };
}
