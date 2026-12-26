import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import Dexie from 'dexie';
import type {
  BackupPayload,
  DailyMoodRecord,
  JournalEntry,
  MoodId,
} from '../src/types/journal';
import { MOOD_MAP } from '../src/types/journal';
import { createEntry, db, listDailyMoods, setDailyMood } from '../src/lib/db';
import { buildMonthlyMoodDots, NEUTRAL_DOT_COLOR } from '../src/lib/date';
import { filterEntries, getAvailableFacets } from '../src/lib/filter';
import { exportBackupPayload, importBackupPayload } from '../src/lib/backup';

beforeEach(async () => {
  await db.entries.clear();
  await db.images.clear();
  await db.dailyMoods.clear();
});

const NOW = new Date(2026, 11, 24, 15, 30); // 2026-12-24
const at = (y: number, mo: number, d: number, h = 12): number =>
  new Date(y, mo, d, h).getTime();

let seq = 0;
function entry(partial: Partial<JournalEntry> & { createdAt: number }): JournalEntry {
  seq += 1;
  return {
    id: `dm-e${seq}`,
    content: '',
    imageIds: [],
    tags: [],
    pinned: false,
    updatedAt: partial.createdAt,
    ...partial,
  };
}

function dm(dayKey: string, mood: MoodId, updatedAt = 1700000000000): DailyMoodRecord {
  return { dayKey, mood, updatedAt };
}

function validPayload(dailyMoods?: DailyMoodRecord[]): BackupPayload {
  const payload: BackupPayload = {
    version: 1,
    exportedAt: 1700000000000,
    entries: [
      {
        id: 'dm-entry-1',
        content: '合法内容',
        imageIds: [],
        tags: [],
        pinned: false,
        createdAt: 1000,
        updatedAt: 1000,
      },
    ],
    images: [],
  };
  if (dailyMoods) payload.dailyMoods = dailyMoods;
  return payload;
}

describe('dailyMood CRUD', () => {
  it('listDailyMoods 初始为空；setDailyMood 写入后返回 dayKey→mood 映射', async () => {
    expect(await listDailyMoods()).toEqual({});
    await setDailyMood('2026-12-10', 'calm');
    await setDailyMood('2026-12-11', 'bright');
    expect(await listDailyMoods()).toEqual({
      '2026-12-10': 'calm',
      '2026-12-11': 'bright',
    });
  });

  it('同一天重复设置只保留一条（1 mood per day），心情被替换且 updatedAt 有限', async () => {
    const before = Date.now();
    await setDailyMood('2026-12-10', 'calm');
    await setDailyMood('2026-12-10', 'blue');
    expect(await db.dailyMoods.count()).toBe(1);
    expect(await listDailyMoods()).toEqual({ '2026-12-10': 'blue' });
    const stored = await db.dailyMoods.get('2026-12-10');
    expect(stored?.mood).toBe('blue');
    expect(Number.isFinite(stored?.updatedAt)).toBe(true);
    expect(stored!.updatedAt).toBeGreaterThanOrEqual(before);
  });

  it('mood 传 null 清除当日心情；删除不存在的 dayKey 静默成功', async () => {
    await setDailyMood('2026-12-10', 'calm');
    await setDailyMood('2026-12-10', null);
    expect(await listDailyMoods()).toEqual({});
    await expect(setDailyMood('2026-12-31', null)).resolves.toBeUndefined();
  });

  it('未知心情拒绝且不落库', async () => {
    await expect(
      setDailyMood('2026-12-10', 'angry' as unknown as MoodId),
    ).rejects.toThrow();
    expect(await db.dailyMoods.count()).toBe(0);
  });

  it('非法 dayKey（格式错误 / 非真实日期）拒绝且不落库', async () => {
    for (const badKey of ['2026-12-1', '20261210', '2026-02-30', '2026-13-01', '']) {
      await expect(setDailyMood(badKey, 'calm')).rejects.toThrow();
    }
    expect(await db.dailyMoods.count()).toBe(0);
  });
});

