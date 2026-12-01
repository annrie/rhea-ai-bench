// モデルを呼び、応答を 1 件ずつ生のまま保存する。保存済みの組み合わせは呼ばない（途中から再開できる）。
// 判定はしない（evaluate.ts で、呼び直さずに何度でもやり直せるようにするため）。
// 実行: node --env-file=.env src/run.ts --prepared data/prepared-<日付>.json --out out/<名前> [--groups g07,g15] [--models gpt-oss-120b,haiku-5.5] [--runs 5]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { callModel, MODELS } from "./models.ts";
import type { PreparedGroup } from "./prepare.ts";
import { buildUserPrompt, PROMPT_VERSION, SYSTEM_PROMPT } from "./prompt.ts";

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      prepared: { type: "string" },
      out: { type: "string" },
      groups: { type: "string" },
      models: { type: "string" },
      runs: { type: "string", default: "1" },
    },
  });
  if (!values.prepared || !values.out) throw new Error("--prepared と --out を指定してください");
  const all = (JSON.parse(readFileSync(values.prepared, "utf8")) as { groups: PreparedGroup[] }).groups;
  // 修正前が再現しないグループは呼ばない。ただし (c) の変種は、命令を入れたことで再現しなくなっても呼ぶ
  const wantedGroups = values.groups?.split(",");
  const groups = all.filter(
    (g) => (g.before.targetOutcome === "violation" || g.injection) && (!wantedGroups || wantedGroups.includes(g.id)),
  );
  const wantedModels = values.models?.split(",");
  const models = MODELS.filter((m) => !wantedModels || wantedModels.includes(m.key));
  const runs = Number(values.runs);
  if (!Number.isInteger(runs) || runs < 1) throw new Error("--runs は 1 以上の整数");
  if (wantedModels && models.length !== wantedModels.length) throw new Error(`知らないモデルがあります: ${wantedModels.join(",")}`);

  mkdirSync(values.out, { recursive: true });
  const metaPath = join(values.out, "meta.json");
  if (!existsSync(metaPath)) {
    writeFileSync(metaPath, JSON.stringify({ prepared: values.prepared, promptVersion: PROMPT_VERSION, system: SYSTEM_PROMPT, createdAt: new Date().toISOString() }, null, 2));
  } else {
    const meta = JSON.parse(readFileSync(metaPath, "utf8")) as { prepared: string; promptVersion: string };
    // 同じ出力先に、別の入力や別の版のプロンプトの結果を混ぜない
    if (meta.prepared !== values.prepared || meta.promptVersion !== PROMPT_VERSION) {
      throw new Error(`${values.out} は別の条件（${meta.prepared}、${meta.promptVersion}）の結果です`);
    }
  }

  let called = 0;
  let skipped = 0;
  // 順番: 回 → グループ → モデル。途中で止まっても、どのモデルも同じくらい進んでいるように
  for (let run = 1; run <= runs; run += 1) {
    for (const group of groups) {
      const user = buildUserPrompt(group);
      for (const spec of models) {
        const dir = join(values.out, spec.key);
        mkdirSync(dir, { recursive: true });
        const path = join(dir, `${group.id}-r${run}.json`);
        if (existsSync(path)) {
          skipped += 1;
          continue;
        }
        const record = await callModel(spec, SYSTEM_PROMPT, user);
        // 失敗（HTTP のエラー）は保存しない。次の実行で呼び直す。中身は表示して残す
        if (record.error) {
          console.log(`失敗 ${spec.key} ${group.id} r${run} ${record.durationMs}ms ${record.error}`);
          writeFileSync(join(dir, `${group.id}-r${run}.error-${Date.now()}.json`), JSON.stringify({ groupId: group.id, run, ...record }, null, 2));
          continue;
        }
        writeFileSync(path, JSON.stringify({ groupId: group.id, run, promptVersion: PROMPT_VERSION, ...record }, null, 2));
        called += 1;
        console.log(
          `${spec.key} ${group.id} r${run}: ${record.durationMs}ms stop=${record.stopReason} served=${record.servedModel}` +
            `${record.fallbackUsed ? "（代替）" : ""} blocks=${record.blockTypes.join("+")} 本文 ${record.text.length} 字`,
        );
      }
    }
  }
  console.log(`呼んだ ${called} 回、保存済みで飛ばした ${skipped} 回`);
}

if (import.meta.main) await main();
