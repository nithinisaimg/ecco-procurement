import React, { useState } from 'react';
import { RefreshCw, ExternalLink, Search, Database, Download } from 'lucide-react';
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
  const [searchQuery, setSearchQuery] = useState('');

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim()) {
      window.dispatchEvent(
        new CustomEvent('ecco:global-search', { detail: searchQuery.trim() })
      );
    }
  };

  return (
    <header className="px-6 md:px-8 py-5 border-b border-[#E2DBD1] bg-[#F6F2EB] sticky top-0 z-30 flex flex-col md:flex-row md:items-center justify-between gap-4">
      {/* Title & Subtitle Context Area */}
      <div className="min-w-0 flex-1">
        <h1 className="text-2xl md:text-[27px] font-extrabold text-[#1F211F] tracking-tight font-sans m-0 leading-tight">
          {title}
        </h1>
        {subtitle && (
          <p className="text-xs md:text-[13px] text-[#736E67] font-normal mt-1 max-w-2xl">
            {subtitle}
          </p>
        )}
      </div>

      {/* Header Actions & Telemetry Strip */}
      <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
        {/* Global Search Input */}
        <form onSubmit={handleSearchSubmit} className="relative hidden sm:block">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search material / SKU / vendor..."
            className="w-56 md:w-64 bg-white border border-[#E2DBD1] rounded-[12px] pl-9 pr-3.5 py-2 text-xs text-[#1F211F] placeholder:text-[#736E67] focus:outline-none focus:border-[#E57825] transition-colors shadow-sm"
          />
          <Search className="w-4 h-4 text-[#736E67] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        </form>

        {/* Backend Endpoint Pill */}
        <div className="hidden lg:inline-flex items-center gap-1.5 px-3 py-2 rounded-[12px] bg-white border border-[#E2DBD1] text-xs shrink-0 whitespace-nowrap shadow-sm">
          <Database className="w-3.5 h-3.5 text-[#E57825] shrink-0" />
          <span className="text-[#736E67] font-mono text-[11px] truncate max-w-[150px]">
            {API_BASE_URL}
          </span>
        </div>

        {/* Swagger Docs Link */}
        <a
          href={`${API_BASE_URL}/docs`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#1F211F] bg-white hover:bg-[#F0EBE3] border border-[#E2DBD1] rounded-[12px] transition-colors shrink-0 shadow-sm cursor-pointer"
          title="Open FastAPI Swagger Documentation"
        >
          <span>API Docs</span>
          <ExternalLink className="w-3 h-3 text-[#736E67]" />
        </a>

        {/* Export Action */}
        <button
          onClick={() => window.print()}
          className="hidden md:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#1F211F] bg-white hover:bg-[#F0EBE3] border border-[#E2DBD1] rounded-[12px] transition-colors shrink-0 shadow-sm cursor-pointer"
          title="Export current view"
        >
          <Download className="w-3.5 h-3.5 text-[#736E67]" />
          <span>Export</span>
        </button>

        {/* Primary Refresh Button */}
        {onRefresh && (
          <button
            onClick={onRefresh}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#E57825] hover:bg-[#C95713] border border-[#E57825] rounded-[12px] transition-colors disabled:opacity-50 shrink-0 shadow-sm cursor-pointer"
            title="Refresh analytics data"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 shrink-0 ${isRefreshing ? 'animate-spin' : ''}`}
            />
            <span>Refresh</span>
          </button>
        )}
      </div>
    </header>
  );
};
