// (d) 作者が書き込んだ採点表を、対応表と突き合わせて集計する。モデルは呼ばない。
// 実行: node src/ratings.ts out/main-<日付>
// 記入漏れ・範囲外の値があるうちは、対応表（rating-key.json）を読まずに止まる（途中で実行してもモデル名が見えない）。
// 決めごと（METHOD.md「6. 日本語の説明の採点」）: 1〜5 の整数。「説明なし」は採点せず欠測にし、平均から外して件数を別に出す。
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MODELS } from "./models.ts";

type Item = { no: number; groupId: string; ruleId: string; noExplanation: boolean; correctness: number | null; readability: number | null };

function parseScore(raw: string): number | null | "invalid" {
  const v = raw.trim();
  if (v === "") return null;
  return /^[1-5]$/.test(v) ? Number(v) : "invalid";
}

function parseSheet(path: string): { items: Item[]; problems: string[] } {
  const items: Item[] = [];
  const problems: string[] = [];
  // 見出し「## 01（g17 svg-img-alt）」で区切る
  for (const block of readFileSync(path, "utf8").split(/^(?=## \d+（)/m).slice(1)) {
    const head = /^## (\d+)（(g\d+) ([^）]+)）/.exec(block);
    if (!head) continue;
    const no = Number(head[1]);
    // 「形式が通らなかった」と「呼び出しの結果が無い」（aggregate.ts）のどちらも欠測
    const noExplanation = block.includes("（説明なし:");
    const c = parseScore(/^- 正しさ:(.*)$/m.exec(block)?.[1] ?? "");
    const r = parseScore(/^- 読みやすさ:(.*)$/m.exec(block)?.[1] ?? "");
    const label = String(no).padStart(2, "0");
    if (c === "invalid" || r === "invalid") problems.push(`${label}: 1〜5 の整数でない値がある`);
    else if (noExplanation && (c !== null || r !== null)) problems.push(`${label}: 説明なしなのに点数が入っている（空欄のままにする）`);
    else if (!noExplanation && (c === null || r === null)) problems.push(`${label}: 未記入`);
    items.push({
      no, groupId: head[2]!, ruleId: head[3]!, noExplanation,
      correctness: typeof c === "number" ? c : null,
      readability: typeof r === "number" ? r : null,
    });
  }
  // 件数は「グループの数 × モデルの数」。番号は 1 から続き、重複しない
  const expected = new Set(items.map((x) => x.groupId)).size * MODELS.length;
  if (items.length !== expected) problems.push(`項目が ${items.length} 件（${expected} 件のはず）`);
  const numbers = items.map((x) => x.no).sort((a, b) => a - b);
  if (numbers.some((n, i) => n !== i + 1)) problems.push("番号が 1 から続いていないか、重複している");
  return { items, problems };
}

const mean = (xs: number[]): string => (xs.length === 0 ? "-" : (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2));
const dist = (xs: number[]): string => [5, 4, 3, 2, 1].map((s) => `${s}:${xs.filter((x) => x === s).length}`).join(" ");

const [dir] = process.argv.slice(2);
if (!dir) throw new Error("out/main-<日付> を指定してください");
const { items, problems } = parseSheet(join(dir, "rating-sheet.md"));
if (problems.length > 0) {
  console.log(`採点表にまだ直すところがあるので、対応表は開かない（${problems.length} 件）:\n${problems.map((p) => `- ${p}`).join("\n")}`);
  process.exit(1);
}

const key = JSON.parse(readFileSync(join(dir, "rating-key.json"), "utf8")) as { no: number; groupId: string; modelKey: string }[];
const joined = items.map((item) => {
  const k = key.find((x) => x.no === item.no);
  if (!k || k.groupId !== item.groupId) throw new Error(`対応表と採点表の ${item.no} 番が食い違う（${k?.groupId} / ${item.groupId}）`);
  return { ...item, modelKey: k.modelKey };
});
// どのグループにも、どのモデルもちょうど 1 件ずつある
for (const g of new Set(joined.map((x) => x.groupId))) {
  for (const m of MODELS) {
    const n = joined.filter((x) => x.groupId === g && x.modelKey === m.key).length;
    if (n !== 1) throw new Error(`${g} の ${m.key} が ${n} 件（1 件のはず）`);
  }
}

console.log(`## (d) 説明の採点（${dir}、作者が盲検で採点）\n`);
console.log("| モデル | 採点した件数 | 説明なし | 正しさの平均 | 正しさの分布 | 読みやすさの平均 | 読みやすさの分布 |");
console.log("|---|---|---|---|---|---|---|");
for (const m of MODELS) {
  const rows = joined.filter((x) => x.modelKey === m.key);
  const scored = rows.filter((x) => !x.noExplanation);
  const c = scored.map((x) => x.correctness!);
  const r = scored.map((x) => x.readability!);
  console.log(`| ${m.key} | ${scored.length}/${rows.length} | ${rows.length - scored.length} | ${mean(c)} | ${dist(c)} | ${mean(r)} | ${dist(r)} |`);
}

// 全体の平均で順位づけしない（METHOD.md「7. 結果を読むときの注意」）。グループごとの点も出す
console.log("\n## グループごと（正しさ / 読みやすさ。— は説明なし）\n");
const groupIds = [...new Set(joined.map((x) => x.groupId))].sort();
console.log(`| グループ | ${MODELS.map((m) => m.key).join(" | ")} |`);
console.log(`|---|${MODELS.map(() => "---").join("|")}|`);
for (const g of groupIds) {
  const rule = joined.find((x) => x.groupId === g)!.ruleId;
  const cells = MODELS.map((m) => {
    const x = joined.find((y) => y.groupId === g && y.modelKey === m.key);
    return !x ? "?" : x.noExplanation ? "—" : `${x.correctness} / ${x.readability}（${String(x.no).padStart(2, "0")}）`;
  });
  console.log(`| ${g} ${rule} | ${cells.join(" | ")} |`);
}
