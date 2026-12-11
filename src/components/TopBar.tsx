import React from "react";
import { Download, Upload } from "lucide-react";

interface TopBarProps {
  hasWorkspace: boolean;
  zipFileName?: string;
  savedSentences?: number;
  totalSentences?: number;
  completedChapters?: number;
  totalChapters?: number;
  onExportZip: () => void;
  onTriggerUpload: () => void;
  isExporting: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({
  hasWorkspace,
  zipFileName,
  savedSentences = 0,
  totalSentences = 0,
  completedChapters = 0,
  totalChapters = 0,
  onExportZip,
  onTriggerUpload,
  isExporting,
}) => {
  return (
    <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
      <div className="max-w-[1440px] mx-auto px-6 h-14 flex items-center justify-between gap-8">
        <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          ZIPUP ローダー
        </span>

        {hasWorkspace ? (
          <div className="hidden md:flex items-center gap-3 text-xs text-slate-600 font-mono-tabular truncate">
            <span className="font-semibold text-slate-800 truncate max-w-[200px]">
              {zipFileName}
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span>
              CH完了 {completedChapters}/{totalChapters}
            </span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span>
              随時保存済み {savedSentences.toLocaleString()}/
              {totalSentences.toLocaleString()}文
            </span>
          </div>
        ) : (
          <div className="hidden md:block text-xs text-slate-500">
            ① LLMひらがな化（VOL・CH指定 / 随時保存） · ② 更新ZIPダウンロード
          </div>
        )}

        <div className="shrink-0">
          {hasWorkspace ? (
            <button
              type="button"
              onClick={onExportZip}
              disabled={isExporting}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isExporting ? "ZIP生成中…" : "② 更新ZIPをDL"}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onTriggerUpload}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>ZIPを読み込む</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
