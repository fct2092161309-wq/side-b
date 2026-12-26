import { describe, expect, it } from 'vitest';
import type { JournalEntry } from '../src/types/journal';
import {
  buildMonthlyMoodDots,
  formatCompactDateTime,
  formatDayGroupLabel,
  formatTime,
  getDayKey,
  groupEntriesByDate,
  NEUTRAL_DOT_COLOR,
} from '../src/lib/date';
import { filterEntries, getAvailableFacets, pickRandomEntry } from '../src/lib/filter';

const NOW = new Date(2026, 11, 24, 15, 30); // 2026-12-24 周四
const at = (y: number, mo: number, d: number, h = 12, mi = 0): number =>
  new Date(y, mo, d, h, mi).getTime();

let seq = 0;
function entry(partial: Partial<JournalEntry> & { createdAt: number }): JournalEntry {
  seq += 1;
  return {
    id: `e${seq}`,
    content: '',
    imageIds: [],
    tags: [],
    pinned: false,
    updatedAt: partial.createdAt,
    ...partial,
  };
}

describe('date formatting', () => {
  it('getDayKey 使用本地时区并补零', () => {
    expect(getDayKey(at(2026, 11, 4, 23, 59))).toBe('2026-12-04');
    expect(getDayKey(at(2026, 0, 1, 0, 0))).toBe('2026-01-01');
  });

  it('formatTime 输出 24 小时制 HH:mm', () => {
    expect(formatTime(at(2026, 11, 24, 16, 42))).toBe('16:42');
    expect(formatTime(at(2026, 11, 24, 9, 5))).toBe('09:05');
  });

  it('formatDayGroupLabel：今天 / 昨天 /  weekday / 跨年', () => {
    expect(formatDayGroupLabel('2026-12-24', NOW)).toBe('今天 · 12月24日');
    expect(formatDayGroupLabel('2026-12-23', NOW)).toBe('昨天 · 12月23日');
    expect(formatDayGroupLabel('2026-12-20', NOW)).toBe('12月20日 · 周日');
    expect(formatDayGroupLabel('2025-12-20', NOW)).toBe('2025年12月20日 · 周六');
  });

  it('formatCompactDateTime：同年紧凑、跨年带年份', () => {
    expect(formatCompactDateTime(at(2026, 11, 24, 16, 42), NOW)).toBe('12月24日 · 16:42');
    expect(formatCompactDateTime(at(2025, 11, 20, 9, 5), NOW)).toBe('2025年12月20日 · 09:05');
  });
});

describe('groupEntriesByDate', () => {
  it('置顶单独一组，其余按日倒序、组内按时间倒序', () => {
    const pinned = entry({ createdAt: at(2026, 11, 20, 8), pinned: true });
    const todayEarly = entry({ createdAt: at(2026, 11, 24, 9) });
    const todayLate = entry({ createdAt: at(2026, 11, 24, 16) });
    const yesterday = entry({ createdAt: at(2026, 11, 23, 10) });
    const older = entry({ createdAt: at(2026, 11, 20, 10) });
    const { pinned: pinnedGroup, groups } = groupEntriesByDate(
      [older, todayEarly, pinned, yesterday, todayLate],
      NOW,
    );
    expect(pinnedGroup).toEqual([pinned]);
    expect(groups.map((g) => g.dayKey)).toEqual(['2026-12-24', '2026-12-23', '2026-12-20']);
    expect(groups[0].label).toBe('今天 · 12月24日');
    expect(groups[0].entries).toEqual([todayLate, todayEarly]);
    expect(groups[2].entries).toEqual([older]);
  });
});

describe('buildMonthlyMoodDots', () => {
  it('返回当月 1..N 个点，含计数、最新心情色与 isToday', () => {
    const entries = [
      entry({ createdAt: at(2026, 11, 10, 9), mood: 'calm' }),
      entry({ createdAt: at(2026, 11, 10, 10) }), // 最新一条无心情 → 仍取最新带心情的 calm
      entry({ createdAt: at(2026, 11, 11, 9), mood: 'bright' }),
      entry({ createdAt: at(2026, 11, 11, 11), mood: 'blue' }),
      entry({ createdAt: at(2026, 11, 12, 9) }), // 全天无心情 → 温暖墨灰
      entry({ createdAt: at(2026, 10, 30, 9), mood: 'tender' }), // 上月，不计入
    ];
    const dots = buildMonthlyMoodDots(entries, 2026, 11, NOW);
    expect(dots).toHaveLength(31);
    expect(dots.map((d) => d.day)).toEqual(Array.from({ length: 31 }, (_, i) => i + 1));

    expect(dots[9]).toMatchObject({ count: 2, mood: 'calm', color: '#7C9082' });
    expect(dots[10]).toMatchObject({ count: 2, mood: 'blue', color: '#7A7D9C' });
    expect(dots[11]).toMatchObject({ count: 1, color: NEUTRAL_DOT_COLOR });
    expect(dots[11].mood).toBeUndefined();
    expect(dots[12]).toMatchObject({ count: 0, color: null });

    expect(dots.filter((d) => d.isToday).map((d) => d.dayKey)).toEqual(['2026-12-24']);
  });

  it('月份天数正确（闰年二月 / 平年二月 / 小月）', () => {
    expect(buildMonthlyMoodDots([], 2024, 1, NOW)).toHaveLength(29);
    expect(buildMonthlyMoodDots([], 2026, 1, NOW)).toHaveLength(28);
    expect(buildMonthlyMoodDots([], 2026, 3, NOW)).toHaveLength(30);
  });
});

