import React from 'react';
import { Database, AlertCircle, FileSearch, RefreshCw, ServerOff, HelpCircle } from 'lucide-react';

export type EmptyStateVariant =
  | 'empty'
  | 'offline'
  | 'endpoint_missing'
  | 'db_disconnected'
  | 'invalid_response'
  | 'unconfigured';

interface EmptyStateProps {
  title?: string;
  description?: string;
  icon?: 'database' | 'search' | 'alert' | 'offline' | 'help';
  actionLabel?: string;
  onAction?: () => void;
  variant?: EmptyStateVariant;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  title = 'No records found',
  description = 'There are currently no records available in the database for this view.',
  icon = 'database',
  actionLabel,
  onAction,
  variant = 'empty',
}) => {
  const getIcon = () => {
    switch (icon) {
      case 'alert':
        return <AlertCircle className="w-10 h-10 text-[#946200] mb-2" />;
      case 'offline':
        return <ServerOff className="w-10 h-10 text-[#B42318] mb-2" />;
      case 'search':
        return <FileSearch className="w-10 h-10 text-[#888888] mb-2" />;
      case 'help':
        return <HelpCircle className="w-10 h-10 text-[#E87524] mb-2" />;
      default:
        return <Database className="w-10 h-10 text-[#888888] mb-2" />;
    }
  };

  const getBadge = () => {
    switch (variant) {
      case 'offline':
        return (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#FDECEC] text-[#B42318] border border-[#F5C2C0] mb-2">
            FastAPI Backend Offline
          </span>
        );
      case 'endpoint_missing':
        return (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#FFF6D9] text-[#946200] border border-[#F0D98C] mb-2">
            Endpoint Not Connected
          </span>
        );
      case 'db_disconnected':
        return (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#FDECEC] text-[#B42318] border border-[#F5C2C0] mb-2">
            PostgreSQL Disconnected
          </span>
        );
      case 'invalid_response':
        return (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#FDECEC] text-[#B42318] border border-[#F5C2C0] mb-2">
            Invalid Response Contract
          </span>
        );
      case 'unconfigured':
        return (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#FFF6D9] text-[#946200] border border-[#F0D98C] mb-2">
            Data Source Not Configured
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#F8F8F8] text-[#555555] border border-[#EAEAEA] mb-2">
            Empty Dataset
          </span>
        );
    }
  };

  return (
    <div className="flex flex-col items-center justify-center p-10 text-center rounded-lg bg-white border border-[#EAEAEA] my-4">
      {getBadge()}
      {getIcon()}
      <h3 className="text-sm font-semibold text-[#171717] mb-1">{title}</h3>
      <p className="text-xs text-[#888888] max-w-md mb-4 leading-relaxed">{description}</p>
      {onAction && actionLabel && (
        <button
          onClick={onAction}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#E87524] hover:bg-[#C95713] rounded-md transition-colors cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          {actionLabel}
        </button>
      )}
    </div>
  );
};
