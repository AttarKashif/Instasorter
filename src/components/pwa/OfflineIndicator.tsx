import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="border-b px-4 py-2 text-xs flex items-center justify-center gap-2"
      style={{
        backgroundColor: 'rgba(194, 89, 0, 0.1)',
        borderColor: 'var(--ios-separator)',
        color: 'var(--ios-orange)',
      }}
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>
        Offline mode active — browsing local bookmarks, captions, collections, and cached media. Network fetches paused.
      </span>
    </div>
  );
};
