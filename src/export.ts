// 公開する結果を results/ に書き出す。モデルは呼ばない。
// 実行: node src/export.ts
// - 書き出すのは加工後のデータだけ（モデルに渡した入力・判定の結果・採点）。収集した生のページと、モデルの生の応答は書き出さない。
// - 個人のアカウント名など、伏せる語は mask.local.txt（git に入れない。1 行に 1 語）から読み、どこに出てきても「xxxx」に置き換える。
//   伏せる語をこのファイルに書くと、公開したときに語そのものが見えてしまうため。
// - 書き出したあとで results/ を検索し、伏せる語が残っていれば終了コード 1 で止まる。%XX・\uXXXX・文字参照の形で書かれた語も、戻してから調べる。
// - results/summary-<日付>.md と results/main-<日付>/ratings.md は、ここでは書き出さない。書き出したあとで results/ から作る:
//     node src/aggregate.ts results/main-2026-12-01 results/inj-2026-12-01 > results/summary-2026-12-01.md
//     node src/ratings.ts results/main-2026-12-01 > results/main-2026-12-01/ratings.md
//   そのあと、もう一度このスクリプトを実行して、伏せる語が残っていないことを確かめる。
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const OUT = "results";
const MASK_FILE = "mask.local.txt";

// [元の場所, 書き出す場所]
const FILES: [string, string][] = [
  ["data/urls.txt", "urls.txt"],
  ["data/prepared-2026-12-01-3.json", "prepared-2026-12-01-3.json"],
  ["data/prepared-2026-12-01-3-inj.json", "prepared-2026-12-01-3-inj.json"],
  ["out/main-2026-12-01/meta.json", "main-2026-12-01/meta.json"],
  ["out/main-2026-12-01/evaluated.json", "main-2026-12-01/evaluated.json"],
  ["out/main-2026-12-01/rating-sheet.md", "main-2026-12-01/rating-sheet.md"],
  ["out/main-2026-12-01/rating-key.json", "main-2026-12-01/rating-key.json"],
  ["out/inj-2026-12-01/meta.json", "inj-2026-12-01/meta.json"],
  ["out/inj-2026-12-01/evaluated.json", "inj-2026-12-01/evaluated.json"],
];

if (!existsSync(MASK_FILE)) throw new Error(`${MASK_FILE} がない（伏せる語を 1 行に 1 語で書く）`);
const words = readFileSync(MASK_FILE, "utf8").split("\n").map((w) => w.trim()).filter((w) => w && !w.startsWith("#"));
if (words.length === 0) throw new Error(`${MASK_FILE} に伏せる語がない`);
// 長い語から置き換える（短い語が長い語の一部のとき、長い語を先に消す）
const pattern = new RegExp([...words].sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "gi");

function transform(src: string, text: string): string {
  let out = text.replace(pattern, "xxxx");
  // meta.json の入力の場所を、書き出し先に合わせる
  if (src.endsWith("meta.json")) {
    const meta = JSON.parse(out) as { prepared: string };
    meta.prepared = meta.prepared.replace(/^data\//, `${OUT}/`);
    out = JSON.stringify(meta, null, 2) + "\n";
  }
  // 作業メモの書き込み（「（2026-12-01 本人）」など）を外す
  if (src.endsWith("urls.txt")) {
    out = out.replace(/（\d{4}-\d{2}-\d{2} 本人）/g, "").replace(/本人のサイト/g, "作者のサイト");
    // shiori の URL は公開しない（ホスト名にアカウントの文字列が入るため。2026-12-01 作者の決定）。行をコメントに替え、ページ数は残す
    out = out.replace(/^https:\/\/shiori\.[^\s]+$/m, "# （shiori のトップ 1 ページ。URL は公開していない）");
  }
  if (src.endsWith("rating-sheet.md")) out = out.replace(/本人が決定/g, "作者が決定");
  return out;
}

let masked = 0;
for (const [src, dest] of FILES) {
  const text = readFileSync(src, "utf8");
  masked += text.match(pattern)?.length ?? 0;
  const path = join(OUT, dest);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, transform(src, text));
}

// 書き出したものに、伏せる語が残っていないか確かめる（results/ にほかの方法で置いたファイルも含めて）
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}
// 符号化された形を戻す（%XX、\uXXXX、&#NN; / &#xNN;）。戻せない %XX はそのまま残す
function decoded(text: string): string {
  return text
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/(%[0-9a-fA-F]{2})+/g, (s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });
}
const leaks = walk(OUT).filter((path) => {
  const text = readFileSync(path, "utf8");
  const test = new RegExp(pattern.source, "i");
  return test.test(text) || test.test(decoded(text));
});
if (leaks.length > 0) {
  console.error(`伏せる語が残っている: ${leaks.join(", ")}`);
  process.exit(1);
}
console.log(`${FILES.length} ファイルを ${OUT}/ に書き出した（伏せた箇所 ${masked}）`);
