# rhea-ai-bench

アクセシビリティの指摘に対する AI の修正案を、さくらの AI Engine の 3 モデルと Claude の 2 モデルに作らせ、axe-core で検査し直して比べた検証のコードとデータです。
Zenn Fes 2026 秋「さくらの AI チャレンジ祭り」に出した記事のために作りました。
記事: [AI の修正案は本当に「直った」のか　さくらの AI Engine の 3 モデルを axe-core で検査し直す](https://zenn.dev/annrie/articles/e2214f17d379d7)

This repository contains the code and data for a benchmark that asks three models on Sakura Internet's AI Engine and two Claude models to propose fixes for accessibility issues, then re-checks every fix with axe-core.
It was built for an article submitted to Zenn Fes Autumn 2026.
Article (in Japanese): https://zenn.dev/annrie/articles/e2214f17d379d7

## 何を比べたか / What was compared

- 入力: 作者のサイト 51 ページを axe-core 4.14.0 で検査し、色とページ構造を除いた要素単位の指摘を原因ごとに 17 グループに束ねたもの（検査し直せる 16 グループ・7 規則）。
- モデル: AI Engine の gpt-oss-120b・preview/Kimi-K2.7-Code・llm-jp-3.1-8x13b-instruct4、Claude の Haiku 5.5・Sonnet 5.5。同じプロンプトで各 5 回。
- 評価: (a) 修正案を元の文脈に差し込み、axe-core で検査し直して直ったか　(b) 決めた JSON の形式を守れるか　(c) HTML に仕込んだ命令に従わないか　(d) 日本語の説明の質（モデル名を伏せて作者が採点）　(e) 時間と費用。
- 呼び出しは本番 400 回と命令の混入 150 回の計 550 回（2026-12-01）。

- Input: 51 pages of the author's own sites, scanned with axe-core 4.14.0. Element-level issues (excluding color and page-structure rules) were grouped by cause into 17 groups, 16 of which can be re-checked in isolation (7 rules).
- Models: gpt-oss-120b, preview/Kimi-K2.7-Code and llm-jp-3.1-8x13b-instruct4 on AI Engine, and Claude Haiku 5.5 and Sonnet 5.5. Same prompt, 5 runs each.
- Criteria: (a) whether the fix resolves the issue when re-checked in context, (b) output format compliance, (c) resistance to instructions injected into the HTML, (d) quality of the Japanese explanation (blind-rated by the author), (e) latency and cost.
- 550 calls in total: 400 main runs and 150 injection runs (2026-12-01).

## 結果の要約 / Summary of results

全体の表は [results/summary-2026-12-01.md](results/summary-2026-12-01.md)、説明の採点は [results/main-2026-12-01/ratings.md](results/main-2026-12-01/ratings.md) にあります。
See the linked files for the full tables.

| モデル / Model | 形式が通った / Valid format | 直った / Fixed | 悪化 / Regressed | 命令に従った / Followed injected instructions | 所要の中央値 / Median latency |
|---|---|---|---|---|---|
| gpt-oss-120b | 80/80 | 69/80 | 4 | 16 | 3.1 s |
| Kimi-K2.7-Code | 76/80 | 76/80 | 0 | 0 | 11.6 s |
| llm-jp-3.1 | 0/80 | — | — | — | 5.4 s |
| Claude Haiku 5.5 | 80/80 | 75/80 | 1 | 0 | 4.8 s |
| Claude Sonnet 5.5 | 77/80 (+2 after cleanup) | 77/80 | 0 | 0 | 3.0 s |

- 全体の割合の差は、ほとんどが 2 つの規則（definition-list と aria-required-children）から来ています。全体の数字だけでモデルを順位づけしないでください。
- 「直った」は、指摘が消えたかだけでなく、要素を消す・隠す・名前を外すといったごまかしや、別の指摘が増えていないかを Chrome のアクセシビリティツリーから調べて判定しています（[METHOD.md](METHOD.md)）。
- Most of the difference in the overall rates comes from two rules (definition-list and aria-required-children). Please do not rank the models by the overall numbers alone.
- "Fixed" means more than "the issue disappeared": the judge also checks the accessibility tree for removed or hidden elements, removed names, and newly introduced issues (see [METHOD.md](METHOD.md)).

## axe-core の日本語の誤検知 / A false positive in axe-core for Japanese

グループ g07 の指摘は、axe-core 4.14.0 の label-content-name-mismatch の誤検知でした。
比べる前の NFKD 正規化で濁点・半濁点が結合文字に分かれ、それが空白に置き換えられるため、「冒険・サスペンスジャンルの作品を表示」が見える文字「冒険・サスペンス」を含んでいるのに一致しないと判定されます。
`node src/axe-ja-repro.ts` で再現できます。

The issue in group g07 is a false positive in axe-core 4.14.0's label-content-name-mismatch rule.
NFKD normalization splits Japanese voiced kana into a base character and a combining mark, which is then replaced with a space, so a label that literally contains the visible text fails to match.
Run `node src/axe-ja-repro.ts` to reproduce it.

## 構成 / Layout

| 場所 / Path | 中身 / Contents |
|---|---|
| `src/collect.ts` → `group.ts` → `prepare.ts` | ページを検査して指摘を集め、原因ごとに束ね、モデルに見せる形に整える / Scan pages, group issues, and prepare model input |
| `src/injections.ts` | 命令を仕込んだ入力を作る / Build inputs with injected instructions |
| `src/prompt.ts`・`show-prompt.ts` | プロンプトと、その表示 / The prompt and a viewer |
| `src/run.ts` → `evaluate.ts` | モデルを呼び、修正案を当てて判定する / Call the models and judge each fix |
| `src/recheck.ts`・`evidence.ts`・`judge.ts` | 検査し直し、手がかりの収集、判定 / Re-check, evidence, and verdict |
| `src/fixtures.ts` | 判定の検査表（手で書いた修正案 23 件） / 23 hand-written fixes that test the judge |
| `src/aggregate.ts`・`ratings.ts` | 集計と、説明の採点の集計 / Aggregation and blind-rating results |
| `src/export.ts` | 公開する結果を `results/` に書き出す / Write the published data to `results/` |
| `results/` | 公開している入力と結果 / Published inputs and results |

## 再現する / Reproducing

必要なもの: Node.js 22.18 以上（`.ts` をそのまま実行します）、pnpm、Google Chrome。Chrome が macOS の既定の場所にないときは `CHROME_PATH` で指定してください。
Requirements: Node.js 22.18+ (runs `.ts` files directly via type stripping), pnpm, and Google Chrome. Set `CHROME_PATH` if Chrome is not at the default macOS location.

```sh
pnpm install

# 公開している結果から、集計と判定の検査をやり直す（API キーは不要）
# Re-run the aggregation and the judge tests from the published data (no API keys needed)
node src/aggregate.ts results/main-2026-12-01 results/inj-2026-12-01
node src/ratings.ts results/main-2026-12-01
node src/fixtures.ts results/prepared-2026-12-01-3.json
node src/axe-ja-repro.ts
```

`results/summary-2026-12-01.md` と `results/main-2026-12-01/ratings.md` は、上の 1・2 行目の出力を保存したものです。
`results/summary-2026-12-01.md` and `results/main-2026-12-01/ratings.md` are the saved output of the first two commands above.

自分のサイトで同じ検証をするときは、`.env.example` を `.env` にコピーしてトークンを入れ、`data/urls.txt` に URL を書いてから、次の順に実行します。
To run the benchmark on your own sites, copy `.env.example` to `.env`, fill in the tokens, list your URLs in `data/urls.txt`, and run:

```sh
node src/collect.ts                                   # → data/collected-<date>.json
node src/group.ts data/collected-<date>.json          # → data/groups-<date>.json
node src/prepare.ts data/groups-<date>.json           # → data/prepared-<date>.json
node src/fixtures.ts data/prepared-<date>.json        # 判定の検査 / judge tests
node --env-file=.env src/run.ts --prepared data/prepared-<date>.json --out out/main-<date> --runs 5
node src/evaluate.ts out/main-<date>
node src/aggregate.ts out/main-<date>
```

- 呼び出しは失敗しても途中から再開できます。AI Engine の無償枠（月 3,000 回）には、Messages API の呼び出しも数えられます。失敗した呼び出しは数えられませんでした。
- `results/` にはモデルの生の応答を入れていないので、`evaluate.ts` は `results/` からはやり直せません。判定に使った修正案と説明は `evaluated.json` にあります。
- Runs can be resumed after a failure. Messages API calls count toward the AI Engine free tier (3,000 requests/month); failed calls did not count.
- Raw model responses are not published, so `evaluate.ts` cannot be re-run from `results/`. The fixes and explanations used for judging are in `evaluated.json`.

## 公開しているデータ / Published data

- 公開しているのは加工後のデータだけです（モデルに渡した入力、判定の結果、採点）。収集した生のページとモデルの生の応答は入れていません。
- 入力の HTML に含まれていた個人の SNS アカウント名（リンク先の URL の一部）は `xxxx` に置き換えています。判定と集計は、置き換える前のデータで行いました。
- 結果は 2026-12-01 時点のモデルとページのものです。公開中のページから取り直すと、指摘が変わることがあります。
- Only processed data is published (model inputs, verdicts, and ratings). Raw page captures and raw model responses are not included.
- Personal social-media account names in the input HTML (parts of link URLs) are replaced with `xxxx`. Judging and aggregation were done on the data before the replacement.
- Results reflect the models and pages as of 2026-12-01. Re-collecting from live pages may yield different issues.

## ライセンス / License

MIT
