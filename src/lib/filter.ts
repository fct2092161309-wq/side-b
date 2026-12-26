import type { FilterState, JournalEntry, MoodId } from '../types/journal';
import { MOODS } from '../types/journal';
import { getDayKey } from './date';

/** 筛选（单选互斥）与搜索词 AND 组合；搜索覆盖正文、歌名、歌手、标签 */
export function filterEntries(
  entries: JournalEntry[],
  filter: FilterState,
  query: string,
  dailyMoods?: Record<string, MoodId>,
): JournalEntry[] {
  const q = query.trim().toLowerCase();
  return entries.filter((entry) => {
    switch (filter.kind) {
      case 'all':
        break;
      case 'songs':
        if (!entry.song?.title) return false;
        break;
      case 'images':
        if (entry.imageIds.length === 0) return false;
        break;
      case 'mood':
        if ((dailyMoods?.[getDayKey(entry.createdAt)] ?? entry.mood) !== filter.mood) {
          return false;
        }
        break;
      case 'tag':
        if (!entry.tags.includes(filter.tag)) return false;
        break;
    }
    if (!q) return true;
    const haystacks = [
      entry.content,
      entry.song?.title ?? '',
      entry.song?.artist ?? '',
      ...entry.tags,
    ];
    return haystacks.some((h) => h.toLowerCase().includes(q));
  });
}

/** 只暴露实际用过的心情（每日心情 + 遗留条目心情，按 MOODS 顺序）与标签（按使用频次降序） */
export function getAvailableFacets(
  entries: JournalEntry[],
  dailyMoods?: Record<string, MoodId>,
): {
  moods: MoodId[];
  tags: string[];
} {
  const usedMoods = new Set<MoodId>();
  const tagCounts = new Map<string, number>();
  for (const entry of entries) {
    if (entry.mood) usedMoods.add(entry.mood);
    for (const tag of entry.tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
  }
  if (dailyMoods) {
    for (const mood of Object.values(dailyMoods)) usedMoods.add(mood);
  }
  const moods = MOODS.filter((m) => usedMoods.has(m.id)).map((m) => m.id);
  const tags = [...tagCounts.keys()].sort(
    (a, b) => (tagCounts.get(b) ?? 0) - (tagCounts.get(a) ?? 0) || a.localeCompare(b),
  );
  return { moods, tags };
}

export function pickRandomEntry(
  entries: JournalEntry[],
  excludeId?: string,
): JournalEntry | null {
  const pool = excludeId ? entries.filter((e) => e.id !== excludeId) : entries;
  if (pool.length === 0) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}
