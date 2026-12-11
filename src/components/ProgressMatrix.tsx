import React, { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Play, Square } from "lucide-react";
import { ChapterFile, GlossaryEntry } from "../types/corpus";
import { getChapterStats, validateChapter } from "../utils/validator";
import { BatchProgressState } from "./IntervalWorkspace";

interface ProgressMatrixProps {
  chapters: ChapterFile[];
  glossary: GlossaryEntry[];
  onNavigateToChapter: (chapterId: string, intervalIndex: 1 | 2 | 3) => void;
  batchState: BatchProgressState;
  onStartCorpusBatch: () => void;
  onStopBatch: () => void;
}

export const ProgressMatrix: React.FC<ProgressMatrixProps> = ({
  chapters,
  glossary,
  onNavigateToChapter,
  batchState,
  onStartCorpusBatch,
  onStopBatch,
}) => {
  const [volumeFilter, setVolumeFilter] = useState<string>("all");

  const volumes = useMemo(() => {
    const set = new Set<string>();
    for (const ch of chapters) set.add(ch.volumeLabel);
    return Array.from(set);
  }, [chapters]);

  const rows = useMemo(() => {
    return chapters
      .filter((ch) => volumeFilter === "all" || ch.volumeLabel === volumeFilter)
      .map((ch) => {
        const stats = getChapterStats(ch);
        const issues = validateChapter(ch, glossary).filter(
          (i) => i.type !== "missing_reading"
        );
        const intervalStats = ([1, 2, 3] as const).map((idx) => {
          const paras = ch.paragraphs.filter((p) => p.intervalIndex === idx);
          const doneParas = paras.filter(
            (p) =>
              p.sentences.length > 0 &&
              p.sentences.every((s) => s.reading.trim().length > 0)
          ).length;
          const sentencesInInterval = paras.reduce(
            (acc, p) => acc + p.sentences.length,
            0
          );
          const doneSentencesInInterval = paras.reduce(
            (acc, p) =>
              acc + p.sentences.filter((s) => s.reading.trim().length > 0).length,
            0
          );
          return {
            idx,
            range: ch.intervals[idx - 1],
            doneParas,
            totalParas: paras.length,
            sentencesInInterval,
            doneSentencesInInterval,
          };
        });
        return {
          chapter: ch,
          stats,
          issueCount: issues.length,
          intervalStats,
        };
      });
  }, [chapters, glossary, volumeFilter]);

  const summary = useMemo(() => {
    let totalParagraphs = 0;
    let completedParagraphs = 0;
    let totalSentences = 0;
    let completedSentences = 0;
    let issueCount = 0;

    for (const r of rows) {
      totalParagraphs += r.stats.totalParagraphs;
      completedParagraphs += r.stats.completedParagraphs;
      totalSentences += r.stats.totalSentences;
      completedSentences += r.stats.completedSentences;
      issueCount += r.issueCount;
    }

    return {
      chapterCount: rows.length,
      totalParagraphs,
      completedParagraphs,
      totalSentences,
      completedSentences,
      issueCount,
    };
  }, [rows]);

  return (
    <div className="flex-1 min-w-0 px-8 py-6 max-w-[1280px]">
      <div className="pb-5 border-b border-slate-200 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            進捗一覧マトリクス（巻・章・3分割区間）
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            全ファイルの未入力・要確認文をGemini 4 Hydrogenで順次変換し、1文ずつサーバー上のファイルへ保存します。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {batchState.running ? (
            <button
              type="button"
              onClick={onStopBatch}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors whitespace-nowrap"
            >
              <Square className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                一括処理を停止 ({batchState.processed}/{batchState.total}文)
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onStartCorpusBatch}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>全ファイルまとめて実行 (Gemini 4 Hydrogen)</span>
            </button>
          )}

          <select
            value={volumeFilter}
            onChange={(e) => setVolumeFilter(e.target.value)}
            aria-label="巻フィルタ"
            className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-blue-600"
          >
            <option value="all">全巻 ({chapters.length}章)</option>
            {volumes.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Live Batch Strip */}
      {(batchState.running || batchState.summaryMessage || batchState.error) && (
        <div className="mt-4 p-3.5 rounded-md border border-slate-200 bg-white text-xs space-y-1.5">
          <div className="flex items-center justify-between gap-2 font-mono-tabular">
            <span className="font-semibold text-slate-900">
              {batchState.running
                ? `一括実行中 (Gemini 4 Hydrogen · 1文ずつ保存): ${batchState.processed}/${batchState.total}文`
                : batchState.summaryMessage}
            </span>
            {batchState.latestEvent && (
              <span className="text-slate-500">
                {batchState.latestEvent.unifiedProgress}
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
          {batchState.error && (
            <div className="text-red-700 font-medium">{batchState.error}</div>
          )}
        </div>
      )}

      {/* Summary Strip */}
      <div className="py-4 border-b border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-6 font-mono-tabular">
        <div>
          <div className="text-xs text-slate-500">対象ファイル数</div>
          <div className="text-lg font-bold text-slate-900 mt-0.5">
            {summary.chapterCount}章
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">段落進捗</div>
          <div className="text-lg font-bold text-slate-900 mt-0.5">
            {summary.completedParagraphs} / {summary.totalParagraphs}段落
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">読み確定累計</div>
          <div className="text-lg font-bold text-slate-900 mt-0.5">
            {summary.completedSentences.toLocaleString()} /{" "}
            {summary.totalSentences.toLocaleString()}文
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500">形式・用語要確認</div>
          <div
            className={`text-lg font-bold mt-0.5 ${
              summary.issueCount === 0 ? "text-emerald-700" : "text-amber-700"
            }`}
          >
            {summary.issueCount}件
          </div>
        </div>
      </div>

      {/* High-density Table */}
      <div className="mt-4 overflow-x-auto border border-slate-200 rounded-lg bg-white">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
              <th className="py-2.5 px-3">巻 / 章</th>
              <th className="py-2.5 px-3">ファイルパス</th>
              <th className="py-2.5 px-3 text-right">原文行数</th>
              <th className="py-2.5 px-3 text-right">段落</th>
              <th className="py-2.5 px-3">第1区間 (1/3)</th>
              <th className="py-2.5 px-3">第2区間 (2/3)</th>
              <th className="py-2.5 px-3">第3区間 (3/3)</th>
              <th className="py-2.5 px-3 text-right">文数 (確定/総数)</th>
              <th className="py-2.5 px-3">形式検査</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {rows.map(({ chapter, stats, issueCount, intervalStats }) => {
              const allDone =
                stats.totalSentences > 0 &&
                stats.completedSentences === stats.totalSentences;

              return (
                <tr
                  key={chapter.id}
                  className="hover:bg-slate-50/80 transition-colors"
                >
                  <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onNavigateToChapter(chapter.id, 1)}
                      className="hover:text-blue-700 hover:underline text-left"
                    >
                      {chapter.volumeLabel} / {chapter.chapterLabel}
                    </button>
                  </td>
                  <td className="py-2.5 px-3 font-mono-tabular text-slate-500 max-w-[180px] truncate">
                    {chapter.path}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-700 whitespace-nowrap">
                    {chapter.originalLineCount}行
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-700 whitespace-nowrap">
                    {stats.completedParagraphs}/{stats.totalParagraphs}
                  </td>
                  {intervalStats.map((iv) => {
                    const ivDone =
                      iv.totalParas > 0 && iv.doneParas === iv.totalParas;
                    return (
                      <td
                        key={iv.idx}
                        className="py-2.5 px-3 font-mono-tabular whitespace-nowrap"
                      >
                        <button
                          type="button"
                          onClick={() => onNavigateToChapter(chapter.id, iv.idx)}
                          className={`text-left hover:underline ${
                            ivDone
                              ? "text-emerald-700 font-medium"
                              : iv.doneParas > 0
                                ? "text-blue-700"
                                : "text-slate-500"
                          }`}
                        >
                          {iv.totalParas > 0
                            ? `p${String(iv.range.startParagraph).padStart(
                                3,
                                "0"
                              )}〜${String(iv.range.endParagraph).padStart(
                                3,
                                "0"
                              )} (${iv.doneSentencesInInterval}/${
                                iv.sentencesInInterval
                              }文)`
                            : "—"}
                        </button>
                      </td>
                    );
                  })}
                  <td className="py-2.5 px-3 text-right font-mono-tabular font-medium text-slate-900 whitespace-nowrap">
                    {stats.completedSentences}/{stats.totalSentences}文
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    {issueCount > 0 ? (
                      <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                        <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>要確認 {issueCount}件</span>
                      </span>
                    ) : allDone ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>正常完了</span>
                      </span>
                    ) : (
                      <span className="text-slate-400">作業中</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
