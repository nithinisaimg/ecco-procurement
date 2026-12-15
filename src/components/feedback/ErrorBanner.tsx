import React from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import type { ApiError } from '../../types/api';

interface ErrorBannerProps {
  error: ApiError | string | null;
  onRetry?: () => void;
  className?: string;
}

export const ErrorBanner: React.FC<ErrorBannerProps> = ({
  error,
  onRetry,
  className = '',
}) => {
  if (!error) return null;

  const message = typeof error === 'string' ? error : error.message;

  return (
    <div
      role="alert"
      className={`rounded-[8px] border border-[#F9C9C9] bg-[#FDECEC] p-4 text-[#B32828] ${className}`}
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#D13939]" />
        <div className="flex-1 min-w-0">
          <h4 className="text-xs font-semibold text-[#B32828]">
            Unable to load data
          </h4>
          <p className="text-xs mt-0.5 text-[#17232B]">{message}</p>
        </div>

        {onRetry && (
          <button
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-white text-[#17232B] border border-[#CBD4DA] hover:bg-[#F8FAFB] text-xs font-medium transition-colors cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#55646E]" />
            Try again
          </button>
        )}
      </div>
    </div>
  );
};
