import { Cookie, Heart, Lock } from 'lucide-react';
import {
  PET_CATALOG,
  PET_STYLES,
  getAffectionHearts,
  type PetSpecies,
  type PetState,
  type PetStyle,
} from '../lib/pets';
import { PetSprite } from './PetSprites';

export interface PetNestPopoverProps {
  state: PetState;
  entryCount: number;
  dark: boolean;
  canFeed: boolean;
  onStyleChange: (style: PetStyle) => void;
  onToggleActive: (species: PetSpecies) => void;
  onFeed: () => void;
}

const SPECIES_ORDER: readonly PetSpecies[] = ['cat', 'shiba', 'bird', 'bunny'];

function Hearts({ count }: { count: number }) {
  return (
    <span className="flex items-center gap-0.5" aria-label={`亲密 ${count} / 5 心`}>
      {[0, 1, 2, 3, 4].map((i) => (
        <Heart
          key={i}
          size={11}
          strokeWidth={1.5}
          className={i < count ? 'text-terracotta' : 'text-muted/40'}
          fill={i < count ? 'currentColor' : 'none'}
        />
      ))}
    </span>
  );
}

/** 顶栏「小宠窝」：画风胶囊 + 2×2 伙伴卡 + 零食投喂 */
export function PetNestPopover({
  state,
  entryCount,
  dark,
  canFeed,
  onStyleChange,
  onToggleActive,
  onFeed,
}: PetNestPopoverProps) {
  return (
    <div
      role="dialog"
      aria-label="小宠窝"
      className="modal-enter absolute right-0 top-full z-50 mt-2 w-[304px] rounded-xl border border-hairline bg-surface p-3 shadow-lg"
    >
      {/* 顶：4 画风胶囊 */}
      <div className="flex items-center gap-1 rounded-full border border-hairline bg-subtle/60 p-1">
        {PET_STYLES.map((s) => {
          const activeStyle = state.style === s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => onStyleChange(s.id)}
              aria-pressed={activeStyle}
              className={`flex-1 rounded-full px-1 py-1 text-meta transition-colors duration-150 ${
                activeStyle
                  ? 'bg-surface text-primary shadow-warm-sm'
                  : 'text-muted hover:text-secondary'
              }`}
            >
              {s.label}
            </button>
          );
        })}
      </div>

      {/* 中：2×2 伙伴卡 */}
      <div className="grid grid-cols-2 gap-2 pt-3">
        {SPECIES_ORDER.map((species) => {
          const meta = PET_CATALOG[species];
          const unlocked = entryCount >= meta.unlockAt;
          const activePet = state.activeIds.includes(species);
          const hearts = getAffectionHearts(state.affection[species]);
          const remain = Math.max(0, meta.unlockAt - entryCount);
          return (
            <div
              key={species}
              className={`rounded-lg border border-hairline p-2 transition-colors ${
                activePet && unlocked ? 'bg-composer' : 'bg-transparent'
              }`}
            >
              <div className="flex items-center gap-2">
                <span className={unlocked ? '' : 'opacity-40'}>
                  <PetSprite species={species} style={state.style} pose="idle" dark={dark} size={40} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-ui text-primary">{meta.label}</p>
                  <Hearts count={hearts} />
                </div>
              </div>
              <div className="pt-2">
                {unlocked ? (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={activePet}
                    aria-label={`${meta.label}上桌`}
                    onClick={() => onToggleActive(species)}
                    className={`flex h-5 w-9 items-center rounded-full px-0.5 transition-colors duration-150 ${
                      activePet ? 'bg-accent' : 'bg-subtle'
                    }`}
                  >
                    <span
                      className={`h-4 w-4 rounded-full bg-surface shadow-warm-sm transition-transform duration-150 ${
                        activePet ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                ) : (
                  <span className="flex items-center gap-1 text-meta text-muted">
                    <Lock size={11} strokeWidth={1.5} />
                    再写 {remain} 条解锁
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* 底：零食余量 + 一键投喂 */}
      <div className="mt-3 flex items-center justify-between border-t border-hairline pt-3">
        <span className="flex items-center gap-1.5 text-ui text-secondary" aria-label={`零食余量 ${state.snacks}`}>
          <Cookie size={15} strokeWidth={1.5} className="text-terracotta" />
          <span className="tabular-nums">{state.snacks}</span>
        </span>
        <button
          type="button"
          onClick={onFeed}
          disabled={!canFeed}
          className="rounded-full bg-accent px-3.5 py-1.5 text-ui font-medium text-accent-fg transition-opacity duration-150 enabled:hover:opacity-90 disabled:pointer-events-none disabled:opacity-35"
        >
          投喂
        </button>
      </div>
    </div>
  );
}

export default PetNestPopover;