import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { SongAttachment } from '../types/journal';
import { normalizeExternalUrl } from '../lib/text';
import { audioPlayer, type PlaybackPhase } from '../lib/audio';
import { useStoredImageUrl } from '../hooks/useObjectUrl';

/** 订阅全局唱机相位：本条在响（含起转/减速）才返回非 idle */
export function usePlaybackPhase(entryId: string): PlaybackPhase {
  const snapshot = useSyncExternalStore(audioPlayer.subscribe, audioPlayer.getSnapshot);
  return snapshot.entryId === entryId ? snapshot.phase : 'idle';
}

const SPIN_DURATION_MS = 3800;
const DECEL_MS = 1200;
const DECEL_EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function currentAngle(el: HTMLElement): number {
  try {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(el).transform);
    return (Math.atan2(matrix.b, matrix.a) * 180) / Math.PI;
  } catch {
    return 0;
  }
}

/**
 * 「转 = 在响」的碟片旋转控制（小黑胶与大舞台共用）：
 * - spinning_up / playing：CSS 匀速旋转（data-phase 驱动），从上次停稳角度续转；
 * - stopping：捕获当前角度 → 摘掉动画 → 1.2s ease-out 减速再滑 ~90° 停稳；
 * - idle：保留停稳角度，绝不伪装播放。减弱动效时直接静止。
 */
export function useVinylSpinDown(
  ref: RefObject<HTMLElement | null>,
  phase: PlaybackPhase,
): void {
  const restAngleRef = useRef(0);
  const prevPhaseRef = useRef<PlaybackPhase>('idle');

  useEffect(() => {
    const el = ref.current;
    const prev = prevPhaseRef.current;
    prevPhaseRef.current = phase;
    if (!el || prefersReducedMotion()) return;

    if (phase === 'stopping' && (prev === 'playing' || prev === 'spinning_up')) {
      const angle = currentAngle(el);
      el.style.animation = 'none';
      el.style.transition = 'none';
      el.style.transform = `rotate(${angle}deg)`;
      void el.offsetWidth; // 强制重排，提交当前角度
      el.style.transition = `transform ${DECEL_MS}ms ${DECEL_EASE}`;
      const rest = angle + 90;
      el.style.transform = `rotate(${rest}deg)`;
      restAngleRef.current = rest;
      return;
    }
    if (phase === 'spinning_up' || phase === 'playing') {
      // 从停稳角度无缝续转：负 delay 让匀速动画从 restAngle 起步
      const rest = restAngleRef.current % 360;
      el.style.transition = '';
      el.style.transform = '';
      el.style.animation = '';
      el.style.animationDelay = `${(-rest / 360) * SPIN_DURATION_MS}ms`;
      return;
    }
    if (phase === 'idle' && prev === 'stopping') {
      // 减速进行中切 idle（全局互斥换歌）：让 1.2s 减速自然走完，不打断
      el.style.animation = 'none';
    }
  }, [phase, ref]);
}

interface SongPillProps {
  song: SongAttachment;
  entryId: string;
  /** 点击小黑胶打开「左大黑胶 + 右便签」沉浸舞台 */
  onOpenStage: () => void;
}

/**
 * 微缩实体黑胶唱片 + 封套（Side B spec §4）：44px 暖纸封套（角落 B 压纹）
 * 半藏 42px 哑光黑胶。相位严格同步全局唱机：起转 300ms → 落臂出声 →
 * 抬臂 1.2s 减速停稳；离线 / 无 previewUrl / 暂停一律静止。
 * 封面优先读离线 coverImageId Blob，再回退 coverUrl。
 */
export function SongPill({ song, entryId, onOpenStage }: SongPillProps) {
  const phase = usePlaybackPhase(entryId);
  const discRef = useRef<HTMLSpanElement>(null);
  useVinylSpinDown(discRef, phase);

  const href = normalizeExternalUrl(song.url);
  const offlineCover = useStoredImageUrl(song.coverImageId);
  const cover = offlineCover ?? normalizeExternalUrl(song.coverUrl);
  const [coverFailed, setCoverFailed] = useState(false);
  useEffect(() => setCoverFailed(false), [cover]);
  const showCover = Boolean(cover) && !coverFailed;

  const engaged = phase === 'spinning_up' || phase === 'playing';
  return (
    <div className="mt-3 flex items-center gap-3 rounded-xl bg-subtle/60 px-3 py-2">
      <button
        type="button"
        onClick={onOpenStage}
        aria-pressed={engaged}
        aria-label={`打开「${song.title}」的听歌舞台`}
        data-vinyl-id={entryId}
        data-phase={phase}
        className="vinyl-player relative h-[46px] w-[80px] shrink-0 rounded-lg transition-transform duration-150 ease-soft active:scale-[0.97]"
      >
        {/* 黑胶圆碟：静止半藏封套，在响时滑出并慢转（沟槽/光泽/纸标/针孔纯 CSS） */}
        <span aria-hidden className="vinyl-disc absolute left-[24px] top-1/2 h-[42px] w-[42px] -translate-y-1/2">
          <span ref={discRef} className="vinyl-disc-spin block h-full w-full rounded-full">
            <span className="vinyl-label" />
          </span>
        </span>
        {/* 封套：离线封面优先，加载失败回退牛皮纸 B 压纹 */}
        <span
          aria-hidden
          className={`vinyl-sleeve absolute left-0 top-1/2 h-[44px] w-[44px] -translate-y-1/2 overflow-hidden rounded-[6px] ${
            showCover ? 'vinyl-sleeve-cover' : ''
          }`}
        >
          {showCover ? (
            <img
              src={cover}
              alt=""
              loading="lazy"
              draggable={false}
              onError={() => setCoverFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <span className="vinyl-sleeve-b font-serif">B</span>
          )}
        </span>
        {/* 1.5px 暖铜单线唱臂：支点右上，playing 旋落搭在唱片沟槽上 */}
        <svg
          aria-hidden
          className="vinyl-tonearm absolute -right-[3px] -top-[4px]"
          width="30"
          height="34"
          viewBox="0 0 30 34"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="24" cy="5" r="2.4" />
          <path d="M24 7.4 V16 L14.5 27" />
          <path d="M14.5 27 L12 29.5" />
        </svg>
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate text-ui font-medium text-primary">{song.title}</p>
        {song.artist && <p className="truncate text-meta text-muted">{song.artist}</p>}
      </div>
      {phase === 'playing' && (
        <span className="flex h-3.5 shrink-0 items-center gap-[2.5px] text-secondary" aria-hidden>
          <span className="soundwave-bar h-full w-[2px] rounded-full bg-current" />
          <span className="soundwave-bar h-full w-[2px] rounded-full bg-current [animation-delay:150ms]" />
          <span className="soundwave-bar h-full w-[2px] rounded-full bg-current [animation-delay:300ms]" />
        </span>
      )}
      {href && (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="在新窗口打开原曲"
          className="shrink-0 rounded-full p-1 text-muted transition duration-150 ease-soft hover:text-primary active:scale-[0.97]"
        >
          <ArrowUpRight size={15} />
        </a>
      )}
    </div>
  );
}