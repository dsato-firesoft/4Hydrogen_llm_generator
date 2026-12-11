import React, { useMemo, useState } from "react";
import { AlertTriangle, Plus, RotateCcw, Search, Trash2 } from "lucide-react";
import { ChapterFile, GlossaryEntry, ValidationIssue } from "../types/corpus";
import { validateChapter } from "../utils/validator";

interface GlossaryManagerProps {
  glossary: GlossaryEntry[];
  chapters: ChapterFile[];
  onAddEntry: (entry: Omit<GlossaryEntry, "id">) => void;
  onUpdateEntry: (id: string, patch: Partial<GlossaryEntry>) => void;
  onDeleteEntry: (id: string) => void;
  onResetDefaults: () => void;
  onJumpToSentence: (
    chapterId: string,
    paragraphIndex: number,
    sentenceId: string
  ) => void;
}

export const GlossaryManager: React.FC<GlossaryManagerProps> = ({
  glossary,
  chapters,
  onAddEntry,
  onUpdateEntry,
  onDeleteEntry,
  onResetDefaults,
  onJumpToSentence,
}) => {
  const [search, setSearch] = useState("");
  const [newTerm, setNewTerm] = useState("");
  const [newReading, setNewReading] = useState("");
  const [newCategory, setNewCategory] = useState("専門用語");
  const [newNotes, setNewNotes] = useState("");

  const filteredGlossary = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return glossary;
    return glossary.filter(
      (g) =>
        g.term.toLowerCase().includes(q) ||
        g.reading.toLowerCase().includes(q) ||
        g.category.toLowerCase().includes(q) ||
        (g.notes ?? "").toLowerCase().includes(q)
    );
  }, [glossary, search]);

  const glossaryMismatches = useMemo(() => {
    const list: Array<{
      issue: ValidationIssue;
      chapterLabel: string;
      volumeLabel: string;
    }> = [];
    for (const ch of chapters) {
      const issues = validateChapter(ch, glossary).filter(
        (i) => i.type === "glossary_mismatch"
      );
      for (const issue of issues) {
        list.push({
          issue,
          chapterLabel: ch.chapterLabel,
          volumeLabel: ch.volumeLabel,
        });
      }
    }
    return list;
  }, [chapters, glossary]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTerm.trim() || !newReading.trim()) return;
    onAddEntry({
      term: newTerm.trim(),
      reading: newReading.trim(),
      category: newCategory.trim() || "専門用語",
      notes: newNotes.trim() || undefined,
    });
    setNewTerm("");
    setNewReading("");
    setNewNotes("");
  };

  return (
    <div className="flex-1 min-w-0 px-8 py-6 max-w-[1160px]">
      <div className="pb-5 border-b border-slate-200 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            用語統一辞書（専門用語・人名・地名・学名）
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            登録された語句はAI読み生成時に自動適用され、全章の「ひらがな：」欄での表記揺れを自動検出します。
          </p>
        </div>

        <button
          type="button"
          onClick={onResetDefaults}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>標準辞書を復元</span>
        </button>
      </div>

      {/* Add Form */}
      <form
        onSubmit={handleAdd}
        className="py-4 border-b border-slate-200 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
      >
        <div className="md:col-span-3">
          <label
            htmlFor="glossary-term"
            className="block text-[11px] font-medium text-slate-600 mb-1"
          >
            原文表記
          </label>
          <input
            id="glossary-term"
            type="text"
            required
            value={newTerm}
            onChange={(e) => setNewTerm(e.target.value)}
            placeholder="例: 巣房"
            className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
          />
        </div>
        <div className="md:col-span-3">
          <label
            htmlFor="glossary-reading"
            className="block text-[11px] font-medium text-slate-600 mb-1"
          >
            統一ひらがな読み
          </label>
          <input
            id="glossary-reading"
            type="text"
            required
            value={newReading}
            onChange={(e) => setNewReading(e.target.value)}
            placeholder="例: すぼう"
            className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
          />
        </div>
        <div className="md:col-span-2">
          <label
            htmlFor="glossary-cat"
            className="block text-[11px] font-medium text-slate-600 mb-1"
          >
            分類
          </label>
          <input
            id="glossary-cat"
            type="text"
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value)}
            placeholder="解剖・生態"
            className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
          />
        </div>
        <div className="md:col-span-2">
          <label
            htmlFor="glossary-note"
            className="block text-[11px] font-medium text-slate-600 mb-1"
          >
            備考
          </label>
          <input
            id="glossary-note"
            type="text"
            value={newNotes}
            onChange={(e) => setNewNotes(e.target.value)}
            placeholder="巻・章メモ"
            className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>用語を追加</span>
          </button>
        </div>
      </form>

      {/* Search & Mismatch Banner */}
      <div className="py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="relative w-72">
          <Search
            className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="用語・読み・分類を検索..."
            aria-label="用語を検索"
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
          />
        </div>

        <div className="text-xs text-slate-600 font-mono-tabular">
          登録数: {glossary.length}語
          {chapters.length > 0 && (
            <>
              <span className="mx-2 text-slate-300" aria-hidden="true">
                |
              </span>
              <span
                className={
                  glossaryMismatches.length === 0
                    ? "text-emerald-700 font-medium"
                    : "text-amber-700 font-medium"
                }
              >
                コーパス内不一致: {glossaryMismatches.length}件
              </span>
            </>
          )}
        </div>
      </div>

      {/* Glossary Table */}
      <div className="border border-slate-200 rounded-lg bg-white overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
              <th className="py-2.5 px-3">原文表記</th>
              <th className="py-2.5 px-3">統一読み（ひらがな）</th>
              <th className="py-2.5 px-3">分類</th>
              <th className="py-2.5 px-3">備考</th>
              <th className="py-2.5 px-3 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {filteredGlossary.map((entry) => (
              <tr key={entry.id} className="hover:bg-slate-50/70">
                <td className="py-2 px-3 font-semibold text-slate-900">
                  {entry.term}
                </td>
                <td className="py-2 px-3">
                  <input
                    type="text"
                    value={entry.reading}
                    onChange={(e) =>
                      onUpdateEntry(entry.id, { reading: e.target.value })
                    }
                    aria-label={`${entry.term}の読み`}
                    className="w-full max-w-[240px] px-2 py-1 text-xs bg-slate-50 border border-slate-200 rounded focus:outline-none focus:bg-white focus:border-blue-600"
                  />
                </td>
                <td className="py-2 px-3 text-slate-600 whitespace-nowrap">
                  {entry.category}
                </td>
                <td className="py-2 px-3 text-slate-500">
                  {entry.notes || "—"}
                </td>
                <td className="py-2 px-3 text-right">
                  <button
                    type="button"
                    onClick={() => onDeleteEntry(entry.id)}
                    aria-label={`${entry.term}を削除`}
                    className="inline-flex items-center p-1 text-slate-400 hover:text-red-700 rounded transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Corpus Mismatches List */}
      {glossaryMismatches.length > 0 && (
        <div className="mt-8 border-t border-slate-200 pt-6">
          <h2 className="text-sm font-bold text-slate-900 mb-3 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600" aria-hidden="true" />
            <span>統一辞書との不一致箇所 ({glossaryMismatches.length}件)</span>
          </h2>
          <div className="border border-slate-200 rounded-lg bg-white divide-y divide-slate-100">
            {glossaryMismatches.slice(0, 50).map(({ issue, volumeLabel, chapterLabel }) => (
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
                  className="shrink-0 text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                >
                  該当文へ移動
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
