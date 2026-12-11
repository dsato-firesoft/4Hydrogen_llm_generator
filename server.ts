import "dotenv/config";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import JSZip from "jszip";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import { DEFAULT_GLOSSARY } from "./src/data/defaultGlossary.ts";
import {
  ChapterFile,
  CorpusWorkspace,
  ExtraZipEntry,
  GlossaryEntry,
  SentencePair,
  ZipIntegrityReport,
} from "./src/types/corpus.ts";
import {
  parseChapterFile,
  selectTargetPaths,
  serializeChapterToText,
  sortChapters,
} from "./src/utils/parser.ts";
import {
  formatUnifiedProgress,
  getChapterStats,
  validateChapter,
  validateSentence,
} from "./src/utils/validator.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MODEL_NAME = "gemini-4-hydrogen";

const DATA_DIR = path.resolve(__dirname, "workspace_data");
const FILES_DIR = path.join(DATA_DIR, "files");
const CHAPTERS_DIR = path.join(DATA_DIR, "chapters");
const META_FILE = path.join(DATA_DIR, "meta.json");
const GLOSSARY_FILE = path.join(DATA_DIR, "glossary.json");
const LOG_FILE = path.join(DATA_DIR, "progress_log.jsonl");

interface StoredMeta {
  id: string;
  zipFileName: string;
  uploadedAt: string;
  updatedAt: string;
  chapterIds: string[];
  extraEntries: ExtraZipEntry[];
  lastIntegrityReport?: ZipIntegrityReport;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not configured in environment variables.");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function safeResolveUnder(baseDir: string, relativePath: string): string {
  const cleanRel = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const resolved = path.resolve(baseDir, cleanRel);
  if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
    throw new Error(`Invalid relative path outside workspace: ${relativePath}`);
  }
  return resolved;
}

function chapterJsonPath(chapterId: string): string {
  const hash = crypto.createHash("sha256").update(chapterId).digest("hex").slice(0, 24);
  return path.join(CHAPTERS_DIR, `${hash}.json`);
}

async function ensureDirs() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.mkdir(FILES_DIR, { recursive: true });
  await fs.mkdir(CHAPTERS_DIR, { recursive: true });
}

async function loadGlossaryFromDisk(): Promise<GlossaryEntry[]> {
  try {
    const raw = await fs.readFile(GLOSSARY_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed as GlossaryEntry[];
    }
  } catch {
    // Use default glossary if none saved yet
  }
  return DEFAULT_GLOSSARY;
}

async function saveGlossaryToDisk(glossary: GlossaryEntry[]) {
  await ensureDirs();
  await fs.writeFile(GLOSSARY_FILE, JSON.stringify(glossary, null, 2), "utf-8");
}

async function loadSingleChapterFromDisk(
  chapterId: string
): Promise<ChapterFile | null> {
  try {
    const chRaw = await fs.readFile(chapterJsonPath(chapterId), "utf-8");
    return JSON.parse(chRaw) as ChapterFile;
  } catch {
    return null;
  }
}

async function loadWorkspaceFromDisk(): Promise<CorpusWorkspace | null> {
  try {
    const rawMeta = await fs.readFile(META_FILE, "utf-8");
    const meta = JSON.parse(rawMeta) as StoredMeta;
    const loaded = await Promise.all(
      meta.chapterIds.map((chId) => loadSingleChapterFromDisk(chId))
    );
    const chapters = loaded.filter((c): c is ChapterFile => c !== null);
    if (chapters.length === 0) return null;
    return {
      id: meta.id,
      zipFileName: meta.zipFileName,
      uploadedAt: meta.uploadedAt,
      updatedAt: meta.updatedAt,
      chapters: sortChapters(chapters),
      extraEntries: meta.extraEntries ?? [],
      lastIntegrityReport: meta.lastIntegrityReport,
    };
  } catch {
    return null;
  }
}

async function saveChapterToDisk(chapter: ChapterFile) {
  await ensureDirs();
  const txtTarget = safeResolveUnder(FILES_DIR, chapter.path);
  await fs.mkdir(path.dirname(txtTarget), { recursive: true });
  await fs.writeFile(txtTarget, serializeChapterToText(chapter), "utf-8");
  await fs.writeFile(
    chapterJsonPath(chapter.id),
    JSON.stringify(chapter),
    "utf-8"
  );
}

async function saveMetaToDisk(meta: StoredMeta) {
  await ensureDirs();
  await fs.writeFile(META_FILE, JSON.stringify(meta, null, 2), "utf-8");
}

