import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import type { JournalEntry } from '../types/journal';
import { Composer } from './Composer';

interface EditModalProps {
  entry: JournalEntry;
  onClose: () => void;
  onSaved: (entry: JournalEntry) => void;
}

/** 编辑弹层：复用记录框全部能力，保留原创建时间（spec §4.1.5） */
export function EditModal({ entry, onClose, onSaved }: EditModalProps) {
  const closeRef = useRef<HTMLButtonElement>(null);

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
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="编辑印记"
        className="modal-enter max-h-[86vh] w-full max-w-[640px] overflow-y-auto rounded-2xl border border-hairline bg-[var(--bg-surface)] p-5 shadow-2xl sm:p-6"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center pb-4">
          <h2 className="font-serif text-[17px] font-medium text-primary">编辑印记</h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="关闭编辑"
            className="ml-auto rounded-full p-1.5 text-muted transition-colors hover:bg-subtle hover:text-primary"
          >
            <X size={16} />
          </button>
        </div>
        <Composer
          key={entry.id}
          entry={entry}
          variant="plain"
          autoFocus
          onSaved={onSaved}
          onCancel={onClose}
        />
      </div>
    </div>
  );
}
