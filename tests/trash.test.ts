import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { JournalEntry } from '../src/types/journal';
import { db, purgeEntryImages, removeEntryOnly, restoreEntryRecord } from '../src/lib/db';
import {
  BASKET_CAPACITY,
  MAX_VISIBLE_OVERFLOW,
  TRASH_STORAGE_KEY,
  createPaperBall,
  isOutsideRim,
  layoutPaperBalls,
  layoutTopDownBalls,
  loadTrashedNotes,
  sampleParabolicArc,
  saveTrashedNotes,
} from '../src/lib/trash';
import type { PaperBall, TrashedNote } from '../src/lib/trash';

function makeBall(id: string, createdAt: number): PaperBall {
  return createPaperBall(id, createdAt);
}

function makeEntry(id: string, extra: Partial<JournalEntry> = {}): JournalEntry {
  return {
    id,
    content: `内容 ${id}`,
    imageIds: [],
    tags: [],
    pinned: false,
    createdAt: 1000,
    updatedAt: 1000,
    ...extra,
  };
}

const PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

async function seedImage(id: string): Promise<Blob> {
  const blob = new Blob([PNG_BYTES], { type: 'image/png' });
  await db.images.add({
    id,
    blob,
    mimeType: 'image/png',
    width: 4,
    height: 3,
    size: blob.size,
    createdAt: Date.now(),
  });
  return blob;
}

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

describe('trash 常量', () => {
  it('容量、溢出上限与存储 key 精确', () => {
    expect(BASKET_CAPACITY).toBe(6);
    expect(MAX_VISIBLE_OVERFLOW).toBe(8);
    expect(TRASH_STORAGE_KEY).toBe('sideb-trash-items-v1');
  });
});

describe('createPaperBall', () => {
  it('同一 id 确定性生成 seed/tint/rot/scale，createdAt 可传入', () => {
    const first = createPaperBall('note-abc', 12345);
    const second = createPaperBall('note-abc', 12345);
    expect(first).toEqual(second);
    expect(first.id).toBe('note-abc');
    expect(first.createdAt).toBe(12345);

    const later = createPaperBall('note-abc', 99999);
    expect(later.seed).toBe(first.seed);
    expect(later.tint).toBe(first.tint);
    expect(later.rot).toBe(first.rot);
    expect(later.scale).toBe(first.scale);
    expect(later.createdAt).toBe(99999);
  });

  it('外观参数落在规定区间，seed 为无符号整数，tint 合法', () => {
    for (let i = 0; i < 80; i++) {
      const ball = createPaperBall(`entry-${i}`, 1000 + i);
      expect(Number.isInteger(ball.seed)).toBe(true);
      expect(ball.seed).toBeGreaterThanOrEqual(0);
      expect(ball.seed).toBeLessThanOrEqual(0xffffffff);
      expect(['warm', 'oat', 'kraft']).toContain(ball.tint);
      expect(ball.rot).toBeGreaterThanOrEqual(-18);
      expect(ball.rot).toBeLessThanOrEqual(18);
      expect(ball.scale).toBeGreaterThanOrEqual(0.88);
      expect(ball.scale).toBeLessThan(1.08);
    }
  });

  it('不同 id 生成不同 seed，默认 createdAt 使用当前时间', () => {
    expect(createPaperBall('a').seed).not.toBe(createPaperBall('b').seed);
    const before = Date.now();
    const ball = createPaperBall('now-check');
    const after = Date.now();
    expect(ball.createdAt).toBeGreaterThanOrEqual(before);
    expect(ball.createdAt).toBeLessThanOrEqual(after);
  });
});

