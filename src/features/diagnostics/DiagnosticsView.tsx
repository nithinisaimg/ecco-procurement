import React, { useState, useCallback } from 'react';
import {
  Activity,
  Play,
  CheckCircle2,
  XCircle,
  Clock,
  Database,
  ExternalLink,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';

import { API_BASE_URL, apiClient } from '../../services/api-client';

interface EndpointTest {
  path: string;
  method: 'GET';
  description: string;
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
    description: 'FastAPI server and PostgreSQL connectivity',
  },
  {
    path: '/api/v1/overview/metrics',
    method: 'GET',
    description: 'Pipeline and data quality engine metrics',
  },
  {
    path: '/api/v1/pipelines',
    method: 'GET',
    description: 'Registered ETL pipelines',
  },
  {
    path: '/api/v1/pipeline-runs',
    method: 'GET',
    description: 'Pipeline execution history',
  },
  {
    path: '/api/v1/sources',
    method: 'GET',
    description: 'Registered data sources',
  },
  {
    path: '/api/v1/destinations',
    method: 'GET',
    description: 'Registered data destinations',
  },
  {
    path: '/api/v1/data-quality/rules',
    method: 'GET',
    description: 'Configured data quality rules',
  },
  {
    path: '/api/v1/data-quality/validations',
    method: 'GET',
    description: 'Data quality validation history',
  },
  {
    path: '/api/v1/logs/audit',
    method: 'GET',
    description: 'System audit records',
  },
  {
    path: '/api/v1/suppliers',
    method: 'GET',
    description: 'Historical supplier information and performance',
  },
  {
    path: '/api/v1/purchases',
    method: 'GET',
    description: 'Historical procurement transactions',
  },
  {
    path: '/api/v1/procurement/health',
    method: 'GET',
    description: 'Procurement reports availability',
  },
  {
    path: '/api/v1/procurement/overview',
    method: 'GET',
    description: 'Historical procurement and forecast analytics',
  },
  {
    path: '/api/commodities',
    method: 'GET',
    description: 'Raw material and commodity records',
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
  const [endpoints, setEndpoints] = useState<EndpointTest[]>(
    INITIAL_ENDPOINTS
  );

  const [activePayload, setActivePayload] = useState<{
    path: string;
    data: unknown;
  } | null>(null);

  const [isTestingAll, setIsTestingAll] = useState(false);

  const updateEndpoint = (
    index: number,
    changes: Partial<EndpointTest>
  ) => {
    setEndpoints((prev) =>
      prev.map((endpoint, i) =>
        i === index ? { ...endpoint, ...changes } : endpoint
      )
    );
  };

  const testEndpoint = useCallback(async (index: number) => {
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
      const response = await apiClient.get(endpoint.path, {
        timeoutMs: 8000,
      });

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
  }, [endpoints]);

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

  const testedCount = endpoints.filter(
    (endpoint) => endpoint.status !== undefined
  ).length;

  const passedCount = endpoints.filter(
    (endpoint) =>
      endpoint.status !== undefined &&
      endpoint.status >= 200 &&
      endpoint.status < 300
  ).length;

  const failedCount = testedCount - passedCount;

  const averageLatency = endpoints
    .filter((endpoint) => endpoint.status !== undefined)
    .map((endpoint) => endpoint.latencyMs ?? 0);

  const avgLatency = averageLatency.length
    ? Math.round(
      averageLatency.reduce((sum, value) => sum + value, 0) /
      averageLatency.length
    )
    : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="p-5 rounded-lg bg-white border border-[#EAEAEA] flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="w-5 h-5 text-[#E87524]" />
            <h2 className="text-base font-bold text-[#171717]">
              FastAPI Contract Verifier
            </h2>
          </div>

          <p className="text-xs text-[#888888] mt-1 max-w-xl">
            Live diagnostic suite testing the backend at{' '}
            <code className="text-[#C95713] font-mono bg-[#FFF1E7] border border-[#F2B184] px-1.5 py-0.5 rounded text-[11px]">
              {API_BASE_URL}
            </code>
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <a
            href={`${API_BASE_URL}/docs`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#555555] hover:text-[#171717] bg-white hover:bg-[#F8F8F8] border border-[#EAEAEA] rounded-md transition-colors"
          >
            Swagger UI
            <ExternalLink className="w-3.5 h-3.5" />
          </a>

          <button
            onClick={testAll}
            disabled={isTestingAll}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#E87524] hover:bg-[#C95713] rounded-md transition-colors disabled:opacity-50 cursor-pointer"
          >
            {isTestingAll ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current" />
            )}
            {isTestingAll ? 'Testing...' : 'Test All Endpoints'}
          </button>
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-lg bg-white border border-[#EAEAEA]">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#888888]">Total Endpoints</p>
          <p className="text-2xl font-bold text-[#171717] mt-1.5 font-sans">
            {endpoints.length}
          </p>
        </div>

        <div className="p-4 rounded-lg bg-white border border-[#EAEAEA]">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#888888]">Passed</p>
          <p className="text-2xl font-bold text-[#237A45] mt-1.5 font-sans">
            {passedCount}
          </p>
        </div>

        <div className="p-4 rounded-lg bg-white border border-[#EAEAEA]">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#888888]">Failed</p>
          <p className="text-2xl font-bold text-[#B42318] mt-1.5 font-sans">
            {failedCount}
          </p>
        </div>

        <div className="p-4 rounded-lg bg-white border border-[#EAEAEA]">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#888888]">Average Latency</p>
          <p className="text-2xl font-bold text-[#C95713] mt-1.5 font-sans">
            {testedCount ? `${avgLatency}ms` : '—'}
          </p>
        </div>
      </div>

      {/* Progress */}
      <div className="p-4 rounded-lg bg-white border border-[#EAEAEA]">
        <div className="flex justify-between text-xs mb-2">
          <span className="text-[#888888]">Diagnostic progress</span>
          <span className="text-[#171717] font-medium">
            {testedCount}/{endpoints.length} tested
          </span>
        </div>

        <div className="h-2 bg-[#F8F8F8] border border-[#EAEAEA] rounded-full overflow-hidden">
          <div
            className="h-full bg-[#E87524] transition-all duration-300"
            style={{
              width: `${(testedCount / endpoints.length) * 100}%`,
            }}
          />
        </div>
      </div>

      {/* Endpoint table */}
      <div className="overflow-x-auto rounded-lg bg-white border border-[#EAEAEA]">
        <table className="w-full min-w-[850px] text-left text-xs">
          <thead>
            <tr className="border-b border-[#EAEAEA] bg-[#F8F8F8] text-[#555555] uppercase text-[10px] font-semibold">
              <th className="p-3.5">Method</th>
              <th className="p-3.5">Endpoint Path</th>
              <th className="p-3.5">Description</th>
              <th className="p-3.5 text-center">Status</th>
              <th className="p-3.5 text-right">Latency</th>
              <th className="p-3.5 text-right">Actions</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-[#EAEAEA] text-[#171717]">
            {endpoints.map((endpoint, index) => (
              <tr
                key={endpoint.path}
                className="hover:bg-[#FFF1E7]/20 transition-colors"
              >
                <td className="p-3.5">
                  <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[#FFF1E7] text-[#C95713] border border-[#F2B184]">
                    {endpoint.method}
                  </span>
                </td>

                <td className="p-3.5 font-mono font-medium text-[#171717]">
                  {endpoint.path}
                </td>

                <td className="p-3.5 font-sans text-[#555555]">
                  {endpoint.description}
                </td>

                <td className="p-3.5 text-center">
                  {endpoint.isTesting ? (
                    <span className="text-[#C95713] flex items-center justify-center gap-1 font-medium">
                      <Clock className="w-3.5 h-3.5 animate-spin" />
                      Testing
                    </span>
                  ) : endpoint.status !== undefined ? (
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold ${
                        endpoint.status >= 200 && endpoint.status < 300
                          ? 'bg-[#EAF6EE] text-[#237A45] border border-[#B9E2C5]'
                          : endpoint.status === 404
                          ? 'bg-[#FFF6D9] text-[#946200] border border-[#F0D98C]'
                          : 'bg-[#FDECEC] text-[#B42318] border border-[#F5C2C0]'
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
                    <span className="text-[#888888]">Untested</span>
                  )}
                </td>

                <td className="p-3.5 text-right font-mono">
                  {endpoint.latencyMs !== undefined ? (
                    <span className="text-[#555555]">
                      {endpoint.latencyMs}ms
                    </span>
                  ) : (
                    <span className="text-[#888888]">—</span>
                  )}
                </td>

                <td className="p-3.5 text-right">
                  <div className="flex items-center justify-end gap-1.5">
                    {endpoint.response !== undefined && (
                      <button
                        onClick={() =>
                          setActivePayload({
                            path: endpoint.path,
                            data: endpoint.response,
                          })
                        }
                        className="px-2.5 py-1 text-[11px] font-sans text-[#555555] hover:text-[#171717] bg-[#F8F8F8] hover:bg-[#EAEAEA] border border-[#EAEAEA] rounded transition-colors cursor-pointer"
                      >
                        Inspect
                      </button>
                    )}

                    <button
                      onClick={() => testEndpoint(index)}
                      disabled={endpoint.isTesting || isTestingAll}
                      className="px-2.5 py-1 text-[11px] font-sans font-medium text-[#C95713] bg-[#FFF1E7] hover:bg-[#FFE5D3] border border-[#F2B184] rounded disabled:opacity-40 transition-colors cursor-pointer"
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

      {/* Error details */}
      {endpoints.some((endpoint) => endpoint.error) && (
        <div className="rounded-lg border border-[#F5C2C0] bg-[#FDECEC] p-4 space-y-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[#B42318]">
            <AlertCircle className="w-4 h-4" />
            Endpoint failures
          </h3>

          {endpoints
            .filter((endpoint) => endpoint.error)
            .map((endpoint) => (
              <div key={endpoint.path} className="text-xs text-[#555555]">
                <span className="text-[#171717] font-mono font-medium">
                  {endpoint.path}
                </span>
                {' — '}
                {endpoint.error}
              </div>
            ))}
        </div>
      )}

      {/* Payload inspector */}
      {activePayload && (
        <div className="rounded-lg bg-white border border-[#EAEAEA] p-5 shadow-sm">
          <div className="flex items-center justify-between pb-3 border-b border-[#EAEAEA]">
            <span className="font-mono text-xs text-[#C95713] font-bold">
              Response Payload: {activePayload.path}
            </span>

            <button
              onClick={() => setActivePayload(null)}
              className="text-[#888888] hover:text-[#171717] text-xs cursor-pointer"
            >
              ✕ Close
            </button>
          </div>

          <pre className="mt-3 p-3 rounded-md bg-[#F8F8F8] border border-[#EAEAEA] font-mono text-[11px] text-[#171717] overflow-x-auto max-h-80">
            {JSON.stringify(activePayload.data, null, 2)}
          </pre>
        </div>
      )}

      {/* Architecture */}
      <div className="p-5 rounded-lg bg-white border border-[#EAEAEA] space-y-3">
        <h3 className="text-xs font-bold text-[#171717] uppercase tracking-wider flex items-center gap-2">
          <Database className="w-4 h-4 text-[#E87524]" />
          Backend & PostgreSQL Architecture
        </h3>

        <p className="text-xs text-[#555555] leading-relaxed">
          The frontend communicates through HTTP/JSON requests with Python
          FastAPI. The backend accesses PostgreSQL through its configured
          database connection. Database credentials remain on the backend
          and are never exposed to the browser.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1 text-xs">
          <div className="p-3.5 rounded-md bg-[#F8F8F8] border border-[#EAEAEA]">
            <span className="font-semibold text-[#171717] block mb-1">
              1. FastAPI Server
            </span>
            <span className="text-[#555555] text-[11px]">
              Port: 8000
              <br />
              REST API
              <br />
              Swagger: /docs
            </span>
          </div>

          <div className="p-3.5 rounded-md bg-[#F8F8F8] border border-[#EAEAEA]">
            <span className="font-semibold text-[#171717] block mb-1">
              2. PostgreSQL
            </span>
            <span className="text-[#555555] text-[11px]">
              Backend-managed connection
              <br />
              Database credentials in backend configuration
              <br />
              Health reported by FastAPI
            </span>
          </div>

          <div className="p-3.5 rounded-md bg-[#F8F8F8] border border-[#EAEAEA]">
            <span className="font-semibold text-[#171717] block mb-1">
              3. Diagnostics
            </span>
            <span className="text-[#555555] text-[11px]">
              Live HTTP checks
              <br />
              Response inspection
              <br />
              Latency measurement
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
