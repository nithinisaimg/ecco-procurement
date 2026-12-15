import React, { useEffect, useState } from 'react';
import {
  X,
  Globe,
  AlertTriangle,
  ExternalLink,
  RefreshCw,
  FileText,
  TrendingUp,
} from 'lucide-react';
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
  commodityIntelService,
  type CommodityMappingDetailResponse,
} from '../../services/commodity-intel-service';
import { LoadingSpinner } from '../../components/feedback/LoadingSpinner';
import { useCurrency } from '../../context/CurrencyContext';

interface Props {
  materialKey: string | null;
  onClose: () => void;
  onTriggerFetchForCommodity?: (commodityKey: string) => void;
}

export const MappingDetailModal: React.FC<Props> = ({
  materialKey,
  onClose,
  onTriggerFetchForCommodity,
}) => {
  const { formatCurrency } = useCurrency();
  const [detail, setDetail] = useState<CommodityMappingDetailResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!materialKey) {
      setDetail(null);
      return;
    }
    const controller = new AbortController();
    setIsLoading(true);
    setError(null);
    commodityIntelService
      .getMappingDetail(materialKey, controller.signal)
      .then((res) => {
        setDetail(res);
      })
      .catch((err) => {
        if (err?.kind !== 'aborted') {
          setError(err?.message || 'Unable to load material mapping detail.');
        }
      })
      .finally(() => setIsLoading(false));

    return () => controller.abort();
  }, [materialKey]);

  useEffect(() => {
    if (!materialKey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [materialKey, onClose]);

  if (!materialKey) return null;

  const norm = detail?.normalized;
  const src = detail?.source;
  const chartData = (detail?.price_history || []).map((p) => ({
    date: p.observation_date,
    value: p.normalized_value,
    unit: p.normalized_unit,
  }));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Commodity mapping detail for ${materialKey}`}
      className="fixed inset-0 z-50 overflow-y-auto p-3 sm:p-4 bg-[#17232B]/55 flex items-center justify-center"
    >
      <div className="w-full max-w-5xl rounded-[8px] bg-white border border-[#CBD4DA] shadow-[0_16px_40px_-8px_rgba(23,35,43,0.22)] overflow-hidden my-auto">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E2E7EB] bg-[#F8FAFB]">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2 py-0.5 rounded-[4px] text-[11px] font-mono font-semibold bg-[#FEF3EC] text-[#B84F0B] border border-[#FCDDC8]">
                {materialKey}
              </span>
              {norm?.ranking && (
                <span className="px-2 py-0.5 rounded-[4px] text-[11px] font-medium bg-[#202B32] text-white">
                  Top Spend Rank #{norm.ranking}
                </span>
              )}
              <span className="px-2 py-0.5 rounded-[4px] text-[11px] font-medium bg-white border border-[#E2E7EB] text-[#55646E]">
                Source: {norm?.source_key || '—'}
              </span>
            </div>
            <h3 className="text-[15px] sm:text-[16px] font-semibold text-[#17232B] mt-1.5 m-0">
              {norm?.material_description || norm?.material_group_name || materialKey}
            </h3>
          </div>
          <button
            onClick={onClose}
            aria-label="Close mapping details"
            className="p-1.5 rounded-[6px] text-[#55646E] hover:text-[#17232B] hover:bg-white border border-transparent hover:border-[#CBD4DA] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="divide-y divide-[#E2E7EB]">
          {isLoading ? (
            <div className="p-8">
              <LoadingSpinner message="Loading normalized mapping, raw trace, and market series..." />
            </div>
          ) : error ? (
            <div className="p-5 text-xs text-[#B32828] bg-[#FDECEC]">{error}</div>
          ) : norm ? (
            <>
              {/* Unified 3-Column Metrics Strip */}
              <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#E2E7EB] bg-[#F8FAFB]">
                <div className="p-4">
                  <p className="text-[11px] font-medium text-[#55646E] m-0">
                    2020 Order Spend Value
                  </p>
                  <p className="text-[18px] font-semibold text-[#17232B] mt-1 mb-0 tabular-nums">
                    {norm.spend_amount !== null ? formatCurrency(norm.spend_amount, false) : 'Unavailable'}
                  </p>
                  <p className="text-[11px] text-[#55646E] mt-0.5 mb-0">
                    {norm.spend_pct !== null ? `${norm.spend_pct.toFixed(3)}% of Grand Total` : 'Unranked / Zero'}
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-[11px] font-medium text-[#55646E] m-0">
                    Supplier & Category Manager
                  </p>
                  <p className="text-[13px] font-semibold text-[#17232B] mt-1 mb-0 truncate">
                    {norm.supplier_name || 'Unknown'}
                  </p>
                  <p className="text-[11px] text-[#55646E] mt-0.5 mb-0">
                    ID: {norm.supplier_id || '—'} • Mgr: {norm.category_manager || 'Unassigned'}
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-[11px] font-medium text-[#55646E] m-0">
                    Mapped Market Benchmark
                  </p>
                  <p className="text-[13px] font-semibold text-[#17232B] mt-1 mb-0">
                    {norm.normalized_commodity_name || 'Unmapped'}
                  </p>
                  <p className="text-[11px] text-[#55646E] mt-0.5 mb-0 truncate">
                    Index Ref: {norm.index_reference || 'None'}
                  </p>
                </div>
              </div>

              {/* Material Composition & Source Columns */}
              <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#E2E7EB] text-xs">
                <div className="p-5 space-y-2.5">
                  <h4 className="font-semibold text-[#17232B] flex items-center gap-1.5 m-0">
                    <FileText className="w-3.5 h-3.5 text-[#F47721]" />
                    Material Composition & Notes
                  </h4>
                  <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                    <span className="text-[#55646E]">Material Group</span>
                    <span className="col-span-2 font-medium text-[#17232B]">
                      {norm.material_group_raw || '—'}
                    </span>
                    <span className="text-[#55646E]">Content</span>
                    <span className="col-span-2 text-[#17232B]">
                      {norm.material_content || '—'}
                    </span>
                    <span className="text-[#55646E]">Composition</span>
                    <span className="col-span-2 text-[#17232B]">
                      {norm.commodities_composition || '—'}
                    </span>
                    <span className="text-[#55646E]">Comments</span>
                    <span className="col-span-2 text-[#17232B]">
                      {norm.comments || 'None'}
                    </span>
                    <span className="text-[#55646E]">DQ Flags</span>
                    <span className="col-span-2 flex flex-wrap gap-1">
                      {norm.dq_flags.length > 0 ? (
                        norm.dq_flags.map((fl) => (
                          <span
                            key={fl}
                            className="px-1.5 py-0.5 rounded-[4px] bg-[#FEF3EC] text-[#B84F0B] font-mono text-[10px]"
                          >
                            {fl}
                          </span>
                        ))
                      ) : (
                        <span className="text-[#117A5A] font-medium">Clean / Top-Mapped</span>
                      )}
                    </span>
                  </div>
                </div>

                <div className="p-5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-semibold text-[#17232B] flex items-center gap-1.5 m-0">
                      <Globe className="w-3.5 h-3.5 text-[#2867E8]" />
                      External Source & Status
                    </h4>
                    {norm.commodity_series_key &&
                      ['world_bank', 'fred', 'anrpc', 'sunsirs'].includes(norm.source_key) &&
                      onTriggerFetchForCommodity && (
                        <button
                          onClick={() => onTriggerFetchForCommodity(norm.commodity_series_key!)}
                          className="crm-btn-primary py-1 px-2.5 text-[11px]"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Fetch Live Benchmark
                        </button>
                      )}
                  </div>
                  {src && (
                    <div className="space-y-1.5">
                      <p className="font-medium text-[#17232B] m-0">{src.source_name}</p>
                      <p className="text-[#55646E] m-0">
                        Status:{' '}
                        <span className="font-semibold text-[#17232B]">
                          {src.status_classification || src.last_status}
                        </span>{' '}
                        • Method:{' '}
                        <span className="font-mono text-[#17232B]">
                          {src.current_ingestion_method || src.access_mode}
                        </span>{' '}
                        • Imported:{' '}
                        <span className="font-mono font-semibold text-[#17232B]">
                          {(src.records_imported ?? 0).toLocaleString()}
                        </span>
                      </p>
                      <p className="text-[11px] text-[#55646E] m-0 font-mono">
                        Last success: {src.last_successful_sync_at ? src.last_successful_sync_at.slice(0, 16).replace('T', ' ') : 'Never'} • Last attempt:{' '}
                        {(src.last_attempted_sync_at || src.last_checked_at)
                          ? (src.last_attempted_sync_at || src.last_checked_at)!.slice(0, 16).replace('T', ' ')
                          : 'Never'}
                      </p>
                      {src.last_error && (
                        <p className="text-[11px] text-[#B32828] m-0 break-words">
                          <strong>Latest Error:</strong> {src.last_error}
                        </p>
                      )}
                      {src.base_url && (
                        <a
                          href={src.base_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#2867E8] hover:underline font-medium break-all"
                        >
                          {src.base_url}
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      )}
                      {src.notes && (
                        <p className="text-[11px] text-[#55646E] leading-snug bg-[#F8FAFB] p-2.5 rounded-[6px] border border-[#E2E7EB] m-0">
                          {src.notes.replace(/`/g, '')}
                        </p>
                      )}
                      {detail?.latest_retrieval && (
                        <p className="text-[11px] text-[#55646E] m-0">
                          Last run: <strong className="text-[#17232B]">{detail.latest_retrieval.status}</strong>{' '}
                          ({detail.latest_retrieval.records_fetched} obs,{' '}
                          {detail.latest_retrieval.date_range_actual || 'N/A'})
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Price History Chart for Mapped Benchmark */}
              <div className="p-5">
                <div className="flex items-center justify-between mb-2.5">
                  <h4 className="text-[13px] font-semibold text-[#17232B] flex items-center gap-1.5 m-0">
                    <TrendingUp className="w-3.5 h-3.5 text-[#16A77A]" />
                    Benchmark Price History ({norm.commodity_series_key || 'Unmapped'})
                  </h4>
                  {chartData.length > 0 && (
                    <span className="text-[11px] font-mono font-semibold text-[#117A5A] tabular-nums">
                      Latest: {chartData[chartData.length - 1].value.toLocaleString()}{' '}
                      {chartData[chartData.length - 1].unit} ({chartData[chartData.length - 1].date})
                    </span>
                  )}
                </div>
                {chartData.length > 0 ? (
                  <div className="h-36 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={chartData}>
                        <defs>
                          <linearGradient id="modalPriceGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#F47721" stopOpacity={0.14} />
                            <stop offset="95%" stopColor="#F47721" stopOpacity={0.0} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E7EB" vertical={false} />
                        <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#55646E' }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fontSize: 10, fill: '#55646E' }} axisLine={false} tickLine={false} domain={['auto', 'auto']} />
                        <Tooltip
                          contentStyle={{
                            borderRadius: '6px',
                            border: '1px solid #CBD4DA',
                            fontSize: '12px',
                            boxShadow: '0 8px 20px -4px rgba(23,35,43,0.12)',
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="value"
                          stroke="#F47721"
                          strokeWidth={2}
                          fill="url(#modalPriceGrad)"
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className="p-3 rounded-[6px] bg-[#F8FAFB] border border-[#E2E7EB] flex items-center gap-2 text-xs text-[#55646E]">
                    <AlertTriangle className="w-4 h-4 text-[#F47721] shrink-0" />
                    <span>
                      {norm.source_key === 'sunsirs'
                        ? src?.last_error ||
                          'SunSirs direct scraping is blocked by JS anti-bot / noindex protection (`ANTIBOT_CHALLENGE`). Provide licensed CSV exports in SUNSIRS_EXPORT_DIR, configure official API keys, or view separate World Bank alternative benchmarks.'
                        : norm.source_key === 'icis_ihs'
                        ? 'Commercial ICIS/IHS subscription credentials (ICIS_API_KEY) are required for live feed access.'
                        : 'No stored market observations yet for this material benchmark.'}
                    </span>
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
