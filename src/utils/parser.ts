import {
  ChapterFile,
  IntervalRange,
  ParagraphBlock,
  SentencePair,
} from "../types/corpus";

const READING_LINE_REGEX = /^ひらがな[：:]\s*(.*)$/;
const MARKDOWN_PARA_MARKER_REGEX = /^##\s+(?:ch\d+[-_])?(p\d{2,4})\b(.*)$/i;

export function extractVolumeAndChapter(filePath: string): {
  volumeNumber: number | null;
  chapterNumber: number | null;
  volumeLabel: string;
  chapterLabel: string;
} {
  const normalized = filePath.replace(/\\/g, "/");

  const volMatch =
    normalized.match(/vol[_\-\s]?(\d+)/i) ||
    normalized.match(/第(\d+)巻/) ||
    normalized.match(/(?:^|\/)v(\d+)(?:\/|_|-|c)/i) ||
    normalized.match(/(?:^|\/)(\d{1,2})\/[^/]+$/);

  const chMatch =
    normalized.match(/ch[_\-\s]?(\d+)/i) ||
    normalized.match(/第(\d+)章/) ||
    normalized.match(/c(\d+)(?:\.|_|-|$)/i) ||
    normalized.match(/(?:^|\/)\d{1,2}[_\-](\d{1,3})\./);

  const volumeNumber = volMatch ? parseInt(volMatch[1], 10) : null;
  const chapterNumber = chMatch ? parseInt(chMatch[1], 10) : null;

  const volumeLabel =
    volumeNumber !== null ? `第${volumeNumber}巻` : "その他";
  const chapterLabel =
    chapterNumber !== null
      ? `CH${String(chapterNumber).padStart(2, "0")}`
      : normalized.split("/").pop()?.replace(/\.[^.]+$/, "") || normalized;

  return {
    volumeNumber,
    chapterNumber,
    volumeLabel,
    chapterLabel,
  };
}

export function isTextTargetPath(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  if (
    lower.includes("__macosx/") ||
    lower.split("/").some((p) => p.startsWith("."))
  ) {
    return false;
  }
  return (
    lower.endsWith(".txt") || lower.endsWith(".md") || lower.endsWith(".text")
  );
}

export function selectTargetPaths(allPaths: string[]): Set<string> {
  const textPaths = allPaths.filter(isTextTargetPath);
  const llmPaths = textPaths.filter((p) => /_llm\.(md|txt)$/i.test(p));
  if (llmPaths.length > 0) {
    return new Set(llmPaths);
  }
  return new Set(textPaths);
}

interface RawSourceLine {
  originalLineNumber: number;
  text: string;
  inheritedReading: string | null;
  blankBefore?: boolean;
}

function parseRawLinesPreservingOriginals(rawText: string): {
  rawLines: RawSourceLine[];
  originalLineCount: number;
} {
  const normalized = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const allLines = normalized.split("\n");

  const rawLines: RawSourceLine[] = [];
  let originalLineNumber = 0;

  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i];
    const trimmed = line.trim();
    const readingMatch = trimmed.match(READING_LINE_REGEX);

    if (readingMatch && rawLines.length > 0) {
      const prev = rawLines[rawLines.length - 1];
      if (prev.text.trim().length > 0 && prev.inheritedReading === null) {
        prev.inheritedReading = readingMatch[1].trim();
        continue;
      }
    }

    originalLineNumber += 1;
    rawLines.push({
      originalLineNumber,
      text: line,
      inheritedReading: null,
    });
  }

  return {
    rawLines,
    originalLineCount: originalLineNumber,
  };
}

