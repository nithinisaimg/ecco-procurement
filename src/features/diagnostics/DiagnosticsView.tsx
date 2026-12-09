import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Activity,
  Play,
  CheckCircle2,
  XCircle,
  Clock,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Search,
  X,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
} from 'recharts';

import { API_BASE_URL, apiClient } from '../../services/api-client';
import { syntheticService, type SyntheticDataQuality, type SyntheticMeta } from '../../services/synthetic-service';
import { ForecastingMlopsWorkspace } from '../forecasts/ForecastingMlopsWorkspace';

interface EndpointTest {
  path: string;
  method: 'GET';
  description: string;
  category: 'core' | 'procurement' | 'synthetic';
  status?: number;
  latencyMs?: number;
  response?: unknown;
  error?: string;
  isTesting?: boolean;
}

const INITIAL_ENDPOINTS: EndpointTest[] = [
  {
    path: '/api/v1/health',
    method: 'GET',
    category: 'core',
    description: 'FastAPI server and PostgreSQL connectivity',
  },
  {
    path: '/api/v1/overview/metrics',
    method: 'GET',
    category: 'core',
    description: 'Pipeline and data quality engine metrics',
  },
  {
    path: '/api/v1/pipelines',
    method: 'GET',
    category: 'core',
    description: 'Registered ETL pipelines',
  },
  {
    path: '/api/v1/data-quality/rules',
    method: 'GET',
    category: 'core',
    description: 'Configured data quality rules',
  },
  {
    path: '/api/v1/procurement/health',
    method: 'GET',
    category: 'procurement',
    description: 'Procurement reports directory availability',
  },
  {
    path: '/api/v1/procurement/overview',
    method: 'GET',
    category: 'procurement',
    description: 'Historical procurement and forecast analytics',
  },
  {
    path: '/api/commodities',
    method: 'GET',
    category: 'procurement',
    description: 'Raw material and commodity records',
  },
  {
    path: '/api/v1/suppliers',
    method: 'GET',
    category: 'procurement',
    description: 'Historical supplier records',
  },
  {
    path: '/api/v1/purchases',
    method: 'GET',
    category: 'procurement',
    description: 'Historical purchase transactions',
  },
  {
    path: '/api/v1/synthetic/meta',
    method: 'GET',
    category: 'synthetic',
    description: 'Synthetic demonstration dataset provenance & table counts',
  },
  {
    path: '/api/v1/synthetic/procurement-monthly',
    method: 'GET',
    category: 'synthetic',
    description: 'Synthetic monthly procurement facts aggregation',
  },
  {
    path: '/api/v1/synthetic/plants',
    method: 'GET',
    category: 'synthetic',
    description: 'Synthetic plant procurement footprint',
  },
  {
    path: '/api/v1/synthetic/vendors-performance',
    method: 'GET',
    category: 'synthetic',
    description: 'Synthetic quarterly vendor OTIF and defect rates',
  },
  {
    path: '/api/v1/synthetic/data-quality',
    method: 'GET',
    category: 'synthetic',
    description: '12 Data Quality Check Rules and Injected Issue Register',
  },
  {
    path: '/api/v1/forecasting/tasks',
    method: 'GET',
    category: 'procurement',
    description: 'Multi-task forecasting catalog, feature lineage & MLflow URI',
  },
  {
    path: '/api/v1/forecasting/mlops/registry',
    method: 'GET',
    category: 'procurement',
    description: 'Versioned champion/challenger registry & MLflow experiment log',
  },
  {
    path: '/api/v1/commodity-intel/rag/evaluate',
    method: 'GET',
    category: 'procurement',
    description: 'Automated RAG retrieval, citation grounding & numerical fidelity audit',
  },
];

const getErrorDetails = (err: unknown) => {
  const error = err as {
    status?: number;
    message?: string;
    details?: unknown;
  };

  return {
    status: error.status ?? 0,
    message: error.message || 'Network failure',
    details: error.details,
  };
};

