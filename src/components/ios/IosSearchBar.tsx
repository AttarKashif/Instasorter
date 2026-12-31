import React from 'react';
import { Search, XCircle } from 'lucide-react';

interface IosSearchBarProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
  id?: string;
  inputRef?: React.RefObject<HTMLInputElement>;
  autoFocus?: boolean;
  onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>;
  onFocus?: React.FocusEventHandler<HTMLInputElement>;
  onBlur?: React.FocusEventHandler<HTMLInputElement>;
}

/**
 * Apple UISearchBar uniform rounded pill input with 44px mobile touch ergonomics.
 */
export const IosSearchBar: React.FC<IosSearchBarProps> = ({
  value,
  onChange,
  placeholder = 'Search',
  className = '',
  ariaLabel,
  id,
  inputRef,
  autoFocus,
  onKeyDown,
  onFocus,
  onBlur,
}) => {
  return (
    <div className={`relative min-w-0 ${className}`}>
      <Search
        className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none"
        style={{ color: 'var(--ios-tertiary-label)' }}
      />
      <input
        id={id}
        ref={inputRef}
        type="text"
        value={value}
        autoFocus={autoFocus}
        onChange={e => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={onBlur}
        placeholder={placeholder}
        aria-label={ariaLabel || placeholder}
        className="ios-input w-full rounded-[12px] pl-10 pr-10 py-2 text-[14px] sm:text-[13px] focus:outline-none min-h-[42px] sm:min-h-[38px]"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          className="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-[8px] hover:bg-[var(--ios-fill)] transition-colors"
          style={{ color: 'var(--ios-tertiary-label)' }}
          aria-label="Clear search"
        >
          <XCircle className="w-4 h-4" />
        </button>
      )}
    </div>
  );
};
