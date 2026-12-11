import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ArrowRight,
  Database,
  Box,
  Truck,
  FileCheck,
  TrendingUp,
  AlertTriangle,
  Sparkles,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';

import {
  procurementService,
  type ProcurementOverviewSummary,
} from '../../services/procurement-service';
import {
  recommendationService,
  type ProcurementInsightsResponse,
} from '../../services/recommendation-service';
import { LoadingSpinner } from '../../components/feedback/LoadingSpinner';
import { ErrorBanner } from '../../components/feedback/ErrorBanner';
import { useCurrency } from '../../context/CurrencyContext';
import type { ApiError } from '../../types/api';

const numeric = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const formatModelName = (slug: string) =>
  slug
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

export const DashboardView: React.FC = () => {
  const { formatCurrency, config } = useCurrency();

  const [overview, setOverview] = useState<ProcurementOverviewSummary | null>(null);
  const [insights, setInsights] = useState<ProcurementInsightsResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [trendTimeframe, setTrendTimeframe] = useState<'18m' | '60m' | 'annual'>('18m');

  const fetchOverviewData = useCallback(async (signal?: AbortSignal) => {
    setIsLoading(true);
    try {
      const [ov, ins] = await Promise.all([
        procurementService.getOverviewSummary(signal),
        recommendationService.getInsights(signal).catch(() => null),
      ]);
      setOverview(ov);
      if (ins) setInsights(ins);
      setError(null);
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr?.kind !== 'aborted') {
        setError(apiErr);
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchOverviewData(controller.signal);

    const handleExternalRefresh = () => void fetchOverviewData();
    window.addEventListener('ecco:refresh-data', handleExternalRefresh);
    return () => {
      controller.abort();
      window.removeEventListener('ecco:refresh-data', handleExternalRefresh);
    };
  }, [fetchOverviewData]);

  const bestModel = useMemo(() => {
    const sorted = [...(overview?.forecast_metrics ?? [])].sort(
      (a, b) => numeric(a.WAPE_pct) - numeric(b.WAPE_pct)
    );
    return sorted[0] ?? null;
  }, [overview]);

  const trendData = useMemo<
    Array<{ label: string; spend?: number; volume?: number }>
  >(() => {
    if (trendTimeframe === 'annual') {
      return [...(overview?.annual_summary ?? [])]
        .sort((a, b) => numeric(a.year) - numeric(b.year))
        .map((r) => ({
          label: String(r.year),
          spend: numeric(r.total_purchase_spend_eur),
          volume: numeric(r.total_purchases),
        }));
    }
    const monthly = [...(overview?.monthly_spend ?? [])].sort((a, b) =>
      a.month.localeCompare(b.month)
    );
    const sliceCount = trendTimeframe === '18m' ? -18 : -60;
    return monthly.slice(sliceCount).map((m) => ({
      label: m.month.slice(0, 7),
      spend: numeric(m.total_spend),
      volume: numeric(m.total_quantity),
    }));
  }, [overview, trendTimeframe]);

  if (isLoading && !overview) {
    return <LoadingSpinner message="Loading procurement overview and backend insights..." />;
  }

  // Adaptive summary values
  const totalSkus = overview?.meta?.sku_count ?? null;
  const totalSuppliers = overview?.meta?.vendor_count ?? null;
  const totalRecords = overview?.kpis?.source_preserved_rows ?? null;
  const demandTrendPct = overview?.kpis?.yoy_spend_change_pct ?? null;
  const forecastLabel = bestModel ? formatModelName(bestModel.model) : null;
  const forecastWape = bestModel ? numeric(bestModel.WAPE_pct) : null;
  const stockoutRiskCount =
    insights?.stockout_risks?.length ?? overview?.kpis?.pending_sku_count ?? null;

  const topCommoditySwing = insights?.commodity_fluctuations?.[0] ?? null;

  // Compact top findings for the Key Findings card
  const keyFindings: Array<{ title: string; detail: string; badge: string; tone: 'good' | 'warn' | 'alert' }> = [];
  if (insights) {
    if (insights.increasing_demand[0]) {
      const topInc = insights.increasing_demand[0];
      keyFindings.push({
        title: `Demand Surge: ${topInc.description}`,
        detail: `${topInc.evidence}. Consider reviewing safety-stock coverage.`,
        badge: `+${topInc.change_pct}%`,
        tone: 'warn',
      });
    }
    if (insights.stockout_risks[0]) {
      const topRisk = insights.stockout_risks[0];
      keyFindings.push({
        title: `Stockout Exposure: ${topRisk.description}`,
        detail: `${topRisk.evidence} across ${insights.stockout_risks.length} flagged SKUs.`,
        badge: `${topRisk.risk_level} Risk`,
        tone: 'alert',
      });
    }
    if (insights.supplier_concerns[0]) {
      const topSup = insights.supplier_concerns[0];
      keyFindings.push({
        title: `Supplier Delivery Alert: ${topSup.vendor_name}`,
        detail: `Average on-time delivery at ${topSup.avg_otif_pct}% (${topSup.avg_lead_days}d lead time).`,
        badge: `OTIF ${topSup.avg_otif_pct}%`,
        tone: topSup.severity === 'Critical' ? 'alert' : 'warn',
      });
    }
    if (topCommoditySwing) {
      keyFindings.push({
        title: `Commodity Price Shift: ${topCommoditySwing.commodity_name}`,
        detail: `${topCommoditySwing.yoy_change_pct >= 0 ? '+' : ''}${topCommoditySwing.yoy_change_pct}% move (${topCommoditySwing.source_type}).`,
        badge: topCommoditySwing.alert_level,
        tone: Math.abs(topCommoditySwing.yoy_change_pct) >= 12 ? 'alert' : 'good',
      });
    }
  }

  return (
    <div className="space-y-5">
      {error && <ErrorBanner error={error} onRetry={() => void fetchOverviewData()} />}

      {/* Active Dataset Strip + Simple Action */}
      <div className="bg-white border border-[#E5EAED] rounded-[16px] p-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-[10px] bg-[#FEF3EC] border border-[#F47721]/25 flex items-center justify-center shrink-0">
            <Database className="w-4 h-4 text-[#F47721]" />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#71808A]">
              Active Dataset
            </div>
            <div className="text-sm font-extrabold text-[#17232B] truncate">
              ECCO Procurement Database ({overview?.historical_period ?? '2020-01 to 2026-09'})
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <Link
            to="/forecasts"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-[#F47721] hover:bg-[#D9610E] text-white shadow-xs"
          >
            <span>Open Forecast</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* Adaptive Summary KPI Strip — renders ONLY available data cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {totalSkus !== null && (
          <div className="bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-xs flex items-start justify-between gap-3">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block">
                Total SKUs / Items
              </span>
              <strong className="text-2xl font-extrabold text-[#17232B] block mt-1">
                {totalSkus.toLocaleString()}
              </strong>
              <span className="text-xs text-[#71808A]">
                Active footwear materials
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-[#F4F6F7] text-[#F47721]">
              <Box className="w-4 h-4" />
            </div>
          </div>
        )}

        {totalSuppliers !== null && (
          <div className="bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-xs flex items-start justify-between gap-3">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block">
                Total Suppliers
              </span>
              <strong className="text-2xl font-extrabold text-[#17232B] block mt-1">
                {totalSuppliers.toLocaleString()}
              </strong>
              <span className="text-xs text-[#71808A]">
                {insights?.supplier_concerns?.length
                  ? `${insights.supplier_concerns.length} delivery alerts flagged`
                  : 'Verified sourcing partners'}
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-[#F4F6F7] text-[#2867E8]">
              <Truck className="w-4 h-4" />
            </div>
          </div>
        )}

        {totalRecords !== null && (
          <div className="bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-xs flex items-start justify-between gap-3">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block">
                Purchase Records
              </span>
              <strong className="text-2xl font-extrabold text-[#17232B] block mt-1">
                {totalRecords.toLocaleString()}
              </strong>
              <span className="text-xs text-[#71808A]">
                {overview?.kpis?.total_months ?? 81} months in PostgreSQL
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-[#F4F6F7] text-[#16A77A]">
              <FileCheck className="w-4 h-4" />
            </div>
          </div>
        )}

        {demandTrendPct !== null && (
          <div className="bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-xs flex items-start justify-between gap-3">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block">
                Overall Demand Trend
              </span>
              <strong
                className={`text-2xl font-extrabold block mt-1 ${
                  demandTrendPct >= 0 ? 'text-[#16A77A]' : 'text-[#D13939]'
                }`}
              >
                {demandTrendPct >= 0 ? '+' : ''}
                {demandTrendPct.toFixed(1)}%
              </strong>
              <span className="text-xs text-[#71808A]">
                Year-over-year spend trajectory
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-[#F4F6F7] text-[#16A77A]">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
        )}

        <div className="bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-xs flex items-start justify-between gap-3">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block">
              Forecast Status
            </span>
            <strong className="text-lg font-extrabold text-[#17232B] block mt-1 truncate max-w-[230px]">
              {forecastLabel || 'Needs >= 12 Months'}
            </strong>
            <span className="text-xs text-[#16A77A] font-semibold">
              {forecastWape !== null
                ? `Auto-selected (${forecastWape.toFixed(1)}% WAPE error)`
                : 'Evaluating forecast metrics'}
            </span>
          </div>
          <div className="p-2.5 rounded-xl bg-[#FEF3EC] text-[#F47721]">
            <Sparkles className="w-4 h-4" />
          </div>
        </div>

        {(stockoutRiskCount !== null || topCommoditySwing !== null) && (
          <div className="bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-xs flex items-start justify-between gap-3">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block">
                Risks & Commodity Moves
              </span>
              <strong className="text-2xl font-extrabold text-[#D13939] block mt-1">
                {(stockoutRiskCount ?? 0).toLocaleString()} flagged
              </strong>
              <span className="text-xs text-[#71808A] truncate block max-w-[230px]">
                {topCommoditySwing
                  ? `${topCommoditySwing.commodity_name}: ${topCommoditySwing.yoy_change_pct >= 0 ? '+' : ''}${topCommoditySwing.yoy_change_pct}%`
                  : 'Stockout & volatility checks active'}
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-[#FDECEC] text-[#D13939]">
              <AlertTriangle className="w-4 h-4" />
            </div>
          </div>
        )}
      </div>

      {/* Main Content Grid: 1 Clear Chart + Backend Insights Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5EAED] mb-4">
            <div>
              <h3 className="text-base font-extrabold text-[#17232B] m-0">
                Procurement Spend Trend ({config.code})
              </h3>
              <p className="text-xs text-[#71808A] m-0 mt-0.5">
                Historical spend progression across selected months
              </p>
            </div>

            <div className="flex items-center bg-[#F4F6F7] p-0.5 rounded-lg border border-[#E5EAED]">
              {(['18m', '60m', 'annual'] as const).map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTrendTimeframe(tf)}
                  className={`px-2.5 py-1 text-xs font-bold rounded-md cursor-pointer ${
                    trendTimeframe === tf
                      ? 'bg-white text-[#17232B] shadow-xs'
                      : 'text-[#71808A] hover:text-[#17232B]'
                  }`}
                >
                  {tf === 'annual' ? 'Annual' : tf.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div className="h-[300px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendData} margin={{ top: 10, right: 15, left: 10, bottom: 5 }}>
                <defs>
                  <linearGradient id="overviewSpendGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2867E8" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="#2867E8" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" vertical={false} />
                <XAxis dataKey="label" stroke="#71808A" fontSize={11} tickLine={false} />
                <YAxis
                  stroke="#71808A"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => formatCurrency(v)}
                />
                <Tooltip formatter={(val: unknown) => [formatCurrency(Number(val)), 'Spend']} />
                <Area
                  type="monotone"
                  dataKey="spend"
                  stroke="#2867E8"
                  strokeWidth={2.5}
                  fill="url(#overviewSpendGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Backend Automated Key Findings */}
        <div className="lg:col-span-5 bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-xs space-y-3.5">
          <div className="flex items-center justify-between pb-3 border-b border-[#E5EAED]">
            <div>
              <h3 className="text-base font-extrabold text-[#17232B] m-0">
                Key Insights & Actions
              </h3>
              <p className="text-xs text-[#71808A] m-0 mt-0.5">
                Automatically surfaced by backend analysis
              </p>
            </div>
            <Link
              to="/insights"
              className="text-xs font-bold text-[#F47721] hover:underline inline-flex items-center gap-1"
            >
              <span>View All</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {keyFindings.length === 0 ? (
            <p className="text-xs text-[#71808A] py-4">
              No immediate procurement anomalies detected for the active dataset.
            </p>
          ) : (
            <div className="space-y-2.5">
              {keyFindings.map((item, idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-[12px] bg-[#F8FAFB] border border-[#E5EAED] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#17232B] truncate">{item.title}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                        item.tone === 'alert'
                          ? 'bg-[#FDECEC] text-[#D13939]'
                          : item.tone === 'warn'
                          ? 'bg-[#FEF3EC] text-[#F47721]'
                          : 'bg-[#EBF7F2] text-[#16A77A]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#71808A] m-0 leading-relaxed">{item.detail}</p>
                </div>
              ))}
            </div>
          )}

          <div className="pt-2 border-t border-[#E5EAED] flex items-center justify-between text-xs">
            <Link
              to="/commodity-intelligence"
              className="font-semibold text-[#2867E8] hover:underline inline-flex items-center gap-1"
            >
              <span>Commodity Markets</span>
              <ArrowRight className="w-3 h-3" />
            </Link>
            <Link
              to="/forecasts"
              className="font-semibold text-[#17232B] hover:text-[#F47721] inline-flex items-center gap-1"
            >
              <span>Forecasting Workspace</span>
              <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};
