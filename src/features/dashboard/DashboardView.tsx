import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  ArrowDownRight,
  TrendingUp,
  AlertTriangle,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  Cell,
  PieChart,
  Pie,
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
import { StatusBadge } from '../../components/data-display/StatusBadge';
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

const DONUT_MONO_COLORS = ['#202B32', '#F47721', '#2867E8', '#16A77A', '#71808A'];

export const DashboardView: React.FC = () => {
  const { formatCurrency, config } = useCurrency();
  const navigate = useNavigate();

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
    Array<{ label: string; spend: number; volume: number }>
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

  const windowSpendTotal = useMemo(
    () => trendData.reduce((acc, row) => acc + row.spend, 0),
    [trendData]
  );

  if (isLoading && !overview) {
    return <LoadingSpinner message="Loading procurement overview and backend insights..." />;
  }

  const totalSkus = overview?.meta?.sku_count ?? null;
  const totalSuppliers = overview?.meta?.vendor_count ?? null;
  const totalRecords = overview?.kpis?.source_preserved_rows ?? null;
  const demandTrendPct = overview?.kpis?.yoy_spend_change_pct ?? null;
  const forecastLabel = bestModel ? formatModelName(bestModel.model) : null;
  const forecastWape = bestModel ? numeric(bestModel.WAPE_pct) : null;
  const stockoutRiskCount =
    insights?.stockout_risks?.length ?? overview?.kpis?.pending_sku_count ?? null;
  const topCommoditySwing = insights?.commodity_fluctuations?.[0] ?? null;

  // Compact top findings styled with Figma pastel pill vocabulary
  const keyFindings: Array<{
    tag: string;
    title: string;
    detail: string;
    tone: 'amber' | 'blue' | 'violet' | 'rose' | 'emerald';
    to: string;
  }> = [];
  if (insights) {
    if (insights.increasing_demand[0]) {
      const topInc = insights.increasing_demand[0];
      keyFindings.push({
        tag: `Demand +${topInc.change_pct}%`,
        title: topInc.description,
        detail: `${topInc.evidence}. Review safety-stock coverage.`,
        tone: 'amber',
        to: '/insights',
      });
    }
    if (insights.stockout_risks[0]) {
      const topRisk = insights.stockout_risks[0];
      keyFindings.push({
        tag: `${topRisk.risk_level} Stockout Risk`,
        title: topRisk.description,
        detail: `${topRisk.evidence} (${insights.stockout_risks.length} flagged SKUs).`,
        tone: 'rose',
        to: '/insights',
      });
    }
    if (insights.supplier_concerns[0]) {
      const topSup = insights.supplier_concerns[0];
      keyFindings.push({
        tag: `OTIF ${topSup.avg_otif_pct}%`,
        title: topSup.vendor_name,
        detail: `Average lead time ${topSup.avg_lead_days} days across vendor lines.`,
        tone: topSup.severity === 'Critical' ? 'rose' : 'violet',
        to: '/suppliers',
      });
    }
    if (topCommoditySwing) {
      keyFindings.push({
        tag: `${topCommoditySwing.yoy_change_pct >= 0 ? '+' : ''}${topCommoditySwing.yoy_change_pct}% YoY`,
        title: topCommoditySwing.commodity_name,
        detail: `${topCommoditySwing.source_type} • ${topCommoditySwing.alert_level} move.`,
        tone: 'blue',
        to: '/commodity-intelligence',
      });
    }
  }

  const pillClassMap: Record<'amber' | 'blue' | 'violet' | 'rose' | 'emerald', string> = {
    amber: 'bg-[#FEF3EC] text-[#B84F0B]',
    blue: 'bg-[#EBF2FE] text-[#1D54C4]',
    violet: 'bg-[#FEF3EC] text-[#B84F0B]',
    rose: 'bg-[#FDECEC] text-[#B32828]',
    emerald: 'bg-[#EBF7F2] text-[#117A5A]',
  };

  const materialGroupSlices = (overview?.material_groups ?? []).slice(0, 5);
  const topMaterials = (overview?.top_materials ?? []).slice(0, 5);

  return (
    <div className="space-y-6">
      {error && <ErrorBanner error={error} onRetry={() => void fetchOverviewData()} />}

      {/* Row 1: Unified Procurement Summary Strip */}
      <div className="rounded-[8px] bg-white border border-[#E2E7EB] shadow-[0_1px_2px_rgba(23,35,43,0.04)] grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E7EB] overflow-hidden">
        {totalSkus !== null && (
          <button
            type="button"
            onClick={() => navigate('/skus')}
            className="text-left p-4 sm:px-5 hover:bg-[#F8FAFB] transition-colors cursor-pointer"
          >
            <span className="text-xs font-medium text-[#55646E] block">Total SKUs</span>
            <strong className="text-[22px] sm:text-[24px] font-semibold tracking-[-0.02em] text-[#17232B] tabular-nums block mt-1">
              {totalSkus.toLocaleString()} Materials
            </strong>
            <span className="text-[11px] text-[#6E7E88] block mt-1">Footwear components & raw hides</span>
          </button>
        )}

        {totalSuppliers !== null && (
          <button
            type="button"
            onClick={() => navigate('/suppliers')}
            className="text-left p-4 sm:px-5 hover:bg-[#F8FAFB] transition-colors cursor-pointer"
          >
            <span className="text-xs font-medium text-[#55646E] block">Active Suppliers</span>
            <strong className="text-[22px] sm:text-[24px] font-semibold tracking-[-0.02em] text-[#17232B] tabular-nums block mt-1">
              {totalSuppliers.toLocaleString()} Vendors
            </strong>
            <span className="text-[11px] text-[#6E7E88] block mt-1">Contracted tanneries & partners</span>
          </button>
        )}

        {totalRecords !== null && (
          <button
            type="button"
            onClick={() => navigate('/purchases')}
            className="text-left p-4 sm:px-5 hover:bg-[#F8FAFB] transition-colors cursor-pointer"
          >
            <span className="text-xs font-medium text-[#55646E] block">Purchase Records</span>
            <strong className="text-[22px] sm:text-[24px] font-semibold tracking-[-0.02em] text-[#17232B] tabular-nums block mt-1">
              {totalRecords.toLocaleString()} Rows
            </strong>
            <span className="text-[11px] text-[#6E7E88] block mt-1">Historical PO & receipt ledger</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => navigate('/forecasts')}
          className="text-left p-4 sm:px-5 hover:bg-[#F8FAFB] transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#55646E]">Selected Demand Model</span>
            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-[4px] bg-[#EBF7F2] text-[#117A5A] tabular-nums">
              {forecastWape !== null ? `${forecastWape.toFixed(1)}% WAPE` : 'Validated'}
            </span>
          </div>
          <strong className="text-[20px] sm:text-[22px] font-semibold tracking-[-0.02em] text-[#F47721] block mt-1 truncate">
            {forecastLabel || 'Evaluating...'}
          </strong>
          <span className="text-[11px] text-[#6E7E88] block mt-1">Out-of-sample holdout champion</span>
        </button>
      </div>

      {/* Row 2: Primary Spend Trend (Left/Primary) + Attention & Risk Signals (Right/Secondary) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Primary Spend Trend Surface */}
        <div className="lg:col-span-8 rounded-[8px] bg-white border border-[#E2E7EB] p-5 shadow-[0_1px_2px_rgba(23,35,43,0.04)] flex flex-col gap-3">
          <div>
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-semibold text-[#17232B] m-0">
                  Procurement Spend Trend ({config.code})
                </h2>
                <div className="flex items-center gap-2.5 mt-2 flex-wrap">
                  <strong className="text-[26px] font-semibold tracking-[-0.02em] text-[#17232B] tabular-nums">
                    {formatCurrency(windowSpendTotal)}
                  </strong>
                  {demandTrendPct !== null && (
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] text-[11px] font-medium tabular-nums ${
                        demandTrendPct >= 0
                          ? 'bg-[#EBF7F2] text-[#117A5A]'
                          : 'bg-[#FDECEC] text-[#B32828]'
                      }`}
                    >
                      {demandTrendPct >= 0 ? (
                        <ArrowUpRight className="w-3 h-3" />
                      ) : (
                        <ArrowDownRight className="w-3 h-3" />
                      )}
                      {demandTrendPct >= 0 ? '+' : ''}
                      {demandTrendPct.toFixed(1)}% YoY
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#55646E] m-0 mt-1">
                  Window Total • {overview?.historical_period ?? '2020-01 to 2026-09'}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <div className="inline-flex items-center rounded-[6px] border border-[#E2E7EB] bg-[#F4F6F7] p-0.5">
                  {(['18m', '60m', 'annual'] as const).map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => setTrendTimeframe(tf)}
                      className={`px-2.5 py-1 text-xs rounded-[4px] cursor-pointer transition-colors ${
                        trendTimeframe === tf
                          ? 'bg-[#202B32] text-white font-semibold'
                          : 'text-[#55646E] font-medium hover:text-[#17232B]'
                      }`}
                    >
                      {tf === 'annual' ? 'Annual' : tf.toUpperCase()}
                    </button>
                  ))}
                </div>
                <Link
                  to="/purchases"
                  className="crm-btn-secondary"
                >
                  <span>Ledger</span>
                  <ArrowRight className="w-3 h-3 text-[#55646E]" />
                </Link>
              </div>
            </div>
          </div>

          <div className="flex-1 min-h-[290px] w-full pt-1">
            <ResponsiveContainer width="100%" height="100%" minHeight={290}>
              <BarChart data={trendData} margin={{ top: 6, right: 12, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E7EB" vertical={false} />
                <XAxis
                  dataKey="label"
                  stroke="#6E7E88"
                  fontSize={11}
                  tickLine={false}
                  axisLine={{ stroke: '#E2E7EB' }}
                />
                <YAxis
                  stroke="#6E7E88"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => formatCurrency(v)}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(244, 119, 33, 0.05)' }}
                  content={({ active, payload, label }) => {
                    if (active && payload && payload.length) {
                      const d = payload[0].payload as { spend: number; volume: number };
                      return (
                        <div className="bg-white border border-[#CBD4DA] rounded-[6px] px-3 py-2 shadow-[0_8px_20px_-4px_rgba(23,35,43,0.14)] text-xs space-y-1">
                          <div className="font-semibold text-[#17232B]">{label}</div>
                          <div className="text-[#17232B] tabular-nums">
                            Spend: <strong className="font-semibold">{formatCurrency(d.spend)}</strong>
                          </div>
                          <div className="text-[11px] text-[#55646E] tabular-nums">
                            Volume: {d.volume.toLocaleString()} units
                          </div>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Bar
                  dataKey="spend"
                  name="Spend"
                  fill="#DDE4E8"
                  radius={[4, 4, 0, 0]}
                  maxBarSize={36}
                  activeBar={{ fill: '#F47721' }}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Right Insights & Risk Feed */}
        <div className="lg:col-span-4 rounded-[8px] bg-white border border-[#E2E7EB] p-5 shadow-[0_1px_2px_rgba(23,35,43,0.04)] flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#E2E7EB]">
              <h2 className="text-[15px] font-semibold text-[#17232B] m-0">
                Key Insights & Risks
              </h2>
              <Link
                to="/insights"
                className="text-xs font-medium text-[#F47721] hover:text-[#D86211] inline-flex items-center gap-1"
              >
                <span>View all</span>
                <ArrowRight className="w-3 h-3" />
              </Link>
            </div>

            {keyFindings.length === 0 ? (
              <p className="text-xs text-[#55646E] m-0 leading-relaxed">
                No immediate procurement anomalies flagged for the active dataset ({overview?.historical_period ?? '2020-01 to 2026-09'}).
              </p>
            ) : (
              <div className="divide-y divide-[#E2E7EB]">
                {keyFindings.map((item, idx) => (
                  <Link
                    key={idx}
                    to={item.to}
                    className="block py-3 first:pt-0 last:pb-0 group"
                  >
                    <span
                      className={`inline-block px-1.5 py-0.5 rounded-[4px] text-[10px] font-semibold mb-1.5 ${pillClassMap[item.tone]}`}
                    >
                      {item.tag}
                    </span>
                    <div className="text-[13px] font-semibold text-[#17232B] group-hover:text-[#F47721] transition-colors truncate">
                      {item.title}
                    </div>
                    <p className="text-xs text-[#55646E] m-0 mt-0.5 leading-relaxed">
                      {item.detail}
                    </p>
                  </Link>
                ))}
              </div>
            )}
          </div>

          <div className="mt-4 pt-3 border-t border-[#E2E7EB] flex items-center justify-between text-[11px] text-[#55646E]">
            <span>
              {stockoutRiskCount !== null ? `${stockoutRiskCount} SKU alerts monitored` : 'Live analytics'}
            </span>
            <Link
              to="/forecasts"
              className="font-medium text-[#2867E8] hover:underline inline-flex items-center gap-1"
            >
              Open Forecasting
              <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
        </div>
      </div>

      {/* Row 3: Top Materials Table + Category Breakdown */}
      {(topMaterials.length > 0 || materialGroupSlices.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {topMaterials.length > 0 && (
            <div className="lg:col-span-8 rounded-[8px] bg-white border border-[#E2E7EB] shadow-[0_1px_2px_rgba(23,35,43,0.04)] overflow-hidden flex flex-col">
              <div className="px-5 py-3.5 border-b border-[#E2E7EB] flex items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-[#17232B] m-0">
                  Top Footwear Materials by Spend
                </h2>
                <Link
                  to="/skus"
                  className="crm-btn-secondary"
                >
                  <span>Explore Catalog</span>
                  <ArrowRight className="w-3 h-3 text-[#55646E]" />
                </Link>
              </div>
              <div className="overflow-x-auto flex-1">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#F8FAFB] border-b border-[#E2E7EB] text-[#55646E] text-[11px] font-semibold">
                      <th className="px-4 py-2.5">Material</th>
                      <th className="px-4 py-2.5">Group</th>
                      <th className="px-4 py-2.5 text-right">PO Lines</th>
                      <th className="px-4 py-2.5 text-right">Total Spend</th>
                      <th className="px-4 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E7EB]">
                    {topMaterials.map((mat) => (
                      <tr key={mat.materialId} className="hover:bg-[#F8FAFB] transition-colors">
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-[#17232B] truncate max-w-[240px]">
                            {mat.description}
                          </div>
                          <div className="text-[11px] font-mono text-[#55646E]">
                            {mat.skuCode}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="px-1.5 py-0.5 rounded-[4px] bg-[#EBF2FE] text-[#1D54C4] text-[11px] font-medium">
                            {mat.materialGroup}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-[#55646E] tabular-nums">
                          {mat.transactions.toLocaleString()}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold text-[#117A5A] tabular-nums">
                          {formatCurrency(mat.totalSpend)}
                        </td>
                        <td className="px-4 py-2.5">
                          <StatusBadge status="Active" size="sm" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {materialGroupSlices.length > 0 && (
            <div className="lg:col-span-4 rounded-[8px] bg-white border border-[#E2E7EB] p-5 shadow-[0_1px_2px_rgba(23,35,43,0.04)] flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E2E7EB]">
                <h2 className="text-[15px] font-semibold text-[#17232B] m-0">
                  Material Categories
                </h2>
                <TrendingUp className="w-4 h-4 text-[#F47721]" />
              </div>

              <div className="h-[190px] w-full relative my-2">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={materialGroupSlices}
                      dataKey="spend"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={56}
                      outerRadius={80}
                      paddingAngle={2}
                      stroke="none"
                    >
                      {materialGroupSlices.map((_, idx) => (
                        <Cell
                          key={`cat-slice-${idx}`}
                          fill={DONUT_MONO_COLORS[idx % DONUT_MONO_COLORS.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: unknown, name: unknown) => [
                        formatCurrency(Number(val)),
                        String(name),
                      ]}
                      contentStyle={{
                        borderRadius: '6px',
                        border: '1px solid #CBD4DA',
                        fontSize: '12px',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="text-lg font-semibold text-[#17232B] leading-tight tabular-nums">
                    {totalSkus !== null ? totalSkus.toLocaleString() : materialGroupSlices.length}
                  </span>
                  <span className="text-[11px] font-medium text-[#55646E]">Materials</span>
                </div>
              </div>

              <div className="space-y-1.5 pt-2.5 border-t border-[#E2E7EB]">
                {materialGroupSlices.map((g, idx) => (
                  <div key={g.name} className="flex items-center justify-between text-xs gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-[2px] shrink-0"
                        style={{ backgroundColor: DONUT_MONO_COLORS[idx % DONUT_MONO_COLORS.length] }}
                      />
                      <span className="text-[#17232B] font-medium truncate">{g.name}</span>
                    </div>
                    <span className="font-mono text-[11px] text-[#55646E] tabular-nums shrink-0">
                      {g.percentage.toFixed(1)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Quiet Alert Strip if no insights loaded */}
      {!insights && !error && (
        <div className="rounded-[8px] border border-[#E2E7EB] bg-[#F8FAFB] px-4 py-3 text-xs text-[#55646E] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-[#F47721] shrink-0" />
          <span>Backend overview metrics loaded; procurement risk feed is currently empty.</span>
        </div>
      )}
    </div>
  );
};
