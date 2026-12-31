import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Undo2, X, CheckCircle2, AlertCircle, Info } from 'lucide-react';
import { SPRING_BOUNCE, SPRING_SNAPPY } from '../../utils/motion';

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
  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="false"
      className="fixed left-1/2 -translate-x-1/2 z-[70] w-[calc(100%-24px)] max-w-md flex flex-col gap-2 pointer-events-none bottom-[calc(94px+env(safe-area-inset-bottom,0px))] lg:bottom-6"
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {toasts.map(toast => (
          <ToastItem key={toast.id} toast={toast} onDismiss={onDismiss} />
        ))}
      </AnimatePresence>
    </div>
  );
};

const ToastItem = React.forwardRef<
  HTMLDivElement,
  {
    toast: ToastMessage;
    onDismiss: (id: string) => void;
  }
>(({ toast, onDismiss }, ref) => {
  const duration = toast.durationMs ?? (toast.onUndo ? 5500 : 3200);

  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(toast.id), duration);
    return () => window.clearTimeout(timer);
  }, [toast.id, duration, onDismiss]);

  const accentColor =
    toast.tone === 'success'
      ? 'var(--ios-green)'
      : toast.tone === 'error'
      ? 'var(--ios-red)'
      : toast.tone === 'warning'
      ? 'var(--ios-orange)'
      : 'var(--ios-blue)';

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
    <motion.div
      ref={ref}
      layout
      drag="x"
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.6}
      onDragEnd={(_, info) => {
        if (Math.abs(info.offset.x) > 84 || Math.abs(info.velocity.x) > 420) {
          onDismiss(toast.id);
        }
      }}
      initial={{ opacity: 0, y: 24, scale: 0.92 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 12, scale: 0.94, transition: { duration: 0.16, ease: [0.32, 0, 0.67, 0] } }}
      transition={SPRING_SNAPPY}
      className="pointer-events-auto relative overflow-hidden ios-glass rounded-[18px] px-4 py-3 flex items-center justify-between gap-3 text-[12.5px] will-change-transform touch-pan-y cursor-grab active:cursor-grabbing"
      style={{ boxShadow: 'var(--ios-shadow-sheet)' }}
    >
      <div className="flex items-center gap-2 min-w-0">
        <motion.span
          initial={{ scale: 0.5, rotate: -12 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={SPRING_BOUNCE}
          className="inline-flex shrink-0"
        >
          {icon}
        </motion.span>
        <span className="font-medium truncate" style={{ color: 'var(--ios-label)' }}>
          {toast.message}
        </span>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        {toast.onUndo && (
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            onClick={() => {
              toast.onUndo?.();
              onDismiss(toast.id);
            }}
            className="ios-btn-tinted px-2.5 py-1.5 min-h-[30px] rounded-full text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap"
          >
            <Undo2 className="w-3 h-3" />
            <span>{toast.undoLabel || 'Undo'}</span>
          </motion.button>
        )}
        <motion.button
          type="button"
          whileTap={{ scale: 0.86 }}
          onClick={() => onDismiss(toast.id)}
          aria-label="Dismiss notification"
          className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-[var(--ios-fill)] transition-colors"
          style={{ color: 'var(--ios-tertiary-label)' }}
        >
          <X className="w-3.5 h-3.5" />
        </motion.button>
      </div>
      <motion.div
        aria-hidden="true"
        initial={{ scaleX: 1 }}
        animate={{ scaleX: 0 }}
        transition={{ duration: duration / 1000, ease: 'linear' }}
        className="absolute bottom-0 inset-x-0 h-[2px] origin-left opacity-70"
        style={{ backgroundColor: accentColor }}
      />
    </motion.div>
  );
});

ToastItem.displayName = 'ToastItem';
