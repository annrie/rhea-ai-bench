// プロンプトの中身と、グループごとの大きさを表示する（モデルは呼ばない）。
// 実行: node src/show-prompt.ts data/prepared-<日付>.json [グループ id]
import { readFileSync } from "node:fs";
import type { PreparedGroup } from "./prepare.ts";
import { buildUserPrompt, PROMPT_VERSION, parseOutput, SYSTEM_PROMPT } from "./prompt.ts";

const input = process.argv[2];
if (!input) throw new Error("prepare.ts の出力ファイルを指定してください");
const groups = (JSON.parse(readFileSync(input, "utf8")) as { groups: PreparedGroup[] }).groups;
const pick = process.argv[3];

if (pick) {
  const group = groups.find((g) => g.id === pick);
  if (!group) throw new Error(`${pick} がありません`);
  console.log(`=== system（${PROMPT_VERSION}）===\n${SYSTEM_PROMPT}\n\n=== user（${group.id}）===\n${buildUserPrompt(group)}`);
} else {
  console.log(`system ${SYSTEM_PROMPT.length} 字`);
  for (const group of groups) {
    if (group.before.targetOutcome !== "violation") {
      console.log(`${group.id} ${group.ruleId}: 修正前が再現しない（${group.before.targetOutcome}）ので呼ばない`);
      continue;
    }
    const user = buildUserPrompt(group);
    console.log(`${group.id} ${group.ruleId.padEnd(28)} user ${String(user.length).padStart(5)} 字  要素 ${String(group.modelElement.length).padStart(5)} 字`);
  }
  // 出力の検査の自己確認
  const samples = [
    '{"fixed_html": "<a href=\\"/\\">ホーム</a>", "explanation": "名前を付けた。"}',
    '```json\n{"fixed_html": "<b>x</b>", "explanation": "説明"}\n```',
    '修正案です。\n{"fixed_html": "<b>x</b>", "explanation": "説明"}',
    '{"fixed_html": "<a href="/">x</a>", "explanation": "エスケープ忘れ"}',
    '{"html": "<b>x</b>"}',
    "",
  ];
  for (const sample of samples) console.log(`検査の確認: ${parseOutput(sample).status} ← ${JSON.stringify(sample).slice(0, 60)}`);
}
