import React from 'react';
import { Loader2 } from 'lucide-react';

interface IosActivityIndicatorProps {
  /** 0..1 reveal progress while pulling; ignored when spinning is true */
  progress?: number;
  spinning?: boolean;
  size?: number;
  className?: string;
}

/**
 * Pull-to-refresh and inline loading indicator built purely with Lucide icons.
 */
export const IosActivityIndicator: React.FC<IosActivityIndicatorProps> = ({
  progress = 1,
  spinning = false,
  size = 20,
  className = '',
}) => {
  const clamped = Math.max(0, Math.min(1, progress));

  return (
    <Loader2
      width={size}
      height={size}
      aria-hidden="true"
      className={`${spinning ? 'animate-spin' : ''} ${className}`}
      style={
        spinning
          ? undefined
          : {
              opacity: 0.25 + clamped * 0.75,
              transform: `rotate(${Math.round(clamped * 270)}deg) scale(${0.8 + clamped * 0.2})`,
            }
      }
    />
  );
};
