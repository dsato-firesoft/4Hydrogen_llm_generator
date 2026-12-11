import { useEffect, useMemo, useRef, useState } from "react";
import { ChapterSidebar } from "./components/ChapterSidebar";
import {
  ExecutionTargetMode,
  SavedLogEntry,
  SimpleRunState,
  SimpleWorkbench,
} from "./components/SimpleWorkbench";
import { TopBar } from "./components/TopBar";
import { UploadDropzone } from "./components/UploadDropzone";
import { DEFAULT_GLOSSARY } from "./data/defaultGlossary";
import {
  CorpusWorkspace,
  GlossaryEntry,
  SentencePair,
} from "./types/corpus";
import {
  parseChapterFile,
  selectTargetPaths,
  sortChapters,
} from "./utils/parser";
import {
  loadGlossaryFromDb,
  loadWorkspaceFromDb,
  saveGlossaryToDb,
  saveWorkspaceToDb,
} from "./utils/storage";
import { getChapterStats, validateSentence } from "./utils/validator";
import {
  buildAndVerifyZip,
  createSampleCorpusZipFile,
  parseZipArchive,
} from "./utils/zipHandler";

const INITIAL_RUN_STATE: SimpleRunState = {
  status: "idle",
  scopeLabel: "",
  processedInRun: 0,
  remainingInScope: 0,
  totalScopeSentences: 0,
  completedChaptersInRun: 0,
  totalChaptersInRun: 0,
  statusMessage: "待機中です。対象VOL・CHを選んで実行してください。",
  retryCountdownSec: 0,
  startedAtMs: null,
  stepStartedAtMs: null,
  recentLogs: [],
  error: null,
};

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function upgradeWorkspaceIfNeeded(ws: CorpusWorkspace): {
  workspace: CorpusWorkspace;
  upgraded: boolean;
} {
  const targetSet = selectTargetPaths(ws.chapters.map((c) => c.path));
  const needsFilterUpgrade = targetSet.size < ws.chapters.length;
  const needsMarkerUpgrade = ws.chapters.some(
    (c) =>
      targetSet.has(c.path) &&
      /^##\s+(?:ch\d+[-_])?p\d{2,4}\b/m.test(c.rawOriginalText) &&
      !c.paragraphs.some((p) => Boolean(p.headingLine))
  );

  if (!needsFilterUpgrade && !needsMarkerUpgrade) {
    return { workspace: ws, upgraded: false };
  }

  const nextChapters = [];
  const addedExtras = [...ws.extraEntries];

  for (const ch of ws.chapters) {
    if (targetSet.has(ch.path)) {
      const reparsed = parseChapterFile(ch.path, ch.rawOriginalText);
      const existingByLine = new Map<string, string>();
      for (const p of ch.paragraphs) {
        for (const s of p.sentences) {
          if (s.reading.trim()) {
            existingByLine.set(
              `${s.originalLineNumber}::${s.originalText}`,
              s.reading
            );
          }
        }
      }
      if (existingByLine.size > 0) {
        for (const p of reparsed.paragraphs) {
          for (const s of p.sentences) {
            const hit = existingByLine.get(
              `${s.originalLineNumber}::${s.originalText}`
            );
            if (hit) {
              s.reading = hit;
              s.source = "edited";
              s.verified = true;
            }
          }
          p.confirmed =
            p.sentences.length > 0 &&
            p.sentences.every((s) => s.reading.trim().length > 0);
        }
      }
      nextChapters.push(reparsed);
    } else {
      addedExtras.push({
        path: ch.path,
        contentBase64: utf8ToBase64(ch.rawOriginalText),
      });
    }
  }

  return {
    workspace: {
      ...ws,
      chapters: sortChapters(nextChapters),
      extraEntries: addedExtras,
    },
    upgraded: true,
  };
}

