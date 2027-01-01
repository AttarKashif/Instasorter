import React from 'react';
import NumberFlow from '@number-flow/react';

interface AnimatedNumberProps {
  value: number;
  formatter?: (val: number) => string;
  durationMs?: number;
  className?: string;
}

/**
 * Powered by @number-flow/react for crisp digit-spinning transitions on KPI readouts
 * and counters while respecting reduced-motion preferences and keeping tabular numerals.
 */
export const AnimatedNumber: React.FC<AnimatedNumberProps> = ({
  value,
  formatter,
  durationMs = 420,
  className = '',
}) => {
  const safeVal = Number.isFinite(value) ? value : 0;

  // Use custom formatter directly when callers format units (e.g., "1.2 GB", "42%")
  if (formatter) {
    return (
      <span className={`tabular-nums ${className}`}>
        {formatter(safeVal)}
      </span>
    );
  }

  return (
    <NumberFlow
      value={Math.round(safeVal)}
      className={`tabular-nums ${className}`}
      transformTiming={{ duration: durationMs, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }}
      spinTiming={{ duration: durationMs, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }}
      opacityTiming={{ duration: Math.min(260, durationMs), easing: 'ease-out' }}
    />
  );
};