export const DiagnosticsView: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab');
  const activeDiagTab: 'quality' | 'eda' | 'mlops' =
    initialTab === 'eda' ? 'eda' : initialTab === 'mlops' ? 'mlops' : 'quality';

  const setDiagTab = (tab: 'quality' | 'eda' | 'mlops') => {
    setSearchParams(tab === 'quality' ? {} : { tab }, { replace: true });
  };

  const [endpoints, setEndpoints] = useState<EndpointTest[]>(INITIAL_ENDPOINTS);
  const [activePayload, setActivePayload] = useState<{
    path: string;
    data: unknown;
  } | null>(null);
  const [isTestingAll, setIsTestingAll] = useState(false);

  // Synthetic DQ state
  const [dqData, setDqData] = useState<SyntheticDataQuality | null>(null);
  const [metaData, setMetaData] = useState<SyntheticMeta | null>(null);
  const [dqLoading, setDqLoading] = useState(false);
  const [selectedIssueTab, setSelectedIssueTab] = useState<'rules' | 'samples'>('rules');
  const [dqChartSort, setDqChartSort] = useState<'count' | 'code'>('count');
  const [dqSeverityFilter, setDqSeverityFilter] = useState<'all' | 'CRITICAL' | 'WARNING'>('all');
  const [selectedRuleFilter, setSelectedRuleFilter] = useState<string | null>(null);

  const dqChartData = useMemo(() => {
    let list = [...(dqData?.by_code ?? [])];
    if (dqSeverityFilter !== 'all') {
      list = list.filter((r) => r.severity === dqSeverityFilter);
    }
    if (dqChartSort === 'count') {
      list.sort((a, b) => b.occurrence_count - a.occurrence_count);
    } else {
      list.sort((a, b) => a.issue_code.localeCompare(b.issue_code));
    }
    return list.map((r) => ({
      code: r.issue_code,
      name: r.issue_name,
      count: r.occurrence_count,
      severity: r.severity,
      target: `${r.target_table}.${r.target_column}`,
    }));
  }, [dqData, dqChartSort, dqSeverityFilter]);

  const [issueSearch, setIssueSearch] = useState('');

  const filteredRules = useMemo(() => {
    let list = dqData?.by_code ?? [];
    if (selectedRuleFilter) {
      list = list.filter((r) => r.issue_code === selectedRuleFilter);
    }
    if (issueSearch.trim()) {
      const term = issueSearch.toLowerCase();
      list = list.filter(
        (r) =>
          r.issue_code.toLowerCase().includes(term) ||
          r.issue_name.toLowerCase().includes(term) ||
          r.target_table.toLowerCase().includes(term) ||
          (r.target_column && r.target_column.toLowerCase().includes(term)) ||
          r.severity.toLowerCase().includes(term)
      );
    }
    return list;
  }, [dqData?.by_code, selectedRuleFilter, issueSearch]);

  const filteredSamples = useMemo(() => {
    let list = dqData?.sample_issues ?? [];
    if (selectedRuleFilter) {
      list = list.filter((s) => s.issue_code === selectedRuleFilter);
    }
    if (issueSearch.trim()) {
      const term = issueSearch.toLowerCase();
      list = list.filter(
        (s) =>
          s.record_id.toLowerCase().includes(term) ||
          s.issue_code.toLowerCase().includes(term) ||
          (s.description && s.description.toLowerCase().includes(term)) ||
          (s.suggested_remediation && s.suggested_remediation.toLowerCase().includes(term))
      );
    }
    return list;
  }, [dqData?.sample_issues, selectedRuleFilter, issueSearch]);

  const updateEndpoint = (index: number, changes: Partial<EndpointTest>) => {
    setEndpoints((prev) =>
      prev.map((endpoint, i) => (i === index ? { ...endpoint, ...changes } : endpoint))
    );
  };

  const testEndpoint = useCallback(
    async (index: number) => {
      const endpoint = endpoints[index];

      updateEndpoint(index, {
        isTesting: true,
        status: undefined,
        latencyMs: undefined,
        error: undefined,
        response: undefined,
      });

      const startTime = performance.now();

      try {
        const response = await apiClient.get(endpoint.path, { timeoutMs: 8000 });
        const latencyMs = Math.round(performance.now() - startTime);

        updateEndpoint(index, {
          isTesting: false,
          status: 200,
          latencyMs,
          response,
          error: undefined,
        });
      } catch (err) {
        const latencyMs = Math.round(performance.now() - startTime);
        const details = getErrorDetails(err);

        updateEndpoint(index, {
          isTesting: false,
          status: details.status,
          latencyMs,
          error: details.message,
          response: details.details,
        });
      }
    },
    [endpoints]
  );

  const testAll = async () => {
    if (isTestingAll) return;
    setIsTestingAll(true);
    try {
      for (let i = 0; i < endpoints.length; i++) {
        await testEndpoint(i);
      }
    } finally {
      setIsTestingAll(false);
    }
  };

  // Load DQ data
  useEffect(() => {
    let isMounted = true;
    const loadDq = async () => {
      setDqLoading(true);
      try {
        const [dqRes, metaRes] = await Promise.allSettled([
          syntheticService.getDataQuality(),
          syntheticService.getMeta(),
        ]);
        if (isMounted) {
          if (dqRes.status === 'fulfilled') setDqData(dqRes.value);
          if (metaRes.status === 'fulfilled') setMetaData(metaRes.value);
        }
      } catch {
        // Fallback gracefully
      } finally {
        if (isMounted) setDqLoading(false);
      }
    };
    void loadDq();
    return () => {
      isMounted = false;
    };
  }, []);

  const testedCount = endpoints.filter((e) => e.status !== undefined).length;
  const passedCount = endpoints.filter(
    (e) => e.status !== undefined && e.status >= 200 && e.status < 300
  ).length;
  const failedCount = testedCount - passedCount;

  const averageLatency = endpoints
    .filter((e) => e.status !== undefined)
    .map((e) => e.latencyMs ?? 0);
  const avgLatency = averageLatency.length
    ? Math.round(averageLatency.reduce((a, b) => a + b, 0) / averageLatency.length)
    : 0;

  return (
    <div className="space-y-6">
      {/* Contextual Technical Modules Bar (Data Quality, EDA & Readiness, Drift/MLflow/Retraining) */}
      <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-2 shadow-xs flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'quality', label: 'Data Quality & API Readiness' },
            { id: 'eda', label: 'EDA, Preprocessing & Data Readiness' },
            { id: 'mlops', label: 'Model Monitoring, Drift, MLflow & Retraining' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setDiagTab(tab.id)}
            className={`px-4 py-2 rounded-[10px] text-xs font-extrabold transition-colors cursor-pointer ${
              activeDiagTab === tab.id
                ? 'bg-[#202B32] text-white shadow-xs'
                : 'text-[#71808A] hover:text-[#17232B] hover:bg-[#F4F6F7]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeDiagTab === 'eda' ? (
        <ForecastingMlopsWorkspace activeTab="eda" />
      ) : activeDiagTab === 'mlops' ? (
        <ForecastingMlopsWorkspace activeTab="mlops" />
      ) : (
        <>
      {/* Header Card */}
      <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-6 shadow-[0_1px_3px_rgba(16,24,40,0.05)] flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-[#F47721]" />
            <h2 className="text-base font-extrabold text-[#17232B]">
              FastAPI Contract & Data Quality Diagnostic Suite
            </h2>
          </div>
          <p className="text-xs text-[#71808A] mt-1 max-w-xl">
            Live health verification across PostgreSQL persistence, ETL pipeline contracts, and isolated synthetic dataset endpoints.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <a
            href={`${API_BASE_URL}/docs`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-[#17232B] bg-white hover:bg-[#F4F6F7] border border-[#E5EAED] rounded-[10px] transition-colors"
          >
            <span>Swagger UI</span>
            <ExternalLink className="w-3.5 h-3.5 text-[#71808A]" />
          </a>

          <button
            onClick={testAll}
            disabled={isTestingAll}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#F47721] hover:bg-[#e06612] rounded-[10px] transition-colors disabled:opacity-50 cursor-pointer shadow-sm"
          >
            {isTestingAll ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current" />
            )}
            <span>{isTestingAll ? 'Testing All...' : 'Test All Endpoints'}</span>
          </button>
        </div>
      </div>

      {/* KPI Counters */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block mb-1">
            Total Endpoints
          </label>
          <strong className="text-2xl font-extrabold text-[#17232B] block mt-1">
            {endpoints.length}
          </strong>
        </div>

        <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block mb-1">
            Passed Endpoints
          </label>
          <strong className="text-2xl font-extrabold text-[#16A77A] block mt-1">
            {passedCount}
          </strong>
        </div>

        <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block mb-1">
            Offline / Failed
          </label>
          <strong className="text-2xl font-extrabold text-[#D13939] block mt-1">
            {failedCount}
          </strong>
        </div>

        <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
          <label className="text-[11px] font-bold uppercase tracking-wider text-[#71808A] block mb-1">
            Average Latency
          </label>
          <strong className="text-2xl font-extrabold text-[#F47721] block mt-1">
            {testedCount ? `${avgLatency}ms` : '—'}
          </strong>
        </div>
      </div>

      {/* Endpoints Table */}
      <div className="card bg-white border border-[#E5EAED] rounded-[16px] shadow-[0_1px_3px_rgba(16,24,40,0.05)] overflow-hidden">
        <div className="p-4 border-b border-[#E5EAED] flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-[#17232B] m-0">
            Active REST API Contracts ({endpoints.length} routes)
          </h3>
          <span className="text-xs text-[#71808A]">
            {testedCount}/{endpoints.length} verified
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#E5EAED] bg-[#F8FAFB] text-[#71808A] uppercase text-[10px] font-bold tracking-wider">
                <th className="p-3">Category</th>
                <th className="p-3">Endpoint Path</th>
                <th className="p-3">Description</th>
                <th className="p-3 text-center">Status</th>
                <th className="p-3 text-right">Latency</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAED] text-[#17232B]">
              {endpoints.map((endpoint, index) => (
                <tr key={endpoint.path} className="hover:bg-[#F8FAFB] transition-colors">
                  <td className="p-3">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        endpoint.category === 'synthetic'
                          ? 'bg-[#EBF2FE] text-[#2867E8] border border-[#D0E2FC]'
                          : endpoint.category === 'procurement'
                          ? 'bg-[#FEF3EC] text-[#F47721] border border-[#FCDDC8]'
                          : 'bg-[#F4F6F7] text-[#17232B] border border-[#E5EAED]'
                      }`}
                    >
                      {endpoint.category.toUpperCase()}
                    </span>
                  </td>

                  <td className="p-3 font-mono font-bold text-[#17232B]">{endpoint.path}</td>
                  <td className="p-3 text-[#71808A]">{endpoint.description}</td>

                  <td className="p-3 text-center">
                    {endpoint.isTesting ? (
                      <span className="text-[#F47721] inline-flex items-center gap-1 font-semibold">
                        <Clock className="w-3.5 h-3.5 animate-spin" />
                        Testing
                      </span>
                    ) : endpoint.status !== undefined ? (
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                          endpoint.status >= 200 && endpoint.status < 300
                            ? 'bg-[#EBF7F2] text-[#16A77A] border border-[#CDEEDB]'
                            : 'bg-[#FDECEC] text-[#D13939] border border-[#FACDCD]'
                        }`}
                      >
                        {endpoint.status >= 200 && endpoint.status < 300 ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <XCircle className="w-3 h-3" />
                        )}
                        {endpoint.status === 0 ? 'OFFLINE' : endpoint.status}
                      </span>
                    ) : (
                      <span className="text-[#71808A]">Untested</span>
                    )}
                  </td>

                  <td className="p-3 text-right font-mono text-[#71808A]">
                    {endpoint.latencyMs !== undefined ? `${endpoint.latencyMs}ms` : '—'}
                  </td>

                  <td className="p-3 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      {endpoint.response !== undefined && (
                        <button
                          onClick={() =>
                            setActivePayload({ path: endpoint.path, data: endpoint.response })
                          }
                          className="px-2.5 py-1 text-[11px] font-bold text-[#71808A] hover:text-[#17232B] bg-white border border-[#E5EAED] rounded-[8px] transition-colors cursor-pointer"
                        >
                          Inspect
                        </button>
                      )}
                      <button
                        onClick={() => testEndpoint(index)}
                        disabled={endpoint.isTesting || isTestingAll}
                        className="px-2.5 py-1 text-[11px] font-bold text-white bg-[#F47721] hover:bg-[#e06612] rounded-[8px] disabled:opacity-40 transition-colors cursor-pointer"
                      >
                        Ping
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Payload Inspector Modal */}
      {activePayload && (
        <div className="card bg-white border border-[#E5EAED] rounded-[16px] p-5 shadow-xl">
          <div className="flex items-center justify-between pb-3 border-b border-[#E5EAED]">
            <span className="font-mono text-xs text-[#F47721] font-bold">
              Response Payload: {activePayload.path}
            </span>
            <button
              onClick={() => setActivePayload(null)}
              className="text-[#71808A] hover:text-[#17232B] text-xs font-bold cursor-pointer"
            >
              Close
            </button>
          </div>
          <pre className="mt-3 p-3.5 rounded-[12px] bg-[#F4F6F7] border border-[#E5EAED] font-mono text-[11px] text-[#17232B] overflow-x-auto max-h-72">
            {JSON.stringify(activePayload.data, null, 2)}
          </pre>
        </div>
      )}

      {/* Synthetic Dataset Provenance & 12 Data Quality Check Rules Explorer */}
      <div className="bg-white border border-[#E5EAED] rounded-[16px] p-6 shadow-[0_1px_3px_rgba(16,24,40,0.05)]">
        <div className="flex flex-col md:flex-row md:items-center justify-between pb-4 border-b border-[#E5EAED] gap-3">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[#16A77A]" />
              <h3 className="text-base font-extrabold text-[#17232B] m-0">
                Synthetic Demonstration Package & 12 Data Quality Rules
              </h3>
            </div>
            <p className="text-xs text-[#71808A] mt-1">
              {metaData?.provenance || 'ECCO_Procurement_Synthetic_2020_2026'}: 1,200 SKUs, 95 vendors, 6 plants, 13 commodities (2020-01 to 2026-09).
            </p>
          </div>

          <div className="flex items-center gap-2">
            {dqLoading && <span className="text-xs text-[#71808A]">Loading DQ...</span>}
            <span className="text-[11px] font-bold px-3 py-1 rounded-full bg-[#F4F6F7] text-[#71808A] border border-[#E5EAED]">
              Isolated Namespace (Demo)
            </span>
          </div>
        </div>

        {/* Provenance Banner */}
        <div className="my-4 p-4 rounded-[14px] bg-[#F8FAFB] border border-[#E5EAED] text-xs leading-relaxed text-[#71808A]">
          <b className="text-[#17232B] block mb-1">Data Provenance & Synthetic Disclaimer:</b>
          {metaData?.disclaimer || 'This is fully synthetic demonstration data, NOT authentic ECCO procurement, vendor, commodity or currency data.'} Stored natively in PostgreSQL (<code className="font-mono text-[#F47721]">synthetic.*</code> schema) alongside preserved ETL management metadata (<code className="font-mono text-[#F47721]">public.*</code>).
        </div>

        {/* Figure 9: Data Quality Check Rules Anomaly Distribution Chart */}
        <div className="my-5 p-5 rounded-[16px] bg-[#F8FAFB] border border-[#E5EAED]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-[#E5EAED] gap-2 mb-3">
            <div>
              <h4 className="text-sm font-extrabold text-[#17232B] m-0">
                Data Quality Issue Frequency by Check Rule
              </h4>
              <p className="text-[11px] text-[#71808A] mt-0.5">
                Frequency distribution across {(dqData?.total_issues_in_register ?? 0).toLocaleString()} cataloged row-level anomalies plus structural missing-month detection. Click any bar to inspect samples.
              </p>
            </div>

            <div className="flex items-center gap-2">
              {/* Sort Toggle */}
              <div className="flex items-center bg-[#F4F6F7] p-0.5 rounded-[8px] border border-[#E5EAED]">
                <button
                  onClick={() => setDqChartSort('count')}
                  className={`px-2 py-0.5 text-[10px] font-bold rounded-[6px] transition-all cursor-pointer ${
                    dqChartSort === 'count' ? 'bg-[#202B32] text-white shadow-xs' : 'text-[#71808A]'
                  }`}
                >
                  By Count
                </button>
                <button
                  onClick={() => setDqChartSort('code')}
                  className={`px-2 py-0.5 text-[10px] font-bold rounded-[6px] transition-all cursor-pointer ${
                    dqChartSort === 'code' ? 'bg-[#202B32] text-white shadow-xs' : 'text-[#71808A]'
                  }`}
                >
                  By Rule ID
                </button>
              </div>

              {/* Severity Filter */}
              <div className="flex items-center bg-[#F4F6F7] p-0.5 rounded-[8px] border border-[#E5EAED]">
                <button
                  onClick={() => setDqSeverityFilter('all')}
                  className={`px-2 py-0.5 text-[10px] font-bold rounded-[6px] transition-all cursor-pointer ${
                    dqSeverityFilter === 'all' ? 'bg-white text-[#17232B] shadow-xs' : 'text-[#71808A]'
                  }`}
                >
                  All
                </button>
                <button
                  onClick={() => setDqSeverityFilter('CRITICAL')}
                  className={`px-2 py-0.5 text-[10px] font-bold rounded-[6px] transition-all cursor-pointer ${
                    dqSeverityFilter === 'CRITICAL' ? 'bg-[#D13939] text-white shadow-xs' : 'text-[#71808A]'
                  }`}
                >
                  Critical
                </button>
                <button
                  onClick={() => setDqSeverityFilter('WARNING')}
                  className={`px-2 py-0.5 text-[10px] font-bold rounded-[6px] transition-all cursor-pointer ${
                    dqSeverityFilter === 'WARNING' ? 'bg-[#F47721] text-white shadow-xs' : 'text-[#71808A]'
                  }`}
                >
                  Warning
                </button>
              </div>
            </div>
          </div>

          <div className="h-[240px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dqChartData} margin={{ top: 10, right: 20, left: 10, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5EAED" vertical={false} />
                <XAxis dataKey="code" stroke="#71808A" fontSize={11} tickLine={false} />
                <YAxis stroke="#71808A" fontSize={11} tickLine={false} axisLine={false} />
                <Tooltip
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const d = payload[0].payload;
                      return (
                        <div className="bg-white border border-[#E5EAED] rounded-[12px] p-3 shadow-lg text-xs space-y-1">
                          <p className="font-bold text-[#F47721]">{d.code}: {d.name}</p>
                          <p className="text-[#17232B] font-semibold">Anomalies Detected: {d.count}</p>
                          <p className="text-[#71808A]">Target: {d.target}</p>
                          <p className="text-[10px] font-bold text-[#F47721] uppercase">Severity: {d.severity}</p>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Bar
                  dataKey="count"
                  name="Detected Issues"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={36}
                  onClick={(entry) => {
                    const code = (entry as unknown as { code?: string })?.code;
                    if (code) {
                      setSelectedRuleFilter(code);
                      setSelectedIssueTab('samples');
                    }
                  }}
                >
                  {dqChartData.map((entry, index) => (
                    <Cell
                      key={`dq-cell-${index}`}
                      fill={entry.severity === 'CRITICAL' ? '#D13939' : '#2867E8'}
                      className="cursor-pointer hover:opacity-80 transition-opacity"
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Tab & Search Selector */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 border-b border-[#E5EAED] pb-3">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => setSelectedIssueTab('rules')}
              className={`px-3.5 py-1.5 rounded-[10px] text-xs font-bold transition-all cursor-pointer ${
                selectedIssueTab === 'rules'
                  ? 'bg-[#202B32] text-white'
                  : 'text-[#71808A] hover:text-[#17232B] hover:bg-[#F4F6F7]'
              }`}
            >
              12 Injected DQ Rule Types ({filteredRules.length})
            </button>
            <button
              onClick={() => setSelectedIssueTab('samples')}
              className={`px-3.5 py-1.5 rounded-[10px] text-xs font-bold transition-all cursor-pointer ${
                selectedIssueTab === 'samples'
                  ? 'bg-[#202B32] text-white'
                  : 'text-[#71808A] hover:text-[#17232B] hover:bg-[#F4F6F7]'
              }`}
            >
              Sample Injected Issues ({filteredSamples.length})
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1 sm:w-64">
              <input
                type="text"
                value={issueSearch}
                onChange={(e) => setIssueSearch(e.target.value)}
                placeholder="Search issues, rules, tables..."
                className="w-full bg-[#F4F6F7] border border-[#E5EAED] rounded-lg pl-7 pr-6 py-1.5 text-xs text-[#17232B] placeholder:text-[#8C9BA5] focus:outline-none focus:border-[#F47721] focus:bg-white"
              />
              <Search className="w-3.5 h-3.5 text-[#8C9BA5] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
              {issueSearch && (
                <button
                  type="button"
                  onClick={() => setIssueSearch('')}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#8C9BA5] hover:text-[#17232B] p-0.5 rounded cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <button
              type="button"
              className="px-2.5 py-1.5 bg-[#202B32] hover:bg-[#2C3842] text-white text-xs font-semibold rounded-lg flex items-center gap-1 shadow-xs cursor-pointer shrink-0"
              title="Search issues and rules"
            >
              <Search className="w-3 h-3" />
              <span>Search</span>
            </button>
          </div>
        </div>

        {selectedIssueTab === 'rules' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E5EAED] bg-[#F8FAFB] text-[#71808A] uppercase text-[10px] font-bold tracking-wider">
                  <th className="p-3">Code</th>
                  <th className="p-3">Issue Name</th>
                  <th className="p-3">Severity</th>
                  <th className="p-3">Target Table & Column</th>
                  <th className="p-3 text-right">Injected Count</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAED] text-[#17232B]">
                {filteredRules.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-8 text-center text-xs text-[#71808A]">
                      No DQ rules match your search "{issueSearch}".
                    </td>
                  </tr>
                ) : (
                  filteredRules.map((rule) => (
                    <tr key={rule.issue_code} className="hover:bg-[#F8FAFB] transition-colors">
                      <td className="p-3 font-mono font-bold text-[#F47721]">{rule.issue_code}</td>
                      <td className="p-3 font-semibold">{rule.issue_name}</td>
                      <td className="p-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            rule.severity === 'CRITICAL'
                              ? 'bg-[#FDF2F2] text-[#D13939] border border-[#FDE8E8]'
                              : rule.severity === 'WARNING'
                              ? 'bg-[#FFF9F2] text-[#F47721] border border-[#FFE8D6]'
                              : 'bg-[#F0F5FF] text-[#2867E8] border border-[#D6E4FF]'
                          }`}
                        >
                          {rule.severity}
                        </span>
                      </td>
                      <td className="p-3 font-mono text-[11px] text-[#71808A]">
                        {rule.target_table}
                        {rule.target_column ? `.${rule.target_column}` : ''}
                      </td>
                      <td className="p-3 text-right font-mono font-bold text-[#17232B]">
                        {rule.occurrence_count.toLocaleString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div>
            {selectedRuleFilter && (
              <div className="mb-3 flex items-center justify-between p-2 rounded-[10px] bg-[#FFF9F2] border border-[#FFE8D6] text-xs">
                <span className="text-[#F47721] font-bold">
                  Filtered by check rule: <code className="font-mono">{selectedRuleFilter}</code>
                </span>
                <button
                  onClick={() => setSelectedRuleFilter(null)}
                  className="text-[#71808A] hover:text-[#17232B] text-xs font-bold cursor-pointer"
                >
                  Show All Samples
                </button>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E5EAED] bg-[#F8FAFB] text-[#71808A] uppercase text-[10px] font-bold tracking-wider">
                    <th className="p-3">Record ID</th>
                    <th className="p-3">Rule</th>
                    <th className="p-3">Description</th>
                    <th className="p-3">Suggested Remediation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAED] text-[#17232B]">
                  {filteredSamples.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-8 text-center text-xs text-[#71808A]">
                        No sample issues match your search "{issueSearch}".
                      </td>
                    </tr>
                  ) : (
                    filteredSamples.map((sample) => (
                      <tr key={sample.record_id} className="hover:bg-[#F8FAFB] transition-colors">
                        <td className="p-3 font-mono font-bold text-[#71808A]">{sample.record_id}</td>
                        <td className="p-3 font-bold text-[#F47721]">{sample.issue_code}</td>
                        <td className="p-3 text-[11px]">{sample.description}</td>
                        <td className="p-3 text-[11px] text-[#16A77A] font-medium">
                          {sample.suggested_remediation}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
        </>
      )}
    </div>
  );
};
