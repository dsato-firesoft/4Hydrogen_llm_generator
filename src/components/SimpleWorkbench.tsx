import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  PauseCircle,
  Play,
  Square,
} from "lucide-react";
import { ChapterFile, GlossaryEntry, SentencePair } from "../types/corpus";
import { getChapterStats, validateSentence } from "../utils/validator";

export type RunStatusKind =
  | "idle"
  | "processing"
  | "waiting_retry"
  | "stopped"
  | "completed"
  | "error";

export interface SavedLogEntry {
  id: string;
  location: string;
  originalText: string;
  reading: string;
  savedAt: string;
}

export interface SimpleRunState {
  status: RunStatusKind;
  scopeLabel: string;
  processedInRun: number;
  remainingInScope: number;
  totalScopeSentences: number;
  completedChaptersInRun: number;
  totalChaptersInRun: number;
  statusMessage: string;
  retryCountdownSec: number;
  startedAtMs: number | null;
  stepStartedAtMs: number | null;
  recentLogs: SavedLogEntry[];
  error: string | null;
}

export type ExecutionTargetMode = "ch_interval" | "ch_all" | "vol_all" | "corpus_all";

interface SimpleWorkbenchProps {
  chapters: ChapterFile[];
  chapter: ChapterFile;
  glossary: GlossaryEntry[];
  runState: SimpleRunState;
  totalSavedAcrossCorpus: number;
  totalCorpusSentences: number;
  lastSavedAt: string | null;
  isExporting: boolean;
  onSelectChapter: (chapterId: string) => void;
  onRunTarget: (params: {
    mode: ExecutionTargetMode;
    volumeLabel: string;
    chapterId: string;
    intervalIndex?: 1 | 2 | 3;
  }) => void;
  onStopRun: () => void;
  onExportZip: () => void;
  onUpdateSentenceReading: (
    chapterId: string,
    paragraphId: string,
    sentenceId: string,
    newReading: string,
    source: SentencePair["source"],
    verified: boolean
  ) => void;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

export const SimpleWorkbench: React.FC<SimpleWorkbenchProps> = ({
  chapters,
  chapter,
  glossary,
  runState,
  totalSavedAcrossCorpus,
  totalCorpusSentences,
  lastSavedAt,
  isExporting,
  onSelectChapter,
  onRunTarget,
  onStopRun,
  onExportZip,
  onUpdateSentenceReading,
}) => {
  const [targetMode, setTargetMode] = useState<ExecutionTargetMode>("ch_all");
  const [intervalFilter, setIntervalFilter] = useState<"all" | 1 | 2 | 3>("all");
  const [selectedIntervalForRun, setSelectedIntervalForRun] = useState<1 | 2 | 3>(1);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const isRunning =
    runState.status === "processing" || runState.status === "waiting_retry";

  // Live 1-second clock while processing or waiting for retry
  useEffect(() => {
    if (!isRunning) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [isRunning]);

  const volumes = useMemo(() => {
    const map = new Map<string, ChapterFile[]>();
    for (const ch of chapters) {
      const list = map.get(ch.volumeLabel) ?? [];
      list.push(ch);
      map.set(ch.volumeLabel, list);
    }
    return Array.from(map.entries()).map(([volumeLabel, chList]) => ({
      volumeLabel,
      chapters: chList,
    }));
  }, [chapters]);

  const currentVolumeChapters = useMemo(() => {
    return chapters.filter((c) => c.volumeLabel === chapter.volumeLabel);
  }, [chapters, chapter.volumeLabel]);

  const stats = useMemo(() => getChapterStats(chapter), [chapter]);

  const visibleParagraphs = useMemo(() => {
    if (intervalFilter === "all") return chapter.paragraphs;
    return chapter.paragraphs.filter((p) => p.intervalIndex === intervalFilter);
  }, [chapter.paragraphs, intervalFilter]);

  const progressPct =
    stats.totalSentences > 0
      ? Math.round((stats.completedSentences / stats.totalSentences) * 100)
      : 0;

  const totalElapsedText =
    runState.startedAtMs && isRunning
      ? formatDuration(nowMs - runState.startedAtMs)
      : null;
  const stepElapsedSec =
    runState.stepStartedAtMs && isRunning
      ? Math.max(0, Math.floor((nowMs - runState.stepStartedAtMs) / 1000))
      : 0;

  const renderStatusIndicator = () => {
    switch (runState.status) {
      case "processing":
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700">
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            <span>処理中（応答待ち {stepElapsedSec}秒）</span>
          </span>
        );
      case "waiting_retry":
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              処理待ち（混雑のためあと {runState.retryCountdownSec}秒後に再試行）
            </span>
          </span>
        );
      case "stopped":
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <PauseCircle className="w-3.5 h-3.5" aria-hidden="true" />
            <span>停止しました（保存済みは維持）</span>
          </span>
        );
      case "completed":
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>完了</span>
          </span>
        );
      case "error":
        return (
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
            <span>エラー停止</span>
          </span>
        );
      default:
        return (
          <span className="text-xs font-medium text-slate-500">待機中</span>
        );
    }
  };

  const triggerRun = () => {
    onRunTarget({
      mode: targetMode,
      volumeLabel: chapter.volumeLabel,
      chapterId: chapter.id,
      intervalIndex:
        targetMode === "ch_interval" ? selectedIntervalForRun : undefined,
    });
  };

  return (
    <div className="flex-1 min-w-0 px-8 py-6 max-w-[1080px]">
      {/* Header */}
      <div className="pb-5 border-b border-slate-200 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs text-slate-500 font-mono-tabular mb-1">
            {chapter.path} · 原文 {chapter.originalLineCount}行 ·{" "}
            {chapter.paragraphs.length}段落
          </div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight font-mono-tabular">
            {chapter.volumeLabel} ／ {chapter.chapterLabel}
          </h1>
        </div>

        <div className="text-right font-mono-tabular">
          <div className="text-sm font-bold text-slate-900">
            {stats.completedSentences} / {stats.totalSentences} 文（{progressPct}%）
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            段落 {stats.completedParagraphs}/{stats.totalParagraphs} 完了
          </div>
        </div>
      </div>

      {/* 2-Step Workflow Bar */}
      <div className="py-5 border-b border-slate-200 grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Step 1: LLM ひらがな化（VOL・CH指定 & 随時中間保存） */}
        <div className="lg:col-span-8 p-5 rounded-lg border border-slate-200 bg-white space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                ① LLMでひらがな生成（Gemini 4 Hydrogen · 随時中間保存）
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                指定した範囲の未処理文を変換しながら、1文ずつ自動でサーバーの中間ファイルへ保存します。
              </p>
            </div>
          </div>

          {/* VOL / CH / Scope Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="select-vol"
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                対象VOL
              </label>
              <select
                id="select-vol"
                disabled={isRunning}
                value={chapter.volumeLabel}
                onChange={(e) => {
                  const vol = e.target.value;
                  const firstCh = chapters.find((c) => c.volumeLabel === vol);
                  if (firstCh) onSelectChapter(firstCh.id);
                }}
                className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-blue-600 focus:bg-white disabled:opacity-60"
              >
                {volumes.map((v) => (
                  <option key={v.volumeLabel} value={v.volumeLabel}>
                    {v.volumeLabel}（{v.chapters.length}CH）
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="select-ch"
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                対象CH
              </label>
              <select
                id="select-ch"
                disabled={isRunning || targetMode === "vol_all" || targetMode === "corpus_all"}
                value={chapter.id}
                onChange={(e) => onSelectChapter(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-blue-600 focus:bg-white disabled:opacity-60"
              >
                {currentVolumeChapters.map((c) => {
                  const cs = getChapterStats(c);
                  return (
                    <option key={c.id} value={c.id}>
                      {c.chapterLabel}（{cs.completedSentences}/{cs.totalSentences}文）
                    </option>
                  );
                })}
              </select>
            </div>

            <div>
              <label
                htmlFor="select-scope"
                className="block text-[11px] font-medium text-slate-600 mb-1"
              >
                実行単位
              </label>
              <select
                id="select-scope"
                disabled={isRunning}
                value={targetMode}
                onChange={(e) =>
                  setTargetMode(e.target.value as ExecutionTargetMode)
                }
                className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-blue-600 focus:bg-white disabled:opacity-60"
              >
                <option value="ch_all">選択中のCH全体</option>
                <option value="ch_interval">選択中のCH・区間指定</option>
                <option value="vol_all">{chapter.volumeLabel} の全CHを順番に実行</option>
                <option value="corpus_all">全VOL・全CHを順番に実行</option>
              </select>
            </div>
          </div>

          {targetMode === "ch_interval" && (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-600 font-medium">対象区間:</span>
              <div className="inline-flex items-center p-1 bg-slate-100 rounded-md gap-1">
                {([1, 2, 3] as const).map((idx) => (
                  <button
                    key={idx}
                    type="button"
                    disabled={isRunning}
                    onClick={() => setSelectedIntervalForRun(idx)}
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      selectedIntervalForRun === idx
                        ? "bg-white text-slate-900 shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    第{idx}区間 ({idx}/3)
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2.5">
              {isRunning ? (
                <button
                  type="button"
                  onClick={onStopRun}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors whitespace-nowrap"
                >
                  <Square className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>停止する（保存済みは維持）</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={triggerRun}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {targetMode === "corpus_all"
                      ? "全VOL・全CHを実行"
                      : targetMode === "vol_all"
                        ? `${chapter.volumeLabel} をすべて実行`
                        : targetMode === "ch_interval"
                          ? `${chapter.chapterLabel} 第${selectedIntervalForRun}区間を実行`
                          : `${chapter.volumeLabel} ${chapter.chapterLabel} を実行`}
                  </span>
                </button>
              )}
            </div>

            <div className="text-xs text-slate-500 font-mono-tabular">
              {lastSavedAt
                ? `最終自動保存: ${new Date(lastSavedAt).toLocaleTimeString("ja-JP")}`
                : "1文ごとに自動で中間ファイルへ保存"}
            </div>
          </div>
        </div>

        {/* Step 2: DL */}
        <div className="lg:col-span-4 p-5 rounded-lg border border-slate-200 bg-white flex flex-col justify-between gap-4">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              ② 更新済みZIPをDL
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              随時保存された中間ファイルから、そのまま更新済みZIPを生成してダウンロードします。
            </p>
            <div className="mt-3 pt-3 border-t border-slate-100 text-xs font-mono-tabular text-slate-700 space-y-1">
              <div>
                保存済み合計: {totalSavedAcrossCorpus.toLocaleString()} /{" "}
                {totalCorpusSentences.toLocaleString()} 文
              </div>
              <div className="text-slate-500">
                処理途中でもここまでの結果をDLできます
              </div>
            </div>
          </div>

          <button
            type="button"
            disabled={isExporting}
            onClick={onExportZip}
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>{isExporting ? "ZIP生成中…" : "更新済みZIPをDL"}</span>
          </button>
        </div>
      </div>

      {/* Detailed Execution Progress Panel */}
      <div className="mt-4 p-4 rounded-lg border border-slate-200 bg-white space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {renderStatusIndicator()}
            {runState.scopeLabel && (
              <span className="text-xs text-slate-500 font-mono-tabular">
                · 対象: {runState.scopeLabel}
                {runState.totalChaptersInRun > 1 &&
                  ` (CH ${runState.completedChaptersInRun}/${runState.totalChaptersInRun})`}
              </span>
            )}
          </div>

          <div className="flex items-center gap-4 text-xs font-mono-tabular text-slate-600">
            {totalElapsedText && <span>経過 {totalElapsedText}</span>}
            <span>
              今回保存 +{runState.processedInRun}文
              {runState.remainingInScope > 0 &&
                ` / 残り ${runState.remainingInScope}文`}
            </span>
          </div>
        </div>

        <div className="text-xs text-slate-800 font-medium">
          {runState.statusMessage}
        </div>

        {runState.totalScopeSentences > 0 && (
          <div className="space-y-1">
            <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-200 ${
                  runState.status === "waiting_retry"
                    ? "bg-amber-500"
                    : runState.status === "error"
                      ? "bg-red-600"
                      : runState.status === "completed"
                        ? "bg-emerald-600"
                        : "bg-blue-700"
                }`}
                style={{
                  width: `${Math.min(
                    100,
                    Math.round(
                      (runState.processedInRun / runState.totalScopeSentences) *
                        100
                    )
                  )}%`,
                }}
              />
            </div>
          </div>
        )}

        {runState.error && (
          <div
            className="p-3 rounded border border-red-200 bg-red-50 flex flex-wrap items-center justify-between gap-3 text-xs text-red-800"
            role="alert"
          >
            <span>{runState.error}</span>
            {!isRunning && (
              <button
                type="button"
                onClick={triggerRun}
                className="px-3 py-1 font-semibold text-white bg-red-600 hover:bg-red-700 rounded whitespace-nowrap"
              >
                続きから再試行
              </button>
            )}
          </div>
        )}

        {/* Recent Saved Sentences Log */}
        {runState.recentLogs.length > 0 && (
          <div className="pt-2 border-t border-slate-100">
            <div className="text-[11px] font-semibold text-slate-500 mb-2">
              直近の中間保存ログ（新しい順）
            </div>
            <div className="space-y-1.5 max-h-44 overflow-y-auto">
              {runState.recentLogs.map((log) => (
                <div
                  key={log.id}
                  className="text-xs py-1.5 px-2.5 rounded bg-slate-50 border border-slate-100 space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 font-mono-tabular">
                    <span>{log.location}</span>
                    <span>
                      {new Date(log.savedAt).toLocaleTimeString("ja-JP")} 保存済
                    </span>
                  </div>
                  <div className="text-slate-600 truncate">{log.originalText}</div>
                  <div className="text-slate-900 font-medium truncate">
                    ひらがな：{log.reading}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Section Filter for inspecting chapter content */}
      <div className="py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg gap-1">
          {(
            [
              { id: "all", label: `全段落 (${chapter.paragraphs.length})` },
              { id: 1, label: "第1区間 (1/3)" },
              { id: 2, label: "第2区間 (2/3)" },
              { id: 3, label: "第3区間 (3/3)" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setIntervalFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                intervalFilter === tab.id
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="text-xs text-slate-500 font-mono-tabular">
          原文直後に「ひらがな：」を随時保存
        </div>
      </div>

      {/* Clean Sentence Editor List */}
      <div className="divide-y divide-slate-200 border-t border-slate-200">
        {visibleParagraphs.map((para) => {
          const done = para.sentences.filter((s) => s.reading.trim()).length;
          return (
            <section key={para.id} className="py-5">
              <div className="flex items-center justify-between gap-2 mb-3 text-xs font-mono-tabular">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-900">{para.label}</span>
                  <span className="text-slate-400">
                    L{para.startLine}〜{para.endLine}
                  </span>
                </div>
                <span
                  className={
                    done === para.sentences.length && para.sentences.length > 0
                      ? "text-emerald-700 font-medium inline-flex items-center gap-1"
                      : "text-slate-500"
                  }
                >
                  {done === para.sentences.length &&
                    para.sentences.length > 0 && (
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                  {done}/{para.sentences.length}文
                </span>
              </div>

              <div className="space-y-2.5">
                {para.sentences.map((s) => {
                  const issues = validateSentence(
                    chapter.id,
                    para.index,
                    s,
                    glossary
                  ).filter((i) => i.type !== "missing_reading");

                  return (
                    <div
                      key={s.id}
                      className={`p-3 rounded-md border bg-white ${
                        issues.length > 0
                          ? "border-amber-300"
                          : "border-slate-200"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <span className="shrink-0 w-12 pt-0.5 text-[11px] font-mono-tabular text-slate-400">
                          L{s.originalLineNumber}
                        </span>
                        <p className="flex-1 text-sm leading-relaxed text-slate-900">
                          {s.originalText}
                        </p>
                      </div>

                      <div className="mt-2 flex items-start gap-3">
                        <span className="shrink-0 w-12 pt-1.5 text-[11px] font-semibold text-slate-500 font-mono-tabular">
                          ひらがな
                        </span>
                        <div className="flex-1 min-w-0">
                          <textarea
                            rows={Math.max(
                              1,
                              Math.ceil(
                                (s.reading || s.originalText).length / 56
                              )
                            )}
                            value={s.reading}
                            placeholder="未入力（①を実行するとGemini 4 Hydrogenが生成）"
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
                            className="w-full px-2.5 py-1.5 text-sm leading-relaxed bg-slate-50 border border-slate-200 rounded text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 resize-y"
                          />
                          {issues.length > 0 && (
                            <div className="mt-1 text-[11px] text-amber-800 flex items-center gap-1">
                              <AlertTriangle
                                className="w-3 h-3 shrink-0 text-amber-600"
                                aria-hidden="true"
                              />
                              <span>{issues[0].message}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
};
