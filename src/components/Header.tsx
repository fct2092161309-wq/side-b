import { useEffect, useRef, useState } from 'react';
import {
  Download,
  FileText,
  MoreHorizontal,
  PawPrint,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { PullCordSwitch } from './PullCordSwitch';
import { PetNestPopover } from './PetNestPopover';
import { getUnlockedSpecies, type PetSpecies, type PetState, type PetStyle } from '../lib/pets';
import type { ViewMode } from '../types/journal';
import type { Theme } from '../hooks/useTheme';

interface HeaderProps {
  view: ViewMode;
  theme: Theme;
  onToggleTheme: () => void;
  searchOpen: boolean;
  onSearchOpenChange: (open: boolean) => void;
  query: string;
  onQueryChange: (query: string) => void;
  onExportJson: () => void;
  onExportMarkdown: () => void;
  onImportFile: (file: File) => void;
  petState: PetState;
  entryCount: number;
  onPetStyleChange: (style: PetStyle) => void;
  onPetToggle: (species: PetSpecies) => void;
  onPetFeed: () => void;
}

const ICON_BUTTON =
  'rounded-full p-2 text-secondary transition-colors duration-200 hover:bg-subtle hover:text-primary disabled:pointer-events-none disabled:opacity-35';

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

function MenuItem({
  icon: Icon,
  label,
  onClick,
}: {
  icon: typeof Download;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-ui text-secondary transition-colors hover:bg-subtle hover:text-primary"
    >
      <Icon size={14} />
      {label}
    </button>
  );
}

/** 极简顶栏：Side B · B面 字标 + 搜索 / 台灯小拉绳 / 更多 */
export function Header({
  view,
  theme,
  onToggleTheme,
  searchOpen,
  onSearchOpenChange,
  query,
  onQueryChange,
  onExportJson,
  onExportMarkdown,
  onImportFile,
  petState,
  entryCount,
  onPetStyleChange,
  onPetToggle,
  onPetFeed,
}: HeaderProps) {
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [nestOpen, setNestOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const nestRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  const unlocked = getUnlockedSpecies(entryCount);
  const canFeed =
    petState.snacks > 0 && petState.activeIds.some((id) => unlocked.includes(id));

  useEffect(() => {
    const onScroll = (): void => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus({ preventScroll: true });
  }, [searchOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!nestOpen) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (nestRef.current && !nestRef.current.contains(event.target as Node)) setNestOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setNestOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [nestOpen]);

  const now = new Date();
  const dateLabel = `${now.getMonth() + 1}月${now.getDate()}日 · ${WEEKDAYS[now.getDay()]}`;
  const columnWidth = view === 'spread' ? 1040 : 680;

  return (
    <header
      className={`sticky top-0 z-40 border-b transition-[background-color,border-color] duration-200 ${
        scrolled ? 'border-hairline bg-canvas/85 backdrop-blur-md' : 'border-transparent bg-canvas'
      }`}
    >
      <div
        className="mx-auto flex h-14 items-center gap-3 px-4 transition-[max-width] duration-300 ease-soft sm:px-6"
        style={{ maxWidth: columnWidth }}
      >
        <div className="flex min-w-0 items-baseline gap-2">
          <h1 className="font-serif text-[20px] font-semibold tracking-tight text-primary">
            Side B
          </h1>
          <span className="text-meta text-muted/60">B面</span>
          <span className="hidden text-meta tabular-nums text-muted sm:inline">{dateLabel}</span>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => onSearchOpenChange(!searchOpen)}
            aria-expanded={searchOpen}
            aria-label="搜索印记（快捷键 /）"
            className={`${ICON_BUTTON} ${searchOpen ? 'bg-subtle text-primary' : ''}`}
          >
            <Search size={17} />
          </button>
          <PullCordSwitch theme={theme} onToggle={onToggleTheme} />
          <div className="relative" ref={nestRef}>
            <button
              type="button"
              onClick={() => setNestOpen((open) => !open)}
              aria-haspopup="dialog"
              aria-expanded={nestOpen}
              aria-label="小宠窝"
              className={`${ICON_BUTTON} ${nestOpen ? 'bg-subtle text-primary' : ''}`}
            >
              <PawPrint size={17} strokeWidth={1.5} />
            </button>
            {nestOpen && (
              <PetNestPopover
                state={petState}
                entryCount={entryCount}
                dark={theme === 'dark'}
                canFeed={canFeed}
                onStyleChange={onPetStyleChange}
                onToggleActive={onPetToggle}
                onFeed={onPetFeed}
              />
            )}
          </div>
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((open) => !open)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="更多：导出与导入备份"
              className={`${ICON_BUTTON} ${menuOpen ? 'bg-subtle text-primary' : ''}`}
            >
              <MoreHorizontal size={17} />
            </button>
            {menuOpen && (
              <div
                role="menu"
                aria-label="导出与导入"
                className="modal-enter absolute right-0 top-full z-50 mt-2 w-56 rounded-xl border border-hairline bg-surface p-1.5 shadow-lg"
              >
                <MenuItem
                  icon={Download}
                  label="导出全量备份 JSON"
                  onClick={() => {
                    setMenuOpen(false);
                    onExportJson();
                  }}
                />
                <MenuItem
                  icon={FileText}
                  label="导出 Markdown 日记"
                  onClick={() => {
                    setMenuOpen(false);
                    onExportMarkdown();
                  }}
                />
                <MenuItem
                  icon={Upload}
                  label="导入恢复备份"
                  onClick={() => importInputRef.current?.click()}
                />
              </div>
            )}
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) {
                  setMenuOpen(false);
                  onImportFile(file);
                }
                event.target.value = '';
              }}
            />
          </div>
        </div>
      </div>

      {/* 平滑展开的极简搜索框 */}
      <div
        className={`grid transition-[grid-template-rows] duration-[240ms] ease-soft ${
          searchOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
        }`}
      >
        <div className="overflow-hidden" inert={!searchOpen}>
          <div
            className="mx-auto px-4 pb-3 transition-[max-width] duration-300 ease-soft sm:px-6"
            style={{ maxWidth: columnWidth }}
          >
            <div className="flex items-center gap-2 rounded-full border border-hairline bg-surface px-3.5 py-2 transition-colors focus-within:border-edge-focus">
              <Search size={15} className="shrink-0 text-muted" />
              <input
                ref={searchInputRef}
                value={query}
                onChange={(event) => onQueryChange(event.target.value)}
                placeholder="搜索正文、歌名、歌手或标签…"
                aria-label="搜索印记"
                className="w-full bg-transparent text-ui text-primary outline-none placeholder:text-muted"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => onQueryChange('')}
                  aria-label="清空搜索词"
                  className="shrink-0 rounded-full p-0.5 text-muted transition-colors hover:text-primary"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