async function syncWorkspaceToServer(ws: CorpusWorkspace): Promise<void> {
  const initRes = await fetch("/api/workspace/sync-init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: ws.id,
      zipFileName: ws.zipFileName,
      uploadedAt: ws.uploadedAt,
      updatedAt: ws.updatedAt,
      chapterIds: ws.chapters.map((c) => c.id),
      extraEntries: [],
    }),
  });
  if (!initRes.ok) {
    throw new Error("サーバーへのワークスペース初期化に失敗しました。");
  }

  const chunkSize = 15;
  for (let i = 0; i < ws.chapters.length; i += chunkSize) {
    const chunk = ws.chapters.slice(i, i + chunkSize);
    const batchRes = await fetch("/api/workspace/sync-batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chapters: chunk }),
    });
    if (!batchRes.ok) {
      throw new Error("章データのサーバー同期に失敗しました。");
    }
  }

  const extraChunkSize = 40;
  for (let i = 0; i < ws.extraEntries.length; i += extraChunkSize) {
    const chunk = ws.extraEntries.slice(i, i + extraChunkSize);
    const extraRes = await fetch("/api/workspace/sync-extra", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ extraEntries: chunk }),
    });
    if (!extraRes.ok) {
      throw new Error("付帯データのサーバー同期に失敗しました。");
    }
  }
}

