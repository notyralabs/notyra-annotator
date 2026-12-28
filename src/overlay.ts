/**
 * ページの上に重ねて表示する部品（選択したときのボタンと、メモの位置の印）。
 *
 * ページのスクリプトやスタイルの影響を受けないように、閉じた Shadow DOM に置く。
 * メモの内容は、ここにも渡さない。
 */
import { COLORS, type Color } from './color'
import css from './overlay.css?inline'

export interface Mark {
  id: string
  color: Color
  /** 画面の上端からの高さ。表示されていなければ null */
  top(): number | null
}

/** ページを隠している部分の幅（px） */
export interface Insets {
  top: number
  right: number
}

interface Actions {
  /**
   * 拡張機能が更新・再読み込みされていれば、片付けて true を返す。
   * その後は `chrome.i18n` なども例外を投げるので、描き直してはいけない。
   */
  expired(): boolean
  annotate(): void
  highlight(color: Color): void
  /** 印が押された。画面の外を指す印では、移動先の1件 */
  open(ids: string[]): void
}

/** 近い印をまとめる間隔と、画面の上下に印を寄せる幅（px） */
const MERGE = 24
const EDGE = 36
const GAP = 8

/** 文章の1行目の高さ。折りたたまれているなど、表示されていなければ null */
export function rangeTop(range: Range): number | null {
  const { top, width, height } = range.getBoundingClientRect()
  return width === 0 && height === 0 ? null : top + Math.min(height, MERGE) / 2
}

const t = (key: string, ...values: string[]) =>
  chrome.i18n.getMessage(key, values)

function make<K extends 'button' | 'div' | 'span'>(
  tag: K,
  className: string,
  text = ''
): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag)
  created.className = className
  created.textContent = text
  return created
}

function button(className: string, label: string, onClick: () => void) {
  const created = make('button', className)
  created.type = 'button'
  created.title = label
  created.setAttribute('aria-label', label)
  created.addEventListener('click', event => {
    // ページのスクリプトが作ったクリックでは動かさない
    if (event.isTrusted) onClick()
  })
  return created
}

export interface Bucket {
  ids: string[]
  color: Color
  y: number
}

/** 印を、画面の上・中・下に分け、近いものをまとめる */
export function groupMarks(
  marks: { id: string; color: Color; y: number }[],
  height: number
): { above: Bucket | null; inside: Bucket[]; below: Bucket | null } {
  const sorted = marks.toSorted((a, b) => a.y - b.y)
  // 上下の印は、画面に最も近いものを先頭にして、押したときにそこへ移動する
  const edge = (list: typeof marks, y: number): Bucket | null =>
    list.length > 0
      ? { ids: list.map(({ id }) => id), color: list[0].color, y }
      : null
  const inside: Bucket[] = []
  for (const { id, color, y } of sorted) {
    if (y < EDGE || y > height - EDGE) continue
    const last = inside.at(-1)
    if (last && y - last.y < MERGE) last.ids.push(id)
    else inside.push({ ids: [id], color, y })
  }
  return {
    above: edge(sorted.filter(({ y }) => y < EDGE).toReversed(), EDGE / 2),
    inside,
    below: edge(
      sorted.filter(({ y }) => y > height - EDGE),
      height - EDGE / 2
    ),
  }
}

export class Overlay {
  readonly host = make('div', '')
  private readonly adder = make('div', '')
  private readonly message = make('div', '')
  private readonly controls: HTMLElement[]
  private readonly swatches = new Map<Color, HTMLButtonElement>()
  private readonly bar = make('div', '')
  private readonly buttons: HTMLButtonElement[] = []
  private buckets: Bucket[] = []
  private marks: Mark[] = []
  /** 選択したときのボタンを表示する場所 */
  private target: Range | null = null
  private frame = 0
  private insets: Insets = { top: 0, right: 0 }

  constructor(
    private readonly actions: Actions,
    private readonly readInsets: () => Insets | undefined
  ) {
    const root = this.host.attachShadow({ mode: 'closed' })
    // 拡張機能のページの CSP は、`style` 要素を許可しない
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(css)
    root.adoptedStyleSheets = [sheet]
    this.adder.id = 'adder'
    this.adder.setAttribute('role', 'toolbar')
    this.adder.hidden = true
    this.message.id = 'message'
    this.message.setAttribute('role', 'status')

    const annotate = this.command('note', () => actions.annotate())
    const highlight = this.command('highlight', () =>
      actions.highlight(this.color)
    )
    const colors = make('div', '')
    colors.id = 'colors'
    for (const color of COLORS) {
      const swatch = button(
        'color',
        t('highlightIn', t(`color_${color}`)),
        () => actions.highlight(color)
      )
      swatch.dataset.color = color
      this.swatches.set(color, swatch)
      colors.append(swatch)
    }
    this.controls = [annotate, highlight, colors]
    this.adder.append(...this.controls, this.message)
    root.append(this.bar, this.adder)

    // ページが選択の解除やメニューの開閉などをしないようにする
    for (const type of [
      'pointerdown',
      'pointerup',
      'mousedown',
      'mouseup',
      'click',
      'dblclick',
    ])
      root.addEventListener(type, event => event.stopPropagation())
    root.addEventListener('mousedown', event => event.preventDefault())
  }

