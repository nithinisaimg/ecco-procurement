import React, { useEffect, useState } from 'react';
import {
  Database,
  ExternalLink,
  Globe,
  RefreshCw,
  Settings as SettingsIcon,
  ShieldCheck,
} from 'lucide-react';
import { useCurrency, type CurrencyCode } from '../../context/CurrencyContext';
import { API_BASE_URL } from '../../services/api-client';
import { healthService } from '../../services/health-service';
import type { HealthStatus } from '../../types/api';

export const SettingsView: React.FC = () => {
  const { currency, setCurrency } = useCurrency();
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [isChecking, setIsChecking] = useState(false);

  const checkSystem = async () => {
    setIsChecking(true);
    try {
      const res = await healthService.checkHealth();
      setHealth(res);
    } catch {
      setHealth(null);
    } finally {
      setIsChecking(false);
    }
  };

  useEffect(() => {
    void checkSystem();
  }, []);

  const currencies: Array<{ code: CurrencyCode; symbol: string; label: string }> = [
    { code: 'EUR', symbol: '€', label: 'Euro (Base ECCO Currency)' },
    { code: 'USD', symbol: '$', label: 'US Dollar' },
    { code: 'VND', symbol: '₫', label: 'Vietnamese Dong' },
  ];

  return (
    <div className="rounded-[8px] bg-white border border-[#E2E7EB] shadow-[0_1px_2px_rgba(23,35,43,0.04)] divide-y divide-[#E2E7EB] max-w-4xl overflow-hidden">
      {/* Currency Section */}
      <section className="p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-[#F47721]" />
          <h3 className="text-sm font-semibold text-[#17232B] m-0">
            Display Currency Preferences
          </h3>
        </div>
        <p className="text-xs text-[#55646E] m-0">
          Applies to spend KPIs, tables, and charts across Overview, Purchases, Suppliers, and Commodity Intelligence.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {currencies.map((c) => {
            const active = currency === c.code;
            return (
              <button
                key={c.code}
                type="button"
                aria-pressed={active}
                onClick={() => setCurrency(c.code)}
                className={`p-3.5 rounded-[6px] border text-left transition-colors cursor-pointer ${
                  active
                    ? 'border-[#F47721] bg-[#FFF5EE]'
                    : 'border-[#E2E7EB] bg-[#F8FAFB] hover:bg-white hover:border-[#CBD4DA]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[13px] text-[#17232B]">
                    {c.symbol} {c.code}
                  </span>
                  {active && (
                    <span className="px-1.5 py-0.5 rounded-[4px] bg-[#202B32] text-[10px] font-medium text-white">Active</span>
                  )}
                </div>
                <span className="text-[11px] text-[#55646E] block mt-1">{c.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Connectivity Section */}
      <section className="p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-[#2867E8]" />
            <h3 className="text-sm font-semibold text-[#17232B] m-0">
              Data Source & Backend Connectivity
            </h3>
          </div>
          <button
            type="button"
            onClick={() => void checkSystem()}
            disabled={isChecking}
            className="crm-btn-secondary"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin' : ''}`} />
            Test connection
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E7EB] rounded-[6px] bg-[#F8FAFB] border border-[#E2E7EB] text-xs">
          <div className="p-4 space-y-1">
            <span className="text-[11px] font-medium text-[#55646E] block">
              API Server URL
            </span>
            <code className="font-mono text-[#17232B] font-semibold block">{API_BASE_URL}</code>
            <a
              href={`${API_BASE_URL}/docs`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#2867E8] font-medium hover:underline pt-1"
            >
              FastAPI Swagger Documentation <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          <div className="p-4 space-y-1">
            <span className="text-[11px] font-medium text-[#55646E] block">
              PostgreSQL Database Health
            </span>
            <div className="font-semibold text-[#117A5A]">
              {health?.database.connected
                ? `Connected (${health.database.dialect})`
                : 'Checking / Standby'}
            </div>
            <span className="text-[11px] text-[#55646E] block">
              Background scheduler workers: {health?.scheduler?.active_workers ?? 0}
            </span>
          </div>
        </div>
      </section>

      {/* Governance Safeguards Section */}
      <section className="p-5 sm:p-6 space-y-3 text-xs">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#16A77A]" />
          <h3 className="text-sm font-semibold text-[#17232B] m-0">
            Platform Governance & Forecasting Safeguards
          </h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[#55646E] pt-1">
          <div className="border-l-2 border-[#F47721] pl-3">
            <div className="flex items-center gap-1.5 font-semibold text-[#17232B] mb-1">
              <SettingsIcon className="w-3.5 h-3.5 text-[#F47721]" />
              Automatic Out-of-Sample Selection
            </div>
            Forecasting evaluates models chronologically and restricts champion promotions with MASE and bias guardrails.
          </div>
          <div className="border-l-2 border-[#16A77A] pl-3">
            <div className="flex items-center gap-1.5 font-semibold text-[#17232B] mb-1">
              <ShieldCheck className="w-3.5 h-3.5 text-[#16A77A]" />
              Read-Only Advisory Mode
            </div>
            Insights and the Assistant query PostgreSQL records without automatically modifying purchase orders.
          </div>
        </div>
      </section>
    </div>
  );
};
