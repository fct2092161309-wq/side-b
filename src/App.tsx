import {
  Component,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { ImagePlus } from 'lucide-react';
import type { FilterState, JournalEntry, ViewMode } from './types/journal';
import { getDayKey } from './lib/date';
import { filterEntries } from './lib/filter';
import { computeFlipDelta } from './lib/motion';
import { audioPlayer } from './lib/audio';
import {
  deleteEntryPermanent,
  listEntries,
  toggleEntryPin,
} from './lib/db';
import { exportBackupPayload, exportEntriesToMarkdown, importBackupPayload } from './lib/backup';
import { useTheme } from './hooks/useTheme';
import { usePinch } from './hooks/usePinch';
import { Header } from './components/Header';
import { Composer, type ComposerHandle } from './components/Composer';
import { MonthlyMoodRibbon, type DateRange } from './components/MonthlyMoodRibbon';
import { EntryCard, type EntryCardTone } from './components/EntryCard';
import { CardStack, type StackFocusRequest } from './components/CardStack';
import { SpreadDesk } from './components/SpreadDesk';
import { ImageLightbox } from './components/ImageLightbox';
import { EditModal } from './components/EditModal';
import { VinylStageModal } from './components/VinylStageModal';
import { EmptyState } from './components/EmptyState';
import { NoticeToast, UndoToast, type ToastData } from './components/UndoToast';

const UNDO_WINDOW_MS = 5000;
const NOTICE_MS = 3200;
const PULSE_MS = 700;

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function scrollToId(id: string): void {
  // 等待视图/筛选状态提交后再定位
  window.setTimeout(() => {
    document.getElementById(id)?.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start',
    });
  }, 60);
}