  private color: Color = 'yellow'

  private command(name: 'note' | 'highlight', onClick: () => void) {
    const label = t(`adder_${name}`)
    const created = button('command', label, onClick)
    created.append(make('span', `icon ${name}`), make('span', '', label))
    return created
  }

  setColor(color: Color) {
    this.color = color
    for (const [name, swatch] of this.swatches)
      swatch.setAttribute('aria-pressed', String(name === color))
  }

  showAdder(target: Range) {
    this.show(target, '')
  }

  showMessage(target: Range, message: string) {
    this.show(target, message)
  }

  private show(target: Range, message: string) {
    this.target = target
    this.message.textContent = message
    this.message.hidden = message === ''
    for (const control of this.controls) control.hidden = message !== ''
    this.adder.hidden = false
    this.layout()
  }

  hideAdder() {
    this.target = null
    this.adder.hidden = true
  }

  setMarks(marks: Mark[]) {
    this.marks = marks
    this.layout()
  }

  /** スクロールなどのたびに呼ばれるので、描画ごとに1回だけ計算する */
  readonly schedule = () => {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0
      this.layout()
    })
  }

  private layout() {
    if (this.actions.expired()) return
    if (!this.target && this.marks.length === 0) {
      // 使わない間は、ページに要素を残さない
      this.host.remove()
      return
    }
    // ページの本文（body）には触れない
    if (!this.host.isConnected) document.documentElement.append(this.host)
    this.insets = this.readInsets() ?? this.insets
    this.host.style.setProperty('--top', String(this.insets.top))
    this.host.style.setProperty('--right', String(this.insets.right))
    this.placeAdder()
    this.placeMarks()
  }

  private placeAdder() {
    if (!this.target) return
    const boxes = [...this.target.getClientRects()].filter(
      ({ width, height }) => width > 0 && height > 0
    )
    const [first] = boxes
    if (!first) return this.hideAdder()
    // 1行目の中央の上に置く
    const line = boxes.filter(({ top }) => top < first.top + first.height / 2)
    const left = Math.min(...line.map(box => box.left))
    const right = Math.max(...line.map(box => box.right))
    // 重ねた部品の中での位置
    const top = Math.min(...boxes.map(box => box.top)) - this.insets.top
    const bottom = Math.max(...boxes.map(box => box.bottom)) - this.insets.top
    const { offsetWidth: width, offsetHeight: height } = this.adder
    const clamp = (value: number, max: number) =>
      Math.max(GAP, Math.min(value, max - GAP))
    const x = clamp((left + right - width) / 2, this.host.clientWidth - width)
    // 上に入らなければ下に置く
    const above = top - height - GAP
    const y = clamp(
      above >= GAP ? above : bottom + GAP,
      this.host.clientHeight - height
    )
    this.adder.style.setProperty('--x', String(Math.round(x)))
    this.adder.style.setProperty('--y', String(Math.round(y)))
  }

  private placeMarks() {
    const { above, inside, below } = groupMarks(
      this.marks.flatMap(({ id, color, top }) => {
        const y = top()
        return y === null ? [] : [{ id, color, y: y - this.insets.top }]
      }),
      this.host.clientHeight
    )
    this.buckets = [above, ...inside, below].filter(bucket => bucket !== null)
    this.buckets.forEach((bucket, index) => {
      const mark = this.markButton(index)
      const count = String(bucket.ids.length)
      const text =
        bucket === above ? `▲${count}` : bucket === below ? `▼${count}` : count
      if (mark.textContent !== text) mark.textContent = text
      mark.dataset.color = bucket.color
      mark.style.setProperty('--y', String(Math.round(bucket.y)))
      mark.hidden = false
      const label = t('marks', count)
      mark.title = label
      mark.setAttribute('aria-label', label)
    })
    for (const mark of this.buttons.slice(this.buckets.length))
      mark.hidden = true
  }

  /** 押している途中で作り直されないように、ボタンは使い回す */
  private markButton(index: number): HTMLButtonElement {
    const existing = this.buttons[index]
    if (existing) return existing
    const created = button('mark', '', () => {
      const bucket = this.buckets[index]
      if (!bucket) return
      const outside =
        bucket.y < EDGE || bucket.y > this.host.clientHeight - EDGE
      this.actions.open(outside ? bucket.ids.slice(0, 1) : bucket.ids)
    })
    this.buttons.push(created)
    this.bar.append(created)
    return created
  }

  remove() {
    cancelAnimationFrame(this.frame)
    this.host.remove()
  }
}