describe('layoutPaperBalls', () => {
  it('空数组返回空布局', () => {
    expect(layoutPaperBalls([])).toEqual([]);
  });

  it('前 6 颗 inside 叠放，坐标落在 64×68 篓内且确定性', () => {
    const balls = Array.from({ length: 6 }, (_, i) => makeBall(`b${i}`, i + 1));
    const layouts = layoutPaperBalls(balls);
    expect(layouts).toHaveLength(6);
    for (const layout of layouts) {
      expect(layout.zone).toBe('inside');
      expect(Math.abs(layout.x)).toBeLessThanOrEqual(32);
      expect(Math.abs(layout.y)).toBeLessThanOrEqual(34);
      expect(Number.isFinite(layout.x)).toBe(true);
      expect(Number.isFinite(layout.y)).toBe(true);
      expect(layout.id).toBe(layout.ball.id);
    }
    expect(layoutPaperBalls(balls)).toEqual(layouts);
  });

  it('第 7+ 颗取最新最多 8 颗 overflow，x ∈ [-98,-18]', () => {
    const balls = Array.from({ length: 15 }, (_, i) => makeBall(`b${i}`, i + 1));
    const layouts = layoutPaperBalls(balls);
    expect(layouts).toHaveLength(BASKET_CAPACITY + MAX_VISIBLE_OVERFLOW);
    const inside = layouts.filter((l) => l.zone === 'inside');
    const overflow = layouts.filter((l) => l.zone === 'overflow');
    expect(inside.map((l) => l.id)).toEqual(['b0', 'b1', 'b2', 'b3', 'b4', 'b5']);
    // 溢出候选 b6..b14 中最新的 8 颗：b7..b14
    expect(overflow.map((l) => l.id)).toEqual([
      'b7', 'b8', 'b9', 'b10', 'b11', 'b12', 'b13', 'b14',
    ]);
    for (const layout of overflow) {
      expect(layout.x).toBeGreaterThanOrEqual(-98);
      expect(layout.x).toBeLessThanOrEqual(-18);
      expect(Number.isFinite(layout.y)).toBe(true);
      expect(layout.rot).toBe(layout.ball.rot);
      expect(layout.scale).toBe(layout.ball.scale);
    }
  });

  it('7 颗时恰好 6 inside + 1 overflow；不修改入参', () => {
    const balls = Array.from({ length: 7 }, (_, i) => makeBall(`c${i}`, i + 1));
    const snapshot = JSON.parse(JSON.stringify(balls)) as PaperBall[];
    const layouts = layoutPaperBalls(balls);
    expect(layouts.filter((l) => l.zone === 'inside')).toHaveLength(6);
    expect(layouts.filter((l) => l.zone === 'overflow')).toHaveLength(1);
    expect(layouts.find((l) => l.zone === 'overflow')?.id).toBe('c6');
    expect(balls).toEqual(snapshot);
  });

  it('乱序输入按 createdAt 排序后取前 6 与最新 8 颗', () => {
    const balls = [
      makeBall('late', 30),
      makeBall('early', 1),
      makeBall('mid', 10),
      makeBall('late2', 25),
      makeBall('e2', 2),
      makeBall('e3', 3),
      makeBall('e4', 4),
      makeBall('e5', 5),
      makeBall('e6', 6),
      makeBall('e7', 7),
    ];
    const layouts = layoutPaperBalls(balls);
    expect(layouts.filter((l) => l.zone === 'inside').map((l) => l.id)).toEqual([
      'early', 'e2', 'e3', 'e4', 'e5', 'e6',
    ]);
    // 溢出候选：e7(7), mid(10), late2(25), late(30) 共 4 颗全部可见
    expect(layouts.filter((l) => l.zone === 'overflow').map((l) => l.id)).toEqual([
      'e7', 'mid', 'late2', 'late',
    ]);
  });
});

