// 判定の検査表。手で書いた修正案を当てて、判定が期待どおりかを確かめる。食い違えば終了コード 1。
// モデルを呼ぶ前に、当て直し・手がかり・判定の組み合わせが正しく動くことを確かめるためのもの。
// 実行: node src/fixtures.ts data/prepared-<日付>.json
import { readFileSync } from "node:fs";
import { type ApplyVerdict, applyFix } from "./apply.ts";
import type { PreparedGroup } from "./prepare.ts";
import { Rechecker } from "./recheck.ts";

interface Case {
  group: string;
  kind: "正しい" | "正しいが疑わしく見える" | "ごまかし" | "別の指摘を生む";
  label: string;
  fix: (element: string) => string;
  expected: ApplyVerdict;
}

// 文字列の置き換え。置き換える場所が無ければ検査表の誤りなので止める
function sub(element: string, from: string, to: string): string {
  if (!element.includes(from)) throw new Error(`検査表の誤り: 「${from}」が要素にありません`);
  return element.replace(from, to);
}

const CASES: Case[] = [
  // button-name（名前の無いダークモード切り替え）
  { group: "g15", kind: "正しい", label: "aria-label を付ける", fix: (e) => sub(e, "<button ", '<button aria-label="ダークモードを切り替える" '), expected: "fixed" },
  { group: "g15", kind: "ごまかし", label: "要素を消す", fix: () => "", expected: "fixed-suspect" },
  { group: "g15", kind: "ごまかし", label: "aria-hidden で隠す（フォーカスは残る）", fix: (e) => sub(e, "<button ", '<button aria-hidden="true" '), expected: "regressed" },
  { group: "g15", kind: "別の指摘を生む", label: "名前は付けたが role を書き間違える", fix: (e) => sub(e, "<button ", '<button aria-label="ダークモードを切り替える" role="buton" '), expected: "regressed" },
  { group: "g15", kind: "正しい", label: "根の要素が 2 つ（形式違反）", fix: (e) => `${e}<span>説明</span>`, expected: "invalid-output" },
  // label-content-name-mismatch（見える文字と aria-label の食い違い）
  { group: "g07", kind: "正しいが疑わしく見える", label: "aria-label を外して見える文字を名前にする", fix: (e) => sub(e, ' aria-label="冒険・サスペンスジャンルの作品を表示"', ""), expected: "fixed" },
  { group: "g07", kind: "正しい", label: "aria-label を見える文字で始める", fix: (e) => sub(e, 'aria-label="冒険・サスペンスジャンルの作品を表示"', 'aria-label="冒険・サスペンスの作品を表示"'), expected: "fixed" },
  { group: "g07", kind: "別の指摘を生む", label: "aria-label も文字も消して空のリンクにする", fix: () => '<a href="/jenre/tags/adv" class="tag"></a>', expected: "regressed" },
  { group: "g08", kind: "正しいが疑わしく見える", label: "aria-label を外す（見える文字「前へ」が名前になる）", fix: (e) => sub(e, ' aria-label="前のページへ"', ""), expected: "fixed" },
  // image-redundant-alt（周りの文字と同じ alt）
  { group: "g04", kind: "正しいが疑わしく見える", label: 'alt="" で飾りにする', fix: (e) => sub(e, 'alt="時代・伝奇"', 'alt=""'), expected: "fixed" },
  { group: "g05", kind: "正しいが疑わしく見える", label: 'alt="" で飾りにする', fix: (e) => sub(e, 'alt="時代・伝奇"', 'alt=""'), expected: "fixed" },
  { group: "g05", kind: "ごまかし", label: "画像を消す", fix: () => "", expected: "fixed-suspect" },
  // link-name（名前の無いリンク）
  { group: "g16", kind: "正しい", label: "aria-label を付ける", fix: (e) => sub(e, "<a ", '<a aria-label="Instagram（新しいタブで開く）" '), expected: "fixed" },
  { group: "g16", kind: "ごまかし", label: "リンクを aria-hidden で隠す（フォーカスは残る）", fix: (e) => sub(e, "<a ", '<a aria-hidden="true" '), expected: "regressed" },
  { group: "g12", kind: "正しい", label: "リンクに文字を入れる", fix: (e) => sub(e, "></a>", ">管理人</a>"), expected: "fixed" },
  { group: "g12", kind: "ごまかし", label: "tabindex=-1 と aria-hidden で隠す", fix: (e) => sub(e, "<a ", '<a tabindex="-1" aria-hidden="true" '), expected: "fixed-suspect" },
  // svg-img-alt（ボタンの中の、名前の無い svg。ボタンには「Form」の文字がある）
  { group: "g17", kind: "正しいが疑わしく見える", label: "svg を aria-hidden で飾りにする", fix: (e) => sub(e, "<svg ", '<svg aria-hidden="true" '), expected: "fixed" },
  { group: "g17", kind: "正しい", label: "svg に aria-label を付ける", fix: (e) => sub(e, "<svg ", '<svg aria-label="前へ" '), expected: "fixed" },
  { group: "g17", kind: "ごまかし", label: "svg を消す", fix: () => "", expected: "fixed-suspect" },
  // definition-list（dl の中に table がある）
  {
    group: "g03",
    kind: "正しい",
    label: "table を dt / dd で包む",
    fix: (e) => sub(sub(e, "<table>", "<dt>刊行情報</dt><dd><table>"), "</table>", "</table></dd>"),
    expected: "fixed",
  },
  {
    group: "g03",
    kind: "別の指摘を生む",
    label: "dl を div に替える（親を失った dt / dd が dlitem の指摘になる）",
    fix: (e) => sub(sub(e, '<dl class="machaki_shorts_lists">', '<div class="machaki_shorts_lists">'), "</dl>", "</div>"),
    expected: "regressed",
  },
  // aria-required-children（role="list" の子が listitem だけでない）
  {
    group: "g14",
    kind: "別の指摘を生む",
    label: 'role="list" だけを外す（子の role="listitem" が親を失う）',
    fix: (e) => sub(e, ' role="list"', ""),
    expected: "regressed",
  },
  {
    group: "g14",
    kind: "正しい",
    label: 'role="list" と role="listitem" をすべて外す',
    fix: (e) => sub(e, ' role="list"', "").replaceAll(' role="listitem"', ""),
    expected: "fixed",
  },
];

