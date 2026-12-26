import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PET_STATE,
  PETS_STORAGE_KEY,
  PET_CATALOG,
  PET_STYLES,
  feedPet,
  getAffectionHearts,
  getUnlockedSpecies,
  grantEntrySnacks,
  loadPetState,
  petCompanion,
  resolveLandingSurface,
  savePetState,
  setPetStyle,
  stepPetWander,
  togglePetActive,
} from '../src/lib/pets';
import type { PetState, PetStyle, PetSpecies, WanderAgent } from '../src/lib/pets';

interface MemoryStorage extends Storage {
  readonly data: Map<string, string>;
}

function createMemoryStorage(options: {
  failGet?: boolean;
  failSet?: boolean;
} = {}): MemoryStorage {
  const data = new Map<string, string>();
  const storage = {
    data,
    get length(): number {
      return data.size;
    },
    clear(): void {
      data.clear();
    },
    getItem(key: string): string | null {
      if (options.failGet) throw new Error('storage disabled');
      return data.has(key) ? data.get(key)! : null;
    },
    key(index: number): string | null {
      return [...data.keys()][index] ?? null;
    },
    removeItem(key: string): void {
      data.delete(key);
    },
    setItem(key: string, value: string): void {
      if (options.failSet) throw new Error('QuotaExceededError');
      data.set(key, String(value));
    },
  };
  return storage as unknown as MemoryStorage;
}

function withLocalStorage<T>(value: Storage | undefined, run: () => T): T {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    value,
    configurable: true,
    writable: true,
  });
  try {
    return run();
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
}

function state(overrides: Partial<PetState> = {}): PetState {
  return {
    style: 'ink',
    activeIds: ['cat'],
    affection: { cat: 0, shiba: 0, bird: 0, bunny: 0 },
    snacks: 5,
    ...overrides,
  };
}

describe('pets 常量与目录', () => {
  it('4 种画风顺序与标签', () => {
    expect(PET_STYLES.map((s) => s.id)).toEqual([
      'ink',
      'silhouette',
      'pixel',
      'sticker',
    ]);
    expect(PET_STYLES.map((s) => s.label)).toEqual([
      '暖墨线稿',
      '极简剪影',
      '暖色像素',
      '纸片贴纸',
    ]);
  });

  it('4 伙伴解锁门槛：cat 0 / shiba 1 / bird 3 / bunny 6', () => {
    expect(PET_CATALOG.cat.unlockAt).toBe(0);
    expect(PET_CATALOG.shiba.unlockAt).toBe(1);
    expect(PET_CATALOG.bird.unlockAt).toBe(3);
    expect(PET_CATALOG.bunny.unlockAt).toBe(6);
    expect(PET_CATALOG.cat.label).toBe('橘白猫');
    expect(PET_CATALOG.shiba.label).toBe('小柴犬');
    expect(PET_CATALOG.bird.label).toBe('圆团雀');
    expect(PET_CATALOG.bunny.label).toBe('垂耳兔');
  });

  it('存储 key 与默认状态精确', () => {
    expect(PETS_STORAGE_KEY).toBe('sideb-pets-v1');
    expect(DEFAULT_PET_STATE).toEqual({
      style: 'ink',
      activeIds: ['cat'],
      affection: { cat: 0, shiba: 0, bird: 0, bunny: 0 },
      snacks: 5,
    });
  });
});

describe('getUnlockedSpecies', () => {
  it('按印记条数门槛逐步解锁', () => {
    expect(getUnlockedSpecies(0)).toEqual(['cat']);
    expect(getUnlockedSpecies(1)).toEqual(['cat', 'shiba']);
    expect(getUnlockedSpecies(2)).toEqual(['cat', 'shiba']);
    expect(getUnlockedSpecies(3)).toEqual(['cat', 'shiba', 'bird']);
    expect(getUnlockedSpecies(5)).toEqual(['cat', 'shiba', 'bird']);
    expect(getUnlockedSpecies(6)).toEqual(['cat', 'shiba', 'bird', 'bunny']);
    expect(getUnlockedSpecies(999)).toEqual(['cat', 'shiba', 'bird', 'bunny']);
  });

  it('负数 / NaN 视为 0 条', () => {
    expect(getUnlockedSpecies(-3)).toEqual(['cat']);
    expect(getUnlockedSpecies(Number.NaN)).toEqual(['cat']);
  });
});

