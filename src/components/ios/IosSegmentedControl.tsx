import React, { useId } from 'react';
import { motion } from 'framer-motion';
import { SPRING_SNAPPY } from '../../utils/motion';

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
 * Apple UISegmentedControl with Framer Motion layoutId spring-physics sliding indicator.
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
  const thumbLayoutId = useId();

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`ios-segmented relative flex items-center overflow-x-auto no-scrollbar max-w-full ${
        fullWidth ? 'w-full' : 'w-fit'
      } ${className}`}
    >
      {options.map(opt => {
        const active = value === opt.id;
        return (
          <motion.button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={active}
            title={opt.title || opt.label}
            whileTap={{ scale: 0.95 }}
            transition={SPRING_SNAPPY}
            onClick={() => onChange(opt.id)}
            className={`relative z-10 ${fullWidth ? 'flex-1 justify-center' : ''} ${
              compact ? 'px-2.5' : 'px-3.5'
            } py-2 sm:py-1.5 min-h-[38px] sm:min-h-[32px] rounded-[8px] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors`}
            style={{
              color: active ? 'var(--ios-label)' : 'var(--ios-secondary-label)',
            }}
          >
            {active && (
              <motion.span
                layoutId={thumbLayoutId}
                aria-hidden="true"
                transition={SPRING_SNAPPY}
                className="ios-segmented-item-active pointer-events-none absolute inset-0 rounded-[8px] -z-10"
              />
            )}
            {opt.icon && (
              <motion.span
                animate={{ scale: active ? 1.1 : 1 }}
                transition={SPRING_SNAPPY}
                className="inline-flex"
              >
                {opt.icon}
              </motion.span>
            )}
            {!opt.hideLabel && <span className="tabular-nums">{opt.label}</span>}
          </motion.button>
        );
      })}
    </div>
  );
}
