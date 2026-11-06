import React, { useState, useEffect, useCallback } from 'react';
import { RefreshCw, AlertTriangle, History, TrendingDown, TrendingUp } from 'lucide-react';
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

    void fetchRecommendations(controller.signal);

    const handleExternalRefresh = () => {
      void fetchRecommendations();
    };

    window.addEventListener('ecco:refresh-data', handleExternalRefresh);

    return () => {
      controller.abort();
      window.removeEventListener('ecco:refresh-data', handleExternalRefresh);
    };
  }, [fetchRecommendations]);

  const columns: Column<HistoricalRecommendation>[] = [
    {
      key: 'priority',
      header: 'Priority',
      sortable: true,
      render: (item) => (
        <StatusBadge status={item.priority} type="priority" />
      ),
    },
    {
      key: 'title',
      header: 'Recommendation',
      sortable: true,
      render: (item) => (
        <div className="min-w-[200px]">
          <span className="font-semibold text-[#171717] block">
            {item.title}
          </span>
          <span className="text-[11px] text-[#555555] mt-1 line-clamp-3 leading-relaxed">
            {item.description}
          </span>
        </div>
      ),
    },
    {
      key: 'year',
      header: 'Historical Year',
      sortable: true,
      render: (item) => (
        <span className="font-mono text-[#555555]">
          {item.year}
        </span>
      ),
    },
    {
      key: 'demand_quantity',
      header: 'Demand Quantity',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono text-[#171717]">
          {item.demand_quantity.toLocaleString(undefined, {
            maximumFractionDigits: 2,
          })}
        </span>
      ),
    },
    {
      key: 'purchased_quantity',
      header: 'Purchased Quantity',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono text-[#171717]">
          {item.purchased_quantity.toLocaleString(undefined, {
            maximumFractionDigits: 2,
          })}
        </span>
      ),
    },
    {
      key: 'gap_percentage',
      header: 'Gap (%)',
      sortable: true,
      align: 'right',
      render: (item) => {
        const gap = item.gap_percentage;
        const isOver = gap > 0;

        return (
          <span
            className={`inline-flex items-center justify-end gap-1 font-mono font-semibold ${
              isOver ? 'text-[#C95713]' : gap < 0 ? 'text-[#237A45]' : 'text-[#555555]'
            }`}
          >
            {isOver ? (
              <TrendingUp className="w-3.5 h-3.5" />
            ) : gap < 0 ? (
              <TrendingDown className="w-3.5 h-3.5" />
            ) : null}
            {gap > 0 ? '+' : ''}
            {gap.toFixed(2)}%
          </span>
        );
      },
    },
    {
      key: 'quantity_difference',
      header: 'Quantity Difference',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span
          className={`font-mono font-medium ${
            item.quantity_difference > 0
              ? 'text-[#C95713]'
              : item.quantity_difference < 0
              ? 'text-[#237A45]'
              : 'text-[#555555]'
          }`}
        >
          {item.quantity_difference > 0 ? '+' : ''}
          {item.quantity_difference.toLocaleString(undefined, {
            maximumFractionDigits: 2,
          })}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Record Type',
      sortable: true,
      render: () => (
        <span className="inline-flex items-center gap-1.5 rounded-md border border-[#EAEAEA] bg-[#F8F8F8] px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-[#555555]">
          <History className="w-3 h-3 text-[#888888]" />
          Historical Review
        </span>
      ),
    },
  ];

  const priorityOptions = ['all', 'critical', 'high', 'medium', 'low'];

  const totalRecords = recommendations?.length ?? 0;
  const aboveDemand = recommendations?.filter(
    (item) => item.gap_percentage > 0
  ).length ?? 0;
  const belowDemand = recommendations?.filter(
    (item) => item.gap_percentage < 0
  ).length ?? 0;

  return (
    <div className="space-y-6">
      {/* Page heading */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-[#171717]">
            Procurement Recommendations
          </h2>
          <p className="mt-0.5 text-xs text-[#888888]">
            Historical demand-versus-purchase gaps to help identify records
            that may need procurement review.
          </p>
        </div>

        <button
          onClick={handleManualRefresh}
          disabled={isLoading}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#F2B184] bg-[#FFF1E7] px-3.5 py-1.5 text-xs font-medium text-[#C95713] transition hover:bg-[#FFE5D3] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          Refresh Data
        </button>
      </div>

      {/* Historical data notice */}
      <div className="flex items-start gap-3 rounded-lg border border-[#F2C6A6] bg-[#FFF1E7] p-4">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#A94F16]" />
        <div>
          <p className="text-xs font-semibold text-[#A94F16]">
            Historical analysis only
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-[#555555]">
            These records are based on historical procurement reports.
            A positive gap means purchases exceeded demand; a negative gap
            means purchases were below demand. Neither figure alone confirms
            current inventory, a stockout, or achievable cost savings.
          </p>
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-[#EAEAEA] bg-white p-4">
          <div className="flex items-center gap-2 text-[#888888]">
            <History className="h-4 w-4 text-[#E87524]" />
            <span className="text-[11px] font-semibold uppercase tracking-wider">Historical Records</span>
          </div>
          <p className="mt-2 text-2xl font-bold text-[#171717] font-sans">
            {isLoading ? '—' : totalRecords.toLocaleString()}
          </p>
          <p className="mt-1 text-[11px] text-[#888888]">
            Records matching the selected priority
          </p>
        </div>

        <div className="rounded-lg border border-[#EAEAEA] bg-white p-4">
          <div className="flex items-center gap-2 text-[#C95713]">
            <TrendingUp className="h-4 w-4" />
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#888888]">Purchases Above Demand</span>
          </div>
          <p className="mt-2 text-2xl font-bold text-[#171717] font-sans">
            {isLoading ? '—' : aboveDemand.toLocaleString()}
          </p>
          <p className="mt-1 text-[11px] text-[#888888]">
            Positive historical quantity gaps
          </p>
        </div>

        <div className="rounded-lg border border-[#EAEAEA] bg-white p-4">
          <div className="flex items-center gap-2 text-[#237A45]">
            <TrendingDown className="h-4 w-4" />
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#888888]">Purchases Below Demand</span>
          </div>
          <p className="mt-2 text-2xl font-bold text-[#171717] font-sans">
            {isLoading ? '—' : belowDemand.toLocaleString()}
          </p>
          <p className="mt-1 text-[11px] text-[#888888]">
            Negative historical quantity gaps
          </p>
        </div>
      </div>

      {/* Priority filters */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-[#888888]">
          Review Priority:
        </span>

        <div className="flex flex-wrap items-center gap-1 rounded-md border border-[#EAEAEA] bg-white p-1">
          {priorityOptions.map((priority) => (
            <button
              key={priority}
              onClick={() => setSelectedPriority(priority)}
              className={`rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors cursor-pointer ${
                selectedPriority === priority
                  ? 'bg-[#FFF1E7] text-[#C95713] border border-[#E87524] font-semibold'
                  : 'text-[#555555] hover:text-[#171717] hover:bg-[#F8F8F8]'
              }`}
            >
              {priority === 'all' ? 'All Priorities' : priority}
            </button>
          ))}
        </div>
      </div>

      {/* Data table */}
      <DataTable
        columns={columns as unknown as Column<Record<string, unknown>>[]}
        data={recommendations as unknown as Record<string, unknown>[] | null}
        isLoading={isLoading}
        error={error}
        onRetry={handleManualRefresh}
        searchPlaceholder="Search by SKU, recommendation, or historical year..."
        searchKey="title"
        emptyTitle="No historical procurement records found"
        emptyDescription="Try another priority filter or refresh the historical procurement report."
      />
    </div>
  );
};
