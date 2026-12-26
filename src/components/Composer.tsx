import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react';
import { ImagePlus, X } from 'lucide-react';
import type { JournalEntry, MoodId, SongAttachment } from '../types/journal';
import { MOOD_MAP } from '../types/journal';
import { compressImageFile, isSupportedImageFile, MAX_IMAGES_PER_ENTRY } from '../lib/image';
import { createEntry, deleteImages, getImageBlob, saveStoredImage, updateEntry } from '../lib/db';
import {
  cacheCoverBlob,
  detectMusicSharePaste,
  extractTextSongCandidate,
  resolveTextSong,
} from '../lib/song';
import { useObjectUrl } from '../hooks/useObjectUrl';
import { DailyMoodBar } from './DailyMoodBar';

export interface ComposerHandle {
  focus: () => void;
  openTray: (tray: 'song' | 'images') => void;
  /** 全窗口拖入图片时由 App 直接挂载 */
  addImages: (files: Iterable<File>) => void;
}

interface PendingImage {
  key: string;
  /** 已存在于 images 表（编辑模式保留的图片） */
  imageId?: string;
  blob: Blob;
  width: number;
  height: number;
  mimeType: string;
}

interface ComposerProps {
  /** 传入则为编辑模式：保留原创建时间，保存写 updatedAt */
  entry?: JournalEntry;
  /** card = 页面顶部记录框；plain = 弹层内复用 */
  variant?: 'card' | 'plain';
  autoFocus?: boolean;
  onSaved: (entry: JournalEntry) => void;
  onCancel?: () => void;
}

function PendingThumb({ item, onRemove }: { item: PendingImage; onRemove: () => void }) {
  const url = useObjectUrl(item.blob);
  return (
    <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-hairline">
      {url && <img src={url} alt="" className="h-full w-full object-cover" />}
      <button
        type="button"
        onClick={onRemove}
        aria-label="移除这张图片"
        className="absolute right-0.5 top-0.5 rounded-full bg-black/55 p-0.5 text-white transition-colors hover:bg-black/80"
      >
        <X size={12} />
      </button>
    </div>
  );
}

/** 微缩牛皮纸封套：有封面呈现真实专辑图（暖柔光），无封面/加载失败回退 B 压纹 */
function MiniSleeve({ coverUrl, size }: { coverUrl?: string; size: number }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [coverUrl]);
  const showCover = Boolean(coverUrl) && !failed;
  return (
    <span
      aria-hidden
      className={`vinyl-sleeve relative block shrink-0 overflow-hidden rounded-[5px] ${
        showCover ? 'vinyl-sleeve-cover' : ''
      }`}
      style={{ width: size, height: size }}
    >
      {showCover ? (
        <img
          src={coverUrl}
          alt=""
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span className="vinyl-sleeve-b font-serif">B</span>
      )}
    </span>
  );
}

const TRIGGER_BASE = 'rounded-full p-2 text-meta transition-colors duration-200';

/** 正文停手 0.7s 后自动识歌（Side B spec §4） */
const AUTO_SONG_DEBOUNCE_MS = 700;
/** 提交时等待在线识歌的上限，超时退回同步离线兜底 */
const COMMIT_SONG_RESOLVE_TIMEOUT_MS = 1500;

