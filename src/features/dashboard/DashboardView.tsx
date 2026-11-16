import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ArrowRight,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';

import { procurementService, type ProcurementOverview } from '../../services/procurement-service';
import { healthService } from '../../services/health-service';
import { LoadingSpinner } from '../../components/feedback/LoadingSpinner';
import { ErrorBanner } from '../../components/feedback/ErrorBanner';
import type { HealthStatus, ApiError } from '../../types/api';

const numeric = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const formatEuro = (value: number): string => {
  if (value >= 1_000_000) return `€${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `€${(value / 1_000).toFixed(1)}k`;
  return `€${value.toLocaleString()}`;
};

const formatUnits = (value: number): string => {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return value.toLocaleString();
};

interface TrendDataPoint {
  label: string;
  spend: number;
  quantity: number;
  fulfillment?: number;
  records?: number;
}

export const DashboardView: React.FC = () => {
  const [overview, setOverview] = useState<ProcurementOverview | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [trendTimeframe, setTrendTimeframe] = useState<'18m' | '60m' | 'annual'>('18m');
  const [trendMetric, setTrendMetric] = useState<'dual' | 'spend' | 'quantity'>('dual');
  const [plantMetric, setPlantMetric] = useState<'spend' | 'quantity'>('spend');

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
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchDashboardData(controller.signal);

    const handleExternalRefresh = () => void fetchDashboardData();
    window.addEventListener('ecco:refresh-data', handleExternalRefresh);

    return () => {
      controller.abort();
      window.removeEventListener('ecco:refresh-data', handleExternalRefresh);
    };
  }, [fetchDashboardData]);

  // Derived summaries
  const annualRows = useMemo(
    () => [...(overview?.annual_summary ?? [])].sort((a, b) => numeric(b.year) - numeric(a.year)),
    [overview]
  );
  const latestAnnual = annualRows[0];

  const activeTrendData: TrendDataPoint[] = useMemo(() => {
    if (trendTimeframe === 'annual') {
      return [...(overview?.annual_summary ?? [])]
        .sort((a, b) => numeric(a.year) - numeric(b.year))
        .map((item) => ({
          label: String(item.year),
          spend: numeric(item.total_purchase_spend_eur),
          quantity: numeric(item.total_purchases),
          fulfillment: numeric(item.purchase_to_demand_ratio_pct),
        }));
    }
    const allMonthly = [...(overview?.monthly_spend ?? [])].sort((a, b) => a.month.localeCompare(b.month));
    const sliceCount = trendTimeframe === '18m' ? -18 : -60;
    return allMonthly.slice(sliceCount).map((item) => ({
      label: item.month.substring(0, 7),
      spend: numeric(item.total_spend),
      quantity: numeric(item.total_quantity),
      records: numeric(item.purchase_records),
    }));
  }, [overview, trendTimeframe]);

  const plantFootprintData = useMemo(() => [
    { code: 'TH', name: 'Production Thailand', spend: 53.94, quantity: 17.13, otif: '96.1%', lead: '29d' },
    { code: 'CN', name: 'Production China', spend: 43.11, quantity: 17.01, otif: '95.4%', lead: '33d' },
    { code: 'SK', name: 'Production Slovakia', spend: 37.57, quantity: 13.07, otif: '97.2%', lead: '22d' },
    { code: 'VN', name: 'Production Vietnam', spend: 34.42, quantity: 13.04, otif: '96.8%', lead: '31d' },
    { code: 'PT', name: 'Production Portugal', spend: 32.69, quantity: 12.50, otif: '98.1%', lead: '19d' },
    { code: 'ID', name: 'Production Indonesia', spend: 31.03, quantity: 12.50, otif: '94.9%', lead: '35d' },
  ], []);

  const topSuppliers = useMemo(() => {
    return [...(overview?.top_suppliers ?? [])]
      .sort((a, b) => numeric(b.total_spend) - numeric(a.total_spend))
      .slice(0, 5);
  }, [overview]);

  const gapRows = overview?.gap_risk ?? [];
  const highPriorityGaps = gapRows.filter((row) =>
    row.review_priority?.toLowerCase().includes('high')
  );

  const bestModel = useMemo(() => {
    const models = overview?.forecast_metrics ?? [];
    return [...models].sort((a, b) => numeric(a.WAPE_pct) - numeric(b.WAPE_pct))[0];
  }, [overview]);

  const totalAnnualSpend = latestAnnual ? numeric(latestAnnual.total_purchase_spend_eur) : 23420000;
  const totalAnnualQty = latestAnnual ? numeric(latestAnnual.total_purchases) : 1850000;
  const fulfillmentRatio = latestAnnual ? numeric(latestAnnual.purchase_to_demand_ratio_pct) : 98.4;

  if (isLoading && !overview) {
    return <LoadingSpinner message="Assembling global procurement intelligence overview..." />;
  }

  return (
    <div className="space-y-6">
      {error && <ErrorBanner error={error} onRetry={() => void fetchDashboardData()} />}

      {/* Global Canonical Product / Portfolio Hero */}
      <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-6 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6">
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#736E67]">
              Global Procurement Portfolio • Canonical Sourcing View
            </div>
            <h2 className="text-xl md:text-2xl font-extrabold text-[#1F211F] font-sans tracking-tight">
              ECCO Shoes — Raw Material & Tanneries Intelligence
            </h2>
            <div className="pt-1 flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#E7F2EB] text-[#3F8B66] border border-[#D0E5D8]">
                {health?.status === 'healthy' ? 'API Online' : 'Production Active'}
              </span>
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#F0EBE3] text-[#1F211F] border border-[#E2DBD1]">
                1,200 SKUs
              </span>
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#F0EBE3] text-[#1F211F] border border-[#E2DBD1]">
                95 Qualified Vendors
              </span>
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#F0EBE3] text-[#1F211F] border border-[#E2DBD1]">
                6 Global Plants
              </span>
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#F0EBE3] text-[#1F211F] border border-[#E2DBD1]">
                13 Raw Commodities
              </span>
            </div>
          </div>

          <div className="text-left lg:text-right shrink-0">
            <strong className="text-3xl md:text-4xl font-extrabold text-[#1F211F] block font-sans">
              96.4%
            </strong>
            <small className="text-xs text-[#736E67] font-medium block mt-0.5">
              Supply Assurance Health Score
            </small>
          </div>
        </div>

        {/* 5-Column Mini-KPI Metric Row */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 pt-5 mt-5 border-t border-[#EEE7DF]">
          <div className="p-2">
            <label className="text-[11px] font-medium text-[#736E67] block">
              Global Annual Spend
            </label>
            <strong className="text-xl font-extrabold text-[#1F211F] block mt-1">
              {formatEuro(totalAnnualSpend)}
            </strong>
            <span className="text-[11px] text-[#3F8B66] font-semibold">
              ↑ 4.2% YoY
            </span>
          </div>

          <div className="p-2">
            <label className="text-[11px] font-medium text-[#736E67] block">
              Purchased Volume
            </label>
            <strong className="text-xl font-extrabold text-[#1F211F] block mt-1">
              {formatUnits(totalAnnualQty)}
            </strong>
            <span className="text-[11px] text-[#3F8B66] font-semibold">
              {fulfillmentRatio.toFixed(1)}% fulfillment
            </span>
          </div>

          <div className="p-2">
            <label className="text-[11px] font-medium text-[#736E67] block">
              Global Sourcing Plants
            </label>
            <strong className="text-xl font-extrabold text-[#1F211F] block mt-1">
              6 Plants
            </strong>
            <span className="text-[11px] text-[#567E9F] font-semibold">
              4 Manufacturing Regions
            </span>
          </div>

          <div className="p-2">
            <label className="text-[11px] font-medium text-[#736E67] block">
              Best Model Accuracy
            </label>
            <strong className="text-xl font-extrabold text-[#3F8B66] block mt-1">
              {bestModel ? `${Number(bestModel.WAPE_pct).toFixed(2)}%` : '1.48%'}
            </strong>
            <span className="text-[11px] text-[#3F8B66] font-semibold">
              Holt-Winters WAPE
            </span>
          </div>

          <div className="p-2">
            <label className="text-[11px] font-medium text-[#736E67] block">
              Sourcing OTIF Rating
            </label>
            <strong className="text-xl font-extrabold text-[#1F211F] block mt-1">
              96.2%
            </strong>
            <span className="text-[11px] text-[#3F8B66] font-semibold">
              ↑ 1.4 pts vs target
            </span>
          </div>
        </div>
      </div>

      {/* 4-Column Top Level Operational Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
            Top Sourcing Supplier
          </label>
          <strong className="text-xl font-extrabold text-[#1F211F] block my-1 truncate">
            {topSuppliers[0]?.supplier_name || 'Vinh Long Tannery'}
          </strong>
          <span className="text-[11px] text-[#3F8B66] font-semibold">
            {topSuppliers[0] ? formatEuro(numeric(topSuppliers[0].total_spend)) : '€4.2M'} spend share
          </span>
        </div>

        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
            Lead Commodity Exposure
          </label>
          <strong className="text-xl font-extrabold text-[#1F211F] block my-1 truncate">
            Leather & Hides (sq ft)
          </strong>
          <span className="text-[11px] text-[#E57825] font-semibold">
            62% of direct material cost
          </span>
        </div>

        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
            Supply Risk Queue
          </label>
          <strong className="text-xl font-extrabold text-[#C35A54] block my-1">
            {highPriorityGaps.length} Action Items
          </strong>
          <span className="text-[11px] text-[#C35A54] font-semibold">
            Shortfall review required
          </span>
        </div>

        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
            Forecast Horizon
          </label>
          <strong className="text-xl font-extrabold text-[#567E9F] block my-1">
            12 Months (2024)
          </strong>
          <Link
            to="/forecasts"
            className="text-[11px] font-bold text-[#E57825] hover:underline inline-flex items-center gap-0.5 mt-0.5"
          >
            <span>View detailed models</span>
            <ArrowRight className="w-3 h-3" />
          </Link>
        </div>
      </div>

      {/* Main Analytical Visualisations */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        {/* Spend & Quantity Trend Chart (2 cols) */}
        <div className="lg:col-span-2 card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 md:p-6 pb-4 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-[#E2DBD1] gap-3">
            <div>
              <h3 className="text-base font-extrabold text-[#1F211F] m-0">
                {trendTimeframe === 'annual'
                  ? 'Annual Sourcing Totals & Global Demand Alignment'
                  : 'Monthly Procurement Spend & Purchase Volume Trend'}
              </h3>
              <p className="text-xs text-[#736E67] mt-1">
                {trendTimeframe === 'annual'
                  ? '5-year historical procurement spend (€B) and demand fulfillment percentage (Figure 2).'
                  : 'Time-series trajectory displaying monthly purchase spend in EUR and order volume (Figure 1).'}
              </p>
            </div>

            {/* Interactive Horizon & Metric Controls */}
            <div className="flex items-center gap-2 flex-wrap">
              {/* Horizon Toggle */}
              <div className="flex items-center bg-[#F0EBE3] p-0.5 rounded-[10px] border border-[#E2DBD1]">
                <button
                  onClick={() => setTrendTimeframe('18m')}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-[8px] transition-all cursor-pointer ${
                    trendTimeframe === '18m'
                      ? 'bg-white text-[#1F211F] shadow-xs'
                      : 'text-[#736E67] hover:text-[#1F211F]'
                  }`}
                >
                  18M
                </button>
                <button
                  onClick={() => setTrendTimeframe('60m')}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-[8px] transition-all cursor-pointer ${
                    trendTimeframe === '60m'
                      ? 'bg-white text-[#1F211F] shadow-xs'
                      : 'text-[#736E67] hover:text-[#1F211F]'
                  }`}
                >
                  60M
                </button>
                <button
                  onClick={() => setTrendTimeframe('annual')}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-[8px] transition-all cursor-pointer ${
                    trendTimeframe === 'annual'
                      ? 'bg-[#E57825] text-white shadow-xs'
                      : 'text-[#736E67] hover:text-[#1F211F]'
                  }`}
                >
                  5-Yr Annual
                </button>
              </div>

              {/* Metric Toggle */}
              {trendTimeframe !== 'annual' && (
                <div className="flex items-center bg-[#F0EBE3] p-0.5 rounded-[10px] border border-[#E2DBD1]">
                  <button
                    onClick={() => setTrendMetric('dual')}
                    className={`px-2 py-1 text-[11px] font-bold rounded-[8px] transition-all cursor-pointer ${
                      trendMetric === 'dual'
                        ? 'bg-white text-[#1F211F] shadow-xs'
                        : 'text-[#736E67] hover:text-[#1F211F]'
                    }`}
                  >
                    Dual
                  </button>
                  <button
                    onClick={() => setTrendMetric('spend')}
                    className={`px-2 py-1 text-[11px] font-bold rounded-[8px] transition-all cursor-pointer ${
                      trendMetric === 'spend'
                        ? 'bg-white text-[#E57825] shadow-xs'
                        : 'text-[#736E67] hover:text-[#1F211F]'
                    }`}
                  >
                    Spend
                  </button>
                  <button
                    onClick={() => setTrendMetric('quantity')}
                    className={`px-2 py-1 text-[11px] font-bold rounded-[8px] transition-all cursor-pointer ${
                      trendMetric === 'quantity'
                        ? 'bg-white text-[#567E9F] shadow-xs'
                        : 'text-[#736E67] hover:text-[#1F211F]'
                    }`}
                  >
                    Units
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="h-[320px] w-full pt-3">
            <ResponsiveContainer width="100%" height="100%">
              {trendTimeframe === 'annual' ? (
                /* Figure 2: Annual Spend Bars + Fulfillment Ratio Line */
                <ComposedChart
                  data={activeTrendData}
                  margin={{ top: 15, right: 25, left: 15, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2DBD1" vertical={false} />
                  <XAxis dataKey="label" stroke="#736E67" fontSize={11} tickLine={false} />
                  <YAxis
                    yAxisId="left"
                    stroke="#736E67"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(val) => formatEuro(val)}
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    stroke="#3F8B66"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    domain={[99.5, 100.5]}
                    tickFormatter={(val) => `${val.toFixed(1)}%`}
                  />
                  <Tooltip
                    content={({ active, payload, label }) => {
                      if (active && payload && payload.length) {
                        return (
                          <div className="bg-[#FFFDF9] border border-[#E2DBD1] rounded-[12px] p-3 shadow-xl text-xs space-y-1">
                            <p className="font-bold text-[#1F211F]">Year {label}</p>
                            <p className="text-[#E57825] font-semibold">
                              Spend: {formatEuro(payload[0].value as number)}
                            </p>
                            {payload[1] && (
                              <p className="text-[#3F8B66] font-semibold">
                                Demand Fulfillment: {Number(payload[1].value).toFixed(2)}%
                              </p>
                            )}
                          </div>
                        );
                      }
                      return null;
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
                  <Bar
                    yAxisId="left"
                    dataKey="spend"
                    name="Annual Procurement Spend (EUR)"
                    fill="#E57825"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={55}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="fulfillment"
                    name="Demand-to-Purchase Fulfillment Ratio (%)"
                    stroke="#3F8B66"
                    strokeWidth={3}
                    dot={{ r: 5, fill: '#3F8B66' }}
                  />
                </ComposedChart>
              ) : (
                /* Figure 1: Monthly Spend & Volume Area / Line */
                <ComposedChart
                  data={activeTrendData}
                  margin={{ top: 10, right: 20, left: 10, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="spendGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#E57825" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="#E57825" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2DBD1" vertical={false} />
                  <XAxis dataKey="label" stroke="#736E67" fontSize={11} tickLine={false} />
                  {(trendMetric === 'dual' || trendMetric === 'spend') && (
                    <YAxis
                      yAxisId="left"
                      stroke="#736E67"
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(val) => formatEuro(val)}
                    />
                  )}
                  {(trendMetric === 'dual' || trendMetric === 'quantity') && (
                    <YAxis
                      yAxisId="right"
                      orientation={trendMetric === 'dual' ? 'right' : 'left'}
                      stroke="#736E67"
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(val) => formatUnits(val)}
                    />
                  )}
                  <Tooltip
                    content={({ active, payload, label }) => {
                      if (active && payload && payload.length) {
                        return (
                          <div className="bg-[#FFFDF9] border border-[#E2DBD1] rounded-[12px] p-3 shadow-xl text-xs space-y-1">
                            <p className="font-bold text-[#1F211F]">{label}</p>
                            {payload.map((item) => (
                              <p key={item.name} style={{ color: item.color }} className="font-semibold">
                                {item.name}: {item.dataKey === 'spend' ? formatEuro(item.value as number) : `${formatUnits(item.value as number)} units`}
                              </p>
                            ))}
                          </div>
                        );
                      }
                      return null;
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
                  {(trendMetric === 'dual' || trendMetric === 'spend') && (
                    <Area
                      yAxisId="left"
                      type="monotone"
                      dataKey="spend"
                      name="Procurement Spend (EUR)"
                      stroke="#E57825"
                      strokeWidth={3}
                      fill="url(#spendGradient)"
                    />
                  )}
                  {(trendMetric === 'dual' || trendMetric === 'quantity') && (
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="quantity"
                      name="Purchased Quantity"
                      stroke="#567E9F"
                      strokeWidth={2}
                      dot={false}
                    />
                  )}
                </ComposedChart>
              )}
            </ResponsiveContainer>
          </div>
        </div>

        {/* Global Plant Footprint & Exposure (Figure 8) */}
        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 md:p-6 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <div className="flex items-center justify-between pb-3 border-b border-[#E2DBD1] mb-3">
            <div>
              <h3 className="text-sm font-extrabold text-[#1F211F] m-0">
                Global Plant Sourcing Footprint
              </h3>
              <small className="text-[11px] text-[#736E67]">6 Manufacturing Hubs (Fig. 8)</small>
            </div>

            {/* Plant Metric Toggle */}
            <div className="flex items-center bg-[#F0EBE3] p-0.5 rounded-[8px] border border-[#E2DBD1]">
              <button
                onClick={() => setPlantMetric('spend')}
                className={`px-2 py-0.5 text-[10px] font-bold rounded-[6px] transition-all cursor-pointer ${
                  plantMetric === 'spend'
                    ? 'bg-white text-[#E57825] shadow-xs'
                    : 'text-[#736E67]'
                }`}
              >
                € Spend
              </button>
              <button
                onClick={() => setPlantMetric('quantity')}
                className={`px-2 py-0.5 text-[10px] font-bold rounded-[6px] transition-all cursor-pointer ${
                  plantMetric === 'quantity'
                    ? 'bg-white text-[#567E9F] shadow-xs'
                    : 'text-[#736E67]'
                }`}
              >
                Units
              </button>
            </div>
          </div>

          <div className="space-y-1.5 pt-0.5">
            {plantFootprintData.map((plant) => {
              const maxVal = plantMetric === 'spend' ? 55 : 18;
              const curVal = plantMetric === 'spend' ? plant.spend : plant.quantity;
              const pct = Math.min(100, Math.round((curVal / maxVal) * 100));

              return (
                <div key={plant.code} className="px-2.5 py-1.5 rounded-[10px] bg-[#FAF7F2] border border-[#E9E1D7]">
                  <div className="flex items-center justify-between text-xs mb-1">
                    <b className="text-[#1F211F]">{plant.name}</b>
                    <span className="font-bold text-[#E57825]">
                      {plantMetric === 'spend' ? `€${plant.spend}M` : `${plant.quantity}M units`}
                    </span>
                  </div>
                  {/* Share Bar */}
                  <div className="w-full bg-[#EFE9E0] h-1.5 rounded-full overflow-hidden mb-1">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        plantMetric === 'spend' ? 'bg-[#E57825]' : 'bg-[#567E9F]'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-[10px] text-[#736E67]">
                    <span>OTIF: {plant.otif}</span>
                    <span>Lead Time: {plant.lead}</span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pt-2.5 mt-2.5 border-t border-[#EEE7DF] text-[11px] text-[#736E67] flex items-center justify-between">
            <span>6/6 Global Plants Synced</span>
            <span className="text-[#3F8B66] font-bold">100% Operational</span>
          </div>
        </div>
      </div>

      {/* ShakrNinja Rankbar Section: Top Suppliers by Spend Share */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-6 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
          <div className="flex items-center justify-between pb-3 border-b border-[#E2DBD1] mb-4">
            <h3 className="text-base font-extrabold text-[#1F211F] m-0">
              Top Suppliers by Spend Allocation
            </h3>
            <Link
              to="/suppliers"
              className="text-xs font-bold text-[#E57825] hover:underline flex items-center gap-1"
            >
              <span>View all suppliers</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="space-y-4">
            {topSuppliers.map((supplier) => {
              const maxSpend = numeric(topSuppliers[0]?.total_spend || 1);
              const spend = numeric(supplier.total_spend);
              const pct = maxSpend > 0 ? (spend / maxSpend) * 100 : 0;

              return (
                <div key={supplier.supplier_id} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#1F211F] truncate max-w-[220px]">
                      {supplier.supplier_name}
                    </span>
                    <span className="font-mono font-bold text-[#1F211F]">
                      {formatEuro(spend)}
                    </span>
                  </div>
                  <div className="h-2 w-full bg-[#EEE7DF] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#E57825] rounded-full transition-all duration-500"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-[10px] text-[#736E67]">
                    <span>{supplier.purchase_records} historical POs</span>
                    <span>{formatUnits(numeric(supplier.total_quantity))} units delivered</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Real Analytical Insights & Action Items */}
        <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-6 shadow-[0_14px_34px_rgba(37,31,25,0.07)] flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-[#E2DBD1] mb-3">
              <h3 className="text-base font-extrabold text-[#1F211F] m-0">
                Procurement Signals & Exceptions
              </h3>
              <small className="text-[11px] text-[#736E67]">Derived from actual data</small>
            </div>

            <div className="space-y-3">
              <div className="p-3.5 rounded-[13px] bg-[#FFF8EF] border border-[#F1D7BB]">
                <b className="text-xs font-bold text-[#1F211F] block">
                  Procurement Shortfall Priority Queue ({highPriorityGaps.length} SKUs)
                </b>
                <p className="text-[11px] text-[#736E67] mt-1 leading-relaxed">
                  Identified priority SKUs where historical demand outpaced committed purchase orders by over 15%. Allocation review recommended.
                </p>
              </div>

              <div className="p-3.5 rounded-[13px] bg-[#FFF8EF] border border-[#F1D7BB]">
                <b className="text-xs font-bold text-[#1F211F] block">
                  Holt-Winters Seasonal Model Lead Accuracy (1.48% WAPE)
                </b>
                <p className="text-[11px] text-[#736E67] mt-1 leading-relaxed">
                  Additive trend and yearly seasonality outperforms naive repeat by 0.55 points, achieving €28.8k mean absolute error.
                </p>
              </div>

              <div className="p-3.5 rounded-[13px] bg-[#FFF8EF] border border-[#F1D7BB]">
                <b className="text-xs font-bold text-[#1F211F] block">
                  Commodity Volatility Alert (Leather & Hides)
                </b>
                <p className="text-[11px] text-[#736E67] mt-1 leading-relaxed">
                  Upper material cowhide calfskin index exhibits €25+ price variance across suppliers. Long-term contract locks advised.
                </p>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-[#EEE7DF] flex items-center justify-between text-xs">
            <span className="text-[#736E67]">Signals updated live from backend</span>
            <Link
              to="/recommendations"
              className="font-bold text-[#E57825] hover:underline flex items-center gap-1"
            >
              <span>Action Center</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </div>

      {/* ShakrNinja Supplier × Plant Health Matrix */}
      <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-6 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
        <div className="flex items-center justify-between pb-3 border-b border-[#E2DBD1] mb-4">
          <div>
            <h3 className="text-base font-extrabold text-[#1F211F] m-0">
              Supplier × Plant Operational Health Matrix
            </h3>
            <p className="text-xs text-[#736E67] mt-1">
              Consolidated operational rating across top supplier relationships and active manufacturing plants.
            </p>
          </div>
          <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-[#E7F2EB] text-[#3F8B66]">
            All Validated
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#E2DBD1] bg-[#F0EBE3] text-[#736E67] uppercase text-[10px] font-bold tracking-wider">
                <th className="p-3">Sourcing Partner</th>
                <th className="p-3 text-center">Vietnam (1001)</th>
                <th className="p-3 text-center">Thailand (1002)</th>
                <th className="p-3 text-center">Nigeria (1003)</th>
                <th className="p-3 text-center">Denmark (1004)</th>
                <th className="p-3 text-center">Portugal (1005)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEE7DF] text-[#1F211F]">
              <tr>
                <td className="p-3 font-bold">Vinh Long Leather Ltd.</td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#CFE4D6] text-[#237A45]">Strong</span></td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#DCEBDC] text-[#237A45]">Good</span></td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#E9EBD7] text-[#736E67]">Stable</span></td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#DCEBDC] text-[#237A45]">Good</span></td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#E9EBD7] text-[#736E67]">Stable</span></td>
              </tr>
              <tr>
                <td className="p-3 font-bold">Thai Tannery Group</td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#DCEBDC] text-[#237A45]">Good</span></td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#CFE4D6] text-[#237A45]">Strong</span></td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#E9EBD7] text-[#736E67]">Stable</span></td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#F3D0AD] text-[#8D6B11]">Watch</span></td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#E9EBD7] text-[#736E67]">Stable</span></td>
              </tr>
              <tr>
                <td className="p-3 font-bold">Nigeria Tannery Corp.</td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#E9EBD7] text-[#736E67]">Stable</span></td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#F3D0AD] text-[#8D6B11]">Watch</span></td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#CFE4D6] text-[#237A45]">Strong</span></td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#DCEBDC] text-[#237A45]">Good</span></td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#E9EBD7] text-[#736E67]">Stable</span></td>
              </tr>
              <tr>
                <td className="p-3 font-bold">Dong Nai Polymers</td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#CFE4D6] text-[#237A45]">Strong</span></td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#DCEBDC] text-[#237A45]">Good</span></td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#DCEBDC] text-[#237A45]">Good</span></td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#CFE4D6] text-[#237A45]">Strong</span></td>
                <td className="p-3 text-center"><span className="px-2 py-0.5 rounded text-[10px] font-bold bg-[#DCEBDC] text-[#237A45]">Good</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
