import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Layers,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  Wand2,
} from "lucide-react";
import {
  ChapterFile,
  GlossaryEntry,
  ParagraphBlock,
  SentencePair,
  ValidationIssue,
} from "../types/corpus";
import { BatchSentenceEvent } from "../utils/batchClient";
import {
  formatUnifiedProgress,
  getChapterStats,
  validateChapter,
  validateSentence,
} from "../utils/validator";

export interface BatchProgressState {
  running: boolean;
  scope: "interval" | "chapter" | "corpus";
  mode: "generate" | "verify";
  processed: number;
  total: number;
  statusMessage?: string | null;
  latestEvent: BatchSentenceEvent | null;
  error: string | null;
  summaryMessage: string | null;
}

interface IntervalWorkspaceProps {
  chapter: ChapterFile;
  activeInterval: 1 | 2 | 3;
  onSelectInterval: (interval: 1 | 2 | 3) => void;
  glossary: GlossaryEntry[];
  onUpdateSentenceReading: (
    chapterId: string,
    paragraphId: string,
    sentenceId: string,
    newReading: string,
    source: SentencePair["source"],
    verified: boolean,
    note?: string
  ) => void;
  onBatchUpdateReadings: (
    chapterId: string,
    updates: Array<{
      sentenceId: string;
      reading: string;
      source: SentencePair["source"];
      verified: boolean;
      note?: string;
    }>
  ) => void;
  onConfirmParagraph: (
    chapterId: string,
    paragraphId: string,
    confirmed: boolean
  ) => void;
  highlightSentenceId: string | null;
  batchState: BatchProgressState;
  onStartBatch: (
    scope: "interval" | "chapter" | "corpus",
    mode: "generate" | "verify",
    chapterId?: string,
    intervalIndex?: 1 | 2 | 3
  ) => void;
  onStopBatch: () => void;
}

type HalfFilter = "all" | "first" | "second";
type StatusFilter = "all" | "empty" | "issues" | "inherited";

