import React, { useEffect, useState, useCallback } from 'react';
import {
  TrendingUp,
  Download,
  ExternalLink,
  BarChart3,
} from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Legend,
} from 'recharts';
import {
  commodityIntelService,
  type CommodityPriceSummary,
  type CommodityPricesResponse,
} from '../../services/commodity-intel-service';
import { LoadingSpinner } from '../../components/feedback/LoadingSpinner';
import { EmptyState } from '../../components/feedback/EmptyState';

interface Props {
  refreshToken: number;
}

const LINE_COLORS = [
  '#F47721',
  '#2867E8',
  '#16A77A',
  '#7C3AED',
  '#D13939',
  '#0891B2',
];

export const MarketPriceDashboard: React.FC<Props> = ({ refreshToken }) => {
  const [summaries, setSummaries] = useState<CommodityPriceSummary[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([
    'wb_energy_index',
    'fred_wpu09120325',
    'wb_cotton_a_index',
    'wb_rubber_tsr20',
  ]);
  const [frequency, setFrequency] = useState<string>('monthly');
  const [scaleMode, setScaleMode] = useState<'rebased' | 'actual'>('rebased');
  const [dateRangePreset, setDateRangePreset] = useState<'all' | '24m' | '12m'>('all');
  const [priceData, setPriceData] = useState<CommodityPricesResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const loadSummaries = useCallback(async () => {
    try {
      const res = await commodityIntelService.getPricesSummary();
      setSummaries(res.summaries || []);
    } catch {
      // Handled gracefully if empty
    }
  }, []);

  const loadSeries = useCallback(async () => {
    setIsLoading(true);
    try {
      let dateFrom: string | undefined = undefined;
      if (dateRangePreset === '24m') dateFrom = '2024-10-01';
      if (dateRangePreset === '12m') dateFrom = '2025-10-01';

      const res = await commodityIntelService.getPrices({
        commodity_keys: selectedKeys.length > 0 ? selectedKeys.join(',') : undefined,
        frequency,
        date_from: dateFrom,
      });
      setPriceData(res);
    } catch {
      setPriceData(null);
    } finally {
      setIsLoading(false);
    }
  }, [selectedKeys, frequency, dateRangePreset]);

  useEffect(() => {
    loadSummaries();
  }, [loadSummaries, refreshToken]);

  useEffect(() => {
    loadSeries();
  }, [loadSeries, refreshToken]);

  // Deduplicate available commodities across stored summaries for clean toggle pills
  const uniqueSeriesOptions = Array.from(
    new Map(
      summaries
        .filter((s) => s.frequency === frequency || !summaries.some((x) => x.commodity_key === s.commodity_key && x.frequency === frequency))
        .map((s) => [s.commodity_key, s])
    ).values()
  );

  const toggleSeries = (key: string) => {
    setSelectedKeys((prev) => {
      if (prev.includes(key)) {
        return prev.length > 1 ? prev.filter((k) => k !== key) : prev;
      }
      return prev.length < 6 ? [...prev, key] : [...prev.slice(1), key];
    });
  };

  const exportUrl = commodityIntelService.getExportCsvUrl({
    commodity_keys: selectedKeys.join(','),
    frequency,
  });

  return (
    <div className="space-y-5">
      {/* Chart Controls & Multi-Commodity Comparison */}
      <div className="crm-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-[14px] font-semibold text-[#17232B] flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#F47721]" />
              External Commodity Market Trends & Cross-Benchmark Comparison
            </h3>
            <p className="text-[12px] text-[#71808A] mt-0.5">
              Compare up to 6 external commodities using Base-100 rebased index (% change from window start) or exact reported units.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={frequency}
              onChange={(e) => setFrequency(e.target.value)}
              className="crm-input px-3 py-1.5 text-[12px] font-medium"
            >
              <option value="monthly">Monthly Series</option>
              <option value="daily">Daily Series (ANRPC)</option>
              <option value="weekly">Weekly Averages (ANRPC)</option>
            </select>
            <select
              value={dateRangePreset}
              onChange={(e) => setDateRangePreset(e.target.value as any)}
              className="crm-input px-3 py-1.5 text-[12px] font-medium"
            >
              <option value="all">Full Window (2020–2026)</option>
              <option value="24m">Recent 24 Months</option>
              <option value="12m">Last 12 Months</option>
            </select>
            <div className="inline-flex rounded-[8px] border border-[#E5EAED] p-0.5 bg-[#F4F6F7]">
              <button
                onClick={() => setScaleMode('rebased')}
                className={`px-2.5 py-1 rounded-[6px] text-[12px] font-medium cursor-pointer transition-all ${
                  scaleMode === 'rebased' ? 'bg-white text-[#17232B] shadow-xs' : 'text-[#71808A]'
                }`}
              >
                Index (Base=100)
              </button>
              <button
                onClick={() => setScaleMode('actual')}
                className={`px-2.5 py-1 rounded-[6px] text-[12px] font-medium cursor-pointer transition-all ${
                  scaleMode === 'actual' ? 'bg-white text-[#17232B] shadow-xs' : 'text-[#71808A]'
                }`}
              >
                Actual Units
              </button>
            </div>
            <a
              href={exportUrl}
              target="_blank"
              rel="noreferrer"
              className="crm-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </a>
          </div>
        </div>

        {/* Commodity Selector Pills */}
        {uniqueSeriesOptions.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {uniqueSeriesOptions.map((s) => {
              const idx = selectedKeys.indexOf(s.commodity_key);
              const active = idx >= 0;
              return (
                <button
                  key={s.commodity_key}
                  onClick={() => toggleSeries(s.commodity_key)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium border transition-all cursor-pointer ${
                    active
                      ? 'bg-[#202B32] text-white border-[#202B32]'
                      : 'bg-white text-[#71808A] border-[#E5EAED] hover:border-[#D5DDE1] hover:text-[#17232B]'
                  }`}
                >
                  {active && (
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: LINE_COLORS[idx % LINE_COLORS.length] }}
                    />
                  )}
                  {s.commodity_name}
                </button>
              );
            })}
          </div>
        )}

        {/* Main Recharts Time-Series Visualization */}
        {isLoading ? (
          <LoadingSpinner message="Loading normalized market benchmark series..." />
        ) : !priceData || priceData.timeline.length === 0 ? (
          <EmptyState
            title="No price observations in selected window"
            description="Run the Commodity Intelligence Agent or switch frequency/commodities to view retrieved historical pricing."
          />
        ) : (
          <div className="h-80 w-full pt-2">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={priceData.timeline}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#8C9BA5' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#8C9BA5' }} axisLine={false} tickLine={false} domain={['auto', 'auto']} />
                <Tooltip
                  contentStyle={{
                    borderRadius: '10px',
                    border: '1px solid #E5EAED',
                    fontSize: '12px',
                    boxShadow: '0 10px 25px -5px rgba(23,35,43,0.08)',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                {priceData.series_meta.map((sm, idx) => (
                  <Line
                    key={sm.series_id}
                    type="monotone"
                    dataKey={
                      scaleMode === 'rebased'
                        ? `${sm.commodity_key}__idx`
                        : sm.commodity_key
                    }
                    name={
                      scaleMode === 'rebased'
                        ? `${sm.commodity_name} (Base=100)`
                        : `${sm.commodity_name} (${sm.unit})`
                    }
                    stroke={LINE_COLORS[idx % LINE_COLORS.length]}
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Benchmark KPI & Volatility Summary Table */}
      <div className="crm-card p-5 space-y-3">
        <h4 className="text-[13px] font-semibold text-[#17232B] flex items-center gap-1.5">
          <BarChart3 className="w-4 h-4 text-[#F47721]" />
          Retrieved Commodity Market Benchmarks & Volatility Audit
        </h4>
        {summaries.length === 0 ? (
          <p className="text-[12px] text-[#71808A]">
            No commodity benchmarks synced yet. Use the Agent Runner tab to fetch live feeds.
          </p>
        ) : (
          <div className="overflow-x-auto border border-[#E5EAED] rounded-[10px]">
            <table className="w-full text-[12px] text-left">
              <thead className="bg-[#F8FAFB] border-b border-[#E5EAED] text-[11px] font-medium text-[#71808A]">
                <tr>
                  <th className="px-3.5 py-2.5">Commodity Benchmark</th>
                  <th className="px-3.5 py-2.5">Source / Freq</th>
                  <th className="px-3.5 py-2.5 text-right">Latest Value</th>
                  <th className="px-3.5 py-2.5">Obs Date</th>
                  <th className="px-3.5 py-2.5 text-right">MoM / Prev</th>
                  <th className="px-3.5 py-2.5 text-right">YoY %</th>
                  <th className="px-3.5 py-2.5 text-right">Volatility (CV)</th>
                  <th className="px-3.5 py-2.5 text-right">Window Min–Max</th>
                  <th className="px-3.5 py-2.5 text-right">Obs</th>
                  <th className="px-3.5 py-2.5">Link</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAED]">
                {summaries.map((s) => (
                  <tr key={`${s.commodity_key}-${s.frequency}`} className="hover:bg-[#F8FAFB] transition-colors">
                    <td className="px-3.5 py-2.5">
                      <p className="font-medium text-[#17232B]">{s.commodity_name}</p>
                      <p className="text-[10px] font-mono text-[#71808A]">{s.series_code}</p>
                    </td>
                    <td className="px-3.5 py-2.5 font-mono text-[#71808A]">
                      {s.source_key} • {s.frequency}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono font-semibold text-[#17232B] tabular-nums">
                      {s.latest_value.toLocaleString(undefined, { maximumFractionDigits: 3 })}{' '}
                      <span className="text-[10px] font-normal text-[#71808A]">{s.unit}</span>
                    </td>
                    <td className="px-3.5 py-2.5 font-mono text-[#71808A] tabular-nums">{s.latest_date}</td>
                    <td
                      className={`px-3.5 py-2.5 text-right font-mono font-semibold tabular-nums ${
                        s.mom_change_pct === null
                          ? 'text-[#71808A]'
                          : s.mom_change_pct >= 0
                          ? 'text-[#16A77A]'
                          : 'text-[#D13939]'
                      }`}
                    >
                      {s.mom_change_pct !== null ? `${s.mom_change_pct > 0 ? '+' : ''}${s.mom_change_pct}%` : '—'}
                    </td>
                    <td
                      className={`px-3.5 py-2.5 text-right font-mono font-semibold tabular-nums ${
                        s.yoy_change_pct === null
                          ? 'text-[#71808A]'
                          : s.yoy_change_pct >= 0
                          ? 'text-[#16A77A]'
                          : 'text-[#D13939]'
                      }`}
                    >
                      {s.yoy_change_pct !== null ? `${s.yoy_change_pct > 0 ? '+' : ''}${s.yoy_change_pct}%` : '—'}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono font-medium text-[#17232B] tabular-nums">
                      {s.volatility_cv_pct}%
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono text-[#71808A] tabular-nums">
                      {s.period_min.toLocaleString(undefined, { maximumFractionDigits: 2 })} –{' '}
                      {s.period_max.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">{s.observations_count}</td>
                    <td className="px-3.5 py-2.5">
                      <a
                        href={s.source_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[#2867E8] hover:underline font-medium"
                      >
                        Source
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
