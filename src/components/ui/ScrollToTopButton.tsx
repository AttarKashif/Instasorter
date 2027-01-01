import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUp } from 'lucide-react';
import { SPRING_SNAPPY, EASE_EXIT } from '../../utils/motion';

interface ScrollToTopButtonProps {
  thresholdPx?: number;
  hasBottomBar?: boolean;
}

const RING_RADIUS = 18;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * Floating scroll-to-top button with a smooth SVG scroll-progress ring
 * that tracks reading depth and sits cleanly above mobile bottom nav.
 */
export const ScrollToTopButton: React.FC<ScrollToTopButtonProps> = ({
  thresholdPx = 900,
  hasBottomBar = false,
}) => {
  const [visible, setVisible] = useState(false);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    let ticking = false;
    const check = () => {
      ticking = false;
      const y = window.scrollY;
      setVisible(y > thresholdPx);
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      setProgress(Math.min(1, Math.max(0, y / maxScroll)));
    };
    const onScroll = () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(check);
      }
    };
    check();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [thresholdPx]);

  const scrollToTop = () => {
    const prefersReduced =
      document.documentElement.classList.contains('reduce-motion') ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: prefersReduced ? 'auto' : 'smooth' });
  };

  return (
    <AnimatePresence>
      {visible && (
        <motion.button
          key="scroll-to-top"
          type="button"
          onClick={scrollToTop}
          aria-label="Scroll to top"
          title="Back to top"
          initial={{ opacity: 0, scale: 0.8, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0, transition: SPRING_SNAPPY }}
          exit={{ opacity: 0, scale: 0.82, y: 10, transition: { duration: 0.16, ease: EASE_EXIT } }}
          whileHover={{ scale: 1.08, y: -2 }}
          whileTap={{ scale: 0.92 }}
          className={`fixed right-4 sm:right-6 z-[45] w-11 h-11 rounded-full ios-glass flex items-center justify-center ${
            hasBottomBar
              ? 'bottom-[calc(154px+env(safe-area-inset-bottom,0px))] lg:bottom-[86px]'
              : 'bottom-[calc(88px+env(safe-area-inset-bottom,0px))] lg:bottom-6'
          }`}
          style={{
            color: 'var(--ios-label)',
            boxShadow: 'var(--ios-shadow-sm)',
          }}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 44 44"
            className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none"
          >
            <circle
              cx="22"
              cy="22"
              r={RING_RADIUS}
              fill="none"
              stroke="var(--ios-separator)"
              strokeWidth="2"
            />
            <circle
              cx="22"
              cy="22"
              r={RING_RADIUS}
              fill="none"
              stroke="var(--ios-blue)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={RING_CIRCUMFERENCE * (1 - progress)}
            />
          </svg>
          <ArrowUp className="w-4 h-4 relative z-10" />
        </motion.button>
      )}
    </AnimatePresence>
  );
};
