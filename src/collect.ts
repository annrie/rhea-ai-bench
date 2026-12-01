// 作者のサイトを手元の Chrome で開き、axe-core の指摘と、指摘された要素の完全な HTML・周りの文脈を取る。
// 実行: node src/collect.ts [URL の一覧のファイル（既定 data/urls.txt）]
// 出力: data/collected-<日付>.json
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import axe from "axe-core";
import puppeteer, { type Page } from "puppeteer-core";
import { CHROME, jstDate, TARGET_ATTR, VIEWPORT } from "./shared.ts";

// 文脈として写す HTML の上限（文字数）。これを超える祖先は使わない
const CONTEXT_LIMIT = 6000;
// 要素そのものの HTML の上限（文字数）
const ELEMENT_LIMIT = 8000;

export interface CollectedNode {
  target: string[];
  axeHtml: string; // axe-core が返した断片（途中で切れることがある）
  failureSummary: string;
  outerHtml: string | null; // 要素の完全な HTML（見つからないときは null）
  outerHtmlTruncated: boolean;
  contextHtml: string | null; // 目印つきの祖先の HTML
  contextDepth: number; // 何階層上の祖先か（0 は要素そのもの）
}

export interface CollectedViolation {
  ruleId: string;
  impact: string | null;
  help: string;
  helpUrl: string;
  tags: string[];
  nodes: CollectedNode[];
}

export interface CollectedPage {
  url: string;
  finalUrl: string;
  error: string | null;
  violations: CollectedViolation[];
}

function readUrls(path: string): string[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

async function collectPage(page: Page, url: string): Promise<CollectedPage> {
  try {
    await page.goto(url, { waitUntil: "networkidle2", timeout: 60_000 });
  } catch (error) {
    // 解析用のスクリプトなどで networkidle2 に届かないときは、load まで済んでいれば続ける
    const message = error instanceof Error ? error.message : String(error);
    if (!message.includes("timeout")) return { url, finalUrl: page.url(), error: message, violations: [] };
  }
  await page.addScriptTag({ content: axe.source });

  const violations = await page.evaluate(
    async (contextLimit: number, elementLimit: number, targetAttr: string) => {
      const w = window as unknown as { axe: { run: (context: Document, options: object) => Promise<any> } };
      const result = await w.axe.run(document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] },
        resultTypes: ["violations"],
      });
      return result.violations.map((violation: any) => ({
        ruleId: violation.id as string,
        impact: (violation.impact ?? null) as string | null,
        help: violation.help as string,
        helpUrl: violation.helpUrl as string,
        tags: violation.tags as string[],
        nodes: violation.nodes.map((node: any) => {
          const target = node.target as string[];
          // iframe や shadow DOM の中（target が 2 段以上）は、ここでは要素を引かない
          const element = target.length === 1 ? document.querySelector(target[0]!) : null;
          let outerHtml: string | null = null;
          let contextHtml: string | null = null;
          let contextDepth = 0;
          if (element) {
            outerHtml = element.outerHTML;
            element.setAttribute(targetAttr, "");
            let chosen: Element = element;
            let depth = 0;
            let ancestor = element.parentElement;
            while (ancestor && depth < 3 && ancestor !== document.body) {
              depth += 1;
              if (ancestor.outerHTML.length > contextLimit) break;
              chosen = ancestor;
              contextDepth = depth;
              ancestor = ancestor.parentElement;
            }
            contextHtml = chosen.outerHTML.length <= contextLimit ? chosen.outerHTML : null;
            element.removeAttribute(targetAttr);
          }
          const truncated = outerHtml !== null && outerHtml.length > elementLimit;
          return {
            target,
            axeHtml: node.html as string,
            failureSummary: (node.failureSummary ?? "") as string,
            outerHtml: truncated ? outerHtml!.slice(0, elementLimit) : outerHtml,
            outerHtmlTruncated: truncated,
            contextHtml,
            contextDepth,
          };
        }),
      }));
    },
    CONTEXT_LIMIT,
    ELEMENT_LIMIT,
    TARGET_ATTR,
  );
  return { url, finalUrl: page.url(), error: null, violations };
}

async function main(): Promise<void> {
  const urlFile = process.argv[2] ?? "data/urls.txt";
  const urls = readUrls(urlFile);
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
  const pages: CollectedPage[] = [];
  const version = await browser.version();
  try {
    const page = await browser.newPage();
    await page.setViewport(VIEWPORT);
    for (const url of urls) {
      const started = Date.now();
      const collected = await collectPage(page, url);
      pages.push(collected);
      const count = collected.violations.reduce((sum, v) => sum + v.nodes.length, 0);
      console.log(`${url}: ${collected.error ? `失敗 ${collected.error}` : `指摘 ${collected.violations.length} 規則・${count} 要素`} (${Date.now() - started}ms)`);
    }
  } finally {
    await browser.close();
  }
  // 同じ日の結果を上書きしない
  let out = `data/collected-${jstDate()}.json`;
  for (let n = 2; existsSync(out); n += 1) out = `data/collected-${jstDate()}-${n}.json`;
  writeFileSync(
    out,
    JSON.stringify(
      { collectedAt: new Date().toISOString(), axeVersion: axe.version, chrome: version, viewport: VIEWPORT, pages },
      null,
      2,
    ),
  );
  console.log(`書き出し: ${out}`);
}

// 読み込まれただけのときは動かさない（2026-12-01 に、定数を読み込んだだけで本体が動く事故が 2 回あった）
if (import.meta.main) await main();