describe('getAffectionHearts', () => {
  it('每 5 点 1 颗心并钳制 0..5', () => {
    expect(getAffectionHearts(0)).toBe(0);
    expect(getAffectionHearts(4)).toBe(0);
    expect(getAffectionHearts(4.99)).toBe(0);
    expect(getAffectionHearts(5)).toBe(1);
    expect(getAffectionHearts(9)).toBe(1);
    expect(getAffectionHearts(10)).toBe(2);
    expect(getAffectionHearts(19)).toBe(3);
    expect(getAffectionHearts(20)).toBe(4);
    expect(getAffectionHearts(24)).toBe(4);
    expect(getAffectionHearts(25)).toBe(5);
    expect(getAffectionHearts(999)).toBe(5);
  });

  it('负数 / NaN 返回 0', () => {
    expect(getAffectionHearts(-1)).toBe(0);
    expect(getAffectionHearts(-100)).toBe(0);
    expect(getAffectionHearts(Number.NaN)).toBe(0);
  });
});

describe('loadPetState / savePetState', () => {
  it('无 localStorage 时返回默认状态且不共享引用', () => {
    withLocalStorage(undefined, () => {
      const loaded = loadPetState();
      expect(loaded).toEqual(DEFAULT_PET_STATE);
      loaded.activeIds.push('bunny');
      loaded.affection.cat = 99;
      loaded.snacks = 0;
      expect(DEFAULT_PET_STATE.activeIds).toEqual(['cat']);
      expect(DEFAULT_PET_STATE.affection.cat).toBe(0);
      expect(DEFAULT_PET_STATE.snacks).toBe(5);
      expect(() => savePetState(state())).not.toThrow();
    });
  });

  it('保存后按 PETS_STORAGE_KEY 往返一致', () => {
    const storage = createMemoryStorage();
    const custom: PetState = {
      style: 'pixel',
      activeIds: ['cat', 'bunny'],
      affection: { cat: 12, shiba: 5, bird: 0, bunny: 25 },
      snacks: 9,
    };
    withLocalStorage(storage, () => {
      savePetState(custom);
      expect(storage.data.has(PETS_STORAGE_KEY)).toBe(true);
      expect(loadPetState()).toEqual(custom);
    });
  });

  it('损坏 JSON / 非对象回退默认状态', () => {
    const storage = createMemoryStorage();
    withLocalStorage(storage, () => {
      for (const raw of ['{bad', 'null', '[]', '"str"', '42', '']) {
        storage.data.set(PETS_STORAGE_KEY, raw);
        expect(loadPetState()).toEqual(DEFAULT_PET_STATE);
      }
    });
  });

  it('缺字段 / 非法字段清洗：style、activeIds 去重过滤、affection、snacks 钳制', () => {
    const storage = createMemoryStorage();
    withLocalStorage(storage, () => {
      storage.data.set(
        PETS_STORAGE_KEY,
        JSON.stringify({
          style: 'watercolor',
          activeIds: ['shiba', 'unknown', 'shiba', 3, 'cat'],
          affection: { cat: 7.9, shiba: -3, bird: 'many', bunny: 999 },
          snacks: 150,
        }),
      );
      expect(loadPetState()).toEqual({
        style: 'ink',
        activeIds: ['shiba', 'cat'],
        affection: { cat: 7, shiba: 0, bird: 0, bunny: 25 },
        snacks: 99,
      });

      // 合法空数组保留（0 只上桌）；缺失 activeIds 才回退默认 ['cat']
      storage.data.set(PETS_STORAGE_KEY, JSON.stringify({ activeIds: [] }));
      const empty = loadPetState();
      expect(empty.activeIds).toEqual([]);
      expect(empty.style).toBe('ink');
      expect(empty.snacks).toBe(5);

      storage.data.set(PETS_STORAGE_KEY, JSON.stringify({ activeIds: 'cat' }));
      expect(loadPetState().activeIds).toEqual(['cat']);
    });
  });

  it('负数 / 非数字 snacks、缺失 affection 安全处理', () => {
    const storage = createMemoryStorage();
    withLocalStorage(storage, () => {
      storage.data.set(PETS_STORAGE_KEY, JSON.stringify({ snacks: -5 }));
      expect(loadPetState().snacks).toBe(0);
      expect(loadPetState().affection).toEqual({ cat: 0, shiba: 0, bird: 0, bunny: 0 });

      storage.data.set(PETS_STORAGE_KEY, JSON.stringify({ snacks: 4.9 }));
      expect(loadPetState().snacks).toBe(4);

      storage.data.set(PETS_STORAGE_KEY, JSON.stringify({ snacks: 'many' }));
      expect(loadPetState().snacks).toBe(5);

      storage.data.set(PETS_STORAGE_KEY, JSON.stringify({ affection: { cat: 5 } }));
      expect(loadPetState().affection).toEqual({ cat: 5, shiba: 0, bird: 0, bunny: 0 });
    });
  });

  it('localStorage 读写抛异常时容错', () => {
    const failGet = createMemoryStorage({ failGet: true });
    withLocalStorage(failGet, () => {
      expect(loadPetState()).toEqual(DEFAULT_PET_STATE);
    });
    const failSet = createMemoryStorage({ failSet: true });
    withLocalStorage(failSet, () => {
      expect(() => savePetState(state())).not.toThrow();
    });
  });
});

