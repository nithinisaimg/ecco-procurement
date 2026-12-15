import React, { useEffect, useRef, useState } from 'react';
import {
  MessageSquare,
  X,
  Maximize2,
  Minimize2,
  Send,
  SlidersHorizontal,
  ShieldCheck,
  RefreshCw,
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

const SUGGESTED_QUESTIONS = [
  'Which products have the highest demand?',
  'Which commodities have experienced significant price changes?',
  'Which suppliers have delivery issues?',
  'What are the forecasted requirements for top SKUs?',
  'Which products have potential stockout risks?',
];

const renderInline = (line: string) =>
  line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((seg, si) => {
    if (seg.startsWith('**') && seg.endsWith('**')) {
      return (
        <strong key={si} className="font-semibold text-[#17232B]">
          {seg.slice(2, -2)}
        </strong>
      );
    }
    if (seg.startsWith('`') && seg.endsWith('`')) {
      return (
        <code
          key={si}
          className="px-1 py-0.5 rounded-[4px] bg-[#EDF1F3] text-[#17232B] font-mono text-[11px]"
        >
          {seg.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={si}>{seg}</React.Fragment>;
  });

const renderAnswer = (text: string) =>
  text.split('\n\n').map((block, bi) => (
    <div key={bi} className="space-y-1">
      {block.split('\n').map((line, li) => {
        if (line.startsWith('### ')) {
          return (
            <h5 key={li} className="text-xs font-semibold text-[#17232B] pt-1">
              {renderInline(line.replace(/^###\s+/, ''))}
            </h5>
          );
        }
        if (line.startsWith('> ')) {
          return (
            <div
              key={li}
              className="pl-2.5 py-1 border-l-2 border-[#F47721] bg-[#FFF5EE] text-[11px] text-[#17232B]"
            >
              {renderInline(line.replace(/^>\s+/, ''))}
            </div>
          );
        }
        return (
          <p key={li} className="text-xs text-[#17232B] leading-relaxed m-0">
            {renderInline(line)}
          </p>
        );
      })}
    </div>
  ));

export const FloatingRagAssistant: React.FC = () => {
  const turnSeqRef = useRef(0);
  const [isOpen, setIsOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [showTools, setShowTools] = useState(false);
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [expandedCitations, setExpandedCitations] = useState<Record<string, boolean>>({});
  const [isQuerying, setIsQuerying] = useState(false);
  const [isAuditing, setIsAuditing] = useState(false);
  const [isRebuilding, setIsRebuilding] = useState(false);
  const [sourceFilter, setSourceFilter] = useState('');
  const [evalReport, setEvalReport] = useState<RagEvaluationResponse | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  const askQuestion = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || isQuerying) return;
    turnSeqRef.current += 1;
    const id = `float-turn-${turnSeqRef.current}`;
    setTurns((prev) => [...prev, { id, question: trimmed }]);
    setQuestion('');
    setIsQuerying(true);
    try {
      const res = await commodityIntelService.queryRag(
        trimmed,
        8,
        sourceFilter ? { source_key: sourceFilter } : undefined
      );
      setTurns((prev) => prev.map((t) => (t.id === id ? { ...t, response: res } : t)));
    } catch (err) {
      const msg = (err as { message?: string })?.message || 'Unable to query procurement assistant.';
      setTurns((prev) => prev.map((t) => (t.id === id ? { ...t, error: msg } : t)));
    } finally {
      setIsQuerying(false);
    }
  };

  const handleAudit = async () => {
    setIsAuditing(true);
    setStatusNotice(null);
    try {
      const res = await commodityIntelService.evaluateRag();
      setEvalReport(res);
    } catch (err) {
      setStatusNotice((err as { message?: string })?.message || 'Audit failed.');
    } finally {
      setIsAuditing(false);
    }
  };

  const handleRebuild = async () => {
    setIsRebuilding(true);
    setStatusNotice(null);
    try {
      const res = await commodityIntelService.rebuildKb();
      setStatusNotice(`Knowledge base refreshed (${res.documents_indexed} indexed documents).`);
    } catch (err) {
      setStatusNotice((err as { message?: string })?.message || 'KB rebuild failed.');
    } finally {
      setIsRebuilding(false);
    }
  };

  return (
    <>
      {isOpen && (
        <section
          role="dialog"
          aria-label="Procurement Assistant"
          className={`fixed bottom-16 right-4 sm:right-6 z-50 bg-white border border-[#CBD4DA] rounded-[8px] shadow-[0_14px_34px_-8px_rgba(23,35,43,0.18)] flex flex-col overflow-hidden ${
            isExpanded
              ? 'w-[min(94vw,760px)] h-[min(82vh,700px)]'
              : 'w-[calc(100vw-2rem)] sm:w-[410px] h-[min(74vh,560px)]'
          }`}
        >
          {/* Solid Slate Header */}
          <div className="px-4 py-3 bg-[#202B32] border-b border-[#2C3A42] text-white flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <MessageSquare className="w-4 h-4 text-[#F47721] shrink-0" />
              <div className="min-w-0">
                <h3 className="text-xs font-semibold m-0 truncate">Procurement Assistant</h3>
                <p className="text-[11px] text-[#B2BEC6] m-0 truncate">
                  Queries live PostgreSQL and commodity records
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setShowTools((prev) => !prev)}
                className={`p-1.5 rounded-[6px] cursor-pointer transition-colors ${
                  showTools
                    ? 'bg-[#2A3740] text-white'
                    : 'text-[#B2BEC6] hover:text-white hover:bg-[#2A3740]'
                }`}
                title="Retrieval filter & audit tools"
                aria-label="Assistant options"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setIsExpanded((prev) => !prev)}
                className="p-1.5 rounded-[6px] text-[#B2BEC6] hover:text-white hover:bg-[#2A3740] cursor-pointer transition-colors"
                title={isExpanded ? 'Restore compact size' : 'Expand assistant'}
                aria-label={isExpanded ? 'Restore compact assistant size' : 'Expand assistant'}
              >
                {isExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1.5 rounded-[6px] text-[#B2BEC6] hover:text-white hover:bg-[#2A3740] cursor-pointer transition-colors"
                title="Close assistant (Esc)"
                aria-label="Close Procurement Assistant"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Optional Retrieval Controls (Hidden by default) */}
          {showTools && (
            <div className="p-3 bg-[#F8FAFB] border-b border-[#E2E7EB] space-y-2 text-[11px] shrink-0">
              <div className="flex items-center gap-2 flex-wrap">
                <select
                  value={sourceFilter}
                  onChange={(e) => setSourceFilter(e.target.value)}
                  className="crm-input px-2.5 py-1 font-medium"
                  aria-label="Filter assistant sources"
                >
                  <option value="">All Data Sources</option>
                  <option value="world_bank">World Bank</option>
                  <option value="fred">FRED PPI</option>
                  <option value="anrpc">ANRPC Rubber</option>
                </select>
                <button
                  type="button"
                  onClick={() => void handleAudit()}
                  disabled={isAuditing}
                  className="crm-btn-secondary py-1 px-2.5"
                >
                  <ShieldCheck className="w-3 h-3 text-[#16A77A]" />
                  {isAuditing ? 'Auditing...' : 'Quality Audit'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleRebuild()}
                  disabled={isRebuilding}
                  className="crm-btn-secondary py-1 px-2.5"
                >
                  <RefreshCw className={`w-3 h-3 ${isRebuilding ? 'animate-spin' : ''}`} />
                  Refresh Index
                </button>
              </div>
              {statusNotice && <div className="text-[#117A5A] font-medium">{statusNotice}</div>}
              {evalReport && (
                <div className="grid grid-cols-4 divide-x divide-[#E2E7EB] bg-white border border-[#E2E7EB] rounded-[6px] text-[10px]">
                  <div className="p-1.5">
                    <span className="text-[#55646E] block">Precision@5</span>
                    <b className="text-[#117A5A] tabular-nums">{evalReport.metrics.precision_at_5_pct ?? 100}%</b>
                  </div>
                  <div className="p-1.5">
                    <span className="text-[#55646E] block">Recall@5</span>
                    <b className="text-[#117A5A] tabular-nums">{evalReport.metrics.recall_at_5_pct}%</b>
                  </div>
                  <div className="p-1.5">
                    <span className="text-[#55646E] block">Grounding</span>
                    <b className="text-[#117A5A] tabular-nums">{evalReport.metrics.citation_grounding_pct}%</b>
                  </div>
                  <div className="p-1.5">
                    <span className="text-[#55646E] block">MRR</span>
                    <b className="text-[#2867E8] tabular-nums">{evalReport.metrics.mrr}</b>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Conversation Feed */}
          <div className="flex-1 overflow-y-auto divide-y divide-[#E2E7EB] bg-white">
            {turns.length === 0 ? (
              <div className="p-4 space-y-4">
                <p className="text-xs text-[#55646E] leading-relaxed m-0">
                  Ask about SKU demand trends, model forecasts, stockout exposure, supplier OTIF, or commodity benchmarks.
                </p>
                <div className="space-y-1.5">
                  <span className="text-[11px] font-medium text-[#55646E] block">
                    Common questions
                  </span>
                  <div className="flex flex-col gap-1.5">
                    {SUGGESTED_QUESTIONS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => void askQuestion(q)}
                        className="text-left px-3 py-2 rounded-[6px] bg-[#F8FAFB] hover:bg-[#EDF1F3] border border-[#E2E7EB] text-xs font-medium text-[#17232B] transition-colors cursor-pointer"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              turns.map((turn) => (
                <div key={turn.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold text-[#17232B]">{turn.question}</span>
                    {turn.response?.confidence_label && (
                      <span
                        className={`px-1.5 py-0.5 rounded-[4px] text-[10px] font-medium shrink-0 ${
                          turn.response.sufficient_evidence === false
                            ? 'bg-[#FDECEC] text-[#B32828]'
                            : turn.response.confidence_label === 'High'
                            ? 'bg-[#EBF7F2] text-[#117A5A]'
                            : 'bg-[#FFF5EE] text-[#B84F0B]'
                        }`}
                      >
                        {turn.response.confidence_label}
                      </span>
                    )}
                  </div>

                  {!turn.response && !turn.error ? (
                    <p className="text-[11px] text-[#55646E] m-0">
                      Searching procurement ledger and commodity records...
                    </p>
                  ) : turn.error ? (
                    <p className="text-xs text-[#B32828] m-0">{turn.error}</p>
                  ) : turn.response ? (
                    <>
                      <div className="space-y-1.5">{renderAnswer(turn.response.answer)}</div>
                      {turn.response.citations.length > 0 && (
                        <div className="pt-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCitations((prev) => ({
                                ...prev,
                                [turn.id]: !prev[turn.id],
                              }))
                            }
                            className="text-[11px] font-medium text-[#2867E8] hover:underline cursor-pointer"
                          >
                            {expandedCitations[turn.id]
                              ? `Hide sources (${turn.response.citations.length})`
                              : `View sources (${turn.response.citations.length})`}
                          </button>
                          {expandedCitations[turn.id] && (
                            <div className="mt-1.5 border-l-2 border-[#E2E7EB] pl-3 space-y-1.5">
                              {turn.response.citations.map((c) => (
                                <div key={c.doc_id} className="text-[11px]">
                                  <div className="font-medium text-[#17232B]">{c.title}</div>
                                  <div className="text-[#55646E]">
                                    {c.source_key || 'ECCO Data'} • {c.observation_date || 'Baseline'}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  ) : null}
                </div>
              ))
            )}
          </div>

          {/* Input Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void askQuestion(question);
            }}
            className="p-3 bg-[#F8FAFB] border-t border-[#E2E7EB] flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about demand, prices, or suppliers..."
              aria-label="Ask procurement assistant"
              className="flex-1 px-3 py-1.5 rounded-[6px] border border-[#CBD4DA] bg-white text-xs text-[#17232B] placeholder:text-[#6E7E88] focus:outline-none focus:border-[#F47721]"
            />
            <button
              type="submit"
              disabled={isQuerying || !question.trim()}
              className="p-2 rounded-[6px] bg-[#F47721] hover:bg-[#D86211] text-white disabled:opacity-45 cursor-pointer shrink-0 transition-colors"
              aria-label="Send question"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </section>
      )}

      {/* Clean Solid Launcher */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="fixed bottom-5 right-4 sm:right-6 z-50 inline-flex items-center gap-2 px-3.5 py-2 rounded-[8px] bg-[#202B32] hover:bg-[#17232B] text-white border border-[#2C3A42] shadow-[0_6px_16px_rgba(23,35,43,0.18)] transition-colors cursor-pointer"
        aria-label={isOpen ? 'Close Procurement Assistant' : 'Open Procurement Assistant'}
        aria-expanded={isOpen}
      >
        <MessageSquare className="w-4 h-4 text-[#F47721]" />
        <span className="text-xs font-semibold">
          {isOpen ? 'Close Assistant' : 'Ask ECCO'}
        </span>
      </button>
    </>
  );
};
