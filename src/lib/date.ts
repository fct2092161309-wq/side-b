import type { DayMoodDot, JournalEntry, MoodId } from '../types/journal';
import { MOOD_MAP } from '../types/journal';

/** 有记录但均未选心情时的温暖墨灰点色 */
export const NEUTRAL_DOT_COLOR = '#9A958C';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

export interface DayGroup {
  dayKey: string;
  label: string;
  entries: JournalEntry[];
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** 本地时区自然日 key：YYYY-MM-DD */
export function getDayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseDayKey(dayKey: string): { year: number; month: number; day: number } {
  const [year, month, day] = dayKey.split('-').map(Number);
  return { year, month, day };
}

const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** 合法的本地自然日 key：YYYY-MM-DD 格式且为真实存在的日历日期 */
export function isDayKey(value: unknown): value is string {
  if (typeof value !== 'string' || !DAY_KEY_PATTERN.test(value)) return false;
  const { year, month, day } = parseDayKey(value);
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}

export function formatDayGroupLabel(dayKey: string, now: Date = new Date()): string {
  const { year, month, day } = parseDayKey(dayKey);
  const todayKey = getDayKey(now.getTime());
  const yesterdayKey = getDayKey(
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime(),
  );
  const datePart =
    year === now.getFullYear() ? `${month}月${day}日` : `${year}年${month}月${day}日`;
  if (dayKey === todayKey) return `今天 · ${datePart}`;
  if (dayKey === yesterdayKey) return `昨天 · ${datePart}`;
  const weekday = WEEKDAYS[new Date(year, month - 1, day).getDay()];
  return `${datePart} · ${weekday}`;
}

export function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatCompactDateTime(ts: number, now: Date = new Date()): string {
  const d = new Date(ts);
  const datePart =
    d.getFullYear() === now.getFullYear()
      ? `${d.getMonth() + 1}月${d.getDate()}日`
      : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  return `${datePart} · ${formatTime(ts)}`;
}

const byNewest = (a: JournalEntry, b: JournalEntry): number => b.createdAt - a.createdAt;

/** 置顶单独一组在最前；其余按自然日倒序分组，组内按时间倒序 */
export function groupEntriesByDate(
  entries: JournalEntry[],
  now: Date = new Date(),
): { pinned: JournalEntry[]; groups: DayGroup[] } {
  const pinned = entries.filter((e) => e.pinned).sort(byNewest);
  const buckets = new Map<string, JournalEntry[]>();
  for (const entry of entries) {
    if (entry.pinned) continue;
    const key = getDayKey(entry.createdAt);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(entry);
    else buckets.set(key, [entry]);
  }
  const groups: DayGroup[] = [...buckets.keys()]
    .sort()
    .reverse()
    .map((dayKey) => ({
      dayKey,
      label: formatDayGroupLabel(dayKey, now),
      entries: (buckets.get(dayKey) ?? []).sort(byNewest),
    }));
  return { pinned, groups };
}

/**
 * 当月 1..N 每日一点：count 为当日条目数；color 取当日“最新带心情条目”的
 * 莫兰迪色，均未选心情则温暖墨灰，无记录为 null；今天带 isToday 标记。
 * 传入 dailyMoods 时，当日每日心情优先（即使当日无条目也显示心情色），
 * 没有每日心情的日期保持原条目回退逻辑。
 */
export function buildMonthlyMoodDots(
  entries: JournalEntry[],
  year: number,
  monthIndex: number,
  now: Date = new Date(),
  dailyMoods?: Record<string, MoodId>,
): DayMoodDot[] {
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const todayKey = getDayKey(now.getTime());
  const buckets = new Map<string, JournalEntry[]>();
  for (const entry of entries) {
    const d = new Date(entry.createdAt);
    if (d.getFullYear() !== year || d.getMonth() !== monthIndex) continue;
    const key = getDayKey(entry.createdAt);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(entry);
    else buckets.set(key, [entry]);
  }
  const dots: DayMoodDot[] = [];
  for (let day = 1; day <= daysInMonth; day++) {
    const dayKey = `${year}-${pad(monthIndex + 1)}-${pad(day)}`;
    const dayEntries = buckets.get(dayKey) ?? [];
    let mood: MoodId | undefined = dailyMoods?.[dayKey];
    if (!mood) {
      let latestMoodAt = -Infinity;
      for (const entry of dayEntries) {
        if (entry.mood && entry.createdAt >= latestMoodAt) {
          latestMoodAt = entry.createdAt;
          mood = entry.mood;
        }
      }
    }
    dots.push({
      day,
      dayKey,
      count: dayEntries.length,
      mood,
      color:
        mood
          ? MOOD_MAP[mood].color
          : dayEntries.length === 0
            ? null
            : NEUTRAL_DOT_COLOR,
      isToday: dayKey === todayKey,
    });
  }
  return dots;
}
