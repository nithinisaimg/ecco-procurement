import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  AlertTriangle,
  Eye,
  X,
  BarChart3,
  ShieldCheck,
} from 'lucide-react';
import {
  recommendationService,
  type HistoricalRecommendation,
  type ProcurementInsightsResponse,
} from '../../services/recommendation-service';
import {
  mlopsForecastService,
  type EvaluateTaskResponse,
  type ForecastingEdaResponse,
  type PreprocessingInspectResponse,
} from '../../services/mlops-forecast-service';
import { DataTable, type Column } from '../../components/data-display/DataTable';
import { StatusBadge } from '../../components/data-display/StatusBadge';
import { LoadingSpinner } from '../../components/feedback/LoadingSpinner';
import { ErrorBanner } from '../../components/feedback/ErrorBanner';
import type { ApiError } from '../../types/api';

type InsightCategoryFilter =
  | 'all'
  | 'increasing_demand'
  | 'declining_demand'
  | 'stockout_risks'
  | 'unusual_spikes'
  | 'supplier_concerns'
  | 'commodity_fluctuations'
  | 'insufficient_data_skus'
  | 'gap_queue';

interface NormalizedInsightCard {
  id: string;
  category: Exclude<InsightCategoryFilter, 'all' | 'gap_queue'>;
  categoryLabel: string;
  severity: 'High' | 'Medium' | 'Low';
  what: string;
  why: string;
  supportingData: string;
  suggestedAction: string;
  analysisTask?: 'demand_qty' | 'commodity_price';
  analysisEntity?: string;
  entityLabel?: string;
}

const categoryBadgeClass = (cat: NormalizedInsightCard['category']): string => {
  switch (cat) {
    case 'stockout_risks':
    case 'unusual_spikes':
      return 'bg-[#FDECEC] text-[#D13939]';
    case 'increasing_demand':
      return 'bg-[#FEF3EC] text-[#D86211]';
    case 'supplier_concerns':
      return 'bg-[#FEF3EC] text-[#F47721]';
    case 'commodity_fluctuations':
      return 'bg-[#EBF2FE] text-[#2867E8]';
    case 'declining_demand':
    case 'insufficient_data_skus':
    default:
      return 'bg-[#F4F6F7] text-[#71808A]';
  }
};

