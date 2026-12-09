import React, { useEffect, useState } from 'react';
import {
  Database,
  ExternalLink,
  Globe,
  RefreshCw,
  RotateCcw,
  Settings as SettingsIcon,
  ShieldCheck,
} from 'lucide-react';
import { useCurrency, type CurrencyCode } from '../../context/CurrencyContext';
import { useDatasetContext } from '../../context/DatasetContext';
import { API_BASE_URL } from '../../services/api-client';
import { healthService } from '../../services/health-service';
import type { HealthStatus } from '../../types/api';

export const SettingsView: React.FC = () => {
  const { currency, setCurrency } = useCurrency();
  const { uploadedAnalysis, clearUploadedDataset } = useDatasetContext();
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
    <div className="space-y-6 max-w-4xl">
      <div className="bg-white border border-[#E5EAED] rounded-[16px] p-6 shadow-xs space-y-4">
        <div className="flex items-center gap-2 pb-3 border-b border-[#E5EAED]">
          <Globe className="w-4 h-4 text-[#F47721]" />
          <h3 className="text-sm font-extrabold text-[#17232B] m-0">
            Display Currency Preferences
          </h3>
        </div>
        <p className="text-xs text-[#71808A] m-0">
          Choose how procurement spend and commodity values are formatted across Overview, Purchases, Suppliers, and Commodity Intelligence.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {currencies.map((c) => {
            const active = currency === c.code;
            return (
              <button
                key={c.code}
                type="button"
                onClick={() => setCurrency(c.code)}
                className={`p-3.5 rounded-[12px] border text-left transition-colors cursor-pointer ${
                  active
                    ? 'border-[#F47721] bg-[#FEF3EC]'
                    : 'border-[#E5EAED] bg-[#F8FAFB] hover:bg-white'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-sm text-[#17232B]">
                    {c.symbol} {c.code}
                  </span>
                  {active && (
                    <span className="text-[10px] font-bold text-[#F47721] uppercase">Active</span>
                  )}
                </div>
                <span className="text-[11px] text-[#71808A] block mt-1">{c.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="bg-white border border-[#E5EAED] rounded-[16px] p-6 shadow-xs space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-[#E5EAED]">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-[#2867E8]" />
            <h3 className="text-sm font-extrabold text-[#17232B] m-0">
              Active Data Source & Backend Connectivity
            </h3>
          </div>
          <button
            type="button"
            onClick={() => void checkSystem()}
            disabled={isChecking}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border border-[#E5EAED] bg-[#F8FAFB] hover:bg-white cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin' : ''}`} />
            Test Connection
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="p-3.5 rounded-[12px] bg-[#F8FAFB] border border-[#E5EAED] space-y-1">
            <span className="text-[10px] font-bold uppercase text-[#71808A] block">
              API Server URL
            </span>
            <code className="font-mono text-[#17232B] font-bold block">{API_BASE_URL}</code>
            <a
              href={`${API_BASE_URL}/docs`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#2867E8] font-semibold hover:underline pt-1"
            >
              Open FastAPI Swagger Documentation <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          <div className="p-3.5 rounded-[12px] bg-[#F8FAFB] border border-[#E5EAED] space-y-1">
            <span className="text-[10px] font-bold uppercase text-[#71808A] block">
              PostgreSQL Database Health
            </span>
            <div className="font-extrabold text-[#16A77A]">
              {health?.database.connected
                ? `Connected (${health.database.dialect})`
                : 'Checking / Standby'}
            </div>
            <span className="text-[11px] text-[#71808A] block">
              Background scheduler workers: {health?.scheduler?.active_workers ?? 0}
            </span>
          </div>
        </div>

        {uploadedAnalysis && (
          <div className="p-3.5 rounded-[12px] bg-[#FEF3EC] border border-[#F47721]/30 flex items-center justify-between gap-3 text-xs">
            <div>
              <strong className="text-[#17232B] block">
                Custom Uploaded Dataset Active: {uploadedAnalysis.filename}
              </strong>
              <span className="text-[#71808A]">
                {uploadedAnalysis.data_quality.monthly_points} monthly points • Target:{' '}
                {uploadedAnalysis.target_col}
              </span>
            </div>
            <button
              type="button"
              onClick={clearUploadedDataset}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#E5EAED] font-bold text-[#17232B] hover:bg-[#F4F6F7] cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Switch Back to ECCO Data
            </button>
          </div>
        )}
      </div>

      <div className="bg-white border border-[#E5EAED] rounded-[16px] p-6 shadow-xs space-y-3 text-xs">
        <div className="flex items-center gap-2 pb-2 border-b border-[#E5EAED]">
          <ShieldCheck className="w-4 h-4 text-[#16A77A]" />
          <h3 className="text-sm font-extrabold text-[#17232B] m-0">
            Platform Governance & Forecasting Safeguards
          </h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[#71808A]">
          <div className="p-3 rounded-[10px] bg-[#F8FAFB] border border-[#E5EAED]">
            <div className="flex items-center gap-1.5 font-bold text-[#17232B] mb-1">
              <SettingsIcon className="w-3.5 h-3.5 text-[#F47721]" />
              Automatic Out-of-Sample Selection
            </div>
            Forecasting evaluates models chronologically and restricts champion promotions with MASE and bias guardrails.
          </div>
          <div className="p-3 rounded-[10px] bg-[#F8FAFB] border border-[#E5EAED]">
            <div className="flex items-center gap-1.5 font-bold text-[#17232B] mb-1">
              <ShieldCheck className="w-3.5 h-3.5 text-[#16A77A]" />
              Read-Only Advisory Mode
            </div>
            Insights and the Floating AI Assistant read PostgreSQL records without modifying purchase orders automatically.
          </div>
        </div>
      </div>
    </div>
  );
};
