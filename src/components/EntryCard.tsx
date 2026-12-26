import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Copy, MoreHorizontal, Pencil, Pin, Trash2 } from 'lucide-react';
import type { JournalEntry, MoodId } from '../types/journal';
import { MOOD_MAP } from '../types/journal';
import { formatCompactDateTime } from '../lib/date';
import { tokenizeContent } from '../lib/text';
import { useStoredImageUrl } from '../hooks/useObjectUrl';
import { SongPill } from './SongPill';

/** 正文渲染：保留换行，#标签可点击，http(s) 链接安全外链（spec §4.1.5） */
export function ContentBody({
  content,
  onTagClick,
  className = 'text-body text-primary',
}: {
  content: string;
  onTagClick?: (tag: string) => void;
  className?: string;
}) {
  const tokens = tokenizeContent(content);
  if (tokens.length === 0) return null;
  return (
    <p className={`whitespace-pre-wrap break-words ${className}`}>
      {tokens.map((token, index) => {
        if (token.type === 'link') {
          return (
            <a
              key={index}
              href={token.href}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-hairline underline-offset-2 transition-colors hover:decoration-current"
            >
              {token.value}
            </a>
          );
        }
        if (token.type === 'tag') {
          return onTagClick ? (
            <button
              key={index}
              type="button"
              onClick={() => onTagClick(token.value)}
              className="text-secondary transition-colors hover:text-primary hover:underline hover:underline-offset-2"
            >
              #{token.value}
            </button>
          ) : (
            <span key={index} className="text-secondary">
              #{token.value}
            </span>
          );
        }
        return <span key={index}>{token.value}</span>;
      })}
    </p>
  );
}

function Thumbnail({
  imageId,
  alt,
  className,
}: {
  imageId: string;
  alt: string;
  className?: string;
}) {
  const url = useStoredImageUrl(imageId);
  if (!url) {
    return <div className={`animate-pulse bg-subtle ${className ?? ''}`} aria-hidden />;
  }
  return (
    <img
      src={url}
      alt={alt}
      loading="lazy"
      className={`transition-transform duration-200 ease-soft group-hover/photo:scale-[1.02] ${className ?? ''}`}
    />
  );
}

/** 照片区：1 张 4/3 相纸比例，2–4 张 2×2 等距圆角网格；点击打开灯箱 */
export function PhotoGrid({
  imageIds,
  onOpen,
  flush,
}: {
  imageIds: string[];
  onOpen?: (index: number) => void;
  /** true = 置顶于相纸框内，不带顶部间距（照片卡用） */
  flush?: boolean;
}) {
  if (imageIds.length === 0) return null;
  const renderPhoto = (imageId: string, index: number, single: boolean): ReactNode => {
    const img = (
      <Thumbnail
        imageId={imageId}
        alt={`印记图片 ${index + 1}`}
        className={single ? 'aspect-[4/3] w-full object-cover' : 'aspect-square w-full object-cover'}
      />
    );
    if (!onOpen) {
      return <div key={imageId} className="overflow-hidden rounded-xl border border-hairline">{img}</div>;
    }
    return (
      <button
        key={imageId}
        type="button"
        onClick={() => onOpen(index)}
        aria-label={`查看图片 ${index + 1} / ${imageIds.length}`}
        className="group/photo block w-full overflow-hidden rounded-xl border border-hairline transition-transform duration-150 ease-soft active:scale-[0.97]"
      >
        {img}
      </button>
    );
  };
  const spacing = flush ? '' : 'mt-3';
  if (imageIds.length === 1) {
    return <div className={spacing}>{renderPhoto(imageIds[0], 0, true)}</div>;
  }
  return (
    <div className={`${spacing} grid grid-cols-2 gap-2`}>
      {imageIds.map((imageId, index) => renderPhoto(imageId, index, false))}
    </div>
  );
}

export interface EntryCardProps {
  entry: JournalEntry;
  /** hero = 堆叠前卡；spread = 平铺照片卡；back = 堆叠背卡（纸面由外层提供） */
  tone: EntryCardTone;
  pulse?: boolean;
  /** 正在大黑胶舞台放大展示：原小卡隐身占位，避免背后出现“重影副本” */
  hiddenForStage?: boolean;
  /** 点击卡片小黑胶：打开「左大黑胶 + 右便签」沉浸舞台 */
  onOpenStage: (entry: JournalEntry) => void;
  onTogglePin: (entry: JournalEntry) => void;
  onEdit: (entry: JournalEntry) => void;
  onDelete: (entry: JournalEntry) => void;
  onCopy: (entry: JournalEntry) => void;
  onMoodClick: (mood: MoodId) => void;
  onTagClick: (tag: string) => void;
  onOpenImages: (imageIds: string[], index: number) => void;
}