export const RecommendationsView: React.FC = () => {
  const [insights, setInsights] = useState<ProcurementInsightsResponse | null>(null);
  const [recommendations, setRecommendations] = useState<HistoricalRecommendation[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<InsightCategoryFilter>('all');
  const [acknowledgedIds, setAcknowledgedIds] = useState<Record<string, boolean>>({});
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<ApiError | null>(null);

  const [detailTarget, setDetailTarget] = useState<{
    title: string;
    taskName: 'demand_qty' | 'commodity_price';
    entityKey: string;
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailEda, setDetailEda] = useState<ForecastingEdaResponse | null>(null);
  const [detailPrep, setDetailPrep] = useState<PreprocessingInspectResponse | null>(null);
  const [detailEval, setDetailEval] = useState<EvaluateTaskResponse | null>(null);

  const fetchAllInsights = useCallback(async (signal?: AbortSignal) => {
    setIsLoading(true);
    try {
      const [ins, gaps] = await Promise.all([
        recommendationService.getInsights(signal),
        recommendationService.getRecommendations({}, signal).catch(() => []),
      ]);
      setInsights(ins);
      setRecommendations(gaps);
      setError(null);
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr?.kind !== 'aborted') {
        setError(apiErr);
      }
    } finally {
      if (!signal?.aborted) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchAllInsights(controller.signal);

    const handleRefresh = () => void fetchAllInsights();
    window.addEventListener('ecco:refresh-data', handleRefresh);
    return () => {
      controller.abort();
      window.removeEventListener('ecco:refresh-data', handleRefresh);
    };
  }, [fetchAllInsights]);

  useEffect(() => {
    if (!detailTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDetailTarget(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [detailTarget]);

  const openContextualAnalysis = async (
    title: string,
    taskName: 'demand_qty' | 'commodity_price',
    entityKey: string
  ) => {
    setDetailTarget({ title, taskName, entityKey });
    setDetailLoading(true);
    setDetailError(null);
    setDetailEda(null);
    setDetailPrep(null);
    setDetailEval(null);
    try {
      const [eda, prep, ev] = await Promise.all([
        mlopsForecastService.getEda(taskName, entityKey).catch(() => null),
        mlopsForecastService.inspectPreprocessing(taskName, entityKey).catch(() => null),
        mlopsForecastService.evaluate(taskName, entityKey).catch(() => null),
      ]);
      setDetailEda(eda);
      setDetailPrep(prep);
      setDetailEval(ev);
    } catch (err) {
      setDetailError((err as { message?: string })?.message || 'Unable to load detailed diagnostics.');
    } finally {
      setDetailLoading(false);
    }
  };

  const normalizedInsights: NormalizedInsightCard[] = useMemo(() => {
    if (!insights) return [];
    const list: NormalizedInsightCard[] = [];

    insights.increasing_demand.forEach((item) => {
      list.push({
        id: `inc-${item.material_id}`,
        category: 'increasing_demand',
        categoryLabel: 'Increasing Demand',
        severity: item.change_pct >= 25 ? 'High' : 'Medium',
        what: `Demand surge on ${item.description} (${item.material_id})`,
        why: 'Rapid 6-month growth raises stockout risk if replenishment schedules stay fixed.',
        supportingData: `Recent 6M avg: ${item.recent_6m_avg.toLocaleString()} vs prior ${item.prior_6m_avg.toLocaleString()} (+${item.change_pct}%)`,
        suggestedAction: 'Review safety stock levels and verify vendor capacity for next quarter.',
        analysisTask: 'demand_qty',
        analysisEntity: item.material_id,
        entityLabel: item.description,
      });
    });

    insights.declining_demand.forEach((item) => {
      list.push({
        id: `dec-${item.material_id}`,
        category: 'declining_demand',
        categoryLabel: 'Declining Demand',
        severity: Math.abs(item.change_pct) >= 25 ? 'High' : 'Medium',
        what: `Demand softening on ${item.description} (${item.material_id})`,
        why: 'Over-ordering against declining consumption ties up warehouse space and working capital.',
        supportingData: `Recent 6M avg: ${item.recent_6m_avg.toLocaleString()} vs prior ${item.prior_6m_avg.toLocaleString()} (${item.change_pct}%)`,
        suggestedAction: 'Draw down existing inventory and trim upcoming discretionary PO quantities.',
        analysisTask: 'demand_qty',
        analysisEntity: item.material_id,
        entityLabel: item.description,
      });
    });

    insights.stockout_risks.forEach((item) => {
      list.push({
        id: `risk-${item.material_id}`,
        category: 'stockout_risks',
        categoryLabel: 'Stockout Risk',
        severity: item.risk_level === 'High' ? 'High' : 'Medium',
        what: `Fulfillment shortfall detected on ${item.description} (${item.material_id})`,
        why: 'Goods receipts consistently trailed purchase orders over the past year, creating stockout exposure.',
        supportingData: `12M PO: ${item.po_qty_12m.toLocaleString()} vs GR: ${item.gr_qty_12m.toLocaleString()} (${item.shortfall_pct}% gap)`,
        suggestedAction: 'Audit open backorders with suppliers and build buffer stock before peak season.',
        analysisTask: 'demand_qty',
        analysisEntity: item.material_id,
        entityLabel: item.description,
      });
    });

    insights.unusual_spikes.forEach((item) => {
      list.push({
        id: `spike-${item.material_id}`,
        category: 'unusual_spikes',
        categoryLabel: 'Unusual Demand Change',
        severity: item.z_score >= 3.5 ? 'High' : 'Medium',
        what: `Abnormal order spike in ${item.description} (${item.material_id})`,
        why: 'Outlier demand spikes can mislead baseline planning averages if treated as permanent demand.',
        supportingData: `Recent 3M peak ${item.recent_peak.toLocaleString()} vs mean ${item.historical_mean.toLocaleString()} (Z=${item.z_score})`,
        suggestedAction: 'Confirm whether this peak reflects a one-time order or sustained customer growth.',
        analysisTask: 'demand_qty',
        analysisEntity: item.material_id,
        entityLabel: item.description,
      });
    });

    insights.supplier_concerns.forEach((v) => {
      list.push({
        id: `sup-${v.vendor_id}`,
        category: 'supplier_concerns',
        categoryLabel: 'Supplier Delivery Issue',
        severity: v.severity === 'Critical' ? 'High' : 'Medium',
        what: `Delivery reliability concern for ${v.vendor_name}`,
        why: 'Low on-time fulfillment or elevated defect rates directly threaten production continuity.',
        supportingData: `OTIF: ${v.avg_otif_pct}% • Defect Rate: ${v.avg_defect_pct}% • Lead Time: ${v.avg_lead_days} days`,
        suggestedAction: v.recommendation,
      });
    });

    insights.commodity_fluctuations.slice(0, 10).forEach((c) => {
      list.push({
        id: `comm-${c.commodity_key}`,
        category: 'commodity_fluctuations',
        categoryLabel: 'Commodity Fluctuation',
        severity: c.alert_level === 'High' ? 'High' : c.alert_level === 'Moderate' ? 'Medium' : 'Low',
        what: `${c.commodity_name} market shift (${c.yoy_change_pct >= 0 ? '+' : ''}${c.yoy_change_pct}%)`,
        why: 'Raw material benchmark swings flow into supplier unit cost negotiations.',
        supportingData: `${c.source_type} • Latest price index: ${c.latest_value}`,
        suggestedAction: 'Review linked material contracts before locking long-term fixed pricing.',
        analysisTask: 'commodity_price',
        analysisEntity: c.commodity_key,
        entityLabel: c.commodity_name,
      });
    });

    insights.insufficient_data_skus.forEach((s) => {
      list.push({
        id: `insuff-${s.material_id}`,
        category: 'insufficient_data_skus',
        categoryLabel: 'Insufficient Data',
        severity: 'Low',
        what: `Limited forecast history for ${s.description} (${s.material_id})`,
        why: 'Generating automated ML forecasts on fewer than 12 active months risks unreliable estimates.',
        supportingData: `Observed active months: ${s.active_months}`,
        suggestedAction: 'Use planner judgment or group benchmark until >= 12 months accumulate.',
      });
    });

    return list;
  }, [insights]);

  const filteredInsights = useMemo(() => {
    if (categoryFilter === 'all') return normalizedInsights;
    if (categoryFilter === 'gap_queue') return [];
    return normalizedInsights.filter((c) => c.category === categoryFilter);
  }, [normalizedInsights, categoryFilter]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {
      all: normalizedInsights.length,
      increasing_demand: 0,
      declining_demand: 0,
      stockout_risks: 0,
      unusual_spikes: 0,
      supplier_concerns: 0,
      commodity_fluctuations: 0,
      insufficient_data_skus: 0,
      gap_queue: recommendations.length,
    };
    normalizedInsights.forEach((item) => {
      c[item.category] = (c[item.category] || 0) + 1;
    });
    return c;
  }, [normalizedInsights, recommendations]);

  const toggleAck = (id: string) => {
    setAcknowledgedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const gapColumns: Column<HistoricalRecommendation>[] = [
    {
      key: 'priority',
      header: 'Priority',
      sortable: true,
      render: (item) => <StatusBadge status={item.priority} />,
    },
    {
      key: 'title',
      header: 'SKU & What Was Identified',
      sortable: true,
      render: (item) => (
        <div className="min-w-[220px]">
          <span className="font-semibold text-[#17232B] block">{item.title}</span>
          <span className="text-[11px] text-[#71808A] block mt-0.5">{item.description}</span>
        </div>
      ),
    },
    {
      key: 'quantity_difference',
      header: 'Gap Qty',
      sortable: true,
      align: 'right',
      render: (item) => (
        <span className="font-mono font-semibold text-[#17232B]">
          {item.quantity_difference.toLocaleString(undefined, { maximumFractionDigits: 0 })}
        </span>
      ),
    },
    {
      key: 'id',
      header: 'Review',
      sortable: false,
      align: 'center',
      render: (item) => (
        <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#17232B] cursor-pointer">
          <input
            type="checkbox"
            checked={Boolean(acknowledgedIds[item.id])}
            onChange={() => toggleAck(item.id)}
            className="rounded border-[#E5EAED] accent-[#F47721]"
          />
          <span>{acknowledgedIds[item.id] ? 'Reviewed' : 'Mark'}</span>
        </label>
      ),
    },
  ];

  const activeTopCandidate = detailEval?.holdout_ranking?.[0] ?? null;

  return (
    <div className="space-y-5">
      {error && <ErrorBanner error={error} onRetry={() => void fetchAllInsights()} />}

      {/* Quiet Policy & Confirmation Summary Line */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-[#55646E]">
        <p className="m-0">
          {insights?.confirmation_policy ||
            'Advisory findings synthesized from live PostgreSQL records; purchase orders remain unchanged until reviewed.'}
        </p>
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[4px] text-[11px] font-medium bg-[#EBF7F2] text-[#117A5A] border border-[#CDEEDF] shrink-0 self-start sm:self-auto tabular-nums">
          {Object.values(acknowledgedIds).filter(Boolean).length} confirmed
        </span>
      </div>

      {/* Category Filter Strip */}
      <div className="flex flex-wrap gap-1.5">
        {(
          [
            { id: 'all', label: 'All Insights' },
            { id: 'stockout_risks', label: 'Stockout Risks' },
            { id: 'increasing_demand', label: 'Increasing Demand' },
            { id: 'declining_demand', label: 'Declining Demand' },
            { id: 'unusual_spikes', label: 'Unusual Spikes' },
            { id: 'supplier_concerns', label: 'Supplier Issues' },
            { id: 'commodity_fluctuations', label: 'Commodity Swings' },
            { id: 'insufficient_data_skus', label: 'Insufficient Data' },
            { id: 'gap_queue', label: 'Historical Gap Queue' },
          ] as Array<{ id: InsightCategoryFilter; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setCategoryFilter(tab.id)}
            className={`px-3 py-1.5 rounded-[6px] text-xs font-medium transition-colors cursor-pointer ${
              categoryFilter === tab.id
                ? 'bg-[#202B32] text-white'
                : 'bg-white border border-[#E2E7EB] text-[#55646E] hover:text-[#17232B] hover:bg-[#F8FAFB]'
            }`}
          >
            {tab.label} ({counts[tab.id] ?? 0})
          </button>
        ))}
      </div>

      {isLoading ? (
        <LoadingSpinner message="Analyzing demand patterns, stockout exposure, and supplier delivery metrics..." />
      ) : categoryFilter === 'gap_queue' ? (
        <DataTable
          title="Historical Gap Review Queue"
          columns={gapColumns as unknown as Column<Record<string, unknown>>[]}
          data={recommendations as unknown as Record<string, unknown>[]}
          isLoading={false}
          error={null}
          searchPlaceholder="Filter gap review queue by SKU or year..."
          searchKey={(r) => `${r.title || ''} ${r.year || ''} ${r.priority || ''}`}
          emptyTitle="No historical gap records"
          emptyDescription="All procurement quantities are balanced."
        />
      ) : filteredInsights.length === 0 ? (
        <div className="crm-card p-8 text-center text-xs text-[#55646E]">
          No findings matched this filter for the active dataset.
        </div>
      ) : (
        <div className="rounded-[8px] bg-white border border-[#E2E7EB] shadow-[0_1px_2px_rgba(23,35,43,0.04)] divide-y divide-[#E2E7EB] overflow-hidden">
          {filteredInsights.map((item) => (
            <article
              key={item.id}
              className={`p-4 sm:p-5 space-y-3 border-l-[3px] ${
                item.severity === 'High'
                  ? 'border-l-[#D13939]'
                  : item.severity === 'Medium'
                  ? 'border-l-[#F47721]'
                  : 'border-l-[#CBD4DA]'
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`px-1.5 py-0.5 rounded-[4px] text-[10px] font-semibold uppercase ${
                      item.severity === 'High'
                        ? 'bg-[#FDECEC] text-[#B32828]'
                        : item.severity === 'Medium'
                        ? 'bg-[#FEF3EC] text-[#B84F0B]'
                        : 'bg-[#F4F6F7] text-[#55646E]'
                    }`}
                  >
                    {item.severity}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded-[4px] text-[10px] font-medium ${categoryBadgeClass(
                      item.category
                    )}`}
                  >
                    {item.categoryLabel}
                  </span>
                  <h4 className="text-[13px] font-semibold text-[#17232B] m-0">{item.what}</h4>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  {item.analysisTask && item.analysisEntity && (
                    <button
                      type="button"
                      onClick={() =>
                        void openContextualAnalysis(
                          item.entityLabel || item.analysisEntity!,
                          item.analysisTask!,
                          item.analysisEntity!
                        )
                      }
                      className="crm-btn-secondary py-1 px-2.5"
                    >
                      <Eye className="w-3.5 h-3.5 text-[#2867E8]" />
                      <span>View analysis</span>
                    </button>
                  )}
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#17232B] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(acknowledgedIds[item.id])}
                      onChange={() => toggleAck(item.id)}
                      className="rounded border-[#CBD4DA] accent-[#F47721]"
                    />
                    <span>{acknowledgedIds[item.id] ? 'Confirmed' : 'Confirm'}</span>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs pt-0.5">
                <div className="md:col-span-4">
                  <span className="text-[11px] font-medium text-[#55646E] block mb-0.5">
                    Why it matters
                  </span>
                  <p className="text-[#17232B] m-0 leading-relaxed">{item.why}</p>
                </div>

                <div className="md:col-span-4">
                  <span className="text-[11px] font-medium text-[#55646E] block mb-0.5">
                    Supporting evidence
                  </span>
                  <p className="text-[#17232B] font-mono text-[11px] m-0 leading-relaxed tabular-nums">
                    {item.supportingData}
                  </p>
                </div>

                <div className="md:col-span-4 border-l-2 border-[#F47721] pl-3">
                  <span className="text-[11px] font-medium text-[#B84F0B] block mb-0.5">
                    Suggested action
                  </span>
                  <p className="text-[#17232B] font-medium m-0 leading-relaxed">
                    {item.suggestedAction}
                  </p>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Contextual "View Analysis" Modal */}
      {detailTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Diagnostics for ${detailTarget.title}`}
          className="fixed inset-0 z-50 bg-[#17232B]/55 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-3xl max-h-[88vh] overflow-y-auto bg-white rounded-[8px] border border-[#CBD4DA] shadow-[0_16px_40px_-8px_rgba(23,35,43,0.22)]">
            <div className="px-5 py-3.5 border-b border-[#E2E7EB] bg-[#F8FAFB] flex items-center justify-between sticky top-0 z-10">
              <div>
                <span className="text-[11px] font-medium text-[#B84F0B] block">
                  Contextual Product Diagnostics
                </span>
                <h3 className="text-sm font-semibold text-[#17232B] m-0">
                  {detailTarget.title} ({detailTarget.entityKey})
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailTarget(null)}
                className="p-1.5 rounded-[6px] text-[#55646E] hover:text-[#17232B] hover:bg-white border border-transparent hover:border-[#CBD4DA] cursor-pointer"
                aria-label="Close analysis modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5 text-xs">
              {detailLoading ? (
                <LoadingSpinner message="Loading trend, seasonality, data quality, and backtesting results..." />
              ) : detailError ? (
                <div className="p-4 rounded-[6px] bg-[#FDECEC] text-[#B32828]">{detailError}</div>
              ) : (
                <>
                  {detailEda && detailEda.available && (
                    <div className="space-y-2.5">
                      <div className="font-semibold text-[#17232B] flex items-center gap-1.5">
                        <BarChart3 className="w-4 h-4 text-[#2867E8]" />
                        Trend, Seasonality & Data Readiness
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E7EB] rounded-[6px] bg-[#F8FAFB] border border-[#E2E7EB]">
                        <div className="p-3">
                          <span className="text-[11px] text-[#55646E] block">Readiness Score</span>
                          <b className="text-[#117A5A] tabular-nums">{detailEda.forecast_readiness.score}/100 ({detailEda.forecast_readiness.tier})</b>
                        </div>
                        <div className="p-3">
                          <span className="text-[11px] text-[#55646E] block">Demand Pattern</span>
                          <b className="text-[#17232B]">{detailEda.demand_classification.regime}</b>
                        </div>
                        <div className="p-3">
                          <span className="text-[11px] text-[#55646E] block">Trend Strength</span>
                          <b className="text-[#17232B] tabular-nums">{detailEda.decomposition.trend_strength}</b>
                        </div>
                        <div className="p-3">
                          <span className="text-[11px] text-[#55646E] block">Seasonal Strength</span>
                          <b className="text-[#17232B] tabular-nums">{detailEda.decomposition.seasonal_strength}</b>
                        </div>
                      </div>
                      {detailPrep && (
                        <div className="text-[11px] text-[#55646E]">
                          Audit: {detailPrep.summary.monthly_observations} monthly observations •{' '}
                          {detailPrep.summary.missing_calendar_months} missing months •{' '}
                          {detailPrep.summary.detected_outliers} outlier spikes.
                        </div>
                      )}
                    </div>
                  )}

                  {activeTopCandidate && (
                    <div className="space-y-2.5 pt-2 border-t border-[#E2E7EB]">
                      <div className="font-semibold text-[#17232B] flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-[#16A77A]" />
                        Backtesting Evaluation ({activeTopCandidate.label})
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E7EB] rounded-[6px] bg-[#F8FAFB] border border-[#E2E7EB]">
                        <div className="p-3">
                          <span className="text-[11px] text-[#55646E] block">Holdout WAPE</span>
                          <b className="text-[#117A5A] tabular-nums">{activeTopCandidate.metrics.WAPE_pct?.toFixed(2)}%</b>
                        </div>
                        <div className="p-3">
                          <span className="text-[11px] text-[#55646E] block">MAE</span>
                          <b className="text-[#17232B] tabular-nums">{activeTopCandidate.metrics.MAE?.toLocaleString()}</b>
                        </div>
                        <div className="p-3">
                          <span className="text-[11px] text-[#55646E] block">MASE</span>
                          <b className="text-[#17232B] tabular-nums">{activeTopCandidate.metrics.MASE ?? '—'}</b>
                        </div>
                        <div className="p-3">
                          <span className="text-[11px] text-[#55646E] block">Forecast Bias</span>
                          <b className="text-[#17232B] tabular-nums">{activeTopCandidate.metrics.bias_pct !== null ? `${activeTopCandidate.metrics.bias_pct}%` : '—'}</b>
                        </div>
                      </div>
                    </div>
                  )}

                  {activeTopCandidate?.explainability && (
                    <div className="space-y-2 pt-2 border-t border-[#E2E7EB]">
                      <div className="font-semibold text-[#17232B] flex items-center gap-1.5">
                        <BarChart3 className="w-4 h-4 text-[#F47721]" />
                        Key Demand Drivers & Feature Attribution
                      </div>
                      {activeTopCandidate.explainability.explainability_supported ? (
                        <>
                          {activeTopCandidate.explainability.plain_english_reasons?.map((r, i) => (
                            <p key={i} className="text-xs text-[#17232B] m-0">• {r}</p>
                          ))}
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {activeTopCandidate.explainability.global_importance.slice(0, 6).map((f) => (
                              <span key={f.feature} className="px-2 py-1 rounded-[4px] bg-[#F4F6F7] border border-[#E2E7EB] text-[11px] font-mono text-[#17232B]">
                                {f.feature}: {f.importance_share_pct}%
                              </span>
                            ))}
                          </div>
                        </>
                      ) : (
                        <p className="text-xs text-[#55646E] m-0">
                          {activeTopCandidate.explainability.message ||
                            'Statistical baseline chosen; SHAP feature importance applies to tree/regression models.'}
                        </p>
                      )}
                    </div>
                  )}

                  {!detailEda?.available && !activeTopCandidate && (
                    <div className="p-3.5 rounded-[6px] bg-[#FEF3EC] border border-[#FCDDC8] flex items-center gap-2 text-[#17232B]">
                      <AlertTriangle className="w-4 h-4 text-[#F47721] shrink-0" />
                      <span>Limited series length (&lt;24M) prevented full decomposition or backtest evaluation for this item.</span>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
