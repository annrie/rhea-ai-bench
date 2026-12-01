// 使えるモデルの確認。Claude は Models API（無料）で一覧を見るだけ。
// AI Engine は各モデルに短い質問を 1 回ずつ送る（無償枠を 3 回使う）。
// 実行: node --env-file=.env src/check-access.ts
import Anthropic from "@anthropic-ai/sdk";
import { claudeClient, sakuraClient } from "./clients.ts";

const CLAUDE_WANTED = ["claude-haiku-5-5", "claude-sonnet-5-5"];
const SAKURA_MODELS = ["gpt-oss-120b", "llm-jp-3.1-8x13b-instruct4", "preview/Kimi-K2.7-Code"];

function describeError(error: unknown): string {
  if (error instanceof Anthropic.APIError) return `HTTP ${error.status ?? "?"}: ${error.message}`;
  if (error instanceof Error) return error.message;
  return String(error);
}

async function checkClaude(): Promise<void> {
  console.log("== Claude（Models API）");
  const client = claudeClient();
  const ids: string[] = [];
  for await (const model of client.models.list()) ids.push(model.id);
  for (const id of CLAUDE_WANTED) console.log(`${id}: ${ids.includes(id) ? "使える" : "一覧にない"}`);
  console.log(`（一覧の Haiku・Sonnet: ${ids.filter((id) => /haiku|sonnet/.test(id)).join(", ")}）`);
}

async function checkSakura(): Promise<void> {
  console.log("== さくらの AI Engine（各 1 回）");
  const client = sakuraClient();
  for (const model of SAKURA_MODELS) {
    const started = Date.now();
    try {
      const response = await client.messages.create({
        model,
        max_tokens: 1024,
        messages: [{ role: "user", content: "「接続できました」とだけ日本語で答えてください。" }],
      });
      const text = response.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("")
        .trim();
      console.log(
        `${model}: OK ${Date.now() - started}ms stop=${response.stop_reason} ` +
          `in=${response.usage.input_tokens} out=${response.usage.output_tokens} text=${JSON.stringify(text.slice(0, 60))}`,
      );
    } catch (error) {
      console.log(`${model}: 失敗 ${Date.now() - started}ms ${describeError(error)}`);
    }
  }
}

// --claude-only: AI Engine を呼ばない（無償枠を使わない）
const claudeOnly = process.argv.includes("--claude-only");
try {
  await checkClaude();
} catch (error) {
  console.log(`Claude の確認に失敗: ${describeError(error)}`);
}
if (!claudeOnly) await checkSakura();
