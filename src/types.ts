import { type Color, isColor } from './color'

/** 上限は Notyra 本体と同じ（`tests/contract.json`） */
export const MAX_NOTE = 20_000
export const MAX_QUOTE = 8_000
export const MAX_TITLE = 500

/** ページ内の位置。文字数は空白を整えた後の本文での UTF-16 単位（`anchor.ts`） */
export interface Selector {
  quote: string
  prefix: string
  suffix: string
  start: number
  end: number
  /** PDF のページ番号（1 から）。`start` と `end` はこのページの中で数える */
  page?: number
}

/** メモを付ける対象。どちらか一方は必ずある */
export interface Source {
  /** PC 内の PDF にはない */
  url?: string
  /** PDF の識別子。Web ページにはない */
  pdf?: string
}

export const sameSource = (a?: Source | null, b?: Source | null) =>
  a?.url === b?.url && a?.pdf === b?.pdf

export interface Page {
  source: Source
  title: string
}

/** ページに渡してよいのはここまで。メモの内容は渡さない */
export interface Anchor {
  id: string
  selector: Selector
  color: Color
}

export interface Annotation extends Anchor {
  createdAt: string
  updatedAt: string
  note: string
}

export interface NewAnnotation extends Anchor, Page {
  note: string
}

/** ページ → 拡張機能。送信元はブラウザーが付ける `sender` で確認する */
export type PageMessage = Page &
  (
    | {
        type: 'page'
        /** サイドパネルとつながっている（一覧の取得はサイドパネルが行う） */
        panel: boolean
      }
    /** メモなしでハイライトだけを保存する */
    | { type: 'highlight'; selector: Selector; color: Color }
    /** サイドパネルを開く。利用者の操作の直後だけ成功する */
    | { type: 'openPanel' }
  )

/** `highlight` への応答 */
export interface HighlightResult {
  /** 保存できなければ、下書きに残した理由（`status_…` の文言のキー） */
  error?: string
  anchors?: Anchor[]
}

/** ページ → サイドパネル */
export type ContentMessage =
  | { type: 'annotate'; source: Source; selector: Selector }
  /** 印やハイライトが押された */
  | { type: 'clicked'; ids: string[] }
  | { type: 'located'; missing: string[] }
  /** ページ側でハイライトを保存した */
  | { type: 'changed' }

/** サイドパネル → ページ */
export type PanelMessage =
  | { type: 'anchors'; anchors: Anchor[] }
  | { type: 'focus'; id: string | null; scroll: boolean }

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0

export function parseSelector(value: unknown): Selector | null {
  if (!isRecord(value)) return null
  const { quote, prefix, suffix, start, end, page } = value
  if (page !== undefined && (!isCount(page) || page === 0)) return null
  return typeof quote === 'string' &&
    typeof prefix === 'string' &&
    typeof suffix === 'string' &&
    isCount(start) &&
    isCount(end)
    ? { quote, prefix, suffix, start, end, ...(page && { page }) }
    : null
}

export function parseSource(value: unknown): Source | null {
  if (!isRecord(value)) return null
  const { url, pdf } = value
  if (url !== undefined && (typeof url !== 'string' || !URL.canParse(url)))
    return null
  if (
    pdf !== undefined &&
    (typeof pdf !== 'string' || !/^[0-9a-f]{32}$/.test(pdf))
  )
    return null
  if (url === undefined && pdf === undefined) return null
  return { ...(url !== undefined && { url }), ...(pdf && { pdf }) }
}

export const toAnchor = ({ id, selector, color }: Anchor): Anchor => ({
  id,
  selector,
  color,
})

export function parseAnchors(value: unknown): Anchor[] {
  return (Array.isArray(value) ? value : []).flatMap(item => {
    if (!isRecord(item)) return []
    const { id, color } = item
    const selector = parseSelector(item.selector)
    return typeof id === 'string' && isColor(color) && selector
      ? [{ id, selector, color }]
      : []
  })
}

/** ブラウザーが示す送信元が、その対象を名乗ってよいか */
function isTrusted(
  { url, pdf }: Source,
  sender: chrome.runtime.MessageSender
): boolean {
  // 拡張機能自身の PDF ビューア。Web ページからは開けない
  const viewer = chrome.runtime.getURL('viewer.html')
  if (pdf !== undefined) return sender.url?.split(/[?#]/, 1)[0] === viewer
  // 別のサイトを名乗って、そのサイトの引用文を受け取れないようにする
  return (
    sender.frameId === 0 &&
    url !== undefined &&
    new URL(url).origin === sender.origin
  )
}

/** ページからの知らせを、ブラウザーが示す送信元と照らし合わせて確認する */
export function parsePageMessage(
  message: unknown,
  sender: chrome.runtime.MessageSender
): (PageMessage & { tab: number }) | null {
  const tab = sender.tab?.id
  if (sender.id !== chrome.runtime.id) return null
  if (tab === undefined || !isRecord(message)) return null
  const { type, title, panel, color } = message
  const source = parseSource(message.source)
  if (!source || typeof title !== 'string' || !isTrusted(source, sender))
    return null
  if (type === 'page')
    return { type, source, title, panel: panel === true, tab }
  if (type === 'openPanel') return { type, source, title, tab }
  const selector = parseSelector(message.selector)
  if (type === 'highlight' && selector && isColor(color))
    return { type, source, title, selector, color, tab }
  return null
}
