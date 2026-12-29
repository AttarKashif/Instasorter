import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUp } from 'lucide-react';
import { SPRING_SNAPPY, EASE_EXIT } from '../../utils/motion';

interface ScrollToTopButtonProps {
  thresholdPx?: number;
  hasBottomBar?: boolean;
}

/**
 * Quiet floating scroll-to-top button that appears only after scrolling deep
 * into a feed, sitting comfortably above mobile bottom nav and bulk bar.
 */
export const ScrollToTopButton: React.FC<ScrollToTopButtonProps> = ({
  thresholdPx = 900,
  hasBottomBar = false,
}) => {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let ticking = false;
    const check = () => {
      ticking = false;
      setVisible(window.scrollY > thresholdPx);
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
          className={`fixed right-4 sm:right-6 z-[45] w-10 h-10 rounded-full ios-glass flex items-center justify-center ${
            hasBottomBar
              ? 'bottom-[calc(154px+env(safe-area-inset-bottom,0px))] lg:bottom-[86px]'
              : 'bottom-[calc(88px+env(safe-area-inset-bottom,0px))] lg:bottom-6'
          }`}
          style={{
            color: 'var(--ios-label)',
            boxShadow: 'var(--ios-shadow-sm)',
          }}
        >
          <ArrowUp className="w-4 h-4" />
        </motion.button>
      )}
    </AnimatePresence>
  );
};
