/**
 * データの扱いの説明への同意。
 *
 * 同意するまでは Notyra に何も渡さず、ページでも動かない。確認は次の 3 か所で行う。
 * - Notyra との通信（`native.ts`）。ほかの確認が漏れても、ここで必ず止まる
 * - ページへのスクリプトの挿入と登録（`background.ts`、`site.ts`）
 * - PDF ビューア（`viewer.ts`）。同意するまではブラウザー標準のビューアに任せる
 */

/** 同意した説明の版。渡すデータや目的を変えたら上げて、もう一度同意を求める */
const VERSION = 1
const KEY = 'consent'

const isGiven = (items: Record<string, unknown>) => items[KEY] === VERSION

export const hasConsent = async (): Promise<boolean> =>
  isGiven(await chrome.storage.local.get(KEY))

export const giveConsent = () => chrome.storage.local.set({ [KEY]: VERSION })

/**
 * 同意していれば、クリックの処理の続きとして `run` を呼ぶ。
 * `await` を挟むと、ブラウザーはクリックへの応答とみなさず、サイトの許可の要求を
 * 拒否する。コールバックの中なら、続きとみなされる。
 */
export function ifConsented(run: () => void) {
  chrome.storage.local.get(KEY, items => {
    if (isGiven(items)) run()
  })
}

export function onConsent(listener: () => void) {
  chrome.storage.local.onChanged.addListener(changes => {
    if (changes[KEY]?.newValue === VERSION) listener()
  })
}
