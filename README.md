# Notyra Annotator

A Chrome / Edge extension that lets you highlight and annotate web pages and PDFs, and saves the notes to [Notyra](https://github.com/notyralabs/notyra) as Markdown.

Web ページと PDF にハイライトやメモを付け、[Notyra](https://github.com/notyralabs/notyra) に Markdown で保存する Chrome / Edge 拡張機能です。

**[Chrome Web Store](https://chromewebstore.google.com/detail/notyra-annotator/giefmemidngfoliglekdfaimacebdjii)** · **[Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/bcmdeeflhonooodhlcamfldinokahhej)**

## Privacy / プライバシー

- The extension talks only to Notyra on the same PC, through the browser's Native Messaging. It makes no network requests of its own. The extension's security policy blocks them, and every build checks that its own code cannot make any.
- It runs only on pages where you press its icon and on sites you allow. It explains what it passes to Notyra and does nothing until you agree. After that, PDFs open in its bundled viewer, which you can turn off in the side panel.
- For PDFs on your PC, only the file name and the PDF's identifier are passed to Notyra, never the path.
- Unsaved drafts stay in memory and are gone when the browser closes.

---

- 通信する相手は、同じ PC の Notyra だけです（ブラウザーの Native Messaging を使用）。拡張機能自身はネットワークに接続しません。拡張機能の CSP で遮断し、接続できるコードが混ざっていないかをビルドのたびに検査します。
- 動くのは、アイコンを押したページと、許可したサイトだけです。最初に、Notyra に渡す情報を説明し、同意するまでは何も渡しません。同意した後は、PDF を同梱のビューアで開きます。サイドパネルでオフにできます。
- PC 内の PDF では、ファイル名と PDF の識別子だけを Notyra に渡し、パスは渡しません。
- 保存していない下書きはメモリーにだけ置き、ブラウザーを終了すると消えます。

Details / 詳細: [PRIVACY.md](PRIVACY.md)

## Requirements / 動作環境

- Windows, macOS or Linux
- Chrome or Edge 151 or later. On Linux, the Snap and Flatpak versions are not supported.
- [Notyra](https://github.com/notyralabs/notyra/releases/latest) running with browser integration turned on: 4.2.2 or later on Windows, 4.3.0 or later on macOS and Linux

---

- Windows、macOS、Linux のいずれか
- Chrome または Edge 151 以降（Linux の Snap 版と Flatpak 版には対応していません）
- ブラウザー連携を有効にして起動している [Notyra](https://github.com/notyralabs/notyra/releases/latest)（Windows では 4.2.2 以降、macOS と Linux では 4.3.0 以降）

## Install / インストール

1. Add the extension from the [Chrome Web Store](https://chromewebstore.google.com/detail/notyra-annotator/giefmemidngfoliglekdfaimacebdjii) or [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/bcmdeeflhonooodhlcamfldinokahhej). / [Chrome ウェブストア](https://chromewebstore.google.com/detail/notyra-annotator/giefmemidngfoliglekdfaimacebdjii)か [Microsoft Edge アドオン](https://microsoftedge.microsoft.com/addons/detail/bcmdeeflhonooodhlcamfldinokahhej)から追加します。
2. In Notyra, open **Settings → Browser integration**, turn it on and choose where notes are saved. / Notyra の**設定 → ブラウザー連携**を有効にし、保存先を選びます。
3. Press the extension's icon on a web page, press **Agree and start** in the side panel, then select some text. / Web ページで拡張機能のアイコンを押し、サイドパネルで「同意して始める」を押してから、文章を選択します。

## Develop / 開発

Node 26 and pnpm 12:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm lint
pnpm typecheck
pnpm test
```

To try your build, open `chrome://extensions` or `edge://extensions`, turn on Developer mode, choose **Load unpacked** and select `dist`. It has the same ID as the Chrome Web Store version, so remove that one first. After rebuilding, reload the extension there and press its icon again.

ビルドしたものを試すには、`chrome://extensions` か `edge://extensions` でデベロッパーモードを有効にし、「パッケージ化されていない拡張機能を読み込む」で `dist` を選びます。Chrome ウェブストア版と同じ ID なので、先にストア版を削除してください。ビルドし直したときは、拡張機能を再読み込みし、もう一度アイコンを押します。

`pnpm run package` builds the extension and makes the ZIP for the extension stores in `package/`. See [docs/store.md](docs/store.md) (Japanese) for how to submit it.

`pnpm run package` は、ビルドしてストア提出用の ZIP を `package/` に作ります。提出の手順は [docs/store.md](docs/store.md) にあります。

`tests/contract.json` is the agreement with the Notyra app, which keeps an identical copy and tests against it. Change both together. See [docs/design.md](docs/design.md) (Japanese) for the design.

`tests/contract.json` は Notyra 本体との取り決めで、本体にも同じファイルがあります。変えるときは両方を変えてください。設計は [docs/design.md](docs/design.md) にあります。

## License / ライセンス

[MIT](LICENSE.md). Bundled third-party software is listed in [THIRD_PARTY_LICENSES.txt](public/THIRD_PARTY_LICENSES.txt). / 同梱しているソフトウェアのライセンスは [THIRD_PARTY_LICENSES.txt](public/THIRD_PARTY_LICENSES.txt) にあります。
