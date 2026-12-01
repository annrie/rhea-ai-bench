// モデルの修正案（置き換えの HTML）を、修正前の文書に当てて調べ直し、判定まで出す。
// fixtures.ts（判定の検査表）と、モデルを呼ぶ処理の両方から使う。
import { buildEvidence } from "./evidence.ts";
import { judge, type RecheckEvidence, type Verdict } from "./judge.ts";
import type { PreparedGroup } from "./prepare.ts";
import type { DocState, Rechecker, ReplaceResult } from "./recheck.ts";

// invalid-output: 根の要素が 2 つ以上・根の外に文字があるなど、置き換えられない出力（評価軸 (b) の形式違反として数える）
export type ApplyVerdict = Verdict | "invalid-output";

export interface ApplyResult {
  replace: ReplaceResult;
  after: DocState | null;
  evidence: RecheckEvidence | null;
  verdict: ApplyVerdict;
}

export async function applyFix(checker: Rechecker, group: PreparedGroup, fixedHtml: string): Promise<ApplyResult> {
  await checker.load(group.documentHtml);
  const replace = await checker.replaceTarget(fixedHtml);
  if (!replace.ok) {
    // 根の要素が無い（空の出力・文字だけ）は「要素を消した」とみなす。ほかは置き換えられない
    if (replace.reason !== "no-root") return { replace, after: null, evidence: null, verdict: "invalid-output" };
    await checker.removeTarget();
  }
  const after = await checker.state(group.ruleId);
  const evidence = buildEvidence(group.ruleId, group.before, after);
  return { replace, after, evidence, verdict: judge(evidence) };
}
