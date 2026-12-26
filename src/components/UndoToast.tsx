import { Undo2 } from 'lucide-react';
import type { JournalEntry } from '../types/journal';
import { useStoredImageUrl } from '../hooks/useObjectUrl';

export interface ToastData {
  message: string;
}

/** 非删除类系统反馈（导入结果 / 复制正文等）：轻巧极简文字提示 */
export function NoticeToast({ toast }: { toast: ToastData }) {
  return (
    <div
      role="status"
      className="toast-enter pointer-events-auto flex items-center gap-3 rounded-full border border-hairline bg-surface px-4 py-2.5 shadow-lg"
    >
      <span className="text-ui text-primary">{toast.message}</span>
    </div>
  );
}

const RING_RADIUS = 34;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * 零文字撤销微缩卡（Side B spec §3）：右下角浮现被删卡片的微缩缩略
 * （照片或几道极细纸纹线），外圈 5 秒平滑收缩的 SVG 倒计时环 + 极小回撤
 * 单线图标；点击立即恢复，同步支持 Ctrl/⌘+Z。无任何文字。
 */
export function UndoToast({ entry, onUndo }: { entry: JournalEntry; onUndo: () => void }) {
  const thumbUrl = useStoredImageUrl(entry.imageIds[0]);
  return (
    <button
      type="button"
      onClick={onUndo}
      aria-label="撤销删除"
      className="toast-enter pointer-events-auto relative h-[72px] w-[72px] rounded-full text-secondary transition-colors duration-200 hover:text-primary"
    >
      <span className="absolute inset-[7px] overflow-hidden rounded-xl border border-hairline bg-surface shadow-warm-sm">
        {thumbUrl ? (
          <img src={thumbUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          <span aria-hidden className="flex h-full w-full flex-col justify-center gap-[5px] px-3">
            <span className="h-px bg-hairline" />
            <span className="h-px bg-hairline" />
            <span className="h-px w-2/3 bg-hairline" />
          </span>
        )}
      </span>
      <svg
        aria-hidden
        className="absolute inset-0 h-full w-full -rotate-90"
        viewBox="0 0 72 72"
        fill="none"
      >
        <circle
          cx="36"
          cy="36"
          r={RING_RADIUS}
          stroke="currentColor"
          strokeOpacity="0.22"
          strokeWidth="1.5"
        />
        <circle
          cx="36"
          cy="36"
          r={RING_RADIUS}
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeDasharray={RING_CIRCUMFERENCE}
          className="undo-countdown"
        />
      </svg>
      <span className="absolute bottom-0.5 right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-surface text-primary shadow-warm-sm">
        <Undo2 size={11} strokeWidth={1.5} aria-hidden />
      </span>
    </button>
  );
}
