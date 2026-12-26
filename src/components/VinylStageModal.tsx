import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { JournalEntry } from '../types/journal';
import { MOOD_MAP } from '../types/journal';
import { normalizeExternalUrl } from '../lib/text';
import { formatCompactDateTime } from '../lib/date';
import { audioPlayer } from '../lib/audio';
import { useStoredImageUrl } from '../hooks/useObjectUrl';
import { ContentBody } from './EntryCard';
import { usePlaybackPhase, useVinylSpinDown } from './SongPill';

interface VinylStageModalProps {
  entry: JournalEntry;
  onClose: () => void;
  /** 双击便签：收回舞台并直接打开原卡编辑 */
  onEdit: (entry: JournalEntry) => void;
  onOpenImages: (imageIds: string[], index: number) => void;
}

const ENTER_MS = 460;
const NOTE_LAG_MS = 45;
const EXIT_MS = 320;
const REDUCED_MS = 150;
const ENTER_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const EXIT_EASE = 'cubic-bezier(0.4, 0, 0.2, 1)';
const SHRINK_THRESHOLD_PX = 24;
const SHRINK_BAR_PX = 64;

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isMobile(): boolean {
  return window.matchMedia('(max-width: 767px)').matches;
}

function sourceRect(selector: string): DOMRect | null {
  const el = document.querySelector<HTMLElement>(selector);
  return el ? el.getBoundingClientRect() : null;
}

