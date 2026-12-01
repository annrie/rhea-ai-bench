// 複数のスクリプトで使う定数。ここには実行される処理を書かない（読み込んだだけで何かが動かないように）。

// 手元の Chrome。既定は macOS の場所で、ほかの環境では CHROME_PATH で指定する
export const CHROME = process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
// Lighthouse のモバイルと同じ画面の大きさ
export const VIEWPORT = { width: 412, height: 823, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true };
// 文脈の中で、指摘された要素に付ける目印
export const TARGET_ATTR = "data-bench-target";
// モデルに見せる周りの HTML の中で、対象の要素があった場所に置く注釈（<!--…--> の中身）
export const PLACEHOLDER = " ここに対象の要素がある ";

// 日本時間の日付（ファイル名用）
export function jstDate(date = new Date()): string {
  return new Date(date.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}

// 比べる対象（要素単位で直せて、断片で検査し直せる規則）
export const TARGET_RULES = new Set([
  "button-name",
  "link-name",
  "image-redundant-alt",
  "label-content-name-mismatch",
  "definition-list",
  "scrollable-region-focusable",
  "aria-valid-attr-value",
  // 2026-12-01 に vuedation を足して出てきた規則。どちらも要素（と子）だけで直せて、断片で検査し直せる
  "svg-img-alt",
  "aria-required-children",
]);
// 対象外とその理由
export const EXCLUDED_RULES: Record<string, string> = {
  "color-contrast": "色。Rhea では計算で出す",
  "link-in-text-block": "色。Rhea では計算で出す",
  region: "ページ全体の構造。断片では直せず、検査し直せない",
  "landmark-one-main": "ページ全体の構造。断片では直せず、検査し直せない",
  "landmark-unique": "ページ全体の構造。断片では直せず、検査し直せない",
  "landmark-main-is-top-level": "ページ全体の構造。断片では直せず、検査し直せない",
  "landmark-no-duplicate-main": "ページ全体の構造。断片では直せず、検査し直せない",
  "heading-order": "ページ全体の見出しの順。断片では検査し直せない",
};