async function saveFullWorkspaceToDisk(workspace: CorpusWorkspace) {
  await fs.rm(CHAPTERS_DIR, { recursive: true, force: true });
  await fs.rm(FILES_DIR, { recursive: true, force: true });
  await ensureDirs();

  for (const ch of workspace.chapters) {
    await saveChapterToDisk(ch);
  }

  const meta: StoredMeta = {
    id: workspace.id,
    zipFileName: workspace.zipFileName,
    uploadedAt: workspace.uploadedAt,
    updatedAt: workspace.updatedAt,
    chapterIds: workspace.chapters.map((c) => c.id),
    extraEntries: workspace.extraEntries,
    lastIntegrityReport: workspace.lastIntegrityReport,
  };
  await saveMetaToDisk(meta);
}

/**
 * Updates exactly one sentence in a chapter and immediately flushes both the
 * chapter text file (with `ひらがな：` line), chapter JSON, and JSONL checkpoint
 * to disk so progress is never lost.
 */
async function saveSingleSentenceToDisk(
  chapter: ChapterFile,
  sentenceId: string,
  reading: string,
  source: SentencePair["source"],
  verified: boolean,
  note?: string
): Promise<{ chapter: ChapterFile; sentence: SentencePair; paragraphLabel: string } | null> {
  let updatedSentence: SentencePair | null = null;
  let paragraphLabel = "";

  const updatedChapter: ChapterFile = {
    ...chapter,
    paragraphs: chapter.paragraphs.map((p) => {
      let found = false;
      const nextSentences = p.sentences.map((s) => {
        if (s.id !== sentenceId) return s;
        found = true;
        updatedSentence = { ...s, reading, source, verified, note };
        return updatedSentence;
      });
      if (!found) return p;
      paragraphLabel = p.label;
      const allFilled =
        nextSentences.length > 0 &&
        nextSentences.every((s) => s.reading.trim().length > 0);
      return {
        ...p,
        sentences: nextSentences,
        confirmed: allFilled,
      };
    }),
  };

  if (!updatedSentence) return null;

  await saveChapterToDisk(updatedChapter);

  const logEntry = {
    ts: new Date().toISOString(),
    model: MODEL_NAME,
    chapterId: updatedChapter.id,
    paragraphLabel,
    sentenceId,
    originalLineNumber: (updatedSentence as SentencePair).originalLineNumber,
    originalText: (updatedSentence as SentencePair).originalText,
    reading,
    note: note ?? null,
  };
  await fs.appendFile(LOG_FILE, JSON.stringify(logEntry) + "\n", "utf-8");

  return {
    chapter: updatedChapter,
    sentence: updatedSentence,
    paragraphLabel,
  };
}

interface ReadingRequestItem {
  id: string;
  original: string;
  existingReading?: string;
}

interface GlossaryItem {
  term: string;
  reading: string;
}

function isRetryableGeminiError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const anyErr = err as { status?: number; message?: string };
  const msg = String(anyErr.message ?? "");
  const lower = msg.toLowerCase();
  if (
    lower.includes("perday") ||
    lower.includes("quotafailure") ||
    lower.includes("daily") ||
    lower.includes("billing") ||
    lower.includes("exceeded your current quota")
  ) {
    return false;
  }
  if (anyErr.status === 503 || anyErr.status === 429) return true;
  return (
    msg.includes("503") ||
    msg.includes("429") ||
    msg.includes("UNAVAILABLE") ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    msg.includes("high demand")
  );
}