export function splitLineIntoSentences(text: string): Array<{
  text: string;
  isQuote: boolean;
}> {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const results: Array<{ text: string; isQuote: boolean }> = [];
  let current = "";
  let quoteDepth = 0;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    current += ch;

    if (ch === "「" || ch === "『") {
      quoteDepth += 1;
    } else if (ch === "」" || ch === "』") {
      quoteDepth = Math.max(0, quoteDepth - 1);
      if (
        quoteDepth === 0 &&
        current.length > 1 &&
        /[。！？]$/.test(current.slice(0, -1))
      ) {
        results.push({
          text: current.trim(),
          isQuote:
            current.trim().startsWith("「") || current.trim().startsWith("『"),
        });
        current = "";
        continue;
      }
    }

    if (ch === "。" || ch === "！" || ch === "？") {
      const next = trimmed[i + 1];
      if (next === "」" || next === "』" || next === "）" || next === "”") {
        continue;
      }
      const trimmedSeg = current.trim();
      if (trimmedSeg) {
        results.push({
          text: trimmedSeg,
          isQuote:
            quoteDepth > 0 ||
            trimmedSeg.startsWith("「") ||
            trimmedSeg.startsWith("『"),
        });
      }
      current = "";
    }
  }

  if (current.trim().length > 0) {
    const seg = current.trim();
    results.push({
      text: seg,
      isQuote:
        quoteDepth > 0 || seg.startsWith("「") || seg.startsWith("『"),
    });
  }

  return results;
}

export function computeThreeSplitSizes(
  totalParagraphs: number
): [number, number, number] {
  if (totalParagraphs <= 0) return [0, 0, 0];
  if (totalParagraphs === 1) return [1, 0, 0];
  if (totalParagraphs === 2) return [1, 1, 0];

  const rem = totalParagraphs % 3;
  if (rem === 0) {
    const k = totalParagraphs / 3;
    return [k, k, k];
  }
  if (rem === 1) {
    const k = Math.floor(totalParagraphs / 3);
    return [k, k, totalParagraphs - 2 * k];
  }
  if (totalParagraphs >= 30 && rem === 2) {
    const k = Math.ceil(totalParagraphs / 3);
    return [k, totalParagraphs - 2 * k, k];
  }
  const k = Math.ceil(totalParagraphs / 3);
  return [k, k, totalParagraphs - 2 * k];
}

