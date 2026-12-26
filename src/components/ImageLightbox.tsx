import { useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useStoredImageUrl } from '../hooks/useObjectUrl';

interface ImageLightboxProps {
  imageIds: string[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}

/** 暗幕灯箱：← / → 切换，Esc 关闭，关闭后焦点回位（spec §4.1.5） */
export function ImageLightbox({ imageIds, index, onIndexChange, onClose }: ImageLightboxProps) {
  const url = useStoredImageUrl(imageIds[index]);
  const closeRef = useRef<HTMLButtonElement>(null);
  const count = imageIds.length;

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    return () => previousFocus?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      } else if (event.key === 'ArrowLeft' && count > 1) {
        event.preventDefault();
        onIndexChange((index - 1 + count) % count);
      } else if (event.key === 'ArrowRight' && count > 1) {
        event.preventDefault();
        onIndexChange((index + 1) % count);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [index, count, onClose, onIndexChange]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`图片预览 ${index + 1} / ${count}`}
      className="fade-in fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <button
        ref={closeRef}
        type="button"
        onClick={onClose}
        aria-label="关闭图片预览"
        className="absolute right-4 top-4 rounded-full p-2 text-white/70 transition-colors hover:bg-white/10 hover:text-white"
      >
        <X size={20} />
      </button>
      {url ? (
        <img
          key={imageIds[index]}
          src={url}
          alt={`印记图片 ${index + 1} / ${count}`}
          className="modal-enter max-h-[86vh] max-w-[92vw] rounded-lg object-contain"
          onClick={(event) => event.stopPropagation()}
        />
      ) : (
        <div className="h-64 w-64 animate-pulse rounded-lg bg-white/10" aria-hidden />
      )}
      {count > 1 && (
        <>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onIndexChange((index - 1 + count) % count);
            }}
            aria-label="上一张"
            className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full p-2 text-white/70 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ChevronLeft size={22} />
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onIndexChange((index + 1) % count);
            }}
            aria-label="下一张"
            className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-2 text-white/70 transition-colors hover:bg-white/10 hover:text-white"
          >
            <ChevronRight size={22} />
          </button>
          <span className="absolute bottom-5 left-1/2 -translate-x-1/2 text-meta tabular-nums text-white/70">
            {index + 1} / {count}
          </span>
        </>
      )}
    </div>
  );
}