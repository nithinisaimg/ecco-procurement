import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  Download,
  GitBranch,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  AlertTriangle,
} from 'lucide-react';
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
  Cell,
} from 'recharts';

import {
  mlopsForecastService,
  type DriftReportRow,
  type EvaluateTaskResponse,
  type ForecastingCatalogResponse,
  type ForecastingEdaResponse,
  type MlopsRegistryResponse,
  type OptionalModelStatus,
  type PreprocessingInspectResponse,
  type PreprocessingPreviewResponse,
  type RetrainingJobRow,
  type RetrainScheduleRow,
} from '../../services/mlops-forecast-service';
import { LoadingSpinner } from '../../components/feedback/LoadingSpinner';
import { ErrorBanner } from '../../components/feedback/ErrorBanner';
import type { ApiError } from '../../types/api';

export type WorkspaceSubTab = 'workbench' | 'eda' | 'explainability' | 'mlops';

interface Props {
  activeTab: WorkspaceSubTab;
  externalTaskName?: string;
  externalEntityKey?: string;
  externalEvalData?: EvaluateTaskResponse | null;
  externalSelectedModel?: string;
  hideSelector?: boolean;
}

const fmtVal = (v: number | null | undefined, digits = 2) => {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  const num = Number(v);
  if (Math.abs(num) >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (Math.abs(num) >= 10_000) return `${(num / 1_000).toFixed(1)}k`;
  return num.toLocaleString(undefined, { maximumFractionDigits: digits });
};

const fmtPct = (v: number | null | undefined) =>
  v !== null && v !== undefined && Number.isFinite(Number(v)) ? `${Number(v).toFixed(2)}%` : '—';

export const ForecastingMlopsWorkspace: React.FC<Props> = ({
  activeTab,
  externalTaskName,
  externalEntityKey,
  externalEvalData,
  externalSelectedModel,
  hideSelector = false,
}) => {
  const [catalog, setCatalog] = useState<ForecastingCatalogResponse | null>(null);
  const [internalTaskName, setTaskName] = useState<string>('demand_qty');
  const [internalEntityKey, setEntityKey] = useState<string>('portfolio');
  const taskName = externalTaskName || internalTaskName;
  const entityKey = externalEntityKey || internalEntityKey;

  const [evalData, setEvalData] = useState<EvaluateTaskResponse | null>(null);
  const [edaData, setEdaData] = useState<ForecastingEdaResponse | null>(null);
  const [registryData, setRegistryData] = useState<MlopsRegistryResponse | null>(null);
  const [driftData, setDriftData] = useState<DriftReportRow[]>([]);
  const [retrainJobs, setRetrainJobs] = useState<RetrainingJobRow[]>([]);
  const [preprocessingInspect, setPreprocessingInspect] = useState<PreprocessingInspectResponse | null>(null);
  const [preprocessingPreview, setPreprocessingPreview] = useState<PreprocessingPreviewResponse | null>(null);
  const [clipOutliers, setClipOutliers] = useState<boolean>(false);
  const [missingStrategy, setMissingStrategy] = useState<'keep_zero' | 'forward_fill' | 'rolling_median_3'>('keep_zero');
  const [optionalModels, setOptionalModels] = useState<OptionalModelStatus[]>([]);
  const [schedules, setSchedules] = useState<RetrainScheduleRow[]>([]);
  const [schedInterval, setSchedInterval] = useState<number>(1440);
  const [schedEnabled, setSchedEnabled] = useState<boolean>(false);
  const [gateBlockedRunId, setGateBlockedRunId] = useState<{ runId: string; reason: string } | null>(null);

  const [selectedModel, setSelectedModel] = useState<string>('auto');
  const [horizonMonths, setHorizonMonths] = useState<number>(12);
  const [loading, setLoading] = useState<boolean>(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    mlopsForecastService
      .getCatalog(controller.signal)
      .then((res) => setCatalog(res))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const entityOptions = useMemo(() => {
    if (!catalog) return [];
    return taskName === 'commodity_price' ? catalog.entities.commodity_price : catalog.entities.procurement;
  }, [catalog, taskName]);

  const handleTaskSwitch = (nextTask: string) => {
    setTaskName(nextTask);
    if (nextTask === 'commodity_price') {
      const firstComm = catalog?.entities.commodity_price?.[0]?.entity_key ?? 'CMD01';
      setEntityKey(firstComm);
    } else if (entityKey.startsWith('CMD') || entityKey.startsWith('wb_') || entityKey.startsWith('fred_') || entityKey.startsWith('anrpc_')) {
      setEntityKey('portfolio');
    }
  };

  const loadWorkspaceData = useCallback(
    async (forceRefresh = false, signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        if (activeTab === 'eda') {
          const [eda, prepInspect] = await Promise.all([
            mlopsForecastService.getEda(taskName, entityKey, signal),
            mlopsForecastService.inspectPreprocessing(taskName, entityKey, signal).catch(() => null),
          ]);
          setEdaData(eda);
          setPreprocessingInspect(prepInspect);
          setPreprocessingPreview(null);
        } else if (activeTab === 'mlops') {
          const [reg, dr, jobs, schedRes] = await Promise.all([
            mlopsForecastService.getRegistry(taskName, undefined, signal),
            mlopsForecastService.getDrift(taskName, undefined, signal),
            mlopsForecastService.getRetrainJobs(signal),
            mlopsForecastService.getSchedules(taskName, undefined, signal).catch(() => ({ schedules: [] })),
          ]);
          setRegistryData(reg);
          setDriftData(dr.reports || []);
          setRetrainJobs(jobs.jobs || []);
          const schedList = schedRes.schedules || [];
          setSchedules(schedList);
          const matchSched = schedList.find((s) => s.task_name === taskName && s.entity_key === entityKey);
          if (matchSched) {
            setSchedInterval(matchSched.interval_minutes);
            setSchedEnabled(matchSched.enabled);
          }
        } else {
          const canReuseExternal =
            !forceRefresh &&
            externalEvalData &&
            externalEvalData.task_name === taskName &&
            externalEvalData.entity_key === entityKey;

          const ev = canReuseExternal
            ? externalEvalData
            : await mlopsForecastService.evaluate(taskName, entityKey, forceRefresh, signal);
          setEvalData(ev);
          if (activeTab === 'workbench') {
            const optRes = await mlopsForecastService
              .getOptionalModels(ev.history_months || 81, signal)
              .catch(() => ({ optional_models: [] }));
            setOptionalModels(optRes.optional_models || []);
          }
          const topModel = ev.holdout_ranking?.[0]?.model ?? '';
          if (activeTab === 'explainability') {
            const preferred =
              externalSelectedModel &&
              ev.holdout_ranking.some((m) => m.model === externalSelectedModel)
                ? externalSelectedModel
                : undefined;
            const preferredRow = preferred
              ? ev.holdout_ranking.find((m) => m.model === preferred)
              : undefined;
            const firstShap = ev.holdout_ranking.find((m) => m.explainability?.explainability_supported)?.model;
            setSelectedModel(
              preferredRow?.explainability?.explainability_supported
                ? preferred!
                : firstShap || preferred || topModel
            );
          } else {
            setSelectedModel((prev) =>
              prev === 'auto' || ev.holdout_ranking.some((r) => r.model === prev) ? prev : 'auto'
            );
          }
        }
      } catch (err) {
        const apiErr = err as { kind?: string; name?: string; message?: string };
        if (signal?.aborted || apiErr?.kind === 'aborted' || apiErr?.name === 'AbortError') return;
        setError(apiErr?.message || 'Failed to load forecasting telemetry.');
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [activeTab, taskName, entityKey, externalEvalData, externalSelectedModel]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadWorkspaceData(false, controller.signal);
    return () => controller.abort();
  }, [loadWorkspaceData]);

  const handleRunMlopsExperiment = async () => {
    setBusyAction('experiment');
    setActionBanner(null);
    try {
      const res = await mlopsForecastService.runExperiment({
        task_name: taskName,
        entity_key: entityKey,
        promote_if_better: true,
      });
      setEvalData(res);
      setActionBanner(
        `MLflow run logged (${res.promotion_decision.reason}). Tracking URI: ${res.promotion_decision.mlflow_tracking_uri}`
      );
      const [reg, dr] = await Promise.all([
        mlopsForecastService.getRegistry(taskName),
        mlopsForecastService.getDrift(taskName),
      ]);
      setRegistryData(reg);
      setDriftData(dr.reports || []);
    } catch (err) {
      setError((err as { message?: string })?.message || 'Failed to log MLflow experiment.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCheckDrift = async () => {
    setBusyAction('drift');
    setActionBanner(null);
    try {
      const report = await mlopsForecastService.checkDrift(taskName, entityKey);
      setActionBanner(`Drift check completed for ${taskName}/${entityKey}: ${report.summary}`);
      const dr = await mlopsForecastService.getDrift(taskName);
      setDriftData(dr.reports || []);
    } catch (err) {
      setError((err as { message?: string })?.message || 'Failed to compute drift report.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTriggerRetrain = async () => {
    setBusyAction('retrain');
    setActionBanner(null);
    try {
      const job = await mlopsForecastService.triggerRetrain(taskName, entityKey, false);
      setActionBanner(
        `Retraining job ${job.job_id.slice(0, 8)} finished (${job.status}): ${job.details?.promotion_reason || job.details?.error || 'Evaluation gate executed.'}`
      );
      const [reg, jobs] = await Promise.all([
        mlopsForecastService.getRegistry(taskName),
        mlopsForecastService.getRetrainJobs(),
      ]);
      setRegistryData(reg);
      setRetrainJobs(jobs.jobs || []);
    } catch (err) {
      setError((err as { message?: string })?.message || 'Failed to execute safe retraining.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePreviewPreprocessing = async () => {
    setBusyAction('prep');
    setError(null);
    try {
      const res = await mlopsForecastService.previewPreprocessing({
        task_name: taskName,
        entity_key: entityKey,
        clip_outliers: clipOutliers,
        outlier_z_threshold: 3.5,
        missing_strategy: missingStrategy,
      });
      setPreprocessingPreview(res);
    } catch (err) {
      setError((err as { message?: string })?.message || 'Failed to compute preprocessing preview.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePromoteRun = async (runId: string, allowOverride = false) => {
    setBusyAction('promote');
    setActionBanner(null);
    setGateBlockedRunId(null);
    try {
      const res = await mlopsForecastService.promoteRun(runId, allowOverride);
      setActionBanner(`Promoted ${res.model_name} (v${res.version}) to Champion: ${res.notes}`);
      const reg = await mlopsForecastService.getRegistry(taskName);
      setRegistryData(reg);
    } catch (err) {
      const msg = (err as { message?: string })?.message || 'Promotion failed.';
      if (!allowOverride && msg.toLowerCase().includes('guardrail') || (!allowOverride && msg.toLowerCase().includes('blocked'))) {
        setGateBlockedRunId({ runId, reason: msg });
      } else {
        setError(msg);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleRollback = async (targetTask: string, targetEntity: string) => {
    setBusyAction('rollback');
    setActionBanner(null);
    try {
      const res = await mlopsForecastService.rollbackChampion(targetTask, targetEntity);
      setActionBanner(`Rolled back ${res.task_name}/${res.entity_key} to v${res.version} (${res.active_model}).`);
      const reg = await mlopsForecastService.getRegistry(taskName);
      setRegistryData(reg);
    } catch (err) {
      setError((err as { message?: string })?.message || 'No previous archived version available for rollback.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveSchedule = async () => {
    setBusyAction('schedule');
    setActionBanner(null);
    try {
      const res = await mlopsForecastService.configureSchedule({
        task_name: taskName,
        entity_key: entityKey,
        interval_minutes: schedInterval,
        enabled: schedEnabled,
      });
      setActionBanner(
        `Retraining schedule ${res.schedule.enabled ? 'enabled' : 'paused'} for ${taskName}/${entityKey} every ${Math.round(res.schedule.interval_minutes / 60)}h.`
      );
      const schedRes = await mlopsForecastService.getSchedules(taskName);
      setSchedules(schedRes.schedules || []);
    } catch (err) {
      setError((err as { message?: string })?.message || 'Failed to save retraining schedule.');
    } finally {
      setBusyAction(null);
    }
  };

  const wfMap = useMemo(() => {
    const out: Record<string, (typeof evalData extends null ? never : EvaluateTaskResponse)['walk_forward_ranking'][number]> = {};
    (evalData?.walk_forward_ranking || []).forEach((w) => {
      out[w.model] = w;
    });
    return out;
  }, [evalData]);

  const activeCandidate = useMemo(() => {
    if (!evalData?.holdout_ranking?.length) return null;
    if (!selectedModel || selectedModel === 'auto') return evalData.holdout_ranking[0];
    return evalData.holdout_ranking.find((c) => c.model === selectedModel) ?? evalData.holdout_ranking[0];
  }, [evalData, selectedModel]);

  const uncertaintyChartData = useMemo(() => {
    if (!evalData || !activeCandidate) return [];
    const mKey = activeCandidate.model;
    const hist = (evalData.history_tail || []).map((h) => ({
      month: h.month.slice(0, 7),
      actual: Number(h.actual),
      forecast: undefined as number | undefined,
      u80: undefined as number | undefined,
      l80: undefined as number | undefined,
      u95: undefined as number | undefined,
      l95: undefined as number | undefined,
    }));
    const hold = (evalData.holdout_predictions || []).slice(0, horizonMonths).map((p) => ({
      month: String(p.month).slice(0, 7),
      actual: p.actual !== undefined ? Number(p.actual) : undefined,
      forecast: p[mKey] !== undefined ? Number(p[mKey]) : undefined,
      u80: p[`${mKey}__u80`] !== undefined ? Number(p[`${mKey}__u80`]) : undefined,
      l80: p[`${mKey}__l80`] !== undefined ? Number(p[`${mKey}__l80`]) : undefined,
      u95: p[`${mKey}__u95`] !== undefined ? Number(p[`${mKey}__u95`]) : undefined,
      l95: p[`${mKey}__l95`] !== undefined ? Number(p[`${mKey}__l95`]) : undefined,
    }));
    return [...hist, ...hold];
  }, [evalData, activeCandidate, horizonMonths]);

  const latestDrift = driftData[0] ?? null;

  return (
    <div className="space-y-5">
      {/* Shared Task & Entity Controls Bar */}
      {!hideSelector && (
      <div className="crm-card p-4 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#71808A] mr-1">
            Forecast Target:
          </span>
          {(catalog?.tasks || [
            { task_name: 'demand_qty', label: 'Demand Quantity (PO Qty)', unit: 'units', source: '', target_col: 'po_qty' },
            { task_name: 'procurement_qty', label: 'Procurement Quantity (GR Qty)', unit: 'units', source: '', target_col: 'gr_qty' },
            { task_name: 'procurement_spend', label: 'Procurement Spend (EUR)', unit: 'EUR', source: '', target_col: 'order_value_eur' },
            { task_name: 'commodity_price', label: 'Commodity Price Benchmark', unit: 'USD', source: '', target_col: 'price' },
          ]).map((t) => (
            <button
              key={t.task_name}
              onClick={() => handleTaskSwitch(t.task_name)}
              className={`px-3 py-1.5 rounded-[8px] text-xs font-medium transition-colors cursor-pointer ${
                taskName === t.task_name
                  ? 'bg-[#202B32] text-white'
                  : 'bg-[#F4F6F7] border border-[#E5EAED] text-[#71808A] hover:text-[#17232B]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-wrap w-full lg:w-auto justify-end">
          <select
            value={entityKey}
            onChange={(e) => setEntityKey(e.target.value)}
            className="crm-input px-3 py-1.5 font-medium max-w-[270px]"
          >
            {entityOptions.length === 0 ? (
              <option value={entityKey}>{entityKey}</option>
            ) : (
              entityOptions.map((ent) => (
                <option key={ent.entity_key} value={ent.entity_key}>
                  [{ent.category}] {ent.label}
                </option>
              ))
            )}
          </select>

          <button
            onClick={() => void loadWorkspaceData(true)}
            disabled={loading || busyAction !== null}
            className="crm-btn-primary"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Run Live Analysis
          </button>
        </div>
      </div>
      )}

      {actionBanner && (
        <div className="p-3.5 rounded-[10px] bg-[#EBF7F2] border border-[#CDEEDF] text-xs text-[#17232B] font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[#16A77A] shrink-0" />
          <span>{actionBanner}</span>
        </div>
      )}

      {error ? <ErrorBanner error={error} onRetry={() => void loadWorkspaceData(false)} /> : null}

      {loading ? (
        <LoadingSpinner message={`Running real PostgreSQL time-series pipeline for ${taskName} (${entityKey})...`} />
      ) : null}

      {/* ================================================================== */}
      {/* TAB: MULTI-TASK & WALK-FORWARD + UNCERTAINTY                       */}
      {/* ================================================================== */}
      {!loading && activeTab === 'workbench' && evalData && (
        <div className="space-y-5">
          {/* KPI & Regime Summary Strip */}
          <div className="rounded-[8px] bg-white border border-[#E2E7EB] shadow-[0_1px_2px_rgba(23,35,43,0.04)] grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-[#E2E7EB]">
            <div className="p-4">
              <span className="text-[11px] font-medium text-[#55646E] block">
                Demand Regime (SBC)
              </span>
              <div className="text-[19px] font-semibold tracking-tight text-[#17232B] mt-1">
                {evalData.demand_regime.regime}
              </div>
              <span className="text-[11px] text-[#55646E] tabular-nums">
                ADI {evalData.demand_regime.adi ?? '—'} • CV² {evalData.demand_regime.cv2 ?? '—'} • {evalData.demand_regime.zero_pct}% zero
              </span>
            </div>

            <div className="p-4">
              <span className="text-[11px] font-medium text-[#55646E] block">
                Top Candidate
              </span>
              <div className="text-[16px] font-semibold tracking-tight text-[#F47721] mt-1 truncate">
                {evalData.holdout_ranking[0]?.label}
              </div>
              <span className="text-[11px] text-[#117A5A] font-medium tabular-nums">
                Holdout WAPE: {fmtPct(evalData.holdout_ranking[0]?.metrics?.WAPE_pct)}
              </span>
            </div>

            <div className="p-4">
              <span className="text-[11px] font-medium text-[#55646E] block">
                Walk-Forward CV
              </span>
              <div className="text-[19px] font-semibold tracking-tight text-[#17232B] mt-1 tabular-nums">
                {wfMap[activeCandidate?.model || '']?.summary?.WAPE_pct !== undefined
                  ? fmtPct(wfMap[activeCandidate?.model || '']?.summary?.WAPE_pct)
                  : '—'}
              </div>
              <span className="text-[11px] text-[#55646E] tabular-nums">
                {evalData.walk_forward_folds_count} rolling origins × {evalData.walk_forward_horizon_months}M
              </span>
            </div>

            <div className="p-4">
              <span className="text-[11px] font-medium text-[#55646E] block">
                Interval Coverage (80%)
              </span>
              <div className="text-[19px] font-semibold tracking-tight text-[#2867E8] mt-1 tabular-nums">
                {fmtPct(activeCandidate?.metrics?.PICP_80_pct)}
              </div>
              <span className="text-[11px] text-[#55646E]">
                {activeCandidate?.interval_method?.replaceAll('_', ' ')}
              </span>
            </div>

            <div className="p-4">
              <span className="text-[11px] font-medium text-[#55646E] block">
                Forecast Bias & MASE
              </span>
              <div className="text-[19px] font-semibold tracking-tight text-[#17232B] mt-1 tabular-nums">
                {activeCandidate?.metrics?.bias_pct !== null && activeCandidate?.metrics?.bias_pct !== undefined
                  ? `${activeCandidate.metrics.bias_pct >= 0 ? '+' : ''}${activeCandidate.metrics.bias_pct}%`
                  : '—'}
              </div>
              <span className="text-[11px] text-[#55646E] tabular-nums">
                MASE: {activeCandidate?.metrics?.MASE ?? '—'} • {evalData.elapsed_seconds}s
              </span>
            </div>
          </div>

          {/* Trajectory + Prediction Interval Chart */}
          <div className="crm-card p-5">
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-4 border-b border-[#E2E7EB] mb-4">
              <div>
                <h3 className="text-[14px] font-semibold text-[#17232B] m-0">
                  Prediction Intervals & Holdout Trajectory — {activeCandidate?.label}
                </h3>
                <p className="text-[12px] text-[#55646E] m-0 mt-0.5">
                  History ({evalData.history_period}) • Holdout ({horizonMonths}M of {evalData.holdout_eval_period}) • Uncertainty: {activeCandidate?.interval_method}
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 bg-[#F4F6F7] border border-[#CBD4DA] rounded-[6px] px-2.5 py-1 text-[12px]">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#F47721]" />
                  <select
                    value={selectedModel}
                    onChange={(e) => setSelectedModel(e.target.value)}
                    className="bg-transparent text-[12px] font-medium text-[#17232B] focus:outline-none cursor-pointer"
                    title="Select forecasting model or Automatic Best Model"
                  >
                    <option value="auto">
                      Automatic Best ({evalData.holdout_ranking[0]?.label || 'Auto'})
                    </option>
                    {evalData.holdout_ranking.map((cand) => (
                      <option key={cand.model} value={cand.model}>
                        {cand.label} ({fmtPct(cand.metrics.WAPE_pct)} WAPE)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-0.5 bg-[#F4F6F7] border border-[#E5EAED] rounded-[8px] p-0.5">
                  {[3, 6, 12].map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => setHorizonMonths(h)}
                      className={`px-2.5 py-1 rounded-[6px] text-[11px] font-medium cursor-pointer transition-all ${
                        horizonMonths === h
                          ? 'bg-[#F47721] text-white shadow-xs'
                          : 'text-[#71808A] hover:text-[#17232B] hover:bg-white'
                      }`}
                    >
                      {h}M
                    </button>
                  ))}
                </div>

                <a
                  href={mlopsForecastService.getExportUrl({
                    taskName,
                    entityKey,
                    model: activeCandidate?.model,
                    horizonMonths,
                    format: 'csv',
                  })}
                  download
                  className="crm-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium"
                >
                  <Download className="w-3.5 h-3.5 text-[#2867E8]" />
                  CSV
                </a>

                <a
                  href={mlopsForecastService.getExportUrl({
                    taskName,
                    entityKey,
                    model: activeCandidate?.model,
                    horizonMonths,
                    format: 'xlsx',
                  })}
                  download
                  className="crm-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium"
                >
                  <Download className="w-3.5 h-3.5 text-[#16A77A]" />
                  Excel
                </a>

                <button
                  onClick={() => void handleRunMlopsExperiment()}
                  disabled={busyAction !== null}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] bg-[#202B32] hover:bg-[#17232B] text-white text-[12px] font-medium cursor-pointer disabled:opacity-50"
                >
                  <GitBranch className="w-3.5 h-3.5 text-[#F47721]" />
                  {busyAction === 'experiment' ? 'Logging MLflow...' : 'Log Experiment to MLflow'}
                </button>
              </div>
            </div>

            <div className="h-[340px]">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={uncertaintyChartData} margin={{ top: 10, right: 20, left: 10, bottom: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#71808A' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#71808A' }} axisLine={false} tickLine={false} tickFormatter={(v) => fmtVal(v, 0)} />
                  <Tooltip
                    formatter={(val: unknown, name: unknown) => [fmtVal(Number(val)), String(name)]}
                    contentStyle={{
                      borderRadius: '10px',
                      border: '1px solid #E5EAED',
                      fontSize: '12px',
                      boxShadow: '0 10px 25px -5px rgba(23,35,43,0.1)',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <ReferenceLine
                    x={evalData.holdout_eval_period.split(' ')[0].slice(0, 7)}
                    stroke="#17232B"
                    strokeDasharray="4 4"
                    label={{ value: 'Origin Cut', position: 'top', fill: '#17232B', fontSize: 10, fontWeight: 600 }}
                  />
                  <Area type="monotone" dataKey="u95" name="95% Upper Bound" stroke="#F47721" strokeOpacity={0.25} strokeDasharray="2 2" fill="#F47721" fillOpacity={0.07} />
                  <Line type="monotone" dataKey="u80" name="80% Upper Bound" stroke="#F47721" strokeWidth={1} strokeDasharray="3 3" dot={false} />
                  <Line type="monotone" dataKey="l80" name="80% Lower Bound" stroke="#F47721" strokeWidth={1} strokeDasharray="3 3" dot={false} />
                  <Line type="monotone" dataKey="l95" name="95% Lower Bound" stroke="#9AA5B1" strokeWidth={1} strokeDasharray="2 2" dot={false} />
                  <Line type="monotone" dataKey="actual" name="Actual Observed" stroke="#2867E8" strokeWidth={2.5} dot={{ r: 3 }} />
                  <Line type="monotone" dataKey="forecast" name={`${activeCandidate?.label} Forecast`} stroke="#F47721" strokeWidth={2.5} dot={{ r: 4 }} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Unified Holdout & Walk-Forward Ranking Table */}
          <div className="crm-card overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E5EAED]">
              <h3 className="text-[14px] font-semibold text-[#17232B] m-0">
                Unified Candidate Model Leaderboard (Holdout + Walk-Forward CV)
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[12px] text-left">
                <thead className="bg-[#F8FAFB] text-[#71808A] text-[11px] font-medium border-b border-[#E5EAED]">
                  <tr>
                    <th className="py-2.5 px-3">Rank & Model</th>
                    <th className="py-2.5 px-3">Family</th>
                    <th className="py-2.5 px-3 text-right">Holdout WAPE</th>
                    <th className="py-2.5 px-3 text-right">WF Mean WAPE</th>
                    <th className="py-2.5 px-3 text-right">WF Std</th>
                    <th className="py-2.5 px-3 text-right">MAE</th>
                    <th className="py-2.5 px-3 text-right">RMSE</th>
                    <th className="py-2.5 px-3 text-right">sMAPE</th>
                    <th className="py-2.5 px-3 text-right">MASE</th>
                    <th className="py-2.5 px-3 text-right">Bias</th>
                    <th className="py-2.5 px-3 text-right">PICP 80%</th>
                    <th className="py-2.5 px-3 text-center">Reliability</th>
                    <th className="py-2.5 px-3 text-center">SHAP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAED]">
                  {evalData.holdout_ranking.map((row, idx) => {
                    const wf = wfMap[row.model]?.summary;
                    const isSel = row.model === activeCandidate?.model;
                    const maseVal = row.metrics.MASE;
                    const biasVal = row.metrics.bias_pct;
                    const relLabel =
                      maseVal !== null && maseVal < 1.0 && (biasVal === null || Math.abs(biasVal) <= 15)
                        ? 'Reliable'
                        : maseVal !== null && maseVal < 1.25
                        ? 'Monitor'
                        : 'Weak vs Naive';
                    return (
                      <tr
                        key={row.model}
                        onClick={() => setSelectedModel(row.model)}
                        className={`cursor-pointer transition-colors ${isSel ? 'bg-[#FEF3EC]/60' : 'hover:bg-[#F8FAFB]'}`}
                      >
                        <td className="py-2.5 px-3 font-semibold text-[#17232B] flex items-center gap-2">
                          <span className={`w-5 h-5 rounded-[4px] text-[10px] font-semibold inline-flex items-center justify-center ${isSel ? 'bg-[#F47721] text-white' : 'bg-[#202B32] text-white'}`}>
                            {idx + 1}
                          </span>
                          {row.label}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-[#71808A]">{row.model_family}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#16A77A] tabular-nums">{fmtPct(row.metrics.WAPE_pct)}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-medium text-[#17232B] tabular-nums">{fmtPct(wf?.WAPE_pct)}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-[#71808A] tabular-nums">{fmtPct(wf?.WAPE_std_pct)}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-[#71808A] tabular-nums">{fmtVal(row.metrics.MAE)}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-[#71808A] tabular-nums">{fmtVal(row.metrics.RMSE)}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-[#71808A] tabular-nums">{fmtPct(row.metrics.sMAPE_pct)}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-[#17232B] tabular-nums">{row.metrics.MASE ?? '—'}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-[#71808A] tabular-nums">
                          {row.metrics.bias_pct !== null ? `${row.metrics.bias_pct >= 0 ? '+' : ''}${row.metrics.bias_pct}%` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-[#2867E8] tabular-nums">{fmtPct(row.metrics.PICP_80_pct)}</td>
                        <td className="py-2.5 px-3 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-[6px] text-[10px] font-medium ${
                              relLabel === 'Reliable'
                                ? 'bg-[#EBF7F2] text-[#16A77A]'
                                : relLabel === 'Monitor'
                                ? 'bg-[#FEF3EC] text-[#F47721]'
                                : 'bg-[#FDECEC] text-[#D13939]'
                            }`}
                          >
                            {relLabel}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          {row.explainability?.explainability_supported ? (
                            <span className="px-2 py-0.5 rounded-[6px] bg-[#EBF7F2] text-[#16A77A] text-[10px] font-medium">SHAP</span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-[6px] bg-[#F4F6F7] text-[#71808A] text-[10px]">N/A</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Horizon-wise Error Breakdown + Foundation/DL Feasibility Assessment */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="crm-card p-5">
              <h4 className="text-[14px] font-semibold text-[#17232B] m-0 pb-3 border-b border-[#E5EAED] mb-4">
                Horizon-Wise Error Profile (H=1..{activeCandidate?.horizon_metrics?.length || 12}) — {activeCandidate?.label}
              </h4>
              <div className="h-[240px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={activeCandidate?.horizon_metrics || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" vertical={false} />
                    <XAxis dataKey="horizon_step" tickFormatter={(v) => `H+${v}`} tick={{ fontSize: 11, fill: '#71808A' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#71808A' }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v}%`} />
                    <Tooltip
                      formatter={(val: unknown) => [`${Number(val).toFixed(2)}%`, 'Abs % Error']}
                      contentStyle={{
                        borderRadius: '10px',
                        border: '1px solid #E5EAED',
                        fontSize: '12px',
                        boxShadow: '0 10px 25px -5px rgba(23,35,43,0.1)',
                      }}
                    />
                    <Bar dataKey="pct_error" name="Horizon % Error" fill="#2867E8" radius={[6, 6, 0, 0]} maxBarSize={32} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="crm-card p-5 space-y-3">
              <div className="flex items-center justify-between pb-3 border-b border-[#E5EAED]">
                <h4 className="text-[14px] font-semibold text-[#17232B] m-0 flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-[#2867E8]" />
                  Optional Deep Learning & Foundation Model Probes
                </h4>
                <span className="text-[11px] font-medium text-[#71808A]">Honest Runtime Gating</span>
              </div>
              {optionalModels.length === 0 ? (
                <p className="text-[12px] text-[#71808A]">Probing optional model environment...</p>
              ) : (
                <div className="space-y-2.5">
                  {optionalModels.map((opt) => (
                    <div key={opt.model_key} className="p-3 rounded-[10px] bg-[#F4F6F7] border border-[#E5EAED] text-[12px] space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#17232B]">{opt.label}</span>
                        <span
                          className={`px-2 py-0.5 rounded-[6px] text-[10px] font-medium shrink-0 ${
                            opt.enabled
                              ? 'bg-[#EBF7F2] text-[#16A77A]'
                              : 'bg-white text-[#71808A] border border-[#E5EAED]'
                          }`}
                        >
                          {opt.status_label}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#71808A] m-0">{opt.reason}</p>
                      <div className="text-[11px] text-[#71808A] flex items-center gap-3">
                        <span>Family: <b className="font-medium text-[#17232B]">{opt.family}</b></span>
                        <span>Min History: <b className="font-medium text-[#17232B]">{opt.min_months_required}M</b></span>
                        <span>Hardware: <b className="font-medium text-[#17232B]">{opt.hardware}</b></span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Walk-Forward Accuracy Trend Over Time */}
          {(wfMap[activeCandidate?.model || '']?.folds?.length ?? 0) > 0 && (
            <div className="crm-card p-5">
              <h4 className="text-[14px] font-semibold text-[#17232B] m-0 pb-3 border-b border-[#E5EAED] mb-4">
                Walk-Forward Accuracy Over Time (Rolling-Origin WAPE %) — {activeCandidate?.label}
              </h4>
              <div className="h-[220px]">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={wfMap[activeCandidate?.model || '']?.folds || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" vertical={false} />
                    <XAxis dataKey="eval_window" tick={{ fontSize: 10, fill: '#71808A' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 10, fill: '#71808A' }} axisLine={false} tickLine={false} tickFormatter={(v) => `${v}%`} />
                    <Tooltip
                      formatter={(val: unknown) => [`${Number(val).toFixed(2)}%`, 'Fold WAPE']}
                      contentStyle={{
                        borderRadius: '10px',
                        border: '1px solid #E5EAED',
                        fontSize: '12px',
                        boxShadow: '0 10px 25px -5px rgba(23,35,43,0.1)',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Line type="monotone" dataKey="WAPE_pct" name="Fold WAPE (%)" stroke="#16A77A" strokeWidth={2.2} dot={{ r: 3.5 }} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================================================================== */}
      {/* TAB: FORECAST DATA EXPLORER (EDA)                                  */}
      {/* ================================================================== */}
      {!loading && activeTab === 'eda' && edaData && (
        <div className="space-y-6">
          {/* Data Quality & Interactive Preprocessing Workbench */}
          {preprocessingInspect && (
            <div className="crm-card p-5 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 pb-3 border-b border-[#E5EAED]">
                <div>
                  <h4 className="text-sm font-semibold text-[#17232B] m-0 flex items-center gap-2">
                    <SlidersHorizontal className="w-4 h-4 text-[#F47721]" />
                    Data Quality & Preprocessing Audit
                  </h4>
                  <p className="text-[11px] text-[#71808A] m-0 mt-0.5">
                    Safe interactive inspection & cleaning preview without mutating historical PostgreSQL tables.
                  </p>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-[4px] text-[11px] font-medium ${
                    preprocessingInspect.summary.data_readiness_status === 'Ready'
                      ? 'bg-[#EBF7F2] text-[#16A77A]'
                      : 'bg-[#FEF3EC] text-[#D86211]'
                  }`}
                >
                  {preprocessingInspect.summary.data_readiness_status} ({preprocessingInspect.summary.data_readiness_score}/100)
                </span>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-6 divide-y md:divide-y-0 md:divide-x divide-[#E2E7EB] border border-[#E2E7EB] rounded-[6px] bg-[#F8FAFB] text-xs">
                <div className="p-3">
                  <span className="text-[11px] text-[#55646E] block">Source Rows</span>
                  <b className="text-sm text-[#17232B] tabular-nums">{preprocessingInspect.summary.total_source_records.toLocaleString()}</b>
                </div>
                <div className="p-3">
                  <span className="text-[11px] text-[#55646E] block">Duplicates</span>
                  <b className="text-sm text-[#17232B] tabular-nums">{preprocessingInspect.summary.duplicate_records}</b>
                </div>
                <div className="p-3">
                  <span className="text-[11px] text-[#55646E] block">Missing Months</span>
                  <b className="text-sm text-[#17232B] tabular-nums">{preprocessingInspect.summary.missing_calendar_months}</b>
                </div>
                <div className="p-3">
                  <span className="text-[11px] text-[#55646E] block">Null Targets</span>
                  <b className="text-sm text-[#17232B] tabular-nums">{preprocessingInspect.summary.null_target_rows}</b>
                </div>
                <div className="p-3">
                  <span className="text-[11px] text-[#55646E] block">Outliers</span>
                  <b className="text-sm text-[#F47721] tabular-nums">{preprocessingInspect.summary.detected_outliers}</b>
                </div>
                <div className="p-3">
                  <span className="text-[11px] text-[#55646E] block">Chronology</span>
                  <b className="text-sm text-[#117A5A]">
                    {preprocessingInspect.summary.chronological_consistent && preprocessingInspect.summary.dtype_valid
                      ? 'Valid'
                      : 'Check'}
                  </b>
                </div>
              </div>

              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-2 border-t border-[#E5EAED]">
                <div className="flex items-center gap-4 flex-wrap text-xs">
                  <label className="inline-flex items-center gap-2 font-medium text-[#17232B] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={clipOutliers}
                      onChange={(e) => setClipOutliers(e.target.checked)}
                      className="rounded border-[#E5EAED] accent-[#F47721]"
                    />
                    Clip Spikes (Mod-Z ≥ 3.5)
                  </label>
                  <div className="inline-flex items-center gap-2">
                    <span className="text-[#71808A] font-medium">Zero / Gap Fill:</span>
                    <select
                      value={missingStrategy}
                      onChange={(e) =>
                        setMissingStrategy(e.target.value as 'keep_zero' | 'forward_fill' | 'rolling_median_3')
                      }
                      className="crm-input px-2.5 py-1 text-xs"
                    >
                      <option value="keep_zero">Keep True Zeros (Recommended)</option>
                      <option value="forward_fill">Forward Fill</option>
                      <option value="rolling_median_3">3M Rolling Median</option>
                    </select>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handlePreviewPreprocessing()}
                  disabled={busyAction !== null}
                  className="crm-btn-primary"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  {busyAction === 'prep' ? 'Simulating...' : 'Preview Cleaning Effect'}
                </button>
              </div>

              {preprocessingPreview && (
                <div className="p-4 rounded-[10px] bg-[#F8FAFB] border border-[#E5EAED] space-y-2 text-xs">
                  <div className="flex flex-wrap gap-4 font-medium text-[#17232B]">
                    <span>Points Affected: <b>{preprocessingPreview.stats.clipped_outlier_points}</b> clipped, <b>{preprocessingPreview.stats.filled_zero_points}</b> filled</span>
                    <span>Raw Mean: <b>{fmtVal(preprocessingPreview.stats.raw_mean)}</b> → Cleaned Mean: <b className="text-[#16A77A]">{fmtVal(preprocessingPreview.stats.cleaned_mean)}</b></span>
                    <span>Std: <b>{fmtVal(preprocessingPreview.stats.raw_std)}</b> → <b className="text-[#2867E8]">{fmtVal(preprocessingPreview.stats.cleaned_std)}</b></span>
                  </div>
                  <div className="max-h-40 overflow-y-auto">
                    <table className="w-full text-[11px] text-left">
                      <thead className="text-[#71808A] border-b border-[#E5EAED]">
                        <tr>
                          <th className="py-1">Month</th>
                          <th className="py-1 text-right">Raw Value</th>
                          <th className="py-1 text-right">Cleaned Value</th>
                          <th className="py-1 text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5EAED]">
                        {preprocessingPreview.comparison.slice(-12).map((row) => (
                          <tr key={row.month} className={row.modified ? 'bg-[#FEF3EC]/60' : ''}>
                            <td className="py-1 font-mono">{row.month.slice(0, 7)}</td>
                            <td className="py-1 text-right font-mono">{fmtVal(row.raw_value)}</td>
                            <td className="py-1 text-right font-mono font-semibold">{fmtVal(row.cleaned_value)}</td>
                            <td className="py-1 text-right font-medium">{row.modified ? 'Adjusted' : 'Unchanged'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="rounded-[8px] bg-white border border-[#E2E7EB] shadow-[0_1px_2px_rgba(23,35,43,0.04)] grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#E2E7EB]">
            <div className="p-4">
              <span className="text-xs font-medium text-[#55646E] block">Forecast Readiness</span>
              <div className="text-xl font-semibold text-[#117A5A] mt-1 tabular-nums">
                {edaData.forecast_readiness.score}/100 ({edaData.forecast_readiness.tier})
              </div>
              <span className="text-[11px] text-[#55646E]">
                {edaData.coverage.observed_months} observed / {edaData.coverage.missing_calendar_months} missing months
              </span>
            </div>

            <div className="p-4">
              <span className="text-xs font-medium text-[#55646E] block">Syntetos-Boylan Class</span>
              <div className="text-xl font-semibold text-[#17232B] mt-1">
                {edaData.demand_classification.regime}
              </div>
              <span className="text-[11px] text-[#55646E] tabular-nums">
                Non-zero: {edaData.coverage.nonzero_pct}% • CV: {edaData.distribution.cv ?? '—'}
              </span>
            </div>

            <div className="p-4">
              <span className="text-xs font-medium text-[#55646E] block">Stationarity (ADF / KPSS)</span>
              <div className="text-sm font-semibold text-[#17232B] mt-1.5">
                ADF p={edaData.stationarity.adf.p_value ?? '—'} ({edaData.stationarity.adf.stationary ? 'Stationary' : 'Non-Stationary'})
              </div>
              <span className="text-[11px] text-[#55646E]">
                KPSS p={edaData.stationarity.kpss.p_value ?? '—'} • Trend: {edaData.decomposition.trend_strength}
              </span>
            </div>

            <div className="p-4">
              <span className="text-xs font-medium text-[#55646E] block">Seasonality & Outliers</span>
              <div className="text-sm font-semibold text-[#17232B] mt-1.5">
                Seasonal Strength: {edaData.decomposition.seasonal_strength}
              </div>
              <span className="text-[11px] text-[#55646E]">
                Detected Outliers (Mod-Z ≥ 3.5): {edaData.outliers.count}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="crm-card p-5">
              <h4 className="text-sm font-semibold text-[#17232B] m-0 pb-3 border-b border-[#E5EAED] mb-4">
                STL Time-Series Decomposition (Actual vs Trend & Seasonal)
              </h4>
              <div className="h-[280px]">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={edaData.decomposition.series}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" vertical={false} />
                    <XAxis dataKey="month" tickFormatter={(m) => String(m).slice(0, 7)} tick={{ fontSize: 10, fill: '#71808A' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#71808A' }} tickFormatter={(v) => fmtVal(v, 0)} />
                    <Tooltip contentStyle={{ borderRadius: '10px', border: '1px solid #E5EAED', fontSize: '12px' }} />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Line type="monotone" dataKey="actual" name="Observed Series" stroke="#2867E8" strokeWidth={1.6} dot={false} />
                    <Line type="monotone" dataKey="trend" name="STL Trend" stroke="#F47721" strokeWidth={2.4} dot={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="crm-card p-5">
              <h4 className="text-sm font-semibold text-[#17232B] m-0 pb-3 border-b border-[#E5EAED] mb-4">
                ACF / PACF Correlogram (±95% CI = ±{edaData.autocorrelation.confidence_bound_95})
              </h4>
              <div className="h-[280px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={edaData.autocorrelation.lags}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" vertical={false} />
                    <XAxis dataKey="lag" tickFormatter={(l) => `L${l}`} tick={{ fontSize: 10, fill: '#71808A' }} />
                    <YAxis domain={[-1, 1]} tick={{ fontSize: 10, fill: '#71808A' }} />
                    <Tooltip contentStyle={{ borderRadius: '10px', border: '1px solid #E5EAED', fontSize: '12px' }} />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <ReferenceLine y={edaData.autocorrelation.confidence_bound_95} stroke="#D13939" strokeDasharray="3 3" />
                    <ReferenceLine y={-edaData.autocorrelation.confidence_bound_95} stroke="#D13939" strokeDasharray="3 3" />
                    <Bar dataKey="acf" name="ACF" fill="#2867E8" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="pacf" name="PACF" fill="#F47721" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="crm-card p-5 grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <h4 className="text-sm font-semibold text-[#17232B] m-0 pb-2 border-b border-[#E5EAED] mb-3">
                Readiness Diagnostics & Recommended Models
              </h4>
              <div className="flex flex-wrap gap-1.5 mb-3">
                {edaData.forecast_readiness.recommended_models.map((rm) => (
                  <span key={rm} className="px-2 py-0.5 rounded-[4px] text-[11px] font-medium bg-[#EBF2FE] text-[#1D54C4]">
                    {rm}
                  </span>
                ))}
              </div>
              <ul className="space-y-1.5 text-xs text-[#71808A] list-disc pl-4">
                {edaData.forecast_readiness.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </div>

            <div>
              <h4 className="text-sm font-semibold text-[#17232B] m-0 pb-2 border-b border-[#E5EAED] mb-3">
                Detected Historical Outliers ({edaData.outliers.count})
              </h4>
              {edaData.outliers.items.length === 0 ? (
                <p className="text-xs text-[#71808A]">No statistical spikes exceeded Modified Z ≥ 3.5 threshold.</p>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto text-xs">
                  {edaData.outliers.items.map((o) => (
                    <div key={o.month} className="flex items-center justify-between p-2 rounded-[8px] bg-[#F8FAFB] border border-[#E5EAED]">
                      <span className="font-mono font-medium text-[#17232B]">{o.month}</span>
                      <span className="text-[#17232B]">{fmtVal(o.value)} ({o.direction}, Z={o.modified_z})</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* TAB: EXPLAINABILITY (HONEST SHAP)                                  */}
      {/* ================================================================== */}
      {!loading && activeTab === 'explainability' && evalData && (
        <div className="space-y-5">
          <div className="crm-card p-3.5 flex items-center gap-1.5 flex-wrap">
            <span className="text-xs font-medium text-[#71808A] mr-1">Inspect Model:</span>
            {evalData.holdout_ranking.map((m) => (
              <button
                key={m.model}
                onClick={() => setSelectedModel(m.model)}
                className={`px-3 py-1.5 rounded-[8px] text-xs font-medium cursor-pointer transition-colors ${
                  activeCandidate?.model === m.model
                    ? 'bg-[#202B32] text-white'
                    : 'bg-[#F4F6F7] border border-[#E5EAED] text-[#71808A] hover:text-[#17232B]'
                }`}
              >
                {m.label} {m.explainability?.explainability_supported ? '• SHAP' : ''}
              </button>
            ))}
          </div>

          {activeCandidate && !activeCandidate.explainability?.explainability_supported ? (
            <div className="crm-card p-5 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-[#F47721] shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <h4 className="text-sm font-semibold text-[#17232B] m-0">
                  Honest Explainability Guardrail: SHAP Intentionally Omitted for {activeCandidate.label}
                </h4>
                <p className="text-xs text-[#71808A] leading-relaxed m-0">
                  {activeCandidate.explainability.message}
                </p>
              </div>
            </div>
          ) : activeCandidate ? (
            <div className="space-y-5">
              {(activeCandidate.explainability.plain_english_reasons?.length ?? 0) > 0 && (
                <div className="crm-card p-5 space-y-2.5">
                  <h4 className="text-sm font-semibold text-[#17232B] m-0 flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-[#F47721]" />
                    Key Demand Drivers — {activeCandidate.label}
                  </h4>
                  <ul className="space-y-1.5 text-xs text-[#17232B]/90 list-disc pl-5 m-0">
                    {activeCandidate.explainability.plain_english_reasons?.map((reason, idx) => (
                      <li key={idx} className="leading-relaxed">
                        {reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="crm-card p-5">
                <h4 className="text-sm font-semibold text-[#17232B] m-0 pb-3 border-b border-[#E5EAED] mb-4">
                  Global SHAP Attribution ({activeCandidate.explainability.method}) — {activeCandidate.label}
                </h4>
                <div className="h-[340px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      layout="vertical"
                      data={activeCandidate.explainability.global_importance.slice(0, 12)}
                      margin={{ top: 5, right: 20, left: 110, bottom: 5 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" horizontal={false} />
                      <XAxis type="number" tick={{ fontSize: 10, fill: '#71808A' }} />
                      <YAxis type="category" dataKey="feature" tick={{ fontSize: 11, fill: '#17232B', fontWeight: 500 }} width={105} />
                      <Tooltip
                        formatter={(v: unknown) => [`${Number(v).toFixed(2)}`, 'Mean |SHAP|']}
                        contentStyle={{ borderRadius: '10px', border: '1px solid #E5EAED', fontSize: '12px' }}
                      />
                      <Bar dataKey="mean_abs_shap" radius={[0, 6, 6, 0]}>
                        {activeCandidate.explainability.global_importance.slice(0, 12).map((item) => (
                          <Cell
                            key={item.feature}
                            fill={item.mean_signed_shap >= 0 ? '#16A77A' : '#F47721'}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="crm-card p-5 space-y-4">
                <h4 className="text-sm font-semibold text-[#17232B] m-0 pb-3 border-b border-[#E5EAED]">
                  Local Horizon Step SHAP Drivers (Causal & Zero-Leakage)
                </h4>
                <div className="space-y-3 max-h-[340px] overflow-y-auto pr-1">
                  {activeCandidate.explainability.local_explanations.slice(0, 6).map((loc) => (
                    <div key={loc.month} className="p-3 rounded-[10px] bg-[#F8FAFB] border border-[#E5EAED] space-y-1.5 text-xs">
                      <div className="flex items-center justify-between font-semibold text-[#17232B]">
                        <span>Horizon Month: {loc.month.slice(0, 7)}</span>
                        <span className="font-mono text-[#F47721]">Pred: {fmtVal(loc.predicted_value)}</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                        {loc.top_drivers.slice(0, 3).map((d) => (
                          <div key={d.feature} className="p-1.5 rounded-[7px] bg-white border border-[#E5EAED] text-[11px]">
                            <span className="font-mono font-medium text-[#17232B] block">{d.feature}</span>
                            <span className={d.shap_impact >= 0 ? 'text-[#16A77A] font-medium' : 'text-[#D13939] font-medium'}>
                              SHAP {d.shap_impact >= 0 ? '+' : ''}{fmtVal(d.shap_impact, 1)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              </div>
            </div>
          ) : null}

          <div className="crm-card p-5 overflow-x-auto">
            <h4 className="text-sm font-semibold text-[#17232B] m-0 pb-3 border-b border-[#E5EAED] mb-3">
              Leakage-Safe Feature Lineage Catalog ({catalog?.feature_catalog?.length || 20} Features)
            </h4>
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F8FAFB] text-[#71808A] text-[11px] font-medium border-b border-[#E5EAED]">
                <tr>
                  <th className="p-2.5">Feature</th>
                  <th className="p-2.5">Category</th>
                  <th className="p-2.5">Minimum Lag</th>
                  <th className="p-2.5">Causal Definition</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAED]">
                {(catalog?.feature_catalog || []).map((f) => (
                  <tr key={f.name} className="hover:bg-[#F8FAFB]">
                    <td className="p-2.5 font-mono font-medium text-[#17232B]">{f.name}</td>
                    <td className="p-2.5 text-[#71808A]">{f.category}</td>
                    <td className="p-2.5 font-mono text-[#16A77A] font-medium">{f.min_lag}</td>
                    <td className="p-2.5 text-[#17232B]/90">{f.definition}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* TAB: MLOPS REGISTRY, MLFLOW & DRIFT MONITORING                     */}
      {/* ================================================================== */}
      {!loading && activeTab === 'mlops' && (
        <div className="space-y-5">
          {/* 6-Stage Controlled Model Lifecycle Strip */}
          <div className="crm-card overflow-hidden">
            <div className="px-4 py-2.5 bg-[#F8FAFB] border-b border-[#E2E7EB] text-xs font-medium text-[#55646E]">
              Model Lifecycle Governance (Approval Gate Enforced)
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y lg:divide-y-0 sm:divide-x divide-[#E2E7EB] text-xs">
              {[
                { stage: '1. Training', status: 'MLflow Tracked', ok: (registryData?.recent_experiments?.length ?? 0) > 0 },
                { stage: '2. Evaluation', status: 'Holdout + Walk-Fwd', ok: (registryData?.recent_experiments?.length ?? 0) > 0 },
                { stage: '3. Approval Gate', status: 'MASE & Bias Checked', ok: (registryData?.champions?.length ?? 0) > 0 },
                { stage: '4. Production', status: `${registryData?.champions?.length ?? 0} Active Champions`, ok: (registryData?.champions?.length ?? 0) > 0 },
                { stage: '5. Monitoring', status: latestDrift ? `PSI: ${latestDrift.alert_level}` : 'Ready', ok: latestDrift?.alert_level !== 'critical' },
                { stage: '6. Retraining', status: schedules.some((s) => s.enabled) ? 'Scheduled Active' : 'Manual Ready', ok: true },
              ].map((step) => (
                <div key={step.stage} className="p-3">
                  <div className="font-semibold text-[#17232B]">{step.stage}</div>
                  <div className={`text-[11px] font-medium mt-0.5 ${step.ok ? 'text-[#117A5A]' : 'text-[#B84F0B]'}`}>
                    {step.status}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="crm-card p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-[#2867E8]" />
                <h3 className="text-sm font-semibold text-[#17232B] m-0">
                  MLflow SQLite Backend & Controlled Champion Promotion Lifecycle
                </h3>
              </div>
              <p className="text-[11px] text-[#71808A] m-0 mt-1 font-mono">
                Tracking URI: {registryData?.mlflow_tracking_uri || 'sqlite:///backend/mlruns/mlflow.db'}
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                onClick={() => void handleCheckDrift()}
                disabled={busyAction !== null}
                className="crm-btn-secondary"
              >
                <Activity className="w-3.5 h-3.5 text-[#2867E8]" />
                {busyAction === 'drift' ? 'Checking Drift...' : 'Run Drift Check'}
              </button>
              <button
                onClick={() => void handleRunMlopsExperiment()}
                disabled={busyAction !== null}
                className="crm-btn-secondary"
              >
                <BarChart3 className="w-3.5 h-3.5 text-[#F47721]" />
                {busyAction === 'experiment' ? 'Running MLflow...' : 'Evaluate & Promote Gate'}
              </button>
              <button
                onClick={() => void handleTriggerRetrain()}
                disabled={busyAction !== null}
                className="crm-btn-primary"
              >
                <Play className="w-3.5 h-3.5" />
                {busyAction === 'retrain' ? 'Retraining...' : 'Safe Retrain Job'}
              </button>
            </div>
          </div>

          {/* Active Champions Grid */}
          <div className="crm-card p-5 overflow-x-auto">
            <div className="flex items-center gap-2 pb-3 border-b border-[#E5EAED] mb-4">
              <ShieldCheck className="w-4 h-4 text-[#16A77A]" />
              <h4 className="text-sm font-semibold text-[#17232B] m-0">
                Production Champion Model Registry (Strict Promotion Gates Enforced)
              </h4>
            </div>
            <table className="w-full text-xs text-left">
              <thead className="bg-[#F8FAFB] text-[#71808A] text-[11px] font-medium border-b border-[#E5EAED]">
                <tr>
                  <th className="p-2.5">Task</th>
                  <th className="p-2.5">Entity</th>
                  <th className="p-2.5">Champion Model</th>
                  <th className="p-2.5">Version</th>
                  <th className="p-2.5 text-right">Holdout WAPE</th>
                  <th className="p-2.5 text-right">MASE</th>
                  <th className="p-2.5 text-right">Bias</th>
                  <th className="p-2.5">MLflow Run ID</th>
                  <th className="p-2.5">Promotion Gate Rationale</th>
                  <th className="p-2.5 text-center">Rollback</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAED]">
                {(registryData?.champions || []).map((c) => (
                  <tr key={c.registry_id} className="hover:bg-[#F8FAFB]">
                    <td className="p-2.5 font-mono font-medium text-[#17232B]">{c.task_name}</td>
                    <td className="p-2.5 font-mono text-[#71808A]">{c.entity_key}</td>
                    <td className="p-2.5 font-semibold text-[#F47721]">{c.model_name}</td>
                    <td className="p-2.5 font-mono">v{c.version}</td>
                    <td className="p-2.5 text-right font-mono font-semibold text-[#16A77A]">{fmtPct(c.wape_pct)}</td>
                    <td className="p-2.5 text-right font-mono">{c.mase ?? '—'}</td>
                    <td className="p-2.5 text-right font-mono">{c.bias_pct !== null ? `${c.bias_pct}%` : '—'}</td>
                    <td className="p-2.5 font-mono text-[11px] text-[#2867E8]">{c.mlflow_run_id ? c.mlflow_run_id.slice(0, 12) : '—'}</td>
                    <td className="p-2.5 text-[11px] text-[#71808A] max-w-xs">{c.promotion_notes}</td>
                    <td className="p-2.5 text-center">
                      <button
                        type="button"
                        onClick={() => void handleRollback(c.task_name, c.entity_key)}
                        disabled={busyAction !== null}
                        className="crm-btn-secondary py-1 px-2 text-[11px]"
                        title="Restore prior archived Champion version"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Rollback
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Configurable Background Retraining Schedule */}
          <div className="crm-card p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-[#E5EAED]">
              <div>
                <h4 className="text-sm font-semibold text-[#17232B] m-0 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#F47721]" />
                  Scheduled Retraining Governance ({taskName} / {entityKey})
                </h4>
                <p className="text-[11px] text-[#71808A] m-0 mt-0.5">
                  Schedules persist to PostgreSQL (mlops.retrain_schedules). Every run still passes evaluation gates before changing Champions.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap text-xs">
                <select
                  value={schedInterval}
                  onChange={(e) => setSchedInterval(Number(e.target.value))}
                  className="crm-input px-2.5 py-1.5 font-medium"
                >
                  <option value={60}>Every 1 Hour</option>
                  <option value={360}>Every 6 Hours</option>
                  <option value={1440}>Daily (24 Hours)</option>
                  <option value={10080}>Weekly (7 Days)</option>
                </select>
                <label className="inline-flex items-center gap-1.5 font-medium text-[#17232B] px-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={schedEnabled}
                    onChange={(e) => setSchedEnabled(e.target.checked)}
                    className="rounded border-[#E5EAED] accent-[#F47721]"
                  />
                  Enabled
                </label>
                <button
                  type="button"
                  onClick={() => void handleSaveSchedule()}
                  disabled={busyAction !== null}
                  className="crm-btn-primary"
                >
                  {busyAction === 'schedule' ? 'Saving...' : 'Save Schedule'}
                </button>
              </div>
            </div>
            {schedules.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                {schedules.map((s) => (
                  <div key={s.schedule_id} className="p-3 rounded-[8px] bg-[#F8FAFB] border border-[#E5EAED] space-y-1">
                    <div className="flex items-center justify-between font-semibold">
                      <span className="font-mono text-[#17232B]">{s.task_name} / {s.entity_key}</span>
                      <span className={s.enabled ? 'text-[#16A77A]' : 'text-[#71808A]'}>
                        {s.enabled ? 'Active' : 'Paused'}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#71808A]">
                      Cadence: every {Math.round(s.interval_minutes / 60)}h • Last: {s.last_status || 'never run'}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Drift Monitor */}
          {latestDrift && (
            <div className="crm-card p-5 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 pb-3 border-b border-[#E5EAED]">
                <div>
                  <h4 className="text-sm font-semibold text-[#17232B] m-0">
                    Latest Drift Audit — {latestDrift.task_name} ({latestDrift.entity_key})
                  </h4>
                  <p className="text-[11px] text-[#71808A] m-0">
                    Reference: {latestDrift.reference_window} vs Current: {latestDrift.current_window} • {latestDrift.summary}
                  </p>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-[4px] text-[11px] font-semibold uppercase ${
                    latestDrift.alert_level === 'healthy'
                      ? 'bg-[#EBF7F2] text-[#117A5A]'
                      : latestDrift.alert_level === 'warning'
                      ? 'bg-[#FEF3EC] text-[#B84F0B]'
                      : 'bg-[#FDECEC] text-[#B32828]'
                  }`}
                >
                  {latestDrift.alert_level} (Avg PSI {latestDrift.data_drift_psi})
                </span>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 border border-[#E2E7EB] rounded-[6px] bg-[#F9FAFB] divide-y lg:divide-y-0 lg:divide-x divide-[#E2E7EB]">
                {latestDrift.feature_drift_details.map((f) => (
                  <div key={f.feature} className="p-3 text-xs space-y-1">
                    <span className="font-mono font-medium text-[#17232B] block truncate">{f.feature}</span>
                    <div className="text-[11px] text-[#55646E] tabular-nums">PSI: <b>{f.psi}</b> · KS: <b>{f.ks_statistic}</b></div>
                    <div className="text-[10px] text-[#55646E] tabular-nums">Shift: {f.mean_shift_pct >= 0 ? '+' : ''}{f.mean_shift_pct}%</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Recent MLflow Experiments + Retraining Jobs */}
          {gateBlockedRunId && (
            <div className="p-4 rounded-[6px] bg-[#FEF3EC] border border-[#FCDDC8] text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-[#F47721] shrink-0 mt-0.5" />
                <div>
                  <strong className="text-[#17232B] block">Promotion safeguard blocked run</strong>
                  <span className="text-[#55646E]">{gateBlockedRunId.reason}</span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handlePromoteRun(gateBlockedRunId.runId, true)}
                  className="px-3 py-1.5 rounded-[6px] bg-[#D13939] text-white font-medium cursor-pointer"
                >
                  Confirm Override & Promote
                </button>
                <button
                  type="button"
                  onClick={() => setGateBlockedRunId(null)}
                  className="crm-btn-secondary"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="crm-card p-5">
              <h4 className="text-sm font-semibold text-[#17232B] m-0 pb-3 border-b border-[#E2E7EB]">
                Recent MLflow Tracked Runs
              </h4>
              <div className="divide-y divide-[#E2E7EB] max-h-64 overflow-y-auto text-xs">
                {(registryData?.recent_experiments || []).slice(0, 12).map((e) => (
                  <div key={e.run_id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-semibold text-[#17232B]">{e.model_name}</span>{' '}
                      <span className="font-mono text-[10px] text-[#55646E]">({e.task_name}/{e.entity_key})</span>
                      <div className="text-[11px] text-[#55646E] truncate">{e.promotion_reason}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="px-2 py-0.5 rounded-[4px] bg-[#F4F6F7] border border-[#E2E7EB] font-mono text-[10px]">
                        {e.promotion_status}
                      </span>
                      {!e.is_champion && (
                        <button
                          type="button"
                          onClick={() => void handlePromoteRun(e.run_id, false)}
                          disabled={busyAction !== null}
                          className="crm-btn-primary py-1 px-2 text-[10px]"
                        >
                          Promote
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="crm-card p-5">
              <h4 className="text-sm font-semibold text-[#17232B] m-0 pb-3 border-b border-[#E2E7EB]">
                Retraining Job History
              </h4>
              <div className="divide-y divide-[#E2E7EB] max-h-64 overflow-y-auto text-xs">
                {retrainJobs.length === 0 ? (
                  <p className="text-xs text-[#55646E] pt-3">No manual or scheduled retraining jobs recorded yet.</p>
                ) : (
                  retrainJobs.map((j) => (
                    <div key={j.job_id} className="py-2.5 space-y-1">
                      <div className="flex items-center justify-between font-semibold">
                        <span className="font-mono text-[#17232B]">{j.task_name} / {j.details?.entity_key || 'portfolio'}</span>
                        <span className="text-[#117A5A] uppercase text-[10px]">{j.status}</span>
                      </div>
                      <div className="text-[11px] text-[#55646E]">
                        {j.details?.promotion_reason || j.details?.error || `Evaluated ${j.candidate_count} candidates`}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
