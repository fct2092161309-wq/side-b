export type MoodId = 'calm' | 'bright' | 'tender' | 'reflective' | 'weary' | 'blue';

export interface MoodMeta {
  id: MoodId;
  label: string;
  color: string;
}

/** 六种莫兰迪心情，顺序即 UI 展示顺序（spec §4.1） */
export const MOODS: readonly MoodMeta[] = [
  { id: 'calm', label: '平静', color: '#7C9082' },
  { id: 'bright', label: '开心', color: '#C89B54' },
  { id: 'tender', label: '治愈', color: '#B88482' },
  { id: 'reflective', label: '思绪', color: '#6E8299' },
  { id: 'weary', label: '疲惫', color: '#9A8E85' },
  { id: 'blue', label: '低落', color: '#7A7D9C' },
] as const;

export const MOOD_MAP: Record<MoodId, MoodMeta> = Object.fromEntries(
  MOODS.map((m) => [m.id, m]),
) as Record<MoodId, MoodMeta>;

export interface SongAttachment {
  title: string;
  artist?: string;
  url?: string;
  coverUrl?: string;
  /** 经 normalizeExternalUrl 清洗的 30s 试听流 */
  previewUrl?: string;
  /** 缓存到 IndexedDB images 表的离线封面 ID */
  coverImageId?: string;
}

export interface JournalEntry {
  id: string;
  content: string;
  mood?: MoodId;
  song?: SongAttachment;
  /** 用户点过 × 忽略自动识歌，再编辑不重复弹 */
  songDismissed?: boolean;
  imageIds: string[];
  tags: string[];
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface StoredImage {
  id: string;
  blob: Blob;
  mimeType: string;
  width: number;
  height: number;
  size: number;
  createdAt: number;
}

/** 每日心情（1 mood per day）：心情属于整天而非单条记录 */
export interface DailyMoodRecord {
  dayKey: string;
  mood: MoodId;
  updatedAt: number;
}

/** 筛选条单选互斥（spec §4.1），与搜索词 AND 组合 */
export type FilterState =
  | { kind: 'all' }
  | { kind: 'songs' }
  | { kind: 'images' }
  | { kind: 'mood'; mood: MoodId }
  | { kind: 'tag'; tag: string };

/** 照片堆叠（默认）/ 双击全部展开的桌面平铺 */
export type ViewMode = 'stack' | 'spread';

export interface BackupImage {
  id: string;
  mimeType: string;
  width: number;
  height: number;
  dataUrl: string;
}

export interface BackupPayload {
  version: 1;
  exportedAt: number;
  entries: JournalEntry[];
  images: BackupImage[];
  /** v1 可选扩展：每日心情；旧备份无此字段，导入时视为空 */
  dailyMoods?: DailyMoodRecord[];
}

export interface ImportResult {
  addedEntries: number;
  skippedEntries: number;
  addedImages: number;
  skippedImages: number;
}

export interface DayMoodDot {
  day: number;
  dayKey: string;
  count: number;
  mood?: MoodId;
  /** null = 当日无记录；有记录但均未选心情时为温暖墨灰 */
  color: string | null;
  isToday: boolean;
}
