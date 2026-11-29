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

  if (!materialKey) return null;

  const norm = detail?.normalized;
  const src = detail?.source;
  const chartData = (detail?.price_history || []).map((p) => ({
    date: p.observation_date,
    value: p.normalized_value,
    unit: p.normalized_unit,
  }));

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto p-3 sm:p-4 bg-[#202B32]/55 backdrop-blur-xs flex items-center justify-center">
      <div className="w-full max-w-5xl rounded-[16px] bg-white border border-[#E5EAED] shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-[#E5EAED] bg-[#F8FAFB]">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-[#FEF3EC] text-[#F47721] border border-[#F47721]/25">
                {materialKey}
              </span>
              {norm?.ranking && (
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#202B32] text-white">
                  Top Spend Rank #{norm.ranking}
                </span>
              )}
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-white border border-[#E5EAED] text-[#71808A]">
                Source: {norm?.source_key || '—'}
              </span>
            </div>
            <h3 className="text-sm sm:text-base font-extrabold text-[#17232B] mt-1">
              {norm?.material_description || norm?.material_group_name || materialKey}
            </h3>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-[10px] text-[#71808A] hover:text-[#17232B] hover:bg-white border border-transparent hover:border-[#E5EAED] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-3.5">
          {isLoading ? (
            <LoadingSpinner message="Loading normalized mapping, raw CSV trace, and market series..." />
          ) : error ? (
            <div className="p-4 rounded-[12px] bg-[#FEF2F2] border border-[#D13939]/30 text-sm text-[#D13939]">
              {error}
            </div>
          ) : norm ? (
            <>
              {/* Key Metrics & Normalized Fields */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="p-3 rounded-[12px] bg-[#F8FAFB] border border-[#E5EAED]">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#71808A]">
                    2020 Order Spend Value
                  </p>
                  <p className="text-lg font-extrabold text-[#17232B] mt-0.5">
                    {norm.spend_amount !== null ? formatCurrency(norm.spend_amount, false) : 'Unavailable'}
                  </p>
                  <p className="text-[11px] text-[#71808A]">
                    {norm.spend_pct !== null ? `${norm.spend_pct.toFixed(3)}% of Grand Total` : 'Unranked / Zero'}
                  </p>
                </div>
                <div className="p-3 rounded-[12px] bg-[#F8FAFB] border border-[#E5EAED]">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#71808A]">
                    Supplier & Category Manager
                  </p>
                  <p className="text-xs font-bold text-[#17232B] mt-1 truncate">
                    {norm.supplier_name || 'Unknown'}
                  </p>
                  <p className="text-[11px] text-[#71808A] mt-0.5">
                    ID: {norm.supplier_id || '—'} • Mgr: {norm.category_manager || 'Unassigned'}
                  </p>
                </div>
                <div className="p-3 rounded-[12px] bg-[#F8FAFB] border border-[#E5EAED]">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-[#71808A]">
                    Mapped Market Benchmark
                  </p>
                  <p className="text-xs font-bold text-[#17232B] mt-1">
                    {norm.normalized_commodity_name || 'Unmapped'}
                  </p>
                  <p className="text-[11px] text-[#71808A] mt-0.5 truncate">
                    Index Ref: {norm.index_reference || 'None'}
                  </p>
                </div>
              </div>

              {/* Material Composition & Governance Details */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className="p-3.5 rounded-[12px] border border-[#E5EAED] space-y-1.5 text-xs">
                  <h4 className="font-extrabold text-[#17232B] flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-[#F47721]" />
                    Material Composition & Sheet Notes
                  </h4>
                  <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                    <span className="text-[#71808A]">Material Group</span>
                    <span className="col-span-2 font-semibold text-[#17232B]">
                      {norm.material_group_raw || '—'}
                    </span>
                    <span className="text-[#71808A]">Content</span>
                    <span className="col-span-2 text-[#17232B]">
                      {norm.material_content || '—'}
                    </span>
                    <span className="text-[#71808A]">Composition</span>
                    <span className="col-span-2 text-[#17232B]">
                      {norm.commodities_composition || '—'}
                    </span>
                    <span className="text-[#71808A]">Comments</span>
                    <span className="col-span-2 text-[#17232B]">
                      {norm.comments || 'None'}
                    </span>
                    <span className="text-[#71808A]">DQ Flags</span>
                    <span className="col-span-2 flex flex-wrap gap-1">
                      {norm.dq_flags.length > 0 ? (
                        norm.dq_flags.map((fl) => (
                          <span
                            key={fl}
                            className="px-2 py-0.5 rounded bg-[#FEF3EC] text-[#F47721] font-mono text-[10px]"
                          >
                            {fl}
                          </span>
                        ))
                      ) : (
                        <span className="text-[#16A77A] font-semibold">Clean / Top-Mapped</span>
                      )}
                    </span>
                  </div>
                </div>

                <div className="p-3.5 rounded-[12px] border border-[#E5EAED] space-y-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <h4 className="font-extrabold text-[#17232B] flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-[#2867E8]" />
                      External Source & Retrieval Status
                    </h4>
                    {norm.commodity_series_key &&
                      ['world_bank', 'fred', 'anrpc'].includes(norm.source_key) &&
                      onTriggerFetchForCommodity && (
                        <button
                          onClick={() => onTriggerFetchForCommodity(norm.commodity_series_key!)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] text-[11px] font-bold bg-[#F47721] text-white hover:bg-[#d96516] cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Fetch Live Benchmark
                        </button>
                      )}
                  </div>
                  {src && (
                    <div className="space-y-1 pt-0.5">
                      <p className="font-semibold text-[#17232B]">{src.source_name}</p>
                      <p className="text-[#71808A]">
                        Access: <span className="font-mono text-[#17232B]">{src.access_mode}</span> • Status:{' '}
                        <span className="font-bold text-[#17232B]">{src.last_status}</span>
                      </p>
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
                        <p className="text-[11px] text-[#71808A] leading-snug bg-[#F8FAFB] p-2 rounded-[8px] border border-[#E5EAED]">
                          {src.notes.replace(/`/g, '')}
                        </p>
                      )}
                      {detail?.latest_retrieval && (
                        <p className="text-[11px] text-[#71808A]">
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
              <div className="p-3.5 rounded-[12px] border border-[#E5EAED]">
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-extrabold text-[#17232B] flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-[#16A77A]" />
                    Benchmark Price History ({norm.commodity_series_key || 'Unmapped'})
                  </h4>
                  {chartData.length > 0 && (
                    <span className="text-[11px] font-mono font-bold text-[#16A77A]">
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
                            <stop offset="5%" stopColor="#F47721" stopOpacity={0.25} />
                            <stop offset="95%" stopColor="#F47721" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" />
                        <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#71808A' }} />
                        <YAxis tick={{ fontSize: 10, fill: '#71808A' }} domain={['auto', 'auto']} />
                        <Tooltip
                          contentStyle={{
                            borderRadius: '10px',
                            border: '1px solid #E5EAED',
                            fontSize: '12px',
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
                  <div className="p-3 rounded-[10px] bg-[#F8FAFB] border border-[#E5EAED] flex items-center gap-2 text-xs text-[#71808A]">
                    <AlertTriangle className="w-4 h-4 text-[#F47721] shrink-0" />
                    <span>
                      {norm.source_key === 'sunsirs'
                        ? 'SunSirs source is blocked by anti-bot / noindex protection (no automated scrape).'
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
