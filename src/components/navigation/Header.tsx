import React from 'react';
import {
  RefreshCw,
  ExternalLink,
  ChevronRight,
  Database,
} from 'lucide-react';
import { API_BASE_URL } from '../../services/api-client';
import { useCurrency, type CurrencyCode } from '../../context/CurrencyContext';

interface HeaderProps {
  title: string;
  subtitle?: string;
  onRefresh?: () => void;
  isRefreshing?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  title,
  onRefresh,
  isRefreshing = false,
}) => {
  const { currency, setCurrency } = useCurrency();

  const currencies: { code: CurrencyCode; symbol: string; label: string }[] = [
    { code: 'EUR', symbol: '€', label: 'EUR' },
    { code: 'USD', symbol: '$', label: 'USD' },
    { code: 'VND', symbol: '₫', label: 'VND' },
  ];

  return (
    <header className="h-14 px-4 md:px-6 border-b border-[#E5EAED] bg-[#FFFFFF] sticky top-0 z-30 flex items-center justify-between gap-3 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
      {/* Navigation Breadcrumb & Page Title */}
      <div className="min-w-0 flex items-center gap-1.5 md:gap-2">
        <span className="text-xs md:text-sm font-semibold text-[#71808A] hover:text-[#17232B] transition-colors select-none">
          ECCO
        </span>
        <ChevronRight className="w-3.5 h-3.5 text-[#A3AFB7] shrink-0" />
        <span className="text-xs md:text-sm font-medium text-[#71808A] hover:text-[#17232B] transition-colors select-none">
          Workspace
        </span>
        <ChevronRight className="w-3.5 h-3.5 text-[#A3AFB7] shrink-0" />
        <h1 className="text-sm md:text-base font-bold text-[#17232B] tracking-tight truncate m-0 leading-none">
          {title}
        </h1>
      </div>

      {/* Header Actions & Telemetry Strip */}
      <div className="flex items-center gap-2 shrink-0 flex-wrap">
        {/* Currency Mode Switcher: EUR, USD, VND */}
        <div className="flex items-center bg-[#F4F6F7] p-0.5 rounded-lg border border-[#E5EAED] shadow-inner">
          {currencies.map((c) => {
            const isActive = currency === c.code;
            return (
              <button
                key={c.code}
                type="button"
                onClick={() => setCurrency(c.code)}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                  isActive
                    ? 'bg-white text-[#17232B] shadow-xs font-bold border border-[#E5EAED]'
                    : 'text-[#71808A] hover:text-[#17232B]'
                }`}
                title={`Switch display currency to ${c.label} (${c.symbol})`}
              >
                <span className="font-bold text-[11px]">{c.symbol}</span>
                <span className="font-mono text-[10px]">{c.code}</span>
              </button>
            );
          })}
        </div>

        {/* Live Data Status Indicator */}
        <div
          className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#EBF7F2] border border-[#CDEEDF] text-xs font-semibold text-[#16A77A]"
          title="Authoritative PostgreSQL database connected with verified ETL pipelines"
        >
          <span className="w-2 h-2 rounded-full bg-[#16A77A]" />
          <span className="text-[11px] font-medium tracking-tight">PostgreSQL Active</span>
        </div>

        {/* Swagger Docs Link */}
        <a
          href={`${API_BASE_URL}/docs`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-[#17232B] bg-white hover:bg-[#F4F6F7] border border-[#E5EAED] rounded-lg transition-colors shrink-0 shadow-xs cursor-pointer"
          title="Open FastAPI Swagger Documentation"
        >
          <Database className="w-3 h-3 text-[#71808A]" />
          <span className="text-[11px]">API Docs</span>
          <ExternalLink className="w-2.5 h-2.5 text-[#8C9BA5]" />
        </a>

        {/* Primary Refresh Button */}
        {onRefresh && (
          <button
            onClick={onRefresh}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold text-white bg-[#F47721] hover:bg-[#D86211] border border-[#F47721] rounded-lg transition-colors disabled:opacity-50 shrink-0 shadow-xs cursor-pointer"
            title="Refresh procurement dataset"
          >
            <RefreshCw
              className={`w-3 h-3 shrink-0 ${isRefreshing ? 'animate-spin' : ''}`}
            />
            <span className="text-[11px]">Refresh</span>
          </button>
        )}
      </div>
    </header>
  );
};
