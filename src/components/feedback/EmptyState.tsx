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
      if (typeof icon === 'string') return <Box className="w-8 h-8 text-[#71808A]" />;
      return icon;
    }
    switch (variant) {
      case 'no-data':
      case 'offline':
      case 'endpoint_missing':
        return <Database className="w-8 h-8 text-[#71808A]" />;
      case 'success':
        return <CheckCircle className="w-8 h-8 text-[#16A77A]" />;
      case 'warning':
        return <AlertTriangle className="w-8 h-8 text-[#F47721]" />;
      default:
        return <Box className="w-8 h-8 text-[#71808A]" />;
    }
  };

  return (
    <div className="flex flex-col items-center justify-center p-8 text-center max-w-md mx-auto">
      <div className="w-14 h-14 rounded-2xl bg-[#F4F6F7] border border-[#E5EAED] flex items-center justify-center mb-4">
        {getIcon()}
      </div>

      <h3 className="text-base font-bold text-[#17232B] mb-1.5 font-sans">
        {title}
      </h3>

      <p className="text-xs text-[#71808A] leading-relaxed mb-5 max-w-sm">
        {description}
      </p>

      {actionLabel && onAction && (
        <button
          onClick={onAction}
          className="px-4 py-2 text-xs font-bold text-white bg-[#F47721] hover:bg-[#D96616] rounded-[10px] transition-colors shadow-xs cursor-pointer"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
};
