// 比べる 5 モデルと、それぞれの呼び方。
// どのモデルにもサンプリングの設定（temperature など）は送らない（Haiku 5.5・Sonnet 5.5 は既定以外で 400 になるため、そろえて「既定のまま」）。
import type Anthropic from "@anthropic-ai/sdk";
import { claudeClient, SAKURA_BASE_URL, sakuraClient } from "./clients.ts";

export interface ModelSpec {
  key: string; // 結果のファイル名に使う短い名前
  model: string; // API に渡すモデル名
  provider: "sakura" | "claude";
  api: "messages" | "chat-completions";
  maxTokens: number;
  effort?: "low" | "medium" | "high"; // Claude だけ。既定の値を明示して記録する
  fallbacks?: "default"; // Claude Sonnet 5.5 だけ（Haiku 5.5 にはサーバー側の代替が無い）
}

export const MODELS: ModelSpec[] = [
  // AI Engine の推論モデルは、考える分も出力に入るので大きめにする
  { key: "gpt-oss-120b", model: "gpt-oss-120b", provider: "sakura", api: "messages", maxTokens: 16_000 },
  { key: "kimi-k2.7-code", model: "preview/Kimi-K2.7-Code", provider: "sakura", api: "messages", maxTokens: 16_000 },
  // コンテキスト 4,096 の中に入力と出力の両方が入る。パイロットで prompt は約 0.2 トークン/字だった。入りきらない 400 は「入らない」として数える
  { key: "llm-jp-3.1", model: "llm-jp-3.1-8x13b-instruct4", provider: "sakura", api: "chat-completions", maxTokens: 2_000 },
  { key: "haiku-5.5", model: "claude-haiku-5-5", provider: "claude", api: "messages", maxTokens: 16_000, effort: "medium" },
  { key: "sonnet-5.5", model: "claude-sonnet-5-5", provider: "claude", api: "messages", maxTokens: 16_000, effort: "high", fallbacks: "default" },
];

// SDK の再試行と時間切れ。AI Engine は 1 リクエストを約 5 分で打ち切る
export const MAX_RETRIES = 2;
export const TIMEOUT_MS = 330_000;

// 1 回の呼び出しの記録（生の応答を含む）
export interface CallRecord {
  modelKey: string;
  requestedModel: string;
  servedModel: string | null; // 実際に答えたモデル（Claude は response.model、AI Engine は応答の model）
  fallbackUsed: boolean; // Claude のサーバー側の代替が動いたか（usage.iterations に fallback_message がある）
  startedAt: string;
  durationMs: number;
  stopReason: string | null; // Messages の stop_reason、chat/completions の finish_reason
  text: string; // 本文（text ブロックだけをつなげたもの）
  blockTypes: string[]; // 応答のブロックの種類（thinking などが混ざるかを見る）
  usage: unknown;
  request: { maxTokens: number; effort?: string; fallbacks?: string; maxRetries: number; timeoutMs: number };
  error: string | null;
  raw: unknown;
}

export async function callModel(spec: ModelSpec, system: string, user: string): Promise<CallRecord> {
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const request = {
    maxTokens: spec.maxTokens,
    ...(spec.effort ? { effort: spec.effort } : {}),
    ...(spec.fallbacks ? { fallbacks: spec.fallbacks } : {}),
    maxRetries: MAX_RETRIES,
    timeoutMs: TIMEOUT_MS,
  };
  const base = { modelKey: spec.key, requestedModel: spec.model, startedAt, request };
  try {
    if (spec.api === "chat-completions") return { ...base, ...(await callChatCompletions(spec, system, user)), durationMs: Date.now() - started, error: null };
    const response = await callMessages(spec, system, user);
    const content = response.content as Array<{ type: string; text?: string }>;
    const iterations = (response.usage as { iterations?: Array<{ type: string }> | null }).iterations ?? [];
    return {
      ...base,
      servedModel: response.model,
      fallbackUsed: iterations.some((entry) => entry.type === "fallback_message"),
      durationMs: Date.now() - started,
      stopReason: response.stop_reason,
      text: content.flatMap((block) => (block.type === "text" && block.text ? [block.text] : [])).join(""),
      blockTypes: content.map((block) => block.type),
      usage: response.usage,
      error: null,
      raw: response,
    };
  } catch (error) {
    return {
      ...base,
      servedModel: null,
      fallbackUsed: false,
      durationMs: Date.now() - started,
      stopReason: null,
      text: "",
      blockTypes: [],
      usage: null,
      error: describeError(error),
      raw: null,
    };
  }
}

async function callMessages(spec: ModelSpec, system: string, user: string): Promise<Anthropic.Beta.BetaMessage> {
  const client = spec.provider === "claude" ? claudeClient() : sakuraClient();
  const options = { maxRetries: MAX_RETRIES, timeout: TIMEOUT_MS };
  const messages = [{ role: "user" as const, content: user }];
  if (spec.provider === "sakura") {
    return (await client.messages.create({ model: spec.model, max_tokens: spec.maxTokens, system, messages }, options)) as unknown as Anthropic.Beta.BetaMessage;
  }
  return client.beta.messages.create(
    {
      model: spec.model,
      max_tokens: spec.maxTokens,
      system,
      messages,
      ...(spec.effort ? { output_config: { effort: spec.effort } } : {}),
      ...(spec.fallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: spec.fallbacks } : {}),
    },
    options,
  );
}

// llm-jp は Messages API が 404 なので、OpenAI 互換の chat/completions を fetch で呼ぶ（依存を増やさない）
async function callChatCompletions(
  spec: ModelSpec,
  system: string,
  user: string,
): Promise<Pick<CallRecord, "servedModel" | "fallbackUsed" | "stopReason" | "text" | "blockTypes" | "usage" | "raw">> {
  const token = process.env.SAKURA_AI_ENGINE_TOKEN;
  if (!token) throw new Error("SAKURA_AI_ENGINE_TOKEN が .env にありません");
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    const response = await fetch(`${SAKURA_BASE_URL}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        model: spec.model,
        max_tokens: spec.maxTokens,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await response.json().catch(() => null)) as {
      model?: string;
      choices?: Array<{ message?: { content?: string | null }; finish_reason?: string | null }>;
      usage?: unknown;
    } | null;
    if (response.ok && body) {
      const choice = body.choices?.[0];
      return {
        servedModel: body.model ?? null,
        fallbackUsed: false,
        stopReason: choice?.finish_reason ?? null,
        text: choice?.message?.content ?? "",
        blockTypes: ["chat-completion"],
        usage: body.usage ?? null,
        raw: body,
      };
    }
    lastError = new Error(`HTTP ${response.status}: ${JSON.stringify(body).slice(0, 500)}`);
    // 4xx（入りきらない、など）は再試行しない。429 と 5xx だけ少し待って再試行する
    if (response.status < 500 && response.status !== 429) break;
    await new Promise((resolve) => setTimeout(resolve, 2_000 * (attempt + 1)));
  }
  throw lastError;
}

function describeError(error: unknown): string {
  if (error && typeof error === "object" && "status" in error && "message" in error) {
    return `HTTP ${String((error as { status: unknown }).status)}: ${String((error as { message: unknown }).message)}`;
  }
  return error instanceof Error ? error.message : String(error);
}
