import React, { useRef, useState } from 'react';
import {
  Send,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  commodityIntelService,
  type RagEvaluationResponse,
  type RagQueryResponse,
} from '../../services/commodity-intel-service';

interface ChatTurn {
  id: string;
  question: string;
  response?: RagQueryResponse;
  error?: string;
}

const STARTER_PROMPTS = [
  'Which material has the highest spend?',
  'Which mapped commodities have the highest ECCO spend?',
  'What are the latest prices retrieved for World Bank Energy, Cotton, Corrugated Paper, and ANRPC Rubber?',
  'Compare World Bank Energy Index and FRED Corrugated Paper PPI trends over time.',
  'Why is SunSirs blocked and how many materials are unmapped?',
  'Which commodity showed the highest price volatility in the retrieved window?',
];

const renderInline = (line: string) => {
  return line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((seg, si) => {
    if (seg.startsWith('**') && seg.endsWith('**')) {
      return (
        <strong key={si} className="font-bold text-[#17232B]">
          {seg.slice(2, -2)}
        </strong>
      );
    }
    if (seg.startsWith('`') && seg.endsWith('`')) {
      return (
        <code
          key={si}
          className="px-1.5 py-0.5 rounded bg-[#F4F6F7] text-[#17232B] font-mono text-[11px]"
        >
          {seg.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={si}>{seg}</React.Fragment>;
  });
};

const renderFormattedAnswer = (text: string) => {
  return text.split('\n\n').map((block, bi) => {
    const lines = block.split('\n');
    return (
      <div key={bi} className="space-y-1.5">
        {lines.map((line, li) => {
          if (line.startsWith('### ')) {
            return (
              <h5 key={li} className="text-xs font-extrabold text-[#17232B] pt-1">
                {renderInline(line.replace(/^###\s+/, ''))}
              </h5>
            );
          }
          if (line.startsWith('> ')) {
            return (
              <div
                key={li}
                className="p-2.5 rounded-[8px] bg-[#FEF3EC] border border-[#F47721]/30 text-[11px] text-[#17232B]"
              >
                {renderInline(line.replace(/^>\s+/, ''))}
              </div>
            );
          }
          return (
            <p key={li} className="text-xs text-[#17232B]/90 leading-relaxed">
              {renderInline(line)}
            </p>
          );
        })}
      </div>
    );
  });
};

export const CommodityRagAssistant: React.FC = () => {
  const turnSeqRef = useRef(0);
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [expandedCitations, setExpandedCitations] = useState<Record<string, boolean>>({});
  const [isQuerying, setIsQuerying] = useState(false);
  const [isRebuilding, setIsRebuilding] = useState(false);
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<string>('');
  const [evalReport, setEvalReport] = useState<RagEvaluationResponse | null>(null);
  const [kbMessage, setKbMessage] = useState<string | null>(null);

  const askQuestion = async (qText: string) => {
    const trimmed = qText.trim();
    if (!trimmed || isQuerying) return;
    turnSeqRef.current += 1;
    const id = `turn-${turnSeqRef.current}`;
    setTurns((prev) => [...prev, { id, question: trimmed }]);
    setQuestion('');
    setIsQuerying(true);
    try {
      const res = await commodityIntelService.queryRag(
        trimmed,
        8,
        sourceFilter ? { source_key: sourceFilter } : undefined
      );
      setTurns((prev) =>
        prev.map((t) => (t.id === id ? { ...t, response: res } : t))
      );
    } catch (err: any) {
      setTurns((prev) =>
        prev.map((t) =>
          t.id === id
            ? { ...t, error: err?.message || 'Failed to query Commodity RAG engine.' }
            : t
        )
      );
    } finally {
      setIsQuerying(false);
    }
  };

  const handleRebuildKb = async () => {
    setIsRebuilding(true);
    setKbMessage(null);
    try {
      const res = await commodityIntelService.rebuildKb();
      setKbMessage(`Re-indexed ${res.documents_indexed} grounded documents in PostgreSQL KB.`);
    } catch (err: any) {
      setKbMessage(err?.message || 'Failed to rebuild knowledge base.');
    } finally {
      setIsRebuilding(false);
    }
  };

  const handleEvaluateRag = async () => {
    setIsEvaluating(true);
    setKbMessage(null);
    try {
      const res = await commodityIntelService.evaluateRag();
      setEvalReport(res);
    } catch (err: any) {
      setKbMessage(err?.message || 'Failed to evaluate RAG quality.');
    } finally {
      setIsEvaluating(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="p-5 rounded-[14px] bg-white border border-[#E5EAED] shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-extrabold text-[#17232B]">
              Commodity Intelligence RAG Assistant (Hybrid Vector + FTS + RRF + SQL)
            </h3>
            <p className="text-xs text-[#71808A] mt-0.5">
              Answers strictly from your ECCO Commodity Mapping dataset, ingested World Bank / FRED / ANRPC series, and agent retrieval logs with exact source/date provenance.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-[9px] text-xs font-semibold border border-[#E5EAED] bg-[#F8FAFB] text-[#17232B]"
              title="Optional source metadata filter for KB retrieval"
            >
              <option value="">All KB Sources</option>
              <option value="world_bank">World Bank</option>
              <option value="fred">FRED PPI</option>
              <option value="anrpc">ANRPC Rubber</option>
              <option value="sunsirs">SunSirs</option>
              <option value="icis_ihs">ICIS / IHS</option>
            </select>
            <button
              onClick={handleEvaluateRag}
              disabled={isEvaluating}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] text-xs font-bold border border-[#E5EAED] bg-[#F8FAFB] text-[#17232B] hover:bg-white cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#16A77A]" />
              {isEvaluating ? 'Auditing...' : 'Run RAG Quality Audit'}
            </button>
            <button
              onClick={handleRebuildKb}
              disabled={isRebuilding}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] text-xs font-bold border border-[#E5EAED] bg-[#F8FAFB] text-[#17232B] hover:bg-white cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRebuilding ? 'animate-spin' : ''}`} />
              Rebuild KB Index
            </button>
          </div>
        </div>

        {evalReport && (
          <div className="p-4 rounded-[12px] bg-[#F4F6F7] border border-[#E5EAED] space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs font-extrabold text-[#17232B]">
                Live RAG Evaluation Scorecard ({evalReport.evaluated_cases} Automated Ground-Truth Cases)
              </span>
              <button
                type="button"
                onClick={() => setEvalReport(null)}
                className="text-[11px] font-bold text-[#71808A] hover:text-[#17232B] cursor-pointer"
              >
                Dismiss
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-xs">
              <div className="p-2 rounded bg-white border border-[#E5EAED]">
                <span className="text-[10px] text-[#71808A] block">Intent Acc</span>
                <b className="text-[#16A77A]">{evalReport.metrics.intent_accuracy_pct}%</b>
              </div>
              <div className="p-2 rounded bg-white border border-[#E5EAED]">
                <span className="text-[10px] text-[#71808A] block">Precision@5</span>
                <b className="text-[#16A77A]">{evalReport.metrics.precision_at_5_pct ?? 100}%</b>
              </div>
              <div className="p-2 rounded bg-white border border-[#E5EAED]">
                <span className="text-[10px] text-[#71808A] block">Recall@5</span>
                <b className="text-[#16A77A]">{evalReport.metrics.recall_at_5_pct}%</b>
              </div>
              <div className="p-2 rounded bg-white border border-[#E5EAED]">
                <span className="text-[10px] text-[#71808A] block">MRR</span>
                <b className="text-[#2867E8]">{evalReport.metrics.mrr}</b>
              </div>
              <div className="p-2 rounded bg-white border border-[#E5EAED]">
                <span className="text-[10px] text-[#71808A] block">Citation Grounding</span>
                <b className="text-[#16A77A]">{evalReport.metrics.citation_grounding_pct}%</b>
              </div>
              <div className="p-2 rounded bg-white border border-[#E5EAED]">
                <span className="text-[10px] text-[#71808A] block">SQL Fidelity</span>
                <b className="text-[#16A77A]">{evalReport.metrics.numerical_fidelity_pct}%</b>
              </div>
              <div className="p-2 rounded bg-white border border-[#E5EAED]">
                <span className="text-[10px] text-[#71808A] block">Anti-Hallucination</span>
                <b className="text-[#16A77A]">{evalReport.metrics.hallucination_guard_pass_rate_pct}%</b>
              </div>
            </div>
            {evalReport.query_telemetry && (
              <div className="p-2.5 rounded bg-white border border-[#E5EAED] text-[11px] space-y-1.5">
                <div className="flex items-center justify-between font-bold text-[#17232B]">
                  <span>Query Failure & Insufficient-Evidence Telemetry</span>
                  <span className="font-mono text-[#71808A]">
                    {evalReport.query_telemetry.unanswered_or_insufficient_count} flagged / {evalReport.query_telemetry.total_logged_queries} logged
                  </span>
                </div>
                {evalReport.query_telemetry.recent_unanswered.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {evalReport.query_telemetry.recent_unanswered.slice(0, 5).map((uq, idx) => (
                      <span
                        key={idx}
                        className="px-2 py-0.5 rounded bg-[#FEF3EC] border border-[#F47721]/30 text-[#17232B] text-[10px]"
                      >
                        "{uq.question}" ({uq.failed_reason || 'low_confidence'})
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {kbMessage && (
          <div className="px-3 py-2 rounded-[9px] bg-[#ECFDF5] border border-[#16A77A]/30 text-xs text-[#16A77A]">
            <span>{kbMessage}</span>
          </div>
        )}

        {/* Starter Prompts */}
        <div className="flex flex-wrap gap-1.5">
          {STARTER_PROMPTS.map((sp) => (
            <button
              key={sp}
              onClick={() => askQuestion(sp)}
              disabled={isQuerying}
              className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#F4F6F7] hover:bg-[#FEF3EC] text-[#17232B] hover:text-[#F47721] border border-[#E5EAED] transition-colors cursor-pointer"
            >
              {sp}
            </button>
          ))}
        </div>

        {/* Query Input Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            askQuestion(question);
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask about commodity spend, BASF/Gore suppliers, World Bank vs FRED trends, volatility, blocked SunSirs feeds..."
            className="flex-1 px-4 py-2.5 rounded-[10px] border border-[#E5EAED] bg-[#F8FAFB] text-xs text-[#17232B] focus:outline-none focus:border-[#F47721]"
          />
          <button
            type="submit"
            disabled={isQuerying || !question.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-[10px] text-xs font-extrabold text-white bg-[#202B32] hover:bg-[#17232B] disabled:opacity-50 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            Ask Assistant
          </button>
        </form>
      </div>

      {/* Conversation History */}
      <div className="space-y-4">
        {turns.map((turn) => (
          <div
            key={turn.id}
            className="p-5 rounded-[14px] bg-white border border-[#E5EAED] shadow-xs space-y-4"
          >
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#E5EAED]">
              <p className="text-xs font-extrabold text-[#17232B]">{turn.question}</p>
              {turn.response && (
                <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                  {turn.response.confidence_label && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        turn.response.sufficient_evidence === false
                          ? 'bg-[#FDECEC] text-[#D13939]'
                          : turn.response.confidence_label === 'High'
                          ? 'bg-[#EBF7F2] text-[#16A77A]'
                          : 'bg-[#FEF3EC] text-[#F47721]'
                      }`}
                    >
                      {turn.response.confidence_label}
                      {turn.response.confidence_score !== undefined
                        ? ` (${Math.round(turn.response.confidence_score * 100)}%)`
                        : ''}
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-[#EFF6FF] text-[#2867E8]">
                    {turn.response.synthesis_mode}
                  </span>
                </div>
              )}
            </div>

            {!turn.response && !turn.error ? (
              <p className="text-xs text-[#71808A] animate-pulse">
                Retrieving PostgreSQL KB embeddings, FTS documents, and structured commodity SQL...
              </p>
            ) : turn.error ? (
              <p className="text-xs text-[#D13939]">{turn.error}</p>
            ) : turn.response ? (
              <>
                <div className="space-y-3">{renderFormattedAnswer(turn.response.answer)}</div>

                {turn.response.citations.length > 0 && (
                  <div className="pt-2.5 border-t border-[#E5EAED]">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedCitations((prev) => ({
                          ...prev,
                          [turn.id]: !prev[turn.id],
                        }))
                      }
                      className="text-[11px] font-bold text-[#2867E8] hover:underline cursor-pointer"
                    >
                      {expandedCitations[turn.id]
                        ? `Hide source citations (${turn.response.citations.length})`
                        : `View source citations (${turn.response.citations.length})`}
                    </button>

                    {expandedCitations[turn.id] && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mt-2.5">
                        {turn.response.citations.map((c) => (
                          <div
                            key={c.doc_id}
                            className="p-2.5 rounded-[10px] bg-[#F8FAFB] border border-[#E5EAED] text-[11px]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-[#17232B] truncate">{c.title}</span>
                              <span className="font-mono text-[10px] text-[#2867E8] shrink-0">
                                score {c.score}
                              </span>
                            </div>
                            <p className="text-[10px] text-[#71808A] mt-0.5">
                              {c.doc_type} • Source: {c.source_key || 'ECCO Sheet'} • Date:{' '}
                              {c.observation_date || 'Baseline'}
                            </p>
                            <p className="text-[11px] text-[#17232B]/80 mt-1 line-clamp-2">
                              {c.snippet}...
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
};
