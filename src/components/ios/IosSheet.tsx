import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';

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
 * Uniform iOS Bottom Sheet (mobile) / Centered Sheet Modal (sm+) inspired by Konsta UI Sheet & Apple HIG.
 * Portaled to document.body so parent transforms/animations (e.g. ViewTransition) never trap position: fixed.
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
  useEffect(() => {
    if (!open) return;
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

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] bg-black/50 backdrop-blur-sm animate-backdrop-in flex items-end sm:items-center justify-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`w-full ${maxWidthClass} rounded-t-[28px] sm:rounded-[26px] overflow-hidden flex flex-col max-h-[90dvh] animate-sheet-in`}
        style={{
          backgroundColor: 'var(--ios-bg)',
          border: '1px solid var(--ios-separator)',
          boxShadow: 'var(--ios-shadow-sheet)',
        }}
        onClick={e => e.stopPropagation()}
      >
        {/* Mobile Grabber */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div
            className="w-9 h-1 rounded-full"
            style={{ backgroundColor: 'var(--ios-separator-strong)' }}
          />
        </div>

        {/* Sheet Navigation Bar */}
        <div
          className="px-4 py-2.5 flex items-center justify-between gap-2 border-b shrink-0"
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
                className="text-sm font-medium min-h-[44px] sm:min-h-[36px] px-1 flex items-center"
                style={{ color: 'var(--ios-blue)' }}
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
                className="text-sm font-semibold min-h-[44px] sm:min-h-[36px] px-1 flex items-center"
                style={{ color: 'var(--ios-blue)' }}
              >
                Done
              </button>
            )}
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
      </div>
    </div>,
    document.body
  );
};
