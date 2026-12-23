import React from 'react';

interface IosActivityIndicatorProps {
  /** 0..1 reveal progress while pulling; ignored when spinning is true */
  progress?: number;
  spinning?: boolean;
  size?: number;
  className?: string;
}

const SPOKES = Array.from({ length: 12 }, (_, idx) => idx);

/**
 * Native UIKit UIActivityIndicatorView-inspired 12-spoke radial spinner.
 * Supports progressive tick reveal during pull-to-refresh and continuous spin while active.
 */
export const IosActivityIndicator: React.FC<IosActivityIndicatorProps> = ({
  progress = 1,
  spinning = false,
  size = 20,
  className = '',
}) => {
  const clamped = Math.max(0, Math.min(1, progress));
  const visibleCount = spinning ? 12 : Math.max(1, Math.round(clamped * 12));

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={`${spinning ? 'animate-spin' : ''} ${className}`}
      style={{
        animationDuration: spinning ? '0.9s' : undefined,
        animationTimingFunction: spinning ? 'steps(12, end)' : undefined,
      }}
    >
      {SPOKES.map(idx => {
        const angle = idx * 30;
        const opacity = spinning
          ? 0.2 + ((idx + 1) / 12) * 0.8
          : idx < visibleCount
          ? 0.25 + ((idx + 1) / 12) * 0.75
          : 0.12;
        return (
          <line
            key={idx}
            x1="12"
            y1="2.5"
            x2="12"
            y2="6.2"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            opacity={opacity}
            transform={`rotate(${angle} 12 12)`}
          />
        );
      })}
    </svg>
  );
};
