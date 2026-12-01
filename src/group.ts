// collect.ts の結果を、同じ原因（同じ部品）ごとに束ねる。
// 束ねる鍵: サイト・規則・タグ名・class の組・属性の名前の組（値は見ない。data-v-* と目印は除く）。
// 実行: node src/group.ts data/collected-<日付>.json
// 出力: data/groups-<日付>.json
import { readFileSync, writeFileSync } from "node:fs";
import type { CollectedPage } from "./collect.ts";
import { EXCLUDED_RULES, TARGET_RULES } from "./shared.ts";

export interface GroupMember {
  url: string;
  target: string[];
}

export interface Group {
  id: string;
  site: string;
  ruleId: string;
  help: string;
  signature: string;
  count: number;
  members: GroupMember[];
  // 代表（最初に見つかった要素）
  outerHtml: string;
  contextHtml: string | null;
  contextDepth: number;
  failureSummary: string;
}

function signatureOf(html: string): string {
  const open = /^<([a-zA-Z0-9-]+)([^>]*)>/.exec(html);
  if (!open) return html.slice(0, 80);
  const tag = open[1]!.toLowerCase();
  const attrs = open[2] ?? "";
  const names = new Set<string>();
  let classes: string[] = [];
  for (const match of attrs.matchAll(/([^\s=]+)(?:="([^"]*)")?/g)) {
    const name = match[1]!.toLowerCase();
    if (name.startsWith("data-v-") || name === "data-bench-target") continue;
    if (name === "class") classes = (match[2] ?? "").split(/\s+/).filter(Boolean).sort();
    names.add(name);
  }
  return `${tag}|${classes.join(".")}|${[...names].sort().join(",")}`;
}

function main(): void {
  const input = process.argv[2];
  if (!input) throw new Error("collect.ts の出力ファイルを指定してください");
  const data = JSON.parse(readFileSync(input, "utf8")) as { pages: CollectedPage[] };
  const groups = new Map<string, Group>();
  const excluded = new Map<string, { reason: string; count: number }>();
  const unknown = new Map<string, number>();
  let noHtml = 0;
  let truncated = 0;

  for (const page of data.pages) {
    const site = new URL(page.url).host;
    for (const violation of page.violations) {
      if (!TARGET_RULES.has(violation.ruleId)) {
        const reason = EXCLUDED_RULES[violation.ruleId];
        if (reason) {
          const entry = excluded.get(violation.ruleId) ?? { reason, count: 0 };
          entry.count += violation.nodes.length;
          excluded.set(violation.ruleId, entry);
        } else {
          unknown.set(violation.ruleId, (unknown.get(violation.ruleId) ?? 0) + violation.nodes.length);
        }
        continue;
      }
      for (const node of violation.nodes) {
        if (!node.outerHtml) {
          noHtml += 1;
          continue;
        }
        // 途中で切れた HTML は代表にも数にも入れない（モデルに渡せず、当て直しもできない）
        if (node.outerHtmlTruncated) {
          truncated += 1;
          continue;
        }
        const signature = signatureOf(node.outerHtml);
        const key = `${site}|${violation.ruleId}|${signature}`;
        const existing = groups.get(key);
        if (existing) {
          existing.count += 1;
          existing.members.push({ url: page.url, target: node.target });
          continue;
        }
        groups.set(key, {
          id: "",
          site,
          ruleId: violation.ruleId,
          help: violation.help,
          signature,
          count: 1,
          members: [{ url: page.url, target: node.target }],
          outerHtml: node.outerHtml,
          contextHtml: node.contextHtml,
          contextDepth: node.contextDepth,
          failureSummary: node.failureSummary,
        });
      }
    }
  }

  const list = [...groups.values()].sort((a, b) => a.site.localeCompare(b.site) || a.ruleId.localeCompare(b.ruleId));
  list.forEach((group, index) => (group.id = `g${String(index + 1).padStart(2, "0")}`));
  const out = input.replace("collected-", "groups-");
  writeFileSync(
    out,
    JSON.stringify(
      {
        source: input,
        groups: list,
        excluded: Object.fromEntries(excluded),
        unknownRules: Object.fromEntries(unknown),
        nodesWithoutHtml: noHtml,
        nodesTruncated: truncated,
      },
      null,
      2,
    ),
  );
  for (const group of list) {
    console.log(`${group.id} ${group.site} ${group.ruleId} ×${group.count} ${group.outerHtml.slice(0, 90).replace(/\s+/g, " ")}`);
  }
  console.log(`対象外: ${[...excluded].map(([rule, e]) => `${rule} ${e.count}`).join(", ")}`);
  if (unknown.size > 0) console.log(`区分が未定の規則: ${[...unknown].map(([rule, n]) => `${rule} ${n}`).join(", ")}`);
  console.log(`HTML が取れなかった要素: ${noHtml}、途中で切れて除いた要素: ${truncated}`);
  console.log(`書き出し: ${out}`);
}

// 読み込まれただけのときは動かさない（2026-12-01 に、定数を読み込んだだけで本体が動く事故が 2 回あった）
if (import.meta.main) main();
