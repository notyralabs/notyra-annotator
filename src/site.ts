/** ページで動くスクリプトの挿入と、サイトごとの自動表示の許可 */
import { hasConsent } from './consent'

/** 権限の要求に使う、サイト全体を表すパターン。Web ページでなければ null */
export function sitePattern(url: string): string | null {
  if (!URL.canParse(url)) return null
  const { protocol, hostname } = new URL(url)
  return protocol === 'http:' || protocol === 'https:'
    ? `${protocol}//${hostname}/*`
    : null
}

const SCRIPT_ID = 'auto-display'
const CONTENT_SCRIPT = { js: ['content.js'], css: ['content.css'] }

export const isPdfUrl = (url: string) =>
  URL.canParse(url) && new URL(url).pathname.toLowerCase().endsWith('.pdf')

/** 開いているページで動かす。アイコンを押したタブか、許可したサイトだけで成功する */
export async function inject(tabId: number) {
  const target = { tabId }
  try {
    await chrome.scripting.insertCSS({ target, files: CONTENT_SCRIPT.css })
    await chrome.scripting.executeScript({ target, files: CONTENT_SCRIPT.js })
  } catch {
    // ストアなど、拡張機能が動けないページ。サイドパネルに案内が出たままになる
  }
}

/** 同意した後に、許可されているサイトだけに、自動で動くスクリプトを登録する */
export async function syncAutoDisplay(): Promise<void> {
  const { origins = [] } = await chrome.permissions.getAll()
  const matches = (await hasConsent()) ? origins : []
  const registered = await chrome.scripting.getRegisteredContentScripts({
    ids: [SCRIPT_ID],
  })
  if (matches.length === 0) {
    if (registered.length > 0)
      await chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] })
    return
  }
  const script = {
    ...CONTENT_SCRIPT,
    id: SCRIPT_ID,
    matches,
    runAt: 'document_idle' as const,
    persistAcrossSessions: true,
  }
  if (registered.length > 0)
    await chrome.scripting.updateContentScripts([script])
  else await chrome.scripting.registerContentScripts([script])
}

export const showCount = (tabId: number, count: number) =>
  chrome.action
    .setBadgeText({ tabId, text: count > 0 ? String(count) : '' })
    // 処理中にタブが閉じられた
    .catch(() => undefined)
