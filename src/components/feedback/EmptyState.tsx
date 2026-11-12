import React from 'react';
import { Database, AlertTriangle, Box, CheckCircle } from 'lucide-react';

export type EmptyStateVariant =
  | 'empty'
  | 'no-data'
  | 'success'
  | 'warning'
  | 'offline'
  | 'endpoint_missing'
  | string;

export interface EmptyStateProps {
  title: string;
  description: string;
  variant?: EmptyStateVariant;
  actionLabel?: string;
  onAction?: () => void;
  icon?: React.ReactNode;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  title,
  description,
  variant = 'empty',
  actionLabel,
  onAction,
  icon,
}) => {
  const getIcon = () => {
    if (icon) {
      if (typeof icon === 'string') return <Box className="w-8 h-8 text-[#736E67]" />;
      return icon;
    }
    switch (variant) {
      case 'no-data':
      case 'offline':
      case 'endpoint_missing':
        return <Database className="w-8 h-8 text-[#736E67]" />;
      case 'success':
        return <CheckCircle className="w-8 h-8 text-[#3F8B66]" />;
      case 'warning':
        return <AlertTriangle className="w-8 h-8 text-[#CFA134]" />;
      default:
        return <Box className="w-8 h-8 text-[#736E67]" />;
    }
  };

  return (
    <div className="flex flex-col items-center justify-center p-8 text-center max-w-md mx-auto">
      <div className="w-14 h-14 rounded-2xl bg-[#F0EBE3] border border-[#E2DBD1] flex items-center justify-center mb-4">
        {getIcon()}
      </div>

      <h3 className="text-base font-bold text-[#1F211F] mb-1.5 font-sans">
        {title}
      </h3>

      <p className="text-xs text-[#736E67] leading-relaxed mb-5 max-w-sm">
        {description}
      </p>

      {actionLabel && onAction && (
        <button
          onClick={onAction}
          className="px-4 py-2 text-xs font-bold text-white bg-[#E57825] hover:bg-[#C95713] rounded-[12px] transition-colors shadow-sm cursor-pointer"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
};
