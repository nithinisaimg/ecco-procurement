import React, { useState, useEffect, useCallback } from 'react';
import {
  Layers,
  Box,
  Truck,
  ShoppingCart,
  AlertOctagon,
  Activity,
  ArrowRight,
  TrendingUp,
  RefreshCw,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { procurementService, type ProcurementOverview } from '../../services/procurement-service';
import { healthService } from '../../services/health-service';
import { MetricCard } from '../../components/data-display/MetricCard';
import { EmptyState } from '../../components/feedback/EmptyState';
import { ErrorBanner } from '../../components/feedback/ErrorBanner';
import { LoadingSpinner } from '../../components/feedback/LoadingSpinner';
import type { HealthStatus, ApiError } from '../../types/api';

const numeric = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const formatNumber = (value: number, maximumFractionDigits = 0): string =>
  value.toLocaleString(undefined, { maximumFractionDigits });

const formatEuro = (value: number): string =>
  new Intl.NumberFormat('en-IE', {
    style: 'currency',
    currency: 'EUR',
    notation: value >= 1_000_000 ? 'compact' : 'standard',
    maximumFractionDigits: 2,
  }).format(value);

export const DashboardView: React.FC = () => {
  const [overview, setOverview] = useState<ProcurementOverview | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);

  const fetchDashboardData = useCallback(async (signal?: AbortSignal) => {
    setIsLoading(true);

    try {
      const [overviewResult, healthResult] = await Promise.allSettled([
        procurementService.getOverview(signal),
        healthService.checkHealth(signal),
      ]);

      if (overviewResult.status === 'fulfilled') {
        setOverview(overviewResult.value);
        setError(null);
      } else {
        const err = overviewResult.reason as ApiError;
        if (err?.kind !== 'aborted') {
          setError(err);
        }
      }

      if (healthResult.status === 'fulfilled') {
        setHealth(healthResult.value);
      } else {
        const healthError = healthResult.reason as ApiError;
        if (healthError?.kind !== 'aborted') {
          setHealth(null);
        }
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  const handleManualRefresh = useCallback(() => {
    void fetchDashboardData();
  }, [fetchDashboardData]);

  useEffect(() => {
    const controller = new AbortController();

    void fetchDashboardData(controller.signal);

    window.addEventListener('ecco:refresh-data', handleManualRefresh);

    return () => {
      controller.abort();
      window.removeEventListener('ecco:refresh-data', handleManualRefresh);
    };
  }, [fetchDashboardData, handleManualRefresh]);

  const isBackendOffline =
    health?.status === 'offline' ||
    error?.kind === 'network_failure';

  const annualRows = [...(overview?.annual_summary ?? [])].sort(
    (a, b) => numeric(b.year) - numeric(a.year)
  );
  const latestYear = annualRows[0];

  const monthlyRows = [...(overview?.monthly_spend ?? [])]
    .sort((a, b) => a.month.localeCompare(b.month));

  const topSuppliers = overview?.top_suppliers ?? [];
  const gapRows = overview?.gap_risk ?? [];
  const forecastRows = overview?.forecast_metrics ?? [];

  const highPriorityCount = gapRows.filter(
    (row) => row.review_priority?.toLowerCase().includes('high')
  ).length;

  const bestForecast = [...forecastRows].sort(
    (a, b) => numeric(a.WAPE_pct) - numeric(b.WAPE_pct)
  )[0];

  const databaseValue = health
    ? (health as unknown as { database?: string | { connected?: boolean } }).database
    : undefined;

  const databaseConnected =
    typeof databaseValue === 'object' && databaseValue !== null
      ? databaseValue.connected === true
      : databaseValue === 'connected';

  return (
    <div className="space-y-6">
      <div className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className={`p-2.5 rounded-xl border ${
              health?.status === 'healthy'
                ? 'bg-emerald-950/60 border-emerald-800 text-emerald-400'
                : 'bg-red-950/60 border-red-800 text-red-400'
            }`}
          >
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                System Status:
              </span>
              <span
                className={`text-xs font-bold ${
                  health?.status === 'healthy' ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {health?.status === 'healthy' ? 'FastAPI Connected' : 'Status Unavailable'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Database Connection:{' '}
              <strong className={databaseConnected ? 'text-emerald-400' : 'text-slate-300'}>
                {databaseConnected ? 'Connected' : 'Not verified'}
              </strong>
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Historical reporting period: {overview?.historical_period ?? 'Loading...'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 w-full md:w-auto justify-end">
          <button
            type="button"
            onClick={handleManualRefresh}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <Link
            to="/diagnostics"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors"
          >
            Endpoint Diagnostics <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {error && <ErrorBanner error={error} onRetry={handleManualRefresh} />}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        <MetricCard
          title="Latest Year Spend"
          value={latestYear ? formatEuro(numeric(latestYear.total_purchase_spend_eur)) : undefined}
          subtitle={latestYear ? `Historical year ${latestYear.year}` : 'Annual spend'}
          icon={<ShoppingCart className="w-4 h-4" />}
          badge="EUR"
          isLoading={isLoading}
        />
        <MetricCard
          title="SKUs Analyzed"
          value={overview?.sku_forecast_metrics?.length}
          subtitle="Forecast evaluation records"
          icon={<Box className="w-4 h-4" />}
          badge="Forecasts"
          isLoading={isLoading}
        />
        <MetricCard
          title="Suppliers"
          value={overview?.supplier_performance?.length}
          subtitle="Performance summary records"
          icon={<Truck className="w-4 h-4" />}
          badge="Historical"
          isLoading={isLoading}
        />
        <MetricCard
          title="Purchase Records"
          value={monthlyRows.reduce((sum, row) => sum + numeric(row.purchase_records), 0)}
          subtitle="Aggregated monthly records"
          icon={<Layers className="w-4 h-4" />}
          badge="2020–2024"
          isLoading={isLoading}
        />
        <MetricCard
          title="High-Priority Gaps"
          value={overview ? highPriorityCount : undefined}
          subtitle={`Within ${gapRows.length} ranked gap rows`}
          icon={<AlertOctagon className="w-4 h-4" />}
          badge="Review"
          isLoading={isLoading}
        />
        <MetricCard
          title="Best Forecast WAPE"
          value={bestForecast ? `${numeric(bestForecast.WAPE_pct).toFixed(2)}%` : undefined}
          subtitle={bestForecast ? bestForecast.model.replaceAll('_', ' ') : 'Forecast metric'}
          icon={<TrendingUp className="w-4 h-4" />}
          badge="Lower is better"
          isLoading={isLoading}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-xl bg-slate-900/60 border border-slate-800/80 p-5 shadow-lg backdrop-blur-sm">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-amber-400" />
                Monthly Procurement Spend
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Historical spend by month, reported in EUR
              </p>
            </div>
            <span className="text-xs text-slate-500">
              {monthlyRows.length} months
            </span>
          </div>

          {isLoading ? (
            <LoadingSpinner message="Loading procurement history..." />
          ) : monthlyRows.length === 0 ? (
            <EmptyState
              title="No monthly spend data"
              description="The procurement API returned no monthly spend records."
              icon={isBackendOffline ? 'offline' : 'database'}
              variant={isBackendOffline ? 'offline' : 'empty'}
            />
          ) : (
            <div className="space-y-3">
              {monthlyRows.slice(-6).map((row) => {
                const spend = numeric(row.total_spend);
                const maxSpend = Math.max(
                  ...monthlyRows.slice(-6).map((item) => numeric(item.total_spend)),
                  1
                );
                const width = Math.max(2, (spend / maxSpend) * 100);

                return (
                  <div key={row.month}>
                    <div className="flex justify-between gap-3 text-xs mb-1.5">
                      <span className="text-slate-300">{row.month.slice(0, 7)}</span>
                      <span className="text-slate-200 font-mono">
                        {formatEuro(spend)}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-amber-400"
                        style={{ width: `${width}%` }}
                      />
                    </div>
                  </div>
                );
              })}
              <p className="text-[11px] text-slate-500 pt-2">
                Showing the six latest months in the historical dataset.
              </p>
            </div>
          )}
        </div>

        <div className="rounded-xl bg-slate-900/60 border border-slate-800/80 p-5 shadow-lg backdrop-blur-sm">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
                <AlertOctagon className="w-4 h-4 text-amber-400" />
                Procurement Gap Review
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Ranked historical demand-versus-purchase cases
              </p>
            </div>
            <Link
              to="/recommendations"
              className="text-xs text-amber-400 hover:text-amber-300 inline-flex items-center gap-1"
            >
              Review <ArrowRight className="w-3 h-3" />
            </Link>
          </div>

          {isLoading ? (
            <LoadingSpinner message="Loading gap analysis..." />
          ) : gapRows.length === 0 ? (
            <EmptyState
              title="No ranked gap cases"
              description="No procurement gap records were returned."
              icon="database"
              variant="empty"
            />
          ) : (
            <div className="space-y-3">
              {gapRows.slice(0, 6).map((row, index) => (
                <div
                  key={`${row.sku_id}-${row.year}-${index}`}
                  className="p-3 rounded-lg bg-slate-950/40 border border-slate-800/70"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-200">
                      SKU {row.sku_id} · {row.year}
                    </span>
                    <span
                      className={`text-[10px] font-semibold ${
                        row.review_priority?.toLowerCase().includes('high')
                          ? 'text-amber-400'
                          : 'text-slate-400'
                      }`}
                    >
                      {row.review_priority || 'Review'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 mt-1.5 text-xs">
                    <span className="text-slate-500">{row.gap_direction}</span>
                    <span className="text-slate-200 font-mono">
                      {numeric(row.gap_percentage).toFixed(2)}%
                    </span>
                  </div>
                </div>
              ))}
              <p className="text-[11px] text-slate-500">
                These are ranked historical cases, not live alerts.
              </p>
            </div>
          )}
        </div>
      </div>

      <div className="rounded-xl bg-slate-900/60 border border-slate-800/80 p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-sm font-bold text-white uppercase tracking-wider">
              Top Suppliers by Historical Spend
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Supplier spend totals from the procurement report
            </p>
          </div>
          <span className="text-xs text-slate-500">
            {topSuppliers.length} suppliers returned
          </span>
        </div>

        {isLoading ? (
          <LoadingSpinner message="Loading supplier summaries..." />
        ) : topSuppliers.length === 0 ? (
          <EmptyState
            title="No supplier summary"
            description="The procurement API returned no supplier spend records."
            icon="database"
            variant="empty"
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="text-slate-500 border-b border-slate-800">
                  <th className="py-3 pr-4 font-medium">Supplier</th>
                  <th className="py-3 px-4 font-medium text-right">Spend (EUR)</th>
                  <th className="py-3 px-4 font-medium text-right">Quantity</th>
                  <th className="py-3 pl-4 font-medium text-right">Monthly records</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {topSuppliers.slice(0, 6).map((supplier) => (
                  <tr key={supplier.supplier_id} className="text-slate-300">
                    <td className="py-3 pr-4 font-medium">{supplier.supplier_name}</td>
                    <td className="py-3 px-4 text-right font-mono">
                      {formatEuro(numeric(supplier.total_spend))}
                    </td>
                    <td className="py-3 px-4 text-right font-mono">
                      {formatNumber(numeric(supplier.total_quantity), 2)}
                    </td>
                    <td className="py-3 pl-4 text-right font-mono">
                      {formatNumber(numeric(supplier.purchase_records))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