describe('layoutTopDownBalls', () => {
  it('空数组返回空布局', () => {
    expect(layoutTopDownBalls([], 160)).toEqual([]);
  });

  it('全部纸团平铺在圆内且每颗都有可点选坐标', () => {
    const balls = Array.from({ length: 12 }, (_, i) => makeBall(`t${i}`, i + 1));
    const radius = 160;
    const layouts = layoutTopDownBalls(balls, radius);
    expect(layouts).toHaveLength(12);
    expect(new Set(layouts.map((l) => l.id)).size).toBe(12);
    for (const layout of layouts) {
      expect(Math.hypot(layout.x, layout.y)).toBeLessThanOrEqual(radius);
      expect(layout.rot).toBe(layout.ball.rot);
      expect(layout.scale).toBe(layout.ball.scale);
    }
    // 确定性且不互相重合
    expect(layoutTopDownBalls(balls, radius)).toEqual(layouts);
    for (let i = 0; i < layouts.length; i++) {
      for (let j = i + 1; j < layouts.length; j++) {
        expect(
          Math.hypot(layouts[i].x - layouts[j].x, layouts[i].y - layouts[j].y),
        ).toBeGreaterThan(0.5);
      }
    }
  });

  it('超过容量时外圈后入场纸团贴近篓沿（距离均值更大）', () => {
    const balls = Array.from({ length: 14 }, (_, i) => makeBall(`o${i}`, i + 1));
    const layouts = layoutTopDownBalls(balls, 150);
    const inner = layouts.slice(0, BASKET_CAPACITY);
    const outer = layouts.slice(BASKET_CAPACITY);
    const avg = (list: typeof layouts): number =>
      list.reduce((sum, l) => sum + Math.hypot(l.x, l.y), 0) / list.length;
    expect(avg(outer)).toBeGreaterThan(avg(inner));
    for (const layout of layouts) {
      expect(Math.hypot(layout.x, layout.y)).toBeLessThanOrEqual(150);
    }
  });

  it('radius 为 0 / 负数 / NaN 时坐标安全归零', () => {
    const balls = [makeBall('r1', 1), makeBall('r2', 2)];
    for (const radius of [0, -20, Number.NaN]) {
      const layouts = layoutTopDownBalls(balls, radius);
      expect(layouts).toHaveLength(2);
      for (const layout of layouts) {
        expect(layout.x).toBe(0);
        expect(layout.y).toBe(0);
        expect(Number.isFinite(layout.rot)).toBe(true);
      }
    }
  });

  it('单颗纸团居中放置且不修改入参', () => {
    const balls = [makeBall('solo', 1)];
    const snapshot = JSON.parse(JSON.stringify(balls)) as PaperBall[];
    const layouts = layoutTopDownBalls(balls, 120);
    expect(layouts).toHaveLength(1);
    expect(layouts[0].x).toBe(0);
    expect(layouts[0].y).toBe(0);
    expect(balls).toEqual(snapshot);
  });
});

describe('sampleParabolicArc', () => {
  it('t=0 起点、t=1 终点，自转一周且 scale 回到 1', () => {
    const start = { x: 10, y: 20 };
    const end = { x: 110, y: 60 };
    expect(sampleParabolicArc(start, end, 0)).toEqual({
      x: 10,
      y: 20,
      rot: 0,
      scale: 1,
    });
    expect(sampleParabolicArc(start, end, 1)).toEqual({
      x: 110,
      y: 60,
      rot: 360,
      scale: 1,
    });
  });

  it('控制点抬高 max(110, |dx|*0.36)，中点位于两端点上方', () => {
    // dx=100 → lift=110；控制点 (60, -90)
    const mid = sampleParabolicArc({ x: 10, y: 20 }, { x: 110, y: 60 }, 0.5);
    expect(mid.x).toBeCloseTo(60, 9);
    expect(mid.y).toBeCloseTo(-25, 9);
    expect(mid.rot).toBeCloseTo(180, 9);
    expect(mid.scale).toBeCloseTo(0.82, 9);

    // dx=1000 → lift=360；控制点 (500, -260)
    const wide = sampleParabolicArc({ x: 0, y: 100 }, { x: 1000, y: 100 }, 0.5);
    expect(wide.x).toBeCloseTo(500, 9);
    expect(wide.y).toBeCloseTo(-80, 9);

    for (const t of [0.2, 0.4, 0.5, 0.6, 0.8]) {
      const sample = sampleParabolicArc({ x: 0, y: 100 }, { x: 200, y: 100 }, t);
      expect(sample.y).toBeLessThanOrEqual(100);
      expect(Number.isFinite(sample.scale)).toBe(true);
      expect(sample.scale).toBeGreaterThan(0);
    }
  });

  it('t 越界或非有限值被钳制到 [0,1]', () => {
    const start = { x: 0, y: 0 };
    const end = { x: 100, y: 100 };
    expect(sampleParabolicArc(start, end, -5)).toEqual(sampleParabolicArc(start, end, 0));
    expect(sampleParabolicArc(start, end, 2)).toEqual(sampleParabolicArc(start, end, 1));
    expect(sampleParabolicArc(start, end, Number.NaN)).toEqual(
      sampleParabolicArc(start, end, 0),
    );
  });

  it('水平位移很小时仍至少抬升 110px', () => {
    const mid = sampleParabolicArc({ x: 0, y: 200 }, { x: 10, y: 200 }, 0.5);
    // 控制点 y = 90 → 中点 y = 0.5*200 + 0.5*90 = 145
    expect(mid.y).toBeCloseTo(145, 9);
  });
});

