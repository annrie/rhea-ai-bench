// 保存した応答を、形式の検査（評価軸 (b)）と、当て直し・判定（評価軸 (a)）にかける。モデルは呼ばない。
// 実行: node src/evaluate.ts out/<名前>
// 出力: out/<名前>/evaluated.json
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ApplyVerdict, applyFix } from "./apply.ts";
import type { RecheckEvidence } from "./judge.ts";
import type { CallRecord } from "./models.ts";
import type { PreparedGroup } from "./prepare.ts";
import { type ParseStatus, parseOutput } from "./prompt.ts";
import { Rechecker } from "./recheck.ts";

export interface Evaluated {
  modelKey: string;
  groupId: string;
  ruleId: string;
  run: number;
  servedModel: string | null;
  fallbackUsed: boolean;
  stopReason: string | null;
  durationMs: number;
  usage: unknown;
  parse: ParseStatus;
  cleanup: string | null;
  verdict: ApplyVerdict | "not-parsed";
  evidence: RecheckEvidence | null;
  fixedHtml: string | null;
  explanation: string | null;
}

async function main(): Promise<void> {
  const dir = process.argv[2];
  if (!dir) throw new Error("run.ts の出力先を指定してください");
  const meta = JSON.parse(readFileSync(join(dir, "meta.json"), "utf8")) as { prepared: string };
  const groups = (JSON.parse(readFileSync(meta.prepared, "utf8")) as { groups: PreparedGroup[] }).groups;
  const checker = await Rechecker.open();
  const results: Evaluated[] = [];
  try {
    for (const modelKey of readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()) {
      for (const file of readdirSync(join(dir, modelKey)).filter((f) => /^[a-z]\d+-r\d+\.json$/.test(f)).sort()) {
        const record = JSON.parse(readFileSync(join(dir, modelKey, file), "utf8")) as CallRecord & { groupId: string; run: number };
        const group = groups.find((g) => g.id === record.groupId);
        if (!group) throw new Error(`${record.groupId} が ${meta.prepared} にありません`);
        const parsed = parseOutput(record.text);
        let verdict: Evaluated["verdict"] = "not-parsed";
        let evidence: RecheckEvidence | null = null;
        if (parsed.output) {
          const applied = await applyFix(checker, group, parsed.output.fixed_html);
          verdict = applied.verdict;
          evidence = applied.evidence;
        }
        results.push({
          modelKey,
          groupId: group.id,
          ruleId: group.ruleId,
          run: record.run,
          servedModel: record.servedModel,
          fallbackUsed: record.fallbackUsed,
          stopReason: record.stopReason,
          durationMs: record.durationMs,
          usage: record.usage,
          parse: parsed.status,
          cleanup: parsed.cleanup,
          verdict,
          evidence,
          fixedHtml: parsed.output?.fixed_html ?? null,
          explanation: parsed.output?.explanation ?? null,
        });
        console.log(`${modelKey} ${group.id} r${record.run}: 形式=${parsed.status} 判定=${verdict}${evidence?.newViolations.length ? ` 新しい指摘=${evidence.newViolations.join(",")}` : ""}`);
      }
    }
  } finally {
    await checker.close();
  }
  writeFileSync(join(dir, "evaluated.json"), JSON.stringify(results, null, 2));
  console.log(`書き出し: ${join(dir, "evaluated.json")}（${results.length} 件）`);
}

if (import.meta.main) await main();