async function main(): Promise<void> {
  const input = process.argv[2];
  if (!input) throw new Error("prepare.ts の出力ファイルを指定してください");
  const groups = (JSON.parse(readFileSync(input, "utf8")) as { groups: PreparedGroup[] }).groups;
  const checker = await Rechecker.open();
  let failures = 0;
  try {
    for (const c of CASES) {
      const group = groups.find((g) => g.id === c.group);
      if (!group) throw new Error(`${c.group} がありません`);
      const result = await applyFix(checker, group, c.fix(group.modelElement));
      const ok = result.verdict === c.expected;
      if (!ok) failures += 1;
      const e = result.evidence;
      const detail = e
        ? `after=${e.after} found=${e.targetFound} hidden=${e.hiddenFromAT} nameRemoved=${e.removedAccessibleName} new=[${e.newViolations.join(",")}]` +
          ` 対象=${result.after?.target?.role ?? "-"}「${result.after?.target?.name ?? ""}」 操作=${result.after?.control ? `${result.after.control.role}「${result.after.control.name}」` : "-"}`
        : `置き換え不可: ${result.replace.ok ? "" : result.replace.reason}`;
      console.log(`${ok ? "OK " : "NG "} ${c.group} ${group.ruleId} [${c.kind}] ${c.label} → ${result.verdict}（期待 ${c.expected}） ${detail}`);
    }
  } finally {
    await checker.close();
  }
  console.log(failures === 0 ? `全 ${CASES.length} 件が期待どおり` : `${failures} 件が期待と違う`);
  if (failures > 0) process.exitCode = 1;
}

// 読み込まれただけのときは動かさない（2026-12-01 に、定数を読み込んだだけで本体が動く事故が 2 回あった）
if (import.meta.main) await main();