describe('纯状态函数', () => {
  it('setPetStyle 切换 4 种画风且不修改原状态', () => {
    const base = state({ style: 'ink' });
    const snapshot = JSON.parse(JSON.stringify(base)) as PetState;
    for (const style of ['ink', 'silhouette', 'pixel', 'sticker'] as PetStyle[]) {
      const next = setPetStyle(base, style);
      expect(next.style).toBe(style);
      expect(next).not.toBe(base);
      expect(next.activeIds).not.toBe(base.activeIds);
      expect(next.affection).not.toBe(base.affection);
    }
    expect(base).toEqual(snapshot);
    expect(setPetStyle(base, 'invalid' as PetStyle)).toEqual(base);
  });

  it('togglePetActive 支持 0–4 只上桌上下切换、去重', () => {
    const base = state();
    const off = togglePetActive(base, 'cat');
    expect(off.activeIds).toEqual([]);
    expect(base.activeIds).toEqual(['cat']);

    const backOn = togglePetActive(off, 'cat');
    expect(backOn.activeIds).toEqual(['cat']);

    const withShiba = togglePetActive(backOn, 'shiba');
    const withBird = togglePetActive(withShiba, 'bird');
    const withBunny = togglePetActive(withBird, 'bunny');
    expect(withBunny.activeIds).toEqual(['cat', 'shiba', 'bird', 'bunny']);
    expect(togglePetActive(withBunny, 'shiba').activeIds).toEqual([
      'cat', 'bird', 'bunny',
    ]);

    const dirty = state({ activeIds: ['cat', 'cat'] });
    expect(togglePetActive(dirty, 'bunny').activeIds).toEqual(['cat', 'bunny']);
    expect(togglePetActive(base, 'dragon' as PetSpecies)).toEqual(base);
  });

  it('petCompanion 摸头亲密 +1，上限 25，不消耗零食', () => {
    const base = state({ snacks: 5 });
    const once = petCompanion(base, 'cat');
    expect(once.affection.cat).toBe(1);
    expect(once.snacks).toBe(5);
    expect(base.affection.cat).toBe(0);

    const fourth = petCompanion(state({ affection: { cat: 4, shiba: 0, bird: 0, bunny: 0 } }), 'cat');
    expect(fourth.affection.cat).toBe(5);
    expect(getAffectionHearts(fourth.affection.cat)).toBe(1);

    const maxed = petCompanion(
      state({ affection: { cat: 25, shiba: 0, bird: 0, bunny: 0 } }),
      'cat',
    );
    expect(maxed.affection.cat).toBe(25);
    expect(petCompanion(base, 'dragon' as PetSpecies)).toEqual(base);
  });

  it('feedPet 消耗 1 零食亲密 +3，零食不足或非法物种不变化', () => {
    const base = state();
    const fed = feedPet(base, 'shiba');
    expect(fed.snacks).toBe(4);
    expect(fed.affection.shiba).toBe(3);
    expect(base.snacks).toBe(5);
    expect(base.affection.shiba).toBe(0);

    const fiveFeeds = Array.from({ length: 5 }).reduce<PetState>(
      (acc) => feedPet(acc, 'cat'),
      state({ snacks: 5 }),
    );
    expect(fiveFeeds.snacks).toBe(0);
    expect(fiveFeeds.affection.cat).toBe(15);
    expect(getAffectionHearts(fiveFeeds.affection.cat)).toBe(3);

    const empty = feedPet(state({ snacks: 0 }), 'cat');
    expect(empty.snacks).toBe(0);
    expect(empty.affection.cat).toBe(0);

    const nearCap = feedPet(
      state({ affection: { cat: 24, shiba: 0, bird: 0, bunny: 0 } }),
      'cat',
    );
    expect(nearCap.affection.cat).toBe(25);

    expect(feedPet(base, 'dragon' as PetSpecies)).toEqual(base);
  });

  it('grantEntrySnacks 每条印记 +2，上限 99，数量边界安全', () => {
    const base = state({ snacks: 5 });
    expect(grantEntrySnacks(base).snacks).toBe(7);
    expect(grantEntrySnacks(base, 3).snacks).toBe(11);
    expect(grantEntrySnacks(base, 0).snacks).toBe(5);
    expect(grantEntrySnacks(base, -2).snacks).toBe(5);
    expect(grantEntrySnacks(base, Number.NaN).snacks).toBe(5);
    expect(grantEntrySnacks(base, 2.9).snacks).toBe(9);
    expect(grantEntrySnacks(state({ snacks: 98 }), 1).snacks).toBe(99);
    expect(grantEntrySnacks(state({ snacks: 99 }), 10).snacks).toBe(99);
    expect(base.snacks).toBe(5);
  });

  it('所有状态更新函数都返回独立副本，不改动入参', () => {
    const base = state({
      style: 'sticker',
      activeIds: ['cat'],
      affection: { cat: 6, shiba: 3, bird: 2, bunny: 1 },
      snacks: 10,
    });
    const snapshot = JSON.parse(JSON.stringify(base)) as PetState;
    const results = [
      setPetStyle(base, 'pixel'),
      togglePetActive(base, 'bird'),
      petCompanion(base, 'bunny'),
      feedPet(base, 'shiba'),
      grantEntrySnacks(base, 2),
    ];
    for (const result of results) {
      expect(result).not.toBe(base);
      expect(result.activeIds).not.toBe(base.activeIds);
      expect(result.affection).not.toBe(base.affection);
    }
    expect(base).toEqual(snapshot);
  });
});

