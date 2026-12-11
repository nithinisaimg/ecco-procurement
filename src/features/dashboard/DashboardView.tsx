import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  ArrowDownRight,
  Box,
  Truck,
  FileCheck,
  TrendingUp,
  AlertTriangle,
  Sparkles,
  ChevronRight,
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
    amber: 'bg-[#FEF3EC] text-[#D86211]',
    blue: 'bg-[#EBF2FE] text-[#2867E8]',
    violet: 'bg-[#FEF3EC] text-[#F47721]',
    rose: 'bg-[#FDECEC] text-[#D13939]',
    emerald: 'bg-[#EBF7F2] text-[#16A77A]',
  };

  const materialGroupSlices = (overview?.material_groups ?? []).slice(0, 5);
  const topMaterials = (overview?.top_materials ?? []).slice(0, 5);

  return (
    <div className="space-y-5">
      {error && <ErrorBanner error={error} onRetry={() => void fetchOverviewData()} />}

      {/* Row 1: 4 Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {totalSkus !== null && (
          <button
            type="button"
            onClick={() => navigate('/skus')}
            className="text-left rounded-[12px] bg-white border border-[#E5EAED] p-4 shadow-[0_1px_2px_rgba(23,35,43,0.03)] hover:border-[#F47721]/50 hover:bg-[#F8FAFB] transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between mb-3">
              <span className="w-7 h-7 rounded-[8px] bg-[#FEF3EC] border border-[#FCDDC8] flex items-center justify-center text-[#F47721]">
                <Box className="w-3.5 h-3.5" />
              </span>
              <ChevronRight className="w-4 h-4 text-[#8C9BA5]" />
            </div>
            <span className="text-xs font-medium text-[#71808A] block">Total SKUs</span>
            <strong className="text-[22px] sm:text-[24px] font-semibold tracking-[-0.02em] text-[#17232B] tabular-nums block mt-0.5">
              {totalSkus.toLocaleString()} Materials
            </strong>
          </button>
        )}

        {totalSuppliers !== null && (
          <button
            type="button"
            onClick={() => navigate('/suppliers')}
            className="text-left rounded-[12px] bg-white border border-[#E5EAED] p-4 shadow-[0_1px_2px_rgba(23,35,43,0.03)] hover:border-[#F47721]/50 hover:bg-[#F8FAFB] transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between mb-3">
              <span className="w-7 h-7 rounded-[8px] bg-[#EBF2FE] border border-[#CDE0FC] flex items-center justify-center text-[#2867E8]">
                <Truck className="w-3.5 h-3.5" />
              </span>
              <ChevronRight className="w-4 h-4 text-[#8C9BA5]" />
            </div>
            <span className="text-xs font-medium text-[#71808A] block">Active Suppliers</span>
            <strong className="text-[22px] sm:text-[24px] font-semibold tracking-[-0.02em] text-[#17232B] tabular-nums block mt-0.5">
              {totalSuppliers.toLocaleString()} Vendors
            </strong>
          </button>
        )}

        {totalRecords !== null && (
          <button
            type="button"
            onClick={() => navigate('/purchases')}
            className="text-left rounded-[12px] bg-white border border-[#E5EAED] p-4 shadow-[0_1px_2px_rgba(23,35,43,0.03)] hover:border-[#F47721]/50 hover:bg-[#F8FAFB] transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between mb-3">
              <span className="w-7 h-7 rounded-[8px] bg-[#F4F6F7] border border-[#E5EAED] flex items-center justify-center text-[#202B32]">
                <FileCheck className="w-3.5 h-3.5" />
              </span>
              <ChevronRight className="w-4 h-4 text-[#8C9BA5]" />
            </div>
            <span className="text-xs font-medium text-[#71808A] block">Purchase Records</span>
            <strong className="text-[22px] sm:text-[24px] font-semibold tracking-[-0.02em] text-[#17232B] tabular-nums block mt-0.5">
              {totalRecords.toLocaleString()} Rows
            </strong>
          </button>
        )}

        <button
          type="button"
          onClick={() => navigate('/forecasts')}
          className="text-left rounded-[12px] bg-white border border-[#E5EAED] p-4 shadow-[0_1px_2px_rgba(23,35,43,0.03)] hover:border-[#F47721]/50 hover:bg-[#F8FAFB] transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between mb-3">
            <span className="w-7 h-7 rounded-[8px] bg-[#EBF7F2] border border-[#CDEEDF] flex items-center justify-center text-[#16A77A]">
              <Sparkles className="w-3.5 h-3.5" />
            </span>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#EBF7F2] text-[#16A77A]">
              {forecastWape !== null ? `${forecastWape.toFixed(1)}% WAPE` : 'Validated'}
            </span>
          </div>
          <span className="text-xs font-medium text-[#71808A] block">Auto Champion Model</span>
          <strong className="text-[20px] sm:text-[22px] font-semibold tracking-[-0.02em] text-[#F47721] block mt-0.5 truncate">
            {forecastLabel || 'Evaluating...'}
          </strong>
        </button>
      </div>

      {/* Row 2: Left Key Insights Feed + Right Procurement Spend Bar Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left Feed Card */}
        <div className="lg:col-span-4 rounded-[12px] bg-white border border-[#E5EAED] p-5 shadow-[0_1px_2px_rgba(23,35,43,0.03)] flex flex-col justify-between">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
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
              <div className="p-4 rounded-[10px] bg-[#F8FAFB] border border-[#E5EAED] text-xs text-[#71808A]">
                No immediate procurement anomalies flagged for the active PostgreSQL dataset ({overview?.historical_period ?? '2020-01 to 2026-09'}).
              </div>
            ) : (
              <div className="space-y-3.5">
                {keyFindings.map((item, idx) => (
                  <Link
                    key={idx}
                    to={item.to}
                    className="block pb-3.5 border-b border-[#E5EAED] last:border-b-0 last:pb-0 group"
                  >
                    <span
                      className={`inline-block px-2 py-0.5 rounded-[5px] text-[10px] font-semibold mb-1.5 ${pillClassMap[item.tone]}`}
                    >
                      {item.tag}
                    </span>
                    <div className="text-[13px] font-semibold text-[#17232B] group-hover:text-[#F47721] transition-colors truncate">
                      {item.title}
                    </div>
                    <p className="text-[11px] text-[#71808A] m-0 mt-0.5 leading-relaxed">
                      {item.detail}
                    </p>
                  </Link>
                ))}
              </div>
            )}
          </div>

          <div className="mt-4 pt-3 border-t border-[#E5EAED] flex items-center justify-between text-[11px] text-[#71808A]">
            <span>
              {stockoutRiskCount !== null ? `${stockoutRiskCount} SKU risk alerts monitored` : 'PostgreSQL live analytics'}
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

        {/* Right Primary Chart Card */}
        <div className="lg:col-span-8 rounded-[12px] bg-white border border-[#E5EAED] p-5 shadow-[0_1px_2px_rgba(23,35,43,0.03)] flex flex-col gap-3">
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
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${
                        demandTrendPct >= 0
                          ? 'bg-[#EBF7F2] text-[#16A77A]'
                          : 'bg-[#FDECEC] text-[#D13939]'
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
                <p className="text-[11px] text-[#71808A] m-0 mt-1">
                  Window Total • {overview?.historical_period ?? '2020-01 to 2026-09'}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <div className="inline-flex items-center rounded-[8px] border border-[#E5EAED] bg-[#F4F6F7] p-0.5">
                  {(['18m', '60m', 'annual'] as const).map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => setTrendTimeframe(tf)}
                      className={`px-2.5 py-1 text-xs rounded-[6px] cursor-pointer transition-colors ${
                        trendTimeframe === tf
                          ? 'bg-[#202B32] text-white font-semibold shadow-xs'
                          : 'text-[#71808A] font-medium hover:text-[#17232B]'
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
                  <ArrowRight className="w-3 h-3 text-[#71808A]" />
                </Link>
              </div>
            </div>
          </div>

          <div className="flex-1 min-h-[290px] w-full pt-1">
            <ResponsiveContainer width="100%" height="100%" minHeight={290}>
              <BarChart data={trendData} margin={{ top: 6, right: 12, left: 4, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" vertical={false} />
                <XAxis
                  dataKey="label"
                  stroke="#8C9BA5"
                  fontSize={11}
                  tickLine={false}
                  axisLine={{ stroke: '#E5EAED' }}
                />
                <YAxis
                  stroke="#8C9BA5"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => formatCurrency(v)}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(244, 119, 33, 0.06)' }}
                  content={({ active, payload, label }) => {
                    if (active && payload && payload.length) {
                      const d = payload[0].payload as { spend: number; volume: number };
                      return (
                        <div className="bg-white border border-[#E5EAED] rounded-[10px] px-3 py-2.5 shadow-[0_10px_25px_-5px_rgba(23,35,43,0.12)] text-xs space-y-1">
                          <div className="flex items-center gap-1.5 font-medium text-[#71808A]">
                            <span className="w-2 h-2 rounded-full bg-[#F47721]" />
                            <span>{label}</span>
                          </div>
                          <div className="font-semibold text-[#17232B]">
                            Spend: {formatCurrency(d.spend)}
                          </div>
                          <div className="text-[11px] text-[#71808A]">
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
                  radius={[6, 6, 0, 0]}
                  maxBarSize={36}
                  activeBar={{ fill: '#F47721' }}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Row 3: Top Materials Table + Category Donut Breakdown */}
      {(topMaterials.length > 0 || materialGroupSlices.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          {topMaterials.length > 0 && (
            <div className="lg:col-span-8 rounded-[12px] bg-white border border-[#E5EAED] shadow-[0_1px_2px_rgba(23,35,43,0.03)] overflow-hidden flex flex-col">
              <div className="px-5 py-3.5 border-b border-[#E5EAED] flex items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-[#17232B] m-0">
                  Top Footwear Materials by Spend
                </h2>
                <Link
                  to="/skus"
                  className="crm-btn-secondary"
                >
                  <span>Explore Catalog</span>
                  <ArrowRight className="w-3 h-3 text-[#71808A]" />
                </Link>
              </div>
              <div className="overflow-x-auto flex-1">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#F8FAFB] border-b border-[#E5EAED] text-[#71808A] text-[11px] font-medium">
                      <th className="px-4 py-2.5">Material</th>
                      <th className="px-4 py-2.5">Group</th>
                      <th className="px-4 py-2.5 text-right">PO Lines</th>
                      <th className="px-4 py-2.5 text-right">Total Spend</th>
                      <th className="px-4 py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5EAED]">
                    {topMaterials.map((mat) => (
                      <tr key={mat.materialId} className="hover:bg-[#F8FAFB]">
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-[#17232B] truncate max-w-[240px]">
                            {mat.description}
                          </div>
                          <div className="text-[11px] font-mono text-[#F47721]">
                            {mat.skuCode}
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="px-2 py-0.5 rounded-[5px] bg-[#EBF2FE] text-[#2867E8] text-[11px] font-medium">
                            {mat.materialGroup}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-[#71808A]">
                          {mat.transactions.toLocaleString()}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold text-[#16A77A]">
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
            <div className="lg:col-span-4 rounded-[12px] bg-white border border-[#E5EAED] p-5 shadow-[0_1px_2px_rgba(23,35,43,0.03)] flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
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
                        borderRadius: '10px',
                        border: '1px solid #E5EAED',
                        fontSize: '12px',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="text-lg font-semibold text-[#17232B] leading-tight">
                    {totalSkus !== null ? totalSkus.toLocaleString() : materialGroupSlices.length}
                  </span>
                  <span className="text-[10px] font-medium text-[#71808A]">Materials</span>
                </div>
              </div>

              <div className="space-y-1.5 pt-2 border-t border-[#E5EAED]">
                {materialGroupSlices.map((g, idx) => (
                  <div key={g.name} className="flex items-center justify-between text-xs gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: DONUT_MONO_COLORS[idx % DONUT_MONO_COLORS.length] }}
                      />
                      <span className="text-[#17232B] font-medium truncate">{g.name}</span>
                    </div>
                    <span className="font-mono text-[11px] text-[#71808A] shrink-0">
                      {g.percentage.toFixed(1)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Subtle Alert Strip if no insights loaded */}
      {!insights && !error && (
        <div className="rounded-[12px] border border-[#E5EAED] bg-[#F8FAFB] px-4 py-3 text-xs text-[#71808A] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-[#F47721]" />
          <span>Backend insights stand by while overview metrics loaded cleanly.</span>
        </div>
      )}
    </div>
  );
};
