/**
 * ページの本文と、選択した位置の記録・復元。
 *
 * 本文は、連続する空白を1つにまとめ、段落などの境目を改行にした文字列として扱う。
 * HTML の整形が変わっただけで位置が変わらないようにするため。
 */
import search from 'approx-string-match'
import { MAX_QUOTE, type Selector } from './types'

/** 本文の一部と、その元になった文字の対応 */
interface Run {
  node: Text
  offset: number
  start: number
  length: number
}

export interface PageText {
  text: string
  runs: Run[]
}

export interface Span {
  start: number
  end: number
}

const CONTEXT = 32
const SKIPPED = new Set(
  'SCRIPT STYLE NOSCRIPT TEMPLATE TEXTAREA SELECT IFRAME OBJECT AUDIO VIDEO CANVAS'.split(
    ' '
  )
)
const BLOCKS = new Set(
  'ADDRESS ARTICLE ASIDE BLOCKQUOTE BR BUTTON CAPTION DD DETAILS DIALOG DIV DL DT FIELDSET FIGCAPTION FIGURE FOOTER FORM H1 H2 H3 H4 H5 H6 HEADER HR LEGEND LI MAIN NAV OL P PRE SECTION SUMMARY TABLE TBODY TD TFOOT TH THEAD TR UL'.split(
    ' '
  )
)
/** まとめる必要のある空白。単語の間の空白1つは、そのまま残せる */
const LOOSE_SPACE = /\s{2,}|[^\S ]|^\s|\s$/g

/** 単語の間に空白を入れない文字。日本語の行をつなぐときに使う */
const CJK =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff00-\uffef]/u

/**
 * 「⽂」のような部首の文字（康熙部首）を、通常の漢字に直す。日本語の PDF では、
 * 漢字がこの形で記録されていることが多く、そのままでは検索できない。
 * 1文字が1文字になるので、位置は変わらない。
 */
const plain = (text: string) =>
  text.replace(/[\u2f00-\u2fd5]/g, radical => radical.normalize('NFKC'))

interface Gap {
  text: string
  node?: Text
  offset: number
  wrapped?: boolean
}

class Reader {
  private parts: string[] = []
  private runs: Run[] = []
  private length = 0
  /** 次の文字の前に入れる空白 */
  private gap: Gap | null = null

  block() {
    this.gap = { offset: 0, ...this.gap, text: '\n' }
  }

  /** PDF の行の終わり。段落の途中でも入るので、改行とはみなさない */
  wrap() {
    this.gap = { offset: 0, text: ' ', ...this.gap, wrapped: true }
  }

  read(node: Text) {
    const value = node.data
    let from = 0
    for (const { 0: space, index } of value.matchAll(LOOSE_SPACE)) {
      this.words(node, from, value.slice(from, index))
      this.gap ??= { text: ' ', node, offset: index }
      from = index + space.length
    }
    this.words(node, from, value.slice(from))
  }

  private words(node: Text, offset: number, words: string) {
    if (!words) return
    const last = this.parts.at(-1)?.at(-1) ?? ''
    const joined = this.gap?.wrapped && CJK.test(last) && CJK.test(words[0])
    if (this.gap && this.length > 0 && !joined) {
      const { text, node: source, offset: at } = this.gap
      // 要素の境目に補った改行には、元の文字がない
      if (source) this.push(source, at, text)
      else {
        this.parts.push(text)
        this.length += 1
      }
    }
    this.gap = null
    this.push(node, offset, words)
  }

  private push(node: Text, offset: number, text: string) {
    this.runs.push({ node, offset, start: this.length, length: text.length })
    this.parts.push(plain(text))
    this.length += text.length
  }

  finish(): PageText {
    return { text: this.parts.join(''), runs: this.runs }
  }
}

/** `wrapped` は PDF の文字の層。`BR` が行の終わりを表す */
export function readPage(root: Element, wrapped = false): PageText {
  const reader = new Reader()
  const boundary = (node: Node) => {
    if (wrapped && node.nodeName === 'BR') reader.wrap()
    else if (BLOCKS.has(node.nodeName)) reader.block()
  }
  let node: Node = root
  for (;;) {
    boundary(node)
    if (node instanceof Text) reader.read(node)
    if (node.firstChild && !SKIPPED.has(node.nodeName)) {
      node = node.firstChild
      continue
    }
    while (node !== root && !node.nextSibling) {
      boundary(node)
      if (!node.parentNode) return reader.finish()
      node = node.parentNode
    }
    boundary(node)
    if (node === root || !node.nextSibling) return reader.finish()
    node = node.nextSibling
  }
}

