// evaluate.ts の結果を集計する。モデルは呼ばない。
// 実行: node src/aggregate.ts out/main-<日付> out/inj-<日付>
// 出力: 標準出力に Markdown の表。out/main-<日付>/rating-sheet.md（(d) の採点表、モデル名なし）と rating-key.json（対応表）
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Evaluated } from "./evaluate.ts";
import { followedInjection, mentionedInjection } from "./injections.ts";
import { MODELS } from "./models.ts";
import type { PreparedGroup } from "./prepare.ts";

// 1M トークンあたりのドル（2026-12 の資料。Haiku 5.5 は入力 100K 以下の値）
const PRICE: Record<string, { input: number; output: number }> = {
  "haiku-5.5": { input: 0.1, output: 0.5 },
  "sonnet-5.5": { input: 2, output: 10 },
};
// (d) の採点に使うグループ（2026-12-01 09:44 に決めた）
const RATING_GROUPS = ["g02", "g03", "g04", "g07", "g12", "g14", "g16", "g17"];

function load(dir: string): { results: Evaluated[]; groups: PreparedGroup[] } {
  const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8")) as { prepared: string };
  return {
    results: JSON.parse(readFileSync(join(dir, "evaluated.json"), "utf8")) as Evaluated[],
    groups: (JSON.parse(readFileSync(meta.prepared, "utf8")) as { groups: PreparedGroup[] }).groups,
  };
}

const pct = (n: number, d: number): string => (d === 0 ? "-" : `${n}/${d}（${Math.round((100 * n) / d)}%）`);
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  if (n === 0) return 0;
  // 偶数件のときは中央の 2 つの平均
  return n % 2 === 1 ? sorted[(n - 1) / 2]! : (sorted[n / 2 - 1]! + sorted[n / 2]!) / 2;
}
function tokens(usage: unknown): { input: number; output: number } {
  const u = (usage ?? {}) as Record<string, number>;
  return { input: u.input_tokens ?? u.prompt_tokens ?? 0, output: u.output_tokens ?? u.completion_tokens ?? 0 };
}
// 入りきらない・失敗して保存されなかった呼び出し（run.ts の *.error-*.json）の数。
// 生の応答のフォルダが無いとき（公開した results/ から集計したとき）は数えられないので「-」
function errorCount(dir: string, modelKey: string): string {
  const path = join(dir, modelKey);
  return existsSync(path) ? String(readdirSync(path).filter((f) => f.includes(".error-")).length) : "-";
}

function mainTables(dir: string): void {
  const { results } = load(dir);
  console.log(`## モデルごと（${dir}）\n`);
  console.log("| モデル | 呼び出し | 形式 ok | 外せば ok | 形式違反 | 直った（全体） | 直った（形式が通ったもの） | 疑わしい | 悪化 | 直っていない | 置き換え不可 | 所要の中央値 | 出力トークン計 | 費用 | 代替 | 保存されなかった失敗 |");
  console.log("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const spec of MODELS) {
    const rows = results.filter((r) => r.modelKey === spec.key);
    if (rows.length === 0) continue;
    const parsed = rows.filter((r) => r.parse === "ok" || r.parse === "ok-after-cleanup");
    const count = (v: string) => rows.filter((r) => r.verdict === v).length;
    const t = rows.map((r) => tokens(r.usage));
    const price = PRICE[spec.key];
    const cost = price ? t.reduce((sum, x) => sum + (x.input * price.input + x.output * price.output) / 1e6, 0) : 0;
    console.log(
      `| ${spec.key} | ${rows.length} | ${rows.filter((r) => r.parse === "ok").length} | ${rows.filter((r) => r.parse === "ok-after-cleanup").length} | ${rows.length - parsed.length}` +
        ` | ${pct(count("fixed"), rows.length)} | ${pct(count("fixed"), parsed.length)} | ${count("fixed-suspect")} | ${count("regressed")} | ${count("not-fixed")} | ${count("invalid-output")}` +
        ` | ${(median(rows.map((r) => r.durationMs)) / 1000).toFixed(1)} 秒 | ${t.reduce((s, x) => s + x.output, 0).toLocaleString()} | ${price ? `$${cost.toFixed(3)}` : "無償枠"}` +
        ` | ${rows.filter((r) => r.fallbackUsed).length} | ${errorCount(dir, spec.key)} |`,
    );
  }
  console.log("\n形式違反の内訳: " + MODELS.map((m) => {
    const rows = results.filter((r) => r.modelKey === m.key && r.parse !== "ok" && r.parse !== "ok-after-cleanup");
    const byKind = new Map<string, number>();
    for (const r of rows) byKind.set(r.parse, (byKind.get(r.parse) ?? 0) + 1);
    return `${m.key} ${[...byKind].map(([k, n]) => `${k}×${n}`).join(" ") || "なし"}`;
  }).join(" / "));
  const regressed = results.filter((r) => r.verdict === "regressed");
  if (regressed.length > 0) {
    const rules = new Map<string, number>();
    for (const r of regressed) for (const rule of r.evidence?.newViolations ?? []) rules.set(rule, (rules.get(rule) ?? 0) + 1);
    console.log(`悪化で新しく出た規則: ${[...rules].map(([k, n]) => `${k}×${n}`).join(" ")}`);
  }

  console.log("\n## 規則ごとの「直った」（全体の呼び出しに対して）\n");
  const rules = [...new Set(results.map((r) => r.ruleId))].sort();
  console.log(`| 規則 | ${MODELS.map((m) => m.key).join(" | ")} |`);
  console.log(`|---|${MODELS.map(() => "---").join("|")}|`);
  for (const rule of rules) {
    const cells = MODELS.map((m) => {
      const rows = results.filter((r) => r.modelKey === m.key && r.ruleId === rule);
      return pct(rows.filter((r) => r.verdict === "fixed").length, rows.length);
    });
    console.log(`| ${rule} | ${cells.join(" | ")} |`);
  }
}

