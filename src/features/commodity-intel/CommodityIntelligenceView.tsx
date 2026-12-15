import React, { useCallback, useEffect, useState } from 'react';
import {
  Globe,
  Search,
  ChevronDown,
  ChevronRight,
  Eye,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import {
  commodityIntelService,
  type CommodityMappingRow,
  type CommodityOverviewResponse,
  type CommoditySeriesCatalogItem,
  type CommoditySourceRecord,
} from '../../services/commodity-intel-service';
import {
  recommendationService,
  type ProcurementInsightsResponse,
} from '../../services/recommendation-service';
import { LoadingSpinner } from '../../components/feedback/LoadingSpinner';
import { EmptyState } from '../../components/feedback/EmptyState';
import { useCurrency } from '../../context/CurrencyContext';
import { MappingDetailModal } from './MappingDetailModal';
import { AgentRunnerPanel } from './AgentRunnerPanel';
import { MarketPriceDashboard } from './MarketPriceDashboard';

const sourceBadgeClass = (sourceKey: string) => {
  switch (sourceKey) {
    case 'world_bank':
    case 'fred':
    case 'anrpc':
      return 'bg-[#EBF7F2] text-[#117A5A] border-[#CDEEDF]';
    case 'sunsirs':
    case 'icis_ihs':
      return 'bg-[#FEF3EC] text-[#B84F0B] border-[#FCDDC8]';
    case 'discontinued':
      return 'bg-[#FDECEC] text-[#B32828] border-[#F9C9C9]';
    default:
      return 'bg-[#F4F6F7] text-[#55646E] border-[#E2E7EB]';
  }
};

const ingestionMethodLabel = (method?: string): string => {
  switch (method) {
    case 'official_api':
      return 'Live API Data';
    case 'direct_web':
      return 'Public Web Table (Direct HTTPS)';
    case 'licensed_csv_export':
      return 'Licensed CSV Import';
    case 'public_live_feed':
      return 'Public Live Feed';
    case 'alternative_benchmark_proxy':
      return 'Alternative Benchmark (Non-SunSirs Proxy)';
    case 'requires_credentials':
      return 'Credentials Required';
    case 'blocked':
      return 'Blocked / Anti-Bot Gate';
    default:
      return 'None Configured';
  }
};

const formatSyncTimestamp = (iso?: string | null): string => {
  if (!iso) return 'Never';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso.slice(0, 19).replace('T', ' ');
  return dt.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const CommodityIntelligenceView: React.FC = () => {
  const { formatCurrency } = useCurrency();
  const [showFeedPanel, setShowFeedPanel] = useState(false);
  const [commodityAlerts, setCommodityAlerts] = useState<ProcurementInsightsResponse['commodity_fluctuations']>([]);
  const [overview, setOverview] = useState<CommodityOverviewResponse | null>(null);
  const [sources, setSources] = useState<CommoditySourceRecord[]>([]);
  const [seriesCatalog, setSeriesCatalog] = useState<CommoditySeriesCatalogItem[]>([]);
  const [isLoadingOverview, setIsLoadingOverview] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  // Mapping table filter state
  const [search, setSearch] = useState('');
  const [commodityFilter, setCommodityFilter] = useState('all');
  const [groupFilter, setGroupFilter] = useState('all');
  const [managerFilter, setManagerFilter] = useState('all');
  const [supplierFilter, setSupplierFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [top100Only, setTop100Only] = useState(false);
  const [page, setPage] = useState(0);
  const pageSize = 20;

  const [mappings, setMappings] = useState<CommodityMappingRow[]>([]);
  const [totalMappings, setTotalMappings] = useState(0);
  const [isLoadingMappings, setIsLoadingMappings] = useState(true);
  const [expandedRowKey, setExpandedRowKey] = useState<string | null>(null);
  const [detailMaterialKey, setDetailMaterialKey] = useState<string | null>(null);

  // Cross-tab synchronization
  const [refreshToken, setRefreshToken] = useState(0);
  const [presetAgentCommodity, setPresetAgentCommodity] = useState<string | null>(null);

  const fetchOverviewAndSources = useCallback(async () => {
    setIsLoadingOverview(true);
    setOverviewError(null);
    try {
      const [ov, src, ins] = await Promise.all([
        commodityIntelService.getOverview(),
        commodityIntelService.getSources(),
        recommendationService.getInsights().catch(() => null),
      ]);
      setOverview(ov);
      setSources(src.sources || []);
      setSeriesCatalog(src.series_catalog || []);
      if (ins?.commodity_fluctuations) setCommodityAlerts(ins.commodity_fluctuations.slice(0, 6));
    } catch (err: any) {
      setOverviewError(err?.message || 'Unable to load Commodity Intelligence overview.');
    } finally {
      setIsLoadingOverview(false);
    }
  }, []);

  const fetchMappings = useCallback(async () => {
    setIsLoadingMappings(true);
    try {
      const res = await commodityIntelService.getMappings({
        search: search || undefined,
        commodity: commodityFilter,
        material_group: groupFilter,
        category_manager: managerFilter,
        supplier: supplierFilter,
        source_key: sourceFilter,
        top_100_only: top100Only,
        sort_by: 'ranking',
        sort_dir: 'asc',
        limit: pageSize,
        offset: page * pageSize,
      });
      setMappings(res.items || []);
      setTotalMappings(res.total || 0);
    } catch {
      setMappings([]);
      setTotalMappings(0);
    } finally {
      setIsLoadingMappings(false);
    }
  }, [
    search,
    commodityFilter,
    groupFilter,
    managerFilter,
    supplierFilter,
    sourceFilter,
    top100Only,
    page,
  ]);

  useEffect(() => {
    fetchOverviewAndSources();
  }, [fetchOverviewAndSources, refreshToken]);

  useEffect(() => {
    fetchMappings();
  }, [fetchMappings]);

  useEffect(() => {
    const handleGlobalRefresh = () => setRefreshToken((n) => n + 1);
    window.addEventListener('ecco:refresh-data', handleGlobalRefresh);
    return () => window.removeEventListener('ecco:refresh-data', handleGlobalRefresh);
  }, []);

  const handleJobCompleted = useCallback(() => {
    setRefreshToken((n) => n + 1);
  }, []);

  const handleTriggerFetchFromDetail = (commodityKey: string) => {
    setDetailMaterialKey(null);
    setPresetAgentCommodity(commodityKey);
    setShowFeedPanel(true);
  };

  const kpis = overview?.kpis;
  const audit = overview?.import_audit;
  const totalPages = Math.max(1, Math.ceil(totalMappings / pageSize));

  return (
    <div className="space-y-5 w-full min-w-0">
      {/* Unified 4-Column Commodity Coverage Strip */}
      <div className="rounded-[8px] bg-white border border-[#E2E7EB] shadow-[0_1px_2px_rgba(23,35,43,0.04)] grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E7EB] min-w-0">
        <div className="p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#55646E]">Mapped Raw Materials</span>
            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-[4px] bg-[#F4F6F7] text-[#55646E] border border-[#E2E7EB]">
              {kpis?.automated_materials ?? 59} Live API
            </span>
          </div>
          <strong className="text-[22px] font-semibold tracking-tight text-[#17232B] tabular-nums block mt-1">
            {isLoadingOverview ? '...' : (kpis?.total_materials ?? 2557).toLocaleString()}
          </strong>
          <span className="text-[11px] text-[#55646E] block mt-0.5">
            {audit?.raw_rows_loaded?.toLocaleString() ?? '2,558'} source records linked
          </span>
        </div>

        <div className="p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#55646E]">Top 100 Mapped Spend</span>
            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-[4px] bg-[#EBF7F2] text-[#117A5A]">
              {kpis && kpis.total_spend > 0 ? Math.round((kpis.top100_spend / kpis.total_spend) * 100) : 58}% Share
            </span>
          </div>
          <strong className="text-[22px] font-semibold tracking-tight text-[#17232B] tabular-nums block mt-1">
            {isLoadingOverview ? '...' : formatCurrency(kpis?.top100_spend ?? 0)}
          </strong>
          <span className="text-[11px] text-[#55646E] block mt-0.5">
            Out of {formatCurrency(kpis?.total_spend ?? 0)} total spend
          </span>
        </div>

        <div className="p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#55646E]">Market Observations</span>
            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-[4px] bg-[#EBF2FE] text-[#1D54C4]">
              WB • FRED • ANRPC
            </span>
          </div>
          <strong className="text-[22px] font-semibold tracking-tight text-[#17232B] tabular-nums block mt-1">
            {isLoadingOverview ? '...' : (kpis?.total_price_observations ?? 0).toLocaleString()}
          </strong>
          <span className="text-[11px] text-[#55646E] block mt-0.5">
            {kpis?.tracked_series_count ?? 0} series ({kpis?.price_min_date ?? '—'} .. {kpis?.price_max_date ?? '—'})
          </span>
        </div>

        <div className="p-4">
          <span className="text-xs font-medium text-[#55646E] block">Significant Price Swings</span>
          <strong className="text-[22px] font-semibold tracking-tight text-[#F47721] tabular-nums block mt-1">
            {isLoadingOverview ? '...' : commodityAlerts.filter((a) => a.alert_level !== 'Stable').length}
          </strong>
          <span className="text-[11px] text-[#55646E] block mt-0.5">
            Tracked YoY moves across active indices
          </span>
        </div>
      </div>

      {overviewError && (
        <div className="p-4 rounded-[8px] bg-[#FDECEC] border border-[#F9C9C9] text-xs text-[#B32828]">
          {overviewError}
        </div>
      )}

      {/* Significant Commodity Price Changes */}
      {commodityAlerts.length > 0 && (
        <div className="crm-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E2E7EB] flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-[15px] font-semibold text-[#17232B] m-0">
              Notable Commodity Price Moves
            </h3>
            <button
              type="button"
              onClick={() => setShowFeedPanel((prev) => !prev)}
              className="crm-btn-secondary"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#55646E]" />
              {showFeedPanel ? 'Hide Live Feed Runner' : 'Refresh Market Feeds'}
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 divide-y md:divide-x divide-[#E2E7EB] text-xs">
            {commodityAlerts.map((c) => (
              <div key={c.commodity_key} className="p-3.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-medium text-[#17232B] truncate">{c.commodity_name}</div>
                  <div className="text-[11px] text-[#55646E] truncate">{c.source_type} • Index: {c.latest_value}</div>
                </div>
                <span
                  className={`font-mono font-semibold text-xs shrink-0 tabular-nums ${
                    c.yoy_change_pct >= 0 ? 'text-[#B84F0B]' : 'text-[#117A5A]'
                  }`}
                >
                  {c.yoy_change_pct >= 0 ? '+' : ''}
                  {c.yoy_change_pct}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Collapsible Live Market Feed Updater */}
      {showFeedPanel && (
        <AgentRunnerPanel
          seriesCatalog={seriesCatalog}
          onJobCompleted={handleJobCompleted}
          presetCommodityKey={presetAgentCommodity}
        />
      )}

      {/* Historical Price Movement & Commodity Selector */}
      <MarketPriceDashboard refreshToken={refreshToken} />

      {/* Consolidated Material-to-Commodity & Supplier Mapping Table */}
      <div className="space-y-4">
          {/* Source Coverage Strip + Monitored Telemetry */}
          {sources.length > 0 && (() => {
            const visibleSources = sources.filter((s) => s.source_key !== 'discontinued');
            const inspectedSource =
              visibleSources.find((s) => s.source_key === sourceFilter) ||
              visibleSources.find((s) => s.source_key === 'sunsirs') ||
              visibleSources[0];

            return (
              <div className="rounded-[8px] bg-white border border-[#E2E7EB] shadow-[0_1px_2px_rgba(23,35,43,0.04)] overflow-hidden min-w-0">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E7EB] min-w-0">
                  {visibleSources.map((src) => (
                    <button
                      key={src.source_key}
                      onClick={() => {
                        setPage(0);
                        setSourceFilter((prev) =>
                          prev === src.source_key ? 'all' : src.source_key
                        );
                      }}
                      className={`min-w-0 text-left p-3 transition-colors cursor-pointer ${
                        sourceFilter === src.source_key
                          ? 'bg-[#FFF5EE]'
                          : 'bg-white hover:bg-[#F8FAFB]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 min-w-0">
                        <span className="text-[11px] font-semibold text-[#17232B] truncate">
                          {src.source_key === 'sunsirs' ? 'SunSirs' : src.source_key}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded-[4px] text-[9px] font-medium border truncate max-w-[88px] shrink-0 ${sourceBadgeClass(
                            src.source_key
                          )}`}
                          title={src.status_classification || src.last_status}
                        >
                          {src.status_classification ||
                            (src.last_status === 'requires_credentials' ? 'creds req.' : src.last_status)}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-[#17232B] mt-1 tabular-nums">
                        {src.mapped_material_count.toLocaleString()}{' '}
                        <span className="text-[10px] font-normal text-[#55646E]">SKUs</span>
                      </p>
                      <p className="text-[11px] font-mono text-[#55646E] truncate tabular-nums">
                        {formatCurrency(src.total_mapped_spend, true)}
                      </p>
                    </button>
                  ))}
                </div>

                {inspectedSource && (
                  <div className="border-t border-[#E2E7EB] bg-[#F8FAFB] px-4 py-2.5 text-[11px] text-[#55646E] space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="font-semibold text-[#17232B]">
                          {inspectedSource.source_key === 'sunsirs'
                            ? 'SunSirs'
                            : inspectedSource.source_name}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded-[4px] text-[10px] font-medium border ${sourceBadgeClass(
                            inspectedSource.source_key
                          )}`}
                        >
                          {inspectedSource.status_classification || inspectedSource.last_status}
                        </span>
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-white border border-[#E2E7EB] text-[#17232B] text-[10px] font-medium">
                          Method: {ingestionMethodLabel(inspectedSource.current_ingestion_method)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[10px] tabular-nums">
                        <span>
                          Records:{' '}
                          <strong className="text-[#17232B]">
                            {(inspectedSource.records_imported ?? 0).toLocaleString()}
                          </strong>
                        </span>
                        <span>
                          Last success:{' '}
                          <strong className="text-[#17232B]">
                            {formatSyncTimestamp(inspectedSource.last_successful_sync_at)}
                          </strong>
                        </span>
                        <span>
                          Last attempt:{' '}
                          <strong className="text-[#17232B]">
                            {formatSyncTimestamp(
                              inspectedSource.last_attempted_sync_at || inspectedSource.last_checked_at
                            )}
                          </strong>
                        </span>
                      </div>
                    </div>
                    {inspectedSource.last_error && (
                      <p className="text-[11px] text-[#B32828] m-0 break-words">
                        <strong className="font-semibold">Latest Error:</strong>{' '}
                        {inspectedSource.last_error}
                      </p>
                    )}
                    {inspectedSource.source_key === 'sunsirs' &&
                      (inspectedSource.alternative_benchmarks?.length ?? 0) > 0 &&
                      (inspectedSource.records_imported ?? 0) === 0 && (
                        <p className="text-[10px] text-[#55646E] m-0">
                          <strong>Alternative Benchmarks Available (Separate Non-SunSirs Proxies):</strong>{' '}
                          <span className="font-mono">
                            {inspectedSource.alternative_benchmarks!.join(', ')}
                          </span>{' '}
                          (from World Bank Pink Sheet — never labeled as SunSirs spot prices).
                        </p>
                      )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Filter Bar */}
          <div className="crm-card p-3.5 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              <div className="relative min-w-0">
                <Search className="w-3.5 h-3.5 text-[#8C9BA5] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setPage(0);
                    setSearch(e.target.value);
                  }}
                  placeholder="Search Material ID, description, supplier..."
                  className="crm-input w-full min-w-0 pl-8 pr-3 py-1.5 text-[12px]"
                />
              </div>

              <select
                value={commodityFilter}
                onChange={(e) => {
                  setPage(0);
                  setCommodityFilter(e.target.value);
                }}
                className="crm-input w-full min-w-0 px-3 py-1.5 text-[12px]"
              >
                <option value="all">All Mapped Commodities</option>
                {overview?.filters.commodities.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>

              <select
                value={groupFilter}
                onChange={(e) => {
                  setPage(0);
                  setGroupFilter(e.target.value);
                }}
                className="crm-input w-full min-w-0 px-3 py-1.5 text-[12px]"
              >
                <option value="all">All Material Groups</option>
                {overview?.filters.material_groups.map((mg) => (
                  <option key={mg} value={mg}>
                    {mg}
                  </option>
                ))}
              </select>

              <select
                value={managerFilter}
                onChange={(e) => {
                  setPage(0);
                  setManagerFilter(e.target.value);
                }}
                className="crm-input w-full min-w-0 px-3 py-1.5 text-[12px]"
              >
                <option value="all">All Category Managers</option>
                {overview?.filters.category_managers.map((cm) => (
                  <option key={cm} value={cm}>
                    {cm}
                  </option>
                ))}
              </select>

              <select
                value={supplierFilter}
                onChange={(e) => {
                  setPage(0);
                  setSupplierFilter(e.target.value);
                }}
                className="crm-input w-full min-w-0 px-3 py-1.5 text-[12px]"
              >
                <option value="all">All Suppliers</option>
                {overview?.filters.suppliers.map((sup) => (
                  <option key={sup} value={sup}>
                    {sup}
                  </option>
                ))}
              </select>

              <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[12px]">
                <div className="flex items-center gap-2.5">
                  <label className="inline-flex items-center gap-1.5 font-medium text-[#17232B] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={top100Only}
                      onChange={(e) => {
                        setPage(0);
                        setTop100Only(e.target.checked);
                      }}
                      className="rounded border-[#D5DDE1] accent-[#F47721]"
                    />
                    Top 100 Only
                  </label>
                  {sourceFilter !== 'all' && (
                    <button
                      onClick={() => {
                        setPage(0);
                        setSourceFilter('all');
                      }}
                      className="px-2 py-0.5 rounded-[4px] bg-[#FEF3EC] text-[#B84F0B] font-medium text-[11px] cursor-pointer"
                    >
                      {sourceFilter} ×
                    </button>
                  )}
                </div>
                <span className="text-[#71808A] font-medium tabular-nums">
                  <strong className="text-[#17232B]">{mappings.length}</strong> / {totalMappings.toLocaleString()}
                </span>
              </div>
            </div>
          </div>

          {/* Mapping Data Table Fitted to Screen with Vertical Scroll Controls */}
          <div className="crm-card overflow-hidden w-full min-w-0">
            {isLoadingMappings ? (
              <div className="p-10">
                <LoadingSpinner message="Loading normalized commodity mappings..." />
              </div>
            ) : mappings.length === 0 ? (
              <div className="p-10">
                <EmptyState
                  title="No matching materials"
                  description="Adjust your search term, commodity, material group, supplier, or source filter."
                />
              </div>
            ) : (
              <div className="w-full overflow-x-auto overflow-y-auto max-h-[520px]">
                <table className="w-full text-[12px] text-left">
                  <thead className="sticky top-0 z-10 bg-[#F8FAFB] border-b border-[#E5EAED] text-[11px] font-medium text-[#71808A]">
                    <tr>
                      <th className="px-2 py-2.5 w-7"></th>
                      <th className="px-2.5 py-2.5 whitespace-nowrap">Material</th>
                      <th className="px-2.5 py-2.5">Description</th>
                      <th className="px-2.5 py-2.5">Group</th>
                      <th className="px-2.5 py-2.5">Commodity / Index</th>
                      <th className="px-2.5 py-2.5">Supplier</th>
                      <th className="px-2.5 py-2.5 text-right whitespace-nowrap">Order Spend</th>
                      <th className="px-2.5 py-2.5 text-right whitespace-nowrap">Source & Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5EAED]">
                    {mappings.map((row) => {
                      const isExpanded = expandedRowKey === row.material_key;
                      return (
                        <React.Fragment key={row.material_key}>
                          <tr className="hover:bg-[#F8FAFB] transition-colors">
                            <td className="px-2 py-2">
                              <button
                                onClick={() =>
                                  setExpandedRowKey(isExpanded ? null : row.material_key)
                                }
                                className="p-1 rounded-[6px] hover:bg-[#F4F6F7] text-[#71808A] cursor-pointer"
                                title="Expand row details"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </td>
                            <td className="px-2.5 py-2 whitespace-nowrap">
                              <span
                                className={`font-mono font-semibold block ${
                                  row.has_missing_material_id
                                    ? 'text-[#D13939]'
                                    : 'text-[#F47721]'
                                }`}
                              >
                                {row.material_id || row.material_key}
                              </span>
                              <span className="text-[10px] font-mono text-[#71808A]">
                                {row.ranking ? `Rank #${row.ranking}` : 'Unranked'}
                              </span>
                            </td>
                            <td className="px-2.5 py-2 max-w-[165px]">
                              <p className="font-medium text-[#17232B] truncate" title={row.material_description || ''}>
                                {row.material_description || 'No description'}
                              </p>
                              <p className="text-[11px] text-[#71808A] truncate">
                                {row.material_content || row.commodities_composition || '—'}
                              </p>
                            </td>
                            <td className="px-2.5 py-2 max-w-[125px] text-[#71808A]">
                              <span className="font-mono text-[10px] block">
                                {row.material_group_code}
                              </span>
                              <span className="text-[#17232B] font-medium truncate block" title={row.material_group_name || ''}>
                                {row.material_group_name || '—'}
                              </span>
                            </td>
                            <td className="px-2.5 py-2 max-w-[160px]">
                              <p className="font-medium text-[#17232B] truncate" title={row.normalized_commodity_name || row.index_reference || ''}>
                                {row.normalized_commodity_name || row.index_reference || 'Unmapped'}
                              </p>
                              <p className="text-[11px] text-[#71808A] truncate">
                                {row.category_manager ? `Mgr: ${row.category_manager}` : '—'}
                              </p>
                            </td>
                            <td className="px-2.5 py-2 max-w-[140px]">
                              <p className="font-medium text-[#17232B] truncate" title={row.supplier_raw || ''}>
                                {row.supplier_name || '—'}
                              </p>
                            </td>
                            <td className="px-2.5 py-2 text-right whitespace-nowrap">
                              <span className="font-mono font-semibold text-[#17232B] block tabular-nums">
                                {row.spend_amount !== null
                                  ? formatCurrency(row.spend_amount, false)
                                  : '—'}
                              </span>
                              <span className="text-[10px] font-mono text-[#71808A] tabular-nums">
                                {row.spend_pct !== null ? `${row.spend_pct.toFixed(2)}% share` : '—'}
                              </span>
                            </td>
                            <td className="px-2.5 py-2 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5 justify-end">
                                <span
                                  className={`px-2 py-0.5 rounded-[6px] text-[10px] font-medium border ${sourceBadgeClass(
                                    row.source_key
                                  )}`}
                                >
                                  {row.source_key}
                                </span>
                                <button
                                  onClick={() => setDetailMaterialKey(row.material_key)}
                                  className="crm-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium cursor-pointer"
                                >
                                  <Eye className="w-3 h-3 text-[#71808A]" />
                                  Detail
                                </button>
                              </div>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="bg-[#F8FAFB]">
                              <td colSpan={8} className="px-6 py-3 border-t border-[#E5EAED]">
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-[11px]">
                                  <div>
                                    <span className="font-semibold text-[#71808A] uppercase block">
                                      Commodities Composition
                                    </span>
                                    <span className="text-[#17232B]">
                                      {row.commodities_composition || 'Not specified'}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="font-semibold text-[#71808A] uppercase block">
                                      Website / Index Reference
                                    </span>
                                    <span className="text-[#17232B] flex items-center gap-1">
                                      <Globe className="w-3 h-3 text-[#2867E8] shrink-0" />
                                      <span className="truncate">{row.website_raw || row.index_reference || 'None'}</span>
                                      {row.website_url && (
                                        <a
                                          href={row.website_url}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="text-[#2867E8] hover:underline shrink-0"
                                        >
                                          <ExternalLink className="w-3 h-3" />
                                        </a>
                                      )}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="font-semibold text-[#71808A] uppercase block">
                                      Comments & Data Quality Flags
                                    </span>
                                    <span className="text-[#17232B]">
                                      {row.comments || 'No comments'}
                                      {row.dq_flags.length > 0 && ` • [${row.dq_flags.join(', ')}]`}
                                    </span>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination Footer */}
            <div className="px-4 py-3 border-t border-[#E5EAED] bg-[#F8FAFB] flex items-center justify-between text-[12px]">
              <span className="text-[#71808A]">
                Page <strong className="text-[#17232B]">{page + 1}</strong> of <strong className="text-[#17232B]">{totalPages}</strong>
              </span>
              <div className="flex gap-2">
                <button
                  disabled={page === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="crm-btn-secondary px-3 py-1 text-[12px] font-medium disabled:opacity-40 cursor-pointer"
                >
                  Previous
                </button>
                <button
                  disabled={page + 1 >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  className="crm-btn-secondary px-3 py-1 text-[12px] font-medium disabled:opacity-40 cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          </div>
        </div>

      {/* Detail Modal */}
      <MappingDetailModal
        materialKey={detailMaterialKey}
        onClose={() => setDetailMaterialKey(null)}
        onTriggerFetchForCommodity={handleTriggerFetchFromDetail}
      />
    </div>
  );
};
