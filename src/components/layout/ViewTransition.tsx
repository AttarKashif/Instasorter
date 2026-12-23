import React, { useEffect, useRef, useState } from 'react';

export type TransitionDirection = 'forward' | 'back' | 'fade';

interface ViewTransitionProps {
  /** Logical key identifying the current view/tab */
  transitionKey: string;
  /** Numeric rank used to determine slide direction (forward vs back) */
  order: number;
  children: React.ReactNode;
}

interface ExitingSnapshot {
  id: number;
  node: React.ReactNode;
  direction: TransitionDirection;
}

const EXIT_DURATION_MS = 230;
const ENTER_SETTLE_MS = 320;

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  if (document.documentElement.classList.contains('reduce-motion')) return true;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/**
 * Overlapping directional crossfade + slide stage between navigation views.
 * Renders the outgoing view snapshot alongside the incoming view on the same
 * CSS grid cell during exit so tab switches feel fluid with zero layout jump.
 * Clears the enter animation class once settled so no persistent transform/will-change
 * containing block traps position: fixed popovers, backdrops, or sheets inside views.
 */
export const ViewTransition: React.FC<ViewTransitionProps> = ({
  transitionKey,
  order,
  children,
}) => {
  const prevKeyRef = useRef(transitionKey);
  const prevOrderRef = useRef(order);
  const prevNodeRef = useRef<React.ReactNode>(children);
  const seqRef = useRef(0);

  const [direction, setDirection] = useState<TransitionDirection>('fade');
  const [exiting, setExiting] = useState<ExitingSnapshot | null>(null);
  const [hasMounted, setHasMounted] = useState(false);
  const [isAnimatingEnter, setIsAnimatingEnter] = useState(() => !prefersReducedMotion());

  useEffect(() => {
    setHasMounted(true);
    if (prefersReducedMotion()) {
      setIsAnimatingEnter(false);
      return;
    }
    const timer = window.setTimeout(() => setIsAnimatingEnter(false), ENTER_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (prevKeyRef.current === transitionKey) {
      prevNodeRef.current = children;
      return;
    }

    const nextDirection: TransitionDirection =
      order > prevOrderRef.current
        ? 'forward'
        : order < prevOrderRef.current
        ? 'back'
        : 'fade';

    const outgoingNode = prevNodeRef.current;

    prevKeyRef.current = transitionKey;
    prevOrderRef.current = order;
    prevNodeRef.current = children;

    if (prefersReducedMotion()) {
      setDirection('fade');
      setExiting(null);
      setIsAnimatingEnter(false);
      return;
    }

    const id = ++seqRef.current;
    setDirection(nextDirection);
    setIsAnimatingEnter(true);
    setExiting({ id, node: outgoingNode, direction: nextDirection });

    const exitTimer = window.setTimeout(() => {
      setExiting(curr => (curr && curr.id === id ? null : curr));
    }, EXIT_DURATION_MS);

    const enterTimer = window.setTimeout(() => {
      setIsAnimatingEnter(false);
    }, ENTER_SETTLE_MS);

    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(enterTimer);
    };
  }, [transitionKey, order, children]);

  const enterClass = !isAnimatingEnter
    ? ''
    : !hasMounted
    ? 'animate-view-enter'
    : direction === 'forward'
    ? 'view-enter-forward'
    : direction === 'back'
    ? 'view-enter-back'
    : 'view-enter-fade';

  const exitClass =
    exiting?.direction === 'forward'
      ? 'view-exit-forward'
      : exiting?.direction === 'back'
      ? 'view-exit-back'
      : 'view-exit-fade';

  return (
    <div className="relative grid overflow-x-clip">
      {exiting && (
        <div
          key={`exit-${exiting.id}`}
          aria-hidden="true"
          className={`col-start-1 row-start-1 min-w-0 ${exitClass}`}
        >
          {exiting.node}
        </div>
      )}
      <div
        key={`enter-${transitionKey}`}
        className={`col-start-1 row-start-1 min-w-0 ${enterClass}`}
      >
        {children}
      </div>
    </div>
  );
};
