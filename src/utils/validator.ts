import {
  ChapterFile,
  GlossaryEntry,
  SentencePair,
  ValidationIssue,
} from "../types/corpus";

// Matches Kanji, Katakana (fullwidth & halfwidth), ASCII letters, and digits
const NON_HIRAGANA_REGEX =
  /[\u4E00-\u9FFF々〆ヵヶ\u30A1-\u30F6\uFF66-\uFF9FA-Za-z0-9０-９]/g;

export function findNonHiraganaChars(reading: string): string[] {
  const matches = reading.match(NON_HIRAGANA_REGEX);
  if (!matches) return [];
  return Array.from(new Set(matches));
}

export function validateSentence(
  chapterId: string,
  paragraphIndex: number,
  sentence: SentencePair,
  glossary: GlossaryEntry[]
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const reading = sentence.reading.trim();

  if (!reading) {
    issues.push({
      id: `${sentence.id}::missing`,
      chapterId,
      paragraphIndex,
      sentenceId: sentence.id,
      type: "missing_reading",
      message: "ひらがな読みが未入力です",
    });
    return issues;
  }

  const badChars = findNonHiraganaChars(reading);
  if (badChars.length > 0) {
    issues.push({
      id: `${sentence.id}::chars`,
      chapterId,
      paragraphIndex,
      sentenceId: sentence.id,
      type: "non_hiragana_char",
      message: `ひらがな以外の文字が混入しています (${badChars.join(" ")})`,
      badChars,
    });
  }

  // Check quote preservation
  const origStartsQuote =
    sentence.originalText.startsWith("「") ||
    sentence.originalText.startsWith("『");
  const origEndsQuote =
    sentence.originalText.endsWith("」") ||
    sentence.originalText.endsWith("』");

  if (
    (origStartsQuote &&
      !reading.startsWith("「") &&
      !reading.startsWith("『")) ||
    (origEndsQuote && !reading.endsWith("」") && !reading.endsWith("』"))
  ) {
    issues.push({
      id: `${sentence.id}::quote`,
      chapterId,
      paragraphIndex,
      sentenceId: sentence.id,
      type: "quote_mismatch",
      message: "原文の引用符（「」『』）が読み欄に維持されていません",
    });
  }

  // Check glossary terminology consistency
  for (const entry of glossary) {
    if (!entry.term || !entry.reading) continue;
    if (
      sentence.originalText.includes(entry.term) &&
      !reading.includes(entry.reading)
    ) {
      issues.push({
        id: `${sentence.id}::glossary::${entry.id}`,
        chapterId,
        paragraphIndex,
        sentenceId: sentence.id,
        type: "glossary_mismatch",
        message: `用語「${entry.term}」の統一読み「${entry.reading}」が見つかりません`,
        glossaryTerm: entry.term,
        expectedTermReading: entry.reading,
      });
    }
  }

  return issues;
}

export function validateChapter(
  chapter: ChapterFile,
  glossary: GlossaryEntry[]
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const p of chapter.paragraphs) {
    for (const s of p.sentences) {
      issues.push(...validateSentence(chapter.id, p.index, s, glossary));
    }
  }
  return issues;
}

/**
 * Formats the unified progress label:
 * 「巻／CH／原文行／区間内の段落数」
 */
export function formatUnifiedProgress(
  chapter: ChapterFile,
  intervalIndex: 1 | 2 | 3
): string {
  const interval = chapter.intervals[intervalIndex - 1];
  const paras = chapter.paragraphs.filter(
    (p) => p.intervalIndex === intervalIndex
  );
  const completedCount = paras.filter(
    (p) =>
      p.sentences.length > 0 &&
      p.sentences.every((s) => s.reading.trim().length > 0)
  ).length;

  const lineRange =
    interval.paragraphCount > 0
      ? `原文${interval.startLine}〜${interval.endLine}行`
      : "原文0行";

  return `${chapter.volumeLabel} ／ ${chapter.chapterLabel} ／ ${lineRange} ／ 第${intervalIndex}区間 ${completedCount}/${interval.paragraphCount}段落`;
}

export function getChapterStats(chapter: ChapterFile) {
  let totalSentences = 0;
  let completedSentences = 0;
  let verifiedSentences = 0;
  let completedParagraphs = 0;

  for (const p of chapter.paragraphs) {
    totalSentences += p.sentences.length;
    const pCompleted = p.sentences.filter((s) => s.reading.trim().length > 0);
    completedSentences += pCompleted.length;
    verifiedSentences += p.sentences.filter((s) => s.verified).length;
    if (p.sentences.length > 0 && pCompleted.length === p.sentences.length) {
      completedParagraphs += 1;
    }
  }

  return {
    totalSentences,
    completedSentences,
    verifiedSentences,
    totalParagraphs: chapter.paragraphs.length,
    completedParagraphs,
  };
}