export type EntryCardTone = 'hero' | 'back' | 'spread';

const TONE_CLASS: Record<EntryCardTone, string> = {
  hero: 'min-h-[340px] border-hairline bg-surface shadow-warm-lg',
  spread: 'min-h-[260px] border-hairline bg-surface shadow-warm-sm',
  back: 'h-full border-transparent bg-transparent',
};

/** 拍立得相纸卡：照片置顶 → 元信息行 → 正文 → 底部 SongPill（spec §1） */
export function EntryCard({
  entry,
  tone,
  pulse,
  hiddenForStage,
  onOpenStage,
  onTogglePin,
  onEdit,
  onDelete,
  onCopy,
  onMoodClick,
  onTagClick,
  onOpenImages,
}: EntryCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [menuOpen]);

  const moodId = entry.mood;
  const mood = moodId ? MOOD_MAP[moodId] : undefined;

  return (
    <article
      id={`entry-${entry.id}`}
      aria-hidden={hiddenForStage || undefined}
      className={`flex scroll-mt-24 flex-col justify-between rounded-[20px] border p-4 pb-5 sm:p-5 sm:pb-6 ${TONE_CLASS[tone]} ${tone !== 'back' ? 'paper-card' : ''} ${pulse ? 'day-pulse' : ''} ${hiddenForStage ? 'pointer-events-none opacity-0' : ''}`}
    >
      <div>
        <PhotoGrid
          imageIds={entry.imageIds}
          flush
          onOpen={(index) => onOpenImages(entry.imageIds, index)}
        />

        <div className={`flex items-center gap-2.5 ${entry.imageIds.length > 0 ? 'pt-3' : ''}`}>
          <span className="text-meta tabular-nums text-muted">
            {formatCompactDateTime(entry.createdAt)}
          </span>
          {mood && (
            <button
              type="button"
              onClick={() => onMoodClick(mood.id)}
              aria-label={`筛选心情：${mood.label}`}
              className="flex items-center gap-1.5 text-meta text-secondary transition duration-150 ease-soft hover:text-primary active:scale-[0.97]"
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: mood.color }} />
              {mood.label}
            </button>
          )}
          <div className="ml-auto flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => onTogglePin(entry)}
              aria-pressed={entry.pinned}
              aria-label={entry.pinned ? '取消置顶' : '置顶这条印记'}
              className={`rounded-full p-1.5 transition duration-150 ease-soft active:scale-[0.97] ${
                entry.pinned ? 'text-primary' : 'text-muted hover:bg-subtle hover:text-secondary'
              }`}
            >
              <Pin
                size={14}
                className={entry.pinned ? 'pin-pop' : ''}
                fill={entry.pinned ? 'currentColor' : 'none'}
              />
            </button>
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((open) => !open)}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label="更多操作"
                className="rounded-full p-1.5 text-muted transition duration-150 ease-soft hover:bg-subtle hover:text-secondary active:scale-[0.97]"
              >
                <MoreHorizontal size={15} />
              </button>
              {menuOpen && (
                <div
                  role="menu"
                  aria-label="印记操作"
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      setMenuOpen(false);
                    }
                  }}
                  className="modal-enter absolute right-0 top-full z-30 mt-1.5 w-36 rounded-xl border border-hairline bg-surface p-1 shadow-lg"
                >
                  {(
                    [
                      { icon: Pencil, label: '编辑', action: () => onEdit(entry) },
                      { icon: Copy, label: '复制文本', action: () => onCopy(entry) },
                      { icon: Trash2, label: '删除', action: () => onDelete(entry) },
                    ] as const
                  ).map(({ icon: Icon, label, action }) => (
                    <button
                      key={label}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        action();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-ui text-secondary transition duration-150 ease-soft hover:bg-subtle hover:text-primary active:scale-[0.97]"
                    >
                      <Icon size={13.5} />
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {entry.content.trim() && (
          <div className="pt-2.5" data-note-id={entry.id}>
            <ContentBody content={entry.content} onTagClick={onTagClick} />
          </div>
        )}
      </div>

      {entry.song && (
        <SongPill
          song={entry.song}
          entryId={entry.id}
          onOpenStage={() => onOpenStage(entry)}
        />
      )}
    </article>
  );
}
