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
    md: 'w-8 h-8',
    lg: 'w-12 h-12',
  };

  return (
    <div className="flex flex-col items-center justify-center gap-3 p-6 text-center">
      <Loader2
        className={`${sizeMap[size]} text-[#E57825] animate-spin`}
      />
      {message && (
        <span className="text-xs text-[#736E67] font-medium font-sans">
          {message}
        </span>
      )}
    </div>
  );
};