describe('buildMonthlyMoodDots 每日心情优先', () => {
  const entries = [
    entry({ createdAt: at(2026, 11, 10, 9), mood: 'calm' }),
    entry({ createdAt: at(2026, 11, 10, 10) }),
    entry({ createdAt: at(2026, 11, 11, 9), mood: 'bright' }),
    entry({ createdAt: at(2026, 11, 12, 9) }), // 全天无心情 → 温暖墨灰
  ];
  const dailyMoods: Record<string, MoodId> = {
    '2026-12-10': 'blue',
    '2026-12-15': 'tender', // 当日无条目
  };

  it('当日有 dailyMood 时覆盖条目心情；无条目的日期也显示心情色', () => {
    const dots = buildMonthlyMoodDots(entries, 2026, 11, NOW, dailyMoods);
    expect(dots[9]).toMatchObject({
      count: 2,
      mood: 'blue',
      color: MOOD_MAP.blue.color,
    });
    expect(dots[14]).toMatchObject({
      count: 0,
      mood: 'tender',
      color: MOOD_MAP.tender.color,
    });
  });

  it('没有 dailyMood 的日期保持原回退：最新条目心情 / 墨灰 / null', () => {
    const dots = buildMonthlyMoodDots(entries, 2026, 11, NOW, dailyMoods);
    expect(dots[10]).toMatchObject({ count: 1, mood: 'bright', color: MOOD_MAP.bright.color });
    expect(dots[11]).toMatchObject({ count: 1, color: NEUTRAL_DOT_COLOR });
    expect(dots[11].mood).toBeUndefined();
    expect(dots[12]).toMatchObject({ count: 0, color: null });
    expect(dots[12].mood).toBeUndefined();
  });

  it('不传 dailyMoods 时行为与旧版完全一致（向后兼容）', () => {
    const dots = buildMonthlyMoodDots(entries, 2026, 11, NOW);
    expect(dots[9]).toMatchObject({ count: 2, mood: 'calm', color: MOOD_MAP.calm.color });
    expect(dots[14]).toMatchObject({ count: 0, color: null });
  });

  it('空条目 + 仅 dailyMoods 也能点亮整月对应日期', () => {
    const dots = buildMonthlyMoodDots([], 2026, 11, NOW, { '2026-12-01': 'weary' });
    expect(dots[0]).toMatchObject({ count: 0, mood: 'weary', color: MOOD_MAP.weary.color });
    expect(dots[1]).toMatchObject({ count: 0, color: null });
  });
});

describe('filterEntries 按日心情筛选', () => {
  const e1 = entry({ createdAt: at(2026, 11, 10, 9), content: '散步 #日常', mood: 'calm', tags: ['日常'] });
  const e2 = entry({ createdAt: at(2026, 11, 10, 10), content: '听歌' }); // 无心情
  const e3 = entry({ createdAt: at(2026, 11, 11, 9), content: '看照片', mood: 'blue' });
  const e4 = entry({ createdAt: at(2026, 11, 12, 9), content: '发呆' }); // 无心情
  const all = [e1, e2, e3, e4];
  const dailyMoods: Record<string, MoodId> = { '2026-12-10': 'bright' };

  it('当日 dailyMood 覆盖条目自身心情，无心情条目也归入当日心情', () => {
    expect(filterEntries(all, { kind: 'mood', mood: 'bright' }, '', dailyMoods)).toEqual([e1, e2]);
    expect(filterEntries(all, { kind: 'mood', mood: 'calm' }, '', dailyMoods)).toEqual([]);
  });

  it('没有 dailyMood 的日期回退到条目自身心情', () => {
    expect(filterEntries(all, { kind: 'mood', mood: 'blue' }, '', dailyMoods)).toEqual([e3]);
    expect(filterEntries(all, { kind: 'mood', mood: 'weary' }, '', dailyMoods)).toEqual([]);
  });

  it('不传 dailyMoods 时行为与旧版一致；心情筛选与搜索 AND 组合', () => {
    expect(filterEntries(all, { kind: 'mood', mood: 'calm' }, '')).toEqual([e1]);
    expect(filterEntries(all, { kind: 'mood', mood: 'bright' }, '', dailyMoods)).toEqual([e1, e2]);
    expect(filterEntries(all, { kind: 'mood', mood: 'bright' }, '散步', dailyMoods)).toEqual([e1]);
  });
});

describe('getAvailableFacets 含每日心情', () => {
  it('dailyMoods 与遗留条目心情合并去重，按 MOODS 顺序', () => {
    const entries = [
      entry({ createdAt: at(2026, 11, 1), mood: 'blue', tags: ['旅行'] }),
      entry({ createdAt: at(2026, 11, 2), tags: ['日常'] }),
    ];
    const dailyMoods: Record<string, MoodId> = {
      '2026-12-01': 'calm',
      '2026-12-03': 'weary',
      '2026-12-04': 'blue', // 与条目心情重复 → 去重
    };
    expect(getAvailableFacets(entries, dailyMoods).moods).toEqual(['calm', 'weary', 'blue']);
    expect(getAvailableFacets([], dailyMoods).moods).toEqual(['calm', 'weary', 'blue']);
  });

  it('不传 dailyMoods 时只暴露条目用过的心情（向后兼容）', () => {
    const entries = [entry({ createdAt: 1, mood: 'blue' })];
    expect(getAvailableFacets(entries).moods).toEqual(['blue']);
    expect(getAvailableFacets([])).toEqual({ moods: [], tags: [] });
  });
});

