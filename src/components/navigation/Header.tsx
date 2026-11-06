import React from 'react';
import { RefreshCw, ExternalLink, ShieldCheck, Database } from 'lucide-react';
import { API_BASE_URL } from '../../services/api-client';

interface HeaderProps {
  title: string;
  subtitle?: string;
  onRefresh?: () => void;
  isRefreshing?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  title,
  subtitle,
  onRefresh,
  isRefreshing = false,
}) => {
  return (
    <header className="h-16 px-6 border-b border-[#EAEAEA] bg-white sticky top-0 z-30 flex items-center justify-between gap-4">
      {/* Title & Subtitle Context Area */}
      <div className="min-w-0 flex-1">
        <h1 className="text-base font-bold text-[#171717] tracking-tight font-sans m-0 truncate">
          {title}
        </h1>
        {subtitle && (
          <p className="text-xs text-[#888888] font-normal mt-0.5 truncate max-w-xl">
            {subtitle}
          </p>
        )}
      </div>

      {/* Header Actions & Telemetry Strip */}
      <div className="flex items-center gap-2.5 shrink-0">
        {/* Backend Target Indicator */}
        <div className="hidden md:inline-flex items-center gap-2 px-3 py-1.5 h-8 rounded-md bg-[#F8F8F8] border border-[#EAEAEA] text-xs shrink-0 whitespace-nowrap">
          <Database className="w-3.5 h-3.5 text-[#E87524] shrink-0" />
          <span className="text-[#555555] font-mono text-[11px] truncate max-w-[180px]">
            {API_BASE_URL}
          </span>
        </div>

        {/* Swagger Docs Link */}
        <a
          href={`${API_BASE_URL}/docs`}
          target="_blank"
          rel="noopener noreferrer"
          className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 h-8 text-xs font-medium text-[#555555] hover:text-[#171717] bg-white hover:bg-[#F8F8F8] border border-[#EAEAEA] rounded-md transition-colors shrink-0 whitespace-nowrap"
          title="Open FastAPI Swagger Documentation"
        >
          <span className="font-mono text-[11px] whitespace-nowrap">API Docs</span>
          <ExternalLink className="w-3 h-3 text-[#888888] shrink-0" />
        </a>

        {/* Refresh Button */}
        {onRefresh && (
          <button
            onClick={onRefresh}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 h-8 text-xs font-medium text-[#C95713] hover:text-[#A94F16] bg-[#FFF1E7] hover:bg-[#FFE5D3] border border-[#F2B184] rounded-md transition-colors disabled:opacity-50 shrink-0 whitespace-nowrap cursor-pointer"
            title="Refresh data from FastAPI"
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline whitespace-nowrap">Refresh</span>
          </button>
        )}

        {/* Security / Role Badge */}
        <div className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1.5 h-8 rounded-md bg-[#EAF6EE] border border-[#B9E2C5] text-[11px] text-[#237A45] font-medium shrink-0 whitespace-nowrap">
          <ShieldCheck className="w-3.5 h-3.5 text-[#237A45] shrink-0" />
          <span className="whitespace-nowrap">PostgreSQL Client</span>
        </div>
      </div>
    </header>
  );
};
