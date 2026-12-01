// HTML の断片を何も無いページに置き、axe-core と Chrome のアクセシビリティツリーで調べ直す。
// 外への通信はすべて止める（モデルが書いた HTML も描くため）。
// 断片は inert な <template> で読み、script などの要素と on* 属性・javascript: の URL を DOM の上で除いてから差し込む
// （2026-12-01 まで使っていた正規表現は、属性の前の空白が 1 つだと on* を残していた）。
import axe from "axe-core";
import puppeteer, { type Browser, type CDPSession, type Page } from "puppeteer-core";
import { CHROME, EXCLUDED_RULES, TARGET_ATTR, VIEWPORT } from "./shared.ts";

// violation: 指摘が出た / pass: 規則に合格 / inapplicable: 規則の対象にならない
// incomplete: axe-core が判定を保留 / no-target: 目印の要素が見つからない
export type RecheckOutcome = "violation" | "pass" | "inapplicable" | "incomplete" | "no-target";

// 収集（collect.ts）と同じタグ
export const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"];

// Chrome のアクセシビリティツリーで見た、1 つの要素の姿
export interface AxInfo {
  tag: string;
  role: string; // Chrome の役割（例: "button"、"link"、"image"、"none"）
  name: string; // 計算された名前
  ignored: boolean; // Chrome のツリーで省かれている（意味の無い div のように、隠していなくても省かれることがある）
  ignoredReasons: string[]; // 省かれた理由（例: "ariaHiddenElement"、"presentationalRole"、"emptyAlt"、"notRendered"）
}

// ある時点の断片の状態
export interface DocState {
  targetOutcome: RecheckOutcome; // 目印の要素に、直す対象の規則だけを当てた結果
  target: AxInfo | null; // 目印の要素
  control: AxInfo | null; // 目印の要素を含む、いちばん近い操作できる要素（自分自身を含む）。無ければ null
  ruleCounts: Record<string, number>; // 断片全体に、対象外（色・ページ構造）を除く全規則を当てたときの、規則ごとの指摘の数
}

// モデルの HTML で目印の要素を置き換えた結果
export type ReplaceResult =
  | { ok: true }
  | { ok: false; reason: "no-target" | "no-root" | "multiple-roots" | "text-outside-root" };

const CONTROL_SELECTOR =
  'a[href], button, input, select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="menuitem"], [role="tab"], [role="switch"], [tabindex]';
const CONTROL_ATTR = "data-bench-control";

export class Rechecker {
  private readonly browser: Browser;
  private readonly page: Page;
  private readonly cdp: CDPSession;

  private constructor(browser: Browser, page: Page, cdp: CDPSession) {
    this.browser = browser;
    this.page = page;
    this.cdp = cdp;
  }

