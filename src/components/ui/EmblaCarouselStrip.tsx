import React, { useCallback, useEffect, useState } from 'react';
import useEmblaCarousel from 'embla-carousel-react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface EmblaCarouselProps {
  children: React.ReactNode[];
  activeIndex?: number;
  onIndexChange?: (index: number) => void;
  ariaLabel?: string;
  showArrows?: boolean;
  showDots?: boolean;
  className?: string;
  slideClassName?: string;
}

/**
 * Momentum-physics carousel powered by embla-carousel-react.
 * Syncs bidirectionally with activeIndex and supports touch drag, wheel, and arrows.
 */
export const EmblaCarousel: React.FC<EmblaCarouselProps> = ({
  children,
  activeIndex,
  onIndexChange,
  ariaLabel = 'Media carousel',
  showArrows = true,
  showDots = true,
  className = '',
  slideClassName = 'flex-[0_0_100%] min-w-0',
}) => {
  const [emblaRef, emblaApi] = useEmblaCarousel({
    align: 'center',
    loop: false,
    skipSnaps: false,
    startIndex: activeIndex ?? 0,
  });
  const [selectedIndex, setSelectedIndex] = useState(activeIndex ?? 0);
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(children.length > 1);

  const syncState = useCallback(() => {
    if (!emblaApi) return;
    const idx = emblaApi.selectedScrollSnap();
    setSelectedIndex(idx);
    setCanPrev(emblaApi.canScrollPrev());
    setCanNext(emblaApi.canScrollNext());
    onIndexChange?.(idx);
  }, [emblaApi, onIndexChange]);

  useEffect(() => {
    if (!emblaApi) return;
    emblaApi.on('select', syncState);
    emblaApi.on('reInit', syncState);
    return () => {
      emblaApi.off('select', syncState);
      emblaApi.off('reInit', syncState);
    };
  }, [emblaApi, syncState]);

  useEffect(() => {
    if (!emblaApi || typeof activeIndex !== 'number') return;
    if (emblaApi.selectedScrollSnap() !== activeIndex) {
      emblaApi.scrollTo(activeIndex);
    }
  }, [emblaApi, activeIndex]);

  return (
    <div
      className={`relative group ${className}`}
      role="region"
      aria-roledescription="carousel"
      aria-label={ariaLabel}
    >
      <div className="overflow-hidden h-full" ref={emblaRef}>
        <div className="flex h-full touch-pan-y">
          {children.map((slide, idx) => (
            <div key={idx} className={slideClassName}>
              {slide}
            </div>
          ))}
        </div>
      </div>

      {showArrows && children.length > 1 && (
        <>
          <button
            type="button"
            disabled={!canPrev}
            onClick={() => emblaApi?.scrollPrev()}
            aria-label="Previous slide"
            className="hidden sm:flex absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full items-center justify-center bg-black/55 text-white backdrop-blur-sm transition-opacity hover:bg-black/75 disabled:opacity-0 disabled:pointer-events-none"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={!canNext}
            onClick={() => emblaApi?.scrollNext()}
            aria-label="Next slide"
            className="hidden sm:flex absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full items-center justify-center bg-black/55 text-white backdrop-blur-sm transition-opacity hover:bg-black/75 disabled:opacity-0 disabled:pointer-events-none"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </>
      )}

      {showDots && children.length > 1 && (
        <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2 py-1 rounded-full bg-black/40 backdrop-blur-sm">
          {children.slice(0, 10).map((_, idx) => {
            const active = idx === selectedIndex;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => emblaApi?.scrollTo(idx)}
                aria-label={`Go to slide ${idx + 1}`}
                className={`h-1.5 rounded-full transition-all duration-200 ${
                  active ? 'w-4 bg-white' : 'w-1.5 bg-white/50 hover:bg-white/80'
                }`}
              />
            );
          })}
        </div>
      )}
    </div>
  );
};
