import { type Draft, releaseDrafts, writeDraft } from './drafts'
import { createAnnotation, listAnnotations, NotyraError } from './native'
import { CONTENT_SCRIPT, showCount, sitePattern, syncAutoDisplay } from './site'
import {
  type Anchor,
  type HighlightResult,
  type NewAnnotation,
  parsePageMessage,
  type Source,
  toAnchor,
} from './types'

/**
 * 許可を断ったサイト。続けて尋ねないために覚えておく。
 * クリックの処理の中で同期的に読む必要があり、`chrome.storage` は使えないので、
 * この Service Worker が止まると忘れる。
 */
const declined = new Set<string>()

/** PDF ビューアを開いているタブ。`declined` と同じ理由で、ここに覚えておく */
const pdfTabs = new Set<number>()
const isPdfUrl = (url: string) =>
  URL.canParse(url) && new URL(url).pathname.toLowerCase().endsWith('.pdf')

// アイコンを押したタブだけでサイドパネルを開くため、自動では開かせない
void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false })

chrome.action.onClicked.addListener(tab => {
  const { id: tabId, url } = tab
  if (tabId === undefined) return
  openPanel(tabId)
  // PDF はビューアが動いているので、挿入も、サイトの許可も要らない
  if (url === undefined || pdfTabs.has(tabId) || isPdfUrl(url)) return
  const pattern = sitePattern(url)
  if (!pattern) return
  void inject(tabId)
  void askAutoDisplay(pattern)
})

/** クリックへの応答とみなされるのは、`await` を挟む前の呼び出しだけ */
function openPanel(tabId: number) {
  void chrome.sidePanel.setOptions({
    tabId,
    path: `panel.html?tab=${tabId}`,
    enabled: true,
  })
  void chrome.sidePanel.open({ tabId })
}

async function inject(tabId: number) {
  const target = { tabId }
  try {
    await chrome.scripting.insertCSS({ target, files: CONTENT_SCRIPT.css })
    await chrome.scripting.executeScript({ target, files: CONTENT_SCRIPT.js })
  } catch {
    // ストアなど、拡張機能が動けないページ。サイドパネルに案内が出たままになる
  }
}

/** 許可済みなら、ブラウザーは何も表示しない */
async function askAutoDisplay(pattern: string) {
  if (declined.has(pattern)) return
  // クリックの処理から、`await` を挟まずに呼び出す必要がある
  const granted = await chrome.permissions.request({ origins: [pattern] })
  if (!granted) declined.add(pattern)
}

// 登録の変更が重ならないように、順番に行う
let syncing = Promise.resolve()
const sync = () => {
  syncing = syncing.then(syncAutoDisplay).catch(console.error)
}
chrome.permissions.onAdded.addListener(sync)
chrome.permissions.onRemoved.addListener(sync)
chrome.runtime.onInstalled.addListener(sync)
chrome.runtime.onStartup.addListener(sync)

chrome.tabs.onRemoved.addListener(tabId => void releaseDrafts(tabId))

chrome.runtime.onConnect.addListener(({ name, sender, onDisconnect }) => {
  const tabId = sender?.tab?.id
  if (name !== 'pdf' || tabId === undefined) return
  pdfTabs.add(tabId)
  onDisconnect.addListener(() => pdfTabs.delete(tabId))
})

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const request = parsePageMessage(message, sender)
  if (request?.type === 'openPanel') openPanel(request.tab)
  else if (request?.type === 'highlight') {
    const { tab, source, title, selector, color } = request
    const id = crypto.randomUUID()
    const annotation = { id, source, title, selector, color, note: '' }
    void saveHighlight(tab, annotation).then(respond)
    return true
  } else if (request?.type === 'page' && !request.panel) {
    // サイドパネルが開いていれば、一覧はサイドパネルが取得する
    void findAnchors(request.tab, request.source).then(anchors =>
      respond({ anchors: anchors ?? [] })
    )
    return true
  }
})

/** ページに返すのは位置と色だけ。読み取れなければ undefined */
async function findAnchors(
  tabId: number,
  source: Source
): Promise<Anchor[] | undefined> {
  try {
    const { annotations } = await listAnnotations(source)
    await showCount(tabId, annotations.length)
    return annotations.map(toAnchor)
  } catch {
    // Notyra が起動していない。閲覧の邪魔をしないよう、サイドパネルでだけ知らせる
    await showCount(tabId, 0)
  }
}

async function saveHighlight(
  tabId: number,
  annotation: NewAnnotation
): Promise<HighlightResult> {
  try {
    await createAnnotation(annotation)
  } catch (error) {
    const draft: Draft = { ...annotation, at: Date.now() }
    await writeDraft(draft)
    return { error: error instanceof NotyraError ? error.code : 'internal' }
  }
  return { anchors: await findAnchors(tabId, annotation.source) }
}
