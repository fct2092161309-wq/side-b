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
  feedPet,
  getUnlockedSpecies,
  grantEntrySnacks,
  loadPetState,
  petCompanion,
  savePetState,
  setPetStyle,
  togglePetActive,
  type PetSpecies,
  type PetState,
  type PetStyle,
} from './lib/pets';
import {
  listEntries,
  purgeEntryImages,
  removeEntryOnly,
  restoreEntryRecord,
  toggleEntryPin,
} from './lib/db';
import {
  createPaperBall,
  loadTrashedNotes,
  saveTrashedNotes,
  type Point2D,
  type TrashedNote,
} from './lib/trash';
import { exportBackupPayload, exportEntriesToMarkdown, importBackupPayload } from './lib/backup';
import { useTheme } from './hooks/useTheme';
import { usePinch } from './hooks/usePinch';
import { hapticImpact, registerAndroidBackButton } from './lib/native';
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
import { NoticeToast, type ToastData } from './components/UndoToast';
import { Wastebasket, type TossRequest } from './components/Wastebasket';
import { DeskPets, type FeedRequest } from './components/DeskPets';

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

/** 删卡抓 DOM 中心点：卡片本体 → 照片堆锚点 → 视口中心兜底 */
function captureEntryOrigin(entryId: string): Point2D {
  const rect = document.getElementById(`entry-${entryId}`)?.getBoundingClientRect();
  if (rect && rect.width > 0) {
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }
  const stage = document.querySelector('[data-stack-anchor]')?.getBoundingClientRect();
  if (stage && stage.width > 0) {
    return { x: stage.left + stage.width / 2, y: stage.top + stage.height / 2 };
  }
  return { x: window.innerWidth / 2, y: window.innerHeight * 0.42 };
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
  const [trashItems, setTrashItems] = useState<TrashedNote[]>(() => loadTrashedNotes());
  const [toss, setToss] = useState<TossRequest | null>(null);
  const [dragDeleteProgress, setDragDeleteProgress] = useState(0);
  const [notice, setNotice] = useState<ToastData | null>(null);
  const [pulseEntry, setPulseEntry] = useState<string | null>(null);
  const [dropVeil, setDropVeil] = useState(false);
  const [petState, setPetState] = useState<PetState>(() => loadPetState());
  const [lastTossAt, setLastTossAt] = useState<number | null>(null);
  const [feedRequest, setFeedRequest] = useState<FeedRequest | null>(null);
  const [playing, setPlaying] = useState(false);

  const composerRef = useRef<ComposerHandle>(null);
  const feedTokenRef = useRef(0);
  const feedBusyRef = useRef(false);
  const trashItemsRef = useRef<TrashedNote[]>(trashItems);
  const tossTokenRef = useRef(0);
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

  /* ---------- 删除 → 废纸篓（localStorage 持久化，图片 Blob 保留可恢复） ---------- */

  useEffect(() => {
    trashItemsRef.current = trashItems;
    saveTrashedNotes(trashItems);
  }, [trashItems]);

  /* ---------- 书桌小宠物：状态持久化 / 播放联动 / 摸头 / 投喂 ---------- */

  useEffect(() => {
    savePetState(petState);
  }, [petState]);

  useEffect(() => {
    const sync = (snapshot: { phase: string }): void => {
      setPlaying(snapshot.phase === 'playing' || snapshot.phase === 'spinning_up');
    };
    sync(audioPlayer.getSnapshot());
    return audioPlayer.subscribe(sync);
  }, []);

  const handlePet = useCallback((species: PetSpecies): void => {
    hapticImpact('light');
    setPetState((prev) => petCompanion(prev, species));
  }, []);

  /** 啃食完成：消耗 1 零食、亲密 +3（feedPet 内部校验余量） */
  const handleFeed = useCallback((species: PetSpecies): void => {
    feedBusyRef.current = false;
    setPetState((prev) => feedPet(prev, species));
  }, []);

  /** 发起投喂：余量充足且无在途投喂时，通知桌面层落零食跑去啃食 */
  const requestFeed = useCallback((species: PetSpecies): void => {
    if (feedBusyRef.current) return;
    if (petState.snacks <= 0) return;
    feedBusyRef.current = true;
    feedTokenRef.current += 1;
    setFeedRequest({ species, token: feedTokenRef.current });
  }, [petState.snacks]);

  /** Popover 一键投喂：优先当前上桌伙伴，否则第一只已解锁伙伴 */
  const handleNestFeed = useCallback((): void => {
    const unlocked = getUnlockedSpecies(entries?.length ?? 0);
    const target =
      petState.activeIds.find((id) => unlocked.includes(id)) ?? unlocked[0];
    if (target) requestFeed(target);
  }, [entries, petState.activeIds, requestFeed]);

  const handlePetStyleChange = useCallback((style: PetStyle): void => {
    setPetState((prev) => setPetStyle(prev, style));
  }, []);

  const handlePetToggle = useCallback((species: PetSpecies): void => {
    setPetState((prev) => togglePetActive(prev, species));
  }, []);

  const handleDelete = useCallback((entry: JournalEntry): void => {
    hapticImpact('medium');
    const origin = captureEntryOrigin(entry.id);
    setEntries((prev) => (prev ? prev.filter((e) => e.id !== entry.id) : prev));
    if (audioPlayer.getSnapshot().entryId === entry.id) audioPlayer.stop();
    setStageEntry((prev) => (prev?.id === entry.id ? null : prev));
    const now = Date.now();
    setLastTossAt(now);
    const ball = createPaperBall(entry.id, now);
    setTrashItems((prev) => [...prev, { entry, ball, trashedAt: now }]);
    tossTokenRef.current += 1;
    setToss({ id: entry.id, ball, origin, token: tossTokenRef.current });
    removeEntryOnly(entry.id).catch(() => {});
  }, []);

  /** 拖出篓口 / Ctrl+Z：原样写回 db.entries 并回到照片堆 */
  const handleRestore = useCallback(
    (entry: JournalEntry): void => {
      setTrashItems((prev) => prev.filter((item) => item.entry.id !== entry.id));
      restoreEntryRecord(entry)
        .then(() => {
          setEntries((prev) => [...(prev ?? []), entry].sort((a, b) => b.createdAt - a.createdAt));
          if (view === 'stack') requestStackFocus(entry.id);
        })
        .catch(() => showNotice('恢复失败，请重试'));
    },
    [view, requestStackFocus, showNotice],
  );

  /** 双击清空：清理不再被任何条目引用的图片与封面 Blob */
  const handleEmptyTrash = useCallback((): void => {
    const items = trashItemsRef.current;
    setTrashItems([]);
    if (items.length > 0) {
      purgeEntryImages(items.map((item) => item.entry)).catch(() => {});
    }
  }, []);

  /** Ctrl/⌘+Z 恢复最新丢入的一颗纸团 */
  const latestTrashed = useMemo(() => {
    if (trashItems.length === 0) return null;
    return trashItems.reduce((latest, item) => (item.trashedAt > latest.trashedAt ? item : latest));
  }, [trashItems]);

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
      setPetState((prev) => grantEntrySnacks(prev, 1));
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
      hapticImpact('light');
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
    exportBackupPayload()
      .then((payload) =>
        downloadBlob(
          new Blob([JSON.stringify(payload)], { type: 'application/json' }),
          `side-b-backup-${getDayKey(Date.now())}.json`,
        ),
      )
      .catch(() => showNotice('导出失败，请重试'));
  }, [showNotice]);

  const handleExportMarkdown = useCallback((): void => {
    if (!entries) return;
    downloadBlob(
      new Blob([exportEntriesToMarkdown(entries)], { type: 'text/markdown' }),
      `side-b-journal-${getDayKey(Date.now())}.md`,
    );
  }, [entries]);

  const handleImportFile = useCallback(
    (file: File): void => {
      void (async () => {
        try {
          const raw: unknown = JSON.parse(await file.text());
          const result = await importBackupPayload(raw);
          await reload();
          showNotice(`导入完成：新增 ${result.addedEntries} 条，跳过 ${result.skippedEntries} 条已存在记录`);
        } catch (err) {
          showNotice(err instanceof Error ? err.message : '导入失败：无法读取备份文件');
        }
      })();
    },
    [reload, showNotice],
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
        if (!typing && latestTrashed) {
          event.preventDefault();
          handleRestore(latestTrashed.entry);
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
  }, [lightbox, editing, stageEntry, searchOpen, onSearchOpenChange, view, gather, latestTrashed, handleRestore]);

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

  /* 安卓物理/手势返回键：按优先级逐层消费，首页交回原生温和退后台 */
  useEffect(() => {
    return registerAndroidBackButton(() => {
      if (lightbox) {
        setLightbox(null);
        return true;
      }
      if (editing) {
        setEditing(null);
        return true;
      }
      if (stageEntry) {
        setStageEntry(null);
        return true;
      }
      if (document.querySelector('[role="dialog"]')) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return true;
      }
      if (searchOpen) {
        setSearchOpen(false);
        setQuery('');
        return true;
      }
      if (view === 'spread') {
        gather();
        return true;
      }
      return false;
    });
  }, [lightbox, editing, stageEntry, searchOpen, view, gather]);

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
        theme={theme}
        onToggleTheme={toggleTheme}
        searchOpen={searchOpen}
        onSearchOpenChange={onSearchOpenChange}
        query={query}
        onQueryChange={setQuery}
        onExportJson={handleExportJson}
        onExportMarkdown={handleExportMarkdown}
        onImportFile={handleImportFile}
        petState={petState}
        entryCount={entries?.length ?? 0}
        onPetStyleChange={handlePetStyleChange}
        onPetToggle={handlePetToggle}
        onPetFeed={handleNestFeed}
      />

      <main
        className={`mx-auto px-4 pb-24 pt-12 transition-[max-width] duration-300 ease-soft sm:px-6 ${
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
              onDeleteDragProgress={setDragDeleteProgress}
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
      <Wastebasket
        items={trashItems}
        toss={toss}
        dragDeleteProgress={dragDeleteProgress}
        onRestore={handleRestore}
        onEmpty={handleEmptyTrash}
      />
      <DeskPets
        state={petState}
        theme={theme}
        entryCount={entries?.length ?? 0}
        playing={playing}
        lastTossAt={lastTossAt}
        feedRequest={feedRequest}
        onPet={handlePet}
        onFeed={handleFeed}
        onFeedRequest={requestFeed}
      />
    </div>
  );
}
