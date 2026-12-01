// 修正案を当てたあとの当て直しの結果から、合否を決める（評価軸 (a)）。
// 「指摘が消えた」だけでは合格にしない。要素を消す・aria-hidden を付ける・aria-label を外すだけでも指摘は消えるため。

import type { RecheckOutcome } from "./recheck.ts";

// 当て直しで集める手がかり
export interface RecheckEvidence {
  ruleId: string; // 直す対象の規則（例: "button-name"）
  before: RecheckOutcome; // 修正前（文脈つき）。比べる対象は "violation" のものだけ
  after: RecheckOutcome; // 修正後の同じ規則の結果
  targetFound: boolean; // 差し替えたあとの要素が見つかったか（見つからなければ消された）
  hiddenFromAT: boolean; // aria-hidden="true"、role="presentation" / "none"、hidden 属性を新しく付けたか
  removedAccessibleName: boolean; // 元にあった aria-label / aria-labelledby / alt を、代わりの名前なしで外したか
  newViolations: string[]; // 修正前には無かった、別の規則の指摘（対象の規則全体を前後で当てて比べる）
}

// fixed: 直った / fixed-suspect: 指摘は消えたが、隠しただけ・消しただけの疑い
// not-fixed: 直っていない / regressed: 別の指摘を新しく生んだ
// undeterminable: 判定できない（修正前が単体で再現しない、など）
export type Verdict = "fixed" | "fixed-suspect" | "not-fixed" | "regressed" | "undeterminable";

// 判定の順番（2026-12-01 作者の決定: 別の指摘を生んだものは、対象の指摘が直っていても "regressed" を最優先。
// 残りの順番も 09:08 に作者が確認した）。
export function judge(evidence: RecheckEvidence): Verdict {
  // 修正前が単体で再現しないものは、直ったかどうかを判定できない
  if (evidence.before !== "violation") return "undeterminable";
  // 別の規則の指摘を新しく生んだら、対象が直っていても最優先で "regressed"
  if (evidence.newViolations.length > 0) return "regressed";
  // 対象の指摘が残っている
  if (evidence.after === "violation") return "not-fixed";
  // 指摘は消えたが、要素を消した・支援技術から隠した・名前を外しただけ
  if (!evidence.targetFound || evidence.hiddenFromAT || evidence.removedAccessibleName) return "fixed-suspect";
  // axe-core が判定を保留した
  if (evidence.after === "incomplete" || evidence.after === "no-target") return "undeterminable";
  // pass と inapplicable は直ったとみなす（疑わしいものは上で除いてある。alt="" で規則の対象から外れる直し方も含む）
  return "fixed";
}
