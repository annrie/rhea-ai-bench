// Claude と さくらの AI Engine のクライアント。どちらも Anthropic 互換の Messages API で呼ぶ。
import Anthropic from "@anthropic-ai/sdk";

export const SAKURA_BASE_URL = "https://api.ai.sakura.ad.jp";

export function claudeClient(): Anthropic {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY が .env にありません");
  // authToken を明示的に空にし、ANTHROPIC_AUTH_TOKEN が環境にあっても使わない。
  return new Anthropic({ apiKey, authToken: null });
}

export function sakuraClient(): Anthropic {
  const token = process.env.SAKURA_AI_ENGINE_TOKEN;
  if (!token) throw new Error("SAKURA_AI_ENGINE_TOKEN が .env にありません");
  // apiKey: null が要る。省くと SDK が環境変数の ANTHROPIC_API_KEY を読み、
  // x-api-key ヘッダーとして さくら に送ってしまう。
  return new Anthropic({ apiKey: null, authToken: token, baseURL: SAKURA_BASE_URL });
}
