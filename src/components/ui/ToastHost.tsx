import React, { useEffect, useRef } from 'react';
import { Toaster, toast as sonnerToast } from 'sonner';
import { Undo2, CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

export interface ToastMessage {
  id: string;
  message: string;
  tone?: 'default' | 'success' | 'warning' | 'error';
  undoLabel?: string;
  onUndo?: () => void;
  durationMs?: number;
}

interface ToastHostProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

/**
 * Powered by Sonner for buttery stacking toast physics, swipe-to-dismiss,
 * and clean Undo actions while preserving the existing pushToast API.
 */
export const ToastHost: React.FC<ToastHostProps> = ({ toasts, onDismiss }) => {
  const activeIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const nextIds = new Set(toasts.map(t => t.id));

    // Dismiss any toasts removed from React state
    for (const oldId of activeIdsRef.current) {
      if (!nextIds.has(oldId)) {
        sonnerToast.dismiss(oldId);
      }
    }

    // Show newly added toasts through Sonner
    for (const t of toasts) {
      if (activeIdsRef.current.has(t.id)) continue;
      const duration = t.durationMs ?? (t.onUndo ? 5500 : 3400);
      const icon =
        t.tone === 'success' ? (
          <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-green)' }} />
        ) : t.tone === 'warning' || t.tone === 'error' ? (
          <AlertCircle
            className="w-4 h-4 shrink-0"
            style={{ color: t.tone === 'error' ? 'var(--ios-red)' : 'var(--ios-orange)' }}
          />
        ) : (
          <Info className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-blue)' }} />
        );

      sonnerToast.custom(
        () => (
          <div
            className="ios-glass w-full max-w-[420px] rounded-[16px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-[12.5px] pointer-events-auto"
            style={{
              boxShadow: 'var(--ios-shadow-sheet)',
              border: '1px solid var(--ios-separator)',
              color: 'var(--ios-label)',
            }}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {icon}
              <span className="font-medium leading-snug line-clamp-2">{t.message}</span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {t.onUndo && (
                <button
                  type="button"
                  onClick={() => {
                    t.onUndo?.();
                    sonnerToast.dismiss(t.id);
                    onDismiss(t.id);
                  }}
                  className="ios-btn-tinted px-3 py-1.5 min-h-[34px] sm:min-h-[28px] rounded-[8px] text-[11.5px] font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Undo2 className="w-3 h-3" />
                  <span>{t.undoLabel || 'Undo'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  sonnerToast.dismiss(t.id);
                  onDismiss(t.id);
                }}
                aria-label="Dismiss notification"
                className="w-9 h-9 sm:w-7 sm:h-7 rounded-[8px] flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
                style={{ color: 'var(--ios-tertiary-label)' }}
              >
                <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              </button>
            </div>
          </div>
        ),
        {
          id: t.id,
          duration,
          onDismiss: () => onDismiss(t.id),
          onAutoClose: () => onDismiss(t.id),
        }
      );
    }

    activeIdsRef.current = nextIds;
  }, [toasts, onDismiss]);

  return (
    <Toaster
      position="bottom-center"
      visibleToasts={4}
      gap={8}
      offset={88}
      mobileOffset={{ bottom: 98, left: 12, right: 12 }}
      swipeDirections={['left', 'right', 'bottom']}
      toastOptions={{
        unstyled: true,
        className: 'w-full flex justify-center',
      }}
    />
  );
};
