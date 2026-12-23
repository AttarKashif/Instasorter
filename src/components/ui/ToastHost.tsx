import React, { useEffect } from 'react';
import { Undo2, X, CheckCircle2, AlertCircle, Info } from 'lucide-react';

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

export const ToastHost: React.FC<ToastHostProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="false"
      className="fixed left-1/2 -translate-x-1/2 z-[70] w-[calc(100%-24px)] max-w-md flex flex-col gap-2 pointer-events-none bottom-[calc(88px+env(safe-area-inset-bottom,0px))] lg:bottom-6"
    >
      {toasts.map(toast => (
        <ToastItem key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  );
};

const ToastItem: React.FC<{
  toast: ToastMessage;
  onDismiss: (id: string) => void;
}> = ({ toast, onDismiss }) => {
  useEffect(() => {
    const duration = toast.durationMs ?? (toast.onUndo ? 5500 : 3200);
    const timer = window.setTimeout(() => onDismiss(toast.id), duration);
    return () => window.clearTimeout(timer);
  }, [toast.id, toast.durationMs, toast.onUndo, onDismiss]);

  const icon =
    toast.tone === 'success' ? (
      <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-green)' }} />
    ) : toast.tone === 'warning' || toast.tone === 'error' ? (
      <AlertCircle
        className="w-4 h-4 shrink-0"
        style={{ color: toast.tone === 'error' ? 'var(--ios-red)' : 'var(--ios-orange)' }}
      />
    ) : (
      <Info className="w-4 h-4 shrink-0" style={{ color: 'var(--ios-blue)' }} />
    );

  return (
    <div
      className="pointer-events-auto ios-glass animate-sheet-in rounded-[16px] px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-xs"
      style={{ boxShadow: 'var(--ios-shadow-sheet)' }}
    >
      <div className="flex items-center gap-2 min-w-0">
        {icon}
        <span className="font-medium truncate" style={{ color: 'var(--ios-label)' }}>
          {toast.message}
        </span>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {toast.onUndo && (
          <button
            type="button"
            onClick={() => {
              toast.onUndo?.();
              onDismiss(toast.id);
            }}
            className="ios-btn-tinted px-2.5 py-1.5 min-h-[30px] rounded-full text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap"
          >
            <Undo2 className="w-3 h-3" />
            <span>{toast.undoLabel || 'Undo'}</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => onDismiss(toast.id)}
          aria-label="Dismiss notification"
          className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-[var(--ios-fill)]"
          style={{ color: 'var(--ios-tertiary-label)' }}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
