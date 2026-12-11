export type ReadingSource = "empty" | "inherited" | "generated" | "edited";

export type ValidationIssueType =
  | "missing_reading"
  | "non_hiragana_char"
  | "glossary_mismatch"
  | "quote_mismatch";

export interface ValidationIssue {
  id: string;
  chapterId: string;
  paragraphIndex: number; // 1-based p001..
  sentenceId: string;
  type: ValidationIssueType;
  message: string;
  badChars?: string[];
  suggestedReading?: string;
  glossaryTerm?: string;
  expectedTermReading?: string;
}

export interface SentencePair {
  id: string;
  indexInParagraph: number; // 1-based
  originalLineNumber: number; // Line number in the original text BEFORE inserting ひらがな：
  originalText: string;
  reading: string;
  source: ReadingSource;
  verified: boolean;
  isQuote: boolean;
  blankBefore?: boolean;
  note?: string;
}

export interface ParagraphBlock {
  id: string;
  index: number; // 1-based (p001, p002, ...)
  label: string; // e.g. "p001"
  headingLine?: string; // e.g. "## ch01-p001"
  startLine: number; // Original line number before ひらがな： insertion
  endLine: number;
  intervalIndex: 1 | 2 | 3; // 3-split interval (1/3, 2/3, 3/3)
  sentences: SentencePair[];
  confirmed: boolean;
}

export interface IntervalRange {
  intervalIndex: 1 | 2 | 3;
  startParagraph: number;
  endParagraph: number;
  paragraphCount: number;
  startLine: number;
  endLine: number;
}

export interface ChapterFile {
  id: string; // normalized path
  path: string; // original path inside ZIP
  fileName: string;
  volumeNumber: number | null;
  chapterNumber: number | null;
  volumeLabel: string; // e.g. "第1巻" or "vol01"
  chapterLabel: string; // e.g. "CH01"
  originalLineCount: number; // Total lines before ひらがな： insertion
  headerLines: string[]; // Leading lines before p001 (e.g., title/heading lines)
  paragraphs: ParagraphBlock[];
  intervals: [IntervalRange, IntervalRange, IntervalRange];
  rawOriginalText: string; // Stored for exact diff/line inspection
  isTextTarget: boolean; // True if included as a chapter target
}

export interface ExtraZipEntry {
  path: string;
  contentBase64: string;
}

export interface GlossaryEntry {
  id: string;
  term: string;
  reading: string;
  category: string;
  notes?: string;
}

export interface ZipIntegrityReport {
  checkedAt: string;
  ok: boolean;
  totalEntries: number;
  targetChapters: number;
  nonTargetEntries: number;
  totalSentences: number;
  completedSentences: number;
  verifiedSentences: number;
  issueCount: number;
  byteSize: number;
  errors: string[];
}

export interface CorpusWorkspace {
  id: string;
  zipFileName: string;
  uploadedAt: string;
  updatedAt: string;
  chapters: ChapterFile[];
  extraEntries: ExtraZipEntry[];
  lastIntegrityReport?: ZipIntegrityReport;
}

export type WorkspaceTab = "workspace" | "progress" | "glossary" | "report";
