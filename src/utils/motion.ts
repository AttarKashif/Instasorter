import type { Transition, Variants } from 'framer-motion';

/**
 * Unified spring physics presets used across the app.
 * Paired with the CSS custom properties in src/index.css so both
 * CSS-only transitions and Framer Motion keyframes share the same feel.
 */
export const SPRING_SNAPPY: Transition = {
  type: 'spring',
  stiffness: 520,
  damping: 36,
  mass: 0.72,
};

export const SPRING_SOFT: Transition = {
  type: 'spring',
  stiffness: 340,
  damping: 30,
  mass: 0.88,
};

export const SPRING_BOUNCE: Transition = {
  type: 'spring',
  stiffness: 460,
  damping: 20,
  mass: 0.68,
};

export const SPRING_DRAWER: Transition = {
  type: 'spring',
  stiffness: 390,
  damping: 38,
  mass: 0.85,
};

export const SPRING_SHEET: Transition = {
  type: 'spring',
  stiffness: 380,
  damping: 34,
  mass: 0.82,
};

export const SPRING_GENTLE: Transition = {
  type: 'spring',
  stiffness: 260,
  damping: 28,
  mass: 1,
};

/** Smooth ease-out curve matching --ease-smooth in src/index.css */
export const EASE_SMOOTH = [0.22, 1, 0.36, 1] as const;

/** Back-out easing tuned for crisp exits */
export const EASE_EXIT = [0.32, 0, 0.67, 0] as const;

export const backdropVariants: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
  },
  exit: {
    opacity: 0,
    transition: { duration: 0.18, ease: EASE_EXIT },
  },
};

export const dialogDesktopVariants: Variants = {
  hidden: { opacity: 0, scale: 0.93, y: 14 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: SPRING_SOFT,
  },
  exit: {
    opacity: 0,
    scale: 0.95,
    y: 10,
    transition: { duration: 0.16, ease: EASE_EXIT },
  },
};

export const mobileSheetVariants: Variants = {
  hidden: { y: '100%', opacity: 0.92 },
  visible: {
    y: 0,
    opacity: 1,
    transition: SPRING_SHEET,
  },
  exit: {
    y: '100%',
    opacity: 0.85,
    transition: { duration: 0.22, ease: [0.32, 0, 0.67, 0] },
  },
};

export const drawerSlideOverVariants: Variants = {
  hidden: { x: '100%', opacity: 0.85 },
  visible: {
    x: 0,
    opacity: 1,
    transition: SPRING_DRAWER,
  },
  exit: {
    x: '100%',
    opacity: 0.8,
    transition: { duration: 0.22, ease: [0.32, 0, 0.67, 0] },
  },
};

export const lightboxBackdropVariants: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { duration: 0.24, ease: [0.16, 1, 0.3, 1] },
  },
  exit: {
    opacity: 0,
    transition: { duration: 0.2, ease: EASE_EXIT },
  },
};

export const lightboxMediaVariants: Variants = {
  hidden: { opacity: 0, scale: 0.94 },
  visible: {
    opacity: 1,
    scale: 1,
    transition: SPRING_SOFT,
  },
  exit: {
    opacity: 0,
    scale: 0.92,
    transition: { duration: 0.18, ease: EASE_EXIT },
  },
};

export const staggerItemVariants: Variants = {
  hidden: { opacity: 0, y: 18, scale: 0.96 },
  visible: (index: number = 0) => ({
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      ...SPRING_SOFT,
      delay: Math.min(index, 8) * 0.032,
    },
  }),
};

export const creatorCardVariants: Variants = {
  hidden: { opacity: 0, y: 14, scale: 0.985 },
  visible: (index: number = 0) => ({
    opacity: 1,
    y: 0,
    scale: 1,
    transition: {
      ...SPRING_SOFT,
      delay: Math.min(index, 10) * 0.03,
    },
  }),
};

export const popoverVariants: Variants = {
  hidden: { opacity: 0, scale: 0.92, y: -6 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: SPRING_SNAPPY,
  },
  exit: {
    opacity: 0,
    scale: 0.94,
    y: -4,
    transition: { duration: 0.13, ease: EASE_EXIT },
  },
};

export const popoverUpVariants: Variants = {
  hidden: { opacity: 0, scale: 0.92, y: 10 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: SPRING_SNAPPY,
  },
  exit: {
    opacity: 0,
    scale: 0.95,
    y: 6,
    transition: { duration: 0.14, ease: EASE_EXIT },
  },
};

export const floatingBarVariants: Variants = {
  hidden: { opacity: 0, y: 28, scale: 0.95 },
  visible: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: SPRING_SHEET,
  },
  exit: {
    opacity: 0,
    y: 22,
    scale: 0.96,
    transition: { duration: 0.18, ease: EASE_EXIT },
  },
};

export const collapseVariants: Variants = {
  hidden: { opacity: 0, y: -6, scaleY: 0.96 },
  visible: {
    opacity: 1,
    y: 0,
    scaleY: 1,
    transition: { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
  },
  exit: {
    opacity: 0,
    y: -4,
    scaleY: 0.96,
    transition: { duration: 0.14, ease: EASE_EXIT },
  },
};

export const directionalPostVariants: Variants = {
  enter: (dir: number) => ({
    opacity: 0,
    x: dir > 0 ? 32 : dir < 0 ? -32 : 0,
    scale: 0.988,
  }),
  center: {
    opacity: 1,
    x: 0,
    scale: 1,
    transition: SPRING_SOFT,
  },
  exit: (dir: number) => ({
    opacity: 0,
    x: dir > 0 ? -24 : dir < 0 ? 24 : 0,
    scale: 0.988,
    transition: { duration: 0.16, ease: EASE_EXIT },
  }),
};

/** Left-edge swipe threshold in pixels for mobile slide-over dismiss */
export const EDGE_SWIPE_ZONE_PX = 40;
export const EDGE_SWIPE_CLOSE_PX = 96;
export const EDGE_SWIPE_VELOCITY = 0.55; // px/ms

/**
 * Compute viewport stagger index that resets smoothly per visual batch
 * so large pages (60+ cards) stay crisp and never wait seconds to appear.
 */
export function getViewportStaggerIndex(idx: number, batch = 10): number {
  return idx % batch;
}

