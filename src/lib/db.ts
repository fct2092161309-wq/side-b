import Dexie, { type Table } from 'dexie';
import type {
  DailyMoodRecord,
  JournalEntry,
  MoodId,
  SongAttachment,
  StoredImage,
} from '../types/journal';
import { MOOD_MAP } from '../types/journal';
import { isDayKey } from './date';
import { MAX_IMAGES_PER_ENTRY } from './image';
import { extractTags, normalizeExternalUrl } from './text';

class MarkJournalDatabase extends Dexie {
  declare entries: Table<JournalEntry, string>;
  declare images: Table<StoredImage, string>;
  declare dailyMoods: Table<DailyMoodRecord, string>;

  constructor() {
    super('mark_journal_db');
    this.version(1).stores({
      entries: 'id, createdAt, pinned, mood',
      images: 'id',
    });
    // v2 仅新增 dailyMoods 表；Dexie 自动沿用 v1 的 entries/images 结构
    this.version(2).stores({
      dailyMoods: 'dayKey',
    });
  }
}

export const db = new MarkJournalDatabase();

export interface CreateEntryInput {
  content: string;
  mood?: MoodId;
  song?: SongAttachment;
  songDismissed?: boolean;
  imageIds?: string[];
  createdAt?: number;
}

export interface UpdateEntryPatch {
  content?: string;
  /** null 表示清除心情 */
  mood?: MoodId | null;
  /** null 表示移除歌曲 */
  song?: SongAttachment | null;
  songDismissed?: boolean;
  imageIds?: string[];
  pinned?: boolean;
}

export interface StorageStats {
  entryCount: number;
  imageCount: number;
  imageBytes: number;
}

/** 清洗歌曲附件：歌名为空视为无歌曲；链接仅保留 http(s)（Review Focus 2） */
export function sanitizeSongAttachment(
  song?: SongAttachment | null,
): SongAttachment | undefined {
  if (!song) return undefined;
  const title = typeof song.title === 'string' ? song.title.trim() : '';
  if (!title) return undefined;
  const artist = typeof song.artist === 'string' ? song.artist.trim() : '';
  const url = normalizeExternalUrl(song.url);
  const coverUrl = normalizeExternalUrl(song.coverUrl);
  const previewUrl = normalizeExternalUrl(song.previewUrl);
  const coverImageId =
    typeof song.coverImageId === 'string' ? song.coverImageId.trim() : '';
  const clean: SongAttachment = { title };
  if (artist) clean.artist = artist;
  if (url) clean.url = url;
  if (coverUrl) clean.coverUrl = coverUrl;
  if (previewUrl) clean.previewUrl = previewUrl;
  if (coverImageId) clean.coverImageId = coverImageId;
  return clean;
}

function validateMood(mood: unknown): asserts mood is MoodId {
  if (typeof mood !== 'string' || !(mood in MOOD_MAP)) {
    throw new Error(`未知的心情：${String(mood)}`);
  }
}

function validateImageIds(imageIds: string[]): string[] {
  if (!Array.isArray(imageIds) || imageIds.some((id) => typeof id !== 'string' || !id)) {
    throw new Error('imageIds 必须为非空字符串数组');
  }
  if (imageIds.length > MAX_IMAGES_PER_ENTRY) {
    throw new Error(`单条记录最多 ${MAX_IMAGES_PER_ENTRY} 张图片`);
  }
  return [...imageIds];
}

/** 正文、歌曲（歌名）、图片至少一项非空（Review Focus 5） */
function assertNonEmpty(content: string, song: SongAttachment | undefined, imageIds: string[]): void {
  if (!content.trim() && !song && imageIds.length === 0) {
    throw new Error('正文、歌曲或图片至少需要一项非空');
  }
}

export async function listEntries(): Promise<JournalEntry[]> {
  return db.entries.orderBy('createdAt').reverse().toArray();
}

/** 每日心情映射（dayKey → mood），供彩带点色与按日筛选使用 */
export async function listDailyMoods(): Promise<Record<string, MoodId>> {
  const records = await db.dailyMoods.toArray();
  const map: Record<string, MoodId> = {};
  for (const record of records) map[record.dayKey] = record.mood;
  return map;
}

/** 设置当日心情（1 mood per day）：null 清除；同一天重复设置即覆盖 */
export async function setDailyMood(dayKey: string, mood: MoodId | null): Promise<void> {
  if (!isDayKey(dayKey)) throw new Error(`非法的日期 key：${dayKey}`);
  if (mood === null) {
    await db.dailyMoods.delete(dayKey);
    return;
  }
  validateMood(mood);
  await db.dailyMoods.put({ dayKey, mood, updatedAt: Date.now() });
}

export async function createEntry(input: CreateEntryInput): Promise<JournalEntry> {
  const content = input.content ?? '';
  const song = sanitizeSongAttachment(input.song);
  const imageIds = validateImageIds(input.imageIds ?? []);
  assertNonEmpty(content, song, imageIds);
  if (input.mood !== undefined) validateMood(input.mood);
  if (input.songDismissed !== undefined && typeof input.songDismissed !== 'boolean') {
    throw new Error('songDismissed 必须为布尔值');
  }
  const now = input.createdAt ?? Date.now();
  const entry: JournalEntry = {
    id: crypto.randomUUID(),
    content,
    mood: input.mood,
    song,
    imageIds,
    tags: extractTags(content),
    pinned: false,
    createdAt: now,
    updatedAt: now,
  };
  if (input.songDismissed !== undefined) entry.songDismissed = input.songDismissed;
  await db.entries.add(entry);
  return entry;
}

