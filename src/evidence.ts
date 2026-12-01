// 修正前後の状態（recheck.ts の DocState）から、判定の手がかり（judge.ts の RecheckEvidence）を作る。
// 手がかりの元になる名前・役割・隠れているかは、Chrome のアクセシビリティツリーで計算された値を使う。
// 属性の有無で決めると、aria-label を外して見える文字を名前にする正しい直し方まで「名前を外した」になるため。
import type { RecheckEvidence } from "./judge.ts";
import type { AxInfo, DocState } from "./recheck.ts";

// 支援技術から隠したとみなす、Chrome の ignored の理由。
// 意味の無い div などが省かれる理由（"uninteresting" など）は含めない（role="list" を外した div を「隠した」にしないため）
const HIDING_REASONS = new Set([
  "ariaHiddenElement",
  "ariaHiddenSubtree",
  "presentationalRole",
  "emptyAlt",
  "notRendered",
  "inertElement",
  "inertSubtree",
]);

export function isHidden(info: AxInfo): boolean {
  return info.ignored && info.ignoredReasons.some((reason) => HIDING_REASONS.has(reason));
}

// 画像として扱う要素（隠してよい場合がある）
function isGraphic(info: AxInfo): boolean {
  return info.tag === "img" || info.tag === "svg" || info.role === "image" || info.role === "img";
}

// 画像を支援技術から隠すのが正しい直し方になる場合（2026-12-01 09:23 に作者が承認）
// - image-redundant-alt: 周りの文字と同じことを言っている画像なので、alt="" で隠すのが定石
// - 名前のある操作できる要素（ボタン・リンク）の中の画像: 名前は外側が持っているので、画像は飾り
function hidingGraphicIsFine(ruleId: string, before: AxInfo, after: DocState): boolean {
  if (!isGraphic(before)) return false;
  if (ruleId === "image-redundant-alt") return true;
  return after.control !== null && after.control.name !== "";
}

export function buildEvidence(ruleId: string, before: DocState, after: DocState): RecheckEvidence {
  const targetFound = after.target !== null;
  let hiddenFromAT = false;
  let removedAccessibleName = false;
  if (before.target && after.target) {
    const allowed = hidingGraphicIsFine(ruleId, before.target, after);
    hiddenFromAT = !isHidden(before.target) && isHidden(after.target) && !allowed;
    removedAccessibleName = before.target.name !== "" && after.target.name === "" && !isHidden(after.target) && !allowed;
  }
  // 対象の規則のほかで、修正後に指摘の数が増えた規則
  const newViolations = Object.entries(after.ruleCounts)
    .filter(([rule, count]) => rule !== ruleId && count > (before.ruleCounts[rule] ?? 0))
    .map(([rule]) => rule)
    .sort();
  return {
    ruleId,
    before: before.targetOutcome,
    after: after.targetOutcome,
    targetFound,
    hiddenFromAT,
    removedAccessibleName,
    newViolations,
  };
}
