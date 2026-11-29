import React, { useEffect, useState, useCallback } from 'react';
import {
  Play,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Clock,
  ShieldAlert,
  Activity,
} from 'lucide-react';
import {
  commodityIntelService,
  type CommoditySeriesCatalogItem,
  type RetrievalJob,
} from '../../services/commodity-intel-service';

interface Props {
  seriesCatalog: CommoditySeriesCatalogItem[];
  onJobCompleted?: () => void;
  presetCommodityKey?: string | null;
}

const stageBadgeColor = (status: string) => {
  const s = status.toLowerCase();
  if (s === 'completed' || s === 'active') {
    return 'bg-[#ECFDF5] text-[#16A77A] border-[#16A77A]/30';
  }
  if (s === 'running' || s === 'queued' || s === 'fetching' || s === 'validating' || s === 'saving') {
    return 'bg-[#EFF6FF] text-[#2867E8] border-[#2867E8]/30';
  }
  if (s === 'partial_success' || s === 'blocked' || s === 'requires_credentials') {
    return 'bg-[#FEF3EC] text-[#F47721] border-[#F47721]/30';
  }
  if (s === 'failed') {
    return 'bg-[#FEF2F2] text-[#D13939] border-[#D13939]/30';
  }
  return 'bg-[#F4F6F7] text-[#71808A] border-[#E5EAED]';
};

