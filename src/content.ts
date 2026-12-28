/**
 * Web ページで動く部分。本文を読み取り、メモの場所を探す。ページの本文は変更しない。
 */
import {
  describe,
  locate,
  type PageText,
  readPage,
  type Span,
  toRange,
} from './anchor'
import { type Annotator, type Place, startAnnotator } from './annotator'
import { rangeTop } from './overlay'
import { type Anchor, MAX_TITLE } from './types'

const holder = globalThis as { __notyraAnnotator?: Annotator }

function place(range: Range): Place {
  return {
    range,
    top: () => rangeTop(range),
    scroll() {
      range.startContainer.parentElement?.scrollIntoView({ block: 'center' })
      // 長い段落の途中にある場合
      const { top, bottom } = range.getBoundingClientRect()
      if (top < 0 || bottom > window.innerHeight)
        window.scrollBy({ top: top - window.innerHeight / 3 })
    },
  }
}

function start(): Annotator {
  let page: PageText | null = null
  /** 本文が同じ間は、探した結果を使い回す */
  let located: { text: string; spans: Map<Anchor, Span | null> } | null = null
  // 同じページかどうかに `#` 以降は含めない
  const pageUrl = () => window.location.href.split('#', 1)[0]
  let url = pageUrl()

  const annotator = startAnnotator({
    page: () => ({
      source: { url },
      title: document.title.slice(0, MAX_TITLE).toWellFormed(),
    }),
    describe(range) {
      page ??= readPage(document.body)
      const selector = describe(page, range)
      return selector && selector !== 'tooLong'
        ? { selector, range: toRange(page, selector) }
        : selector
    },
    locate(anchors) {
      const places = new Map<string, Place | null>()
      if (anchors.length === 0) {
        located = null
        return places
      }
      page ??= readPage(document.body)
      const { text } = page
      const spans = new Map<Anchor, Span | null>()
      for (const anchor of anchors) {
        const known =
          located?.text === text ? located.spans.get(anchor) : undefined
        const span = known === undefined ? locate(text, anchor.selector) : known
        spans.set(anchor, span)
        places.set(anchor.id, span && place(toRange(page, span)))
      }
      located = { text, spans }
      return places
    },
  })
  const { signal } = annotator

  let drawTimer = 0
  let drawCost = 0
  const observer = new MutationObserver(records => {
    // 自分が重ねた部品の出し入れは、ページの変化ではない
    if (
      records.every(
        ({ target, addedNodes, removedNodes }) =>
          target === document.documentElement &&
          [...addedNodes, ...removedNodes].every(
            node => node === annotator.host
          )
      )
    )
      return
    page = null
    if (annotator.empty || drawTimer) return
    // 更新の多いページや大きなページで、負荷をかけ続けない
    drawTimer = window.setTimeout(
      () => {
        drawTimer = 0
        if (annotator.expired()) return
        const started = performance.now()
        annotator.redraw()
        drawCost = performance.now() - started
      },
      Math.max(500, drawCost * 20)
    )
  })
  observer.observe(document.documentElement, {
    childList: true,
    characterData: true,
    subtree: true,
  })
  signal.addEventListener('abort', () => {
    observer.disconnect()
    window.clearTimeout(drawTimer)
  })

  // 画面を読み込み直さずに切り替わるページ
  window.navigation.addEventListener(
    'currententrychange',
    () => {
      if (pageUrl() === url) return
      url = pageUrl()
      annotator.reset()
    },
    { signal }
  )
  // 「戻る」で復元されたページ。拡張機能との接続は切れている
  window.addEventListener(
    'pageshow',
    event => {
      if (event.persisted) annotator.announce()
    },
    { signal }
  )
  return annotator
}

/** PDF のタブの外枠。中の PDF は `viewer.ts` が扱う */
function isPdfFrame() {
  const [navigation] = performance.getEntriesByType('navigation')
  return (
    document.body?.childElementCount === 0 &&
    navigation instanceof PerformanceNavigationTiming &&
    navigation.contentType === ''
  )
}

// 読み込みの途中で拡張機能が更新・再読み込みされると、使えない環境で始まることがある。
// `chrome.i18n` などもないので、何もしない。
if (chrome.runtime?.id === undefined) {
  // 次にページを開くか、アイコンを押したときに、新しいスクリプトが動く
}
// 自動表示とアイコンの両方から挿入されても、1つだけ動かす
else if (holder.__notyraAnnotator?.alive()) holder.__notyraAnnotator.announce()
else if (
  ['text/html', 'application/xhtml+xml', 'text/plain'].includes(
    document.contentType
  ) &&
  !isPdfFrame()
) {
  holder.__notyraAnnotator?.stop()
  holder.__notyraAnnotator = start()
}