function isLikelyHeadingLine(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  if (/^(第[一二三四五六七八九十百0-9]+[巻章]|CH\s*\d+|#+\s+)/i.test(t)) {
    return true;
  }
  if (t.length <= 36 && !/[。！？「」]/.test(t)) {
    return true;
  }
  return false;
}

interface ParsedParagraphGroup {
  label?: string;
  headingLine?: string;
  lines: RawSourceLine[];
}

export function parseChapterFile(filePath: string, rawText: string): ChapterFile {
  const { volumeNumber, chapterNumber, volumeLabel, chapterLabel } =
    extractVolumeAndChapter(filePath);

  const { rawLines, originalLineCount } =
    parseRawLinesPreservingOriginals(rawText);

  const headerLines: string[] = [];
  const rawParagraphGroups: ParsedParagraphGroup[] = [];

  // Check if the file uses explicit `## chXX-pYYY` Markdown paragraph markers
  const firstMarkerIdx = rawLines.findIndex((l) =>
    MARKDOWN_PARA_MARKER_REGEX.test(l.text.trim())
  );

  if (firstMarkerIdx !== -1) {
    for (let h = 0; h < firstMarkerIdx; h++) {
      headerLines.push(rawLines[h].text);
    }

    let currentGroup: ParsedParagraphGroup | null = null;
    let sawBlankSinceLastContent = false;

    for (let i = firstMarkerIdx; i < rawLines.length; i++) {
      const line = rawLines[i];
      const trimmed = line.text.trim();
      const markerMatch = trimmed.match(MARKDOWN_PARA_MARKER_REGEX);

      if (markerMatch) {
        if (currentGroup) {
          rawParagraphGroups.push(currentGroup);
        }
        currentGroup = {
          label: markerMatch[1].toLowerCase(),
          headingLine: trimmed,
          lines: [],
        };
        sawBlankSinceLastContent = false;
        continue;
      }

      if (trimmed === "") {
        sawBlankSinceLastContent = true;
        continue;
      }

      if (currentGroup) {
        currentGroup.lines.push({
          ...line,
          blankBefore:
            currentGroup.lines.length > 0 && sawBlankSinceLastContent,
        });
        sawBlankSinceLastContent = false;
      }
    }

    if (currentGroup) {
      rawParagraphGroups.push(currentGroup);
    }
  } else {
    // Fallback: blank-line separated paragraphs
    let bodyStartIdx = 0;

    if (rawLines.length > 3) {
      let firstBlankIdx = -1;
      for (let i = 0; i < Math.min(6, rawLines.length); i++) {
        if (rawLines[i].text.trim() === "") {
          firstBlankIdx = i;
          break;
        }
      }
      if (firstBlankIdx > 0) {
        const candidateHeader = rawLines.slice(0, firstBlankIdx);
        if (candidateHeader.every((l) => isLikelyHeadingLine(l.text))) {
          let idx = firstBlankIdx;
          while (idx < rawLines.length && rawLines[idx].text.trim() === "") {
            idx++;
          }
          if (idx < rawLines.length) {
            for (let h = 0; h < idx; h++) {
              headerLines.push(rawLines[h].text);
            }
            bodyStartIdx = idx;
          }
        }
      }
    }

    let currentLines: RawSourceLine[] = [];
    for (let i = bodyStartIdx; i < rawLines.length; i++) {
      const line = rawLines[i];
      const trimmed = line.text.trim();

      if (trimmed === "") {
        if (currentLines.length > 0) {
          rawParagraphGroups.push({ lines: currentLines });
          currentLines = [];
        }
        continue;
      }

      const explicitMarker = trimmed.match(
        /^[\[【]?(p\d{2,4})[\]】]?[：:\s]+(.*)$/i
      );
      if (explicitMarker) {
        if (currentLines.length > 0) {
          rawParagraphGroups.push({ lines: currentLines });
          currentLines = [];
        }
        currentLines.push({
          ...line,
          text: explicitMarker[2],
        });
        continue;
      }

      currentLines.push(line);
    }
    if (currentLines.length > 0) {
      rawParagraphGroups.push({ lines: currentLines });
    }
  }

  const totalParagraphs = rawParagraphGroups.length;
  const [s1, s2] = computeThreeSplitSizes(totalParagraphs);

  const paragraphs: ParagraphBlock[] = rawParagraphGroups.map((group, idx) => {
    const pIndex = idx + 1;
    const pLabel = group.label || `p${String(pIndex).padStart(3, "0")}`;

    let intervalIndex: 1 | 2 | 3 = 3;
    if (pIndex <= s1) intervalIndex = 1;
    else if (pIndex <= s1 + s2) intervalIndex = 2;

    const sentences: SentencePair[] = [];
    let sentenceCounter = 0;

    for (const srcLine of group.lines) {
      const splitParts = splitLineIntoSentences(srcLine.text);
      if (splitParts.length === 1) {
        sentenceCounter += 1;
        const reading = srcLine.inheritedReading ?? "";
        sentences.push({
          id: `${filePath}::${pLabel}::s${String(sentenceCounter).padStart(
            3,
            "0"
          )}`,
          indexInParagraph: sentenceCounter,
          originalLineNumber: srcLine.originalLineNumber,
          originalText: splitParts[0].text,
          reading,
          source: reading ? "inherited" : "empty",
          verified: Boolean(reading),
          isQuote: splitParts[0].isQuote,
          blankBefore: srcLine.blankBefore,
        });
      } else {
        const readingParts = srcLine.inheritedReading
          ? splitLineIntoSentences(srcLine.inheritedReading)
          : [];

        splitParts.forEach((part, partIdx) => {
          sentenceCounter += 1;
          const matchedReading =
            readingParts.length === splitParts.length
              ? readingParts[partIdx].text
              : partIdx === 0 &&
                  srcLine.inheritedReading &&
                  readingParts.length <= 1
                ? srcLine.inheritedReading
                : "";

          sentences.push({
            id: `${filePath}::${pLabel}::s${String(sentenceCounter).padStart(
              3,
              "0"
            )}`,
            indexInParagraph: sentenceCounter,
            originalLineNumber: srcLine.originalLineNumber,
            originalText: part.text,
            reading: matchedReading,
            source: matchedReading ? "inherited" : "empty",
            verified: Boolean(matchedReading),
            isQuote: part.isQuote,
            blankBefore: partIdx === 0 ? srcLine.blankBefore : false,
          });
        });
      }
    }

    const startLine = group.lines[0]?.originalLineNumber ?? 1;
    const endLine =
      group.lines[group.lines.length - 1]?.originalLineNumber ?? startLine;
    const allHaveReading =
      sentences.length > 0 && sentences.every((s) => s.reading.trim().length > 0);

    return {
      id: `${filePath}::${pLabel}`,
      index: pIndex,
      label: pLabel,
      headingLine: group.headingLine,
      startLine,
      endLine,
      intervalIndex,
      sentences,
      confirmed: allHaveReading,
    };
  });

  const buildIntervalRange = (intervalIndex: 1 | 2 | 3): IntervalRange => {
    const inInterval = paragraphs.filter(
      (p) => p.intervalIndex === intervalIndex
    );
    if (inInterval.length === 0) {
      return {
        intervalIndex,
        startParagraph: 0,
        endParagraph: 0,
        paragraphCount: 0,
        startLine: 0,
        endLine: 0,
      };
    }
    return {
      intervalIndex,
      startParagraph: inInterval[0].index,
      endParagraph: inInterval[inInterval.length - 1].index,
      paragraphCount: inInterval.length,
      startLine: inInterval[0].startLine,
      endLine: inInterval[inInterval.length - 1].endLine,
    };
  };

  const intervals: [IntervalRange, IntervalRange, IntervalRange] = [
    buildIntervalRange(1),
    buildIntervalRange(2),
    buildIntervalRange(3),
  ];

  const fileName = filePath.split("/").pop() || filePath;

  return {
    id: filePath,
    path: filePath,
    fileName,
    volumeNumber,
    chapterNumber,
    volumeLabel,
    chapterLabel,
    originalLineCount,
    headerLines,
    paragraphs,
    intervals,
    rawOriginalText: rawText,
    isTextTarget: true,
  };
}

export function serializeChapterToText(chapter: ChapterFile): string {
  const lines: string[] = [];

  for (const hLine of chapter.headerLines) {
    lines.push(hLine);
  }

  chapter.paragraphs.forEach((para, idx) => {
    if (para.headingLine) {
      if (idx > 0) lines.push("");
      lines.push(para.headingLine);
      lines.push("");
    }

    for (const s of para.sentences) {
      if (s.blankBefore) {
        lines.push("");
      }
      lines.push(s.originalText);
      if (s.reading.trim().length > 0) {
        lines.push(`ひらがな：${s.reading.trim()}`);
      }
    }

    if (!para.headingLine && idx < chapter.paragraphs.length - 1) {
      lines.push("");
    }
  });

  return lines.join("\n") + "\n";
}

export function sortChapters(chapters: ChapterFile[]): ChapterFile[] {
  return [...chapters].sort((a, b) => {
    const va = a.volumeNumber ?? 9999;
    const vb = b.volumeNumber ?? 9999;
    if (va !== vb) return va - vb;
    const ca = a.chapterNumber ?? 9999;
    const cb = b.chapterNumber ?? 9999;
    if (ca !== cb) return ca - cb;
    return a.path.localeCompare(b.path, "ja");
  });
}
