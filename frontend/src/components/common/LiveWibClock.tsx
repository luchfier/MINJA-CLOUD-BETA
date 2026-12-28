// minja-cloud/frontend/src/components/common/LiveWibClock.tsx
// Komponen jam WIB 1 Hz terisolasi agar tick setiap detik TIDAK memicu re-render monolith portal

import React, { useEffect, useState } from 'react';

interface LiveWibClockProps {
  className?: string;
  showSuffix?: boolean;
}

function formatWibClock(): string {
  return new Date().toLocaleTimeString('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export const LiveWibClock: React.FC<LiveWibClockProps> = React.memo(
  ({ className = '', showSuffix = false }) => {
    const [timeStr, setTimeStr] = useState<string>(() => formatWibClock());

    useEffect(() => {
      const update = () => setTimeStr(formatWibClock());
      const timer = setInterval(update, 1000);
      return () => clearInterval(timer);
    }, []);

    return (
      <span className={className}>
        {timeStr}
        {showSuffix ? ' WIB' : ''}
      </span>
    );
  }
);

LiveWibClock.displayName = 'LiveWibClock';
