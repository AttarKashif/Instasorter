import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Drawer } from 'vaul';
import { AnimatePresence, motion } from 'framer-motion';
import { backdropVariants, dialogDesktopVariants } from '../../utils/motion';

interface IosSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  leftAction?: React.ReactNode;
  rightAction?: React.ReactNode;
  footer?: React.ReactNode;
  maxWidthClass?: string;
  children: React.ReactNode;
}

/**
 * Uniform iOS Bottom Sheet (mobile, powered by Vaul with native drag-to-close physics)
 * and Centered Spring Dialog (sm+ desktop, powered by Framer Motion).
 */
export const IosSheet: React.FC<IosSheetProps> = ({
  open,
  onClose,
  title,
  leftAction,
  rightAction,
  footer,
  maxWidthClass = 'max-w-md',
  children,
}) => {
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 640 : true
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 640px)');
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  useEffect(() => {
    if (!open || !isDesktop) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKey);
    };
  }, [open, isDesktop, onClose]);

  const headerBar = (
    <div
      className="px-4 sm:px-5 py-3 flex items-center justify-between gap-2 border-b shrink-0"
      style={{
        backgroundColor: 'var(--ios-surface)',
        borderColor: 'var(--ios-separator)',
      }}
    >
      <div className="min-w-[68px] flex justify-start">
        {leftAction || (
          <button
            type="button"
            onClick={onClose}
            className="text-[13px] font-medium min-h-[40px] sm:min-h-[34px] px-1 flex items-center active:opacity-60 transition-opacity"
            style={{ color: 'var(--ios-secondary-label)' }}
          >
            Cancel
          </button>
        )}
      </div>

      <h3
        className="ios-display text-[15px] font-bold truncate text-center"
        style={{ color: 'var(--ios-label)' }}
      >
        {title}
      </h3>

      <div className="min-w-[68px] flex justify-end">
        {rightAction || (
          <button
            type="button"
            onClick={onClose}
            className="text-[13px] font-semibold min-h-[40px] sm:min-h-[34px] px-1 flex items-center active:opacity-60 transition-opacity"
            style={{ color: 'var(--ios-blue)' }}
          >
            Done
          </button>
        )}
      </div>
    </div>
  );

  // Mobile: native Vaul bottom sheet with physics drag-to-close
  if (!isDesktop) {
    return (
      <Drawer.Root
        open={open}
        onOpenChange={nextOpen => {
          if (!nextOpen) onClose();
        }}
        shouldScaleBackground={false}
      >
        <Drawer.Portal>
          <Drawer.Overlay className="fixed inset-0 z-[70] bg-black/50 backdrop-blur-sm" />
          <Drawer.Content
            aria-label={title}
            className={`fixed inset-x-0 bottom-0 z-[71] mx-auto w-full ${maxWidthClass} max-h-[92dvh] rounded-t-[24px] overflow-hidden flex flex-col focus:outline-none`}
            style={{
              backgroundColor: 'var(--ios-surface)',
              borderTop: '1px solid var(--ios-separator)',
              boxShadow: 'var(--ios-shadow-sheet)',
            }}
          >
            <Drawer.Title className="sr-only">{title}</Drawer.Title>
            <div className="flex justify-center pt-2.5 pb-1 shrink-0 cursor-grab active:cursor-grabbing">
              <div
                className="w-10 h-1.5 rounded-full"
                style={{ backgroundColor: 'var(--ios-separator-strong)' }}
              />
            </div>
            {headerBar}
            <div className="p-4 overflow-y-auto flex-1 space-y-4 overscroll-contain">
              {children}
            </div>
            {footer ? (
              <div
                className="px-4 pt-3 pb-[calc(18px+env(safe-area-inset-bottom,0px))] border-t shrink-0"
                style={{
                  backgroundColor: 'var(--ios-surface)',
                  borderColor: 'var(--ios-separator)',
                }}
              >
                {footer}
              </div>
            ) : (
              <div className="pb-[env(safe-area-inset-bottom,0px)] shrink-0" />
            )}
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>
    );
  }

  if (typeof document === 'undefined') return null;

  // Desktop: centered Framer Motion spring dialog
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="ios-sheet-backdrop"
          variants={backdropVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
          onClick={onClose}
        >
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-black/50 backdrop-blur-sm pointer-events-none"
          />
          <motion.div
            key="ios-sheet-panel"
            role="dialog"
            aria-modal="true"
            aria-label={title}
            variants={dialogDesktopVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            className={`relative z-10 w-full ${maxWidthClass} max-h-[88dvh] rounded-[20px] overflow-hidden flex flex-col will-change-transform`}
            style={{
              backgroundColor: 'var(--ios-surface)',
              border: '1px solid var(--ios-separator)',
              boxShadow: 'var(--ios-shadow-sheet)',
            }}
            onClick={e => e.stopPropagation()}
          >
            {headerBar}
            <div className="p-5 overflow-y-auto flex-1 space-y-4">
              {children}
            </div>
            {footer && (
              <div
                className="px-5 py-4 border-t shrink-0"
                style={{
                  backgroundColor: 'var(--ios-surface)',
                  borderColor: 'var(--ios-separator)',
                }}
              >
                {footer}
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