  static async open(): Promise<Rechecker> {
    const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
    const page = await browser.newPage();
    await page.setViewport(VIEWPORT);
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      // about:blank と data: 以外は止める
      const url = request.url();
      if (url.startsWith("data:") || url === "about:blank") void request.continue();
      else void request.abort();
    });
    // 念のため。ダイアログが開くと、以降の操作が止まる
    page.on("dialog", (dialog) => void dialog.dismiss());
    const cdp = await page.createCDPSession();
    await cdp.send("Accessibility.enable");
    return new Rechecker(browser, page, cdp);
  }

  async close(): Promise<void> {
    await this.browser.close();
  }

  // 空のページを作り、html を除毒してから <main> に差し込む
  async load(html: string): Promise<void> {
    await this.page.setContent(
      '<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>recheck</title></head><body><main></main></body></html>',
      { waitUntil: "load", timeout: 30_000 },
    );
    await this.page.addScriptTag({ content: axe.source });
    await this.page.addScriptTag({ content: BROWSER_HELPERS });
    await this.page.evaluate((source: string) => {
      const w = window as unknown as Helpers;
      const fragment = w.__benchParse(source);
      document.querySelector("main")!.replaceChildren(fragment);
    }, html);
  }

  // 差し込んだ断片を、モデルに見せる形にそろえる（data-v-* を除き、長い srcset・sizes・d を縮める）。目印は残す
  async normalizeLoaded(): Promise<void> {
    await this.page.evaluate(() => {
      for (const element of document.querySelectorAll("main *")) {
        for (const attr of [...element.attributes]) {
          if (attr.name.startsWith("data-v-")) element.removeAttribute(attr.name);
          else if (["srcset", "sizes", "d"].includes(attr.name) && attr.value.length > 40) element.setAttribute(attr.name, "…");
        }
      }
    });
  }

  // 今の <main> の中身（目印つき）
  async html(): Promise<string> {
    return this.page.evaluate(() => document.querySelector("main")!.innerHTML);
  }

  // モデルに見せる 2 つ: 目印の要素（目印を外したもの）と、その場所を注釈に替えた周り
  async modelView(placeholder: string): Promise<{ element: string; context: string } | null> {
    return this.page.evaluate(
      (attr: string, note: string) => {
        const main = document.querySelector("main")!.cloneNode(true) as HTMLElement;
        const target = main.querySelector(`[${attr}]`);
        if (!target) return null;
        target.removeAttribute(attr);
        const element = target.outerHTML;
        target.replaceWith(document.createComment(note));
        return { element, context: main.innerHTML };
      },
      TARGET_ATTR,
      placeholder,
    );
  }

  // 目印の要素を、モデルの HTML で置き換える。根の要素がちょうど 1 つのときだけ受け付け、そこに目印を付け直す
  async replaceTarget(fixedHtml: string): Promise<ReplaceResult> {
    return this.page.evaluate(
      (source: string, attr: string) => {
        const w = window as unknown as Helpers;
        const target = document.querySelector(`[${attr}]`);
        if (!target) return { ok: false, reason: "no-target" } as const;
        const fragment = w.__benchParse(source);
        const roots = [...fragment.childNodes];
        const elements = roots.filter((node) => node.nodeType === Node.ELEMENT_NODE) as Element[];
        const strayText = roots.some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim() !== "");
        if (elements.length === 0) return { ok: false, reason: "no-root" } as const;
        if (elements.length > 1) return { ok: false, reason: "multiple-roots" } as const;
        if (strayText) return { ok: false, reason: "text-outside-root" } as const;
        const root = elements[0]!;
        root.setAttribute(attr, "");
        target.replaceWith(root);
        return { ok: true } as const;
      },
      fixedHtml,
      TARGET_ATTR,
    );
  }

  // 目印の要素を消す（「要素を消した」修正案の扱い。置き換えの根が無いときに使う）
  async removeTarget(): Promise<void> {
    await this.page.evaluate((attr: string) => document.querySelector(`[${attr}]`)?.remove(), TARGET_ATTR);
  }

  // 今の断片の状態を調べる
  async state(ruleId: string): Promise<DocState> {
    const excluded = Object.keys(EXCLUDED_RULES);
    const axeResult = await this.page.evaluate(
      async (rule: string, attr: string, tags: string[], skip: string[]) => {
        const w = window as unknown as { axe: { run: (context: object, options: object) => Promise<any> } };
        const selector = `[${attr}]`;
        let targetOutcome: string;
        if (!document.querySelector(selector)) targetOutcome = "no-target";
        else {
          const result = await w.axe.run(
            { include: [[selector]] },
            { runOnly: { type: "rule", values: [rule] }, resultTypes: ["violations", "passes", "incomplete", "inapplicable"] },
          );
          if (result.violations.length > 0) targetOutcome = "violation";
          else if (result.incomplete.length > 0) targetOutcome = "incomplete";
          else if (result.passes.length > 0) targetOutcome = "pass";
          else targetOutcome = "inapplicable";
        }
        const rules = Object.fromEntries(skip.map((id) => [id, { enabled: false }]));
        const all = await w.axe.run(document, { runOnly: { type: "tag", values: tags }, rules, resultTypes: ["violations"] });
        const ruleCounts: Record<string, number> = {};
        for (const violation of all.violations) ruleCounts[violation.id] = violation.nodes.length;
        return { targetOutcome, ruleCounts };
      },
      ruleId,
      TARGET_ATTR,
      AXE_TAGS,
      excluded,
    );
    const target = await this.axInfo(`[${TARGET_ATTR}]`);
    // 操作できる要素に一時的な目印を付けて、ツリーから引く
    const hasControl = await this.page.evaluate(
      (attr: string, controlAttr: string, controlSelector: string) => {
        const control = document.querySelector(`[${attr}]`)?.closest(controlSelector);
        control?.setAttribute(controlAttr, "");
        return Boolean(control);
      },
      TARGET_ATTR,
      CONTROL_ATTR,
      CONTROL_SELECTOR,
    );
    const control = hasControl ? await this.axInfo(`[${CONTROL_ATTR}]`) : null;
    await this.page.evaluate((controlAttr: string) => document.querySelector(`[${controlAttr}]`)?.removeAttribute(controlAttr), CONTROL_ATTR);
    return { targetOutcome: axeResult.targetOutcome as RecheckOutcome, target, control, ruleCounts: axeResult.ruleCounts };
  }

  private async axInfo(selector: string): Promise<AxInfo | null> {
    const tag = await this.page.evaluate((s: string) => document.querySelector(s)?.tagName.toLowerCase() ?? null, selector);
    if (!tag) return null;
    const { root } = await this.cdp.send("DOM.getDocument", { depth: 0 });
    const { nodeId } = await this.cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector });
    const { nodes } = await this.cdp.send("Accessibility.getPartialAXTree", { nodeId, fetchRelatives: false });
    const node = nodes[0];
    if (!node) throw new Error(`アクセシビリティツリーに ${selector} がありません`);
    return {
      tag,
      role: String(node.role?.value ?? ""),
      name: String(node.name?.value ?? "").trim(),
      ignored: Boolean(node.ignored),
      ignoredReasons: (node.ignoredReasons ?? []).map((reason) => reason.name),
    };
  }
}

// ページの中で使う関数（文字列で差し込む）。
// __benchParse: inert な <template> で読み、危ない要素・属性を除いた DocumentFragment を返す
interface Helpers {
  __benchParse: (html: string) => DocumentFragment;
}
const BROWSER_HELPERS = `
window.__benchParse = function (html) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const fragment = template.content;
  const drop = "script, iframe, frame, frameset, object, embed, base, meta, link, portal";
  for (const element of [...fragment.querySelectorAll(drop)]) element.remove();
  for (const element of fragment.querySelectorAll("*")) {
    for (const attr of [...element.attributes]) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on") || name === "srcdoc") element.removeAttribute(attr.name);
      else if (/^\\s*javascript:/i.test(attr.value)) element.removeAttribute(attr.name);
    }
  }
  return document.importNode(fragment, true);
};
`;

// 要素そのもの（文脈なし）に目印を付ける
export function markElement(outerHtml: string): string {
  return outerHtml.replace(/^<([a-zA-Z0-9-]+)/, `<$1 ${TARGET_ATTR}=""`);
}
