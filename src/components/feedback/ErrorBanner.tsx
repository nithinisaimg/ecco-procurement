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
      className={`rounded-[14px] border border-[#FDE8E8] bg-[#FDF2F2] p-4 text-[#D13939] ${className}`}
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
        <div className="flex-1">
          <h4 className="text-xs font-bold uppercase tracking-wider">
            Connection Issue
          </h4>
          <p className="text-xs mt-1 text-[#17232B]">{message}</p>
        </div>

        {onRetry && (
          <button
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] bg-white text-[#D13939] border border-[#FDE8E8] hover:bg-[#FDF2F2] text-xs font-bold transition-colors cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        )}
      </div>
    </div>
  );
};
