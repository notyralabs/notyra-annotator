/** PDF の文章の読み取りと、メモの場所。画面の近くにあるページだけが描画されている */
import type { PDFDocumentProxy } from 'pdfjs-dist'
import {
  describe,
  locate,
  type PageText,
  readItems,
  readPage,
  type Span,
  toRange,
} from './anchor'
import type { Place, Surface } from './annotator'
import { rangeTop } from './overlay'
import type { Anchor, Page, Selector } from './types'

interface Hit extends Span {
  page: number
}

/** 位置の記録は変わらないので、探した結果を使い回せる */
const keyOf = ({ page, start, end, quote }: Selector) =>
  `${page}:${start}:${end}:${quote}`

export class PdfSurface implements Surface {
  /** ページの本文。読み取れなければ空 */
  private readonly texts = new Map<number, Promise<string>>()
  /** 読み取りの済んだ `texts` */
  private readonly loaded = new Map<number, string>()
  private readonly hits = new Map<string, Hit | null>()
  private readonly searching = new Set<string>()
  /** 描画されている文字の層を読んだもの。変化したら読み直す */
  private readonly layers = new Map<Element, PageText>()
  /** 描画されるのを待って、正確な位置まで動かすメモ */
  private pending: Hit | null = null
  private timer = 0
  private listener = () => {}

  constructor(
    private readonly current: Page,
    private readonly pdf: PDFDocumentProxy,
    private readonly container: HTMLElement
  ) {
    new MutationObserver(() => {
      this.layers.clear()
      this.schedule()
    }).observe(container, {
      attributeFilter: ['hidden'],
      characterData: true,
      childList: true,
      subtree: true,
    })
    // 利用者が動かしたら、自動では動かさない
    for (const type of ['wheel', 'pointerdown', 'keydown'])
      container.addEventListener(
        type,
        () => {
          this.pending = null
        },
        { passive: true }
      )
  }

  /** ページの描画や検索が進んで、描き直しが必要になったとき */
  onChange(listener: () => void) {
    this.listener = listener
  }

  private schedule() {
    this.timer ||= window.setTimeout(() => {
      this.timer = 0
      this.listener()
      const target = this.pending
      if (target && this.rangeOf(target)) {
        this.pending = null
        this.scroll(target)
      }
    }, 100)
  }

  page() {
    return this.current
  }

  insets() {
    const { top } = this.container.getBoundingClientRect()
    const { offsetWidth, clientWidth } = this.container
    return { top, right: offsetWidth - clientWidth }
  }

  /** 最初の数ページに、選択できる文字があるか。画像だけの PDF を見分ける */
  async hasText(): Promise<boolean> {
    for (let page = 1; page <= Math.min(5, this.pdf.numPages); page += 1)
      if (await this.read(page)) return true
    return false
  }

  // ---- 本文 ----

  private read(page: number): Promise<string> {
    let text = this.texts.get(page)
    if (!text) {
      text = this.load(page)
      this.texts.set(page, text)
    }
    return text
  }

  private async load(number: number): Promise<string> {
    let text = ''
    try {
      const page = await this.pdf.getPage(number)
      // 文字の層と同じ条件で読み、同じ文字列にする
      const { items } = await page.getTextContent({
        includeMarkedContent: true,
        disableNormalization: true,
      })
      text = readItems(items)
    } catch {
      // 壊れているページには、メモの場所がない
    }
    this.loaded.set(number, text)
    return text
  }

  private pageElement(page: number) {
    return this.container.querySelector<HTMLElement>(
      `.page[data-page-number="${page}"]`
    )
  }

  private readLayer(layer: Element): PageText {
    let text = this.layers.get(layer)
    if (!text) {
      text = readPage(layer, true)
      this.layers.set(layer, text)
    }
    return text
  }

  private rangeOf(hit: Hit): Range | null {
    const layer = this.pageElement(hit.page)?.querySelector(
      '.textLayer:not([hidden])'
    )
    if (!layer) return null
    const text = this.readLayer(layer)
    // 描画の途中では、まだ全部の文字がない
    return text.text === this.loaded.get(hit.page) ? toRange(text, hit) : null
  }

  // ---- 選択 ----

  describe(range: Range) {
    const found: { selector: Selector; range: Range; hit: Hit }[] = []
    for (const layer of this.container.querySelectorAll('.textLayer')) {
      if (!range.intersectsNode(layer)) continue
      const text = this.readLayer(layer)
      const selector = describe(text, range)
      if (!selector) continue
      if (selector === 'tooLong') return selector
      const page = Number(
        layer.closest<HTMLElement>('.page')?.dataset.pageNumber
      )
      const { start, end } = selector
      found.push({
        selector: { ...selector, page },
        range: toRange(text, selector),
        hit: { page, start, end },
      })
    }
    if (found.length > 1) return 'onePage'
    const [only] = found
    if (!only) return null
    // 保存した直後に探さずに済むように、覚えておく
    this.hits.set(keyOf(only.selector), only.hit)
    void this.read(only.hit.page).then(() => this.schedule())
    return only
  }

  // ---- メモの場所 ----

  locate(anchors: Anchor[]) {
    const places = new Map<string, Place | null>()
    for (const { id, selector } of anchors) {
      const hit = this.hits.get(keyOf(selector))
      if (hit === undefined) void this.search(selector)
      else places.set(id, hit && this.place(hit))
    }
    return places
  }

  /** 記録したページから近い順に探す。PDF が更新されて、ページがずれることがある */
  private async search(selector: Selector) {
    const key = keyOf(selector)
    if (this.searching.has(key)) return
    this.searching.add(key)
    const { page: recorded = 1 } = selector
    const pages = Array.from(
      { length: this.pdf.numPages },
      (_, index) => index + 1
    ).sort((a, b) => Math.abs(a - recorded) - Math.abs(b - recorded))
    // 近くのページのよく似た文章より、離れたページの同じ文章を優先する
    const find = async (exact: boolean) => {
      for (const page of pages) {
        const span = locate(await this.read(page), selector, exact)
        if (span) return { ...span, page }
      }
      return null
    }
    const hit = (await find(true)) ?? (await find(false))
    this.searching.delete(key)
    this.hits.set(key, hit)
    this.schedule()
  }

  private place(hit: Hit): Place {
    return {
      range: this.rangeOf(hit),
      top: () => this.top(hit),
      scroll: () => this.scroll(hit),
    }
  }

  /** 描画していないページでは、文字数からおおよその高さを求める */
  private top(hit: Hit): number | null {
    const range = this.rangeOf(hit)
    const exact = range && rangeTop(range)
    if (exact !== null) return exact
    const box = this.pageElement(hit.page)?.getBoundingClientRect()
    if (!box) return null
    const length = this.loaded.get(hit.page)?.length || 1
    return box.top + (box.height * hit.start) / length
  }

  private scroll(hit: Hit) {
    const range = this.rangeOf(hit)
    if (range) {
      range.startContainer.parentElement?.scrollIntoView({ block: 'center' })
      return
    }
    const top = this.top(hit)
    if (top === null) return
    this.pending = hit
    const box = this.container.getBoundingClientRect()
    this.container.scrollBy({ top: top - box.top - box.height / 3 })
  }
}