export const AgentRunnerPanel: React.FC<Props> = ({
  seriesCatalog,
  onJobCompleted,
  presetCommodityKey,
}) => {
  const [scope, setScope] = useState<'all_supported' | 'selected' | 'include_restricted'>('all_supported');
  const [selectedKeys, setSelectedKeys] = useState<string[]>([
    'wb_energy_index',
    'fred_wpu09120325',
    'anrpc_rss3',
  ]);
  const [frequency, setFrequency] = useState<'monthly' | 'weekly' | 'daily'>('monthly');
  const [dateFrom, setDateFrom] = useState<string>('2020-01-01');
  const [dateTo, setDateTo] = useState<string>('');
  const [jobs, setJobs] = useState<RetrievalJob[]>([]);
  const [activeJob, setActiveJob] = useState<RetrievalJob | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [showTrace, setShowTrace] = useState(true);

  const loadJobs = useCallback(async () => {
    try {
      const res = await commodityIntelService.getAgentJobs(12);
      setJobs(res.jobs || []);
      if (res.jobs && res.jobs.length > 0) {
        setActiveJob((prev) => {
          if (!prev) return res.jobs[0];
          const updated = res.jobs.find((j) => j.job_id === prev.job_id);
          return updated || res.jobs[0];
        });
      }
    } catch {
      // Non-fatal UI refresh failure
    }
  }, []);

  useEffect(() => {
    loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    if (presetCommodityKey) {
      setScope('selected');
      setSelectedKeys([presetCommodityKey]);
    }
  }, [presetCommodityKey]);

  // Poll active running/queued job cleanly
  useEffect(() => {
    if (!activeJob || !['queued', 'running'].includes(activeJob.status)) return;
    const timer = window.setInterval(async () => {
      try {
        const latest = await commodityIntelService.getAgentJobDetail(activeJob.job_id);
        setActiveJob(latest);
        if (!['queued', 'running'].includes(latest.status)) {
          loadJobs();
          onJobCompleted?.();
        }
      } catch {
        // Retry next tick
      }
    }, 1200);
    return () => window.clearInterval(timer);
  }, [activeJob, loadJobs, onJobCompleted]);

  const toggleCommodity = (key: string) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleRunAgent = async () => {
    setRunError(null);
    if (scope === 'selected' && selectedKeys.length === 0) {
      setRunError('Select at least one commodity series before launching the agent.');
      return;
    }
    setIsSubmitting(true);
    try {
      const job = await commodityIntelService.runAgent({
        scope,
        commodity_keys: scope === 'selected' ? selectedKeys : undefined,
        include_non_automated: scope === 'include_restricted',
        frequency,
        date_from: dateFrom || null,
        date_to: dateTo || null,
      });
      setActiveJob(job);
      setJobs((prev) => [job, ...prev.filter((j) => j.job_id !== job.job_id)]);
    } catch (err: any) {
      setRunError(err?.message || 'Failed to launch Commodity Intelligence Agent.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const pctProgress =
    activeJob && activeJob.total_items > 0
      ? Math.round((activeJob.completed_items / activeJob.total_items) * 100)
      : activeJob?.status === 'completed'
      ? 100
      : 0;

  return (
    <div className="space-y-5">
      {/* Control Card */}
      <div className="p-5 rounded-[14px] bg-white border border-[#E5EAED] shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="text-sm font-extrabold text-[#17232B] flex items-center gap-2">
              <Activity className="w-4 h-4 text-[#F47721]" />
              LangGraph Commodity Intelligence Agent Runner
            </h3>
            <p className="text-xs text-[#71808A] mt-0.5">
              Reads normalized ECCO mappings, selects official external adapters (World Bank, FRED, ANRPC), validates unit/date provenance, deduplicates into PostgreSQL, and syncs the RAG Knowledge Base.
            </p>
          </div>
          <button
            onClick={handleRunAgent}
            disabled={isSubmitting || (activeJob !== null && ['queued', 'running'].includes(activeJob.status))}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-[10px] text-xs font-extrabold text-white bg-[#F47721] hover:bg-[#db6516] disabled:opacity-50 shadow-xs transition-all cursor-pointer"
          >
            {isSubmitting || (activeJob && ['queued', 'running'].includes(activeJob.status)) ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            Run Commodity Agent
          </button>
        </div>

        {/* Configuration Row */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-2 border-t border-[#E5EAED]">
          <div>
            <label className="block text-[11px] font-bold text-[#71808A] uppercase mb-1">
              Execution Scope
            </label>
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value as any)}
              className="w-full px-3 py-2 rounded-[10px] border border-[#E5EAED] bg-[#F8FAFB] text-xs font-semibold text-[#17232B]"
            >
              <option value="all_supported">All Automated Feeds (13 Benchmarks)</option>
              <option value="selected">Selected Commodity Benchmarks</option>
              <option value="include_restricted">All + Audit Blocked/Restricted Sources</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#71808A] uppercase mb-1">
              Frequency Mode
            </label>
            <select
              value={frequency}
              onChange={(e) => setFrequency(e.target.value as any)}
              className="w-full px-3 py-2 rounded-[10px] border border-[#E5EAED] bg-[#F8FAFB] text-xs font-semibold text-[#17232B]"
            >
              <option value="monthly">Monthly (World Bank, FRED, ANRPC Avg)</option>
              <option value="daily">Daily (ANRPC Native; Monthly kept for WB/FRED)</option>
              <option value="weekly">Weekly (ANRPC Weekly Avg; Monthly for WB/FRED)</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#71808A] uppercase mb-1">
              Date From
            </label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full px-3 py-2 rounded-[10px] border border-[#E5EAED] bg-[#F8FAFB] text-xs font-mono text-[#17232B]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-[#71808A] uppercase mb-1">
              Date To (Optional)
            </label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full px-3 py-2 rounded-[10px] border border-[#E5EAED] bg-[#F8FAFB] text-xs font-mono text-[#17232B]"
            />
          </div>
        </div>

        {/* Multi-Select Benchmark Pills when scope === 'selected' */}
        {scope === 'selected' && (
          <div className="p-3.5 rounded-[12px] bg-[#F8FAFB] border border-[#E5EAED] space-y-2">
            <p className="text-[11px] font-bold text-[#71808A] uppercase">
              Choose Benchmarks to Retrieve ({selectedKeys.length} selected)
            </p>
            <div className="flex flex-wrap gap-1.5">
              {seriesCatalog.map((item) => {
                const active = selectedKeys.includes(item.commodity_key);
                return (
                  <button
                    key={item.commodity_key}
                    onClick={() => toggleCommodity(item.commodity_key)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#202B32] text-white border-[#202B32]'
                        : item.is_automated
                        ? 'bg-white text-[#17232B] border-[#E5EAED] hover:border-[#F47721]'
                        : 'bg-[#FEF3EC] text-[#71808A] border-[#F47721]/30'
                    }`}
                  >
                    {item.commodity_name}
                    {!item.is_automated && ' (Restricted)'}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <p className="text-[11px] text-[#71808A]">
          <strong>Strict Data Integrity:</strong> Monthly official feeds (World Bank Pink Sheet, FRED) never interpolate synthetic daily numbers when Daily/Weekly mode is chosen. Restricted domains (SunSirs anti-bot/noindex, ICIS/IHS subscription feeds) report explicit blocker metadata without fabricated values.
        </p>

        {runError && (
          <div className="p-3 rounded-[10px] bg-[#FEF2F2] border border-[#D13939]/30 text-xs text-[#D13939] flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{runError}</span>
          </div>
        )}
      </div>

      {/* Live / Selected Job Monitor */}
      {activeJob && (
        <div className="p-5 rounded-[14px] bg-white border border-[#E5EAED] shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono font-bold text-[#17232B]">
                  Job {activeJob.job_id.slice(0, 8)}
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${stageBadgeColor(
                    activeJob.status
                  )}`}
                >
                  {activeJob.status} • {activeJob.current_stage}
                </span>
                <span className="text-xs text-[#71808A]">
                  {activeJob.frequency.toUpperCase()} | {activeJob.completed_items}/{activeJob.total_items} items
                </span>
              </div>
              <p className="text-xs text-[#71808A] mt-1">
                Fetched: <strong className="text-[#17232B]">{activeJob.records_fetched}</strong> • Inserted:{' '}
                <strong className="text-[#16A77A]">{activeJob.records_inserted}</strong> • Updated:{' '}
                <strong className="text-[#2867E8]">{activeJob.records_updated}</strong> • Skipped Duplicates:{' '}
                <strong className="text-[#17232B]">{activeJob.records_skipped}</strong>
              </p>
            </div>
            <button
              onClick={() => setShowTrace((v) => !v)}
              className="text-xs font-bold text-[#2867E8] hover:underline cursor-pointer"
            >
              {showTrace ? 'Hide LangGraph Execution Trace' : 'Show LangGraph Trace'}
            </button>
          </div>

          {/* Progress bar */}
          <div className="w-full h-2 rounded-full bg-[#F4F6F7] overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                activeJob.status === 'failed'
                  ? 'bg-[#D13939]'
                  : activeJob.status === 'partial_success'
                  ? 'bg-[#F47721]'
                  : 'bg-[#16A77A]'
              }`}
              style={{ width: `${Math.max(pctProgress, activeJob.status === 'queued' ? 8 : 0)}%` }}
            />
          </div>

          {/* Per-Commodity Status Grid */}
          {activeJob.items.length > 0 && (
            <div className="overflow-x-auto border border-[#E5EAED] rounded-[12px]">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F8FAFB] border-b border-[#E5EAED] text-[11px] font-bold text-[#71808A] uppercase">
                  <tr>
                    <th className="px-3.5 py-2.5">Commodity</th>
                    <th className="px-3.5 py-2.5">Source</th>
                    <th className="px-3.5 py-2.5">Status / Stage</th>
                    <th className="px-3.5 py-2.5 text-right">Fetched</th>
                    <th className="px-3.5 py-2.5 text-right">Inserted</th>
                    <th className="px-3.5 py-2.5 text-right">Skipped</th>
                    <th className="px-3.5 py-2.5">Window / Provenance Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAED]">
                  {activeJob.items.map((it) => (
                    <tr key={it.item_id} className="hover:bg-[#F8FAFB]">
                      <td className="px-3.5 py-2 font-semibold text-[#17232B]">
                        {it.commodity_name}
                      </td>
                      <td className="px-3.5 py-2 font-mono text-[#71808A]">{it.source_key}</td>
                      <td className="px-3.5 py-2">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${stageBadgeColor(
                            it.status
                          )}`}
                        >
                          {it.status === 'completed' ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : it.status === 'blocked' ? (
                            <ShieldAlert className="w-3 h-3" />
                          ) : it.status === 'failed' ? (
                            <XCircle className="w-3 h-3" />
                          ) : (
                            <Clock className="w-3 h-3" />
                          )}
                          {it.stage}
                        </span>
                      </td>
                      <td className="px-3.5 py-2 text-right font-mono">{it.records_fetched}</td>
                      <td className="px-3.5 py-2 text-right font-mono font-bold text-[#16A77A]">
                        {it.records_inserted}
                      </td>
                      <td className="px-3.5 py-2 text-right font-mono text-[#71808A]">
                        {it.records_skipped}
                      </td>
                      <td className="px-3.5 py-2 text-[#71808A] max-w-sm">
                        <div className="truncate" title={it.error_detail || it.date_range_actual || ''}>
                          {it.date_range_actual ? `${it.date_range_actual} ` : ''}
                          {it.error_detail ? `• ${it.error_detail}` : ''}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* LangGraph Step Logs */}
          {showTrace && activeJob.agent_trace?.length > 0 && (
            <div className="bg-[#17232B] text-[#E5EAED] rounded-[12px] p-3.5 max-h-52 overflow-y-auto space-y-1 text-[11px] font-mono">
              {activeJob.agent_trace.map((ev, i) => (
                <div key={i} className="flex gap-2">
                  <span className="text-[#71808A] shrink-0">{ev.timestamp.slice(11, 19)}</span>
                  <span className="text-[#F47721] shrink-0">[{ev.node}]</span>
                  <span>{ev.message}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Historical Job Runs */}
      {jobs.length > 0 && (
        <div className="p-5 rounded-[14px] bg-white border border-[#E5EAED] shadow-xs space-y-3">
          <h4 className="text-xs font-extrabold text-[#17232B] uppercase tracking-wider">
            Recent Agent Retrieval Runs ({jobs.length})
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {jobs.slice(0, 6).map((j) => (
              <button
                key={j.job_id}
                onClick={() => setActiveJob(j)}
                className={`text-left p-3 rounded-[10px] border transition-all cursor-pointer ${
                  activeJob?.job_id === j.job_id
                    ? 'border-[#F47721] bg-[#FEF3EC]/40'
                    : 'border-[#E5EAED] bg-[#F8FAFB] hover:bg-white'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] font-bold text-[#17232B]">
                    {j.job_id.slice(0, 8)} • {j.frequency}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${stageBadgeColor(
                      j.status
                    )}`}
                  >
                    {j.status}
                  </span>
                </div>
                <p className="text-[11px] text-[#71808A] mt-1">
                  {j.completed_items}/{j.total_items} items • +{j.records_inserted} new / {j.records_skipped} dupes
                </p>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
