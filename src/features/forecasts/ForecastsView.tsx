import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  TrendingUp,
  Cpu,
  RefreshCw,
  Target,
  BarChart3,
  Activity,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';

import { forecastService, type ForecastMetric, type SkuForecastMetric } from '../../services/forecast-service';
import { LoadingSpinner } from '../../components/feedback/LoadingSpinner';

const formatNumber = (value: number | string) => {
  const number = Number(value);
  return Number.isFinite(number)
    ? number.toLocaleString('en-IN', { maximumFractionDigits: 2 })
    : '—';
};

const formatWape = (value: number | string) => {
  const number = Number(value);
  return Number.isFinite(number) ? `${number.toFixed(3)}%` : '—';
};

const modelLabel = (model: string) =>
  model.replaceAll('_', ' ').replace(/\b\w/g, (char) => char.toUpperCase());

export const ForecastsView: React.FC = () => {
  const [metrics, setMetrics] = useState<ForecastMetric[]>([]);
  const [skuMetrics, setSkuMetrics] = useState<SkuForecastMetric[]>([]);
  const [selectedModel, setSelectedModel] = useState('all');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchForecasts = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await forecastService.getForecastAnalytics(signal);

      setMetrics(response.forecast_metrics || []);
      setSkuMetrics(response.sku_forecast_metrics || []);
      setError(null);
    } catch (err) {
      const apiError = err as { message?: string; kind?: string };

      if (apiError?.kind !== 'aborted') {
        setError(apiError?.message || 'Unable to load forecast analytics.');
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  const handleRefresh = useCallback(() => {
    setIsLoading(true);
    void fetchForecasts();
  }, [fetchForecasts]);

  useEffect(() => {
    const controller = new AbortController();

    void fetchForecasts(controller.signal);

    const handleExternalRefresh = () => {
      setIsLoading(true);
      void fetchForecasts();
    };

    window.addEventListener('ecco:refresh-data', handleExternalRefresh);

    return () => {
      controller.abort();
      window.removeEventListener('ecco:refresh-data', handleExternalRefresh);
    };
  }, [fetchForecasts]);

  const sortedMetrics = useMemo(
    () => [...metrics].sort((a, b) => Number(a.WAPE_pct) - Number(b.WAPE_pct)),
    [metrics]
  );

  const bestModel = sortedMetrics[0];

  const modelOptions = useMemo(
    () => Array.from(new Set(skuMetrics.map((item) => item.model))),
    [skuMetrics]
  );

  const filteredSkuMetrics = useMemo(() => {
    return skuMetrics
      .filter((item) => selectedModel === 'all' || item.model === selectedModel)
      .sort((a, b) => Number(a.sku_id) - Number(b.sku_id));
  }, [skuMetrics, selectedModel]);

  const skuCount = new Set(skuMetrics.map((item) => item.sku_id)).size;

  if (isLoading && metrics.length === 0) {
    return <LoadingSpinner fullHeight message="Loading historical forecast analytics..." />;
  }

  if (error && metrics.length === 0) {
    return (
      <div className="rounded-lg border border-[#F5C2C0] bg-[#FDECEC] p-6">
        <div className="flex items-center gap-3 text-[#B42318]">
          <AlertCircle className="w-5 h-5" />
          <p className="font-semibold text-sm">{error}</p>
        </div>
        <button
          onClick={handleRefresh}
          className="mt-4 rounded-md bg-white border border-[#F5C2C0] px-4 py-2 text-xs font-medium text-[#B42318] hover:bg-[#FDECEC] cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page heading */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-[#171717]">
            <TrendingUp className="h-5 w-5 text-[#E87524]" />
            Forecast Performance
          </h2>
          <p className="mt-0.5 text-xs text-[#888888]">
            Historical demand forecasting model evaluation
          </p>
        </div>

        <button
          onClick={handleRefresh}
          disabled={isLoading}
          className="inline-flex items-center justify-center gap-1.5 rounded-md border border-[#F2B184] bg-[#FFF1E7] px-3.5 py-1.5 text-xs font-medium text-[#C95713] transition hover:bg-[#FFE5D3] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Historical notice */}
      <div className="flex gap-3 rounded-lg border border-[#EAEAEA] bg-white p-4">
        <Activity className="mt-0.5 h-4 w-4 shrink-0 text-[#E87524]" />
        <div>
          <p className="text-xs font-semibold text-[#171717]">
            Historical analysis · January 2020 – December 2024
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-[#555555]">
            These results represent historical model evaluation metrics.
            They are not live forecasts, current inventory levels or future purchase commitments.
          </p>
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-lg border border-[#EAEAEA] bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#888888]">
              Models Evaluated
            </span>
            <div className="p-1 rounded bg-[#FFF1E7] text-[#E87524]">
              <Cpu className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-[#171717] font-sans">{metrics.length}</p>
          <p className="mt-1 text-[11px] text-[#888888]">Historical model configurations</p>
        </div>

        <div className="rounded-lg border border-[#EAEAEA] bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#888888]">
              Best Model
            </span>
            <div className="p-1 rounded bg-[#EAF6EE] text-[#237A45]">
              <Target className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-2 text-xl font-bold text-[#237A45]">
            {bestModel ? modelLabel(bestModel.model) : '—'}
          </p>
          <p className="mt-1 text-[11px] text-[#888888]">Lowest reported WAPE</p>
        </div>

        <div className="rounded-lg border border-[#EAEAEA] bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#888888]">
              Best WAPE
            </span>
            <div className="p-1 rounded bg-[#FFF1E7] text-[#E87524]">
              <BarChart3 className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-[#171717] font-sans">
            {bestModel ? formatWape(bestModel.WAPE_pct) : '—'}
          </p>
          <p className="mt-1 text-[11px] text-[#888888]">Lower indicates better accuracy</p>
        </div>

        <div className="rounded-lg border border-[#EAEAEA] bg-white p-5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#888888]">
              SKUs Evaluated
            </span>
            <div className="p-1 rounded bg-[#F8F8F8] text-[#555555]">
              <Activity className="h-4 w-4" />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-[#171717] font-sans">{skuCount}</p>
          <p className="mt-1 text-[11px] text-[#888888]">Distinct SKU identifiers</p>
        </div>
      </div>

      {/* Overall model comparison */}
      <section className="overflow-hidden rounded-lg border border-[#EAEAEA] bg-white">
        <div className="border-b border-[#EAEAEA] p-5">
          <h3 className="flex items-center gap-2 font-bold text-sm text-[#171717]">
            <BarChart3 className="h-4 w-4 text-[#E87524]" />
            Overall Model Comparison
          </h3>
          <p className="mt-0.5 text-xs text-[#888888]">
            Performance across the historical evaluation dataset
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[650px] text-xs">
            <thead className="bg-[#F8F8F8] text-[11px] font-semibold uppercase tracking-wider text-[#555555] border-b border-[#EAEAEA]">
              <tr>
                <th className="px-5 py-3 text-left">Model</th>
                <th className="px-5 py-3 text-right">MAE</th>
                <th className="px-5 py-3 text-right">RMSE</th>
                <th className="px-5 py-3 text-right">WAPE</th>
                <th className="px-5 py-3 text-center">Ranking</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-[#EAEAEA] text-[#171717]">
              {sortedMetrics.map((item, index) => (
                <tr key={item.model} className="hover:bg-[#FFF1E7]/20 transition-colors">
                  <td className="px-5 py-3 font-semibold text-[#171717]">
                    {modelLabel(item.model)}
                  </td>
                  <td className="px-5 py-3 text-right font-mono text-[#555555]">
                    {formatNumber(item.MAE)}
                  </td>
                  <td className="px-5 py-3 text-right font-mono text-[#555555]">
                    {formatNumber(item.RMSE)}
                  </td>
                  <td className="px-5 py-3 text-right font-mono font-bold text-[#171717]">
                    {formatWape(item.WAPE_pct)}
                  </td>
                  <td className="px-5 py-3 text-center">
                    {index === 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#EAF6EE] border border-[#B9E2C5] px-2.5 py-0.5 text-[11px] font-semibold text-[#237A45]">
                        <CheckCircle2 className="h-3 w-3" />
                        Best Model
                      </span>
                    ) : (
                      <span className="text-xs text-[#888888]">
                        #{index + 1}
                      </span>
                    )}
                  </td>
                </tr>
              ))}

              {sortedMetrics.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-[#888888]">
                    No overall forecast metrics available.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* SKU-level comparison */}
      <section className="overflow-hidden rounded-lg border border-[#EAEAEA] bg-white">
        <div className="flex flex-col gap-3 border-b border-[#EAEAEA] p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="flex items-center gap-2 font-bold text-sm text-[#171717]">
              <Cpu className="h-4 w-4 text-[#E87524]" />
              SKU-Level Forecast Performance
            </h3>
            <p className="mt-0.5 text-xs text-[#888888]">
              Compare model accuracy for individual SKUs
            </p>
          </div>

          <select
            value={selectedModel}
            onChange={(event) => setSelectedModel(event.target.value)}
            className="rounded-md border border-[#EAEAEA] bg-white px-3 py-1.5 text-xs text-[#171717] outline-none focus:border-[#E87524] cursor-pointer"
          >
            <option value="all">All Models</option>
            {modelOptions.map((model) => (
              <option key={model} value={model}>
                {modelLabel(model)}
              </option>
            ))}
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[650px] text-xs">
            <thead className="bg-[#F8F8F8] text-[11px] font-semibold uppercase tracking-wider text-[#555555] border-b border-[#EAEAEA]">
              <tr>
                <th className="px-5 py-3 text-left">SKU ID</th>
                <th className="px-5 py-3 text-left">Model</th>
                <th className="px-5 py-3 text-right">MAE</th>
                <th className="px-5 py-3 text-right">RMSE</th>
                <th className="px-5 py-3 text-right">WAPE</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-[#EAEAEA] text-[#171717]">
              {filteredSkuMetrics.map((item, index) => (
                <tr key={`${item.sku_id}-${item.model}-${index}`} className="hover:bg-[#FFF1E7]/20 transition-colors">
                  <td className="px-5 py-2.5 font-mono text-[#E87524] font-medium">
                    SKU-{String(item.sku_id).padStart(3, '0')}
                  </td>
                  <td className="px-5 py-2.5 font-medium text-[#171717]">
                    {modelLabel(item.model)}
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono text-[#555555]">
                    {formatNumber(item.MAE)}
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono text-[#555555]">
                    {formatNumber(item.RMSE)}
                  </td>
                  <td className="px-5 py-2.5 text-right font-mono font-medium text-[#171717]">
                    {formatWape(item.WAPE_pct)}
                  </td>
                </tr>
              ))}

              {filteredSkuMetrics.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-[#888888]">
                    No SKU-level metrics available for this selection.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="border-t border-[#EAEAEA] bg-[#F8F8F8] px-5 py-2.5 text-xs text-[#555555]">
          Showing {filteredSkuMetrics.length} records
        </div>
      </section>

      {error && (
        <p className="text-xs text-[#946200]">
          Refresh warning: {error}
        </p>
      )}
    </div>
  );
};
