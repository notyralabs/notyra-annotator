# ストアへの公開

Chrome ウェブストアと Microsoft Edge アドオンに出すときの手順と、入力する文章。英語の欄は審査担当者が読むので、英語で入力する。

文章を変えるときは、実装、[PRIVACY.md](../PRIVACY.md)、この文書の 3 つが食い違わないようにする。食い違いは審査で却下される理由になる。

## 手順

Notyra は、許可した ID の拡張機能だけを受け付ける。先に ID を確定し、対応する Notyra を公開してから審査に出す。

1. `pnpm run package` で `package/notyra-annotator-<version>.zip` を作る。手動インストール版の ID を固定する `key` は、この ZIP には含まれない。
2. Chrome のデベロッパーダッシュボードと Edge の Partner Center に、同じ ZIP をアップロードする。
3. ストアの画面の入力を終え、審査に出す。

| ストア | 拡張機能の ID | 対応する Notyra | 備考 |
| --- | --- | --- | --- |
| [Chrome ウェブストア](https://chromewebstore.google.com/detail/notyra-annotator/giefmemidngfoliglekdfaimacebdjii) | `giefmemidngfoliglekdfaimacebdjii` | 4.2.0 以降 | `public/manifest.json` の `key` に、このストアの公開鍵を設定済み |
| [Edge アドオン](https://microsoftedge.microsoft.com/addons/detail/bcmdeeflhonooodhlcamfldinokahhej) | `bcmdeeflhonooodhlcamfldinokahhej` | 4.2.2 以降 | Partner Center の「CRX ID」。ストアのページの URL にも使う。Partner Center の管理画面の URL に含まれる「Product ID」は別のもので、どちらにも使えない |

両方のストアで公開している。Edge にも Chrome ウェブストアの拡張機能をインストールでき、ID は変わらない。

公開後に更新するときは、`public/manifest.json` の `version` を上げてから 1 を行う。

## 公開前の確認

- [ ] 最初に表示される同意の画面の内容が、実際に渡す情報と一致している（[Chrome の要件](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements)。ストアの説明文やプライバシーポリシーでは代わりにならない）
- [ ] ストア版の ID で、Chrome と Edge の両方から Notyra に接続できる
- [ ] プライバシーポリシーの URL を、ログインしていないブラウザーで開ける
- [ ] スクリーンショットに、個人情報や他者の著作物が写っていない

## 画像

| 画像 | 大きさ | Chrome | Edge |
| --- | --- | --- | --- |
| アイコン | 128 × 128 | ZIP に含まれる | 300 × 300 を推奨（128 × 128 以上） |
| スクリーンショット | 1280 × 800 | 必須。1～5 枚 | 任意。6 枚まで |
| 小さい宣伝用の画像 | 440 × 280 | 推奨 | 任意 |

スクリーンショットの候補: Web ページのハイライトとサイドパネル、PDF のハイライト、Notyra で開いた保存後のメモ。

## 掲載情報

名前と短い説明は、`public/_locales` の `name` と `description` が使われる。カテゴリは仕事効率化の分類から選ぶ。

### 説明（日本語）

```text
Web ページと PDF にハイライトやメモを付け、この PC の Notyra に Markdown で保存します。

【必要なもの】
無料の Markdown エディター Notyra（Windows / macOS / Linux）が必要です。拡張機能だけではメモを保存できません。macOS と Linux では、Notyra 4.3.0 以降を使ってください。Linux の Snap 版と Flatpak 版のブラウザーには対応していません。
https://github.com/notyralabs/notyra/releases/latest

【できること】
・文章を選び、5 色のハイライトとメモを付ける
・サイドパネルで、メモの一覧、編集、削除、該当する場所への移動
・許可したサイトで、次回からハイライトを自動で表示
・PDF を同梱のビューアで開き、文章にメモを付ける
・Notyra が起動していないときは、下書きとして一時的に残す
・メモは普通の Markdown ファイルになり、Notyra で編集や書き出しができる

【PDF について】
最初の説明に同意すると、PDF をこの拡張機能のビューアで開きます。サイドパネルでいつでもオフにできます。印刷や、パスワードの必要な PDF には、ブラウザー標準のビューアを使います。

【データの扱い】
メモを探して保存するために、ページのアドレス、題名、選択した文章、メモを、同じ PC の Notyra に渡します。自動表示を許可したサイトでは、ページを開くたびにアドレスを渡します。
開発者やほかのサーバーには送信しません。アカウント、広告、利用状況の分析もありません。

【使い始めるには】
1. Notyra の「設定 → ブラウザー連携」を有効にし、メモの保存先を選びます。
2. Web ページでこの拡張機能のアイコンを押します。
3. サイドパネルの説明を読み、「同意して始める」を押します。
4. 文章を選択し、「メモ」か「ハイライト」を押します。

ソースコード: https://github.com/notyralabs/notyra-annotator
```

### 説明（英語）

```text
Highlight and annotate web pages and PDFs, and save your notes as Markdown to Notyra on this PC.

WHAT YOU NEED
Notyra, a free Markdown editor for Windows, macOS and Linux. The extension cannot save notes by itself. On macOS and Linux, use Notyra 4.3.0 or later. On Linux, the Snap and Flatpak versions of browsers are not supported.
https://github.com/notyralabs/notyra/releases/latest

WHAT IT DOES
- Highlight text in five colors and add notes
- List, edit and delete notes in the side panel, and jump to where they belong
- Show your highlights automatically on the sites you allow
- Open PDFs in the bundled viewer and annotate their text
- Keep unsaved notes as temporary drafts while Notyra is not running
- Your notes are plain Markdown files that you can edit and export in Notyra

ABOUT PDFS
Once you agree to the notice shown on first use, the extension opens PDFs in its own viewer. You can turn this off at any time in the side panel. Printing and password-protected PDFs use the browser's standard viewer.

YOUR DATA
To find and save your notes, the extension passes the page's address, its title, the text you select and your notes to Notyra on the same PC. On sites where you allow automatic display, it passes the address each time you open a page.
Nothing is sent to the developer or to any other server. There are no accounts, ads or analytics.

GETTING STARTED
1. In Notyra, turn on Settings → Browser integration and choose where notes are saved.
2. Press the extension's icon on a web page.
3. Read the notice in the side panel and press Agree and start.
4. Select some text and press Annotate or Highlight.

Source code: https://github.com/notyralabs/notyra-annotator
```

## プライバシーへの取り組み

### Single purpose

```text
Highlight and annotate text on web pages and PDFs, and save the notes to the Notyra app on the same PC.
```

### Permission justification

| 権限 | 入力する文章 |
| --- | --- |
| `activeTab` | Lets the user annotate the current page after pressing the extension's icon, without granting access to any other page. |
| `scripting` | Injects the bundled script that shows the highlight buttons and draws highlights, on the page where the user pressed the icon and on sites the user allowed. No remote code is injected. |
| `nativeMessaging` | Notes are saved by the Notyra desktop app on the same PC. Native messaging is the only channel the extension uses to read and save them. |
| `sidePanel` | Shows the list of notes and the note editor next to the page. |
| `storage` | Keeps unsaved drafts in memory (storage.session) and remembers the last highlight color and that the user agreed to the data notice (storage.local). |
| Host permissions（任意） | Optional and never requested at install. When the user presses the icon on a site, the extension asks for that site only, so that existing highlights can be shown automatically on the next visit. The user can decline and still annotate, and can revoke it in the side panel. |

### Remote code

「いいえ、リモートコードを使用していません」を選ぶ。

```text
All code is included in the package. PDF.js is bundled unmodified, and the build verifies that it is byte-for-byte identical to the published package. The content security policy does not allow loading or connecting to anything outside the extension.
```

### Data usage

PC 内だけで処理するデータも申告の対象になる（[FAQ の 3](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)）。次の 2 つを選ぶ。

| 項目 | 理由 |
| --- | --- |
| Web history | ページのアドレスを Notyra に渡す |
| Website content | 選択した文章と、題名を Notyra に渡す |

ほかの項目は選ばない。3 つの確認事項（承認された用途以外での販売や譲渡をしない、単一の用途と関係のない目的に使わない、信用力の判断に使わない）は、すべて事実なのでチェックする。

プライバシーポリシーの URL は、公開した [PRIVACY.md](../PRIVACY.md) のページを指定する。

## 審査担当者向けの手順

Chrome は「テスト手順」、Edge は「Notes for certification」に入力する。Edge の欄は、Store listings の画面で「Publish」を押した後の「Submit your extension」の画面にある。4.2.2 は、両方のストア版の ID に対応した最初の Notyra。macOS と Linux には 4.3.0 から対応した。手順は、動作を多く確認している Windows で書いている。

```text
This extension saves notes to Notyra, a free and open-source desktop app for Windows, macOS and Linux. The steps below use Windows and Notyra 4.2.2 or later. No account is needed.

Set up Notyra
1. Download the file ending in _x64-setup.exe from https://github.com/notyralabs/notyra/releases/latest and install it.
2. Start Notyra and choose any folder when asked for a root folder.
3. Open Settings > Browser integration, turn it on, and choose a folder under "Where notes are saved".

Test on a web page
4. Open any article and press the extension's icon. On first use, the side panel explains what data is passed to Notyra. Nothing is passed, and PDFs keep opening in the browser's own viewer, until you press "Agree and start".
5. Press "Agree and start". The side panel shows "Connected to Notyra".
6. Select some text, press "Annotate" above the selection, type a note and save it. The text is highlighted.
7. In Notyra, open the folder you chose. The note is there as a Markdown file.
8. Press the extension's icon again. The browser asks to allow this site; you can accept or decline. If you accept, reload the page: the highlight appears without pressing the icon.

Test on a PDF
9. After agreeing in step 5, open any PDF that contains text. It opens in the extension's viewer, declared with "mime_types_handler".
10. Select some text and add a note in the same way. The viewer can be turned off with the checkbox in the side panel.

Without Notyra
11. Quit Notyra and try to save a note. The side panel says that Notyra is not running and keeps the note as a draft.

The extension makes no network requests of its own. It communicates only with Notyra on the same PC through native messaging.
```

文字数の制限で入らないときは、次の短い版（500 文字以内）を使う。

```text
Needs Notyra (free, no account). On Windows, install the _x64-setup.exe file: https://github.com/notyralabs/notyra/releases/latest
1. Start Notyra and choose any folder. Turn on Settings > Browser integration and choose a folder for notes.
2. Open an article, press the extension's icon, then "Agree and start".
3. Select text, press "Annotate", type a note and save. A Markdown file appears in that folder.
4. Open a PDF with text. It opens in the extension's viewer and works the same way.
```
