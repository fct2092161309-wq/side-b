import type {
  BackupImage,
  BackupPayload,
  DailyMoodRecord,
  ImportResult,
  JournalEntry,
  MoodId,
  SongAttachment,
  StoredImage,
} from '../types/journal';
import { MOOD_MAP } from '../types/journal';
import { formatCompactDateTime, formatTime, groupEntriesByDate, isDayKey } from './date';
import { db, sanitizeSongAttachment } from './db';
import { blobToDataUrl, dataUrlToBlob, MAX_IMAGES_PER_ENTRY } from './image';
import { extractTags } from './text';

export async function exportBackupPayload(): Promise<BackupPayload> {
  const entries = (await db.entries.toArray()).sort((a, b) => a.createdAt - b.createdAt);
  const images = (await db.images.toArray()).sort((a, b) => a.createdAt - b.createdAt);
  const dailyMoods = (await db.dailyMoods.toArray()).sort((a, b) =>
    a.dayKey.localeCompare(b.dayKey),
  );
  const backupImages: BackupImage[] = [];
  for (const image of images) {
    backupImages.push({
      id: image.id,
      mimeType: image.mimeType,
      width: image.width,
      height: image.height,
      dataUrl: await blobToDataUrl(image.blob),
    });
  }
  return { version: 1, exportedAt: Date.now(), entries, images: backupImages, dailyMoods };
}

