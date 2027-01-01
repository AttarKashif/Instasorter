import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Wifi, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { SPRING_SNAPPY } from '../../utils/motion';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  const [showReconnected, setShowReconnected] = useState(false);
  const wasOfflineRef = useRef(false);

  useEffect(() => {
    if (!isOnline) {
      wasOfflineRef.current = true;
      setShowReconnected(false);
      return;
    }
    if (wasOfflineRef.current) {
      wasOfflineRef.current = false;
      setShowReconnected(true);
      const t = window.setTimeout(() => setShowReconnected(false), 2600);
      return () => window.clearTimeout(t);
    }
  }, [isOnline]);

  return (
    <AnimatePresence initial={false}>
      {!isOnline && (
        <motion.div
          key="offline-banner"
          role="status"
          aria-live="polite"
          initial={{ opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={SPRING_SNAPPY}
          className="border-b px-4 py-2 text-xs flex items-center justify-center gap-2"
          style={{
            backgroundColor: 'rgba(194, 89, 0, 0.1)',
            borderColor: 'var(--ios-separator)',
            color: 'var(--ios-orange)',
          }}
        >
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>Offline mode — browsing saved posts and media locally.</span>
        </motion.div>
      )}
      {isOnline && showReconnected && (
        <motion.div
          key="reconnected-banner"
          role="status"
          aria-live="polite"
          initial={{ opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
          transition={SPRING_SNAPPY}
          className="border-b px-4 py-1.5 text-xs font-medium flex items-center justify-center gap-2"
          style={{
            backgroundColor: 'rgba(48, 209, 88, 0.12)',
            borderColor: 'var(--ios-separator)',
            color: 'var(--ios-green)',
          }}
        >
          <Wifi className="w-3.5 h-3.5 shrink-0" />
          <span>Back online</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
