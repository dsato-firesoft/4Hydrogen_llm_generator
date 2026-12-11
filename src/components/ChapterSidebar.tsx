import React, { useMemo, useState } from "react";
import { Check, ChevronRight, Search, Upload } from "lucide-react";
import { ChapterFile } from "../types/corpus";
import { getChapterStats } from "../utils/validator";

interface ChapterSidebarProps {
  zipFileName: string;
  chapters: ChapterFile[];
  selectedChapterId: string;
  onSelectChapter: (chapterId: string) => void;
  onTriggerUpload: () => void;
}

export const ChapterSidebar: React.FC<ChapterSidebarProps> = ({
  zipFileName,
  chapters,
  selectedChapterId,
  onSelectChapter,
  onTriggerUpload,
}) => {
  const [search, setSearch] = useState("");
  const [volumeFilter, setVolumeFilter] = useState<string>("all");

  const volumes = useMemo(() => {
    const map = new Map<string, string>();
    for (const ch of chapters) {
      map.set(ch.volumeLabel, ch.volumeLabel);
    }
    return Array.from(map.keys());
  }, [chapters]);

  const filteredChapters = useMemo(() => {
    const q = search.trim().toLowerCase();
    return chapters.filter((ch) => {
      if (volumeFilter !== "all" && ch.volumeLabel !== volumeFilter) {
        return false;
      }
      if (!q) return true;
      return (
        ch.path.toLowerCase().includes(q) ||
        ch.volumeLabel.toLowerCase().includes(q) ||
        ch.chapterLabel.toLowerCase().includes(q)
      );
    });
  }, [chapters, search, volumeFilter]);

  const totals = useMemo(() => {
    let totalSentences = 0;
    let completedSentences = 0;
    let completedChapters = 0;
    for (const ch of chapters) {
      const s = getChapterStats(ch);
      totalSentences += s.totalSentences;
      completedSentences += s.completedSentences;
      if (s.totalSentences > 0 && s.completedSentences === s.totalSentences) {
        completedChapters += 1;
      }
    }
    return { totalSentences, completedSentences, completedChapters };
  }, [chapters]);

  return (
    <aside className="w-[280px] shrink-0 border-r border-slate-200 bg-white flex flex-col h-[calc(100vh-3.5rem)] sticky top-14">
      <div className="p-4 border-b border-slate-200">
        <div className="flex items-center justify-between gap-2 mb-1">
          <span
            className="text-xs font-semibold text-slate-900 truncate"
            title={zipFileName}
          >
            {zipFileName}
          </span>
        </div>
        <div className="text-xs text-slate-500 font-mono-tabular">
          <span>{chapters.length} ファイル</span>
          <span className="mx-1.5" aria-hidden="true">
            ·
          </span>
          <span>
            完了 {totals.completedChapters}/{chapters.length}章
          </span>
        </div>
        <div className="text-xs text-slate-500 font-mono-tabular mt-0.5">
          読み確定 {totals.completedSentences.toLocaleString()}/
          {totals.totalSentences.toLocaleString()}文
        </div>

        <div className="mt-3 space-y-2">
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="章・パスを検索..."
              aria-label="章・パスを検索"
              className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:bg-white"
            />
          </div>

          <select
            value={volumeFilter}
            onChange={(e) => setVolumeFilter(e.target.value)}
            aria-label="巻で絞り込む"
            className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-blue-600 focus:bg-white"
          >
            <option value="all">すべての巻 ({chapters.length}件)</option>
            {volumes.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
        {filteredChapters.length === 0 ? (
          <div className="p-4 text-xs text-slate-500">
            一致するファイルがありません。
          </div>
        ) : (
          filteredChapters.map((ch) => {
            const stats = getChapterStats(ch);
            const active = ch.id === selectedChapterId;
            const isDone =
              stats.totalParagraphs > 0 &&
              stats.completedParagraphs === stats.totalParagraphs;

            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => onSelectChapter(ch.id)}
                className={`w-full text-left px-4 py-2.5 transition-colors flex items-center justify-between gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 ${
                  active
                    ? "bg-blue-50/70 text-blue-900"
                    : "hover:bg-slate-50 text-slate-800"
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold truncate">
                    <span className="truncate">
                      {ch.volumeLabel} ／ {ch.chapterLabel}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono-tabular truncate mt-0.5">
                    {stats.completedParagraphs}/{stats.totalParagraphs}段落
                    <span className="mx-1" aria-hidden="true">
                      ·
                    </span>
                    {stats.completedSentences}/{stats.totalSentences}文
                  </div>
                </div>

                <div className="shrink-0 flex items-center gap-1">
                  {isDone ? (
                    <span
                      className="inline-flex items-center gap-0.5 text-[11px] font-medium text-emerald-700"
                      title="全段落完了"
                    >
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    </span>
                  ) : (
                    <ChevronRight
                      className={`w-3.5 h-3.5 ${
                        active ? "text-blue-700" : "text-slate-300"
                      }`}
                      aria-hidden="true"
                    />
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>

      <div className="p-3 border-t border-slate-200 bg-slate-50/60">
        <button
          type="button"
          onClick={onTriggerUpload}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
        >
          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
          <span>別のZIPを読み込む</span>
        </button>
      </div>
    </aside>
  );
};