const PASTE_URL_RE = /https?:\/\/[^\s<>"'()[\]{}（）【】《》]+/g;

/** L1 分享粘贴清理：剔除杂乱链接与 @ 噪音，保留手写正文与《》原字 */
function cleanSharePaste(text: string): string {
  return text
    .replace(PASTE_URL_RE, ' ')
    .replace(/[（(]\s*@[^()（）]*[)）]/g, ' ')
    .replace(/@[A-Za-z0-9_一-鿿]+/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^[ \t]+|[ \t]+$/g, '')
    .trim();
}

function songKey(song: SongAttachment): string {
  return `${song.title}\u0000${song.artist ?? ''}\u0000${song.url ?? ''}`;
}

/** 快速记录框：零按钮正文自动识歌 + 图片，左缘色条为“这一条”选心情（Side B spec §4） */
export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(
  { entry, variant = 'card', autoFocus, onSaved, onCancel },
  ref,
) {
  const [content, setContent] = useState(entry?.content ?? '');
  /** 当前正在编辑/新建条目的心情（逐条选择，保存新建后自动清空） */
  const [mood, setMood] = useState<MoodId | undefined>(entry?.mood);
  /** 当前挂载的歌：L1 粘贴 / 正文自动识别命中后浮出微缩黑胶预览条 */
  const [song, setSong] = useState<SongAttachment | null>(entry?.song ?? null);
  /** iTunes 前 3 候选：点预览条封面在其间静默切版本 */
  const [alternatives, setAlternatives] = useState<SongAttachment[]>([]);
  /** 点过 × 忽略：本条不再自动弹识别（保存时持久化 songDismissed） */
  const [songDismissed, setSongDismissed] = useState(Boolean(entry?.songDismissed));
  const [images, setImages] = useState<PendingImage[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const resolveAbortRef = useRef<AbortController | null>(null);
  const songRef = useRef(song);
  useEffect(() => {
    songRef.current = song;
  }, [song]);
  const imagesRef = useRef(images);
  useEffect(() => {
    imagesRef.current = images;
  }, [images]);

  // 编辑模式：加载已存图片用于预览（卸载/换条目时丢弃过期结果）
  useEffect(() => {
    if (!entry || entry.imageIds.length === 0) return;
    let cancelled = false;
    void Promise.all(
      entry.imageIds.map(async (imageId): Promise<PendingImage | null> => {
        const blob = await getImageBlob(imageId);
        return blob
          ? { key: imageId, imageId, blob, width: 0, height: 0, mimeType: blob.type }
          : null;
      }),
    ).then((items) => {
      if (!cancelled) setImages(items.filter((item): item is PendingImage => item !== null));
    });
    return () => {
      cancelled = true;
    };
  }, [entry]);

  // 自适应高度
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(el.scrollHeight, 50)}px`;
  }, [content]);

  useEffect(() => {
    if (autoFocus) textareaRef.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  // 新建模式清空正文：清掉自动识别的歌并恢复可再次自动识别
  useEffect(() => {
    if (entry || content.trim()) return;
    resolveAbortRef.current?.abort();
    setSong(null);
    setAlternatives([]);
    setSongDismissed(false);
  }, [content, entry]);

  /** 正文停手 0.7s 自动识歌：已有未移除的歌或点过 × 则跳过；AbortController 丢弃过期结果 */
  useEffect(() => {
    if (songDismissed || song || !content.trim()) return;
    const controller = new AbortController();
    resolveAbortRef.current = controller;
    const timer = window.setTimeout(() => {
      void resolveTextSong(content, controller.signal).then((resolved) => {
        if (controller.signal.aborted || !resolved) return;
        setSong(resolved.song);
        setAlternatives(resolved.alternatives.slice(0, 3));
      });
    }, AUTO_SONG_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [content, song, songDismissed]);

  // 卸载时中止仍在途的识歌请求
  useEffect(
    () => () => {
      resolveAbortRef.current?.abort();
    },
    [],
  );

  const addFiles = useCallback(async (files: Iterable<File>) => {
    const supported = [...files].filter(isSupportedImageFile);
    if (supported.length === 0) return;
    const remaining = MAX_IMAGES_PER_ENTRY - imagesRef.current.length;
    if (remaining <= 0) {
      setError(`单条最多 ${MAX_IMAGES_PER_ENTRY} 张图片`);
      return;
    }
    if (supported.length > remaining) setError(`单条最多 ${MAX_IMAGES_PER_ENTRY} 张图片`);
    else setError(null);
    const batch = supported.slice(0, remaining);
    const results = await Promise.all(
      batch.map(async (file): Promise<PendingImage | null> => {
        try {
          const compressed = await compressImageFile(file);
          return { key: crypto.randomUUID(), ...compressed };
        } catch {
          return null;
        }
      }),
    );
    const ok = results.filter((item): item is PendingImage => item !== null);
    if (ok.length < batch.length) setError('部分图片处理失败，已跳过');
    setImages((prev) => [...prev, ...ok].slice(0, MAX_IMAGES_PER_ENTRY));
  }, []);

  /** × 忽略：移除预览条并记住 songDismissed（再编辑不重弹） */
  const dismissSong = useCallback((): void => {
    resolveAbortRef.current?.abort();
    setSong(null);
    setAlternatives([]);
    setSongDismissed(true);
  }, []);

  /** 点预览条封面：在前 3 个 iTunes 候选间静默循环切版本 */
  const cycleVersion = useCallback((): void => {
    const current = songRef.current;
    if (!current || alternatives.length < 2) return;
    const index = alternatives.findIndex((item) => songKey(item) === songKey(current));
    setSong(alternatives[(index + 1) % alternatives.length]);
  }, [alternatives]);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => textareaRef.current?.focus(),
      openTray: (tray) => {
        if (tray === 'images') fileInputRef.current?.click();
        textareaRef.current?.focus();
      },
      addImages: (files) => {
        void addFiles(files);
      },
    }),
    [addFiles],
  );

  /** 把清理后的分享文案插入光标处（保留手写正文与《》） */
  const insertCleanedPaste = (cleaned: string): void => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? content.length;
    const end = el?.selectionEnd ?? content.length;
    const next = content.slice(0, start) + cleaned + content.slice(end);
    setContent(next);
    window.requestAnimationFrame(() => {
      if (!el) return;
      const caret = start + cleaned.length;
      el.setSelectionRange(caret, caret);
    });
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>): void => {
    const files = [...event.clipboardData.items]
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => file !== null);
    if (files.length > 0) {
      event.preventDefault();
      void addFiles(files);
      return;
    }
    // L1 分享粘贴必认：立即挂预览条 + 清噪音链接，随后在线补全封面/试听/候选
    const pasted = event.clipboardData.getData('text/plain');
    const detected = detectMusicSharePaste(pasted);
    if (!detected) return;
    event.preventDefault();
    resolveAbortRef.current?.abort();
    insertCleanedPaste(cleanSharePaste(pasted));
    setSong(detected);
    setAlternatives([]);
    setSongDismissed(false);
    const controller = new AbortController();
    resolveAbortRef.current = controller;
    void resolveTextSong(pasted, controller.signal).then((resolved) => {
      if (controller.signal.aborted || !resolved) return;
      const current = songRef.current;
      if (!current || current.title !== detected.title) return;
      setSong(resolved.song);
      setAlternatives(resolved.alternatives.slice(0, 3));
    });
  };

  const canSave = Boolean(content.trim() || song || images.length > 0) && !busy;

  const commit = async (): Promise<void> => {
    if (!canSave) return;
    setBusy(true);
    setError(null);
    resolveAbortRef.current?.abort();
    let newlySavedIds: string[] = [];
    try {
      // 保存兜底：防抖尚未跑完仍等待在线识歌（1500ms 超时），失败/超时退回同步离线识别
      let songToSave: SongAttachment | null = song;
      if (!songToSave && !songDismissed && content.trim()) {
        const controller = new AbortController();
        resolveAbortRef.current = controller;
        let timeoutId: number | undefined;
        const timeoutPromise = new Promise<null>((resolve) => {
          timeoutId = window.setTimeout(() => {
            controller.abort();
            resolve(null);
          }, COMMIT_SONG_RESOLVE_TIMEOUT_MS);
        });
        let resolved: Awaited<ReturnType<typeof resolveTextSong>> = null;
        try {
          resolved = await Promise.race([
            resolveTextSong(content, controller.signal).catch(() => null),
            timeoutPromise,
          ]);
        } finally {
          if (timeoutId !== undefined) window.clearTimeout(timeoutId);
        }
        if (resolved) {
          songToSave = resolved.song;
        } else {
          const candidate = extractTextSongCandidate(content);
          if (candidate && (candidate.layer !== 'L3' || candidate.quoted)) {
            const fallback: SongAttachment = { title: candidate.title };
            if (candidate.artist) fallback.artist = candidate.artist;
            if (candidate.url) fallback.url = candidate.url;
            songToSave = fallback;
          }
        }
      }
      // 尽力把封面缓存为 IndexedDB Blob（离线可用），失败静默
      if (songToSave?.coverUrl && !songToSave.coverImageId) {
        const coverImageId = await cacheCoverBlob(songToSave.coverUrl);
        if (coverImageId) songToSave = { ...songToSave, coverImageId };
      }

      const newItems = images.filter((item) => !item.imageId);
      const saved = await Promise.all(
        newItems.map((item) =>
          saveStoredImage({
            blob: item.blob,
            width: item.width,
            height: item.height,
            mimeType: item.mimeType,
          }),
        ),
      );
      newlySavedIds = saved.map((image) => image.id);
      const idByKey = new Map(newItems.map((item, index) => [item.key, saved[index].id]));
      const imageIds = images.map((item) => item.imageId ?? idByKey.get(item.key) ?? '');

      let result: JournalEntry;
      if (entry) {
        result = await updateEntry(entry.id, {
          content,
          mood: mood ?? null,
          song: songToSave ?? null,
          songDismissed,
          imageIds,
        });
        await deleteImages(entry.imageIds.filter((id) => !imageIds.includes(id)));
      } else {
        result = await createEntry({
          content,
          mood,
          song: songToSave ?? undefined,
          songDismissed: songDismissed || undefined,
          imageIds,
        });
        setContent('');
        setMood(undefined);
        setSong(null);
        setAlternatives([]);
        setSongDismissed(false);
        setImages([]);
      }
      onSaved(result);
    } catch (err) {
      // 保存失败时清掉本次刚写入的图片，避免孤儿 Blob
      if (newlySavedIds.length > 0) void deleteImages(newlySavedIds);
      setError(err instanceof Error ? err.message : '保存失败，请重试');
    } finally {
      setBusy(false);
    }
  };

  const onTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void commit();
    }
  };

  const moodColor = mood ? MOOD_MAP[mood].color : undefined;
  const wrapperClass =
    variant === 'card'
      ? 'composer-card mx-auto w-full max-w-[440px] rounded-2xl border border-hairline bg-composer p-5 pl-9 focus-within:-translate-y-px focus-within:border-edge-focus focus-within:bg-surface focus-within:shadow-warm sm:p-6 sm:pl-10'
      : `composer-card ${entry ? 'pl-8' : ''}`;

  return (
    <section
      aria-label={entry ? '编辑印记' : '快速记录'}
      className={wrapperClass}
      data-mood={mood ? 'true' : undefined}
      style={moodColor ? ({ '--mood-color': moodColor } as CSSProperties) : undefined}
    >
      {(variant === 'card' || entry) && (
        <DailyMoodBar
          mood={mood}
          onChange={(next) => setMood(next ?? undefined)}
          popoverInside={variant === 'plain'}
        />
      )}
      <textarea
        ref={textareaRef}
        value={content}
        onChange={(event) => setContent(event.target.value)}
        onPaste={onPaste}
        onKeyDown={onTextareaKeyDown}
        placeholder="随便写点，放进 B 面"
        aria-label="印记正文"
        rows={2}
        className="block w-full resize-none bg-transparent text-body text-primary outline-none placeholder:text-muted"
      />

      {/* 自动识歌预览条：柔和浮出；封面点击在前 3 版本间静默切换，× 忽略并记住 */}
      {song && (
        <div className="fade-in pt-3">
          <div className="inline-flex max-w-full items-center gap-2 rounded-full border border-hairline bg-subtle/70 py-1 pl-1 pr-1.5">
            <button
              type="button"
              onClick={cycleVersion}
              disabled={alternatives.length < 2}
              aria-label={alternatives.length > 1 ? '切换这首歌的版本' : '专辑封面'}
              className="shrink-0 rounded-[5px] transition-transform duration-150 ease-soft enabled:active:scale-[0.95] disabled:cursor-default"
            >
              <MiniSleeve coverUrl={song.coverUrl} size={22} />
            </button>
            <span className="min-w-0 truncate text-ui text-primary">
              {song.title}
              {song.artist ? ` · ${song.artist}` : ''}
            </span>
            <button
              type="button"
              onClick={dismissSong}
              aria-label="忽略这首歌"
              className="shrink-0 rounded-full p-0.5 text-muted transition-colors duration-150 hover:bg-subtle hover:text-primary active:scale-[0.97]"
            >
              <X size={12} />
            </button>
          </div>
        </div>
      )}

      {/* 图片预览 */}
      {images.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-3">
          {images.map((item) => (
            <PendingThumb
              key={item.key}
              item={item}
              onRemove={() => setImages((prev) => prev.filter((i) => i.key !== item.key))}
            />
          ))}
        </div>
      )}

      {error && (
        <p role="alert" className="pt-2 text-meta text-danger">
          {error}
        </p>
      )}

      <div className="flex items-center gap-1 pt-3">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          aria-label={images.length > 0 ? `添加图片，已选 ${images.length} 张` : '添加图片'}
          className={`${TRIGGER_BASE} ${
            images.length > 0
              ? 'bg-subtle text-primary'
              : 'text-secondary hover:bg-subtle hover:text-primary'
          }`}
        >
          <ImagePlus size={14} />
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(event) => {
            if (event.target.files) void addFiles(event.target.files);
            event.target.value = '';
          }}
        />
        <div className="ml-auto flex items-center gap-2">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="rounded-full px-3 py-1.5 text-ui text-secondary transition-colors hover:text-primary"
            >
              取消
            </button>
          )}
          <button
            type="button"
            onClick={() => void commit()}
            disabled={!canSave}
            className="rounded-full bg-accent px-4 py-1.5 text-ui font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {busy ? '保存中…' : entry ? '保存' : '记下'}
          </button>
        </div>
      </div>
    </section>
  );
});
