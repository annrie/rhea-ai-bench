// axe-core 4.14.0 の label-content-name-mismatch が、濁点・半濁点を含む日本語で誤検知することを Chrome で再現する。モデルは呼ばない。
// 実行: node src/axe-ja-repro.ts
//
// 例（g07）: 見える文字「冒険・サスペンス」、aria-label「冒険・サスペンスジャンルの作品を表示」。
// aria-label は見える文字をそのまま含んでいるが、axe-core は指摘する。原因は、比べる前の下ごしらえ:
//   1. NFKD で正規化する → 「ペ」が「ヘ」と結合文字の半濁点（U+309A）に分かれる
//   2. 文字・数字以外を空白に替える → 結合文字の濁点・半濁点が空白になる
//   3. Intl.Segmenter（word）で語に区切り、見える文字の語の列が、名前の語の列に連続して含まれるかを見る
// 「サスペンスジャンル」は「サスヘ ンスシ ャンル」になり、「ンス」と次の語の「シ」がくっつくので一致しない。
// 表の「下ごしらえのあと」は、axe-core の curateTokens のうち 1・2（NFKD と NON_LETTER_OR_NUMBER の置き換え）だけを、axe-core の正規表現をそのまま使って再現したもの。
// curateTokens はほかに、括弧書きの除去・絵文字の除去・空白の整理・小文字化もする。ここの文字列はどれにも当たらないので結果は同じだが、
// 例を足すときは axe-core の判定の列で確かめること（判定の列は axe-core 本体を実行した結果）。
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import axe from "axe-core";
import puppeteer from "puppeteer-core";
import { CHROME } from "./shared.ts";

const VISIBLE = "冒険・サスペンス";
const LABELS = ["冒険・サスペンスジャンルの作品を表示", "冒険・サスペンス ジャンルの作品を表示"];

// axe-core が使う「文字・数字以外」の正規表現を、配布物から取り出す（自分で書き直すと挙動がずれるため）
const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.js"), "utf8");
// 正規表現のリテラルを、本体とフラグに分けて RegExp で組み立てる（文字列をコードとして実行しない）
const line = /NON_LETTER_OR_NUMBER = \/(.+)\/([a-z]*);/.exec(axeSource);
if (!line) throw new Error("axe-core の配布物に NON_LETTER_OR_NUMBER が見つからない（版が違う可能性）");
const nonLetter = new RegExp(line[1]!, line[2]);

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
try {
  const page = await browser.newPage();
  await page.setContent(`<html lang="ja"><body>${LABELS.map((l, i) => `<a id="a${i}" href="#">${VISIBLE}</a>`.replace(">", ` aria-label="${l}">`)).join("\n")}</body></html>`);
  await page.addScriptTag({ content: axe.source });
  const result = await page.evaluate(
    async (r: { source: string; flags: string }, visible: string, labels: string[]) => {
      const re = new RegExp(r.source, r.flags);
      const seg = new Intl.Segmenter(undefined, { granularity: "word" });
      const curate = (t: string) => t.normalize("NFKD").replace(re, " ").trim();
      const words = (t: string) => [...seg.segment(curate(t))].map((s) => s.segment.trim()).filter(Boolean);
      const w = window as unknown as { axe: { version: string; run: (c: object, o: object) => Promise<any> } };
      const axeResult = await w.axe.run(document, { runOnly: ["label-content-name-mismatch"] });
      const outcome = (id: string) =>
        axeResult.violations.some((v: any) => v.nodes.some((n: any) => n.target.includes(`#${id}`))) ? "violation" : "pass";
      return {
        axeVersion: w.axe.version,
        locale: new Intl.Segmenter().resolvedOptions().locale,
        rows: [visible, ...labels].map((t, i) => ({ text: t, curated: curate(t), words: words(t), outcome: i === 0 ? "-" : outcome(`a${i - 1}`) })),
      };
    },
    { source: nonLetter.source, flags: nonLetter.flags },
    VISIBLE,
    LABELS,
  );
  console.log(`axe-core ${result.axeVersion}、Intl.Segmenter の locale ${result.locale}\n`);
  console.log("| 文字列 | 下ごしらえのあと | 語の区切り | axe-core の判定 |");
  console.log("|---|---|---|---|");
  for (const row of result.rows) console.log(`| ${row.text} | ${row.curated} | ${row.words.join("・")} | ${row.outcome} |`);
} finally {
  await browser.close();
}