/** 计算原卡片的中心锚点：让左黑胶与右便签从同一张卡片中心向左右双开分离、退场向中间合回 */
function originPoint(vinylSel: string, noteSel: string): { cx: number; cy: number } {
  const vinylEl = document.querySelector<HTMLElement>(vinylSel);
  const cardEl = vinylEl?.closest<HTMLElement>('article');
  const rect = cardEl?.getBoundingClientRect() ?? sourceRect(noteSel) ?? sourceRect(vinylSel);
  if (rect && rect.width > 0 && rect.height > 0) {
    return { cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
  }
  return { cx: window.innerWidth / 2, cy: window.innerHeight / 2 };
}

/** 构造以自身中心为原点的等比位移+缩放（避免非等比压扁变形） */
function gatefoldTransform(
  el: HTMLElement,
  origin: { cx: number; cy: number },
  scale: number,
  extraX = 0,
): string {
  const rect = el.getBoundingClientRect();
  const dx = origin.cx - (rect.left + rect.width / 2) + extraX;
  const dy = origin.cy - (rect.top + rect.height / 2);
  return `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scale})`;
}

/** 便签上的小相纸（最多 1 张，+1.5°，点击看灯箱） */
function StagePhoto({ imageId }: { imageId: string }) {
  const url = useStoredImageUrl(imageId);
  if (!url) return <span className="block aspect-[4/3] w-full animate-pulse bg-subtle" aria-hidden />;
  return <img src={url} alt="印记图片" loading="lazy" className="block aspect-[4/3] w-full object-cover" />;
}

/**
 * 「左大黑胶 + 右便签纸」沉浸听歌舞台（Side B spec §4）：
 * - FLIP 共享元素进退场：卡片小黑胶 [data-vinyl-id] / 正文 [data-note-id] 飞入，
 *   便签晚黑胶 80ms；退场原路收回；减弱动效改 150ms 淡入淡出；
 * - 黑胶 clamp(200px, min(27vw, 44vh), 340px)，从封套向右滑出 64% 朝向便签；
 *   圆心标裁自封面（离线 coverImageId 优先）+ 2% 针孔，固定不转的 conic 高光；
 * - 3px 暖铜唱臂：playing 落盘，其余抬起；stopping 1.2s 减速停稳；
 * - 棉纸便签 -0.6° 微倾 + 顶缘心情色条 + 右下微翘阴影，双击进编辑；
 * - 移动端黑胶在上 ~38vh，下滚收缩为 ~64px 顶条，仅 scrollTop===0 可轻下拖关闭。
 */
export function VinylStageModal({ entry, onClose, onEdit, onOpenImages }: VinylStageModalProps) {
  const song = entry.song;
  const phase = usePlaybackPhase(entry.id);
  const [closing, setClosing] = useState(false);
  const [shrunk, setShrunk] = useState(false);
  const [coverFailed, setCoverFailed] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null);
  const layoutRef = useRef<HTMLDivElement>(null);
  const turntableRef = useRef<HTMLDivElement>(null);
  const vinylRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  const rotorRef = useRef<HTMLSpanElement>(null);
  const closingRef = useRef(false);
  const dragMovedRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);
  const enterCleanupRef = useRef<number | null>(null);
  const groupNaturalHRef = useRef(0);

  useVinylSpinDown(rotorRef, phase);

  const offlineCover = useStoredImageUrl(song?.coverImageId);
  const cover = offlineCover ?? normalizeExternalUrl(song?.coverUrl);
  useEffect(() => setCoverFailed(false), [cover]);
  const showCover = Boolean(cover) && !coverFailed;
  const href = normalizeExternalUrl(song?.url);
  const previewUrl = normalizeExternalUrl(song?.previewUrl);
  const playable = Boolean(previewUrl) && navigator.onLine !== false;
  const engaged = phase === 'spinning_up' || phase === 'playing';
  const mood = entry.mood ? MOOD_MAP[entry.mood] : undefined;
  const vinylIdSelector = `[data-vinyl-id="${CSS.escape(entry.id)}"]`;
  const noteIdSelector = `[data-note-id="${CSS.escape(entry.id)}"]`;

  /* ---------- 退场：两半向原卡片中心等比合拢收回（减弱动效 150ms 淡出） ---------- */
  const requestClose = useCallback((): void => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    const reduced = prefersReducedMotion();
    const duration = reduced ? REDUCED_MS : EXIT_MS;
    const origin = originPoint(vinylIdSelector, noteIdSelector);
    const foldIn = (el: HTMLElement | null, scale: number, extraX: number): void => {
      if (!el) return;
      el.style.transformOrigin = 'center center';
      el.style.transition = `transform ${duration}ms ${EXIT_EASE}, opacity ${duration}ms ${EXIT_EASE}`;
      if (reduced) {
        el.style.opacity = '0';
      } else {
        el.style.transform = gatefoldTransform(el, origin, scale, extraX);
        el.style.opacity = '0';
      }
    };
    const mobile = isMobile();
    // 桌面：左黑胶向右合回中心，右便签向左合回中心；移动：上下向中心合回
    foldIn(vinylRef.current, 0.38, mobile ? 0 : 12);
    foldIn(noteRef.current, 0.56, mobile ? 0 : -12);
    closeTimerRef.current = window.setTimeout(onClose, duration + 40);
  }, [onClose, vinylIdSelector, noteIdSelector]);

  /* ---------- 进场：从原卡片中心双开——唱片向左放大滑展，便签向右放大滑展 ---------- */
  useLayoutEffect(() => {
    const vinyl = vinylRef.current;
    const note = noteRef.current;
    const disc = vinyl?.querySelector<HTMLElement>('.stage-disc') ?? null;
    if (!vinyl || !note) return;
    const targets = [vinyl, note];
    if (prefersReducedMotion()) {
      targets.forEach((el) => {
        el.style.opacity = '0';
      });
      void rootRef.current?.offsetWidth;
      targets.forEach((el) => {
        el.style.transition = `opacity ${REDUCED_MS}ms ease-out`;
        el.style.opacity = '';
      });
      enterCleanupRef.current = window.setTimeout(() => {
        targets.forEach((el) => {
          el.style.transition = '';
        });
      }, REDUCED_MS + 40);
      return;
    }
    const origin = originPoint(vinylIdSelector, noteIdSelector);
    const mobile = isMobile();
    // 初始聚在原卡中心：桌面左黑胶偏右起飞（向左放大滑出），右便签偏左起飞（向右放大展开）
    vinyl.style.transition = 'none';
    vinyl.style.transformOrigin = 'center center';
    vinyl.style.transform = gatefoldTransform(vinyl, origin, 0.38, mobile ? 0 : 16);
    vinyl.style.opacity = '0.25';

    note.style.transition = 'none';
    note.style.transformOrigin = 'center center';
    note.style.transform = gatefoldTransform(note, origin, 0.56, mobile ? 0 : -16);
    note.style.opacity = '0.15';

    if (disc) {
      disc.style.transition = 'none';
      disc.style.transform = 'translateX(-54%)';
    }

    void rootRef.current?.offsetWidth; // 强制重排，提交起始帧

    vinyl.style.transition = `transform ${ENTER_MS}ms ${ENTER_EASE}, opacity ${Math.round(ENTER_MS * 0.65)}ms ease-out`;
    vinyl.style.transform = '';
    vinyl.style.opacity = '';
    vinyl.style.willChange = 'transform, opacity';

    note.style.transition = `transform ${ENTER_MS}ms ${ENTER_EASE} ${NOTE_LAG_MS}ms, opacity ${Math.round(ENTER_MS * 0.7)}ms ease-out ${NOTE_LAG_MS}ms`;
    note.style.transform = '';
    note.style.opacity = '';
    note.style.willChange = 'transform, opacity';

    if (disc) {
      disc.style.transition = `transform ${ENTER_MS + 80}ms ${ENTER_EASE} 90ms`;
      disc.style.transform = '';
    }

    enterCleanupRef.current = window.setTimeout(() => {
      enterCleanupRef.current = null;
      targets.forEach((el) => {
        el.style.transition = '';
        el.style.transformOrigin = '';
        el.style.willChange = '';
      });
      if (disc) disc.style.transition = '';
    }, ENTER_MS + NOTE_LAG_MS + 140);
    // 仅在舞台挂载时执行一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- Esc / 焦点 / 背景滚动锁定 ---------- */
  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    rootRef.current?.focus({ preventScroll: true });
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      // 灯箱盖在舞台之上时，Esc 交给灯箱处理
      if (document.querySelector('[role="dialog"][aria-label^="图片预览"]')) return;
      if (!event.defaultPrevented) {
        event.preventDefault();
        requestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus({ preventScroll: true });
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
      if (enterCleanupRef.current !== null) window.clearTimeout(enterCleanupRef.current);
    };
  }, [requestClose]);

  /* ---------- 移动端收缩：量取黑胶自然高度供 ~64px 顶条缩放 ---------- */
  useEffect(() => {
    const measure = (): void => {
      const group = vinylRef.current;
      if (group) groupNaturalHRef.current = group.offsetHeight;
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const onNoteScroll = (): void => {
    if (!isMobile()) return;
    const top = noteRef.current?.scrollTop ?? 0;
    const next = top > SHRINK_THRESHOLD_PX;
    setShrunk((prev) => (prev === next ? prev : next));
    const turntable = turntableRef.current;
    if (!turntable) return;
    const natural = groupNaturalHRef.current || vinylRef.current?.offsetHeight || 1;
    turntable.style.setProperty(
      '--shrink-scale',
      next ? String(Math.min(1, (SHRINK_BAR_PX - 8) / natural)) : '1',
    );
  };

  /* ---------- 轻下拖关闭：移动端仅 scrollTop===0；桌面从唱机/空白处 ---------- */
  useEffect(() => {
    const root = rootRef.current;
    const layout = layoutRef.current;
    if (!root || !layout) return;
    let startY = 0;
    let lastY = 0;
    let lastT = 0;
    let velocity = 0;
    let active = false;
    let moved = false;

    const allowed = (target: EventTarget | null): boolean => {
      if (closingRef.current) return false;
      const el = target as HTMLElement | null;
      if (!el || typeof el.closest !== 'function') return false;
      if (el.closest('button, a, input, textarea')) return false;
      if (isMobile()) return (noteRef.current?.scrollTop ?? 0) <= 0;
      return !el.closest('.stage-note');
    };
    const begin = (y: number, target: EventTarget | null): void => {
      if (!allowed(target)) return;
      dragMovedRef.current = false;
      startY = y;
      lastY = y;
      lastT = performance.now();
      velocity = 0;
      active = true;
      moved = false;
    };
    const move = (y: number, event: Event): void => {
      if (!active) return;
      const dy = y - startY;
      if (!moved && dy > 10) {
        moved = true;
        dragMovedRef.current = true;
        layout.style.transition = 'none';
      }
      if (!moved) return;
      event.preventDefault();
      const now = performance.now();
      const dt = now - lastT;
      if (dt > 0) velocity = (y - lastY) / dt;
      lastY = y;
      lastT = now;
      layout.style.transform = `translateY(${Math.max(0, dy) * 0.55}px)`;
    };
    const end = (): void => {
      if (!active) return;
      active = false;
      if (!moved) return;
      const dy = lastY - startY;
      if (dy > 90 || velocity > 0.5) {
        requestClose();
        return;
      }
      layout.style.transition = `transform 220ms ${ENTER_EASE}`;
      layout.style.transform = '';
      window.setTimeout(() => {
        layout.style.transition = '';
      }, 240);
    };
    const onTouchStart = (event: TouchEvent): void => {
      if (event.touches.length === 1) begin(event.touches[0].clientY, event.target);
    };
    const onTouchMove = (event: TouchEvent): void => {
      if (event.touches.length === 1) move(event.touches[0].clientY, event);
    };
    const onTouchEnd = (): void => end();
    const onMouseDown = (event: MouseEvent): void => {
      if (event.button === 0) begin(event.clientY, event.target);
    };
    const onMouseMove = (event: MouseEvent): void => move(event.clientY, event);
    const onMouseUp = (): void => end();
    root.addEventListener('touchstart', onTouchStart, { passive: true });
    root.addEventListener('touchmove', onTouchMove, { passive: false });
    root.addEventListener('touchend', onTouchEnd);
    root.addEventListener('touchcancel', onTouchEnd);
    root.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      root.removeEventListener('touchstart', onTouchStart);
      root.removeEventListener('touchmove', onTouchMove);
      root.removeEventListener('touchend', onTouchEnd);
      root.removeEventListener('touchcancel', onTouchEnd);
      root.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [requestClose]);

  /* ---------- 播放：有 previewUrl 且在线才真出声（转 = 在响） ---------- */
  const togglePlayback = (): void => {
    if (closingRef.current || dragMovedRef.current || !previewUrl || !playable) return;
    audioPlayer.toggle(entry.id, previewUrl);
  };
  const onVinylKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      togglePlayback();
    }
  };

  const onRootClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (dragMovedRef.current) {
      dragMovedRef.current = false;
      return;
    }
    const target = event.target as HTMLElement;
    if (target === event.currentTarget || target.dataset.stageBackdrop !== undefined || target === layoutRef.current) {
      requestClose();
    }
  };

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={song ? `听歌舞台：${song.title}` : '听歌舞台'}
      tabIndex={-1}
      className="fixed inset-0 z-50 outline-none"
      onClick={onRootClick}
    >
      {/* 暖色半透明底 ~0.72，模糊 ≤ 8px */}
      <div aria-hidden data-stage-backdrop data-closing={closing || undefined} className="stage-backdrop absolute inset-0" />
      <div ref={layoutRef} className="stage-layout relative" data-shrunk={shrunk || undefined}>
        {/* 左：封套 + 滑出 64% 的大黑胶 + 3px 暖铜唱臂 */}
        <div ref={turntableRef} className="stage-turntable stage-player" data-phase={phase}>
          <div className="stage-vinyl-scaler">
            <div
              ref={vinylRef}
              role="button"
              tabIndex={0}
              aria-pressed={engaged}
              aria-label={
                playable
                  ? engaged
                    ? '暂停这首歌'
                    : '播放 30 秒试听'
                  : '黑胶静止：暂无可播放的试听'
              }
              data-playable={playable || undefined}
              className="stage-vinyl-group"
              onClick={togglePlayback}
              onKeyDown={onVinylKeyDown}
            >
              <span aria-hidden className="stage-disc">
                <span ref={rotorRef} className="stage-disc-rotor">
                  <span className="stage-label">
                    {showCover ? (
                      <img
                        src={cover}
                        alt=""
                        draggable={false}
                        onError={() => setCoverFailed(true)}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="stage-label-b font-serif">B</span>
                    )}
                  </span>
                  <span className="stage-hole" />
                </span>
                {/* 固定不随碟片旋转的斜角高光 */}
                <span className="stage-disc-shine" />
              </span>
              <span
                aria-hidden
                className={`stage-sleeve vinyl-sleeve overflow-hidden ${showCover ? 'vinyl-sleeve-cover' : ''}`}
              >
                {showCover ? (
                  <img
                    src={cover}
                    alt=""
                    draggable={false}
                    onError={() => setCoverFailed(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="stage-sleeve-b font-serif">B</span>
                )}
              </span>
              <svg
                aria-hidden
                className="stage-tonearm"
                viewBox="0 0 100 120"
                fill="none"
                stroke="currentColor"
                strokeWidth={3}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="92" cy="8" r="7" fill="currentColor" stroke="none" opacity="0.92" />
                <circle cx="92" cy="8" r="2.6" fill="var(--bg-surface)" stroke="none" />
                <path d="M92 15 V44 L48 72" />
                <path d="M48 72 L42 80" strokeWidth={4.5} />
              </svg>
            </div>
          </div>
          {/* 极简歌名 · 歌手 + 可选 ↗ 外链（底衬为深暖色磨砂，统一用暖奶油高对比字色） */}
          {song && (
            <div className="stage-track">
              <span className="stage-track-title min-w-0 truncate text-ui font-medium">
                {song.title}
              </span>
              {song.artist && (
                <span className="stage-track-artist shrink-0 truncate text-meta">
                  · {song.artist}
                </span>
              )}
              {href && (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="在新窗口打开原曲"
                  className="stage-track-link shrink-0 rounded-full p-1 transition duration-150 ease-soft active:scale-[0.97]"
                >
                  <ArrowUpRight size={13} />
                </a>
              )}
            </div>
          )}
        </div>

        {/* 右：棉纸便签（-0.6° 微倾 + 心情色条 + 自适应字号 + 最多 1 张 +1.5° 相纸），双击进编辑 */}
        {(() => {
          const trimmed = entry.content.trim();
          const charLen = Array.from(trimmed).length;
          const hasPhoto = entry.imageIds.length > 0;
          const sizeTier =
            !hasPhoto && charLen <= 18
              ? 'xl'
              : !hasPhoto && charLen <= 55
                ? 'lg'
                : charLen <= 130
                  ? 'md'
                  : 'sm';
          return (
            <div
              ref={noteRef}
              className="stage-note"
              data-size={sizeTier}
              style={mood ? ({ '--mood-color': mood.color } as CSSProperties) : undefined}
              onScroll={onNoteScroll}
              onDoubleClick={() => onEdit(entry)}
              title="双击编辑这条印记"
            >
              <span aria-hidden className="stage-note-mood" />
              <div className="stage-note-meta">
                <span className="tabular-nums">{formatCompactDateTime(entry.createdAt)}</span>
                {mood && (
                  <span className="flex items-center gap-1.5">
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: mood.color }}
                    />
                    {mood.label}
                  </span>
                )}
              </div>
              {trimmed && (
                <div className="stage-note-body">
                  <ContentBody
                    content={entry.content}
                    className={`stage-note-text stage-note-text-${sizeTier} text-primary`}
                  />
                </div>
              )}
              {hasPhoto && (
                <button
                  type="button"
                  className="stage-note-photo"
                  aria-label="查看这条印记的图片"
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpenImages(entry.imageIds, 0);
                  }}
                  onDoubleClick={(event) => event.stopPropagation()}
                >
                  <StagePhoto imageId={entry.imageIds[0]} />
                </button>
              )}
            </div>
          );
        })()}
      </div>
    </div>
  );
}
