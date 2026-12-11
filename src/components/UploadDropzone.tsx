import React, { useRef, useState } from "react";
import { FileArchive, FolderOpen, Sparkles } from "lucide-react";

interface UploadDropzoneProps {
  onFileSelected: (file: File) => void;
  onLoadSampleZip: () => void;
  isLoading: boolean;
  errorMessage: string | null;
}

export const UploadDropzone: React.FC<UploadDropzoneProps> = ({
  onFileSelected,
  onLoadSampleZip,
  isLoading,
  errorMessage,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    onFileSelected(file);
  };

  return (
    <div className="max-w-4xl mx-auto px-6 py-14">
      <div className="mb-10">
        <p className="text-xs font-medium text-slate-500 mb-2">
          第1〜10巻 · 全章テキストZIP対応 · 段落単位3分割ワークフロー
        </p>
        <h1 className="text-3xl font-bold tracking-tight text-slate-900 text-balance mb-3">
          小説コーパス ZIPUP ローダー
        </h1>
        <p className="text-sm leading-relaxed text-slate-600 max-w-2xl">
          複数巻・全章を含むZIPアーカイブを読み込み、各章を段落単位で3区間（1/3・2/3・3/3）に自動分割します。原文の行番号を挿入前の基準で保持したまま、一文ごとの「ひらがな：」読み付与、引用符維持、用語統一検査、ZIP整合性検証を行えます。
        </p>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={`border rounded-lg bg-white p-10 text-center transition-colors ${
          isDragging
            ? "border-blue-600 bg-blue-50/40"
            : "border-slate-200 hover:border-slate-300"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = "";
          }}
        />

        <div className="mx-auto w-12 h-12 rounded-lg bg-slate-100 flex items-center justify-center mb-4 text-slate-700">
          <FileArchive className="w-6 h-6" aria-hidden="true" />
        </div>

        <h2 className="text-base font-semibold text-slate-900 mb-1">
          対象のZIPファイルをドロップ、または選択してください
        </h2>
        <p className="text-xs text-slate-500 mb-6">
          例: vol01/ch01.txt 〜 vol10/ch22.txt（最大220ファイル超の一括解析・既存の「ひらがな：」行自動引継対応）
        </p>

        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            disabled={isLoading}
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            <FolderOpen className="w-4 h-4" aria-hidden="true" />
            <span>{isLoading ? "ZIPを解析中…" : "ZIPファイルを選択"}</span>
          </button>

          <button
            type="button"
            disabled={isLoading}
            onClick={onLoadSampleZip}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <Sparkles className="w-4 h-4" aria-hidden="true" />
            <span>サンプルZIPで動作を確認</span>
          </button>
        </div>

        {errorMessage && (
          <p className="mt-5 text-xs font-medium text-red-700" role="alert">
            {errorMessage}
          </p>
        )}
      </div>

      <div className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-6 border-t border-slate-200 pt-8">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 mb-1.5">
            01. 段落3分割と原文行番号の保持
          </h3>
          <p className="text-xs leading-relaxed text-slate-600">
            各章の段落数を自動カウントし、第1〜第3区間に均等分割します。既に「ひらがな：」が付与された段落は引き継ぎ、原文の行番号は常に読み挿入前の位置で記録します。
          </p>
        </div>
        <div>
          <h3 className="text-sm font-semibold text-slate-900 mb-1.5">
            02. 引用符維持と一文単位の照合
          </h3>
          <p className="text-xs leading-relaxed text-slate-600">
            「」や『』内の複数文も一文ずつ分割して対応させ、原文を一切書き換えることなく直後の行に「ひらがな：」として保存します。
          </p>
        </div>
        <div>
          <h3 className="text-sm font-semibold text-slate-900 mb-1.5">
            03. 形式・用語統一・ZIP整合性検査
          </h3>
          <p className="text-xs leading-relaxed text-slate-600">
            読み欄への漢字・カタカナ・英数字混入の自動検出、専門用語辞書の統一チェック、書き出し時のUTF-8往復再読込検査を一貫して行います。
          </p>
        </div>
      </div>
    </div>
  );
};
