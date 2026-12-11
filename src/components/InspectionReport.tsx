import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  ShieldCheck,
} from "lucide-react";
import {
  CorpusWorkspace,
  GlossaryEntry,
  ValidationIssue,
  ZipIntegrityReport,
} from "../types/corpus";
import { getChapterStats, validateChapter } from "../utils/validator";

interface InspectionReportProps {
  workspace: CorpusWorkspace;
  glossary: GlossaryEntry[];
  onRunIntegrityCheck: () => Promise<ZipIntegrityReport>;
  onJumpToSentence: (
    chapterId: string,
    paragraphIndex: number,
    sentenceId: string
  ) => void;
}

export const InspectionReport: React.FC<InspectionReportProps> = ({
  workspace,
  glossary,
  onRunIntegrityCheck,
  onJumpToSentence,
}) => {
  const [isChecking, setIsChecking] = useState(false);
  const [selectedChapterId, setSelectedChapterId] = useState<string>(
    workspace.chapters[0]?.id ?? ""
  );
  const [copied, setCopied] = useState(false);

  const allIssues = useMemo(() => {
    const issues: Array<{
      issue: ValidationIssue;
      volumeLabel: string;
      chapterLabel: string;
    }> = [];
    for (const ch of workspace.chapters) {
      const chIssues = validateChapter(ch, glossary);
      for (const issue of chIssues) {
        if (issue.type === "missing_reading") continue;
        issues.push({
          issue,
          volumeLabel: ch.volumeLabel,
          chapterLabel: ch.chapterLabel,
        });
      }
    }
    return issues;
  }, [workspace.chapters, glossary]);

  const missingCount = useMemo(() => {
    let count = 0;
    for (const ch of workspace.chapters) {
      const stats = getChapterStats(ch);
      count += stats.totalSentences - stats.completedSentences;
    }
    return count;
  }, [workspace.chapters]);

  const selectedChapter = useMemo(
    () =>
      workspace.chapters.find((c) => c.id === selectedChapterId) ??
      workspace.chapters[0],
    [workspace.chapters, selectedChapterId]
  );

  const markdownReport = useMemo(() => {
    if (!selectedChapter) return "";

    const stats = getChapterStats(selectedChapter);
    const chIssues = validateChapter(selectedChapter, glossary).filter(
      (i) => i.type !== "missing_reading"
    );

    // Calculate volume cumulative up to this chapter
    const volChapters = workspace.chapters.filter(
      (c) => c.volumeLabel === selectedChapter.volumeLabel
    );
    const volCompleted = volChapters.reduce(
      (acc, c) => acc + getChapterStats(c).completedSentences,
      0
    );

    const intervalRows = ([1, 2, 3] as const).map((idx) => {
      const info = selectedChapter.intervals[idx - 1];
      const paras = selectedChapter.paragraphs.filter(
        (p) => p.intervalIndex === idx
      );
      const sentCount = paras.reduce(
        (acc, p) =>
          acc + p.sentences.filter((s) => s.reading.trim().length > 0).length,
        0
      );
      const pRange =
        info.paragraphCount > 0
          ? `p${String(info.startParagraph).padStart(3, "0")}～p${String(
              info.endParagraph
            ).padStart(3, "0")}`
          : "—";
      const lineRange =
        info.paragraphCount > 0
          ? `${info.startLine}～${info.endLine}行`
          : "—";
      return `| ${idx}/3 | ${pRange} | ${lineRange} | ${sentCount} |`;
    });

    return [
      `${selectedChapter.volumeLabel}・${selectedChapter.chapterLabel} 進捗レポート`,
      "",
      "| 区間 | 段落 | 原文行（挿入前） | 文数 |",
      "| :--- | :--- | :--- | ---: |",
      ...intervalRows,
      `| 合計 | ${stats.completedParagraphs}/${stats.totalParagraphs}段落 | 1～${selectedChapter.originalLineCount}行 | ${stats.completedSentences} |`,
      "",
      `- ${selectedChapter.volumeLabel} 累計確定文数：${volCompleted.toLocaleString()}文`,
      `- 読み欄の形式検査：${
        chIssues.length === 0 ? "正常（混入0件）" : `要確認 ${chIssues.length}件`
      }`,
      `- ZIP整合性検査：${
        workspace.lastIntegrityReport
          ? workspace.lastIntegrityReport.ok
            ? `正常（${workspace.lastIntegrityReport.totalEntries}ファイル検証済み）`
            : `エラー ${workspace.lastIntegrityReport.errors.length}件`
          : "未実行"
      }`,
    ].join("\n");
  }, [selectedChapter, glossary, workspace]);

  const handleRunCheck = async () => {
    setIsChecking(true);
    try {
      await onRunIntegrityCheck();
    } finally {
      setIsChecking(false);
    }
  };

  const handleCopyReport = async () => {
    await navigator.clipboard.writeText(markdownReport);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const report = workspace.lastIntegrityReport;

  return (
    <div className="flex-1 min-w-0 px-8 py-6 max-w-[1160px] space-y-8">
      {/* ZIP Integrity Section */}
      <section className="pb-6 border-b border-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight">
              形式検査・ZIP整合性レポート
            </h1>
            <p className="text-xs text-slate-600 mt-1">
              ZIPアーカイブの再圧縮・UTF-8往復再読込検査と、全章の読み欄形式監査を行います。
            </p>
          </div>

          <button
            type="button"
            disabled={isChecking}
            onClick={handleRunCheck}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
          >
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            <span>{isChecking ? "検査実行中…" : "ZIP整合性検査を実行"}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 py-4 border-y border-slate-200 font-mono-tabular">
          <div>
            <div className="text-xs text-slate-500">ZIP統合状態</div>
            <div className="text-sm font-bold mt-1">
              {report ? (
                report.ok ? (
                  <span className="inline-flex items-center gap-1 text-emerald-700">
                    <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                    <span>正常 ({report.totalEntries}件)</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-red-700">
                    <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                    <span>不整合 {report.errors.length}件</span>
                  </span>
                )
              ) : (
                <span className="text-slate-500">未検査</span>
              )}
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">未入力文数</div>
            <div className="text-sm font-bold text-slate-900 mt-1">
              {missingCount.toLocaleString()}文
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">混入・引用・用語エラー</div>
            <div
              className={`text-sm font-bold mt-1 ${
                allIssues.length === 0 ? "text-emerald-700" : "text-amber-700"
              }`}
            >
              {allIssues.length}件
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500">書き出し想定サイズ</div>
            <div className="text-sm font-bold text-slate-900 mt-1">
              {report
                ? `${(report.byteSize / 1024).toFixed(1)} KB`
                : "検査後に表示"}
            </div>
          </div>
        </div>

        {report && report.errors.length > 0 && (
          <div className="mt-4 p-3 rounded-md border border-red-200 bg-red-50 text-xs text-red-800 space-y-1">
            {report.errors.map((err, i) => (
              <div key={i}>{err}</div>
            ))}
          </div>
        )}
      </section>

      {/* Format & Contamination Issues */}
      <section className="pb-6 border-b border-slate-200">
        <h2 className="text-sm font-bold text-slate-900 mb-3">
          読み欄の形式・混入検査結果 ({allIssues.length}件)
        </h2>

        {allIssues.length === 0 ? (
          <div className="p-4 border border-slate-200 rounded-lg bg-white text-xs text-emerald-700 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              入力済みのすべての読み欄において、漢字・カタカナ・英数字混入および引用符不一致は検出されませんでした。
            </span>
          </div>
        ) : (
          <div className="border border-slate-200 rounded-lg bg-white divide-y divide-slate-100 max-h-80 overflow-y-auto">
            {allIssues.map(({ issue, volumeLabel, chapterLabel }) => (
              <div
                key={issue.id}
                className="px-4 py-2.5 flex items-center justify-between gap-4 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-semibold text-slate-900 font-mono-tabular">
                    {volumeLabel} / {chapterLabel} / p
                    {String(issue.paragraphIndex).padStart(3, "0")}
                  </span>
                  <span className="mx-2 text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-amber-800">{issue.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onJumpToSentence(
                      issue.chapterId,
                      issue.paragraphIndex,
                      issue.sentenceId
                    )
                  }
                  className="shrink-0 font-medium text-blue-700 hover:underline whitespace-nowrap"
                >
                  修正する
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Markdown Progress Report Output */}
      <section>
        <div className="flex flex-wrap items-center justify-between gap-4 mb-3">
          <h2 className="text-sm font-bold text-slate-900">
            章別・区間別 進捗レポート出力
          </h2>

          <div className="flex items-center gap-2">
            <select
              value={selectedChapter?.id ?? ""}
              onChange={(e) => setSelectedChapterId(e.target.value)}
              aria-label="レポート対象章を選択"
              className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-blue-600"
            >
              {workspace.chapters.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.volumeLabel} / {ch.chapterLabel}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleCopyReport}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
            >
              {copied ? (
                <>
                  <ClipboardCheck
                    className="w-3.5 h-3.5 text-emerald-700"
                    aria-hidden="true"
                  />
                  <span className="text-emerald-700">コピー済み</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Markdownをコピー</span>
                </>
              )}
            </button>
          </div>
        </div>

        <pre className="p-4 border border-slate-200 rounded-lg bg-white text-xs leading-relaxed font-mono-tabular text-slate-800 overflow-x-auto whitespace-pre">
          {markdownReport}
        </pre>
      </section>
    </div>
  );
};
