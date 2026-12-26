import { useRef } from 'react';
import { animate, useMotionValue } from 'framer-motion';
import {
  EDGE_SWIPE_CLOSE_PX,
  EDGE_SWIPE_VELOCITY,
  EDGE_SWIPE_ZONE_PX,
  SPRING_DRAWER,
} from '../utils/motion';

interface UseEdgeSwipeDismissOptions {
  /** Called when the swipe exceeds distance or velocity threshold */
  onClose: () => void;
  /** Disable gesture tracking (e.g. while zoomed in) */
  disabled?: boolean;
  /** Allow horizontal swipe-right from anywhere (not just the left edge) */
  allowFullSurfaceRight?: boolean;
  /** Also allow vertical swipe-down to dismiss */
  allowSwipeDown?: boolean;
  /** Distance threshold in pixels to commit close */
  thresholdPx?: number;
}

/**
 * High-performance touch edge-swipe dismiss controller powered by Framer Motion values.
 * Drives transforms directly on the compositor thread with zero React re-renders per frame.
 */
export function useEdgeSwipeDismiss({
  onClose,
  disabled = false,
  allowFullSurfaceRight = false,
  allowSwipeDown = false,
  thresholdPx = EDGE_SWIPE_CLOSE_PX,
}: UseEdgeSwipeDismissOptions) {
  const x = useMotionValue(0);
  const y = useMotionValue(0);

  const stateRef = useRef<{
    active: boolean;
    axis: 'x' | 'y' | null;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    lastTime: number;
    vx: number;
    vy: number;
    startedFromEdge: boolean;
  }>({
    active: false,
    axis: null,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    lastTime: 0,
    vx: 0,
    vy: 0,
    startedFromEdge: false,
  });

  const resetPosition = () => {
    animate(x, 0, SPRING_DRAWER);
    animate(y, 0, SPRING_DRAWER);
  };

  const onTouchStart = (e: React.TouchEvent) => {
    if (disabled || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (!t) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [data-swipe-ignore="true"]')) {
      return;
    }

    const fromEdge = t.clientX <= EDGE_SWIPE_ZONE_PX;
    stateRef.current = {
      active: fromEdge || allowFullSurfaceRight || allowSwipeDown,
      axis: null,
      startX: t.clientX,
      startY: t.clientY,
      lastX: t.clientX,
      lastY: t.clientY,
      lastTime: performance.now(),
      vx: 0,
      vy: 0,
      startedFromEdge: fromEdge,
    };
  };

  const onTouchMove = (e: React.TouchEvent) => {
    const s = stateRef.current;
    if (!s.active || disabled || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (!t) return;

    const dx = t.clientX - s.startX;
    const dy = t.clientY - s.startY;
    const now = performance.now();
    const dt = Math.max(8, now - s.lastTime);
    s.vx = (t.clientX - s.lastX) / dt;
    s.vy = (t.clientY - s.lastY) / dt;
    s.lastX = t.clientX;
    s.lastY = t.clientY;
    s.lastTime = now;

    if (!s.axis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.15 && (s.startedFromEdge || (allowFullSurfaceRight && dx > 0))) {
        s.axis = 'x';
      } else if (allowSwipeDown && dy > 0 && Math.abs(dy) > Math.abs(dx) * 1.15) {
        s.axis = 'y';
      } else {
        s.active = false;
        return;
      }
    }

    if (s.axis === 'x') {
      // Resistance if dragging left past 0
      const clampedX = dx >= 0 ? dx : dx * 0.16;
      x.set(clampedX);
    } else if (s.axis === 'y') {
      const clampedY = dy >= 0 ? dy : dy * 0.16;
      y.set(clampedY);
    }
  };

  const onTouchEnd = () => {
    const s = stateRef.current;
    if (!s.active) return;
    const committedAxis = s.axis;
    s.active = false;
    s.axis = null;

    if (committedAxis === 'x') {
      const dist = x.get();
      if (dist > thresholdPx || (dist > 36 && s.vx > EDGE_SWIPE_VELOCITY)) {
        onClose();
        return;
      }
    } else if (committedAxis === 'y') {
      const dist = y.get();
      if (dist > thresholdPx + 14 || (dist > 44 && s.vy > EDGE_SWIPE_VELOCITY)) {
        onClose();
        return;
      }
    }

    resetPosition();
  };

  const onTouchCancel = () => {
    stateRef.current.active = false;
    stateRef.current.axis = null;
    resetPosition();
  };

  return {
    x,
    y,
    resetPosition,
    handlers: {
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel,
    },
  };
}
