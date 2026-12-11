import JSZip from "jszip";
import {
  ChapterFile,
  CorpusWorkspace,
  ExtraZipEntry,
  GlossaryEntry,
  ZipIntegrityReport,
} from "../types/corpus";
import {
  parseChapterFile,
  selectTargetPaths,
  serializeChapterToText,
  sortChapters,
} from "./parser";
import { getChapterStats, validateChapter } from "./validator";

export async function parseZipArchive(file: File | Blob, fileName: string): Promise<CorpusWorkspace> {
  const zip = await JSZip.loadAsync(file);
  const chapters: ChapterFile[] = [];
  const extraEntries: ExtraZipEntry[] = [];

  const entries = Object.values(zip.files).filter((entry) => !entry.dir);
  const targetPathSet = selectTargetPaths(entries.map((e) => e.name));

  for (const entry of entries) {
    if (targetPathSet.has(entry.name)) {
      const content = await entry.async("string");
      chapters.push(parseChapterFile(entry.name, content));
    } else if (!entry.name.toLowerCase().includes("__macosx/")) {
      const contentBase64 = await entry.async("base64");
      extraEntries.push({
        path: entry.name,
        contentBase64,
      });
    }
  }

  const sorted = sortChapters(chapters);
  const now = new Date().toISOString();

  return {
    id: `corpus-${Date.now()}`,
    zipFileName: fileName,
    uploadedAt: now,
    updatedAt: now,
    chapters: sorted,
    extraEntries,
  };
}