async function generateReadingsSingleCall(
  items: ReadingRequestItem[],
  glossary: GlossaryItem[],
  mode: "generate" | "verify"
) {
  const ai = getGeminiClient();

  const combinedOriginal = items.map((it) => it.original).join("\n");
  const relevantGlossary = glossary.filter((g) =>
    combinedOriginal.includes(g.term)
  );
  const glossaryLines = relevantGlossary
    .map((g) => `- ${g.term} → ${g.reading}`)
    .join("\n");

  const systemInstruction = `あなたは日本語の小説・博物誌の「ひらがな読み仮名」付与・校正の専門家です。

厳守ルール：
1. 出力の reading には、原則として「ひらがな」と長音記号「ー」、中黒「・」、等号「＝」、および原文に対応する句読点・引用符（、。！？「」『』（ ）…）のみを使用してください。
2. 漢字・カタカナ・英字（ラテン語・学名・フランス語等）・アラビア数字を reading に絶対に残さないでください。
3. 原文の引用符（「」『』など）や句読点（。！？）の対応を維持してください。
4. 入力配列の各要素に対し、同じ id で必ず1対1で対応する reading を返してください。
${glossaryLines ? `5. 用語統一辞書を優先適用：\n${glossaryLines}` : ""}${
    mode === "verify"
      ? "\n今回は既存読みの照合・修正モードです。誤読や漢字/カタカナ/英数字混入、用語不一致があれば修正してください。"
      : ""
  }`;

  const payload = items.map((item) => ({
    id: item.id,
    original: item.original,
    ...(item.existingReading ? { existingReading: item.existingReading } : {}),
  }));

  const response = await ai.models.generateContent({
    model: MODEL_NAME,
    contents: `次の各文（JSON配列）を純粋なひらがな読みに変換し、id と reading のJSON配列で返してください。\n\n${JSON.stringify(payload)}`,
    config: {
      systemInstruction,
      responseMimeType: "application/json",
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            reading: { type: Type.STRING },
          },
          required: ["id", "reading"],
        },
      },
    },
  });

  const rawText = (response.text ?? "[]").trim();
  const parsed = JSON.parse(rawText);
  if (!Array.isArray(parsed)) {
    throw new Error("Model did not return a JSON array.");
  }
  return parsed as Array<{ id: string; reading: string; note?: string }>;
}

async function generateReadingsWithRetry(
  items: ReadingRequestItem[],
  glossary: GlossaryItem[],
  mode: "generate" | "verify",
  onRetryStatus?: (msg: string) => void
) {
  const maxAttempts = 4;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await generateReadingsSingleCall(items, glossary, mode);
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts && isRetryableGeminiError(err)) {
        const waitMs = Math.min(10000, 1500 * Math.pow(2, attempt - 1));
        onRetryStatus?.(
          `Gemini 4 Hydrogen 高負荷のため再試行待機中 (${attempt}/${maxAttempts - 1}, ${Math.round(waitMs / 1000)}秒後)…`
        );
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      } else {
        break;
      }
    }
  }

  throw lastError;
}

async function buildAndVerifyWorkspaceZip(
  workspace: CorpusWorkspace,
  glossary: GlossaryEntry[]
): Promise<{ buffer: Buffer; report: ZipIntegrityReport }> {
  const outZip = new JSZip();
  const errors: string[] = [];

  for (const chapter of workspace.chapters) {
    outZip.file(chapter.path, serializeChapterToText(chapter));
  }
  for (const extra of workspace.extraEntries) {
    outZip.file(extra.path, extra.contentBase64, { base64: true });
  }

  const buffer = await outZip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  let verifiedEntryCount = 0;
  try {
    const checkZip = await JSZip.loadAsync(buffer);
    const entries = Object.values(checkZip.files).filter((e) => !e.dir);
    verifiedEntryCount = entries.length;

    const expected = workspace.chapters.length + workspace.extraEntries.length;
    if (verifiedEntryCount !== expected) {
      errors.push(`エントリ数不一致: 期待=${expected}件 / 実際=${verifiedEntryCount}件`);
    }

    for (const ch of workspace.chapters) {
      const entry = checkZip.file(ch.path);
      if (!entry) {
        errors.push(`ZIP内にファイルが見つかりません: ${ch.path}`);
        continue;
      }
      const rtText = await entry.async("string");
      const rtParsed = parseChapterFile(ch.path, rtText);
      const origStats = getChapterStats(ch);
      const rtStats = getChapterStats(rtParsed);
      if (origStats.totalSentences !== rtStats.totalSentences) {
        errors.push(
          `${ch.path}: 再読込文数不一致 (${origStats.totalSentences} vs ${rtStats.totalSentences})`
        );
      }
    }
  } catch (err) {
    errors.push(
      err instanceof Error ? `ZIP再読込失敗: ${err.message}` : "ZIP検査に失敗しました"
    );
  }

  let totalSentences = 0;
  let completedSentences = 0;
  let verifiedSentences = 0;
  let issueCount = 0;

  for (const ch of workspace.chapters) {
    const s = getChapterStats(ch);
    totalSentences += s.totalSentences;
    completedSentences += s.completedSentences;
    verifiedSentences += s.verifiedSentences;
    issueCount += validateChapter(ch, glossary).filter(
      (i) => i.type !== "missing_reading"
    ).length;
  }

  const report: ZipIntegrityReport = {
    checkedAt: new Date().toISOString(),
    ok: errors.length === 0,
    totalEntries: verifiedEntryCount,
    targetChapters: workspace.chapters.length,
    nonTargetEntries: workspace.extraEntries.length,
    totalSentences,
    completedSentences,
    verifiedSentences,
    issueCount,
    byteSize: buffer.byteLength,
    errors,
  };

  return { buffer, report };
}

