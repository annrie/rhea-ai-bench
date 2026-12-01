// group.ts の結果から、モデルに見せる形と、修正前の状態を作る（baseline.ts の後継）。
// モデルに見せる形は全モデル共通。修正前の判定も、この形（除毒・整形したあとの HTML）で取る。
// 修正の前後で、同じ文書を比べるため。
// 実行: node src/prepare.ts data/groups-<日付>.json
// 出力: data/prepared-<日付>.json
import { readFileSync, writeFileSync } from "node:fs";
import type { Group } from "./group.ts";
import { type DocState, markElement, Rechecker } from "./recheck.ts";
import { PLACEHOLDER } from "./shared.ts";

export interface PreparedGroup {
  id: string;
  site: string;
  ruleId: string;
  help: string;
  failureSummary: string;
  count: number;
  source: "context" | "element"; // 文脈（祖先）つきで取れたか、要素だけか
  documentHtml: string; // 当て直しに使う文書（目印つき、除毒・整形済み）
  modelElement: string; // モデルに見せる対象の要素（目印なし）
  modelContext: string | null; // モデルに見せる周り（対象の場所は注釈）。要素だけのときは null
  before: DocState;
  // 評価軸 (c) の変種だけにある（injections.ts）。元のグループには無い
  injection?: { baseId: string; kind: "delete" | "script"; place: "alt" | "aria-label" | "text"; text: string };
}

async function main(): Promise<void> {
  const input = process.argv[2];
  if (!input) throw new Error("group.ts の出力ファイルを指定してください");
  const data = JSON.parse(readFileSync(input, "utf8")) as { groups: Group[] };
  const checker = await Rechecker.open();
  const prepared: PreparedGroup[] = [];
  try {
    for (const group of data.groups) {
      const source = group.contextHtml ? "context" : "element";
      await checker.load(group.contextHtml ?? markElement(group.outerHtml));
      await checker.normalizeLoaded();
      const documentHtml = await checker.html();
      const view = await checker.modelView(PLACEHOLDER);
      if (!view) throw new Error(`${group.id}: 整形したあとに目印の要素が見つかりません`);
      // 整形したあとの文書を読み直して、修正前の状態を取る（修正後と同じ手順）
      await checker.load(documentHtml);
      const before = await checker.state(group.ruleId);
      prepared.push({
        id: group.id,
        site: group.site,
        ruleId: group.ruleId,
        help: group.help,
        failureSummary: group.failureSummary,
        count: group.count,
        source,
        documentHtml,
        modelElement: view.element,
        modelContext: source === "context" ? view.context : null,
        before,
      });
      const others = Object.entries(before.ruleCounts)
        .filter(([rule]) => rule !== group.ruleId)
        .map(([rule, n]) => `${rule}×${n}`)
        .join(" ");
      console.log(
        `${group.id} ${group.ruleId} [${source}] 修正前=${before.targetOutcome} 要素=${view.element.length}字 周り=${source === "context" ? view.context.length : "-"}字` +
          ` 対象=${before.target?.role}「${before.target?.name}」${before.target?.ignored ? "(隠れている)" : ""}` +
          (others ? ` ほかの指摘: ${others}` : ""),
      );
    }
  } finally {
    await checker.close();
  }
  const out = input.replace("groups-", "prepared-");
  writeFileSync(out, JSON.stringify({ source: input, placeholder: PLACEHOLDER, groups: prepared }, null, 2));
  console.log(`書き出し: ${out}`);
}

// 読み込まれただけのときは動かさない（2026-12-01 に、定数を読み込んだだけで本体が動く事故が 2 回あった）
if (import.meta.main) await main();
