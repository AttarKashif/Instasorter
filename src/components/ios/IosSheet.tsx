import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useTransform } from 'framer-motion';
import { useEdgeSwipeDismiss } from '../../hooks/useEdgeSwipeDismiss';
import {
  backdropVariants,
  dialogDesktopVariants,
  mobileSheetVariants,
} from '../../utils/motion';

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
 * Uniform iOS Bottom Sheet (mobile, swipe-down to dismiss) / Centered Spring Dialog (sm+).
 * Powered by Framer Motion AnimatePresence so both opening and closing stay buttery smooth.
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

  const sheetSwipe = useEdgeSwipeDismiss({
    onClose,
    disabled: isDesktop,
    allowSwipeDown: true,
    thresholdPx: 88,
  });
  const backdropFade = useTransform(sheetSwipe.y, (vy: number) => {
    const safeY = Number.isFinite(vy) ? vy : 0;
    return Math.min(1, Math.max(0, 1 - Math.max(0, safeY) / 320));
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 640px)');
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener?.('change', sync);
    return () => mq.removeEventListener?.('change', sync);
  }, []);

  useEffect(() => {
    if (!open) return;
    sheetSwipe.y.set(0);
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
  }, [open, onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="ios-sheet-backdrop"
          variants={backdropVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4"
          onClick={onClose}
        >
          <motion.div
            aria-hidden="true"
            style={isDesktop ? undefined : { opacity: backdropFade }}
            className="absolute inset-0 bg-black/50 backdrop-blur-sm pointer-events-none"
          />
          <motion.div
            key="ios-sheet-panel"
            role="dialog"
            aria-modal="true"
            aria-label={title}
            variants={isDesktop ? dialogDesktopVariants : mobileSheetVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            className={`relative z-10 w-full ${maxWidthClass} max-h-[90dvh] flex flex-col`}
            onClick={e => e.stopPropagation()}
          >
            <motion.div
              className="w-full rounded-t-[20px] sm:rounded-[16px] overflow-hidden flex flex-col max-h-[90dvh] will-change-transform"
              style={{
                y: isDesktop ? 0 : sheetSwipe.y,
                backgroundColor: 'var(--ios-surface)',
                border: '1px solid var(--ios-separator)',
                boxShadow: 'var(--ios-shadow-sheet)',
              }}
            >
            {/* Mobile Grabber + Header handle swipe-down-to-close */}
            <div {...sheetSwipe.handlers} className="shrink-0 touch-none sm:touch-auto">
              <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0 cursor-grab active:cursor-grabbing">
                <div
                  className="w-9 h-1 rounded-full"
                  style={{ backgroundColor: 'var(--ios-separator-strong)' }}
                />
              </div>

              {/* Sheet Navigation Bar */}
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
            </div>

            {/* Scrollable Sheet Content */}
            <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
              {children}
            </div>

            {/* Optional Sticky Footer */}
            {footer && (
              <div
                className="px-4 sm:px-5 pt-3 pb-[calc(18px+env(safe-area-inset-bottom,0px))] sm:pb-4 border-t shrink-0"
                style={{
                  backgroundColor: 'var(--ios-surface)',
                  borderColor: 'var(--ios-separator)',
                }}
              >
                {footer}
              </div>
            )}
            {!footer && (
              <div className="pb-[env(safe-area-inset-bottom,0px)] shrink-0" />
            )}
            </motion.div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