async function startServer() {
  await ensureDirs();
  const app = express();

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, model: MODEL_NAME });
  });

  app.get("/api/workspace", async (_req, res) => {
    try {
      const [workspace, glossary] = await Promise.all([
        loadWorkspaceFromDisk(),
        loadGlossaryFromDisk(),
      ]);
      res.json({ workspace, glossary });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "ワークスペースの読込に失敗しました",
      });
    }
  });

  app.post(
    "/api/workspace/upload-zip",
    express.raw({
      type: ["application/zip", "application/x-zip-compressed", "application/octet-stream"],
      limit: "60mb",
    }),
    async (req, res) => {
      try {
        const rawBuf = req.body as Buffer;
        if (!rawBuf || rawBuf.length === 0) {
          res.status(400).json({ error: "ZIPファイルが空です。" });
          return;
        }

        const headerName = req.header("x-file-name");
        const zipFileName = headerName
          ? decodeURIComponent(headerName)
          : "uploaded_corpus.zip";

        const zip = await JSZip.loadAsync(rawBuf);
        const chapters: ChapterFile[] = [];
        const extraEntries: ExtraZipEntry[] = [];

        const entries = Object.values(zip.files).filter((e) => !e.dir);
        const targetPathSet = selectTargetPaths(entries.map((e) => e.name));
        for (const entry of entries) {
          if (targetPathSet.has(entry.name)) {
            const text = await entry.async("string");
            chapters.push(parseChapterFile(entry.name, text));
          } else if (!entry.name.toLowerCase().includes("__macosx/")) {
            const contentBase64 = await entry.async("base64");
            extraEntries.push({ path: entry.name, contentBase64 });
          }
        }

        if (chapters.length === 0) {
          res.status(400).json({
            error: "ZIP内に処理可能なテキストファイル（.txt / .md）が見つかりませんでした。",
          });
          return;
        }

        const now = new Date().toISOString();
        const workspace: CorpusWorkspace = {
          id: `corpus-${Date.now()}`,
          zipFileName,
          uploadedAt: now,
          updatedAt: now,
          chapters: sortChapters(chapters),
          extraEntries,
        };

        await saveFullWorkspaceToDisk(workspace);
        res.json({ workspace });
      } catch (error) {
        res.status(500).json({
          error: error instanceof Error ? error.message : "ZIP解析に失敗しました。",
        });
      }
    }
  );

  app.use(express.json({ limit: "25mb" }));

  app.post("/api/workspace/glossary", async (req, res) => {
    try {
      const { glossary } = req.body as { glossary?: GlossaryEntry[] };
      if (!Array.isArray(glossary)) {
        res.status(400).json({ error: "用語辞書データが不正です。" });
        return;
      }
      await saveGlossaryToDisk(glossary);
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "辞書の保存に失敗しました。",
      });
    }
  });

  app.post("/api/workspace/sync-init", async (req, res) => {
    try {
      const { id, zipFileName, uploadedAt, updatedAt, chapterIds, extraEntries } =
        req.body as StoredMeta;
      if (!id || !zipFileName || !Array.isArray(chapterIds)) {
        res.status(400).json({ error: "メタデータが不正です。" });
        return;
      }
      await fs.rm(CHAPTERS_DIR, { recursive: true, force: true });
      await fs.rm(FILES_DIR, { recursive: true, force: true });
      await ensureDirs();
      await saveMetaToDisk({
        id,
        zipFileName,
        uploadedAt: uploadedAt || new Date().toISOString(),
        updatedAt: updatedAt || new Date().toISOString(),
        chapterIds,
        extraEntries: Array.isArray(extraEntries) ? extraEntries : [],
      });
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "初期化に失敗しました。",
      });
    }
  });

  app.post("/api/workspace/sync-batch", async (req, res) => {
    try {
      const { chapters } = req.body as { chapters?: ChapterFile[] };
      if (!Array.isArray(chapters)) {
        res.status(400).json({ error: "章データが不正です。" });
        return;
      }
      await Promise.all(chapters.map((ch) => saveChapterToDisk(ch)));
      res.json({ ok: true, count: chapters.length });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "章の同期に失敗しました。",
      });
    }
  });

  app.post("/api/workspace/sync-extra", async (req, res) => {
    try {
      const { extraEntries } = req.body as { extraEntries?: ExtraZipEntry[] };
      if (!Array.isArray(extraEntries)) {
        res.status(400).json({ error: "付帯データが不正です。" });
        return;
      }
      const rawMeta = await fs.readFile(META_FILE, "utf-8");
      const meta = JSON.parse(rawMeta) as StoredMeta;
      meta.extraEntries = [...(meta.extraEntries ?? []), ...extraEntries];
      await saveMetaToDisk(meta);
      res.json({ ok: true, count: extraEntries.length });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "付帯データの同期に失敗しました。",
      });
    }
  });

  app.post("/api/workspace/save-sentence", async (req, res) => {
    try {
      const { chapterId, sentenceId, reading, source, verified, note } = req.body as {
        chapterId?: string;
        sentenceId?: string;
        reading?: string;
        source?: SentencePair["source"];
        verified?: boolean;
        note?: string;
      };

      if (!chapterId || !sentenceId || typeof reading !== "string") {
        res.status(400).json({ error: "必須パラメータが不足しています。" });
        return;
      }

      const workspace = await loadWorkspaceFromDisk();
      if (!workspace) {
        res.status(404).json({ error: "保存中のワークスペースが見つかりません。" });
        return;
      }

      const chapter = workspace.chapters.find((c) => c.id === chapterId);
      if (!chapter) {
        res.status(404).json({ error: "対象の章が見つかりません。" });
        return;
      }

      const saved = await saveSingleSentenceToDisk(
        chapter,
        sentenceId,
        reading,
        source ?? "edited",
        Boolean(verified),
        note
      );
      if (!saved) {
        res.status(404).json({ error: "対象の文が見つかりません。" });
        return;
      }

      res.json({ ok: true, savedFilePath: `workspace_data/files/${chapter.path}` });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "文の保存に失敗しました。",
      });
    }
  });

  app.post("/api/workspace/confirm-paragraph", async (req, res) => {
    try {
      const { chapterId, paragraphId, confirmed } = req.body as {
        chapterId?: string;
        paragraphId?: string;
        confirmed?: boolean;
      };
      if (!chapterId || !paragraphId) {
        res.status(400).json({ error: "必須パラメータが不足しています。" });
        return;
      }

      const workspace = await loadWorkspaceFromDisk();
      const chapter = workspace?.chapters.find((c) => c.id === chapterId);
      if (!chapter) {
        res.status(404).json({ error: "対象の章が見つかりません。" });
        return;
      }

      const updatedChapter: ChapterFile = {
        ...chapter,
        paragraphs: chapter.paragraphs.map((p) =>
          p.id === paragraphId ? { ...p, confirmed: Boolean(confirmed) } : p
        ),
      };
      await saveChapterToDisk(updatedChapter);
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "段落確定の保存に失敗しました。",
      });
    }
  });

  app.post("/api/workspace/verify-zip", async (_req, res) => {
    try {
      const workspace = await loadWorkspaceFromDisk();
      if (!workspace) {
        res.status(404).json({ error: "ワークスペースがありません。" });
        return;
      }
      const glossary = await loadGlossaryFromDisk();
      const { report } = await buildAndVerifyWorkspaceZip(workspace, glossary);

      const metaRaw = await fs.readFile(META_FILE, "utf-8");
      const meta = JSON.parse(metaRaw) as StoredMeta;
      meta.lastIntegrityReport = report;
      meta.updatedAt = new Date().toISOString();
      await saveMetaToDisk(meta);

      res.json({ report });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "ZIP検査に失敗しました。",
      });
    }
  });

  app.get("/api/workspace/export-zip", async (_req, res) => {
    try {
      const workspace = await loadWorkspaceFromDisk();
      if (!workspace) {
        res.status(404).json({ error: "ワークスペースがありません。" });
        return;
      }
      const glossary = await loadGlossaryFromDisk();
      const { buffer, report } = await buildAndVerifyWorkspaceZip(workspace, glossary);

      const metaRaw = await fs.readFile(META_FILE, "utf-8");
      const meta = JSON.parse(metaRaw) as StoredMeta;
      meta.lastIntegrityReport = report;
      meta.updatedAt = new Date().toISOString();
      await saveMetaToDisk(meta);

      const baseName = workspace.zipFileName.replace(/\.zip$/i, "");
      const outName = `${baseName}_updated.zip`;
      res.setHeader("Content-Type", "application/zip");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename*=UTF-8''${encodeURIComponent(outName)}`
      );
      res.setHeader("X-Integrity-Ok", String(report.ok));
      res.send(buffer);
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "ZIP書き出しに失敗しました。",
      });
    }
  });

  app.post("/api/readings/generate", async (req, res) => {
    try {
      const { items, glossary, mode } = req.body as {
        items?: ReadingRequestItem[];
        glossary?: GlossaryItem[];
        mode?: "generate" | "verify";
      };

      if (!Array.isArray(items) || items.length === 0) {
        res.status(400).json({ error: "変換対象の文が指定されていません。" });
        return;
      }
      if (items.length > 60) {
        res.status(400).json({
          error: "1回のリクエストは最大60文までです。分割して送信してください。",
        });
        return;
      }

      const activeGlossary =
        Array.isArray(glossary) && glossary.length > 0
          ? glossary
          : await loadGlossaryFromDisk();

      const results = await generateReadingsWithRetry(
        items,
        activeGlossary,
        mode === "verify" ? "verify" : "generate"
      );

      res.json({ results, model: MODEL_NAME });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "読み仮名の生成中にサーバーエラーが発生しました。";
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/workspace/checkpoint", async (_req, res) => {
    try {
      const workspace = await loadWorkspaceFromDisk();
      if (!workspace) {
        res.status(404).json({ error: "保存中のワークスペースがありません。" });
        return;
      }
      await Promise.all(workspace.chapters.map((ch) => saveChapterToDisk(ch)));
      let savedSentences = 0;
      let totalSentences = 0;
      for (const ch of workspace.chapters) {
        const s = getChapterStats(ch);
        savedSentences += s.completedSentences;
        totalSentences += s.totalSentences;
      }
      res.json({
        ok: true,
        savedAt: new Date().toISOString(),
        chapters: workspace.chapters.length,
        savedSentences,
        totalSentences,
      });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "中間保存に失敗しました。",
      });
    }
  });

  /**
   * Fast, timeout-safe step endpoint: processes up to `limit` (default 10)
   * remaining sentences in a chapter (or interval) via Gemini 4 Hydrogen,
   * saves each returned sentence 1-by-1 to disk immediately, and handles
   * transient 503/429 high-demand responses gracefully as `retryable: true`.
   */
  app.post("/api/batch/step", async (req, res) => {
    try {
      const {
        chapterId,
        intervalIndex,
        limit = 10,
      } = req.body as {
        chapterId?: string;
        intervalIndex?: 1 | 2 | 3;
        limit?: number;
      };

      if (!chapterId) {
        res.status(400).json({ error: "chapterId が指定されていません。" });
        return;
      }

      let chapter = await loadSingleChapterFromDisk(chapterId);
      if (!chapter) {
        res.status(404).json({ error: "対象のCHファイルがサーバーに見つかりません。" });
        return;
      }

      const glossary = await loadGlossaryFromDisk();
      const pending: Array<{
        paragraphId: string;
        paragraphLabel: string;
        intervalIndex: 1 | 2 | 3;
        sentence: SentencePair;
      }> = [];

      for (const p of chapter.paragraphs) {
        if (intervalIndex && p.intervalIndex !== intervalIndex) continue;
        for (const s of p.sentences) {
          const issues = validateSentence(chapter.id, p.index, s, glossary);
          const needsWork =
            !s.reading.trim() ||
            issues.some((i) => i.type !== "missing_reading");
          if (needsWork) {
            pending.push({
              paragraphId: p.id,
              paragraphLabel: p.label,
              intervalIndex: p.intervalIndex,
              sentence: s,
            });
          }
        }
      }

      if (pending.length === 0) {
        res.json({
          done: true,
          savedCount: 0,
          remainingInScope: 0,
          updates: [],
        });
        return;
      }

      const sliceSize = Math.max(1, Math.min(15, Number(limit) || 10));
      const slice = pending.slice(0, sliceSize);
      const reqItems: ReadingRequestItem[] = slice.map((t) => ({
        id: t.sentence.id,
        original: t.sentence.originalText,
        ...(t.sentence.reading.trim()
          ? { existingReading: t.sentence.reading.trim() }
          : {}),
      }));

      let results: Array<{ id: string; reading: string; note?: string }>;
      try {
        results = await generateReadingsSingleCall(
          reqItems,
          glossary.map((g) => ({ term: g.term, reading: g.reading })),
          "generate"
        );
      } catch (err) {
        if (isRetryableGeminiError(err)) {
          res.json({
            done: false,
            retryable: true,
            waitSeconds: 6,
            message:
              "Gemini 4 Hydrogen が一時的に混雑しています（503/429）。6秒後に自動再試行します…",
            savedCount: 0,
            remainingInScope: pending.length,
            updates: [],
          });
          return;
        }
        // If JSON parse failed for a multi-item batch, fall back to a smaller 3-sentence slice
        if (slice.length > 3) {
          const smallSlice = slice.slice(0, 3);
          try {
            results = await generateReadingsSingleCall(
              smallSlice.map((t) => ({
                id: t.sentence.id,
                original: t.sentence.originalText,
              })),
              glossary.map((g) => ({ term: g.term, reading: g.reading })),
              "generate"
            );
          } catch (smallErr) {
            if (isRetryableGeminiError(smallErr)) {
              res.json({
                done: false,
                retryable: true,
                waitSeconds: 6,
                message:
                  "Gemini 4 Hydrogen が一時的に混雑しています。6秒後に自動再試行します…",
                savedCount: 0,
                remainingInScope: pending.length,
                updates: [],
              });
              return;
            }
            throw smallErr;
          }
        } else {
          throw err;
        }
      }

      const resultMap = new Map(results.map((r) => [r.id, r]));
      const updates: Array<{
        chapterId: string;
        paragraphId: string;
        paragraphLabel: string;
        sentenceId: string;
        originalLineNumber: number;
        originalText: string;
        reading: string;
      }> = [];

      for (const task of slice) {
        const r = resultMap.get(task.sentence.id);
        if (!r || !r.reading) continue;
        const saved = await saveSingleSentenceToDisk(
          chapter,
          task.sentence.id,
          r.reading,
          "generated",
          true,
          r.note
        );
        if (saved) {
          chapter = saved.chapter;
          updates.push({
            chapterId: chapter.id,
            paragraphId: task.paragraphId,
            paragraphLabel: saved.paragraphLabel,
            sentenceId: task.sentence.id,
            originalLineNumber: saved.sentence.originalLineNumber,
            originalText: saved.sentence.originalText,
            reading: saved.sentence.reading,
          });
        }
      }

      if (updates.length === 0) {
        res.json({
          done: false,
          retryable: true,
          waitSeconds: 4,
          message: "応答の再取得を行っています…",
          savedCount: 0,
          remainingInScope: pending.length,
          updates: [],
        });
        return;
      }

      const remainingInScope = Math.max(0, pending.length - updates.length);
      res.json({
        done: remainingInScope === 0,
        retryable: false,
        savedCount: updates.length,
        remainingInScope,
        updates,
      });
    } catch (error) {
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : "LLMひらがな生成中にエラーが発生しました。",
      });
    }
  });

  /**
   * Server-Sent Events (SSE) batch processor using Gemini 4 Hydrogen.
   * Writes each completed sentence immediately to disk (`workspace_data/files/...`
   * and `progress_log.jsonl`) one sentence at a time so progress survives interruptions.
   */
  app.post("/api/batch/run", async (req, res) => {
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    let aborted = false;
    res.on("close", () => {
      if (!res.writableEnded) {
        aborted = true;
      }
    });

    const keepAliveTimer = setInterval(() => {
      if (!aborted && !res.writableEnded) {
        res.write(": ping\n\n");
      }
    }, 8000);

    const sendEvent = (event: string, data: unknown) => {
      if (aborted || res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const {
        scope = "interval",
        chapterId,
        intervalIndex,
        mode = "generate",
      } = req.body as {
        scope?: "interval" | "chapter" | "corpus";
        chapterId?: string;
        intervalIndex?: 1 | 2 | 3;
        mode?: "generate" | "verify";
      };

      const workspace = await loadWorkspaceFromDisk();
      if (!workspace) {
        sendEvent("error", { error: "サーバー上にZIPワークスペースがありません。" });
        res.end();
        return;
      }

      const glossary = await loadGlossaryFromDisk();
      const chapterMap = new Map(workspace.chapters.map((c) => [c.id, c]));

      interface TargetTask {
        chapterId: string;
        paragraphId: string;
        paragraphIndex: number;
        intervalIndex: 1 | 2 | 3;
        sentence: SentencePair;
      }

      const tasks: TargetTask[] = [];
      const targetChapters =
        scope === "corpus"
          ? workspace.chapters
          : workspace.chapters.filter((c) => c.id === chapterId);

      for (const ch of targetChapters) {
        for (const p of ch.paragraphs) {
          if (scope === "interval" && intervalIndex && p.intervalIndex !== intervalIndex) {
            continue;
          }
          for (const s of p.sentences) {
            if (mode === "verify") {
              tasks.push({
                chapterId: ch.id,
                paragraphId: p.id,
                paragraphIndex: p.index,
                intervalIndex: p.intervalIndex,
                sentence: s,
              });
            } else {
              const issues = validateSentence(ch.id, p.index, s, glossary);
              const needsWork =
                !s.reading.trim() ||
                issues.some((i) => i.type !== "missing_reading");
              if (needsWork) {
                tasks.push({
                  chapterId: ch.id,
                  paragraphId: p.id,
                  paragraphIndex: p.index,
                  intervalIndex: p.intervalIndex,
                  sentence: s,
                });
              }
            }
          }
        }
      }

      sendEvent("start", {
        total: tasks.length,
        scope,
        mode,
        model: MODEL_NAME,
      });

      if (tasks.length === 0) {
        sendEvent("done", { processed: 0, total: 0, aborted: false });
        res.end();
        return;
      }

      const microBatchSize = 20;
      let processed = 0;

      for (let i = 0; i < tasks.length; i += microBatchSize) {
        if (aborted) break;

        const slice = tasks.slice(i, i + microBatchSize);
        const firstTask = slice[0];
        const firstChapter = chapterMap.get(firstTask.chapterId);
        sendEvent("status", {
          message: `${firstChapter ? `${firstChapter.volumeLabel} ${firstChapter.chapterLabel} ` : ""}${i + 1}〜${Math.min(tasks.length, i + slice.length)}文目を Gemini 4 Hydrogen で変換中…`,
        });

        const results = await generateReadingsWithRetry(
          slice.map((t) => ({
            id: t.sentence.id,
            original: t.sentence.originalText,
            ...(t.sentence.reading.trim()
              ? { existingReading: t.sentence.reading.trim() }
              : {}),
          })),
          glossary.map((g) => ({ term: g.term, reading: g.reading })),
          mode,
          (retryMsg) => sendEvent("status", { message: retryMsg })
        );

        const resultMap = new Map(results.map((r) => [r.id, r]));

        // Save each returned sentence individually to disk 1-by-1
        for (const task of slice) {
          if (aborted) break;
          const r = resultMap.get(task.sentence.id);
          if (!r || !r.reading) continue;

          const currentChapter = chapterMap.get(task.chapterId);
          if (!currentChapter) continue;

          const saved = await saveSingleSentenceToDisk(
            currentChapter,
            task.sentence.id,
            r.reading,
            "generated",
            true,
            r.note
          );

          if (saved) {
            chapterMap.set(task.chapterId, saved.chapter);
            processed += 1;
            sendEvent("sentence", {
              index: processed,
              total: tasks.length,
              chapterId: saved.chapter.id,
              paragraphId: task.paragraphId,
              paragraphLabel: saved.paragraphLabel,
              sentenceId: task.sentence.id,
              originalLineNumber: saved.sentence.originalLineNumber,
              originalText: saved.sentence.originalText,
              reading: saved.sentence.reading,
              note: saved.sentence.note,
              savedFilePath: `workspace_data/files/${saved.chapter.path}`,
              unifiedProgress: formatUnifiedProgress(
                saved.chapter,
                task.intervalIndex
              ),
            });
          }
        }
      }

      // Update workspace timestamp in meta.json
      try {
        const metaRaw = await fs.readFile(META_FILE, "utf-8");
        const meta = JSON.parse(metaRaw) as StoredMeta;
        meta.updatedAt = new Date().toISOString();
        await saveMetaToDisk(meta);
      } catch {
        // ignore
      }

      sendEvent("done", {
        processed,
        total: tasks.length,
        aborted,
      });
      clearInterval(keepAliveTimer);
      res.end();
    } catch (error) {
      clearInterval(keepAliveTimer);
      sendEvent("error", {
        error:
          error instanceof Error
            ? error.message
            : "バッチ処理中にエラーが発生しました。",
      });
      res.end();
    }
  });

  if (process.env.NODE_ENV === "production") {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("/{*splat}", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