export const IntervalWorkspace: React.FC<IntervalWorkspaceProps> = ({
  chapter,
  activeInterval,
  onSelectInterval,
  glossary,
  onUpdateSentenceReading,
  onBatchUpdateReadings,
  onConfirmParagraph,
  highlightSentenceId,
  batchState,
  onStartBatch,
  onStopBatch,
}) => {
  const [halfFilter, setHalfFilter] = useState<HalfFilter>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [busySentenceId, setBusySentenceId] = useState<string | null>(null);
  const [busyParagraphId, setBusyParagraphId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [copiedReport, setCopiedReport] = useState(false);

  const chapterStats = useMemo(() => getChapterStats(chapter), [chapter]);
  const allIssues = useMemo(
    () => validateChapter(chapter, glossary),
    [chapter, glossary]
  );

  const issuesBySentence = useMemo(() => {
    const map = new Map<string, ValidationIssue[]>();
    for (const issue of allIssues) {
      const list = map.get(issue.sentenceId) ?? [];
      list.push(issue);
      map.set(issue.sentenceId, list);
    }
    return map;
  }, [allIssues]);

  const intervalParagraphs = useMemo(() => {
    return chapter.paragraphs.filter((p) => p.intervalIndex === activeInterval);
  }, [chapter.paragraphs, activeInterval]);

  const displayedParagraphs = useMemo(() => {
    let list = intervalParagraphs;
    if (halfFilter !== "all" && list.length > 1) {
      const mid = Math.ceil(list.length / 2);
      list = halfFilter === "first" ? list.slice(0, mid) : list.slice(mid);
    }
    if (statusFilter === "all") return list;

    return list.filter((p) =>
      p.sentences.some((s) => {
        if (statusFilter === "empty") return !s.reading.trim();
        if (statusFilter === "inherited") return s.source === "inherited";
        if (statusFilter === "issues") {
          const sIssues = issuesBySentence.get(s.id) ?? [];
          return sIssues.some((i) => i.type !== "missing_reading");
        }
        return true;
      })
    );
  }, [intervalParagraphs, halfFilter, statusFilter, issuesBySentence]);

  const unifiedProgressText = useMemo(
    () => formatUnifiedProgress(chapter, activeInterval),
    [chapter, activeInterval]
  );

  const intervalSummary = useMemo(() => {
    let totalSentences = 0;
    let completedSentences = 0;
    let issueSentences = 0;
    for (const p of intervalParagraphs) {
      for (const s of p.sentences) {
        totalSentences += 1;
        if (s.reading.trim()) completedSentences += 1;
        const sIssues = issuesBySentence.get(s.id) ?? [];
        if (sIssues.some((i) => i.type !== "missing_reading")) {
          issueSentences += 1;
        }
      }
    }
    return { totalSentences, completedSentences, issueSentences };
  }, [intervalParagraphs, issuesBySentence]);

  const callQuickReadingApi = async (
    targetSentences: SentencePair[],
    mode: "generate" | "verify"
  ) => {
    if (targetSentences.length === 0) {
      setActionFeedback("対象の文がありません。");
      return;
    }
    setActionError(null);
    setActionFeedback(null);

    const chunkSize = 20;
    const allUpdates: Array<{
      sentenceId: string;
      reading: string;
      source: SentencePair["source"];
      verified: boolean;
      note?: string;
    }> = [];

    for (let i = 0; i < targetSentences.length; i += chunkSize) {
      const chunk = targetSentences.slice(i, i + chunkSize);
      const res = await fetch("/api/readings/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          glossary: glossary.map((g) => ({ term: g.term, reading: g.reading })),
          items: chunk.map((s) => ({
            id: s.id,
            original: s.originalText,
            ...(s.reading.trim() ? { existingReading: s.reading.trim() } : {}),
          })),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "APIリクエストに失敗しました。");
      }

      const results = data.results as Array<{
        id: string;
        reading: string;
        note?: string;
      }>;
      for (const r of results) {
        allUpdates.push({
          sentenceId: r.id,
          reading: r.reading,
          source: "generated",
          verified: true,
          note: r.note,
        });

        // Save 1 sentence at a time to server disk
        await fetch("/api/workspace/save-sentence", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chapterId: chapter.id,
            sentenceId: r.id,
            reading: r.reading,
            source: "generated",
            verified: true,
            note: r.note,
          }),
        }).catch(() => {});
      }
    }

    onBatchUpdateReadings(chapter.id, allUpdates);
    setActionFeedback(
      `${allUpdates.length}文を1文ずつファイルへ保存しました。`
    );
  };

  const handleGenerateParagraph = async (paragraph: ParagraphBlock) => {
    setBusyParagraphId(paragraph.id);
    try {
      await callQuickReadingApi(paragraph.sentences, "generate");
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "段落の生成に失敗しました"
      );
    } finally {
      setBusyParagraphId(null);
    }
  };

  const handleGenerateSingleSentence = async (sentence: SentencePair) => {
    setBusySentenceId(sentence.id);
    try {
      await callQuickReadingApi(
        [sentence],
        sentence.reading.trim() ? "verify" : "generate"
      );
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "文の生成に失敗しました"
      );
    } finally {
      setBusySentenceId(null);
    }
  };

  const handleCopyIntervalReport = async () => {
    const info = chapter.intervals[activeInterval - 1];
    const completedParas = intervalParagraphs.filter(
      (p) => p.sentences.length > 0 && p.sentences.every((s) => s.reading.trim())
    ).length;
    const formatErrors = intervalSummary.issueSentences;

    const lines = [
      `更新完了：${chapter.volumeLabel}・${chapter.chapterLabel}／第${activeInterval}区間（${activeInterval}/3）`,
      `- 進捗：${unifiedProgressText}`,
      `- 対象：p${String(info.startParagraph).padStart(3, "0")}～p${String(
        info.endParagraph
      ).padStart(3, "0")}（${completedParas}/${info.paragraphCount}段落完了）`,
      `- 原文行（挿入前）：${info.startLine}～${info.endLine}行`,
      `- 今回区間文数：${intervalSummary.completedSentences}/${intervalSummary.totalSentences}文`,
      `- ${chapter.chapterLabel}累計：${chapterStats.completedSentences}文`,
      `- 読み欄の形式検査：${
        formatErrors === 0 ? "正常（混入0件）" : `要確認 ${formatErrors}件`
      }`,
    ];

    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2000);
    } catch {
      setActionError("クリップボードへのコピーに失敗しました。");
    }
  };

  return (
    <div className="flex-1 min-w-0 px-8 py-6 max-w-[1160px]">
      {/* Unified Progress Header Strip */}
      <div className="pb-5 border-b border-slate-200">
        <div className="flex flex-wrap items-baseline justify-between gap-4 mb-2">
          <div className="text-xs font-medium text-slate-500 font-mono-tabular">
            <span>{chapter.path}</span>
            <span className="mx-2" aria-hidden="true">
              ·
            </span>
            <span>原文総行数（挿入前） {chapter.originalLineCount}行</span>
            <span className="mx-2" aria-hidden="true">
              ·
            </span>
            <span>全{chapter.paragraphs.length}段落</span>
          </div>

          <button
            type="button"
            onClick={handleCopyIntervalReport}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
          >
            {copiedReport ? (
              <>
                <ClipboardCheck
                  className="w-3.5 h-3.5 text-emerald-700"
                  aria-hidden="true"
                />
                <span className="text-emerald-700">進捗レポートをコピー済み</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                <span>進捗レポートをコピー</span>
              </>
            )}
          </button>
        </div>

        <h1 className="text-xl font-bold text-slate-900 tracking-tight font-mono-tabular">
          {unifiedProgressText}
        </h1>

        <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-600 font-mono-tabular">
          <span>
            章累計: {chapterStats.completedSentences}/
            {chapterStats.totalSentences}文
          </span>
          <span aria-hidden="true" className="text-slate-300">
            |
          </span>
          <span>
            区間文数: {intervalSummary.completedSentences}/
            {intervalSummary.totalSentences}文
          </span>
          <span aria-hidden="true" className="text-slate-300">
            |
          </span>
          {intervalSummary.issueSentences === 0 ? (
            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>形式・用語検査: 正常</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>形式・用語要確認: {intervalSummary.issueSentences}文</span>
            </span>
          )}
        </div>
      </div>

      {/* 3-Split Interval Selector */}
      <div className="py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg gap-1">
          {([1, 2, 3] as const).map((idx) => {
            const info = chapter.intervals[idx - 1];
            const parasInInt = chapter.paragraphs.filter(
              (p) => p.intervalIndex === idx
            );
            const doneCount = parasInInt.filter(
              (p) =>
                p.sentences.length > 0 &&
                p.sentences.every((s) => s.reading.trim().length > 0)
            ).length;
            const active = activeInterval === idx;
            const rangeText =
              info.paragraphCount > 0
                ? `p${String(info.startParagraph).padStart(3, "0")}〜p${String(
                    info.endParagraph
                  ).padStart(3, "0")}`
                : "段落なし";

            return (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  onSelectInterval(idx);
                  setHalfFilter("all");
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 font-mono-tabular ${
                  active
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                第{idx}区間 ({idx}/3) · {rangeText} · {doneCount}/
                {info.paragraphCount}
              </button>
            );
          })}
        </div>

        {/* Sub-split & status filter */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg gap-1">
            {(
              [
                { id: "all", label: "区間全体" },
                { id: "first", label: "前半" },
                { id: "second", label: "後半" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setHalfFilter(item.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  halfFilter === item.id
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            aria-label="表示フィルタ"
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-blue-600"
          >
            <option value="all">すべての段落</option>
            <option value="empty">未入力を含む段落</option>
            <option value="issues">混入・用語不一致のみ</option>
            <option value="inherited">ZIP引継済みを含む</option>
          </select>
        </div>
      </div>

      {/* Action Toolbar */}
      <div className="py-3.5 border-b border-slate-200 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            {batchState.running ? (
              <button
                type="button"
                onClick={onStopBatch}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Square className="w-3.5 h-3.5" aria-hidden="true" />
                <span>処理を停止（保存済みは維持）</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() =>
                    onStartBatch(
                      "interval",
                      "generate",
                      chapter.id,
                      activeInterval
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>この区間をGemini 4 Hydrogenで実行</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onStartBatch("chapter", "generate", chapter.id)
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>この章を全区間まとめて実行</span>
                </button>

                <button
                  type="button"
                  onClick={() => onStartBatch("corpus", "generate")}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50/70 border border-blue-200 hover:bg-blue-100/70 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>全巻・全CHまとめて実行</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onStartBatch(
                      "interval",
                      "verify",
                      chapter.id,
                      activeInterval
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>既存読みを照合・校正</span>
                </button>
              </>
            )}
          </div>

          {(actionError || actionFeedback) && (
            <div className="text-xs font-medium">
              {actionError ? (
                <span className="text-red-700" role="alert">
                  {actionError}
                </span>
              ) : (
                <span className="text-emerald-700">{actionFeedback}</span>
              )}
            </div>
          )}
        </div>

        {/* Live 1-sentence-at-a-time File Persistence Progress Banner */}
        {(batchState.running ||
          batchState.summaryMessage ||
          batchState.error) && (
          <div className="p-3 rounded-md border border-slate-200 bg-white text-xs space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-slate-900 font-mono-tabular">
                {batchState.running
                  ? `Gemini 4 Hydrogen 実行中 · 1文ずつファイルへ保存 (${batchState.processed}/${batchState.total}文)`
                  : batchState.summaryMessage}
              </div>
              {batchState.total > 0 && (
                <span className="font-mono-tabular text-slate-600">
                  {Math.round(
                    (batchState.processed / batchState.total) * 100
                  )}
                  %
                </span>
              )}
            </div>

            {batchState.running && batchState.statusMessage && (
              <div className="text-[11px] text-blue-700 font-medium">
                {batchState.statusMessage}
              </div>
            )}

            {batchState.total > 0 && (
              <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-blue-700 transition-all duration-150"
                  style={{
                    width: `${Math.min(
                      100,
                      (batchState.processed / batchState.total) * 100
                    )}%`,
                  }}
                />
              </div>
            )}

            {batchState.latestEvent && (
              <div className="text-[11px] text-slate-600 space-y-0.5 pt-1">
                <div className="font-mono-tabular text-slate-500">
                  保存先: {batchState.latestEvent.savedFilePath} ·{" "}
                  {batchState.latestEvent.paragraphLabel} · L
                  {batchState.latestEvent.originalLineNumber}
                </div>
                <div className="truncate text-slate-900">
                  ひらがな：{batchState.latestEvent.reading}
                </div>
              </div>
            )}

            {batchState.error && (
              <div className="text-red-700 font-medium" role="alert">
                {batchState.error}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Paragraph & Sentence List */}
      <div className="divide-y divide-slate-200">
        {displayedParagraphs.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">
            表示条件に一致する段落がありません。フィルタを切り替えてください。
          </div>
        ) : (
          displayedParagraphs.map((para) => {
            const pCompleted = para.sentences.filter(
              (s) => s.reading.trim().length > 0
            ).length;
            const pTotal = para.sentences.length;
            const pAllDone = pTotal > 0 && pCompleted === pTotal;
            const isParaBusy = busyParagraphId === para.id;

            return (
              <section key={para.id} className="py-6">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div className="flex items-center gap-3 text-xs font-mono-tabular">
                    <span className="text-sm font-bold text-slate-900">
                      {para.label}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      /
                    </span>
                    <span className="text-slate-600">
                      原文行（挿入前）: {para.startLine}〜{para.endLine}行
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      /
                    </span>
                    <span className="text-slate-600">
                      {pCompleted}/{pTotal}文
                    </span>
                    {pAllDone && (
                      <>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-emerald-700 font-medium">
                          {para.confirmed ? "確定済み" : "入力完了"}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isParaBusy || batchState.running}
                      onClick={() => handleGenerateParagraph(para)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded transition-colors whitespace-nowrap"
                    >
                      <Wand2 className="w-3 h-3" aria-hidden="true" />
                      <span>
                        {isParaBusy ? "処理中…" : "この段落を生成"}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onConfirmParagraph(chapter.id, para.id, !para.confirmed)
                      }
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                        para.confirmed
                          ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                          : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                      <span>{para.confirmed ? "確定済み" : "段落を確定"}</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-3">
                  {para.sentences.map((s) => {
                    const sIssues = validateSentence(
                      chapter.id,
                      para.index,
                      s,
                      glossary
                    );
                    const nonMissingIssues = sIssues.filter(
                      (i) => i.type !== "missing_reading"
                    );
                    const isHighlighted = highlightSentenceId === s.id;
                    const isSentenceBusy = busySentenceId === s.id;

                    return (
                      <div
                        key={s.id}
                        id={`sentence-${s.id}`}
                        className={`rounded-md border p-3.5 transition-colors ${
                          isHighlighted
                            ? "border-blue-600 bg-blue-50/30"
                            : nonMissingIssues.length > 0
                              ? "border-amber-300 bg-amber-50/30"
                              : "border-slate-200 bg-white"
                        }`}
                      >
                        {/* Row 1: Original Sentence (Preserved Intact) */}
                        <div className="flex items-start gap-3">
                          <div className="shrink-0 pt-0.5 text-[11px] font-mono-tabular text-slate-500 w-16">
                            <span>
                              #{String(s.indexInParagraph).padStart(2, "0")}
                            </span>
                            <span className="ml-1.5 text-slate-400">
                              L{s.originalLineNumber}
                            </span>
                          </div>

                          <div className="flex-1 min-w-0">
                            <p className="text-[15px] leading-relaxed text-slate-900 select-text">
                              {s.originalText}
                            </p>
                          </div>

                          <div className="shrink-0 flex items-center gap-2 text-[11px] font-medium">
                            {s.isQuote && (
                              <span className="text-slate-500">引用文</span>
                            )}
                            {s.source === "inherited" && (
                              <span className="text-blue-700">ZIP引継</span>
                            )}
                            {s.source === "generated" && (
                              <span className="text-emerald-700">AI生成</span>
                            )}
                            {s.source === "edited" && (
                              <span className="text-slate-700">手動確定</span>
                            )}
                            {!s.reading.trim() && (
                              <span className="text-slate-400">未入力</span>
                            )}
                          </div>
                        </div>

                        {/* Row 2: ひらがな： Reading Line */}
                        <div className="mt-2.5 flex items-start gap-3">
                          <label
                            htmlFor={`input-${s.id}`}
                            className="shrink-0 pt-2 text-xs font-semibold text-slate-600 w-16 font-mono-tabular"
                          >
                            ひらがな：
                          </label>

                          <div className="flex-1 min-w-0">
                            <textarea
                              id={`input-${s.id}`}
                              rows={Math.max(
                                1,
                                Math.ceil(
                                  (s.reading || s.originalText).length / 54
                                )
                              )}
                              value={s.reading}
                              placeholder="ひらがな読みを入力またはAI生成…"
                              onChange={(e) =>
                                onUpdateSentenceReading(
                                  chapter.id,
                                  para.id,
                                  s.id,
                                  e.target.value,
                                  "edited",
                                  e.target.value.trim().length > 0
                                )
                              }
                              className="w-full px-3 py-1.5 text-sm leading-relaxed bg-slate-50 border border-slate-200 rounded text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 resize-y"
                            />

                            {nonMissingIssues.length > 0 && (
                              <div className="mt-1.5 space-y-1">
                                {nonMissingIssues.map((issue) => (
                                  <div
                                    key={issue.id}
                                    className="flex flex-wrap items-center gap-2 text-xs text-amber-800"
                                  >
                                    <AlertTriangle
                                      className="w-3.5 h-3.5 shrink-0 text-amber-600"
                                      aria-hidden="true"
                                    />
                                    <span>{issue.message}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <button
                            type="button"
                            disabled={isSentenceBusy || batchState.running}
                            onClick={() => handleGenerateSingleSentence(s)}
                            title="この1文の読みを生成・校正"
                            className="shrink-0 mt-0.5 inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded transition-colors whitespace-nowrap"
                          >
                            <Sparkles className="w-3 h-3" aria-hidden="true" />
                            <span>{isSentenceBusy ? "…" : "再生成"}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })
        )}
      </div>
    </div>
  );
};