describe('backup dailyMoods 导出 / 导入', () => {
  it('导出包含 dailyMoods（按 dayKey 排序），JSON 往返完整恢复', async () => {
    await createEntry({ content: '一条记录', createdAt: 1000 });
    await setDailyMood('2026-12-11', 'tender');
    await setDailyMood('2026-12-10', 'calm');
    const payload = await exportBackupPayload();
    expect(payload.version).toBe(1);
    expect(payload.dailyMoods?.map((r) => r.dayKey)).toEqual(['2026-12-10', '2026-12-11']);
    expect(payload.dailyMoods?.[0]).toMatchObject({ dayKey: '2026-12-10', mood: 'calm' });
    expect(Number.isFinite(payload.dailyMoods?.[0].updatedAt)).toBe(true);

    const json: unknown = JSON.parse(JSON.stringify(payload));
    await db.entries.clear();
    await db.dailyMoods.clear();
    const result = await importBackupPayload(json);
    expect(result.addedEntries).toBe(1);
    expect(await listDailyMoods()).toEqual({
      '2026-12-10': 'calm',
      '2026-12-11': 'tender',
    });
  });

  it('无每日心情时导出空数组；不含 dailyMoods 的 v1 旧备份可正常导入', async () => {
    const empty = await exportBackupPayload();
    expect(empty.dailyMoods).toEqual([]);

    const legacy = validPayload(); // 无 dailyMoods 字段
    const result = await importBackupPayload(JSON.parse(JSON.stringify(legacy)));
    expect(result.addedEntries).toBe(1);
    expect(await listDailyMoods()).toEqual({});
  });

  it('合并不覆盖已有 dayKey；payload 内重复 dayKey 只取第一条', async () => {
    await setDailyMood('2026-12-10', 'calm');
    const payload = validPayload([
      dm('2026-12-10', 'blue', 1800000000000), // 已存在 → 跳过，绝不覆盖
      dm('2026-12-11', 'tender'),
      dm('2026-12-11', 'weary'), // payload 内重复 → 跳过
    ]);
    await importBackupPayload(JSON.parse(JSON.stringify(payload)));
    expect(await listDailyMoods()).toEqual({
      '2026-12-10': 'calm',
      '2026-12-11': 'tender',
    });
    expect(await db.dailyMoods.count()).toBe(2);
  });

  it('非法 dailyMoods 整体拒绝且不产生部分写入', async () => {
    await createEntry({ content: '既有数据' });
    await setDailyMood('2026-12-20', 'weary');
    const entriesBefore = await db.entries.count();
    const moodsBefore = await db.dailyMoods.count();

    const base = validPayload([dm('2026-12-10', 'calm')]);
    const badPayloads: unknown[] = [
      { ...base, dailyMoods: 'nope' },
      { ...base, dailyMoods: null },
      { ...base, dailyMoods: {} },
      { ...base, dailyMoods: ['not-an-object'] },
      { ...base, dailyMoods: [{ mood: 'calm', updatedAt: 1 }] }, // 缺 dayKey
      { ...base, dailyMoods: [{ dayKey: '2026-12-1', mood: 'calm', updatedAt: 1 }] },
      { ...base, dailyMoods: [{ dayKey: '2026-02-30', mood: 'calm', updatedAt: 1 }] },
      { ...base, dailyMoods: [{ dayKey: 20261210, mood: 'calm', updatedAt: 1 }] },
      { ...base, dailyMoods: [{ dayKey: '2026-12-10', mood: 'angry', updatedAt: 1 }] },
      { ...base, dailyMoods: [{ dayKey: '2026-12-10', updatedAt: 1 }] }, // 缺 mood
      { ...base, dailyMoods: [{ dayKey: '2026-12-10', mood: 'calm', updatedAt: NaN }] },
      { ...base, dailyMoods: [{ dayKey: '2026-12-10', mood: 'calm', updatedAt: Infinity }] },
      { ...base, dailyMoods: [{ dayKey: '2026-12-10', mood: 'calm', updatedAt: 'x' }] },
      { ...base, dailyMoods: [{ dayKey: '2026-12-10', mood: 'calm' }] }, // 缺 updatedAt
    ];
    for (const bad of badPayloads) {
      await expect(importBackupPayload(bad)).rejects.toThrow('备份文件格式不正确');
    }
    expect(await db.entries.count()).toBe(entriesBefore);
    expect(await db.dailyMoods.count()).toBe(moodsBefore);
    expect(await listDailyMoods()).toEqual({ '2026-12-20': 'weary' });
  });
});

describe('Dexie v1 → v2 升级', () => {
  it('既有 v1 库升级后条目保留，dailyMoods 表可用', async () => {
    // 关闭单例并清库，模拟用户磁盘上的 v1 旧库
    db.close();
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase('mark_journal_db');
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('deleteDatabase blocked'));
    });
    const legacy = new Dexie('mark_journal_db');
    legacy.version(1).stores({
      entries: 'id, createdAt, pinned, mood',
      images: 'id',
    });
    await legacy.open();
    await legacy.table('entries').add({
      id: 'legacy-1',
      content: 'v1 旧数据',
      imageIds: [],
      tags: [],
      pinned: false,
      createdAt: 1000,
      updatedAt: 1000,
    });
    legacy.close();

    // 单例按 v1+v2 声明重新打开 → 触发升级
    await db.open();
    expect(await db.entries.count()).toBe(1);
    expect((await db.entries.get('legacy-1'))?.content).toBe('v1 旧数据');
    await setDailyMood('2026-12-10', 'calm');
    expect(await listDailyMoods()).toEqual({ '2026-12-10': 'calm' });
  });
});
