import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { TrendingUp, TrendingDown } from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from 'recharts';
import { recommendationService, type HistoricalRecommendation } from '../../services/recommendation-service';
import { DataTable, type Column } from '../../components/data-display/DataTable';
import { StatusBadge } from '../../components/data-display/StatusBadge';
import type { ApiError } from '../../types/api';

export const RecommendationsView: React.FC = () => {
  const [recommendations, setRecommendations] = useState<HistoricalRecommendation[] | null>(null);
  const [selectedPriority, setSelectedPriority] = useState<string>('all');
  const [recChartMode, setRecChartMode] = useState<'direction' | 'priority'>('direction');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<ApiError | null>(null);

  const fetchRecommendations = useCallback(async (signal?: AbortSignal) => {
    try {
      setIsLoading(true);
      const items = await recommendationService.getRecommendations(
        {
          priority: selectedPriority === 'all' ? undefined : selectedPriority,
        },
        signal
      );
      setRecommendations(items);
      setError(null);
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr?.kind !== 'aborted') {
        setError(apiErr);
        setRecommendations(null);
      }
    } finally {
      if (!signal?.aborted) {
        setIsLoading(false);
      }
    }
  }, [selectedPriority]);

  const handleManualRefresh = useCallback(() => {
    void fetchRecommendations();
  }, [fetchRecommendations]);

  useEffect(() => {
    const controller = new AbortController();
    fetchRecommendations(controller.signal);

    const handleExternalRefresh = () => void fetchRecommendations();
    window.addEventListener('ecco:refresh-data', handleExternalRefresh);

    return () => {
      controller.abort();
      window.removeEventListener('ecco:refresh-data', handleExternalRefresh);
    };
  }, [fetchRecommendations]);

  const recStats = useMemo(() => {
    if (!recommendations) return null;
    const total = recommendations.length;
    const high = recommendations.filter((r) => r.priority?.toLowerCase().includes('high')).length;
    const shortfalls = recommendations.filter((r) => r.gap_direction === 'shortfall').length;
    const surpluses = recommendations.filter((r) => r.gap_direction === 'surplus').length;
    return { total, high, shortfalls, surpluses };
  }, [recommendations]);

  const recChartData = useMemo(() => {
    if (!recommendations || recommendations.length === 0) return [];
    const yearMap = new Map<number, {
      year: string;
      shortfalls: number;
      surpluses: number;
      high: number;
      medium: number;
      low: number;
    }>();

    for (const r of recommendations) {
      const yr = Number(r.year) || 2024;
      if (!yearMap.has(yr)) {
        yearMap.set(yr, {
          year: String(yr),
          shortfalls: 0,
          surpluses: 0,
          high: 0,
          medium: 0,
          low: 0,
        });
      }
      const entry = yearMap.get(yr)!;
      if (r.gap_direction === 'shortfall') entry.shortfalls += 1;
      else if (r.gap_direction === 'surplus') entry.surpluses += 1;

      const prio = r.priority?.toLowerCase() || '';
      if (prio.includes('high')) entry.high += 1;
      else if (prio.includes('med')) entry.medium += 1;
      else entry.low += 1;
    }

    return Array.from(yearMap.values()).sort((a, b) => a.year.localeCompare(b.year));
  }, [recommendations]);

  const columns: Column<HistoricalRecommendation>[] = [
    {
      key: 'priority',
      header: 'Priority',
      sortable: true,
      render: (item) => <StatusBadge status={item.priority} />,
    },
    {
      key: 'title',
      header: 'Procurement Recommendation',
      sortable: true,
      render: (item) => (
        <div className="min-w-[220px]">
          <span className="font-bold text-[#17232B] block">{item.title}</span>
          <span className="text-[11px] text-[#71808A] mt-1 line-clamp-2 leading-relaxed block">
            {item.description}
          </span>
        </div>
      ),
    },
    {
      key: 'year',
      header: 'Year',
      sortable: true,
      render: (item) => <span className="font-mono text-[#71808A]">{item.year}</span>,
    },
    {
      key: 'demand_quantity',
      header: 'Demand Qty',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono text-[#17232B] font-semibold">
          {item.demand_quantity.toLocaleString()}
        </span>
      ),
    },
    {
      key: 'purchased_quantity',
      header: 'Purchased Qty',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono text-[#17232B] font-semibold">
          {item.purchased_quantity.toLocaleString()}
        </span>
      ),
    },
    {
      key: 'gap_percentage',
      header: 'Gap Ratio',
      sortable: true,
      align: 'right',
      render: (item) => (
        <div className="flex items-center justify-end gap-1 font-mono font-bold">
          {item.gap_direction === 'shortfall' ? (
            <span className="text-[#D13939] flex items-center gap-0.5">
              <TrendingUp className="w-3 h-3" />
              +{item.gap_percentage.toFixed(1)}%
            </span>
          ) : (
            <span className="text-[#16A77A] flex items-center gap-0.5">
              <TrendingDown className="w-3 h-3" />
              -{item.gap_percentage.toFixed(1)}%
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'quantity_difference',
      header: 'Net Delta (Units)',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono font-bold text-[#17232B]">
          {item.quantity_difference.toLocaleString(undefined, { maximumFractionDigits: 0 })}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* 4 KPI Summary Cards */}
      {recStats && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block mb-1">
              Active Recommendations
            </label>
            <strong className="text-2xl font-extrabold text-[#17232B] block mt-1">
              {recStats.total}
            </strong>
            <span className="text-[11px] text-[#71808A]">Derived from gap ranking</span>
          </div>

          <div className="bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block mb-1">
              High Priority Actions
            </label>
            <strong className="text-2xl font-extrabold text-[#D13939] block mt-1">
              {recStats.high}
            </strong>
            <span className="text-[11px] text-[#D13939] font-semibold">Immediate attention</span>
          </div>

          <div className="bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block mb-1">
              Supply Shortfalls
            </label>
            <strong className="text-2xl font-extrabold text-[#F47721] block mt-1">
              {recStats.shortfalls}
            </strong>
            <span className="text-[11px] text-[#F47721] font-semibold">Demand exceeds POs</span>
          </div>

          <div className="bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block mb-1">
              Inventory Surpluses
            </label>
            <strong className="text-2xl font-extrabold text-[#16A77A] block mt-1">
              {recStats.surpluses}
            </strong>
            <span className="text-[11px] text-[#16A77A] font-semibold">Excess commitment</span>
          </div>
        </div>
      )}

      {/* Priority Filter Bar */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {['all', 'high', 'medium', 'low'].map((p) => (
          <button
            key={p}
            onClick={() => setSelectedPriority(p)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-all shrink-0 cursor-pointer ${
              selectedPriority === p
                ? 'bg-[#202B32] text-white shadow-xs'
                : 'bg-white text-[#71808A] hover:text-[#17232B] hover:bg-[#F4F6F7] border border-[#E5EAED]'
            }`}
          >
            {p === 'all' ? 'All Priorities' : `${p.toUpperCase()} Priority`}
          </button>
        ))}
      </div>

      {/* Recommendations Breakdown Chart */}
      {recChartData.length > 0 && (
        <div className="bg-white border border-[#E5EAED] rounded-[16px] p-6 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between pb-3 border-b border-[#E5EAED] gap-3">
            <div>
              <h3 className="text-sm font-extrabold text-[#17232B] m-0">
                Procurement Action Distribution by Operational Year
              </h3>
              <p className="text-xs text-[#71808A] mt-0.5">
                {recChartMode === 'direction'
                  ? 'Annual count of supply shortfalls (stockout exposure) vs inventory surpluses.'
                  : 'Annual distribution of recommended actions across High, Medium, and Low severity.'}
              </p>
            </div>
            <div className="flex items-center gap-1 bg-[#F4F6F7] p-1 rounded-[10px] border border-[#E5EAED]">
              <button
                onClick={() => setRecChartMode('direction')}
                className={`px-2.5 py-1 text-xs font-bold rounded-[6px] transition-colors cursor-pointer ${
                  recChartMode === 'direction'
                    ? 'bg-[#202B32] text-white shadow-xs'
                    : 'text-[#71808A] hover:text-[#17232B]'
                }`}
              >
                By Gap Direction
              </button>
              <button
                onClick={() => setRecChartMode('priority')}
                className={`px-2.5 py-1 text-xs font-bold rounded-[6px] transition-colors cursor-pointer ${
                  recChartMode === 'priority'
                    ? 'bg-[#202B32] text-white shadow-xs'
                    : 'text-[#71808A] hover:text-[#17232B]'
                }`}
              >
                By Priority Level
              </button>
            </div>
          </div>

          <div className="h-60 w-full pt-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={recChartData}
                margin={{ top: 10, right: 20, left: 0, bottom: 5 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" vertical={false} />
                <XAxis
                  dataKey="year"
                  stroke="#71808A"
                  fontSize={11}
                  tickLine={false}
                  axisLine={{ stroke: '#E5EAED' }}
                />
                <YAxis
                  stroke="#71808A"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  allowDecimals={false}
                />
                <Tooltip
                  content={({ active, payload, label }) => {
                    if (active && payload && payload.length) {
                      return (
                        <div className="bg-white border border-[#E5EAED] rounded-[10px] p-2.5 shadow-md text-xs space-y-1">
                          <p className="font-bold text-[#17232B]">Year: {label}</p>
                          {payload.map((entry) => (
                            <div
                              key={entry.name}
                              className="flex items-center justify-between gap-3 text-[11px]"
                            >
                              <span style={{ color: entry.color }} className="font-semibold">
                                {entry.name}:
                              </span>
                              <span className="font-mono font-bold text-[#17232B]">
                                {entry.value} actions
                              </span>
                            </div>
                          ))}
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Legend
                  verticalAlign="top"
                  align="right"
                  wrapperStyle={{ paddingBottom: '8px', fontSize: '11px' }}
                />
                {recChartMode === 'direction' ? (
                  <>
                    <Bar
                      dataKey="shortfalls"
                      name="Shortfall Actions (Stockout Risk)"
                      fill="#D13939"
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="surpluses"
                      name="Surplus Actions (Excess Stock)"
                      fill="#16A77A"
                      radius={[4, 4, 0, 0]}
                    />
                  </>
                ) : (
                  <>
                    <Bar
                      dataKey="high"
                      name="High Priority"
                      fill="#D13939"
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="medium"
                      name="Medium Priority"
                      fill="#F47721"
                      radius={[4, 4, 0, 0]}
                    />
                    <Bar
                      dataKey="low"
                      name="Low Priority"
                      fill="#2867E8"
                      radius={[4, 4, 0, 0]}
                    />
                  </>
                )}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <DataTable
        columns={columns as unknown as Column<Record<string, unknown>>[]}
        data={recommendations as unknown as Record<string, unknown>[] | null}
        isLoading={isLoading}
        error={error}
        onRetry={handleManualRefresh}
        searchPlaceholder="Search recommendations by title, material code, action, or priority..."
        searchKey={(item: Record<string, unknown>) =>
          `${item.title || ''} ${item.sku_code || ''} ${item.material_id || ''} ${item.action_type || ''} ${item.priority || ''} ${item.rationale || ''} ${item.gap_direction || ''}`
        }
        emptyTitle="No recommendations found"
        emptyDescription="All material requirements and purchase plans are currently aligned."
      />
    </div>
  );
};