describe('filterEntries', () => {
  const e1 = entry({ createdAt: 1, content: '今天去散步 #日常', mood: 'calm', tags: ['日常'] });
  const e2 = entry({
    createdAt: 2,
    content: '',
    song: { title: '夜曲', artist: '周杰伦' },
  });
  const e3 = entry({
    createdAt: 3,
    content: '看照片 #旅行',
    mood: 'blue',
    imageIds: ['i1'],
    tags: ['旅行'],
  });
  const e4 = entry({ createdAt: 4, content: 'Loop https://music.example.com/x#top #循环', tags: ['循环'] });
  const all = [e1, e2, e3, e4];

  it('固定筛选：全部 / 歌单 / 瞬间', () => {
    expect(filterEntries(all, { kind: 'all' }, '')).toEqual(all);
    expect(filterEntries(all, { kind: 'songs' }, '')).toEqual([e2]);
    expect(filterEntries(all, { kind: 'images' }, '')).toEqual([e3]);
  });

  it('心情与标签筛选', () => {
    expect(filterEntries(all, { kind: 'mood', mood: 'blue' }, '')).toEqual([e3]);
    expect(filterEntries(all, { kind: 'mood', mood: 'weary' }, '')).toEqual([]);
    expect(filterEntries(all, { kind: 'tag', tag: '日常' }, '')).toEqual([e1]);
  });

  it('搜索覆盖正文、歌名、歌手、标签，大小写不敏感', () => {
    expect(filterEntries(all, { kind: 'all' }, '散步')).toEqual([e1]);
    expect(filterEntries(all, { kind: 'all' }, '周杰伦')).toEqual([e2]);
    expect(filterEntries(all, { kind: 'all' }, '夜曲')).toEqual([e2]);
    expect(filterEntries(all, { kind: 'all' }, '旅行')).toEqual([e3]);
    expect(filterEntries(all, { kind: 'all' }, 'LOOP')).toEqual([e4]);
  });

  it('筛选与搜索 AND 组合；空搜索不重置筛选', () => {
    expect(filterEntries(all, { kind: 'images' }, '夜曲')).toEqual([]);
    expect(filterEntries(all, { kind: 'songs' }, '夜曲')).toEqual([e2]);
    expect(filterEntries(all, { kind: 'songs' }, '   ')).toEqual([e2]);
  });

  it('空正文但有歌曲的条目可按歌名/歌手搜到（Review Focus 5）', () => {
    expect(filterEntries([e2], { kind: 'all' }, '夜曲')).toEqual([e2]);
    expect(filterEntries([e2], { kind: 'all' }, '周杰伦')).toEqual([e2]);
  });
});

describe('getAvailableFacets', () => {
  it('只暴露用过的心情（按 MOODS 顺序）与标签（频次降序）', () => {
    const entries = [
      entry({ createdAt: 1, mood: 'blue', tags: ['旅行'] }),
      entry({ createdAt: 2, mood: 'calm', tags: ['日常'] }),
      entry({ createdAt: 3, tags: ['日常', '循环'] }),
    ];
    const { moods, tags } = getAvailableFacets(entries);
    expect(moods).toEqual(['calm', 'blue']);
    expect(tags[0]).toBe('日常');
    expect(new Set(tags)).toEqual(new Set(['日常', '旅行', '循环']));
    expect(getAvailableFacets([])).toEqual({ moods: [], tags: [] });
  });
});

describe('pickRandomEntry', () => {
  it('空池 / 排除后为空返回 null，否则返回池内成员', () => {
    const a = entry({ createdAt: 1 });
    const b = entry({ createdAt: 2 });
    expect(pickRandomEntry([])).toBeNull();
    expect(pickRandomEntry([a], a.id)).toBeNull();
    expect(pickRandomEntry([a])).toEqual(a);
    for (let i = 0; i < 20; i++) {
      const picked = pickRandomEntry([a, b], a.id);
      expect(picked).toEqual(b);
    }
    expect([a, b]).toContainEqual(pickRandomEntry([a, b]));
  });
});
