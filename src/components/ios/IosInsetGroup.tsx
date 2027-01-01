import React from 'react';
import { motion } from 'framer-motion';
import { SPRING_SNAPPY } from '../../utils/motion';

interface IosInsetGroupProps {
  title?: string;
  footer?: string;
  className?: string;
  children: React.ReactNode;
}

/**
 * Apple UITableViewStyle.insetGrouped / Konsta UI List inset container.
 */
export const IosInsetGroup: React.FC<IosInsetGroupProps> = ({
  title,
  footer,
  className = '',
  children,
}) => {
  return (
    <div className={`space-y-1.5 ${className}`}>
      {title && (
        <div
          className="px-1.5 text-[12.5px] font-semibold tracking-[-0.01em]"
          style={{ color: 'var(--ios-secondary-label)' }}
        >
          {title}
        </div>
      )}
      <div
        className="ios-grouped overflow-hidden divide-y"
        style={{ borderColor: 'var(--ios-separator)' }}
      >
        {children}
      </div>
      {footer && (
        <div
          className="px-2 text-[11px] leading-snug"
          style={{ color: 'var(--ios-tertiary-label)' }}
        >
          {footer}
        </div>
      )}
    </div>
  );
};

interface IosSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
}

export const IosSwitch: React.FC<IosSwitchProps> = ({ checked, onChange, ariaLabel }) => (
  <motion.button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={ariaLabel}
    whileTap="tap"
    onClick={() => onChange(!checked)}
    className="ios-switch transition-colors duration-200"
    style={{
      backgroundColor: checked ? 'var(--ios-switch-green)' : 'var(--ios-fill)',
    }}
  >
    <motion.span
      className="ios-switch-thumb"
      initial={false}
      animate={{ x: checked ? 20 : 0 }}
      variants={{
        tap: { scaleX: 1.18, scaleY: 0.94 },
      }}
      transition={SPRING_SNAPPY}
    />
  </motion.button>
);

interface IosListRowProps {
  label: string;
  subtitle?: string;
  icon?: React.ReactNode;
  trailing?: React.ReactNode;
  onClick?: () => void;
  active?: boolean;
}

export const IosListRow: React.FC<IosListRowProps> = ({
  label,
  subtitle,
  icon,
  trailing,
  onClick,
  active = false,
}) => {
  const content = (
    <>
      <div className="flex items-center gap-2.5 min-w-0">
        {icon && (
          <span
            className="shrink-0"
            style={{ color: active ? 'var(--ios-blue)' : 'var(--ios-secondary-label)' }}
          >
            {icon}
          </span>
        )}
        <div className="min-w-0 text-left">
          <div
            className="text-sm font-medium truncate"
            style={{ color: active ? 'var(--ios-blue)' : 'var(--ios-label)' }}
          >
            {label}
          </div>
          {subtitle && (
            <div className="text-[11px] truncate" style={{ color: 'var(--ios-tertiary-label)' }}>
              {subtitle}
            </div>
          )}
        </div>
      </div>
      {trailing && <div className="shrink-0">{trailing}</div>}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="w-full px-4 min-h-[48px] py-2.5 flex items-center justify-between gap-3 transition-colors hover:bg-[var(--ios-fill-secondary)]"
        style={{ borderColor: 'var(--ios-separator)' }}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      className="px-4 min-h-[48px] py-2.5 flex items-center justify-between gap-3"
      style={{ borderColor: 'var(--ios-separator)' }}
    >
      {content}
    </div>
  );
};
