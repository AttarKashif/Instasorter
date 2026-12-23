import React, { useLayoutEffect, useRef, useState } from 'react';

export interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
  title?: string;
  hideLabel?: boolean;
}

interface IosSegmentedControlProps<T extends string> {
  value: T;
  onChange: (value: NoInfer<T>) => void;
  options: readonly SegmentedOption<NoInfer<T>>[];
  className?: string;
  fullWidth?: boolean;
  compact?: boolean;
  ariaLabel?: string;
}

/**
 * Apple UISegmentedControl with GPU-composited sliding active pill indicator.
 */
export function IosSegmentedControl<T extends string>({
  value,
  onChange,
  options,
  className = '',
  fullWidth = false,
  compact = false,
  ariaLabel,
}: IosSegmentedControlProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [thumbStyle, setThumbStyle] = useState<{ x: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const activeBtn = btnRefs.current.get(value);
    const container = containerRef.current;
    if (!activeBtn || !container) {
      setThumbStyle(null);
      return;
    }
    setThumbStyle({
      x: activeBtn.offsetLeft,
      width: activeBtn.offsetWidth,
    });
  }, [value, options.length, compact, fullWidth]);

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`ios-segmented relative flex items-center overflow-x-auto no-scrollbar max-w-full ${
        fullWidth ? 'w-full' : 'w-fit'
      } ${className}`}
    >
      {thumbStyle && (
        <span
          aria-hidden="true"
          className="ios-segmented-item-active pointer-events-none absolute top-[3px] bottom-[3px] left-0"
          style={{
            width: thumbStyle.width,
            transform: `translate3d(${thumbStyle.x}px, 0, 0)`,
            transition: 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1), width 220ms cubic-bezier(0.16, 1, 0.3, 1)',
          }}
        />
      )}
      {options.map(opt => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            ref={el => {
              if (el) btnRefs.current.set(opt.id, el);
              else btnRefs.current.delete(opt.id);
            }}
            type="button"
            role="tab"
            aria-selected={active}
            title={opt.title || opt.label}
            onClick={() => onChange(opt.id)}
            className={`relative z-10 ${fullWidth ? 'flex-1 justify-center' : ''} ${
              compact ? 'px-2.5' : 'px-3.5'
            } py-2 sm:py-1.5 min-h-[40px] sm:min-h-[34px] rounded-full text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              active && !thumbStyle ? 'ios-segmented-item-active' : ''
            }`}
            style={{
              color: active ? 'var(--ios-label)' : 'var(--ios-secondary-label)',
            }}
          >
            {opt.icon}
            {!opt.hideLabel && <span className="tabular-nums">{opt.label}</span>}
          </button>
        );
      })}
    </div>
  );
}