function isSameFilter(a: FilterState, b: FilterState): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'mood' && b.kind === 'mood') return a.mood === b.mood;
  if (a.kind === 'tag' && b.kind === 'tag') return a.tag === b.tag;
  return true;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div role="alert" className="mx-auto max-w-[680px] px-6 py-24 text-center">
          <p className="font-serif text-[17px] text-secondary">页面出了点问题</p>
          <p className="pt-2 text-meta text-muted">{this.state.error.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-6 rounded-full bg-accent px-4 py-1.5 text-ui font-medium text-accent-fg"
          >
            重新加载
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [entries, setEntries] = useState<JournalEntry[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<ViewMode>('stack');
  const { theme, toggleTheme } = useTheme();
  const [filter, setFilter] = useState<FilterState>({ kind: 'all' });
  const [dateRange, setDateRange] = useState<DateRange | null>(null);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [stackFocus, setStackFocus] = useState<StackFocusRequest | null>(null);
  /** 收拢回堆叠时放回最前的照片（展开前的前卡） */
  const [stackReturnId, setStackReturnId] = useState<string | null>(null);
  /** 「左大黑胶 + 右便签」沉浸舞台当前条目 */
  const [stageEntry, setStageEntry] = useState<JournalEntry | null>(null);
  const [lightbox, setLightbox] = useState<{ ids: string[]; index: number } | null>(null);
  const [editing, setEditing] = useState<JournalEntry | null>(null);
  const [undoToast, setUndoToast] = useState<JournalEntry | null>(null);
  const [notice, setNotice] = useState<ToastData | null>(null);
  const [pulseEntry, setPulseEntry] = useState<string | null>(null);
  const [dropVeil, setDropVeil] = useState(false);

  const composerRef = useRef<ComposerHandle>(null);
  const pendingDeleteRef = useRef<JournalEntry | null>(null);
  const deleteTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const focusTokenRef = useRef(0);
  const dragDepthRef = useRef(0);
  const contentRef = useRef<HTMLDivElement>(null);
  const flipRectsRef = useRef<Map<string, DOMRect> | null>(null);
  const flipAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const flipDirRef = useRef<'expand' | 'gather' | null>(null);
  const flipCleanupRef = useRef<number | null>(null);

  const requestStackFocus = useCallback((entryId: string): void => {
    focusTokenRef.current += 1;
    setStackFocus({ entryId, token: focusTokenRef.current });
  }, []);

  const clearStackFocus = useCallback((): void => setStackFocus(null), []);

  const reload = useCallback(async (): Promise<void> => {
    try {
      const loadedEntries = await listEntries();
      setEntries(loadedEntries);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : '无法读取本地数据');
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const showNotice = useCallback((message: string): void => {
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    setNotice({ message });
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), NOTICE_MS);
  }, []);

  /* ---------- 删除 + 5 秒零文字撤销（新删除先安全落盘上一条） ---------- */

  const flushPendingDelete = useCallback((): void => {
    if (deleteTimerRef.current !== null) {
      window.clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = null;
    }
    const pending = pendingDeleteRef.current;
    if (pending) {
      pendingDeleteRef.current = null;
      deleteEntryPermanent(pending.id).catch(() => {});
    }
  }, []);

  const handleUndo = useCallback((): void => {
    if (deleteTimerRef.current !== null) {
      window.clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = null;
    }
    const entry = pendingDeleteRef.current;
    if (!entry) return;
    pendingDeleteRef.current = null;
    setUndoToast(null);
    setEntries((prev) => [...(prev ?? []), entry].sort((a, b) => b.createdAt - a.createdAt));
  }, []);

  const handleDelete = useCallback(
    (entry: JournalEntry): void => {
      flushPendingDelete();
      setEntries((prev) => (prev ? prev.filter((e) => e.id !== entry.id) : prev));
      if (audioPlayer.getSnapshot().entryId === entry.id) audioPlayer.stop();
      setStageEntry((prev) => (prev?.id === entry.id ? null : prev));
      pendingDeleteRef.current = entry;
      setUndoToast(entry);
      deleteTimerRef.current = window.setTimeout(() => {
        flushPendingDelete();
        setUndoToast(null);
      }, UNDO_WINDOW_MS);
    },
    [flushPendingDelete],
  );

  useEffect(() => () => flushPendingDelete(), [flushPendingDelete]);
  useEffect(
    () => () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
      if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
      if (flipCleanupRef.current !== null) window.clearTimeout(flipCleanupRef.current);
    },
    [],
  );

  /* ---------- 增改 / 置顶 / 复制 ---------- */

  const pulse = useCallback((setter: (value: string | null) => void, key: string): void => {
    if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
    setter(key);
    pulseTimerRef.current = window.setTimeout(() => setter(null), PULSE_MS);
  }, []);

  const handleCreated = useCallback(
    (entry: JournalEntry): void => {
      setEntries((prev) => [entry, ...(prev ?? [])]);
      if (view === 'stack') requestStackFocus(entry.id);
      else pulse(setPulseEntry, entry.id);
    },
    [view, requestStackFocus, pulse],
  );

  const handleEdited = useCallback((entry: JournalEntry): void => {
    setEntries((prev) => (prev ? prev.map((e) => (e.id === entry.id ? entry : e)) : [entry]));
    setEditing(null);
  }, []);

  const handleTogglePin = useCallback(
    (entry: JournalEntry): void => {
      toggleEntryPin(entry.id)
        .then((updated) =>
          setEntries((prev) => (prev ? prev.map((e) => (e.id === updated.id ? updated : e)) : prev)),
        )
        .catch(() => showNotice('操作失败，请重试'));
    },
    [showNotice],
  );

  const handleCopy = useCallback(
    (entry: JournalEntry): void => {
      navigator.clipboard
        .writeText(entry.content)
        .then(() => showNotice('已复制正文'))
        .catch(() => showNotice('复制失败，请手动选择文本'));
    },
    [showNotice],
  );

  /* ---------- 视图：堆叠 ⇄ 展开 ---------- */

  /** 切换前快照所有可见卡 rect + 照片堆中心锚点（供 FLIP 逆推与埋藏卡起源） */
  const captureFlip = useCallback((dir: 'expand' | 'gather'): void => {
    if (prefersReducedMotion()) {
      flipRectsRef.current = null;
      flipDirRef.current = null;
      flipAnchorRef.current = null;
      return;
    }
    const root = contentRef.current ?? document;
    const map = new Map<string, DOMRect>();
    root.querySelectorAll<HTMLElement>('[data-flip-id]').forEach((el) => {
      const id = el.dataset.flipId;
      if (id) map.set(id, el.getBoundingClientRect());
    });
    flipRectsRef.current = map;
    flipDirRef.current = dir;
    const stage = root.querySelector<HTMLElement>('[data-stack-anchor]');
    if (stage) {
      const rect = stage.getBoundingClientRect();
      flipAnchorRef.current = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    } else {
      flipAnchorRef.current = null;
    }
  }, []);

  const expandView = useCallback((): void => {
    captureFlip('expand');
    setView('spread');
  }, [captureFlip]);

  const handleFrontChange = useCallback((entryId: string): void => {
    setStackReturnId(entryId);
  }, []);

  /** 收拢回堆叠：拖入底座的卡放堆顶，否则展开前的前卡放到最前 */
  const gather = useCallback(
    (topEntryId?: string): void => {
      captureFlip('gather');
      setView('stack');
      const target = topEntryId ?? stackReturnId;
      if (target) requestStackFocus(target);
    },
    [stackReturnId, requestStackFocus, captureFlip],
  );

  /** 平铺态双指捏合收拢 */
  const spreadPinch = usePinch({ onPinchIn: gather });

  /* 真实 FLIP：逆推 transform（transition:none）→ 强制重排 → 420ms 飞入/飞回自然位 */
  useLayoutEffect(() => {
    const first = flipRectsRef.current;
    const dir = flipDirRef.current;
    const anchor = flipAnchorRef.current;
    flipRectsRef.current = null;
    flipDirRef.current = null;
    flipAnchorRef.current = null;
    if (flipCleanupRef.current !== null) {
      window.clearTimeout(flipCleanupRef.current);
      flipCleanupRef.current = null;
    }
    const root = contentRef.current;
    if (!first || !root || prefersReducedMotion()) return;
    const nodes = Array.from(root.querySelectorAll<HTMLElement>('[data-flip-id]'));
    nodes.forEach((el) => {
      el.style.transition = 'none';
      el.style.transform = '';
      el.style.opacity = '';
      el.style.transformOrigin = '';
      el.style.willChange = '';
    });
    const played: HTMLElement[] = [];
    let buried = 0;
    nodes.forEach((el) => {
      const id = el.dataset.flipId;
      if (!id) return;
      const last = el.getBoundingClientRect();
      const src = first.get(id);
      if (src) {
        const delta = computeFlipDelta(src, last);
        if (!delta) return;
        el.style.transformOrigin = '0 0';
        el.style.transform = `translate(${delta.dx}px, ${delta.dy}px) scale(${delta.sx}, ${delta.sy})`;
        el.style.opacity = '1';
        el.dataset.flipDelay = '0';
        played.push(el);
      } else if (dir === 'expand' && anchor) {
        // 原本埋在堆底（不在快照中）：从堆中心锚点轻微缩放入场，18ms 递增错峰
        const dx = anchor.x - (last.left + last.width / 2);
        const dy = anchor.y - (last.top + last.height / 2);
        el.style.transformOrigin = '50% 50%';
        el.style.transform = `translate(${dx}px, ${dy}px) scale(0.86)`;
        el.style.opacity = '0';
        el.dataset.flipDelay = String(buried * 18);
        buried += 1;
        played.push(el);
      }
    });
    if (played.length === 0) return;
    void root.offsetWidth; // 强制重排，提交逆向 transform
    played.forEach((el) => {
      const delay = Number(el.dataset.flipDelay ?? '0');
      el.style.transition = `transform 420ms cubic-bezier(0.22, 1, 0.36, 1) ${delay}ms, opacity 420ms cubic-bezier(0.22, 1, 0.36, 1) ${delay}ms`;
      el.style.transform = '';
      el.style.opacity = '';
      el.style.willChange = 'transform, opacity';
      delete el.dataset.flipDelay;
    });
    const maxDelay = buried > 0 ? (buried - 1) * 18 : 0;
    flipCleanupRef.current = window.setTimeout(() => {
      flipCleanupRef.current = null;
      played.forEach((el) => {
        el.style.transition = '';
        el.style.transformOrigin = '';
        el.style.willChange = '';
      });
    }, 420 + maxDelay + 40);
  }, [view]);

  /* ---------- 筛选 / 搜索 ---------- */

  /** 心情 / 标签筛选：再点当前项即取消（零文字取消路径） */
  const applyFilter = useCallback((next: FilterState): void => {
    setFilter((prev) => (isSameFilter(prev, next) ? { kind: 'all' } : next));
    scrollToId('content-top');
  }, []);

  const onSearchOpenChange = useCallback((open: boolean): void => {
    setSearchOpen(open);
    if (!open) setQuery('');
  }, []);

  /* ---------- 导入 / 导出（Side B 文件名；IndexedDB 库名保持不变） ---------- */

  const handleExportJson = useCallback((): void => {
    flushPendingDelete();
    setUndoToast(null);
    exportBackupPayload()
      .then((payload) =>
        downloadBlob(
          new Blob([JSON.stringify(payload)], { type: 'application/json' }),
          `side-b-backup-${getDayKey(Date.now())}.json`,
        ),
      )
      .catch(() => showNotice('导出失败，请重试'));
  }, [showNotice, flushPendingDelete]);

  const handleExportMarkdown = useCallback((): void => {
    if (!entries) return;
    const pendingId = pendingDeleteRef.current?.id;
    flushPendingDelete();
    setUndoToast(null);
    const remaining = pendingId ? entries.filter((e) => e.id !== pendingId) : entries;
    downloadBlob(
      new Blob([exportEntriesToMarkdown(remaining)], { type: 'text/markdown' }),
      `side-b-journal-${getDayKey(Date.now())}.md`,
    );
  }, [entries, flushPendingDelete]);

  const handleImportFile = useCallback(
    (file: File): void => {
      void (async () => {
        try {
          flushPendingDelete();
          setUndoToast(null);
          const raw: unknown = JSON.parse(await file.text());
          const result = await importBackupPayload(raw);
          await reload();
          showNotice(`导入完成：新增 ${result.addedEntries} 条，跳过 ${result.skippedEntries} 条已存在记录`);
        } catch (err) {
          showNotice(err instanceof Error ? err.message : '导入失败：无法读取备份文件');
        }
      })();
    },
    [reload, showNotice, flushPendingDelete],
  );

  /* ---------- 全窗口拖入图片：柔和落区 → 直接挂载进顶部记录框 ---------- */

  useEffect(() => {
    const hasFiles = (event: globalThis.DragEvent): boolean =>
      Array.from(event.dataTransfer?.types ?? []).includes('Files');
    const onDragEnter = (event: globalThis.DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepthRef.current += 1;
      setDropVeil(true);
    };
    const onDragOver = (event: globalThis.DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const onDragLeave = (event: globalThis.DragEvent): void => {
      if (!hasFiles(event)) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) setDropVeil(false);
    };
    const onDrop = (event: globalThis.DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepthRef.current = 0;
      setDropVeil(false);
      const files = event.dataTransfer?.files;
      if (files && files.length > 0) {
        composerRef.current?.addImages(files);
        composerRef.current?.focus();
      }
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  /* ---------- 全局快捷键：N / / / Esc / Ctrl+Z（Ctrl+Enter 由 Composer 处理） ---------- */

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        // 灯箱 / 弹层自行处理 Esc
        if (lightbox || editing || stageEntry) return;
        if (searchOpen) {
          event.preventDefault();
          onSearchOpenChange(false);
          return;
        }
        if (view === 'spread') {
          event.preventDefault();
          gather();
        }
        return;
      }
      if (lightbox || editing || stageEntry) return;
      const target = event.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === 'z' || event.key === 'Z')) {
        // 输入态保留原生文本撤销
        if (!typing && undoToast) {
          event.preventDefault();
          handleUndo();
        }
        return;
      }
      if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === '/') {
        event.preventDefault();
        setSearchOpen(true);
      } else if (event.key === 'n' || event.key === 'N') {
        event.preventDefault();
        composerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightbox, editing, stageEntry, searchOpen, onSearchOpenChange, view, gather, undoToast, handleUndo]);

  /* ---------- 派生数据 ---------- */

  const visibleEntries = useMemo(() => {
    if (!entries) return [];
    const base = filterEntries(entries, filter, query);
    if (!dateRange) return base;
    return base.filter((entry) => {
      const dayKey = getDayKey(entry.createdAt);
      return dayKey >= dateRange.start && dayKey <= dateRange.end;
    });
  }, [entries, filter, query, dateRange]);

  /** 平铺视图：置顶照片排在前面 */
  const spreadItems = useMemo(
    () => [...visibleEntries.filter((e) => e.pinned), ...visibleEntries.filter((e) => !e.pinned)],
    [visibleEntries],
  );

  const closeLightbox = useCallback(() => setLightbox(null), []);
  const changeLightboxIndex = useCallback(
    (index: number) => setLightbox((prev) => (prev ? { ...prev, index } : prev)),
    [],
  );
  const closeEditing = useCallback(() => setEditing(null), []);
  const openStage = useCallback((entry: JournalEntry): void => setStageEntry(entry), []);
  const closeStage = useCallback(() => setStageEntry(null), []);

  const renderCard = (entry: JournalEntry, opts?: { tone?: EntryCardTone }): ReactNode => (
    <EntryCard
      key={entry.id}
      entry={entry}
      tone={opts?.tone ?? 'spread'}
      pulse={pulseEntry === entry.id}
      hiddenForStage={stageEntry?.id === entry.id && opts?.tone !== 'back'}
      onOpenStage={openStage}
      onTogglePin={handleTogglePin}
      onEdit={setEditing}
      onDelete={handleDelete}
      onCopy={handleCopy}
      onMoodClick={(mood) => applyFilter({ kind: 'mood', mood })}
      onTagClick={(tag) => applyFilter({ kind: 'tag', tag })}
      onOpenImages={(ids, index) => setLightbox({ ids, index })}
    />
  );

  /** 点击空白桌面：平铺态收拢成叠；堆叠态清除日期筛选 */
  const onDeskClick = (event: MouseEvent<HTMLDivElement>): void => {
    if (event.target !== event.currentTarget) return;
    if (view === 'spread') gather();
    else if (dateRange) setDateRange(null);
  };

  return (
    <div className="min-h-dvh">
      <Header
        view={view}
        onViewChange={(next) => {
          if (next === 'spread') expandView();
          else gather();
        }}
        theme={theme}
        onToggleTheme={toggleTheme}
        searchOpen={searchOpen}
        onSearchOpenChange={onSearchOpenChange}
        query={query}
        onQueryChange={setQuery}
        onExportJson={handleExportJson}
        onExportMarkdown={handleExportMarkdown}
        onImportFile={handleImportFile}
      />

      <main
        className={`mx-auto px-4 pb-24 pt-6 transition-[max-width] duration-300 ease-soft sm:px-6 ${
          view === 'spread' ? 'max-w-[1040px]' : 'max-w-[680px]'
        }`}
        onClick={onDeskClick}
      >
        {/* 层 1：记录框（左缘色条 + 圆珠滑轨为“这一条”选心情） */}
        <Composer
          ref={composerRef}
          autoFocus
          onSaved={handleCreated}
        />

        {/* 层 2：本月点阵合并日期筛选 */}
        <div className="pt-3">
          <MonthlyMoodRibbon
            entries={entries ?? []}
            dateRange={dateRange}
            onDateRangeChange={setDateRange}
          />
        </div>

        {/* 层 3：3D 照片堆主角 */}
        <div id="content-top" ref={contentRef} className="scroll-mt-20 pt-16" onClick={onDeskClick}>
          {loadError ? (
            <div role="alert" className="py-16 text-center">
              <p className="font-serif text-[17px] text-secondary">读取本地数据失败</p>
              <p className="pt-2 text-meta text-muted">{loadError}</p>
              <button
                type="button"
                onClick={() => void reload()}
                className="mt-6 rounded-full border border-hairline px-3.5 py-1.5 text-meta text-secondary transition-colors hover:border-edge-focus hover:text-primary"
              >
                重试
              </button>
            </div>
          ) : entries === null ? (
            <div role="status" aria-label="正在加载印记" className="flex flex-col gap-4">
              {view === 'stack' ? (
                <div className="mx-auto h-72 w-full max-w-[380px] animate-pulse rounded-[20px] bg-subtle" />
              ) : (
                <div className="grid grid-cols-1 gap-7 sm:grid-cols-2 lg:grid-cols-3">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="h-60 animate-pulse rounded-[20px] bg-subtle" />
                  ))}
                </div>
              )}
            </div>
          ) : visibleEntries.length === 0 ? (
            <EmptyState />
          ) : view === 'stack' ? (
            <CardStack
              entries={visibleEntries}
              renderCard={(entry, tone) => renderCard(entry, { tone })}
              focusRequest={stackFocus}
              onFocused={clearStackFocus}
              onExpand={expandView}
              onTogglePin={handleTogglePin}
              onDelete={handleDelete}
              onFrontChange={handleFrontChange}
            />
          ) : (
            <SpreadDesk
              entries={spreadItems}
              renderCard={(entry) => renderCard(entry, { tone: 'spread' })}
              onGather={gather}
              onBackgroundClick={onDeskClick}
              pinch={spreadPinch}
            />
          )}
        </div>
      </main>

      {stageEntry && (
        <VinylStageModal
          entry={stageEntry}
          onClose={closeStage}
          onEdit={(entry) => {
            setStageEntry(null);
            setEditing(entry);
          }}
          onOpenImages={(ids, index) => setLightbox({ ids, index })}
        />
      )}
      {editing && (
        <EditModal
          entry={editing}
          onClose={closeEditing}
          onSaved={handleEdited}
        />
      )}
      {lightbox && (
        <ImageLightbox
          imageIds={lightbox.ids}
          index={lightbox.index}
          onIndexChange={changeLightboxIndex}
          onClose={closeLightbox}
        />
      )}

      {/* 全窗口图片落区：pointer-events 穿透，松手即挂载进记录框（零文字） */}
      {dropVeil && (
        <div
          aria-hidden
          className="drop-veil pointer-events-none fixed inset-0 z-[45] flex items-center justify-center bg-canvas/70 backdrop-blur-[2px]"
        >
          <div className="flex h-28 w-28 items-center justify-center rounded-3xl border-2 border-dashed border-edge-focus bg-surface/90 text-secondary shadow-warm">
            <ImagePlus size={30} strokeWidth={1.5} />
          </div>
        </div>
      )}

      <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[70] flex flex-col items-center gap-2 px-4">
        {notice && <NoticeToast toast={notice} />}
      </div>
      {undoToast && (
        <div className="pointer-events-none fixed bottom-6 right-6 z-[70]">
          <UndoToast entry={undoToast} onUndo={handleUndo} />
        </div>
      )}
    </div>
  );
}