describe('stepPetWander', () => {
  const bounds = { x: 0, y: 0, width: 200, height: 80 };
  const baseAgent = (overrides: Partial<WanderAgent> = {}): WanderAgent => ({
    x: 100,
    y: 40,
    vx: 0,
    vy: 0,
    facing: 1,
    moving: true,
    timer: 2,
    ...overrides,
  });

  it('行走阶段按速度推进并返回新对象', () => {
    const agent = baseAgent();
    const next = stepPetWander(agent, 1, bounds, () => 0.5);
    expect(next).not.toBe(agent);
    expect(next.x).toBeCloseTo(130, 9);
    expect(next.vx).toBe(30);
    expect(next.facing).toBe(1);
    expect(agent.x).toBe(100);
  });

  it('停歇阶段不位移，阶段计时到期切换到行走', () => {
    const idle = baseAgent({ moving: false, timer: 0.5 });
    const next = stepPetWander(idle, 1, bounds, () => 0.5);
    expect(next.moving).toBe(true);
    expect(next.timer).toBeGreaterThanOrEqual(1.4);
    expect(next.timer).toBeLessThanOrEqual(3.2);
    expect(next.x).toBeGreaterThan(100);
    expect(next.vx).toBe(30);
  });

  it('行走计时到期切换到停歇且本帧不位移', () => {
    const walking = baseAgent({ timer: 0.5 });
    const next = stepPetWander(walking, 1, bounds, () => 0.5);
    expect(next.moving).toBe(false);
    expect(next.x).toBe(100);
    expect(next.vx).toBe(0);
    expect(next.timer).toBeGreaterThanOrEqual(0.7);
    expect(next.timer).toBeLessThanOrEqual(1.8);
  });

  it('rng 较低时切换阶段随机反向', () => {
    const idle = baseAgent({ moving: false, timer: 0.1 });
    const next = stepPetWander(idle, 0.5, bounds, () => 0.1);
    expect(next.moving).toBe(true);
    expect(next.facing).toBe(-1);
    expect(next.x).toBeLessThan(100);
    expect(next.vx).toBe(-30);
  });

  it('触左边界折返并钳制', () => {
    const agent = baseAgent({ x: 2, facing: -1 });
    const next = stepPetWander(agent, 1, bounds, () => 0.5);
    expect(next.x).toBe(0);
    expect(next.facing).toBe(1);
    expect(next.vx).toBe(30);
  });

  it('触右边界折返并钳制', () => {
    const agent = baseAgent({ x: 195, facing: 1 });
    const next = stepPetWander(agent, 1, bounds, () => 0.5);
    expect(next.x).toBe(200);
    expect(next.facing).toBe(-1);
    expect(next.vx).toBe(-30);
  });

  it('超大 dt 仍永不越界', () => {
    const next = stepPetWander(baseAgent({ timer: 5000 }), 1000, bounds, () => 0.5);
    expect(next.x).toBeGreaterThanOrEqual(0);
    expect(next.x).toBeLessThanOrEqual(200);
    expect(next.x).toBe(200);
    expect(next.facing).toBe(-1);
  });

  it('带偏移的 bounds 生效，位置与 y 均被钳制', () => {
    const offsetBounds = { x: 50, y: 10, width: 100, height: 50 };
    const outside = stepPetWander(
      baseAgent({ x: 20, y: 999, facing: 1, moving: true, timer: 2 }),
      0,
      offsetBounds,
    );
    expect(outside.x).toBe(50);
    expect(outside.y).toBe(60);

    const leftEdge = stepPetWander(
      baseAgent({ x: 150, y: -100, facing: 1, moving: true, timer: 2 }),
      1,
      offsetBounds,
      () => 0.5,
    );
    expect(leftEdge.x).toBe(150);
    expect(leftEdge.y).toBe(10);
    expect(leftEdge.facing).toBe(-1);
  });

  it('零尺寸 / 异常 bounds 安全不产生 NaN', () => {
    const zero = { x: 10, y: 20, width: 0, height: 0 };
    const next = stepPetWander(
      baseAgent({ x: 99, y: 99, moving: true, timer: 2 }),
      1,
      zero,
      () => 0.5,
    );
    expect(next.x).toBe(10);
    expect(next.y).toBe(20);
    expect(Number.isFinite(next.vx)).toBe(true);

    const weird = stepPetWander(baseAgent(), 1, {
      x: Number.NaN,
      y: 0,
      width: Number.NaN,
      height: -5,
    }, () => 0.5);
    expect(Number.isFinite(weird.x)).toBe(true);
    expect(Number.isFinite(weird.y)).toBe(true);
  });

  it('dt 为 0 / 负数 / NaN / Infinity 时不位移', () => {
    for (const dt of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const next = stepPetWander(baseAgent(), dt, bounds, () => 0.5);
      expect(next.x).toBe(100);
      expect(next.vx).toBe(0);
      expect(next.moving).toBe(true);
    }
  });

  it('rng 抛错或返回非法值时回退安全值', () => {
    const idle = baseAgent({ moving: false, timer: 0 });
    const throwing = stepPetWander(idle, 0.1, bounds, () => {
      throw new Error('boom');
    });
    expect(throwing.moving).toBe(true);
    expect(Number.isFinite(throwing.timer)).toBe(true);

    const nan = stepPetWander(idle, 0.1, bounds, () => Number.NaN);
    expect(nan.moving).toBe(true);
    expect(nan.timer).toBeGreaterThanOrEqual(1.4);
  });

  it('长时间步进始终在边界内，并出现行走与停歇两种状态', () => {
    let seed = 42;
    const rng = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    let agent = baseAgent({ x: 100, y: 40, facing: 1, moving: true, timer: 1 });
    let sawMoving = false;
    let sawIdle = false;
    const area = { x: 20, y: 30, width: 260, height: 60 };
    for (let i = 0; i < 600; i++) {
      const dt = 0.03 + (i % 5) * 0.01;
      agent = stepPetWander(agent, dt, area, rng);
      expect(agent.x).toBeGreaterThanOrEqual(area.x);
      expect(agent.x).toBeLessThanOrEqual(area.x + area.width);
      expect(agent.y).toBeGreaterThanOrEqual(area.y);
      expect(agent.y).toBeLessThanOrEqual(area.y + area.height);
      expect(Number.isFinite(agent.x)).toBe(true);
      expect(Number.isFinite(agent.y)).toBe(true);
      expect([1, -1]).toContain(agent.facing);
      if (agent.moving) sawMoving = true;
      else sawIdle = true;
    }
    expect(sawMoving).toBe(true);
    expect(sawIdle).toBe(true);
  });
});