export default function App() {
  const [workspace, setWorkspace] = useState<CorpusWorkspace | null>(null);
  const [glossary, setGlossary] = useState<GlossaryEntry[]>(DEFAULT_GLOSSARY);
  const [selectedChapterId, setSelectedChapterId] = useState<string>("");
  const [isInitializing, setIsInitializing] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [runState, setRunState] = useState<SimpleRunState>(INITIAL_RUN_STATE);

  const globalFileInputRef = useRef<HTMLInputElement>(null);
  const stopFlagRef = useRef<boolean>(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const saveTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map()
  );

  // Hydrate from server disk first, then IndexedDB
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/workspace");
        if (res.ok) {
          const data = (await res.json()) as {
            workspace: CorpusWorkspace | null;
            glossary: GlossaryEntry[];
          };
          if (!active) return;
          if (data.workspace && data.workspace.chapters.length > 0) {
            const { workspace: normalized, upgraded } =
              upgradeWorkspaceIfNeeded(data.workspace);
            setWorkspace(normalized);
            setSelectedChapterId(normalized.chapters[0].id);
            if (Array.isArray(data.glossary) && data.glossary.length > 0) {
              setGlossary(data.glossary);
            }
            if (upgraded) {
              await syncWorkspaceToServer(normalized).catch(() => {});
            }
            return;
          }
        }

        const [savedWs, savedGl] = await Promise.all([
          loadWorkspaceFromDb(),
          loadGlossaryFromDb(),
        ]);
        if (!active) return;
        if (savedWs && savedWs.chapters.length > 0) {
          const { workspace: normalized } = upgradeWorkspaceIfNeeded(savedWs);
          setWorkspace(normalized);
          setSelectedChapterId(normalized.chapters[0].id);
          await syncWorkspaceToServer(normalized).catch(() => {});
        }
        if (savedGl && savedGl.length > 0) {
          setGlossary(savedGl);
        }
      } catch {
        // Continue with clean state
      } finally {
        if (active) setIsInitializing(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (isInitializing) return;
    saveWorkspaceToDb(workspace).catch(() => {});
  }, [workspace, isInitializing]);

  useEffect(() => {
    if (isInitializing) return;
    saveGlossaryToDb(glossary).catch(() => {});
  }, [glossary, isInitializing]);

  const selectedChapter = useMemo(() => {
    if (!workspace || workspace.chapters.length === 0) return null;
    return (
      workspace.chapters.find((c) => c.id === selectedChapterId) ??
      workspace.chapters[0]
    );
  }, [workspace, selectedChapterId]);

  const headerStats = useMemo(() => {
    if (!workspace) {
      return {
        savedSentences: 0,
        totalSentences: 0,
        completedChapters: 0,
        totalChapters: 0,
      };
    }
    let savedSentences = 0;
    let totalSentences = 0;
    let completedChapters = 0;
    for (const ch of workspace.chapters) {
      const s = getChapterStats(ch);
      savedSentences += s.completedSentences;
      totalSentences += s.totalSentences;
      if (s.totalSentences > 0 && s.completedSentences === s.totalSentences) {
        completedChapters += 1;
      }
    }
    return {
      savedSentences,
      totalSentences,
      completedChapters,
      totalChapters: workspace.chapters.length,
    };
  }, [workspace]);

  const handleZipFile = async (file: File) => {
    setIsUploading(true);
    setUploadError(null);
    setRunState(INITIAL_RUN_STATE);
    try {
      const parsed = await parseZipArchive(file, file.name);
      if (parsed.chapters.length === 0) {
        setUploadError(
          "ZIP内に処理可能なテキストファイル（.txt / .md）が見つかりませんでした。"
        );
        return;
      }
      await syncWorkspaceToServer(parsed);
      setWorkspace(parsed);
      setSelectedChapterId(parsed.chapters[0].id);
      setLastSavedAt(new Date().toISOString());
    } catch (err) {
      setUploadError(
        err instanceof Error
          ? `ZIPの読み込みに失敗しました: ${err.message}`
          : "ZIPの読み込みに失敗しました。"
      );
    } finally {
      setIsUploading(false);
    }
  };

  const handleLoadSampleZip = async () => {
    setIsUploading(true);
    setUploadError(null);
    try {
      const sampleFile = await createSampleCorpusZipFile();
      await handleZipFile(sampleFile);
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : "サンプルZIPの生成に失敗しました。"
      );
      setIsUploading(false);
    }
  };

  const applyChapterUpdates = (
    chapterId: string,
    updates: Array<{
      sentenceId: string;
      reading: string;
    }>
  ) => {
    const updateMap = new Map(updates.map((u) => [u.sentenceId, u.reading]));
    setWorkspace((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        updatedAt: new Date().toISOString(),
        chapters: prev.chapters.map((ch) => {
          if (ch.id !== chapterId) return ch;
          return {
            ...ch,
            paragraphs: ch.paragraphs.map((p) => {
              let touched = false;
              const nextSentences = p.sentences.map((s) => {
                const r = updateMap.get(s.id);
                if (r === undefined) return s;
                touched = true;
                return {
                  ...s,
                  reading: r,
                  source: "generated" as const,
                  verified: true,
                };
              });
              if (!touched) return p;
              return {
                ...p,
                sentences: nextSentences,
                confirmed:
                  nextSentences.length > 0 &&
                  nextSentences.every((s) => s.reading.trim().length > 0),
              };
            }),
          };
        }),
      };
    });
  };

  const handleUpdateSentenceReading = (
    chapterId: string,
    paragraphId: string,
    sentenceId: string,
    newReading: string,
    source: SentencePair["source"],
    verified: boolean
  ) => {
    setWorkspace((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        updatedAt: new Date().toISOString(),
        chapters: prev.chapters.map((ch) => {
          if (ch.id !== chapterId) return ch;
          return {
            ...ch,
            paragraphs: ch.paragraphs.map((p) => {
              if (p.id !== paragraphId) return p;
              const nextSentences = p.sentences.map((s) =>
                s.id === sentenceId
                  ? { ...s, reading: newReading, source, verified }
                  : s
              );
              return {
                ...p,
                sentences: nextSentences,
                confirmed:
                  nextSentences.length > 0 &&
                  nextSentences.every((s) => s.reading.trim().length > 0),
              };
            }),
          };
        }),
      };
    });

    const existingTimer = saveTimersRef.current.get(sentenceId);
    if (existingTimer) clearTimeout(existingTimer);
    const timer = setTimeout(() => {
      saveTimersRef.current.delete(sentenceId);
      fetch("/api/workspace/save-sentence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chapterId,
          sentenceId,
          reading: newReading,
          source,
          verified,
        }),
      })
        .then((r) => {
          if (r.ok) setLastSavedAt(new Date().toISOString());
        })
        .catch(() => {});
    }, 250);
    saveTimersRef.current.set(sentenceId, timer);
  };

  const countPendingSentencesInScope = (
    targets: Array<{ chapterId: string; intervalIndex?: 1 | 2 | 3 }>
  ): number => {
    if (!workspace) return 0;
    let count = 0;
    for (const t of targets) {
      const ch = workspace.chapters.find((c) => c.id === t.chapterId);
      if (!ch) continue;
      for (const p of ch.paragraphs) {
        if (t.intervalIndex && p.intervalIndex !== t.intervalIndex) continue;
        for (const s of p.sentences) {
          const issues = validateSentence(ch.id, p.index, s, glossary);
          if (
            !s.reading.trim() ||
            issues.some((i) => i.type !== "missing_reading")
          ) {
            count += 1;
          }
        }
      }
    }
    return count;
  };

  const processChaptersSequentially = async (
    scopeLabel: string,
    targets: Array<{ chapterId: string; label: string; intervalIndex?: 1 | 2 | 3 }>
  ) => {
    stopFlagRef.current = false;
    const totalPending = countPendingSentencesInScope(targets);

    if (totalPending === 0) {
      setRunState({
        ...INITIAL_RUN_STATE,
        status: "completed",
        scopeLabel,
        statusMessage: `${scopeLabel} の対象文はすべて変換・保存済みです。`,
      });
      return;
    }

    const startMs = Date.now();
    let totalSavedInRun = 0;
    let remainingTotal = totalPending;

    setRunState({
      status: "processing",
      scopeLabel,
      processedInRun: 0,
      remainingInScope: remainingTotal,
      totalScopeSentences: totalPending,
      completedChaptersInRun: 0,
      totalChaptersInRun: targets.length,
      statusMessage: `${targets[0].label} の未処理文（計 ${totalPending}文）を準備中…`,
      retryCountdownSec: 0,
      startedAtMs: startMs,
      stepStartedAtMs: startMs,
      recentLogs: [],
      error: null,
    });

    for (let chIdx = 0; chIdx < targets.length; chIdx++) {
      const target = targets[chIdx];
      if (stopFlagRef.current) break;

      setSelectedChapterId(target.chapterId);

      let done = false;
      while (!done && !stopFlagRef.current) {
        const controller = new AbortController();
        abortControllerRef.current = controller;

        setRunState((prev) => ({
          ...prev,
          status: "processing",
          completedChaptersInRun: chIdx,
          stepStartedAtMs: Date.now(),
          statusMessage: `${target.label} を Gemini 4 Hydrogen で変換中（5文ずつ順次保存）…`,
          error: null,
        }));

        try {
          const res = await fetch("/api/batch/step", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chapterId: target.chapterId,
              intervalIndex: target.intervalIndex,
              limit: 5,
            }),
            signal: controller.signal,
          });

          const data = (await res.json()) as {
            done?: boolean;
            retryable?: boolean;
            waitSeconds?: number;
            message?: string;
            savedCount?: number;
            remainingInScope?: number;
            updates?: Array<{
              chapterId: string;
              paragraphLabel: string;
              sentenceId: string;
              originalLineNumber: number;
              originalText: string;
              reading: string;
            }>;
            error?: string;
          };

          if (!res.ok) {
            throw new Error(data.error || `HTTP ${res.status}`);
          }

          if (data.retryable) {
            const waitSec = data.waitSeconds || 6;
            for (let s = waitSec; s > 0; s--) {
              if (stopFlagRef.current) break;
              setRunState((prev) => ({
                ...prev,
                status: "waiting_retry",
                retryCountdownSec: s,
                statusMessage:
                  data.message ||
                  `Gemini 4 Hydrogen が混雑しているため ${s}秒後に自動再試行します…`,
              }));
              await new Promise((r) => setTimeout(r, 1000));
            }
            continue;
          }

          if (data.updates && data.updates.length > 0) {
            applyChapterUpdates(
              target.chapterId,
              data.updates.map((u) => ({
                sentenceId: u.sentenceId,
                reading: u.reading,
              }))
            );

            totalSavedInRun += data.updates.length;
            remainingTotal = Math.max(0, remainingTotal - data.updates.length);
            const savedNowIso = new Date().toISOString();
            setLastSavedAt(savedNowIso);

            const newLogs: SavedLogEntry[] = data.updates
              .slice()
              .reverse()
              .map((u) => ({
                id: `${u.sentenceId}-${Date.now()}`,
                location: `${target.label} ${u.paragraphLabel} L${u.originalLineNumber}`,
                originalText: u.originalText,
                reading: u.reading,
                savedAt: savedNowIso,
              }));

            setRunState((prev) => ({
              ...prev,
              processedInRun: totalSavedInRun,
              remainingInScope: remainingTotal,
              recentLogs: [...newLogs, ...prev.recentLogs].slice(0, 8),
              statusMessage: `${target.label} · 中間ファイルへ保存完了（今回 +${totalSavedInRun}文 / 残り ${remainingTotal}文）`,
            }));
          }

          done = Boolean(data.done);
        } catch (err) {
          if ((err as Error).name === "AbortError" || stopFlagRef.current) {
            setRunState((prev) => ({
              ...prev,
              status: "stopped",
              statusMessage: `ユーザー操作により停止しました（今回 ${totalSavedInRun}文を中間ファイルに保存済み）。`,
            }));
            return;
          }
          setRunState((prev) => ({
            ...prev,
            status: "error",
            statusMessage: `${target.label} の処理中にエラーが発生しました（${totalSavedInRun}文までは保存済み）。`,
            error:
              err instanceof Error
                ? err.message
                : "LLMひらがな生成中にエラーが発生しました。",
          }));
          return;
        } finally {
          abortControllerRef.current = null;
        }
      }
    }

    setRunState((prev) => ({
      ...prev,
      status: stopFlagRef.current ? "stopped" : "completed",
      completedChaptersInRun: targets.length,
      remainingInScope: stopFlagRef.current ? remainingTotal : 0,
      statusMessage: stopFlagRef.current
        ? `停止しました（今回 ${totalSavedInRun}文を中間ファイルに保存済み）。`
        : `${scopeLabel} の処理が完了しました（今回 ${totalSavedInRun}文を中間ファイルへ保存済み）。`,
    }));
  };

  const handleRunTarget = ({
    mode,
    volumeLabel,
    chapterId,
    intervalIndex,
  }: {
    mode: ExecutionTargetMode;
    volumeLabel: string;
    chapterId: string;
    intervalIndex?: 1 | 2 | 3;
  }) => {
    if (!workspace) return;
    if (
      runState.status === "processing" ||
      runState.status === "waiting_retry"
    ) {
      return;
    }

    if (mode === "ch_all" || mode === "ch_interval") {
      const ch = workspace.chapters.find((c) => c.id === chapterId);
      if (!ch) return;
      const label = intervalIndex
        ? `${ch.volumeLabel} ${ch.chapterLabel} 第${intervalIndex}区間`
        : `${ch.volumeLabel} ${ch.chapterLabel}`;
      processChaptersSequentially(label, [
        { chapterId: ch.id, label, intervalIndex },
      ]);
      return;
    }

    if (mode === "vol_all") {
      const volChapters = workspace.chapters
        .filter((c) => c.volumeLabel === volumeLabel)
        .filter((c) => {
          const s = getChapterStats(c);
          return s.completedSentences < s.totalSentences;
        })
        .map((c) => ({
          chapterId: c.id,
          label: `${c.volumeLabel} ${c.chapterLabel}`,
        }));

      if (volChapters.length === 0) {
        setRunState({
          ...INITIAL_RUN_STATE,
          status: "completed",
          scopeLabel: `${volumeLabel} 全CH`,
          statusMessage: `${volumeLabel} の全CHはすでに完了しています。`,
        });
        return;
      }
      processChaptersSequentially(`${volumeLabel} 全CH`, volChapters);
      return;
    }

    // corpus_all
    const allTargets = workspace.chapters
      .filter((c) => {
        const s = getChapterStats(c);
        return s.completedSentences < s.totalSentences;
      })
      .map((c) => ({
        chapterId: c.id,
        label: `${c.volumeLabel} ${c.chapterLabel}`,
      }));

    if (allTargets.length === 0) {
      setRunState({
        ...INITIAL_RUN_STATE,
        status: "completed",
        scopeLabel: "全VOL・全CH",
        statusMessage: "全VOL・全CHのひらがな生成はすでに完了しています。",
      });
      return;
    }
    processChaptersSequentially("全VOL・全CH", allTargets);
  };

  const handleStopRun = () => {
    stopFlagRef.current = true;
    abortControllerRef.current?.abort();
  };

  const handleExportZip = async () => {
    if (!workspace) return;
    setIsExporting(true);
    try {
      const res = await fetch("/api/workspace/export-zip");
      if (res.ok) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        const baseName = workspace.zipFileName.replace(/\.zip$/i, "");
        a.download = `${baseName}_updated.zip`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        return;
      }

      const { blob } = await buildAndVerifyZip(workspace, glossary);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const baseName = workspace.zipFileName.replace(/\.zip$/i, "");
      a.download = `${baseName}_updated.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900">
      <input
        ref={globalFileInputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleZipFile(f);
          e.target.value = "";
        }}
      />

      <TopBar
        hasWorkspace={Boolean(workspace)}
        zipFileName={workspace?.zipFileName}
        savedSentences={headerStats.savedSentences}
        totalSentences={headerStats.totalSentences}
        completedChapters={headerStats.completedChapters}
        totalChapters={headerStats.totalChapters}
        onExportZip={handleExportZip}
        onTriggerUpload={() => globalFileInputRef.current?.click()}
        isExporting={isExporting}
      />

      {isInitializing ? (
        <div className="flex-1 flex items-center justify-center text-xs text-slate-500">
          読み込み中…
        </div>
      ) : !workspace ? (
        <main className="flex-1">
          <UploadDropzone
            onFileSelected={handleZipFile}
            onLoadSampleZip={handleLoadSampleZip}
            isLoading={isUploading}
            errorMessage={uploadError}
          />
        </main>
      ) : (
        <div className="flex-1 max-w-[1440px] w-full mx-auto flex items-start">
          <ChapterSidebar
            zipFileName={workspace.zipFileName}
            chapters={workspace.chapters}
            selectedChapterId={selectedChapter?.id ?? ""}
            onSelectChapter={(id) => setSelectedChapterId(id)}
            onTriggerUpload={() => globalFileInputRef.current?.click()}
          />

          <main className="flex-1 min-w-0">
            {selectedChapter && (
              <SimpleWorkbench
                chapters={workspace.chapters}
                chapter={selectedChapter}
                glossary={glossary}
                runState={runState}
                totalSavedAcrossCorpus={headerStats.savedSentences}
                totalCorpusSentences={headerStats.totalSentences}
                lastSavedAt={lastSavedAt}
                isExporting={isExporting}
                onSelectChapter={(id) => setSelectedChapterId(id)}
                onRunTarget={handleRunTarget}
                onStopRun={handleStopRun}
                onExportZip={handleExportZip}
                onUpdateSentenceReading={handleUpdateSentenceReading}
              />
            )}
          </main>
        </div>
      )}
    </div>
  );
}
