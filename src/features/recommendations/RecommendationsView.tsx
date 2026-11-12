import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { TrendingUp, TrendingDown } from 'lucide-react';
import { recommendationService, type HistoricalRecommendation } from '../../services/recommendation-service';
import { DataTable, type Column } from '../../components/data-display/DataTable';
import { StatusBadge } from '../../components/data-display/StatusBadge';
import type { ApiError } from '../../types/api';

export const RecommendationsView: React.FC = () => {
  const [recommendations, setRecommendations] = useState<HistoricalRecommendation[] | null>(null);
  const [selectedPriority, setSelectedPriority] = useState<string>('all');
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
          <span className="font-bold text-[#1F211F] block">{item.title}</span>
          <span className="text-[11px] text-[#736E67] mt-1 line-clamp-2 leading-relaxed block">
            {item.description}
          </span>
        </div>
      ),
    },
    {
      key: 'year',
      header: 'Year',
      sortable: true,
      render: (item) => <span className="font-mono text-[#736E67]">{item.year}</span>,
    },
    {
      key: 'demand_quantity',
      header: 'Demand Qty',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono text-[#1F211F] font-semibold">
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
        <span className="font-mono text-[#1F211F] font-semibold">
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
            <span className="text-[#C35A54] flex items-center gap-0.5">
              <TrendingUp className="w-3 h-3" />
              +{item.gap_percentage.toFixed(1)}%
            </span>
          ) : (
            <span className="text-[#3F8B66] flex items-center gap-0.5">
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
        <span className="font-mono font-bold text-[#1F211F]">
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
          <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
              Active Recommendations
            </label>
            <strong className="text-2xl font-extrabold text-[#1F211F] block mt-1">
              {recStats.total}
            </strong>
            <span className="text-[11px] text-[#736E67]">Derived from gap ranking</span>
          </div>

          <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
              High Priority Actions
            </label>
            <strong className="text-2xl font-extrabold text-[#C35A54] block mt-1">
              {recStats.high}
            </strong>
            <span className="text-[11px] text-[#C35A54] font-semibold">Immediate attention</span>
          </div>

          <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
              Supply Shortfalls
            </label>
            <strong className="text-2xl font-extrabold text-[#E57825] block mt-1">
              {recStats.shortfalls}
            </strong>
            <span className="text-[11px] text-[#E57825] font-semibold">Demand exceeds POs</span>
          </div>

          <div className="card bg-[#FFFDF9] border border-[#E9E1D7] rounded-[18px] p-5 shadow-[0_14px_34px_rgba(37,31,25,0.07)]">
            <label className="text-[11px] font-bold uppercase tracking-wider text-[#736E67] block mb-1">
              Inventory Surpluses
            </label>
            <strong className="text-2xl font-extrabold text-[#3F8B66] block mt-1">
              {recStats.surpluses}
            </strong>
            <span className="text-[11px] text-[#3F8B66] font-semibold">Excess commitment</span>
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
                ? 'bg-[#20231F] text-white shadow-sm'
                : 'bg-white text-[#736E67] hover:text-[#1F211F] hover:bg-[#F0EBE3] border border-[#E2DBD1]'
            }`}
          >
            {p === 'all' ? 'All Priorities' : `${p.toUpperCase()} Priority`}
          </button>
        ))}
      </div>

      <DataTable
        columns={columns as unknown as Column<Record<string, unknown>>[]}
        data={recommendations as unknown as Record<string, unknown>[] | null}
        isLoading={isLoading}
        error={error}
        onRetry={handleManualRefresh}
        searchPlaceholder="Search recommendations by title or material..."
        searchKey="title"
        emptyTitle="No recommendations found"
        emptyDescription="All material requirements and purchase plans are currently aligned."
      />
    </div>
  );
};
