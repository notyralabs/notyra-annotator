import * as fc from 'fast-check'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  describe as describeRange,
  locate,
  readItems,
  readPage,
  toRange,
} from '../src/anchor'
import type { Selector } from '../src/types'

const show = (html: string) => {
  document.body.innerHTML = html
  return readPage(document.body)
}

/** 文字列で指定した範囲を選択する */
function rangeOf(page: ReturnType<typeof readPage>, quote: string) {
  const start = page.text.indexOf(quote)
  expect(start).toBeGreaterThanOrEqual(0)
  return toRange(page, { start, end: start + quote.length })
}

const selectorOf = (page: ReturnType<typeof readPage>, quote: string) =>
  describeRange(page, rangeOf(page, quote)) as Selector

describe('ページの本文', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it.each([
    ['<p>a</p><p>b</p>', 'a\nb'],
    ['<p>  a\n   b\tc </p>\n\n<p>d</p>', 'a b c\nd'],
    ['a<b>b</b>c <i> d</i>', 'abc d'],
    ['a<br>b<hr>c', 'a\nb\nc'],
    ['a<script>x</script><style>y</style><textarea>z</textarea>b', 'ab'],
    ['<ul><li>1<li>2</ul><table><tr><td>3<td>4</table>', '1\n2\n3\n4'],
    ['<div><div><p></p></div></div>', ''],
    ['a&nbsp;b', 'a b'],
    ['⽂⽬⼀', '文目一'],
    ['', ''],
  ])('%j を %j として読む', (html, text) => {
    expect(show(html).text).toBe(text)
  })

  it.each([
    [['研究の結果', '、効果が'], '研究の結果、効果が'],
    [['two', 'lines'], 'two lines'],
    [['two ', ' lines'], 'two lines'],
    [['結果は ', '有意'], '結果は有意'],
    [['結果は', 'ABC'], '結果は ABC'],
    [['', 'a', ''], 'a'],
  ])('PDF の行 %j を %j としてつなぐ', (lines, text) => {
    expect(readItems(lines.map(str => ({ str, hasEOL: true })))).toBe(text)
  })

  it('PDF の文字は、描画の前と後で同じ文字列になる', () => {
    const item = fc.record({
      str: fc.string({
        unit: fc.constantFrom('a', ' ', 'あ', '。', '\n', '1'),
      }),
      hasEOL: fc.boolean(),
    })
    fc.assert(
      fc.property(fc.array(item), items => {
        // PDF.js の文字の層と同じ形
        const layer = document.createElement('div')
        for (const { str, hasEOL } of items) {
          if (str !== '') {
            const span = document.createElement('span')
            span.textContent = str
            layer.append(span)
          }
          if (hasEOL) layer.append(document.createElement('br'))
        }
        layer.append(document.createElement('div'))
        expect(readPage(layer, true).text).toBe(
          readItems([{ type: 'beginMarkedContent' }, ...items])
        )
      })
    )
  })

  it('対応の一覧は、本文のどの位置でも元の文字を指す', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.tuple(
            fc.constantFrom('p', 'b', 'span', 'li'),
            fc.stringMatching(/^[ab \n\u00a0]{0,8}$/)
          ),
          { maxLength: 8 }
        ),
        items => {
          const page = show(
            items.map(([tag, text]) => `<${tag}>${text}</${tag}>`).join('')
          )
          for (let start = 0; start < page.text.length; start += 1) {
            if (/\s/.test(page.text[start])) continue
            const range = toRange(page, { start, end: start + 1 })
            expect(range.toString()).toBe(page.text[start])
          }
        }
      )
    )
  })
})