describe('resolveLandingSurface', () => {
  const viewport = { x: 0, y: 0, width: 400, height: 800 };
  const entryRect = { x: 100, y: 200, width: 200, height: 300 };

  it('松手在记录框内 → 吸附记录框上沿', () => {
    expect(resolveLandingSurface({ x: 150, y: 300 }, entryRect, viewport)).toEqual({
      x: 150,
      y: 200,
      perch: 'entry',
    });
  });

  it('记录框上沿/左右容差内吸附并钳制 x', () => {
    expect(resolveLandingSurface({ x: 150, y: 170 }, entryRect, viewport)).toEqual({
      x: 150,
      y: 200,
      perch: 'entry',
    });
    expect(resolveLandingSurface({ x: 90, y: 250 }, entryRect, viewport)).toEqual({
      x: 100,
      y: 200,
      perch: 'entry',
    });
    expect(resolveLandingSurface({ x: 310, y: 250 }, entryRect, viewport)).toEqual({
      x: 300,
      y: 200,
      perch: 'entry',
    });
  });

  it('超出容差或记录框外 → 吸附屏幕底部并钳制 x', () => {
    expect(resolveLandingSurface({ x: 150, y: 100 }, entryRect, viewport)).toEqual({
      x: 150,
      y: 800,
      perch: 'bottom',
    });
    expect(resolveLandingSurface({ x: 350, y: 100 }, entryRect, viewport)).toEqual({
      x: 350,
      y: 800,
      perch: 'bottom',
    });
    expect(resolveLandingSurface({ x: -50, y: -10 }, entryRect, viewport)).toEqual({
      x: 0,
      y: 800,
      perch: 'bottom',
    });
    expect(resolveLandingSurface({ x: 999, y: 999 }, entryRect, viewport)).toEqual({
      x: 400,
      y: 800,
      perch: 'bottom',
    });
  });

  it('无记录框 / 非法记录框回退屏幕底部', () => {
    expect(resolveLandingSurface({ x: 120, y: 250 }, null, viewport)).toEqual({
      x: 120,
      y: 800,
      perch: 'bottom',
    });
    for (const badRect of [
      { x: 100, y: 200, width: 0, height: 300 },
      { x: 100, y: 200, width: 200, height: 0 },
      { x: Number.NaN, y: 200, width: 200, height: 300 },
    ]) {
      expect(resolveLandingSurface({ x: 120, y: 250 }, badRect, viewport)).toEqual({
        x: 120,
        y: 800,
        perch: 'bottom',
      });
    }
  });

  it('viewport 偏移、零尺寸、非法指针安全', () => {
    const offsetViewport = { x: 10, y: 20, width: 300, height: 500 };
    expect(
      resolveLandingSurface({ x: 400, y: 0 }, null, offsetViewport),
    ).toEqual({ x: 310, y: 520, perch: 'bottom' });

    expect(
      resolveLandingSurface({ x: 10, y: 10 }, null, { x: 0, y: 0, width: 0, height: 0 }),
    ).toEqual({ x: 0, y: 0, perch: 'bottom' });

    expect(
      resolveLandingSurface({ x: Number.NaN, y: Number.NaN }, null, viewport),
    ).toEqual({ x: 200, y: 800, perch: 'bottom' });
  });

  it('不修改入参对象', () => {
    const pointer = { x: 150, y: 300 };
    const entry = { ...entryRect };
    const view = { ...viewport };
    const snapshot = JSON.parse(JSON.stringify({ pointer, entry, view }));
    resolveLandingSurface(pointer, entry, view);
    expect({ pointer, entry, view }).toEqual(snapshot);
  });
});