export async function buildAndVerifyZip(
  workspace: CorpusWorkspace,
  glossary: GlossaryEntry[]
): Promise<{ blob: Blob; report: ZipIntegrityReport }> {
  const outZip = new JSZip();
  const errors: string[] = [];

  for (const chapter of workspace.chapters) {
    const text = serializeChapterToText(chapter);
    outZip.file(chapter.path, text);
  }

  for (const extra of workspace.extraEntries) {
    outZip.file(extra.path, extra.contentBase64, { base64: true });
  }

  const blob = await outZip.generateAsync({
    type: "blob",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  // Round-trip ZIP integrity verification
  let verifiedEntryCount = 0;
  try {
    const checkZip = await JSZip.loadAsync(blob);
    const checkEntries = Object.values(checkZip.files).filter((e) => !e.dir);
    verifiedEntryCount = checkEntries.length;

    const expectedTotal =
      workspace.chapters.length + workspace.extraEntries.length;
    if (verifiedEntryCount !== expectedTotal) {
      errors.push(
        `エントリ数不一致: 期待=${expectedTotal}件 / 実際=${verifiedEntryCount}件`
      );
    }

    for (const chapter of workspace.chapters) {
      const entry = checkZip.file(chapter.path);
      if (!entry) {
        errors.push(`ZIP内にファイルが見つかりません: ${chapter.path}`);
        continue;
      }
      const roundTripText = await entry.async("string");
      const reparsed = parseChapterFile(chapter.path, roundTripText);
      const origStats = getChapterStats(chapter);
      const rtStats = getChapterStats(reparsed);
      if (origStats.totalSentences !== rtStats.totalSentences) {
        errors.push(
          `${chapter.path}: 再読込時の文数不一致 (${origStats.totalSentences} vs ${rtStats.totalSentences})`
        );
      }
    }
  } catch (err) {
    errors.push(
      err instanceof Error ? `ZIP再読込失敗: ${err.message}` : "ZIP検証に失敗しました"
    );
  }

  let totalSentences = 0;
  let completedSentences = 0;
  let verifiedSentences = 0;
  let issueCount = 0;

  for (const ch of workspace.chapters) {
    const stats = getChapterStats(ch);
    totalSentences += stats.totalSentences;
    completedSentences += stats.completedSentences;
    verifiedSentences += stats.verifiedSentences;
    const issues = validateChapter(ch, glossary);
    issueCount += issues.filter((i) => i.type !== "missing_reading").length;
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
    byteSize: blob.size,
    errors,
  };

  return { blob, report };
}

/**
 * Generates a real .zip archive in memory so users can immediately test the full
 * multi-volume / 3-split workflow, inherited reading preservation, and glossary checks.
 */
export async function createSampleCorpusZipFile(): Promise<File> {
  const zip = new JSZip();

  // Build vol01/ch01 with 38 paragraphs (including pre-annotated p026-p028)
  const ch01Paragraphs: string[] = [
    "ある春の朝、私は砂地の斜面に穿たれた小さな縦穴を見つけた。入口の周囲には掘り出された細かい砂粒が輪を描いている。",
    "「これこそ私が長年追い求めていた狩人蜂の巣穴に違いない。」私は思わず声を上げ、拡大鏡をポケットから取り出した。「静かに待てば、やがて主人が姿を現すはずだ。」",
    "正午を過ぎたころ、太陽の熱が白砂を灼き始めると、細い腰を持った狩人が獲物を抱えて戻ってきた。",
    "巣房の奥では、すでに産み付けられた卵が静かな暗闇の中で孵化のときを待っている。",
    "私は鉛筆を走らせ、観察の時刻と気温を手帳の余白に書き留めた。",
  ];

  // Expand ch01 to 38 paragraphs with realistic literary entomology content
  for (let p = 6; p <= 38; p++) {
    if (p === 26) {
      ch01Paragraphs.push(
        "蜂は巣穴の入口に獲物を置くと、まず内部の安全を確かめるために頭から潜り込んだ。\nひらがな：はちはすあなのいりぐちにえものをおくと、まずないぶのあんぜんをたしかめるためにあたまからもぐりこんだ。\n数秒後、蜂は再び外へ顔を出し、触角を忙しく動かした。\nひらがな：すうびょうご、はちはふたたびそとへかおをだし、しょっかくをいそがしくうごかした。"
      );
    } else if (p === 27) {
      ch01Paragraphs.push(
        "「見事な手際だ。一分の隙もない動作ではないか。」\nひらがな：「みごとなてぎわだ。いちぶんのすきもないどうさではないか。」"
      );
    } else if (p === 28) {
      ch01Paragraphs.push(
        "獲物であるキリギリスは完全に麻痺しており、触肢のわずかな震えだけが生の証を伝えていた。\nひらがな：えものであるきりぎりすはかんぜんにまひしており、しょくしのわずかなふるえだけがせいのあかしをつたえていた。"
      );
    } else {
      ch01Paragraphs.push(
        `第${p}段落の観察記録として、私は巣室の構造と産卵管の動き、さらに周辺の砂粒の配列を丁寧に記述した。太陽が傾くにつれて斜面の影が伸び、蜂の往来は一層慌ただしさを増していく。`
      );
    }
  }

  const ch01Header = [
    "第一巻 第一章 聖なる甲虫と狩人蜂の序章",
    "観察ノート・南仏セリニャンの丘にて",
    "",
    "",
    "",
  ];
  zip.file("vol01/ch01.txt", [...ch01Header, ch01Paragraphs.join("\n\n")].join("\n"));

  const sampleChapters: Array<{ path: string; title: string; paraCount: number; bodySeeds: string[] }> = [
    {
      path: "vol01/ch02.txt",
      title: "第一巻 第二章 砂地の狩人",
      paraCount: 19,
      bodySeeds: [
        "スフェックスの雌は硬い土を避け、日当たりのよい砂岩の麓に巣室を掘る。",
        "「なんと清潔好きな生き物だろう。」彼女たちは巣穴の塵ひとつ残さず外へ運び出す。",
      ],
    },
    {
      path: "vol01/ch03.txt",
      title: "第一巻 第三章 獲物の運搬と本能",
      paraCount: 22,
      bodySeeds: [
        "獲物を運ぶ途中、蜂は必ず入口の手前で足を止め、巣房の内部を下見する。",
        "その間に私が獲物を少しだけ引き離しておくと、彼女は同じ手順を最初から繰り返した。",
      ],
    },
    {
      path: "vol01/ch04.txt",
      title: "第一巻 第四章 巣房の建築術",
      paraCount: 22,
      bodySeeds: [
        "巣房の壁面は唾液で固められ、湿気や崩落から幼虫を守る滑らかな曲面を描いている。",
        "「まるで熟練の左官が鏝で仕上げた漆喰の壁のようだ。」私はその精巧さに息を呑んだ。",
      ],
    },
    {
      path: "vol01/ch07.txt",
      title: "第一巻 第七章 毒針と神経節の謎",
      paraCount: 12,
      bodySeeds: [
        "毒嚢から送り込まれた微量の毒液は、獲物の胸部にある神経節を正確に射抜く。",
        "腹部が規則正しく脈打つ様子を観察すると、生命の火は消えていないことがわかる。",
      ],
    },
    {
      path: "vol01/ch09.txt",
      title: "第一巻 第九章 直翅目と双翅目の比較",
      paraCount: 28,
      bodySeeds: [
        "ルペルティエ・ド・サン＝ファルジョーの記述を紐解きながら、私はローヌ川流域で採集した標本を並べた。",
        "ポリステス・ガリカは直翅目ではなく双翅目の昆虫にも鋭い関心を示すことがある。",
      ],
    },
    {
      path: "vol01/ch10.txt",
      title: "第一巻 第十章 モン・ヴァントゥーへの登攀",
      paraCount: 22,
      bodySeeds: [
        "「ぺかいれ！」と地元の案内人が叫び、モン・ヴァントゥーの急斜面を指さした。",
        "跗節の先端や眼状斑の模様まで、高山の昆虫たちは平野の種とは異なる装いを見せている。",
      ],
    },
    {
      path: "vol01/ch11.txt",
      title: "第一巻 第十一章 1878年8月8日の実験",
      paraCount: 32,
      bodySeeds: [
        "1878年8月8日、息子のエミールとともにプラタナスの木陰で私は実験台を整えた。",
        "ミストラルの強い風が吹く午後でも、スフェックスは触角と触肢を器用に使いこなす。",
      ],
    },
    {
      path: "vol01/ch12.txt",
      title: "第一巻 第十二章 カマキリとフィランテス",
      paraCount: 20,
      bodySeeds: [
        "フィランテスは蜜蜂を捕らえると、まずその蜜胃から甘い蜜を吸い取る。",
        "草の陰ではカマキリが前脚を折り畳み、次の獲物が近づくのをじっと待ち構えていた。",
      ],
    },
    {
      path: "vol02/ch01.txt",
      title: "第二巻 第一章 アルマスの荒地",
      paraCount: 15,
      bodySeeds: [
        "セリニャンの村外れにある不毛の荒地こそ、私にとって何物にも代えがたい野外研究室である。",
        "石をひとつ起こせば、そこには小さな世界の営みが凝縮されている。",
      ],
    },
  ];

  for (const ch of sampleChapters) {
    const paras: string[] = [];
    for (let i = 1; i <= ch.paraCount; i++) {
      const base = ch.bodySeeds[(i - 1) % ch.bodySeeds.length];
      paras.push(`${base}（第${i}段落の本文記録）`);
    }
    zip.file(ch.path, `${ch.title}\n\n${paras.join("\n\n")}\n`);
  }

  const blob = await zip.generateAsync({ type: "blob" });
  return new File([blob], "fabre_vol01_10_sample.zip", {
    type: "application/zip",
  });
}
