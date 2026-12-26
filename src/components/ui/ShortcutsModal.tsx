import React from 'react';
import { IosSheet } from '../ios/IosSheet';
import { IosInsetGroup } from '../ios/IosInsetGroup';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS = [
  {
    title: 'Global',
    items: [
      { keys: '⌘K / Ctrl+K', label: 'Open Command Palette' },
      { keys: '/', label: 'Focus search bar' },
      { keys: '?', label: 'Show keyboard shortcuts' },
      { keys: 'Esc', label: 'Close modal or clear selection' },
    ],
  },
  {
    title: 'Viewer',
    items: [
      { keys: '← / →', label: 'Previous / next slide or post' },
      { keys: 'J / K', label: 'Next / previous post' },
      { keys: 'F', label: 'Toggle favorite' },
      { keys: 'C', label: 'Open collections picker' },
      { keys: 'E', label: 'Focus personal note' },
    ],
  },
  {
    title: 'Triage & Weekly Deck',
    items: [
      { keys: '1–9', label: 'Toggle assigned collections' },
      { keys: 'F', label: 'Like / favorite current save' },
      { keys: 'A', label: 'Archive and advance' },
      { keys: 'D', label: 'Delete and advance' },
      { keys: '→ / Space / S', label: 'Keep and go to next' },
      { keys: '←', label: 'Previous card' },
    ],
  },
  {
    title: 'Selection',
    items: [
      { keys: 'Shift + Click', label: 'Select a range of posts' },
      { keys: '⌘A / Ctrl+A', label: 'Select all visible posts (in select mode)' },
    ],
  },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  return (
    <IosSheet open={open} onClose={onClose} title="Keyboard Shortcuts" maxWidthClass="max-w-md">
      <div className="space-y-4">
        {SHORTCUT_GROUPS.map((group, gIdx) => (
          <div
            key={group.title}
            className="animate-stagger-item"
            style={{ ['--stagger-i' as string]: gIdx }}
          >
            <IosInsetGroup title={group.title}>
              {group.items.map(item => (
                <div
                  key={item.keys}
                  className="group px-4 py-2.5 flex items-center justify-between gap-3 text-xs transition-colors hover:bg-[var(--ios-fill-secondary)]"
                  style={{ borderColor: 'var(--ios-separator)' }}
                >
                  <span style={{ color: 'var(--ios-label)' }}>{item.label}</span>
                  <kbd
                    className="px-2 py-1 rounded-[7px] font-mono text-[10.5px] font-semibold shrink-0 transition-transform duration-200 group-hover:scale-105 group-hover:-translate-y-[1px]"
                    style={{
                      backgroundColor: 'var(--ios-fill)',
                      color: 'var(--ios-secondary-label)',
                    }}
                  >
                    {item.keys}
                  </kbd>
                </div>
              ))}
            </IosInsetGroup>
          </div>
        ))}
      </div>
    </IosSheet>
  );
};