function fail(reason: string): never {
  throw new Error(`备份文件格式不正确：${reason}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function validateEntry(raw: unknown, index: number): JournalEntry {
  if (!isRecord(raw)) fail(`entries[${index}] 不是对象`);
  const {
    id,
    content,
    mood,
    song,
    songDismissed,
    imageIds,
    tags,
    pinned,
    createdAt,
    updatedAt,
  } = raw;
  if (typeof id !== 'string' || !id) fail(`entries[${index}].id 非法`);
  if (typeof content !== 'string') fail(`entries[${index}].content 非法`);
  if (mood !== undefined && (typeof mood !== 'string' || !(mood in MOOD_MAP))) {
    fail(`entries[${index}].mood 非法`);
  }
  if (songDismissed !== undefined && typeof songDismissed !== 'boolean') {
    fail(`entries[${index}].songDismissed 非法`);
  }
  let cleanSong: SongAttachment | undefined;
  if (song !== undefined) {
    if (!isRecord(song)) fail(`entries[${index}].song 非法`);
    if (typeof song.title !== 'string' || !song.title.trim()) {
      fail(`entries[${index}].song.title 非法`);
    }
    if (song.artist !== undefined && typeof song.artist !== 'string') {
      fail(`entries[${index}].song.artist 非法`);
    }
    if (song.url !== undefined && typeof song.url !== 'string') {
      fail(`entries[${index}].song.url 非法`);
    }
    if (song.coverUrl !== undefined && typeof song.coverUrl !== 'string') {
      fail(`entries[${index}].song.coverUrl 非法`);
    }
    if (song.previewUrl !== undefined && typeof song.previewUrl !== 'string') {
      fail(`entries[${index}].song.previewUrl 非法`);
    }
    if (song.coverImageId !== undefined && typeof song.coverImageId !== 'string') {
      fail(`entries[${index}].song.coverImageId 非法`);
    }
    cleanSong = sanitizeSongAttachment(song as unknown as SongAttachment);
  }
  if (!isStringArray(imageIds) || imageIds.some((imageId) => !imageId)) {
    fail(`entries[${index}].imageIds 非法`);
  }
  if (imageIds.length > MAX_IMAGES_PER_ENTRY) {
    fail(`entries[${index}] 图片超过 ${MAX_IMAGES_PER_ENTRY} 张`);
  }
  if (!isStringArray(tags)) fail(`entries[${index}].tags 非法`);
  if (typeof pinned !== 'boolean') fail(`entries[${index}].pinned 非法`);
  if (!isFiniteNumber(createdAt) || createdAt < 0) fail(`entries[${index}].createdAt 非法`);
  if (!isFiniteNumber(updatedAt) || updatedAt < 0) fail(`entries[${index}].updatedAt 非法`);
  if (!content.trim() && !cleanSong && imageIds.length === 0) {
    fail(`entries[${index}] 正文、歌曲、图片均为空`);
  }
  const entry: JournalEntry = {
    id,
    content,
    mood: mood as MoodId | undefined,
    song: cleanSong,
    imageIds: [...imageIds],
    // 标签一律按正文重新提取，防止篡改的 tags 与正文不一致
    tags: extractTags(content),
    pinned,
    createdAt,
    updatedAt,
  };
  if (songDismissed !== undefined) entry.songDismissed = songDismissed;
  return entry;
}

function validateImage(raw: unknown, index: number): { meta: BackupImage; blob: Blob } {
  if (!isRecord(raw)) fail(`images[${index}] 不是对象`);
  const { id, mimeType, width, height, dataUrl } = raw;
  if (typeof id !== 'string' || !id) fail(`images[${index}].id 非法`);
  if (typeof mimeType !== 'string' || !mimeType.startsWith('image/')) {
    fail(`images[${index}].mimeType 非法`);
  }
  if (!isFiniteNumber(width) || width <= 0 || !isFiniteNumber(height) || height <= 0) {
    fail(`images[${index}] 宽高非法`);
  }
  if (typeof dataUrl !== 'string') fail(`images[${index}].dataUrl 非法`);
  let blob: Blob;
  try {
    blob = dataUrlToBlob(dataUrl);
  } catch {
    return fail(`images[${index}].dataUrl 非法`);
  }
  if (blob.type !== mimeType) fail(`images[${index}] mimeType 与 dataUrl 不一致`);
  return { meta: { id, mimeType, width, height, dataUrl }, blob };
}

function validateDailyMood(raw: unknown, index: number): DailyMoodRecord {
  if (!isRecord(raw)) fail(`dailyMoods[${index}] 不是对象`);
  const { dayKey, mood, updatedAt } = raw;
  if (!isDayKey(dayKey)) fail(`dailyMoods[${index}].dayKey 非法`);
  if (typeof mood !== 'string' || !(mood in MOOD_MAP)) {
    fail(`dailyMoods[${index}].mood 非法`);
  }
  if (!isFiniteNumber(updatedAt)) fail(`dailyMoods[${index}].updatedAt 非法`);
  return { dayKey, mood: mood as MoodId, updatedAt };
}

/**
 * 严格校验后按 id 安全合并：已存在一律跳过、绝不覆盖（Review Focus 3）。
 * 任一字段非法则整体拒绝，不产生任何部分写入。
 */
export async function importBackupPayload(raw: unknown): Promise<ImportResult> {
  if (!isRecord(raw)) fail('顶层不是对象');
  if (raw.version !== 1) fail('version 必须为 1');
  const exportedAt = raw.exportedAt;
  if (!isFiniteNumber(exportedAt)) fail('exportedAt 非法');
  if (!Array.isArray(raw.entries)) fail('entries 必须为数组');
  if (!Array.isArray(raw.images)) fail('images 必须为数组');
  // dailyMoods 为 v1 可选扩展：缺省视为空；存在则必须是数组
  if (raw.dailyMoods !== undefined && !Array.isArray(raw.dailyMoods)) {
    fail('dailyMoods 必须为数组');
  }
  // 先全量校验，再开启写事务
  const entries = raw.entries.map((entry, index) => validateEntry(entry, index));
  const images = raw.images.map((image, index) => validateImage(image, index));
  const dailyMoods = Array.isArray(raw.dailyMoods)
    ? raw.dailyMoods.map((record, index) => validateDailyMood(record, index))
    : [];

  const result: ImportResult = {
    addedEntries: 0,
    skippedEntries: 0,
    addedImages: 0,
    skippedImages: 0,
  };
  await db.transaction('rw', db.entries, db.images, db.dailyMoods, async () => {
    const seenImageIds = new Set<string>();
    for (const { meta, blob } of images) {
      if (seenImageIds.has(meta.id) || (await db.images.get(meta.id))) {
        result.skippedImages++;
        continue;
      }
      seenImageIds.add(meta.id);
      const stored: StoredImage = {
        id: meta.id,
        blob,
        mimeType: meta.mimeType,
        width: meta.width,
        height: meta.height,
        size: blob.size,
        createdAt: exportedAt,
      };
      await db.images.add(stored);
      result.addedImages++;
    }
    const seenEntryIds = new Set<string>();
    for (const entry of entries) {
      if (seenEntryIds.has(entry.id) || (await db.entries.get(entry.id))) {
        result.skippedEntries++;
        continue;
      }
      seenEntryIds.add(entry.id);
      await db.entries.add(entry);
      result.addedEntries++;
    }
    // 每日心情同样按 dayKey 合并：已存在一律跳过、绝不覆盖
    const seenDayKeys = new Set<string>();
    for (const record of dailyMoods) {
      if (seenDayKeys.has(record.dayKey) || (await db.dailyMoods.get(record.dayKey))) {
        continue;
      }
      seenDayKeys.add(record.dayKey);
      await db.dailyMoods.add(record);
    }
  });
  return result;
}

/** 可读 Markdown 日记：置顶在前，其余按日期倒序分组（spec §6.2） */
export function exportEntriesToMarkdown(entries: JournalEntry[]): string {
  const { pinned, groups } = groupEntriesByDate(entries);
  const lines: string[] = ['# Side B · B面', ''];
  const pushEntry = (entry: JournalEntry, withDate: boolean): void => {
    const meta: string[] = [
      withDate ? formatCompactDateTime(entry.createdAt) : formatTime(entry.createdAt),
    ];
    if (entry.mood) meta.push(MOOD_MAP[entry.mood].label);
    if (entry.pinned) meta.push('置顶');
    lines.push(`### ${meta.join(' · ')}`, '');
    if (entry.content.trim()) lines.push(entry.content, '');
    if (entry.song) {
      const songLine = `♪ ${entry.song.title}${entry.song.artist ? ` - ${entry.song.artist}` : ''}`;
      lines.push(entry.song.url ? `${songLine}（${entry.song.url}）` : songLine, '');
    }
    if (entry.imageIds.length > 0) {
      lines.push(`🖼 图片 ${entry.imageIds.length} 张（图片文件见 JSON 备份）`, '');
    }
    if (entry.tags.length > 0) lines.push(entry.tags.map((tag) => `#${tag}`).join(' '), '');
  };
  if (pinned.length > 0) {
    lines.push('## 置顶', '');
    for (const entry of pinned) pushEntry(entry, true);
  }
  for (const group of groups) {
    const [year, month, day] = group.dayKey.split('-').map(Number);
    lines.push(`## ${year}年${month}月${day}日`, '');
    for (const entry of group.entries) pushEntry(entry, false);
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}