describe('選択した位置の記録', () => {
  it('複数の要素にまたがる選択を、前後の文脈とともに記録する', () => {
    const page = show('<p>前の文。</p><p>これは<b>大事</b>な文です。</p>')
    const range = document.createRange()
    const [, second] = document.querySelectorAll('p')
    range.setStart(second.firstChild as Text, 1)
    range.setEnd(second.lastChild as Text, 1)
    expect(describeRange(page, range)).toEqual({
      quote: 'れは大事な',
      prefix: '前の文。\nこ',
      suffix: '文です。',
      start: 6,
      end: 11,
    })
  })

  it('要素の境目で指定された選択（トリプルクリック）を記録する', () => {
    const page = show('<p>一</p> <p>二</p>')
    const range = document.createRange()
    const [first, second] = document.querySelectorAll('p')
    range.setStart(first, 0)
    range.setEnd(second, 0)
    expect(describeRange(page, range)).toMatchObject({ quote: '一' })
  })

  it('文字を含まない選択と、長すぎる選択を区別する', () => {
    const page = show(`<p>${'あ'.repeat(8001)}</p><p> <img></p>`)
    const range = document.createRange()
    range.selectNode(document.querySelectorAll('p')[1])
    expect(describeRange(page, range)).toBeNull()
    range.selectNodeContents(document.body)
    expect(describeRange(page, range)).toBe('tooLong')
  })

  it('絵文字の途中で文脈を切らない', () => {
    const page = show(`<p>${'😀'.repeat(40)}x引用${'😀'.repeat(40)}</p>`)
    const { prefix, suffix } = selectorOf(page, '引用')
    expect(prefix.isWellFormed() && suffix.isWellFormed()).toBe(true)
    expect(prefix).toBe(`${'😀'.repeat(15)}x`)
  })
})

describe('位置の復元', () => {
  const article =
    '<h1>題名</h1><p>最初の段落には大切な説明があります。</p><p>次の段落にも別の説明があります。</p>'

  const relocate = (selector: Selector, html: string) => {
    const page = show(html)
    const span = locate(page.text, selector)
    return span && toRange(page, span).toString()
  }

  it('同じページでは、同じ場所を選ぶ', () => {
    fc.assert(
      fc.property(fc.nat(), fc.nat(), (a, b) => {
        const page = show(article)
        const start = a % page.text.length
        const end = start + 1 + (b % (page.text.length - start))
        const selector = describeRange(page, toRange(page, { start, end }))
        if (!selector || selector === 'tooLong') return
        expect(locate(page.text, selector)).toEqual({
          start: selector.start,
          end: selector.end,
        })
      })
    )
  })

  it('前に文章が増え、HTML の整形が変わっても見つける', () => {
    const selector = selectorOf(show(article), '大切な説明')
    expect(
      relocate(
        selector,
        `<div>お知らせ</div>\n${article.replace('大切な', '\n<b>大切</b>な')}`
      )
    ).toBe('大切な説明')
  })

  it('同じ語が複数あるとき、前後の文脈で選ぶ', () => {
    const page = show(article)
    const start = page.text.lastIndexOf('説明')
    const selector = describeRange(
      page,
      toRange(page, { start, end: start + 2 })
    ) as Selector
    const changed = show(`<p>説明</p>${article}`)
    expect(locate(changed.text, selector)?.start).toBe(
      changed.text.lastIndexOf('説明')
    )
  })

  it('引用文が少し書き換えられても見つける', () => {
    const quote = '最初の段落には大切な説明があります。'
    const selector = selectorOf(show(article), quote)
    expect(relocate(selector, article.replace('大切な', '重要な'))).toBe(
      '最初の段落には重要な説明があります。'
    )
  })

  it('確からしい場所がなければ、違う場所を示さない', () => {
    const selector = selectorOf(show(article), '大切な説明')
    expect(relocate(selector, '<p>まったく別の文章です。</p>')).toBeNull()
    // 短い同じ語だけが、無関係な場所にある
    expect(
      relocate(selector, '<p>この本は、大切な説明を欠いている。</p>')
    ).toBeNull()
    expect(relocate(selector, '')).toBeNull()
  })

  it('大きなページでも、見つからない引用文の検索に時間をかけすぎない', () => {
    const text = 'Lorem ipsum dolor sit amet consectetur. '.repeat(25_000)
    const quote = 'この文章はページにありません。'.repeat(100)
    const started = performance.now()
    expect(
      locate(text, { quote, prefix: 'a', suffix: 'b', start: 0, end: 1500 })
    ).toBeNull()
    expect(performance.now() - started).toBeLessThan(3000)
  })
})
