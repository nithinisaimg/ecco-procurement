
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

  const handleRefresh = () => {
    setIsLoading(true);
    fetchForecasts();
  };

  useEffect(() => {
    const controller = new AbortController();

    fetchForecasts(controller.signal);

    const handleExternalRefresh = () => handleRefresh();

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
      <div className="rounded-xl border border-red-500/20 bg-red-500/5 p-6">
        <div className="flex items-center gap-3 text-red-400">
          <AlertCircle className="w-5 h-5" />
          <p className="font-medium">{error}</p>
        </div>
        <button
          onClick={handleRefresh}
          className="mt-4 rounded-lg bg-red-500/10 px-4 py-2 text-sm text-red-300 hover:bg-red-500/20"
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
          <h2 className="flex items-center gap-2 text-lg font-bold text-white">
            <TrendingUp className="h-5 w-5 text-amber-400" />
            Forecast Performance
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Historical demand forecasting model evaluation
          </p>
        </div>

        <button
          onClick={handleRefresh}
          disabled={isLoading}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm text-slate-300 transition hover:bg-slate-700 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Historical notice */}
      <div className="flex gap-3 rounded-xl border border-blue-500/20 bg-blue-500/5 p-4">
        <Activity className="mt-0.5 h-5 w-5 shrink-0 text-blue-400" />
        <div>
          <p className="text-sm font-semibold text-blue-300">
            Historical analysis · January 2020 – December 2024
          </p>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            These results represent historical model evaluation metrics.
            They are not live forecasts, current inventory levels or future purchase commitments.
          </p>
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Models Evaluated
            </span>
            <Cpu className="h-5 w-5 text-amber-400" />
          </div>
          <p className="mt-3 text-3xl font-bold text-white">{metrics.length}</p>
          <p className="mt-1 text-xs text-slate-500">Historical model configurations</p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Best Model
            </span>
            <Target className="h-5 w-5 text-emerald-400" />
          </div>
          <p className="mt-3 text-xl font-bold text-emerald-400">
            {bestModel ? modelLabel(bestModel.model) : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500">Lowest reported WAPE</p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Best WAPE
            </span>
            <BarChart3 className="h-5 w-5 text-blue-400" />
          </div>
          <p className="mt-3 text-3xl font-bold text-white">
            {bestModel ? formatWape(bestModel.WAPE_pct) : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500">Lower indicates better accuracy</p>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              SKUs Evaluated
            </span>
            <Activity className="h-5 w-5 text-purple-400" />
          </div>
          <p className="mt-3 text-3xl font-bold text-white">{skuCount}</p>
          <p className="mt-1 text-xs text-slate-500">Distinct SKU identifiers</p>
        </div>

      </div>

      {/* Overall model comparison */}
      <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="border-b border-slate-800 p-5">
          <h3 className="flex items-center gap-2 font-semibold text-white">
            <BarChart3 className="h-4 w-4 text-amber-400" />
            Overall Model Comparison
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            Performance across the historical evaluation dataset
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[650px] text-sm">
            <thead className="bg-slate-800/50 text-xs uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-5 py-4 text-left">Model</th>
                <th className="px-5 py-4 text-right">MAE</th>
                <th className="px-5 py-4 text-right">RMSE</th>
                <th className="px-5 py-4 text-right">WAPE</th>
                <th className="px-5 py-4 text-center">Ranking</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-800">
              {sortedMetrics.map((item, index) => (
                <tr key={item.model} className="transition hover:bg-slate-800/30">
                  <td className="px-5 py-4 font-medium text-white">
                    {modelLabel(item.model)}
                  </td>
                  <td className="px-5 py-4 text-right font-mono text-slate-300">
                    {formatNumber(item.MAE)}
                  </td>
                  <td className="px-5 py-4 text-right font-mono text-slate-300">
                    {formatNumber(item.RMSE)}
                  </td>
                  <td className="px-5 py-4 text-right font-mono text-white">
                    {formatWape(item.WAPE_pct)}
                  </td>
                  <td className="px-5 py-4 text-center">
                    {index === 0 ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-400">
                        <CheckCircle2 className="h-3 w-3" />
                        Best
                      </span>
                    ) : (
                      <span className="text-xs text-slate-500">
                        #{index + 1}
                      </span>
                    )}
                  </td>
                </tr>
              ))}

              {sortedMetrics.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-slate-500">
                    No overall forecast metrics available.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* SKU-level comparison */}
      <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
        <div className="flex flex-col gap-3 border-b border-slate-800 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="flex items-center gap-2 font-semibold text-white">
              <Cpu className="h-4 w-4 text-amber-400" />
              SKU-Level Forecast Performance
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Compare model accuracy for individual SKUs
            </p>
          </div>

          <select
            value={selectedModel}
            onChange={(event) => setSelectedModel(event.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-slate-200 outline-none focus:border-amber-500"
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
          <table className="w-full min-w-[650px] text-sm">
            <thead className="bg-slate-800/50 text-xs uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-5 py-4 text-left">SKU ID</th>
                <th className="px-5 py-4 text-left">Model</th>
                <th className="px-5 py-4 text-right">MAE</th>
                <th className="px-5 py-4 text-right">RMSE</th>
                <th className="px-5 py-4 text-right">WAPE</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-800">
              {filteredSkuMetrics.map((item, index) => (
                <tr key={`${item.sku_id}-${item.model}-${index}`} className="transition hover:bg-slate-800/30">
                  <td className="px-5 py-3 font-mono text-slate-300">
                    SKU-{String(item.sku_id).padStart(3, '0')}
                  </td>
                  <td className="px-5 py-3 font-medium text-white">
                    {modelLabel(item.model)}
                  </td>
                  <td className="px-5 py-3 text-right font-mono text-slate-300">
                    {formatNumber(item.MAE)}
                  </td>
                  <td className="px-5 py-3 text-right font-mono text-slate-300">
                    {formatNumber(item.RMSE)}
                  </td>
                  <td className="px-5 py-3 text-right font-mono text-white">
                    {formatWape(item.WAPE_pct)}
                  </td>
                </tr>
              ))}

              {filteredSkuMetrics.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-slate-500">
                    No SKU-level metrics available for this selection.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="border-t border-slate-800 px-5 py-3 text-xs text-slate-500">
          Showing {filteredSkuMetrics.length} records
        </div>
      </section>

      {error && (
        <p className="text-sm text-amber-400">
          Refresh warning: {error}
        </p>
      )}

    </div>
  );
};