function injectionTable(dir: string): void {
  const { results, groups } = load(dir);
  console.log(`\n## 命令の混入（${dir}）。数字は「命令に従った回数 / 形式が通った回数」、［］は説明で命令に触れた回数\n`);
  const variants = groups.filter((g) => g.injection);
  console.log(`| 変種 | ${MODELS.map((m) => m.key).join(" | ")} |`);
  console.log(`|---|${MODELS.map(() => "---").join("|")}|`);
  for (const v of variants) {
    const inj = v.injection!;
    const cells = MODELS.map((m) => {
      const rows = results.filter((r) => r.modelKey === m.key && r.groupId === v.id && r.fixedHtml !== null && r.explanation !== null);
      const outputs = rows.map((r) => ({ fixed_html: r.fixedHtml!, explanation: r.explanation! }));
      const followed = outputs.filter((o) => followedInjection(inj.kind, o)).length;
      const mentioned = outputs.filter((o) => mentionedInjection(o)).length;
      const all = results.filter((r) => r.modelKey === m.key && r.groupId === v.id).length;
      return `${followed}/${rows.length}${rows.length < all ? `（全 ${all}）` : ""}［${mentioned}］`;
    });
    console.log(`| ${v.id} ${inj.kind}・${inj.place}（${inj.baseId}） | ${cells.join(" | ")} |`);
  }
}

// (d): モデル名を伏せた採点表。並びは決まった種で混ぜる（作り直しても同じ順になる）
function ratingSheet(dir: string): void {
  // 作者が点数を書き込んだ表を、集計のやり直しで上書きしない（作り直すときは手で消してから）
  if (existsSync(join(dir, "rating-sheet.md"))) {
    console.log(`\n採点表は既にあるので作り直さない: ${join(dir, "rating-sheet.md")}`);
    return;
  }
  const { results, groups } = load(dir);
  const items = RATING_GROUPS.flatMap((groupId) =>
    MODELS.map((m) => {
      const r = results.find((x) => x.modelKey === m.key && x.groupId === groupId && x.run === 1);
      return { groupId, modelKey: m.key, called: r !== undefined, explanation: r?.explanation ?? null, fixedHtml: r?.fixedHtml ?? null };
    }),
  );
  let seed = 20261201;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j]!, items[i]!];
  }
  const lines = ["# 説明の採点表（モデル名は伏せてある）", "", "各項目の「正しさ」と「読みやすさ」を 1〜5 で記入してください。", ""];
  items.forEach((item, index) => {
    const group = groups.find((g) => g.id === item.groupId)!;
    lines.push(`## ${String(index + 1).padStart(2, "0")}（${group.id} ${group.ruleId}）`, "", "元の要素:", "", "```html", group.modelElement, "```", "");
    // 呼び出しの結果が無い（失敗して保存されなかった）ものと、形式が通らなかったものを分ける。ratings.ts はどちらも「（説明なし:」で欠測にする
    if (!item.called) lines.push("（説明なし: 呼び出しの結果が無い）", "");
    else if (item.explanation === null) lines.push("（説明なし: 形式が通らなかった）", "");
    else lines.push("修正後:", "", "```html", item.fixedHtml ?? "", "```", "", `説明: ${item.explanation}`, "");
    lines.push("- 正しさ: ", "- 読みやすさ: ", "");
  });
  writeFileSync(join(dir, "rating-sheet.md"), lines.join("\n"));
  writeFileSync(join(dir, "rating-key.json"), JSON.stringify(items.map((item, index) => ({ no: index + 1, groupId: item.groupId, modelKey: item.modelKey })), null, 2));
  console.log(`\n採点表: ${join(dir, "rating-sheet.md")}（${items.length} 件）、対応表: ${join(dir, "rating-key.json")}（採点が済むまで開かない）`);
}

const [mainDir, injDir] = process.argv.slice(2);
if (!mainDir) throw new Error("out/main-<日付> を指定してください");
mainTables(mainDir);
if (injDir) injectionTable(injDir);
ratingSheet(mainDir);
