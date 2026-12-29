import React, { useState, useRef, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { IosActivityIndicator } from './IosActivityIndicator';
import { SPRING_SNAPPY } from '../../utils/motion';
import { ArrowDown, CheckCircle2 } from 'lucide-react';

export interface PullToRefreshResult {
  checkedCount: number;
  verifiedCount: number;
  repairedCount: number;
  requeuedCount: number;
}

interface PullToRefreshProps {
  onRefresh: () => Promise<PullToRefreshResult | void>;
  disabled?: boolean;
  children: React.ReactNode;
}

const PULL_THRESHOLD = 56;
const MAX_PULL = 96;

export const PullToRefresh: React.FC<PullToRefreshProps> = ({
  onRefresh,
  disabled = false,
  children,
}) => {
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const startYRef = useRef<number | null>(null);
  const startXRef = useRef<number | null>(null);
  const isTrackingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const canStartPull = (target: EventTarget | null) => {
    if (disabled || isRefreshing) return false;
    if (typeof window !== 'undefined' && window.scrollY > 4) return false;
    if (target instanceof Element) {
      if (target.closest('button, a, input, select, textarea, video, [role="dialog"]')) {
        return false;
      }
    }
    return true;
  };

  const runRefresh = async () => {
    if (isRefreshing || disabled) return;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setIsRefreshing(true);
    setPullDistance(PULL_THRESHOLD);
    setStatusMessage('Re-checking cached media...');

    try {
      const res = await onRefresh();
      if (res) {
        const parts = [`Verified ${res.verifiedCount.toLocaleString()} cached`];
        if (res.repairedCount > 0) parts.push(`${res.repairedCount} restored`);
        if (res.requeuedCount > 0) parts.push(`${res.requeuedCount} re-queued`);
        setStatusMessage(parts.join(' · '));
      } else {
        setStatusMessage('Cached media status checked');
      }
    } catch {
      setStatusMessage('Could not complete media status check');
    } finally {
      setIsRefreshing(false);
      setPullDistance(0);
      timerRef.current = setTimeout(() => {
        setStatusMessage(null);
      }, 2600);
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (!canStartPull(e.target)) return;
    const t = e.touches[0];
    if (!t) return;
    startYRef.current = t.clientY;
    startXRef.current = t.clientX;
    isTrackingRef.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (startYRef.current === null || startXRef.current === null || isRefreshing) return;
    const t = e.touches[0];
    if (!t) return;
    const dy = t.clientY - startYRef.current;
    const dx = t.clientX - startXRef.current;

    if (!isTrackingRef.current) {
      if (dy <= 6 || Math.abs(dy) <= Math.abs(dx) * 1.15) {
        if (Math.abs(dx) > 12 || dy < -8) {
          startYRef.current = null;
          startXRef.current = null;
        }
        return;
      }
      isTrackingRef.current = true;
    }

    if (dy > 0 && (typeof window === 'undefined' || window.scrollY <= 4)) {
      const damped = Math.min(MAX_PULL, Math.round(Math.pow(dy, 0.84) * 0.9));
      setPullDistance(damped);
    } else {
      setPullDistance(0);
    }
  };

  const handleTouchEnd = () => {
    const pulled = pullDistance;
    startYRef.current = null;
    startXRef.current = null;
    isTrackingRef.current = false;
    if (pulled >= PULL_THRESHOLD) {
      void runRefresh();
    } else {
      setPullDistance(0);
    }
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    if (e.button !== 0 || !canStartPull(e.target)) return;
    startYRef.current = e.clientY;
    startXRef.current = e.clientX;
    isTrackingRef.current = false;
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    if (startYRef.current === null || startXRef.current === null || isRefreshing) return;
    const dy = e.clientY - startYRef.current;
    const dx = e.clientX - startXRef.current;
    if (!isTrackingRef.current) {
      if (dy > 10 && Math.abs(dy) > Math.abs(dx) * 1.2) {
        isTrackingRef.current = true;
      } else if (dy < -8) {
        startYRef.current = null;
        return;
      } else {
        return;
      }
    }
    if (dy > 0) {
      const damped = Math.min(MAX_PULL, Math.round(Math.pow(dy, 0.84) * 0.9));
      setPullDistance(damped);
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    handleTouchEnd();
  };

  const progress = Math.min(1, pullDistance / PULL_THRESHOLD);
  const readyToRelease = pullDistance >= PULL_THRESHOLD;
  const indicatorHeight = isRefreshing
    ? 44
    : pullDistance > 0
    ? Math.max(32, Math.min(68, pullDistance))
    : statusMessage
    ? 36
    : 28;

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className="relative"
    >
      {/* iOS UIRefreshControl Gesture Indicator Bar */}
      <div
        className="flex items-center justify-center overflow-hidden transition-[height] duration-200 ease-out select-none"
        style={{ height: `${indicatorHeight}px` }}
      >
        <AnimatePresence mode="wait" initial={false}>
          {isRefreshing ? (
            <motion.div
              key="ptr-refreshing"
              initial={{ opacity: 0, y: -4, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4, scale: 0.94 }}
              transition={{ duration: 0.16 }}
              className="flex items-center gap-2 text-xs font-medium"
              style={{ color: 'var(--ios-blue)' }}
              role="status"
              aria-live="polite"
            >
              <IosActivityIndicator spinning size={17} />
              <span>Checking cached media status...</span>
            </motion.div>
          ) : pullDistance > 6 ? (
            <motion.div
              key={readyToRelease ? 'ptr-ready' : 'ptr-pull'}
              initial={{ opacity: 0.7, scale: readyToRelease ? 1.1 : 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              transition={SPRING_SNAPPY}
              className="flex items-center gap-2 text-xs font-medium transition-colors"
              style={{ color: readyToRelease ? 'var(--ios-blue)' : 'var(--ios-secondary-label)' }}
            >
              <IosActivityIndicator progress={progress} size={17} />
              <span>
                {readyToRelease ? 'Release to verify cached media' : 'Pull to verify cached media'}
              </span>
            </motion.div>
          ) : statusMessage ? (
            <motion.div
              key={statusMessage}
              initial={{ opacity: 0, y: 6, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.95 }}
              transition={SPRING_SNAPPY}
              className="flex items-center gap-1.5 text-xs font-medium tabular-nums"
              style={{ color: 'var(--ios-green)' }}
              role="status"
              aria-live="polite"
            >
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 animate-check-pop" />
              <span>{statusMessage}</span>
            </motion.div>
          ) : (
            <motion.button
              key="ptr-idle"
              type="button"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => void runRefresh()}
              disabled={disabled}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium transition-colors hover:bg-[var(--ios-fill)] disabled:opacity-40"
              style={{ color: 'var(--ios-tertiary-label)' }}
              title="Pull down or tap to verify cached media status"
            >
              <ArrowDown className="w-3 h-3" />
              <span>Pull to verify cached media</span>
            </motion.button>
          )}
        </AnimatePresence>
      </div>

      {/* Smooth rubber-band translation during pull */}
      <div
        style={{
          transform: pullDistance > 0 ? `translateY(${Math.round(pullDistance * 0.35)}px)` : 'translateY(0px)',
          transition: pullDistance > 0 ? 'none' : 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1)',
        }}
      >
        {children}
      </div>
    </div>
  );
};
