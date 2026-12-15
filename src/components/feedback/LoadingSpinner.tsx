import React from 'react';
import { Loader2 } from 'lucide-react';

interface LoadingSpinnerProps {
  message?: string;
  size?: 'sm' | 'md' | 'lg';
}

export const LoadingSpinner: React.FC<LoadingSpinnerProps> = ({
  message = 'Loading...',
  size = 'md',
}) => {
  const sizeMap = {
    sm: 'w-4 h-4',
    md: 'w-7 h-7',
    lg: 'w-10 h-10',
  };

  return (
    <div role="status" className="flex flex-col items-center justify-center gap-2.5 p-6 text-center">
      <Loader2
        className={`${sizeMap[size]} text-[#F47721] animate-spin`}
      />
      {message && (
        <span className="text-xs text-[#55646E] font-medium font-sans">
          {message}
        </span>
      )}
    </div>
  );
};