export async function updateEntry(id: string, patch: UpdateEntryPatch): Promise<JournalEntry> {
  return db.transaction('rw', db.entries, async () => {
    const existing = await db.entries.get(id);
    if (!existing) throw new Error(`记录不存在：${id}`);
    const next: JournalEntry = { ...existing };
    if (patch.content !== undefined) {
      next.content = patch.content;
      next.tags = extractTags(patch.content);
    }
    if (patch.mood !== undefined) {
      if (patch.mood === null) delete next.mood;
      else {
        validateMood(patch.mood);
        next.mood = patch.mood;
      }
    }
    if (patch.song !== undefined) {
      const song = sanitizeSongAttachment(patch.song);
      if (song) next.song = song;
      else delete next.song;
    }
    if (patch.songDismissed !== undefined) {
      if (typeof patch.songDismissed !== 'boolean') {
        throw new Error('songDismissed 必须为布尔值');
      }
      next.songDismissed = patch.songDismissed;
    }
    if (patch.imageIds !== undefined) {
      next.imageIds = validateImageIds(patch.imageIds);
    }
    if (patch.pinned !== undefined) next.pinned = patch.pinned;
    assertNonEmpty(next.content, next.song, next.imageIds);
    next.updatedAt = Math.max(Date.now(), existing.updatedAt + 1);
    await db.entries.put(next);
    return next;
  });
}

/** 永久删除条目并连带清除关联图片 Blob（撤销超时后调用） */
export async function deleteEntryPermanent(id: string): Promise<void> {
  await db.transaction('rw', db.entries, db.images, async () => {
    const entry = await db.entries.get(id);
    if (!entry) return;
    const imageIds = new Set(entry.imageIds);
    const coverImageId = entry.song?.coverImageId;
    if (typeof coverImageId === 'string' && coverImageId) {
      imageIds.add(coverImageId);
    }
    if (imageIds.size > 0) await db.images.bulkDelete([...imageIds]);
    await db.entries.delete(id);
  });
}

export async function toggleEntryPin(id: string): Promise<JournalEntry> {
  return db.transaction('rw', db.entries, async () => {
    const entry = await db.entries.get(id);
    if (!entry) throw new Error(`记录不存在：${id}`);
    entry.pinned = !entry.pinned;
    await db.entries.put(entry);
    return entry;
  });
}

export async function getImageBlob(id: string): Promise<Blob | undefined> {
  return (await db.images.get(id))?.blob;
}

export interface SaveImageInput {
  blob: Blob;
  width: number;
  height: number;
  mimeType: string;
}

/** 写入一张已压缩图片，返回含 id 的完整记录（UI 上传/编辑用） */
export async function saveStoredImage(input: SaveImageInput): Promise<StoredImage> {
  const image: StoredImage = {
    id: crypto.randomUUID(),
    blob: input.blob,
    mimeType: input.mimeType,
    width: input.width,
    height: input.height,
    size: input.blob.size,
    createdAt: Date.now(),
  };
  await db.images.add(image);
  return image;
}

/** 批量清除图片 Blob（编辑时被移除的图片） */
export async function deleteImages(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.images.bulkDelete(ids);
}

export async function getStorageStats(): Promise<StorageStats> {
  const entryCount = await db.entries.count();
  const imageCount = await db.images.count();
  let imageBytes = 0;
  await db.images.each((image) => {
    imageBytes += image.size;
  });
  return { entryCount, imageCount, imageBytes };
}

/** 废纸篓：仅从 db.entries 移出条目，保留图片 Blob 以便展开查看或拖出恢复 */
export async function removeEntryOnly(id: string): Promise<void> {
  await db.entries.delete(id);
}

/** 废纸篓：原样把条目写回 db.entries（用于恢复） */
export async function restoreEntryRecord(entry: JournalEntry): Promise<void> {
  await db.entries.put(entry);
}

/**
 * 废纸篓清空：删除这些条目关联、但已不再被 db.entries 中任何条目引用的图片与封面 Blob。
 * 共享图片（仍被其它条目引用）会保留。
 */
export async function purgeEntryImages(entries: readonly JournalEntry[]): Promise<void> {
  if (entries.length === 0) return;
  await db.transaction('rw', db.entries, db.images, async () => {
    const candidates = new Set<string>();
    for (const entry of entries) {
      for (const imageId of entry.imageIds) {
        if (imageId) candidates.add(imageId);
      }
      const coverImageId = entry.song?.coverImageId;
      if (typeof coverImageId === 'string' && coverImageId) {
        candidates.add(coverImageId);
      }
    }
    if (candidates.size === 0) return;

    const stillReferenced = new Set<string>();
    await db.entries.each((entry) => {
      for (const imageId of entry.imageIds) {
        if (imageId) stillReferenced.add(imageId);
      }
      const coverImageId = entry.song?.coverImageId;
      if (typeof coverImageId === 'string' && coverImageId) {
        stillReferenced.add(coverImageId);
      }
    });

    const toDelete = [...candidates].filter((id) => !stillReferenced.has(id));
    if (toDelete.length > 0) await db.images.bulkDelete(toDelete);
  });
}
