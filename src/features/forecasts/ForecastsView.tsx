import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Sparkles,
  SlidersHorizontal,
  Download,
  Upload,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Info,
  ArrowLeftRight,
  Layers,
  X,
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
} from 'recharts';

import {
  mlopsForecastService,
  type CandidateEvaluationRow,
  type EvaluateTaskResponse,
  type ForecastingCatalogResponse,
  type OptionalModelStatus,
} from '../../services/mlops-forecast-service';
import { LoadingSpinner } from '../../components/feedback/LoadingSpinner';
import { ErrorBanner } from '../../components/feedback/ErrorBanner';
import { DatasetUploadModal } from '../../components/dataset/DatasetUploadModal';
import { useDatasetContext } from '../../context/DatasetContext';
import { ForecastingMlopsWorkspace } from './ForecastingMlopsWorkspace';
import { ForecastingFundamentalsView } from '../fundamentals/ForecastingFundamentalsView';
import type { ApiError } from '../../types/api';

const fmtVal = (v: number | null | undefined, digits = 1) => {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
  const num = Number(v);
  if (Math.abs(num) >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (Math.abs(num) >= 10_000) return `${(num / 1_000).toFixed(1)}k`;
  return num.toLocaleString(undefined, { maximumFractionDigits: digits });
};

const fmtPct = (v: number | null | undefined) =>
  v !== null && v !== undefined && Number.isFinite(Number(v)) ? `${Number(v).toFixed(1)}%` : '—';

const reliabilityBadge = (cand: CandidateEvaluationRow | null) => {
  const wape = cand?.metrics?.WAPE_pct;
  const mase = cand?.metrics?.MASE;
  if (wape === null || wape === undefined) return { label: 'Evaluated', cls: 'text-[#71808A]' };
  if (wape <= 15 && (mase === null || mase === undefined || mase < 1.0)) {
    return { label: 'High Accuracy', cls: 'text-[#16A77A]' };
  }
  if (wape <= 30 && (mase === null || mase === undefined || mase < 1.25)) {
    return { label: 'Reliable', cls: 'text-[#2867E8]' };
  }
  return { label: 'Volatile Series', cls: 'text-[#F47721]' };
};

type AdvancedSection = 'settings' | 'comparison' | 'explainability' | 'guide';

export const ForecastsView: React.FC = () => {
  const {
    uploadedInspection,
    uploadedMapping,
    uploadedAnalysis,
    updateUploadedAnalysis,
    clearUploadedDataset,
  } = useDatasetContext();

  const [catalog, setCatalog] = useState<ForecastingCatalogResponse | null>(null);
  const [scopeType, setScopeType] = useState<'demand_qty' | 'commodity_price'>('demand_qty');
  const [entityKey, setEntityKey] = useState<string>('portfolio');
  const [selectedEntityValue, setSelectedEntityValue] = useState<string>('__ALL__');

  const [evalData, setEvalData] = useState<EvaluateTaskResponse | null>(null);
  const [optionalModels, setOptionalModels] = useState<OptionalModelStatus[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<ApiError | string | null>(null);

  // Beginner-first defaults (manual model override & technical panels live inside Advanced Options)
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);
  const [advancedSection, setAdvancedSection] = useState<AdvancedSection>('settings');
  const [manualModel, setManualModel] = useState<string>('auto');
  const [compareModel, setCompareModel] = useState<string>('none');
  const [horizonMonths, setHorizonMonths] = useState<number>(12);
  const [ciDisplay, setCiDisplay] = useState<'both' | '80' | 'none'>('80');
  const [showUploadModal, setShowUploadModal] = useState<boolean>(false);
  const [isReanalyzingCustom, setIsReanalyzingCustom] = useState<boolean>(false);
  const [isLoadingExtraModel, setIsLoadingExtraModel] = useState<boolean>(false);
  const [previewResult, setPreviewResult] = useState<Awaited<
    ReturnType<typeof mlopsForecastService.previewModel>
  > | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState<boolean>(false);

  const isCustom = Boolean(uploadedAnalysis);

  // Load entity catalog once
  useEffect(() => {
    const controller = new AbortController();
    mlopsForecastService
      .getCatalog(controller.signal)
      .then((res) => setCatalog(res))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  // Load automatic backend evaluation & best model for ECCO datasets
  const loadBackendForecast = useCallback(
    async (signal?: AbortSignal) => {
      if (isCustom) return;
      setIsLoading(true);
      setError(null);
      try {
        const ev = await mlopsForecastService.evaluate(
          scopeType,
          entityKey,
          false,
          signal,
          undefined,
          false
        );
        setEvalData(ev);
        const opt = await mlopsForecastService
          .getOptionalModels(ev.history_months || 81, signal)
          .catch(() => ({ optional_models: [] }));
        setOptionalModels(opt.optional_models || []);
      } catch (err) {
        const apiErr = err as { kind?: string; name?: string; message?: string };
        if (signal?.aborted || apiErr?.kind === 'aborted' || apiErr?.name === 'AbortError') return;
        setError(apiErr?.message || 'Unable to generate automatic backend forecast.');
      } finally {
        if (!signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [isCustom, scopeType, entityKey]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadBackendForecast(controller.signal);

    const handleRefresh = () => void loadBackendForecast();
    window.addEventListener('ecco:refresh-data', handleRefresh);
    return () => {
      controller.abort();
      window.removeEventListener('ecco:refresh-data', handleRefresh);
    };
  }, [loadBackendForecast]);

  const handleScopeSwitch = (nextScope: 'demand_qty' | 'commodity_price') => {
    setScopeType(nextScope);
    setManualModel('auto');
    setCompareModel('none');
    setPreviewResult(null);
    if (nextScope === 'commodity_price') {
      const firstComm = catalog?.entities.commodity_price?.[0]?.entity_key ?? 'CMD01';
      setEntityKey(firstComm);
    } else {
      setEntityKey('portfolio');
    }
  };

  // Re-run backend analysis automatically when uploaded dataset options change
  const reanalyzeUploaded = async (
    nextEntityVal: string,
    nextHorizon: number,
    nextManualModel: string
  ) => {
    if (!uploadedInspection || !uploadedMapping) return;
    setIsReanalyzingCustom(true);
    setError(null);
    try {
      const analysis = await mlopsForecastService.analyzeUploadedDataset({
        dataset_id: uploadedInspection.dataset_id,
        date_col: uploadedMapping.date_col,
        target_col: uploadedMapping.target_col,
        entity_col: uploadedMapping.entity_col || null,
        entity_value: nextEntityVal,
        supplier_col: uploadedMapping.supplier_col || null,
        commodity_col: uploadedMapping.commodity_col || null,
        horizon_months: nextHorizon,
        manual_model: nextManualModel === 'auto' ? null : nextManualModel,
      });
      updateUploadedAnalysis(uploadedMapping, analysis);
    } catch (err) {
      setError((err as { message?: string })?.message || 'Failed to update custom dataset forecast.');
    } finally {
      setIsReanalyzingCustom(false);
    }
  };

  const rankingList: CandidateEvaluationRow[] = useMemo(() => {
    if (isCustom && uploadedAnalysis) return uploadedAnalysis.holdout_ranking || [];
    return evalData?.holdout_ranking || [];
  }, [isCustom, uploadedAnalysis, evalData]);

  const bestAutoCandidate = rankingList[0] ?? null;

  // All remaining applicable models from backend MODEL_CATALOG not yet in rankingList
  const additionalApplicableModels = useMemo(() => {
    const evaluatedSet = new Set(rankingList.map((r) => r.model));
    const historyCount = isCustom
      ? uploadedAnalysis?.data_quality?.monthly_points ?? 0
      : evalData?.history_months ?? 81;
    const seasonalOnly = new Set(['holt_winters', 'seasonal_naive', 'sarima', 'sarimax']);
    return (catalog?.models || []).filter(
      (m) => !evaluatedSet.has(m.model) && (historyCount >= 24 || !seasonalOnly.has(m.model))
    );
  }, [catalog, rankingList, isCustom, uploadedAnalysis, evalData]);

  const mergeEvaluatedModels = useCallback((extraEval: EvaluateTaskResponse) => {
    setEvalData((prev) => {
      if (!prev) return extraEval;
      const existingMap = new Map(prev.holdout_ranking.map((r) => [r.model, r]));
      extraEval.holdout_ranking.forEach((r) => existingMap.set(r.model, r));
      const mergedRanking = Array.from(existingMap.values()).sort((a, b) => {
        const wa = a.metrics.WAPE_pct ?? 9999;
        const wb = b.metrics.WAPE_pct ?? 9999;
        if (wa !== wb) return wa - wb;
        return (a.metrics.RMSE ?? 9e18) - (b.metrics.RMSE ?? 9e18);
      });

      const wfMap = new Map((prev.walk_forward_ranking || []).map((w) => [w.model, w]));
      (extraEval.walk_forward_ranking || []).forEach((w) => wfMap.set(w.model, w));
      const mergedWf = Array.from(wfMap.values()).sort(
        (a, b) => (a.summary.WAPE_pct ?? 9999) - (b.summary.WAPE_pct ?? 9999)
      );

      const extraByMonth = new Map(
        (extraEval.holdout_predictions || []).map((p) => [String(p.month), p])
      );
      const mergedPreds = (prev.holdout_predictions || []).map((p) => ({
        ...p,
        ...(extraByMonth.get(String(p.month)) || {}),
      }));

      return {
        ...prev,
        holdout_ranking: mergedRanking,
        walk_forward_ranking: mergedWf,
        holdout_predictions: mergedPreds,
      };
    });
  }, []);

  const handleSelectManualModel = async (nextM: string) => {
    const resolvedNext = nextM === 'auto' ? bestAutoCandidate?.model : nextM;
    if (resolvedNext && compareModel === resolvedNext) {
      setCompareModel('none');
    }
    if (isCustom) {
      setManualModel(nextM);
      await reanalyzeUploaded(selectedEntityValue, horizonMonths, nextM);
      return;
    }
    if (nextM === 'auto' || rankingList.some((r) => r.model === nextM)) {
      setPreviewResult(null);
      setManualModel(nextM);
      return;
    }
    // Any un-evaluated model triggers exploratory preview without altering ranking/champion
    await handleTryModel(nextM);
  };

  const handleTryModel = async (modelKey: string) => {
    if (!modelKey || modelKey === 'auto') {
      setPreviewResult(null);
      return;
    }
    setIsLoadingPreview(true);
    setError(null);
    try {
      if (modelKey === 'pytorch_lstm' || modelKey === 'pytorch_transformer') {
        const optRes = await mlopsForecastService.runOptionalModel({
          task_name: scopeType,
          entity_key: entityKey,
          model_key: modelKey,
          horizon: horizonMonths,
        });
        const holdMonths = (evalData?.holdout_predictions || []).slice(0, horizonMonths);
        const pts = holdMonths.map((hp, idx) => {
          const pred = Number(optRes.point_forecast[idx] ?? 0);
          return {
            month: String(hp.month).slice(0, 7),
            actual: Number(hp.actual ?? 0),
            predicted: pred,
            lower_80: pred,
            upper_80: pred,
            lower_95: pred,
            upper_95: pred,
          };
        });
        setPreviewResult({
          preview_only: true,
          validated: false,
          alters_champion: false,
          warning: 'Optional PyTorch sequence preview only — exploratory run isolated from benchmark ranking & MLflow.',
          task_name: scopeType,
          entity_key: entityKey,
          model: optRes.model,
          label: modelKey === 'pytorch_lstm' ? 'PyTorch LSTM Sequence Net' : 'Causal Transformer Encoder',
          model_family: 'deep_learning',
          interval_method: 'point_only',
          train_period: evalData?.holdout_train_period || '',
          preview_period: evalData?.holdout_eval_period || '',
          elapsed_seconds: 0,
          metrics: {
            n: pts.length,
            MAE: null,
            RMSE: null,
            WAPE_pct: null,
            MAPE_zero_safe_pct: null,
            sMAPE_pct: null,
            MASE: null,
            bias_pct: null,
            PICP_80_pct: null,
            PICP_95_pct: null,
            Winkler_80: null,
          },
          horizon_metrics: [],
          explainability: {
            model_name: optRes.model,
            model_family: 'deep_learning',
            explainability_supported: false,
            method: 'sequence_preview',
            message: `Trained locally for ${optRes.epochs} epochs on ${optRes.sequence_window}-month windows.`,
            plain_english_reasons: [],
            global_importance: [],
            local_explanations: [],
          },
          hyperparameters: { epochs: optRes.epochs, sequence_window: optRes.sequence_window },
          points: pts,
        });
        return;
      }

      const prevRes = await mlopsForecastService.previewModel({
        task_name: scopeType,
        entity_key: entityKey,
        model_name: modelKey,
        horizon: horizonMonths,
      });
      setPreviewResult(prevRes);
    } catch (err) {
      setError((err as { message?: string })?.message || `Unable to preview ${modelKey} on this series.`);
    } finally {
      setIsLoadingPreview(false);
    }
  };

  const handleValidateSingleModel = async (modelKey: string) => {
    setIsLoadingExtraModel(true);
    setError(null);
    try {
      const extra = await mlopsForecastService.evaluate(
        scopeType,
        entityKey,
        false,
        undefined,
        [modelKey],
        false
      );
      mergeEvaluatedModels(extra);
      setPreviewResult(null);
      setManualModel(modelKey);
    } catch (err) {
      setError((err as { message?: string })?.message || `Unable to formally validate ${modelKey}.`);
    } finally {
      setIsLoadingExtraModel(false);
    }
  };

  const handleEvaluateRemainingModels = async () => {
    if (additionalApplicableModels.length === 0) return;
    setIsLoadingExtraModel(true);
    setError(null);
    try {
      const keys = additionalApplicableModels.map((m) => m.model);
      const extra = await mlopsForecastService.evaluate(
        scopeType,
        entityKey,
        false,
        undefined,
        keys,
        false
      );
      mergeEvaluatedModels(extra);
      setPreviewResult(null);
    } catch (err) {
      setError((err as { message?: string })?.message || 'Unable to evaluate remaining models.');
    } finally {
      setIsLoadingExtraModel(false);
    }
  };

  const activeCandidate: CandidateEvaluationRow | null = useMemo(() => {
    if (isCustom && uploadedAnalysis?.selected_model) {
      return uploadedAnalysis.selected_model;
    }
    if (!rankingList.length) return null;
    if (manualModel === 'auto') return rankingList[0];
    return rankingList.find((r) => r.model === manualModel) ?? rankingList[0];
  }, [isCustom, uploadedAnalysis, rankingList, manualModel]);

  const effectivePrimaryKey = useMemo(() => {
    if (!isCustom && previewResult) return previewResult.model;
    return activeCandidate?.model ?? '';
  }, [isCustom, previewResult, activeCandidate]);

  const compareCandidate: CandidateEvaluationRow | null = useMemo(() => {
    if (!compareModel || compareModel === 'none') return null;
    if (compareModel === effectivePrimaryKey) return null;
    return rankingList.find((r) => r.model === compareModel) ?? null;
  }, [compareModel, effectivePrimaryKey, rankingList]);

  const compareHorizonMap = useMemo(() => {
    const map = new Map<string, number>();
    if (!compareCandidate?.horizon_metrics) return map;
    for (const hm of compareCandidate.horizon_metrics) {
      const val = hm.predicted ?? hm.forecast;
      if (val !== undefined && val !== null && Number.isFinite(Number(val))) {
        map.set(String(hm.month).slice(0, 7), Number(val));
      }
    }
    return map;
  }, [compareCandidate]);

  const entityOptions = useMemo(() => {
    if (!catalog) return [];
    return scopeType === 'commodity_price'
      ? catalog.entities.commodity_price
      : catalog.entities.procurement;
  }, [catalog, scopeType]);

  const selectedEntityLabel = useMemo(() => {
    if (isCustom && uploadedAnalysis) {
      return `${uploadedAnalysis.filename} (${uploadedAnalysis.entity_label})`;
    }
    const found = entityOptions.find((e) => e.entity_key === entityKey);
    return found ? found.label : entityKey === 'portfolio' ? 'Portfolio Total (All SKUs)' : entityKey;
  }, [isCustom, uploadedAnalysis, entityOptions, entityKey]);

  const chartData = useMemo(() => {
    if (isCustom && uploadedAnalysis) {
      return uploadedAnalysis.chart_series.map((p) => {
        const mKey = String(p.month).slice(0, 7);
        return {
          month: p.month,
          actual: p.actual,
          predicted: p.future_forecast ?? p.holdout_predicted,
          comparePredicted: compareCandidate ? compareHorizonMap.get(mKey) : undefined,
          l80: ciDisplay === 'none' ? undefined : p.l80,
          u80: ciDisplay === 'none' ? undefined : p.u80,
          l95: ciDisplay === 'both' ? p.l95 : undefined,
          u95: ciDisplay === 'both' ? p.u95 : undefined,
        };
      });
    }
    if (!evalData || !activeCandidate) return [];
    const hist = (evalData.history_tail || []).map((h) => ({
      month: h.month.slice(0, 7),
      actual: Number(h.actual),
      predicted: undefined as number | undefined,
      comparePredicted: undefined as number | undefined,
      l80: undefined as number | undefined,
      u80: undefined as number | undefined,
      l95: undefined as number | undefined,
      u95: undefined as number | undefined,
    }));
    const cKey = compareCandidate?.model;
    if (previewResult) {
      const predRowsByMonth = new Map(
        (evalData.holdout_predictions || []).map((hp) => [String(hp.month).slice(0, 7), hp])
      );
      const hold = previewResult.points.slice(0, horizonMonths).map((p) => {
        const mStr = String(p.month).slice(0, 7);
        const matchRow = predRowsByMonth.get(mStr);
        const cmpVal =
          cKey && matchRow && matchRow[cKey] !== undefined
            ? Number(matchRow[cKey])
            : compareCandidate
            ? compareHorizonMap.get(mStr)
            : undefined;
        return {
          month: mStr,
          actual: p.actual,
          predicted: p.predicted,
          comparePredicted: cmpVal,
          l80: ciDisplay !== 'none' ? p.lower_80 : undefined,
          u80: ciDisplay !== 'none' ? p.upper_80 : undefined,
          l95: ciDisplay === 'both' ? p.lower_95 : undefined,
          u95: ciDisplay === 'both' ? p.upper_95 : undefined,
        };
      });
      return [...hist, ...hold];
    }
    const mKey = activeCandidate.model;
    const hold = (evalData.holdout_predictions || []).slice(0, horizonMonths).map((p) => {
      const mStr = String(p.month).slice(0, 7);
      const cmpVal =
        cKey && p[cKey] !== undefined
          ? Number(p[cKey])
          : compareCandidate
          ? compareHorizonMap.get(mStr)
          : undefined;
      return {
        month: mStr,
        actual: p.actual !== undefined ? Number(p.actual) : undefined,
        predicted: p[mKey] !== undefined ? Number(p[mKey]) : undefined,
        comparePredicted: cmpVal,
        l80: ciDisplay !== 'none' && p[`${mKey}__l80`] !== undefined ? Number(p[`${mKey}__l80`]) : undefined,
        u80: ciDisplay !== 'none' && p[`${mKey}__u80`] !== undefined ? Number(p[`${mKey}__u80`]) : undefined,
        l95: ciDisplay === 'both' && p[`${mKey}__l95`] !== undefined ? Number(p[`${mKey}__l95`]) : undefined,
        u95: ciDisplay === 'both' && p[`${mKey}__u95`] !== undefined ? Number(p[`${mKey}__u95`]) : undefined,
      };
    });
    return [...hist, ...hold];
  }, [
    isCustom,
    uploadedAnalysis,
    evalData,
    activeCandidate,
    horizonMonths,
    ciDisplay,
    previewResult,
    compareCandidate,
    compareHorizonMap,
  ]);

  const totalPredicted = useMemo(() => {
    if (isCustom && uploadedAnalysis) {
      return (uploadedAnalysis.future_forecast || []).reduce((s, r) => s + Number(r.forecast || 0), 0);
    }
    if (previewResult) {
      return previewResult.points.slice(0, horizonMonths).reduce((s, r) => s + Number(r.predicted || 0), 0);
    }
    if (!evalData || !activeCandidate) return null;
    const mKey = activeCandidate.model;
    return (evalData.holdout_predictions || [])
      .slice(0, horizonMonths)
      .reduce((s, r) => s + Number(r[mKey] || 0), 0);
  }, [isCustom, uploadedAnalysis, evalData, activeCandidate, horizonMonths, previewResult]);

  const totalActual = useMemo(() => {
    if (isCustom || !evalData) return null;
    return (evalData.holdout_predictions || [])
      .slice(0, horizonMonths)
      .reduce((s, r) => s + Number(r.actual || 0), 0);
  }, [isCustom, evalData, horizonMonths]);

  const forecastTableRows = useMemo(() => {
    if (isCustom && uploadedAnalysis) {
      return (uploadedAnalysis.future_forecast || []).map((f) => ({
        month: f.month,
        actual: undefined as number | undefined,
        predicted: f.forecast,
        comparePredicted: undefined as number | undefined,
        lower_80: f.lower_80,
        upper_80: f.upper_80,
      }));
    }
    const cKey = compareCandidate?.model;
    if (previewResult) {
      const predRowsByMonth = new Map(
        (evalData?.holdout_predictions || []).map((hp) => [String(hp.month).slice(0, 7), hp])
      );
      return previewResult.points.slice(0, horizonMonths).map((p) => {
        const mStr = String(p.month).slice(0, 7);
        const matchRow = predRowsByMonth.get(mStr);
        const cmpVal =
          cKey && matchRow && matchRow[cKey] !== undefined
            ? Number(matchRow[cKey])
            : compareCandidate
            ? compareHorizonMap.get(mStr)
            : undefined;
        return {
          month: mStr,
          actual: p.actual,
          predicted: p.predicted,
          comparePredicted: cmpVal,
          lower_80: p.lower_80,
          upper_80: p.upper_80,
        };
      });
    }
    if (!evalData || !activeCandidate) return [];
    const mKey = activeCandidate.model;
    return (evalData.holdout_predictions || []).slice(0, horizonMonths).map((p) => {
      const mStr = String(p.month).slice(0, 7);
      const cmpVal =
        cKey && p[cKey] !== undefined
          ? Number(p[cKey])
          : compareCandidate
          ? compareHorizonMap.get(mStr)
          : undefined;
      return {
        month: mStr,
        actual: p.actual !== undefined ? Number(p.actual) : undefined,
        predicted: p[mKey] !== undefined ? Number(p[mKey]) : 0,
        comparePredicted: cmpVal,
        lower_80: p[`${mKey}__l80`] !== undefined ? Number(p[`${mKey}__l80`]) : undefined,
        upper_80: p[`${mKey}__u80`] !== undefined ? Number(p[`${mKey}__u80`]) : undefined,
      };
    });
  }, [
    isCustom,
    uploadedAnalysis,
    evalData,
    activeCandidate,
    horizonMonths,
    previewResult,
    compareCandidate,
    compareHorizonMap,
  ]);

  const modelDiffSummary = useMemo(() => {
    if (!compareCandidate) return null;
    const primaryLabel = !isCustom && previewResult ? previewResult.label : activeCandidate?.label;
    const primaryMetrics = !isCustom && previewResult ? previewResult.metrics : activeCandidate?.metrics;
    if (!primaryLabel || !primaryMetrics) return null;

    const pWape = primaryMetrics.WAPE_pct;
    const cWape = compareCandidate.metrics.WAPE_pct;
    const wapeDiff =
      pWape !== null && pWape !== undefined && cWape !== null && cWape !== undefined
        ? Number((cWape - pWape).toFixed(2))
        : null;

    const pMae = primaryMetrics.MAE;
    const cMae = compareCandidate.metrics.MAE;
    const maeDiff =
      pMae !== null && pMae !== undefined && cMae !== null && cMae !== undefined
        ? Number((cMae - pMae).toFixed(2))
        : null;

    const pRmse = primaryMetrics.RMSE;
    const cRmse = compareCandidate.metrics.RMSE;
    const rmseDiff =
      pRmse !== null && pRmse !== undefined && cRmse !== null && cRmse !== undefined
        ? Number((cRmse - pRmse).toFixed(2))
        : null;

    let volumeDiff: number | null = null;
    let volumeDiffPct: number | null = null;
    if (!isCustom) {
      const cmpTotal = forecastTableRows.reduce(
        (acc, r) => acc + (r.comparePredicted !== undefined ? Number(r.comparePredicted) : 0),
        0
      );
      const priTotal = forecastTableRows.reduce((acc, r) => acc + Number(r.predicted || 0), 0);
      const hasCmp = forecastTableRows.some((r) => r.comparePredicted !== undefined);
      if (hasCmp) {
        volumeDiff = priTotal - cmpTotal;
        volumeDiffPct = Math.abs(cmpTotal) > 1e-6 ? ((priTotal - cmpTotal) / Math.abs(cmpTotal)) * 100 : null;
      }
    } else if (activeCandidate?.horizon_metrics?.length && compareCandidate.horizon_metrics?.length) {
      const priTotal = activeCandidate.horizon_metrics.reduce(
        (acc, h) => acc + Number(h.predicted ?? h.forecast ?? 0),
        0
      );
      const cmpTotal = compareCandidate.horizon_metrics.reduce(
        (acc, h) => acc + Number(h.predicted ?? h.forecast ?? 0),
        0
      );
      volumeDiff = priTotal - cmpTotal;
      volumeDiffPct = Math.abs(cmpTotal) > 1e-6 ? ((priTotal - cmpTotal) / Math.abs(cmpTotal)) * 100 : null;
    }

    return {
      primaryLabel,
      primaryMetrics,
      compareLabel: compareCandidate.label,
      compareMetrics: compareCandidate.metrics,
      wapeDiff,
      maeDiff,
      rmseDiff,
      volumeDiff,
      volumeDiffPct,
    };
  }, [isCustom, previewResult, activeCandidate, compareCandidate, forecastTableRows]);

  const horizonCompareData = useMemo(() => {
    const primaryHm = activeCandidate?.horizon_metrics || [];
    if (primaryHm.length === 0) return [];
    const cmpByStep = new Map(
      (compareCandidate?.horizon_metrics || []).map((h) => [h.horizon_step, h.pct_error])
    );
    return primaryHm.map((h) => ({
      horizon_step: h.horizon_step,
      month: h.month,
      pct_error: h.pct_error,
      compare_pct_error: compareCandidate ? (cmpByStep.get(h.horizon_step) ?? null) : null,
    }));
  }, [activeCandidate, compareCandidate]);

  const observations: string[] = useMemo(() => {
    if (isCustom && uploadedAnalysis) return uploadedAnalysis.observations;
    if (!evalData || !activeCandidate) return [];
    const items: string[] = [
      `Demand profile is classified as ${evalData.demand_regime.regime} across ${evalData.history_months} monthly observations (${evalData.history_period}).`,
      manualModel === 'auto'
        ? `Backend validation automatically chose ${activeCandidate.label} as best performer (${fmtPct(activeCandidate.metrics.WAPE_pct)} holdout error).`
        : `Manual override active: showing ${activeCandidate.label} instead of automatic pick (${bestAutoCandidate?.label}).`,
    ];
    if (activeCandidate.explainability?.plain_english_reasons?.length) {
      items.push(...activeCandidate.explainability.plain_english_reasons.slice(0, 2));
    }
    return items;
  }, [isCustom, uploadedAnalysis, evalData, activeCandidate, manualModel, bestAutoCandidate]);

  const handleDownloadCustomCsv = () => {
    if (!uploadedAnalysis) return;
    const header = 'month,forecast,lower_80,upper_80,lower_95,upper_95\n';
    const rows = uploadedAnalysis.future_forecast
      .map((r) => `${r.month},${r.forecast},${r.lower_80},${r.upper_80},${r.lower_95},${r.upper_95}`)
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `forecast_${uploadedAnalysis.filename.replace(/\W+/g, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const rel = reliabilityBadge(activeCandidate);
  const displayedLabel =
    !isCustom && previewResult
      ? previewResult.label
      : activeCandidate?.label || 'Selecting...';
  const displayedWape =
    !isCustom && previewResult
      ? previewResult.metrics.WAPE_pct
      : activeCandidate?.metrics?.WAPE_pct;
  const displayedRel = useMemo(() => {
    if (!isCustom && previewResult) {
      if (
        previewResult.metrics.WAPE_pct !== null &&
        previewResult.metrics.WAPE_pct !== undefined &&
        activeCandidate
      ) {
        return reliabilityBadge({
          ...activeCandidate,
          metrics: previewResult.metrics,
        });
      }
      return { label: 'Exploratory Preview', cls: 'text-[#F47721]' };
    }
    return rel;
  }, [isCustom, previewResult, activeCandidate, rel]);
  const originLineMonth = useMemo(() => {
    if (isCustom && uploadedAnalysis?.future_forecast?.[0]) {
      return uploadedAnalysis.future_forecast[0].month;
    }
    return evalData?.holdout_eval_period?.split(' ')[0]?.slice(0, 7);
  }, [isCustom, uploadedAnalysis, evalData]);

  return (
    <div className="space-y-5">
      {error && <ErrorBanner error={error} onRetry={() => void loadBackendForecast()} />}

      {/* Simple Selection Bar */}
      <div className="bg-white border border-[#E5EAED] rounded-[16px] p-4 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          {!isCustom ? (
            <>
              <div className="flex items-center bg-[#F4F6F7] p-1 rounded-[10px] border border-[#E5EAED]">
                <button
                  type="button"
                  onClick={() => handleScopeSwitch('demand_qty')}
                  className={`px-3 py-1.5 rounded-[8px] text-xs font-bold cursor-pointer ${
                    scopeType === 'demand_qty'
                      ? 'bg-[#202B32] text-white'
                      : 'text-[#71808A] hover:text-[#17232B]'
                  }`}
                >
                  Product & SKU Demand
                </button>
                <button
                  type="button"
                  onClick={() => handleScopeSwitch('commodity_price')}
                  className={`px-3 py-1.5 rounded-[8px] text-xs font-bold cursor-pointer ${
                    scopeType === 'commodity_price'
                      ? 'bg-[#202B32] text-white'
                      : 'text-[#71808A] hover:text-[#17232B]'
                  }`}
                >
                  Commodity Prices
                </button>
              </div>

              <select
                value={entityKey}
                onChange={(e) => {
                  setManualModel('auto');
                  setCompareModel('none');
                  setPreviewResult(null);
                  setEntityKey(e.target.value);
                }}
                className="border border-[#E5EAED] rounded-[10px] px-3 py-2 text-xs font-semibold text-[#17232B] bg-white focus:outline-none focus:border-[#F47721] max-w-[290px]"
                aria-label="Select product SKU or commodity"
              >
                {entityOptions.length === 0 ? (
                  <option value={entityKey}>
                    {entityKey === 'portfolio' ? 'Portfolio Total (All SKUs)' : entityKey}
                  </option>
                ) : (
                  entityOptions.map((opt) => (
                    <option key={opt.entity_key} value={opt.entity_key}>
                      {opt.label}
                    </option>
                  ))
                )}
              </select>
            </>
          ) : (
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="px-3 py-1.5 rounded-[10px] bg-[#EBF7F2] text-[#16A77A] text-xs font-extrabold border border-[#16A77A]/25">
                Uploaded: {uploadedAnalysis!.filename}
              </span>
              {uploadedInspection && uploadedInspection.entity_options.length > 0 && (
                <select
                  value={selectedEntityValue}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setCompareModel('none');
                    setSelectedEntityValue(nextVal);
                    void reanalyzeUploaded(nextVal, horizonMonths, manualModel);
                  }}
                  className="border border-[#E5EAED] rounded-[10px] px-3 py-1.5 text-xs font-semibold text-[#17232B] bg-white"
                >
                  <option value="__ALL__">All Items (Total)</option>
                  {uploadedInspection.entity_options.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={() => {
                  setManualModel('auto');
                  setCompareModel('none');
                  setPreviewResult(null);
                  clearUploadedDataset();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold border border-[#E5EAED] bg-[#F8FAFB] hover:bg-[#E5EAED] text-[#17232B] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Back to ECCO Data
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowUploadModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[10px] text-xs font-bold bg-[#F4F6F7] hover:bg-[#E5EAED] text-[#17232B] border border-[#E5EAED] cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-[#F47721]" />
            Upload CSV / Excel
          </button>
        </div>

        <div className="flex items-center gap-2 flex-wrap justify-end">
          {isCustom ? (
            <button
              type="button"
              onClick={handleDownloadCustomCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[10px] text-xs font-bold bg-white hover:bg-[#F4F6F7] text-[#17232B] border border-[#E5EAED] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#2867E8]" />
              Export CSV
            </button>
          ) : (
            <>
              <a
                href={mlopsForecastService.getExportUrl({
                  taskName: scopeType,
                  entityKey,
                  model: activeCandidate?.model,
                  horizonMonths,
                  format: 'csv',
                })}
                download
                className="inline-flex items-center gap-1 px-3 py-2 rounded-[10px] text-xs font-bold bg-white hover:bg-[#F4F6F7] text-[#17232B] border border-[#E5EAED]"
              >
                <Download className="w-3.5 h-3.5 text-[#2867E8]" />
                CSV
              </a>
              <a
                href={mlopsForecastService.getExportUrl({
                  taskName: scopeType,
                  entityKey,
                  model: activeCandidate?.model,
                  horizonMonths,
                  format: 'xlsx',
                })}
                download
                className="inline-flex items-center gap-1 px-3 py-2 rounded-[10px] text-xs font-bold bg-white hover:bg-[#F4F6F7] text-[#17232B] border border-[#E5EAED]"
              >
                <Download className="w-3.5 h-3.5 text-[#16A77A]" />
                Excel
              </a>
            </>
          )}

          <button
            type="button"
            onClick={() => setShowAdvanced((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-[10px] text-xs font-bold border transition-colors cursor-pointer ${
              showAdvanced
                ? 'bg-[#202B32] text-white border-[#202B32]'
                : 'bg-white text-[#17232B] border-[#E5EAED] hover:bg-[#F4F6F7]'
            }`}
            aria-expanded={showAdvanced}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#F47721]" />
            <span>Advanced Options</span>
            {rankingList.length > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-extrabold ${
                  showAdvanced
                    ? 'bg-white/15 text-[#F47721]'
                    : 'bg-[#FEF3EC] text-[#F47721]'
                }`}
              >
                {rankingList.length} models
              </span>
            )}
            {showAdvanced ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {isLoading && !isCustom ? (
        <LoadingSpinner message="Inspecting history, testing eligible models, and selecting best forecast..." />
      ) : isReanalyzingCustom ? (
        <LoadingSpinner message="Re-evaluating models in backend for selected series..." />
      ) : isCustom && uploadedAnalysis && !uploadedAnalysis.can_forecast ? (
        <div className="bg-white border border-[#F47721]/40 rounded-[16px] p-6 space-y-3 text-xs">
          <div className="flex items-center gap-2 text-[#F47721] font-extrabold text-sm">
            <AlertTriangle className="w-5 h-5" />
            Insufficient History for Reliable Forecasting
          </div>
          <p className="text-[#71808A] m-0">
            {uploadedAnalysis.disabled_reasons.join(' ')}
          </p>
        </div>
      ) : (
        <>
          {/* Expandable Advanced Options Workbench (rendered directly below top bar for immediate visibility) */}
          {showAdvanced && (
            <div className="bg-white border border-[#202B32]/25 rounded-[16px] p-5 shadow-sm space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E5EAED]">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-extrabold text-[#17232B] m-0">
                      Advanced Options — Auto-Validated Models & Comparison
                    </h3>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-[#FEF3EC] text-[#F47721]">
                      {rankingList.length} Validated on Dataset
                    </span>
                  </div>
                  <p className="text-xs text-[#71808A] m-0 mt-0.5">
                    Compare how every model validated for this dataset performs, switch the active model, or overlay a second model on the chart below.{' '}
                    <Link to="/diagnostics?tab=eda" className="text-[#F47721] font-semibold hover:underline">
                      Open Data & Diagnostics
                    </Link>
                    .
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'settings', label: 'Dataset Models & Compare' },
                      { id: 'comparison', label: 'Benchmark Table & Backtesting' },
                      ...(!isCustom
                        ? [{ id: 'explainability', label: 'Explainability (SHAP)' }]
                        : []),
                      { id: 'guide', label: 'Forecasting Guide' },
                    ] as Array<{ id: AdvancedSection; label: string }>
                  ).map((sec) => (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => setAdvancedSection(sec.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                        advancedSection === sec.id
                          ? 'bg-[#F47721] text-white'
                          : 'bg-[#F4F6F7] text-[#17232B] hover:bg-[#E5EAED]'
                      }`}
                    >
                      {sec.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setShowAdvanced(false)}
                    className="p-1.5 rounded-lg text-[#71808A] hover:text-[#17232B] hover:bg-[#F4F6F7] cursor-pointer"
                    aria-label="Close Advanced Options"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {advancedSection === 'settings' && (
                <div className="space-y-4 text-xs">
                  {/* Dataset Validation Context Strip */}
                  <div className="p-3 rounded-[12px] bg-[#F8FAFB] border border-[#E5EAED] flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#71808A]">
                      <span className="inline-flex items-center gap-1 font-extrabold text-[#17232B]">
                        <Layers className="w-3.5 h-3.5 text-[#F47721]" />
                        Dataset Profile:
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-white border border-[#E5EAED] font-semibold text-[#17232B]">
                        Regime:{' '}
                        {isCustom
                          ? uploadedAnalysis?.data_quality.demand_regime.regime
                          : evalData?.demand_regime.regime}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-white border border-[#E5EAED] font-semibold text-[#17232B]">
                        History:{' '}
                        {isCustom
                          ? `${uploadedAnalysis?.data_quality.monthly_points ?? 0}M`
                          : `${evalData?.history_months ?? 0}M`}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-white border border-[#E5EAED] font-semibold text-[#17232B]">
                        Holdout:{' '}
                        {isCustom
                          ? uploadedAnalysis?.holdout_period || 'Latest holdout'
                          : evalData?.holdout_eval_period}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-[#EBF7F2] text-[#16A77A] font-bold">
                        Auto Champion: {bestAutoCandidate?.label || '—'} ({fmtPct(bestAutoCandidate?.metrics?.WAPE_pct)} WAPE)
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {!compareCandidate && rankingList.length >= 2 && (
                        <button
                          type="button"
                          onClick={() => {
                            const runner =
                              rankingList.find((r) => r.model !== effectivePrimaryKey) ?? null;
                            if (runner) setCompareModel(runner.model);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#EBF2FE] hover:bg-[#DCE8FD] text-[#2867E8] font-bold border border-[#2867E8]/25 cursor-pointer"
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" />
                          Compare vs Runner-Up
                        </button>
                      )}
                      {!isCustom && additionalApplicableModels.length > 0 && (
                        <button
                          type="button"
                          disabled={isLoadingExtraModel}
                          onClick={() => void handleEvaluateRemainingModels()}
                          className="px-3 py-1.5 rounded-lg bg-[#202B32] hover:bg-[#17232B] text-white font-bold cursor-pointer disabled:opacity-50"
                        >
                          {isLoadingExtraModel
                            ? 'Validating All Models...'
                            : `Validate All +${additionalApplicableModels.length} Models`}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Interactive Grid of All Models Auto-Validated on This Dataset */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-extrabold text-[#17232B]">
                        Auto-Validated Models for This Dataset ({rankingList.length})
                      </span>
                      <span className="text-[11px] text-[#71808A]">
                        Click <strong className="text-[#F47721]">Set Primary</strong> to forecast with that model, or{' '}
                        <strong className="text-[#2867E8]">Compare</strong> to overlay its curve on the chart.
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
                      {rankingList.map((cand, idx) => {
                        const isPrimary = !(!isCustom && previewResult) && activeCandidate?.model === cand.model;
                        const isComparing = compareCandidate?.model === cand.model;
                        const bestWape = bestAutoCandidate?.metrics?.WAPE_pct;
                        const candWape = cand.metrics?.WAPE_pct;
                        const deltaPts =
                          idx > 0 &&
                          bestWape !== null &&
                          bestWape !== undefined &&
                          candWape !== null &&
                          candWape !== undefined
                            ? candWape - bestWape
                            : null;

                        return (
                          <div
                            key={cand.model}
                            className={`rounded-[12px] p-3 border transition-colors flex flex-col justify-between gap-2.5 ${
                              isPrimary
                                ? 'bg-[#FEF3EC]/80 border-[#F47721]'
                                : isComparing
                                ? 'bg-[#EBF2FE]/70 border-[#2867E8]'
                                : 'bg-white border-[#E5EAED] hover:border-[#71808A]/50'
                            }`}
                          >
                            <div className="space-y-1">
                              <div className="flex items-start justify-between gap-1.5">
                                <div className="font-extrabold text-[#17232B] leading-snug">
                                  #{idx + 1} {cand.label}
                                </div>
                                <span className="px-1.5 py-0.5 rounded bg-[#F4F6F7] text-[#71808A] font-mono text-[10px] shrink-0">
                                  {cand.model_family}
                                </span>
                              </div>
                              <div className="flex items-baseline justify-between gap-2 pt-0.5">
                                <span className="font-mono font-extrabold text-sm text-[#16A77A]">
                                  {fmtPct(cand.metrics.WAPE_pct)} WAPE
                                </span>
                                <span className="text-[10px] font-semibold text-[#71808A]">
                                  {idx === 0
                                    ? 'Best Auto Pick'
                                    : deltaPts !== null
                                    ? `+${deltaPts.toFixed(1)} pts vs #1`
                                    : 'Validated'}
                                </span>
                              </div>
                              <div className="flex items-center gap-3 text-[10px] text-[#71808A] font-mono">
                                <span>MAE {fmtVal(cand.metrics.MAE)}</span>
                                <span>RMSE {fmtVal(cand.metrics.RMSE)}</span>
                                <span>MASE {cand.metrics.MASE ?? '—'}</span>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 pt-1 border-t border-[#E5EAED]/70">
                              <button
                                type="button"
                                disabled={isPrimary || isReanalyzingCustom || isLoadingExtraModel}
                                onClick={() =>
                                  void handleSelectManualModel(idx === 0 ? 'auto' : cand.model)
                                }
                                className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-bold transition-colors ${
                                  isPrimary
                                    ? 'bg-[#F47721] text-white cursor-default'
                                    : 'bg-[#F4F6F7] hover:bg-[#E5EAED] text-[#17232B] cursor-pointer'
                                }`}
                              >
                                {isPrimary ? 'Primary Active' : 'Set Primary'}
                              </button>
                              <button
                                type="button"
                                disabled={effectivePrimaryKey === cand.model}
                                onClick={() =>
                                  setCompareModel((prev) => (prev === cand.model ? 'none' : cand.model))
                                }
                                className={`py-1.5 px-2.5 rounded-lg text-[11px] font-bold border transition-colors ${
                                  effectivePrimaryKey === cand.model
                                    ? 'bg-[#F8FAFB] text-[#9AA5B1] border-[#E5EAED] cursor-not-allowed'
                                    : isComparing
                                    ? 'bg-[#2867E8] text-white border-[#2867E8] cursor-pointer'
                                    : 'bg-white hover:bg-[#EBF2FE] text-[#2867E8] border-[#2867E8]/35 cursor-pointer'
                                }`}
                              >
                                {isComparing ? 'Comparing' : 'Compare'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Live Side-by-Side Model Difference Strip */}
                  {modelDiffSummary && compareCandidate && (
                    <div className="p-3.5 rounded-[12px] bg-[#EBF2FE]/60 border border-[#2867E8]/30 space-y-2.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <ArrowLeftRight className="w-4 h-4 text-[#2867E8]" />
                          <strong className="text-[#17232B]">
                            Dataset Model Difference:{' '}
                            <span className="text-[#F47721]">{modelDiffSummary.primaryLabel}</span> vs{' '}
                            <span className="text-[#2867E8]">{modelDiffSummary.compareLabel}</span>
                          </strong>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isReanalyzingCustom || isLoadingExtraModel}
                            onClick={() => {
                              const prevPrimary = effectivePrimaryKey;
                              const nextPrimary = compareCandidate.model;
                              setCompareModel(prevPrimary || 'none');
                              void handleSelectManualModel(nextPrimary);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-white hover:bg-[#F8FAFB] text-[#17232B] font-bold border border-[#E5EAED] cursor-pointer text-[11px]"
                          >
                            Swap Primary & Compare
                          </button>
                          <button
                            type="button"
                            onClick={() => setCompareModel('none')}
                            className="px-2.5 py-1 rounded-lg bg-white hover:bg-[#F8FAFB] text-[#71808A] font-bold border border-[#E5EAED] cursor-pointer text-[11px]"
                          >
                            Clear Compare
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[11px]">
                        <div className="p-2.5 rounded-lg bg-white border border-[#E5EAED]">
                          <span className="text-[#71808A] block font-semibold">WAPE Error Difference</span>
                          <strong className="font-mono text-[#17232B] text-xs">
                            {fmtPct(modelDiffSummary.primaryMetrics.WAPE_pct)} vs{' '}
                            {fmtPct(modelDiffSummary.compareMetrics.WAPE_pct)}
                          </strong>
                          {modelDiffSummary.wapeDiff !== null && (
                            <span
                              className={`block font-bold mt-0.5 ${
                                modelDiffSummary.wapeDiff >= 0 ? 'text-[#16A77A]' : 'text-[#F47721]'
                              }`}
                            >
                              {modelDiffSummary.wapeDiff >= 0
                                ? `Primary lower error by ${modelDiffSummary.wapeDiff.toFixed(2)} pts`
                                : `Compare lower error by ${Math.abs(modelDiffSummary.wapeDiff).toFixed(2)} pts`}
                            </span>
                          )}
                        </div>

                        <div className="p-2.5 rounded-lg bg-white border border-[#E5EAED]">
                          <span className="text-[#71808A] block font-semibold">MAE Difference</span>
                          <strong className="font-mono text-[#17232B] text-xs">
                            {fmtVal(modelDiffSummary.primaryMetrics.MAE)} vs{' '}
                            {fmtVal(modelDiffSummary.compareMetrics.MAE)}
                          </strong>
                          {modelDiffSummary.maeDiff !== null && (
                            <span className="block text-[#71808A] font-mono mt-0.5">
                              Delta: {modelDiffSummary.maeDiff >= 0 ? '-' : '+'}
                              {fmtVal(Math.abs(modelDiffSummary.maeDiff))}
                            </span>
                          )}
                        </div>

                        <div className="p-2.5 rounded-lg bg-white border border-[#E5EAED]">
                          <span className="text-[#71808A] block font-semibold">RMSE & MASE</span>
                          <strong className="font-mono text-[#17232B] text-xs">
                            {fmtVal(modelDiffSummary.primaryMetrics.RMSE)} vs{' '}
                            {fmtVal(modelDiffSummary.compareMetrics.RMSE)}
                          </strong>
                          <span className="block text-[#71808A] font-mono mt-0.5">
                            MASE: {modelDiffSummary.primaryMetrics.MASE ?? '—'} vs{' '}
                            {modelDiffSummary.compareMetrics.MASE ?? '—'}
                          </span>
                        </div>

                        <div className="p-2.5 rounded-lg bg-white border border-[#E5EAED]">
                          <span className="text-[#71808A] block font-semibold">
                            Holdout Forecast Volume Diff
                          </span>
                          <strong className="font-mono text-[#17232B] text-xs">
                            {modelDiffSummary.volumeDiff !== null
                              ? `${modelDiffSummary.volumeDiff >= 0 ? '+' : '-'}${fmtVal(
                                  Math.abs(modelDiffSummary.volumeDiff),
                                  0
                                )}`
                              : '—'}
                          </strong>
                          <span className="block text-[#71808A] font-mono mt-0.5">
                            {modelDiffSummary.volumeDiffPct !== null
                              ? `${modelDiffSummary.volumeDiffPct >= 0 ? '+' : ''}${modelDiffSummary.volumeDiffPct.toFixed(
                                  1
                                )}% gap across holdout`
                              : 'Holdout window'}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Quick Settings & Unvalidated Preview Controls */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="p-4 rounded-[12px] bg-[#F8FAFB] border border-[#E5EAED] space-y-3">
                      <div>
                        <label className="font-bold text-[#17232B] block mb-1">
                          Overlay Comparison Model on Chart
                        </label>
                        <select
                          value={compareCandidate?.model || 'none'}
                          onChange={(e) => setCompareModel(e.target.value)}
                          className="w-full border border-[#E5EAED] rounded-lg px-2.5 py-2 bg-white text-[#17232B] font-semibold"
                        >
                          <option value="none">No comparison overlay</option>
                          {rankingList
                            .filter((c) => c.model !== effectivePrimaryKey)
                            .map((cand) => (
                              <option key={cand.model} value={cand.model}>
                                {cand.label} ({fmtPct(cand.metrics.WAPE_pct)} WAPE)
                              </option>
                            ))}
                        </select>
                      </div>

                      {!isCustom && (additionalApplicableModels.length > 0 || optionalModels.length > 0) && (
                        <div className="pt-2 border-t border-[#E5EAED] space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <label className="font-bold text-[#17232B]">
                              Try Extra Model (Unvalidated Preview)
                            </label>
                            {isLoadingPreview && (
                              <span className="text-[10px] font-bold text-[#F47721] animate-pulse">
                                Running preview...
                              </span>
                            )}
                          </div>
                          <select
                            value={previewResult?.model || ''}
                            disabled={isLoadingPreview || isLoadingExtraModel}
                            onChange={(e) => void handleTryModel(e.target.value)}
                            className="w-full border border-[#E5EAED] rounded-lg px-2.5 py-2 bg-white text-[#17232B] font-semibold disabled:opacity-60"
                          >
                            <option value="">Select exploratory model to preview...</option>
                            {additionalApplicableModels.length > 0 && (
                              <optgroup label={`Additional Models (${additionalApplicableModels.length})`}>
                                {additionalApplicableModels.map((m) => (
                                  <option key={m.model} value={m.model}>
                                    {m.label} [{m.family}]
                                  </option>
                                ))}
                              </optgroup>
                            )}
                            {optionalModels.length > 0 && (
                              <optgroup label="Optional DL / Foundation Models">
                                {optionalModels.map((opt) => (
                                  <option key={opt.model_key} value={opt.model_key} disabled={!opt.enabled}>
                                    {opt.label} ({opt.status_label})
                                  </option>
                                ))}
                              </optgroup>
                            )}
                          </select>
                        </div>
                      )}
                    </div>

                    <div className="p-4 rounded-[12px] bg-[#F8FAFB] border border-[#E5EAED] space-y-2">
                      <label className="font-bold text-[#17232B] block">Forecast Horizon</label>
                      <div className="flex gap-2">
                        {[3, 6, 12].map((h) => (
                          <button
                            key={h}
                            type="button"
                            onClick={() => {
                              setHorizonMonths(h);
                              if (isCustom) void reanalyzeUploaded(selectedEntityValue, h, manualModel);
                            }}
                            className={`flex-1 py-2 rounded-lg font-bold border cursor-pointer ${
                              horizonMonths === h
                                ? 'bg-[#202B32] text-white border-[#202B32]'
                                : 'bg-white text-[#17232B] border-[#E5EAED]'
                            }`}
                          >
                            {h} Months
                          </button>
                        ))}
                      </div>
                      <div className="pt-2">
                        <label className="font-bold text-[#17232B] block mb-1">
                          Primary Validated Model
                        </label>
                        <select
                          value={manualModel}
                          disabled={isLoadingExtraModel || isReanalyzingCustom}
                          onChange={(e) => void handleSelectManualModel(e.target.value)}
                          className="w-full border border-[#E5EAED] rounded-lg px-2.5 py-2 bg-white text-[#17232B] font-semibold disabled:opacity-60"
                        >
                          <option value="auto">
                            Automatic Best ({bestAutoCandidate?.label || 'Recommended'})
                          </option>
                          {rankingList.map((cand) => (
                            <option key={cand.model} value={cand.model}>
                              {cand.label} ({fmtPct(cand.metrics.WAPE_pct)} WAPE)
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="p-4 rounded-[12px] bg-[#F8FAFB] border border-[#E5EAED] space-y-2">
                      <label className="font-bold text-[#17232B] block">Confidence Interval Bands</label>
                      <select
                        value={ciDisplay}
                        onChange={(e) => setCiDisplay(e.target.value as 'both' | '80' | 'none')}
                        className="w-full border border-[#E5EAED] rounded-lg px-2.5 py-2 bg-white text-[#17232B] font-semibold"
                      >
                        <option value="80">Show 80% Confidence Interval</option>
                        <option value="both">Show Both 80% & 95% Bounds</option>
                        <option value="none">Hide Confidence Bands</option>
                      </select>
                      <p className="text-[11px] text-[#71808A] m-0 pt-1">
                        Confidence bands adjust live around the selected Primary model on the chart.
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {advancedSection === 'comparison' && (
                <div className="space-y-5">
                  {!isCustom && additionalApplicableModels.length > 0 && (
                    <div className="p-3 rounded-[12px] bg-[#F8FAFB] border border-[#E5EAED] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                      <span className="text-[#71808A]">
                        <strong className="text-[#17232B]">{additionalApplicableModels.length} additional applicable model(s)</strong>{' '}
                        available ({additionalApplicableModels.map((m) => m.label).join(', ')}).
                      </span>
                      <button
                        type="button"
                        disabled={isLoadingExtraModel}
                        onClick={() => void handleEvaluateRemainingModels()}
                        className="px-3 py-1.5 rounded-lg bg-[#202B32] hover:bg-[#17232B] text-white font-bold cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        {isLoadingExtraModel ? 'Evaluating...' : 'Evaluate & Compare All Applicable'}
                      </button>
                    </div>
                  )}

                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-[#F4F6F7] text-[#71808A] text-[10px] uppercase font-bold">
                        <tr>
                          <th className="p-2.5">Rank & Model</th>
                          <th className="p-2.5">Family</th>
                          <th className="p-2.5 text-right">WAPE</th>
                          <th className="p-2.5 text-right">MAE</th>
                          <th className="p-2.5 text-right">RMSE</th>
                          <th className="p-2.5 text-right">sMAPE</th>
                          <th className="p-2.5 text-right">MASE</th>
                          <th className="p-2.5 text-right">Bias</th>
                          <th className="p-2.5 text-right">PICP 80%</th>
                          <th className="p-2.5 text-right">Chart Overlay</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5EAED]">
                        {rankingList.map((row, idx) => {
                          const isPrimaryRow = activeCandidate?.model === row.model && !previewResult;
                          const isCompareRow = compareCandidate?.model === row.model;
                          return (
                            <tr
                              key={row.model}
                              onClick={() => void handleSelectManualModel(idx === 0 ? 'auto' : row.model)}
                              className={`cursor-pointer ${
                                isPrimaryRow
                                  ? 'bg-[#FEF3EC]/70'
                                  : isCompareRow
                                  ? 'bg-[#EBF2FE]/60'
                                  : 'hover:bg-[#F8FAFB]'
                              }`}
                            >
                              <td className="p-2.5 font-bold text-[#17232B]">
                                #{idx + 1} {row.label}
                              </td>
                              <td className="p-2.5 font-mono text-[#71808A]">{row.model_family}</td>
                              <td className="p-2.5 text-right font-mono font-bold text-[#16A77A]">{fmtPct(row.metrics.WAPE_pct)}</td>
                              <td className="p-2.5 text-right font-mono">{fmtVal(row.metrics.MAE)}</td>
                              <td className="p-2.5 text-right font-mono">{fmtVal(row.metrics.RMSE)}</td>
                              <td className="p-2.5 text-right font-mono">{fmtPct(row.metrics.sMAPE_pct)}</td>
                              <td className="p-2.5 text-right font-mono">{row.metrics.MASE ?? '—'}</td>
                              <td className="p-2.5 text-right font-mono">
                                {row.metrics.bias_pct !== null ? `${row.metrics.bias_pct}%` : '—'}
                              </td>
                              <td className="p-2.5 text-right font-mono text-[#2867E8]">{fmtPct(row.metrics.PICP_80_pct)}</td>
                              <td className="p-2.5 text-right">
                                <button
                                  type="button"
                                  disabled={effectivePrimaryKey === row.model}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setCompareModel((prev) => (prev === row.model ? 'none' : row.model));
                                  }}
                                  className={`px-2 py-1 rounded text-[11px] font-bold border ${
                                    effectivePrimaryKey === row.model
                                      ? 'bg-[#FEF3EC] text-[#F47721] border-[#F47721]/30 cursor-default'
                                      : isCompareRow
                                      ? 'bg-[#2867E8] text-white border-[#2867E8] cursor-pointer'
                                      : 'bg-white text-[#2867E8] border-[#2867E8]/35 hover:bg-[#EBF2FE] cursor-pointer'
                                  }`}
                                >
                                  {effectivePrimaryKey === row.model
                                    ? 'Primary'
                                    : isCompareRow
                                    ? 'Comparing'
                                    : 'Compare'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {!isCustom && optionalModels.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                      {optionalModels.map((opt) => (
                        <div key={opt.model_key} className="p-3 rounded-[10px] bg-[#F8FAFB] border border-[#E5EAED] space-y-1">
                          <div className="font-bold text-[#17232B]">{opt.label}</div>
                          <div className="text-[10px] font-bold text-[#71808A]">{opt.status_label}</div>
                          <p className="text-[11px] text-[#71808A] m-0">{opt.reason}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {horizonCompareData.length > 0 && (
                    <div className="h-[220px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={horizonCompareData}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" />
                          <XAxis dataKey="horizon_step" tickFormatter={(v) => `M+${v}`} tick={{ fontSize: 11, fill: '#71808A' }} />
                          <YAxis tick={{ fontSize: 11, fill: '#71808A' }} tickFormatter={(v) => `${v}%`} />
                          <Tooltip formatter={(val: unknown, name: unknown) => [`${Number(val).toFixed(2)}%`, String(name)]} />
                          <Legend wrapperStyle={{ fontSize: '12px' }} />
                          <Bar
                            dataKey="pct_error"
                            name={`${activeCandidate?.label || 'Primary'} % Error`}
                            fill="#F47721"
                            radius={[6, 6, 0, 0]}
                          />
                          {compareCandidate && (
                            <Bar
                              dataKey="compare_pct_error"
                              name={`${compareCandidate.label} % Error`}
                              fill="#2867E8"
                              radius={[6, 6, 0, 0]}
                            />
                          )}
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>
              )}

              {!isCustom && advancedSection === 'explainability' && (
                <ForecastingMlopsWorkspace
                  activeTab="explainability"
                  externalTaskName={scopeType}
                  externalEntityKey={entityKey}
                  externalEvalData={evalData}
                  externalSelectedModel={activeCandidate?.model}
                  hideSelector
                />
              )}

              {advancedSection === 'guide' && <ForecastingFundamentalsView />}
            </div>
          )}

          {!isCustom && previewResult && (
            <div className="p-3.5 rounded-[14px] bg-[#FEF3EC] border border-[#F47721]/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-[#F47721] shrink-0 mt-0.5" />
                <div>
                  <strong className="text-[#17232B] block">
                    Unvalidated Exploratory Preview: {previewResult.label}
                  </strong>
                  <span className="text-[#9C4209]">
                    {previewResult.warning}
                    {previewResult.metrics.WAPE_pct !== null && previewResult.metrics.WAPE_pct !== undefined
                      ? ` Snapshot WAPE: ${fmtPct(previewResult.metrics.WAPE_pct)}.`
                      : ''}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setPreviewResult(null)}
                  className="px-3 py-1.5 rounded-lg bg-white border border-[#E5EAED] text-[#17232B] font-bold cursor-pointer hover:bg-[#F8FAFB]"
                >
                  Return to Validated Champion
                </button>
                {previewResult.model !== 'pytorch_lstm' && previewResult.model !== 'pytorch_transformer' && (
                  <button
                    type="button"
                    disabled={isLoadingExtraModel}
                    onClick={() => void handleValidateSingleModel(previewResult.model)}
                    className="px-3 py-1.5 rounded-lg bg-[#202B32] text-white font-bold cursor-pointer hover:bg-[#17232B] disabled:opacity-50"
                  >
                    {isLoadingExtraModel ? 'Validating...' : 'Validate & Add to Comparison'}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* 4 Simple Forecast Result Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-xs">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block">
                Selected Product / Series
              </span>
              <strong className="text-base font-extrabold text-[#17232B] block mt-1 truncate">
                {selectedEntityLabel}
              </strong>
              <span className="text-xs text-[#71808A]">
                {isCustom
                  ? `${uploadedAnalysis!.data_quality.monthly_points} monthly observations`
                  : `${evalData?.history_months ?? 81}M history (${evalData?.history_period})`}
              </span>
            </div>

            <div className="bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-xs">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block">
                {!isCustom && previewResult
                  ? 'Exploratory Preview Model'
                  : manualModel === 'auto'
                  ? 'Auto-Selected Model'
                  : 'Active Model (Override)'}
              </span>
              <strong className="text-base font-extrabold text-[#F47721] block mt-1 truncate">
                {displayedLabel}
              </strong>
              <span className="text-xs text-[#71808A] inline-flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-[#F47721]" />
                {!isCustom && previewResult
                  ? 'Unvalidated exploratory preview'
                  : manualModel === 'auto'
                  ? 'Chosen automatically via validation'
                  : 'Manually selected in Advanced Options'}
              </span>
            </div>

            <div className="bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-xs">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block">
                Forecast Period ({isCustom ? uploadedAnalysis?.horizon_months : horizonMonths}M)
              </span>
              <strong className="text-xl font-extrabold text-[#17232B] block mt-1">
                {totalPredicted !== null
                  ? scopeType === 'commodity_price' && !isCustom
                    ? `${fmtVal(totalPredicted / Math.max(1, horizonMonths), 2)} avg index`
                    : `${fmtVal(totalPredicted, 0)} ${isCustom ? uploadedAnalysis!.target_col : 'units'}`
                  : '—'}
              </strong>
              <span className="text-xs text-[#71808A]">
                {isCustom
                  ? `Projection: ${uploadedAnalysis?.future_period}`
                  : totalActual !== null
                  ? `Holdout Actual: ${fmtVal(totalActual, 0)}`
                  : evalData?.holdout_eval_period}
              </span>
            </div>

            <div className="bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-xs">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block">
                Forecast Accuracy
              </span>
              <strong className={`text-xl font-extrabold block mt-1 ${displayedRel.cls}`}>
                {displayedWape !== null && displayedWape !== undefined
                  ? `${Math.max(0, 100 - displayedWape).toFixed(1)}% Accuracy`
                  : !isCustom && previewResult
                  ? 'Preview Ready'
                  : 'Evaluated'}
              </strong>
              <span className="text-xs text-[#71808A]">
                {displayedRel.label} • WAPE error {fmtPct(displayedWape)}
              </span>
            </div>
          </div>

          {/* Primary Forecast Visualization */}
          <div className="bg-white border border-[#E5EAED] rounded-[16px] p-6 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#E5EAED] mb-4">
              <div>
                <h3 className="text-base font-extrabold text-[#17232B] m-0">
                  Actual vs Predicted Demand {ciDisplay !== 'none' ? '& Confidence Band' : ''}
                </h3>
                <p className="text-xs text-[#71808A] m-0 mt-0.5">
                  {compareCandidate
                    ? `Comparing primary forecast (${displayedLabel}) against overlay (${compareCandidate.label}).`
                    : 'Shaded range indicates expected uncertainty around the primary forecast line.'}
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap shrink-0">
                <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#EBF7F2] text-[#16A77A]">
                  <CheckCircle2 className="w-3.5 h-3.5 inline mr-1" />
                  {displayedLabel}
                </span>
                {compareCandidate && (
                  <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#EBF2FE] text-[#2867E8]">
                    vs {compareCandidate.label}
                  </span>
                )}
              </div>
            </div>

            <div className="h-[340px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData} margin={{ top: 10, right: 20, left: 10, bottom: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#71808A' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#71808A' }} tickFormatter={(v) => fmtVal(v, 0)} />
                  <Tooltip
                    formatter={(val: unknown, name: unknown) => [fmtVal(Number(val), 1), String(name)]}
                    contentStyle={{ borderRadius: '12px', border: '1px solid #E5EAED', fontSize: '12px' }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  {originLineMonth && (
                    <ReferenceLine
                      x={originLineMonth}
                      stroke="#71808A"
                      strokeDasharray="4 4"
                      label={{ value: 'Forecast Start', position: 'top', fill: '#17232B', fontSize: 10 }}
                    />
                  )}
                  {ciDisplay === 'both' && (
                    <Area
                      type="monotone"
                      dataKey="u95"
                      name="95% Confidence Upper"
                      stroke="#9AA5B1"
                      strokeOpacity={0.35}
                      fill="#F47721"
                      fillOpacity={0.05}
                    />
                  )}
                  {ciDisplay !== 'none' && (
                    <>
                      <Line type="monotone" dataKey="u80" name="80% Upper Bound" stroke="#F47721" strokeWidth={1} strokeDasharray="3 3" dot={false} />
                      <Line type="monotone" dataKey="l80" name="80% Lower Bound" stroke="#F47721" strokeWidth={1} strokeDasharray="3 3" dot={false} />
                    </>
                  )}
                  <Line type="monotone" dataKey="actual" name="Actual Demand" stroke="#17232B" strokeWidth={2.5} dot={{ r: 2.5 }} />
                  <Line type="monotone" dataKey="predicted" name={`Predicted (${displayedLabel})`} stroke="#F47721" strokeWidth={2.5} strokeDasharray="5 5" dot={{ r: 3.5 }} />
                  {compareCandidate && (
                    <Line
                      type="monotone"
                      dataKey="comparePredicted"
                      name={`Compare (${compareCandidate.label}${isCustom ? ' — Holdout' : ''})`}
                      stroke="#2867E8"
                      strokeWidth={2.2}
                      strokeDasharray="2 3"
                      dot={{ r: 3 }}
                      connectNulls={false}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Observations + Clean Monthly Forecast Schedule */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-5 bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-xs space-y-3">
              <h4 className="text-sm font-extrabold text-[#17232B] m-0 pb-2.5 border-b border-[#E5EAED] flex items-center gap-2">
                <Info className="w-4 h-4 text-[#2867E8]" />
                Important Observations
              </h4>
              <ul className="space-y-2 text-xs text-[#17232B] m-0 pl-4 list-disc">
                {observations.map((obs, idx) => (
                  <li key={idx} className="leading-relaxed text-[#71808A]">
                    <span className="text-[#17232B]">{obs}</span>
                  </li>
                ))}
              </ul>
              {isCustom && uploadedAnalysis && uploadedAnalysis.disabled_reasons.length > 0 && (
                <div className="p-3 rounded-[10px] bg-[#FEF3EC] border border-[#F47721]/30 text-[11px] text-[#71808A] space-y-1">
                  {uploadedAnalysis.disabled_reasons.map((r, i) => (
                    <div key={i}>• {r}</div>
                  ))}
                </div>
              )}
            </div>

            <div className="lg:col-span-7 bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-xs overflow-x-auto">
              <h4 className="text-sm font-extrabold text-[#17232B] m-0 pb-2.5 border-b border-[#E5EAED] mb-3">
                Monthly Forecast Summary ({forecastTableRows.length} Months)
              </h4>
              <table className="w-full text-xs text-left">
                <thead className="bg-[#F8FAFB] text-[#71808A] text-[10px] uppercase font-bold">
                  <tr>
                    <th className="p-2">Month</th>
                    {!isCustom && <th className="p-2 text-right">Actual</th>}
                    <th className="p-2 text-right">Predicted</th>
                    {!isCustom && compareCandidate && (
                      <>
                        <th className="p-2 text-right text-[#2867E8]">Compare</th>
                        <th className="p-2 text-right">Diff</th>
                      </>
                    )}
                    <th className="p-2 text-right">Expected Range (80% CI)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAED]">
                  {forecastTableRows.map((row) => {
                    const diffVal =
                      row.comparePredicted !== undefined
                        ? Number(row.predicted) - Number(row.comparePredicted)
                        : null;
                    return (
                      <tr key={row.month} className="hover:bg-[#F8FAFB]">
                        <td className="p-2 font-mono font-bold text-[#17232B]">{row.month}</td>
                        {!isCustom && (
                          <td className="p-2 text-right font-mono text-[#71808A]">
                            {row.actual !== undefined ? fmtVal(row.actual, 1) : '—'}
                          </td>
                        )}
                        <td className="p-2 text-right font-mono font-bold text-[#F47721]">
                          {fmtVal(row.predicted, 1)}
                        </td>
                        {!isCustom && compareCandidate && (
                          <>
                            <td className="p-2 text-right font-mono font-bold text-[#2867E8]">
                              {row.comparePredicted !== undefined ? fmtVal(row.comparePredicted, 1) : '—'}
                            </td>
                            <td className="p-2 text-right font-mono text-[#71808A]">
                              {diffVal !== null
                                ? `${diffVal >= 0 ? '+' : '-'}${fmtVal(Math.abs(diffVal), 1)}`
                                : '—'}
                            </td>
                          </>
                        )}
                        <td className="p-2 text-right font-mono text-[#71808A]">
                          {row.lower_80 !== undefined && row.upper_80 !== undefined
                            ? `${fmtVal(row.lower_80, 0)} .. ${fmtVal(row.upper_80, 0)}`
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      <DatasetUploadModal isOpen={showUploadModal} onClose={() => setShowUploadModal(false)} />
    </div>
  );
};