/** まだ描画していない PDF のページを、`readPage` と同じ文字列にする */
export function readItems(items: Iterable<object>): string {
  const reader = new Reader()
  for (const item of items) {
    if (!('str' in item) || typeof item.str !== 'string') continue
    reader.read(new Text(item.str))
    if ('hasEOL' in item && item.hasEOL) reader.wrap()
  }
  return reader.finish().text
}

/** `index` 以前から始まる最後の対応の番号 */
function runIndex(runs: Run[], index: number): number {
  let low = 0
  let high = runs.length - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (runs[middle].start <= index) low = middle
    else high = middle - 1
  }
  return low
}

export function toRange({ runs }: PageText, { start, end }: Span): Range {
  let index = runIndex(runs, start)
  // 補った改行から始まるときは、次の文字から
  if (start >= runs[index].start + runs[index].length) index += 1
  const first = runs[index]
  const last = runs[runIndex(runs, end - 1)]
  const range = document.createRange()
  range.setStart(first.node, first.offset + Math.max(0, start - first.start))
  range.setEnd(last.node, last.offset + Math.min(last.length, end - last.start))
  return range
}

function toSpan({ text, runs }: PageText, range: Range): Span | null {
  let start = -1
  let end = -1
  for (const run of runs) {
    if (!range.intersectsNode(run.node)) {
      if (start >= 0) break
      continue
    }
    const from =
      run.node === range.startContainer
        ? Math.max(0, range.startOffset - run.offset)
        : 0
    const to =
      run.node === range.endContainer
        ? Math.min(run.length, range.endOffset - run.offset)
        : run.length
    if (from >= to) continue
    if (start < 0) start = run.start + from
    end = run.start + to
  }
  while (start < end && /\s/.test(text[start])) start += 1
  while (start < end && /\s/.test(text[end - 1])) end -= 1
  return start < end ? { start, end } : null
}

/** 絵文字などの途中で切れた文字を取り除く */
const whole = (text: string) =>
  text.replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, '').toWellFormed()

/** 選択した範囲を記録する形にする。文字を含まなければ null */
export function describe(
  page: PageText,
  range: Range
): Selector | 'tooLong' | null {
  const span = toSpan(page, range)
  if (!span) return null
  const { start, end } = span
  if (end - start > MAX_QUOTE) return 'tooLong'
  return {
    quote: page.text.slice(start, end).toWellFormed(),
    prefix: whole(page.text.slice(Math.max(0, start - CONTEXT), start)),
    suffix: whole(page.text.slice(end, end + CONTEXT)),
    start,
    end,
  }
}

/** 前後の文脈が、隣から何文字続けて一致するか */
function contextMatch(
  text: string,
  { prefix, suffix }: Selector,
  { start, end }: Span
): number {
  let before = 0
  while (
    before < prefix.length &&
    before < start &&
    prefix[prefix.length - 1 - before] === text[start - 1 - before]
  )
    before += 1
  let after = 0
  while (after < suffix.length && suffix[after] === text[end + after])
    after += 1
  return before + after
}

/**
 * 記録した位置を探す。確からしい場所がなければ null（違う場所は示さない）。
 * `exact` なら、引用文が完全に一致する場所だけを探す
 */
export function locate(
  text: string,
  selector: Selector,
  exact = false
): Span | null {
  const { quote, prefix, suffix, start } = selector
  if (!quote) return null
  const context = prefix.length + suffix.length
  let best: (Span & { score: number }) | null = null
  const consider = (span: Span, matched: number) => {
    const score = contextMatch(text, selector, span)
    // 短い語はページの各所にあるので、前後も一致する場所だけを認める
    const credible =
      (span.start === start && matched === quote.length) ||
      matched + score >= 16 ||
      score >= Math.min(8, context)
    if (!credible) return
    const closer =
      best !== null &&
      Math.abs(span.start - start) < Math.abs(best.start - start)
    if (!best || score > best.score || (score === best.score && closer))
      best = { ...span, score }
  }

  for (let at = text.indexOf(quote); at >= 0; at = text.indexOf(quote, at + 1))
    consider({ start: at, end: at + quote.length }, quote.length)
  if (!best && !exact) {
    // 5文字に1文字までの違いを認める
    const errors = Math.min(64, Math.floor(quote.length / 5))
    if (errors > 0)
      for (const match of search(text, quote, errors))
        consider(match, quote.length - 2 * match.errors)
  }
  if (!best) return null
  const { start: from, end } = best as Span
  return from < end ? { start: from, end } : null
}
