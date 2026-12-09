import React, { useRef, useState } from 'react';
import {
  MessageSquare,
  X,
  Maximize2,
  Minimize2,
  Send,
  Sparkles,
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
        <strong key={si} className="font-bold text-[#17232B]">
          {seg.slice(2, -2)}
        </strong>
      );
    }
    if (seg.startsWith('`') && seg.endsWith('`')) {
      return (
        <code
          key={si}
          className="px-1 py-0.5 rounded bg-[#F4F6F7] text-[#17232B] font-mono text-[11px]"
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
            <h5 key={li} className="text-xs font-extrabold text-[#17232B] pt-1">
              {renderInline(line.replace(/^###\s+/, ''))}
            </h5>
          );
        }
        if (line.startsWith('> ')) {
          return (
            <div
              key={li}
              className="p-2 rounded-[8px] bg-[#FEF3EC] border border-[#F47721]/30 text-[11px] text-[#17232B]"
            >
              {renderInline(line.replace(/^>\s+/, ''))}
            </div>
          );
        }
        return (
          <p key={li} className="text-xs text-[#17232B]/90 leading-relaxed m-0">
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
          aria-label="ECCO AI Procurement Assistant"
          className={`fixed bottom-20 right-4 sm:right-6 z-50 bg-white/82 backdrop-blur-2xl backdrop-saturate-150 border border-white/80 ring-1 ring-[#17232B]/10 rounded-[20px] shadow-[0_24px_60px_rgba(23,35,43,0.20),inset_0_1px_0_rgba(255,255,255,0.95)] flex flex-col overflow-hidden transition-all ${
            isExpanded
              ? 'w-[min(94vw,760px)] h-[min(82vh,700px)]'
              : 'w-[calc(100vw-2rem)] sm:w-[410px] h-[min(74vh,560px)]'
          }`}
        >
          {/* Header */}
          <div className="px-4 py-3 bg-[#202B32]/90 backdrop-blur-md border-b border-white/15 text-white flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-full bg-[#F47721]/20 border border-[#F47721]/50 flex items-center justify-center shrink-0">
                <Sparkles className="w-3.5 h-3.5 text-[#F47721]" />
              </div>
              <div className="min-w-0">
                <h3 className="text-xs font-extrabold m-0 truncate">ECCO AI Assistant</h3>
                <p className="text-[10px] text-[#9AA5B1] m-0 truncate">
                  Grounded in PostgreSQL procurement & market data
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setShowTools((prev) => !prev)}
                className="p-1.5 rounded-lg text-[#CBD5E1] hover:text-white hover:bg-[#2A3740] cursor-pointer"
                title="Assistant filters & retrieval quality audit"
                aria-label="Assistant options"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setIsExpanded((prev) => !prev)}
                className="p-1.5 rounded-lg text-[#CBD5E1] hover:text-white hover:bg-[#2A3740] cursor-pointer"
                title={isExpanded ? 'Compact view' : 'Expand view'}
                aria-label={isExpanded ? 'Restore compact assistant size' : 'Expand assistant'}
              >
                {isExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1.5 rounded-lg text-[#CBD5E1] hover:text-white hover:bg-[#2A3740] cursor-pointer"
                title="Close assistant"
                aria-label="Close AI Assistant"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Optional Advanced Retrieval Controls (Hidden by default) */}
          {showTools && (
            <div className="p-3 bg-white/60 backdrop-blur-md border-b border-[#E5EAED]/80 space-y-2 text-[11px] shrink-0">
              <div className="flex items-center gap-2 flex-wrap">
                <select
                  value={sourceFilter}
                  onChange={(e) => setSourceFilter(e.target.value)}
                  className="px-2 py-1 rounded border border-[#E5EAED] bg-white text-[#17232B] font-semibold"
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
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E5EAED] bg-white hover:bg-[#F4F6F7] font-bold cursor-pointer"
                >
                  <ShieldCheck className="w-3 h-3 text-[#16A77A]" />
                  {isAuditing ? 'Auditing...' : 'Quality Audit'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleRebuild()}
                  disabled={isRebuilding}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#E5EAED] bg-white hover:bg-[#F4F6F7] font-bold cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${isRebuilding ? 'animate-spin' : ''}`} />
                  Refresh Index
                </button>
              </div>
              {statusNotice && <div className="text-[#16A77A] font-medium">{statusNotice}</div>}
              {evalReport && (
                <div className="grid grid-cols-4 gap-1.5 pt-1 text-[10px]">
                  <div className="p-1.5 rounded bg-white border border-[#E5EAED]">
                    <span className="text-[#71808A] block">Precision@5</span>
                    <b className="text-[#16A77A]">{evalReport.metrics.precision_at_5_pct ?? 100}%</b>
                  </div>
                  <div className="p-1.5 rounded bg-white border border-[#E5EAED]">
                    <span className="text-[#71808A] block">Recall@5</span>
                    <b className="text-[#16A77A]">{evalReport.metrics.recall_at_5_pct}%</b>
                  </div>
                  <div className="p-1.5 rounded bg-white border border-[#E5EAED]">
                    <span className="text-[#71808A] block">Grounding</span>
                    <b className="text-[#16A77A]">{evalReport.metrics.citation_grounding_pct}%</b>
                  </div>
                  <div className="p-1.5 rounded bg-white border border-[#E5EAED]">
                    <span className="text-[#71808A] block">MRR</span>
                    <b className="text-[#2867E8]">{evalReport.metrics.mrr}</b>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Conversation Feed */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-[#F4F6F7]/45">
            {turns.length === 0 ? (
              <div className="space-y-3 pt-1">
                <div className="p-3 rounded-[12px] bg-white border border-[#E5EAED] text-xs text-[#71808A] leading-relaxed">
                  Ask anything about SKU demand, forecasts, stockout risks, supplier delivery OTIF, or commodity market shifts.
                </div>
                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#71808A] block px-1">
                    Suggested Questions
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {SUGGESTED_QUESTIONS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => void askQuestion(q)}
                        className="text-left px-2.5 py-1.5 rounded-[10px] bg-white hover:bg-[#FEF3EC] border border-[#E5EAED] hover:border-[#F47721]/40 text-[11px] font-medium text-[#17232B] transition-colors cursor-pointer"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              turns.map((turn) => (
                <div
                  key={turn.id}
                  className="p-3 rounded-[12px] bg-white border border-[#E5EAED] shadow-2xs space-y-2"
                >
                  <div className="flex items-start justify-between gap-2 pb-2 border-b border-[#E5EAED]">
                    <span className="text-xs font-extrabold text-[#17232B]">{turn.question}</span>
                    {turn.response?.confidence_label && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[9px] font-bold shrink-0 ${
                          turn.response.sufficient_evidence === false
                            ? 'bg-[#FDECEC] text-[#D13939]'
                            : turn.response.confidence_label === 'High'
                            ? 'bg-[#EBF7F2] text-[#16A77A]'
                            : 'bg-[#FEF3EC] text-[#F47721]'
                        }`}
                      >
                        {turn.response.confidence_label}
                      </span>
                    )}
                  </div>

                  {!turn.response && !turn.error ? (
                    <p className="text-[11px] text-[#71808A] animate-pulse m-0">
                      Checking procurement ledger & market records...
                    </p>
                  ) : turn.error ? (
                    <p className="text-xs text-[#D13939] m-0">{turn.error}</p>
                  ) : turn.response ? (
                    <>
                      <div className="space-y-1.5">{renderAnswer(turn.response.answer)}</div>
                      {turn.response.citations.length > 0 && (
                        <div className="pt-2 border-t border-[#E5EAED]">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCitations((prev) => ({
                                ...prev,
                                [turn.id]: !prev[turn.id],
                              }))
                            }
                            className="text-[10px] font-bold text-[#2867E8] hover:underline cursor-pointer"
                          >
                            {expandedCitations[turn.id]
                              ? `Hide Sources (${turn.response.citations.length})`
                              : `Show Sources (${turn.response.citations.length})`}
                          </button>
                          {expandedCitations[turn.id] && (
                            <div className="mt-1.5 space-y-1.5">
                              {turn.response.citations.map((c) => (
                                <div
                                  key={c.doc_id}
                                  className="p-2 rounded bg-[#F8FAFB] border border-[#E5EAED] text-[10px]"
                                >
                                  <div className="font-bold text-[#17232B]">{c.title}</div>
                                  <div className="text-[#71808A]">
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
            className="p-3 bg-white/75 backdrop-blur-md border-t border-white/70 flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about demand, prices, suppliers..."
              className="flex-1 px-3 py-2 rounded-[10px] border border-[#E5EAED]/90 bg-white/80 text-xs text-[#17232B] focus:outline-none focus:border-[#F47721]"
            />
            <button
              type="submit"
              disabled={isQuerying || !question.trim()}
              className="p-2 rounded-[10px] bg-[#F47721] hover:bg-[#D9610E] text-white disabled:opacity-50 cursor-pointer shrink-0 shadow-xs"
              aria-label="Send message"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        </section>
      )}

      {/* Glassmorphic Floating Launcher Button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className="group fixed bottom-5 right-4 sm:right-6 z-50 inline-flex items-center gap-2.5 pl-2.5 pr-4 py-2 rounded-full bg-gradient-to-br from-white/75 via-white/55 to-[#EBF2F7]/65 hover:from-white/90 hover:via-white/75 hover:to-white/85 backdrop-blur-xl backdrop-saturate-150 text-[#17232B] border border-white/85 ring-1 ring-[#17232B]/10 shadow-[0_10px_30px_rgba(23,35,43,0.14),0_2px_10px_rgba(244,119,33,0.12),inset_0_1.5px_1px_rgba(255,255,255,0.95)] hover:shadow-[0_14px_36px_rgba(23,35,43,0.18),0_4px_14px_rgba(244,119,33,0.18),inset_0_1.5px_1px_rgba(255,255,255,1)] hover:-translate-y-0.5 active:translate-y-0 transition-all duration-200 cursor-pointer"
        aria-label={isOpen ? 'Close AI Assistant' : 'Open AI Assistant'}
        title="Ask ECCO Procurement AI Assistant"
      >
        <span className="w-7 h-7 rounded-full bg-[#F47721]/15 border border-[#F47721]/30 flex items-center justify-center shadow-[inset_0_1px_0_rgba(255,255,255,0.7)] group-hover:bg-[#F47721]/22 transition-colors">
          <MessageSquare className="w-3.5 h-3.5 text-[#F47721]" />
        </span>
        <span className="text-xs font-extrabold tracking-tight text-[#17232B]">
          {isOpen ? 'Close AI' : 'Ask ECCO AI'}
        </span>
      </button>
    </>
  );
};