describe('isOutsideRim', () => {
  it('严格大于 rimRadius 才算拖出篓口', () => {
    expect(isOutsideRim(0, 0, 100)).toBe(false);
    expect(isOutsideRim(60, 80, 100)).toBe(false); // 恰好 100 在边界上
    expect(isOutsideRim(60, 80.01, 100)).toBe(true);
    expect(isOutsideRim(-100, 0, 100)).toBe(false);
    expect(isOutsideRim(-101, 0, 100)).toBe(true);
    expect(isOutsideRim(0, 0, 0)).toBe(false);
    expect(isOutsideRim(1, 0, 0)).toBe(true);
    expect(isOutsideRim(3, 4, 4.99)).toBe(true);
  });
});

describe('loadTrashedNotes / saveTrashedNotes', () => {
  it('无 localStorage 时安全返回空数组且保存不抛错', () => {
    withLocalStorage(undefined, () => {
      expect(loadTrashedNotes()).toEqual([]);
      expect(() =>
        saveTrashedNotes([{ entry: makeEntry('e'), ball: makeBall('b', 1), trashedAt: 1 }]),
      ).not.toThrow();
    });
  });

  it('保存后按 TRASH_STORAGE_KEY 往返一致', () => {
    const storage = createMemoryStorage();
    withLocalStorage(storage, () => {
      const notes: TrashedNote[] = [
        {
          entry: makeEntry('e1', {
            content: '带图 #日常',
            imageIds: ['img-1'],
            song: { title: '夜曲', coverImageId: 'cover-1' },
            mood: 'calm',
          }),
          ball: makeBall('e1', 100),
          trashedAt: 100,
        },
        {
          entry: makeEntry('e2', { content: '第二条' }),
          ball: makeBall('e2', 200),
          trashedAt: 200,
        },
      ];
      saveTrashedNotes(notes);
      expect(storage.data.has(TRASH_STORAGE_KEY)).toBe(true);
      expect(loadTrashedNotes()).toEqual(notes);
    });
  });

  it('损坏 JSON / 非数组容错为空数组', () => {
    const storage = createMemoryStorage();
    withLocalStorage(storage, () => {
      storage.data.set(TRASH_STORAGE_KEY, '{not-json');
      expect(loadTrashedNotes()).toEqual([]);
      storage.data.set(TRASH_STORAGE_KEY, '{"a":1}');
      expect(loadTrashedNotes()).toEqual([]);
      storage.data.set(TRASH_STORAGE_KEY, 'null');
      expect(loadTrashedNotes()).toEqual([]);
      storage.data.set(TRASH_STORAGE_KEY, '');
      expect(loadTrashedNotes()).toEqual([]);
    });
  });

  it('过滤结构非法的条目，保留合法项', () => {
    const storage = createMemoryStorage();
    const valid: TrashedNote = {
      entry: makeEntry('ok'),
      ball: makeBall('ok', 5),
      trashedAt: 5,
    };
    const invalidBall = { ...valid, ball: { ...valid.ball, tint: 'rainbow' } };
    const invalidEntry = { ...valid, entry: { id: 'x' } };
    const invalidTime = { ...valid, trashedAt: 'yesterday' };
    const badSeed = { ...valid, ball: { ...valid.ball, seed: Number.NaN } };
    storage.data.set(
      TRASH_STORAGE_KEY,
      JSON.stringify([null, 42, valid, invalidBall, invalidEntry, invalidTime, badSeed, 'x']),
    );
    withLocalStorage(storage, () => {
      expect(loadTrashedNotes()).toEqual([valid]);
    });
  });

  it('localStorage 读写抛异常时容错（配额 / 隐私模式）', () => {
    const failGet = createMemoryStorage({ failGet: true });
    withLocalStorage(failGet, () => {
      expect(loadTrashedNotes()).toEqual([]);
    });
    const failSet = createMemoryStorage({ failSet: true });
    withLocalStorage(failSet, () => {
      expect(() =>
        saveTrashedNotes([{ entry: makeEntry('x'), ball: makeBall('x', 1), trashedAt: 1 }]),
      ).not.toThrow();
    });
  });
});

