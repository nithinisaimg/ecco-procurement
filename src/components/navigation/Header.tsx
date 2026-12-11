import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  RefreshCw,
  ExternalLink,
  Search,
  Database,
  Menu,
  ArrowRight,
} from 'lucide-react';
import { API_BASE_URL } from '../../services/api-client';
import { useCurrency, type CurrencyCode } from '../../context/CurrencyContext';

interface HeaderProps {
  title: string;
  subtitle?: string;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  onOpenMobileSidebar?: () => void;
}

const QUICK_NAV_ITEMS = [
  { label: 'Overview', detail: 'Executive procurement metrics & spend trend', path: '/' },
  { label: 'Forecasting', detail: 'Auto model selection & forecast horizon', path: '/forecasts' },
  { label: 'Procurement Insights', detail: 'Stockout alerts, demand surges & OTIF risks', path: '/insights' },
  { label: 'Purchases', detail: 'PO ledger & demand-receipt alignment', path: '/purchases' },
  { label: 'Suppliers', detail: 'Vendor performance, lead time & tier matrix', path: '/suppliers' },
  { label: 'Products & SKUs', detail: 'Footwear catalog, BOM & gap analysis', path: '/skus' },
  { label: 'Commodity Intelligence', detail: 'Market benchmarks, mappings & feeds', path: '/commodity-intelligence' },
  { label: 'Data & Diagnostics', detail: 'Data quality rules, EDA, drift & MLflow', path: '/diagnostics' },
];

export const Header: React.FC<HeaderProps> = ({
  onRefresh,
  isRefreshing = false,
  onOpenMobileSidebar,
}) => {
  const { currency, setCurrency } = useCurrency();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);

  const currencies: { code: CurrencyCode; symbol: string; label: string }[] = [
    { code: 'EUR', symbol: '€', label: 'EUR' },
    { code: 'USD', symbol: '$', label: 'USD' },
    { code: 'VND', symbol: '₫', label: 'VND' },
  ];

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return QUICK_NAV_ITEMS;
    return QUICK_NAV_ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(q) || item.detail.toLowerCase().includes(q)
    );
  }, [query]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        setIsSearchOpen(true);
      }
    };
    const onClickOutside = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setIsSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onClickOutside);
    };
  }, []);

  const handleSelectRoute = (path: string) => {
    setQuery('');
    setIsSearchOpen(false);
    navigate(path);
  };

  return (
    <header className="h-14 px-4 md:px-6 border-b border-[#E5EAED] bg-white sticky top-0 z-30 flex items-center justify-between gap-3">
      {/* Left: Mobile Drawer Toggle + Workspace Quick-Nav Search */}
      <div className="flex items-center gap-2.5 min-w-0 flex-1 max-w-md" ref={boxRef}>
        {onOpenMobileSidebar && (
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            className="md:hidden p-1.5 rounded-[8px] border border-[#E5EAED] text-[#17232B] hover:bg-[#F8FAFB] cursor-pointer shrink-0"
            aria-label="Open navigation menu"
          >
            <Menu className="w-4 h-4" />
          </button>
        )}

        <div className="relative flex-1 max-w-xs sm:max-w-sm">
          <Search className="w-3.5 h-3.5 text-[#8C9BA5] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onFocus={() => setIsSearchOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setIsSearchOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && matches.length > 0) {
                e.preventDefault();
                handleSelectRoute(matches[0].path);
              } else if (e.key === 'Escape') {
                setIsSearchOpen(false);
              }
            }}
            placeholder="Search workspace..."
            aria-label="Quick navigate workspace"
            className="w-full h-8.5 bg-[#F8FAFB] border border-[#E5EAED] rounded-[8px] pl-8 pr-11 text-xs text-[#17232B] placeholder:text-[#8C9BA5] focus:outline-none focus:bg-white focus:border-[#F47721] transition-colors"
          />
          <span className="pointer-events-none hidden sm:inline-flex items-center gap-0.5 absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-mono text-[#8C9BA5] bg-white border border-[#E5EAED] px-1.5 py-0.5 rounded-[5px]">
            ⌘K
          </span>

          {isSearchOpen && (
            <div className="absolute left-0 right-0 mt-1.5 bg-white border border-[#E5EAED] rounded-[10px] shadow-[0_10px_25px_-5px_rgba(23,35,43,0.12)] overflow-hidden z-50">
              {matches.length === 0 ? (
                <div className="px-3 py-2.5 text-xs text-[#71808A]">
                  No matching workspace route.
                </div>
              ) : (
                <ul className="divide-y divide-[#E5EAED] max-h-72 overflow-y-auto py-1">
                  {matches.map((item) => (
                    <li key={item.path}>
                      <button
                        type="button"
                        onClick={() => handleSelectRoute(item.path)}
                        className="w-full px-3 py-2 text-left hover:bg-[#FEF3EC]/60 flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-[#17232B] truncate">
                            {item.label}
                          </div>
                          <div className="text-[11px] text-[#71808A] truncate">
                            {item.detail}
                          </div>
                        </div>
                        <ArrowRight className="w-3.5 h-3.5 text-[#F47721] shrink-0" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right Utility Controls */}
      <div className="flex items-center gap-2 shrink-0 flex-wrap">
        <div className="flex items-center bg-[#F4F6F7] p-0.5 rounded-[8px] border border-[#E5EAED]">
          {currencies.map((c) => {
            const isActive = currency === c.code;
            return (
              <button
                key={c.code}
                type="button"
                onClick={() => setCurrency(c.code)}
                className={`flex items-center gap-1 px-2 py-1 rounded-[6px] text-[11px] cursor-pointer transition-colors ${
                  isActive
                    ? 'bg-[#202B32] text-white font-semibold shadow-xs'
                    : 'text-[#71808A] font-medium hover:text-[#17232B] border border-transparent'
                }`}
                title={`Switch display currency to ${c.label} (${c.symbol})`}
              >
                <span>{c.symbol}</span>
                <span className="font-mono text-[10px]">{c.code}</span>
              </button>
            );
          })}
        </div>

        <div
          className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#EBF7F2] border border-[#CDEEDF] text-[11px] font-medium text-[#16A77A]"
          title="Authoritative PostgreSQL database connected"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[#16A77A]" />
          <span>PostgreSQL Active</span>
        </div>

        <a
          href={`${API_BASE_URL}/docs`}
          target="_blank"
          rel="noopener noreferrer"
          className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#71808A] hover:text-[#F47721] rounded-[8px] hover:bg-[#F8FAFB] transition-colors shrink-0 cursor-pointer"
          title="Open FastAPI Swagger Documentation"
        >
          <Database className="w-3.5 h-3.5" />
          <span>API Docs</span>
          <ExternalLink className="w-3 h-3 opacity-70" />
        </a>

        {onRefresh && (
          <button
            onClick={onRefresh}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#17232B] bg-white hover:bg-[#F8FAFB] border border-[#E5EAED] hover:border-[#F47721]/50 rounded-[8px] transition-colors disabled:opacity-50 shrink-0 cursor-pointer"
            title="Refresh procurement dataset"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-[#F47721] shrink-0 ${
                isRefreshing ? 'animate-spin' : ''
              }`}
            />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        )}
      </div>
    </header>
  );
};
