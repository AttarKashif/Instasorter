import React from 'react';
import { motion } from 'framer-motion';
import { SPRING_SNAPPY } from '../../utils/motion';

interface IosInsetGroupProps {
  title?: string;
  description?: string;
  footer?: string;
  className?: string;
  children: React.ReactNode;
}

/**
 * Apple UITableViewStyle.insetGrouped / Konsta UI List inset container.
 */
export const IosInsetGroup: React.FC<IosInsetGroupProps> = ({
  title,
  description,
  footer,
  className = '',
  children,
}) => {
  return (
    <section className={`space-y-2 ${className}`}>
      {(title || description) && (
        <div className="px-1 space-y-0.5">
          {title && (
            <h3
              className="text-[13px] font-semibold tracking-[-0.01em]"
              style={{ color: 'var(--ios-label)' }}
            >
              {title}
            </h3>
          )}
          {description && (
            <p className="text-[12px] leading-snug" style={{ color: 'var(--ios-tertiary-label)' }}>
              {description}
            </p>
          )}
        </div>
      )}
      <div
        className="ios-grouped overflow-hidden divide-y"
        style={{ borderColor: 'var(--ios-separator)' }}
      >
        {children}
      </div>
      {footer && (
        <p
          className="px-1.5 text-[11.5px] leading-snug"
          style={{ color: 'var(--ios-tertiary-label)' }}
        >
          {footer}
        </p>
      )}
    </section>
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
    className="ios-switch transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ios-blue)]"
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
  stackOnMobile?: boolean;
}

export const IosListRow: React.FC<IosListRowProps> = ({
  label,
  subtitle,
  icon,
  trailing,
  onClick,
  active = false,
  stackOnMobile = false,
}) => {
  const layoutClass = stackOnMobile
    ? 'flex-col items-stretch sm:flex-row sm:items-center'
    : 'flex-row items-center';

  const content = (
    <>
      <div className="flex items-start sm:items-center gap-3 min-w-0">
        {icon && (
          <span
            className="shrink-0 mt-0.5 sm:mt-0"
            style={{ color: active ? 'var(--ios-blue)' : 'var(--ios-secondary-label)' }}
          >
            {icon}
          </span>
        )}
        <div className="min-w-0 text-left space-y-0.5">
          <div
            className="text-[13.5px] font-medium leading-snug"
            style={{ color: active ? 'var(--ios-blue)' : 'var(--ios-label)' }}
          >
            {label}
          </div>
          {subtitle && (
            <div
              className="text-[12px] leading-snug"
              style={{ color: 'var(--ios-tertiary-label)' }}
            >
              {subtitle}
            </div>
          )}
        </div>
      </div>
      {trailing && (
        <div className={stackOnMobile ? 'shrink-0 self-start sm:self-center' : 'shrink-0'}>
          {trailing}
        </div>
      )}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`w-full px-4 min-h-[52px] py-3 flex ${layoutClass} justify-between gap-3 transition-colors hover:bg-[var(--ios-fill-secondary)] focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[var(--ios-blue)]`}
        style={{ borderColor: 'var(--ios-separator)' }}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      className={`px-4 min-h-[52px] py-3 flex ${layoutClass} justify-between gap-3`}
      style={{ borderColor: 'var(--ios-separator)' }}
    >
      {content}
    </div>
  );
};