describe('db 废纸篓扩展函数', () => {
  beforeEach(async () => {
    await db.entries.clear();
    await db.images.clear();
  });

  it('removeEntryOnly 仅移出条目，图片 Blob 仍保留', async () => {
    await seedImage('img-keep');
    const entry = makeEntry('e-remove', { imageIds: ['img-keep'] });
    await db.entries.add(entry);
    await removeEntryOnly('e-remove');
    expect(await db.entries.get('e-remove')).toBeUndefined();
    expect(await db.images.get('img-keep')).toBeDefined();
    // 不存在的 id 安全无操作
    await expect(removeEntryOnly('missing')).resolves.toBeUndefined();
  });

  it('restoreEntryRecord 原样写回条目', async () => {
    const entry = makeEntry('e-restore', {
      content: '恢复 #标签',
      mood: 'tender',
      song: { title: '歌', coverImageId: 'cover-x' },
      imageIds: ['img-a', 'img-b'],
      tags: ['标签'],
      pinned: true,
      createdAt: 123,
      updatedAt: 456,
    });
    await restoreEntryRecord(entry);
    expect(await db.entries.get('e-restore')).toEqual(entry);
  });

  it('purgeEntryImages 只清理不再被 entries 引用的图片与封面，保留共享引用', async () => {
    await seedImage('img-only');
    await seedImage('img-cover');
    await seedImage('img-shared');
    await seedImage('img-live-cover');
    await seedImage('img-untouched');

    const trashed = makeEntry('trashed', {
      imageIds: ['img-only', 'img-shared'],
      song: { title: '旧歌', coverImageId: 'img-cover' },
    });
    await db.entries.add(makeEntry('live', {
      imageIds: ['img-shared'],
      song: { title: '新歌', coverImageId: 'img-live-cover' },
    }));
    await purgeEntryImages([trashed]);

    expect(await db.images.get('img-only')).toBeUndefined();
    expect(await db.images.get('img-cover')).toBeUndefined();
    expect(await db.images.get('img-shared')).toBeDefined();
    expect(await db.images.get('img-live-cover')).toBeDefined();
    expect(await db.images.get('img-untouched')).toBeDefined();
    // entries 本身不被 purgeEntryImages 修改
    expect(await db.entries.get('live')).toBeDefined();
  });

  it('purgeEntryImages 空数组 / 无图片条目安全', async () => {
    await seedImage('img-stay');
    await expect(purgeEntryImages([])).resolves.toBeUndefined();
    await expect(purgeEntryImages([makeEntry('no-img')])).resolves.toBeUndefined();
    expect(await db.images.get('img-stay')).toBeDefined();
  });
});
