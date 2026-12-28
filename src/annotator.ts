/**
 * Web ページと PDF に共通の、選択、ハイライト、サイドパネルとのやり取り。
 *
 * Web ページのスクリプトからも見えるので、メモの内容は受け取らない。
 */
import { COLORS, type Color, readColor, writeColor } from './color'
import { type Insets, Overlay } from './overlay'
import {
  type Anchor,
  type ContentMessage,
  type HighlightResult,
  isRecord,
  type Page,
  type PageMessage,
  parseAnchors,
  type Selector,
} from './types'

/** メモの場所 */
export interface Place {
  /** 本文の範囲。PDF のまだ描画していないページにはない */
  range: Range | null
  /** 画面の上端からの高さ。表示されていなければ null */
  top(): number | null
  scroll(): void
}

/** メモを付ける文書。Web ページと PDF で異なる部分 */
export interface Surface {
  page(): Page
  /** 選択した範囲。文章でなければ null、選べなければ案内の文言のキー */
  describe(
    range: Range
  ): { selector: Selector; range: Range } | 'tooLong' | 'onePage' | null
  /** 見つからないメモは null、まだ分からないメモは含めない */
  locate(anchors: Anchor[]): Map<string, Place | null>
  insets?(): Insets
}

const FOCUS = 'notyra-annotator-focus'
const highlightName = (color: Color) => `notyra-annotator-${color}`
/** 保存の結果を待つ間だけ表示するハイライト */
const PENDING = 'pending'

export type Annotator = ReturnType<typeof startAnnotator>

export function startAnnotator(surface: Surface) {
  const stopped = new AbortController()
  const { signal } = stopped
  let port: chrome.runtime.Port | null = null
  /** サイドパネルが開いたら送る知らせ */
  let waiting: ContentMessage | null = null
  let anchors: Anchor[] = []
  let places = new Map<string, Place | null>()
  let focused: string | null = null
  /**
   * 自分が登録したハイライト。拡張機能の再読み込みの直後は、古いスクリプトと
   * 新しいスクリプトが同じページで動くので、相手のものを消さないために覚えておく
   */
  const painted = new Map<string, Highlight>()
  /** ボタンを出している選択 */
  let selected: { selector: Selector; range: Range } | null = null

  const alive = () => !signal.aborted && chrome.runtime?.id !== undefined
  const ask = (message: PageMessage): Promise<unknown> =>
    chrome.runtime.sendMessage(message)

  const expired = () => {
    if (alive()) return false
    stop()
    return true
  }

  const overlay = new Overlay(
    {
      expired,
      annotate() {
        if (!selected) return
        const { source } = surface.page()
        openPanel({ type: 'annotate', source, selector: selected.selector })
        hideAdder()
      },
      highlight: color => void highlight(color),
      open(ids) {
        focus(ids[0], true)
        openPanel({ type: 'clicked', ids })
      },
    },
    () => surface.insets?.()
  )
  void readColor().then(color => overlay.setColor(color))

  const send = (message: ContentMessage) => {
    if (alive()) port?.postMessage(message)
  }

  /** サイドパネルに伝える。閉じていれば開き、つながってから伝える */
  function openPanel(message?: ContentMessage) {
    if (port) return message && send(message)
    if (expired()) return
    waiting = message ?? null
    void ask({ type: 'openPanel', ...surface.page() })
  }

  // ---- ハイライト ----

  const rangeOf = (id: string) => places.get(id)?.range ?? null

  function setHighlight(name: string, own: Range[], priority = 0) {
    if (own.length > 0) {
      const highlight = new Highlight(...own)
      highlight.priority = priority
      painted.set(name, highlight)
      CSS.highlights.set(name, highlight)
    } else {
      if (CSS.highlights.get(name) === painted.get(name))
        CSS.highlights.delete(name)
      painted.delete(name)
    }
  }

  function paint() {
    for (const color of COLORS) {
      const colored = anchors.flatMap(anchor =>
        anchor.color === color ? (rangeOf(anchor.id) ?? []) : []
      )
      setHighlight(highlightName(color), colored)
    }
    const range = focused === null ? null : rangeOf(focused)
    setHighlight(FOCUS, range ? [range] : [], 1)
  }

  function redraw() {
    places = surface.locate(anchors)
    paint()
    overlay.setMarks(
      anchors.flatMap(({ id, color }) => {
        const place = places.get(id)
        return place ? [{ id, color, top: place.top }] : []
      })
    )
    send({
      type: 'located',
      missing: anchors.flatMap(({ id }) =>
        places.get(id) === null ? [id] : []
      ),
    })
  }

  function setAnchors(next: Anchor[]) {
    anchors = next
    redraw()
  }

  function focus(id: string | null, scroll: boolean) {
    focused = id
    paint()
    if (id !== null && scroll) places.get(id)?.scroll()
  }

  async function highlight(color: Color) {
    if (!selected || expired()) return
    const { selector, range } = selected
    overlay.setColor(color)
    hideAdder()
    document.getSelection()?.removeAllRanges()
    // 保存を待たずに表示する
    setAnchors([...anchors, { id: PENDING, selector, color }])
    let result: HighlightResult
    try {
      void writeColor(color)
      const answer = await ask({
        type: 'highlight',
        ...surface.page(),
        selector,
        color,
      })
      result = isRecord(answer) ? answer : { error: 'internal' }
    } catch {
      return stop()
    }
    const others = anchors.filter(({ id }) => id !== PENDING)
    if (result.error !== undefined) {
      setAnchors(others)
      const reason = chrome.i18n.getMessage(`status_${result.error}`)
      overlay.showMessage(
        range,
        `${reason}\n${chrome.i18n.getMessage('keptAsDraft')}`
      )
    } else {
      setAnchors(result.anchors ? parseAnchors(result.anchors) : others)
      send({ type: 'changed' })
    }
  }

  /** 表示しているページを拡張機能に知らせ、メモの位置を受け取る */
  async function announce() {
    const page = surface.page()
    const message = { type: 'page' as const, ...page, panel: port !== null }
    try {
      const response = await ask(message)
      // サイドパネルとつながったら、そちらから受け取る
      if (
        port === null &&
        page.source.url === surface.page().source.url &&
        isRecord(response)
      )
        setAnchors(parseAnchors(response.anchors))
    } catch {
      // 拡張機能が更新された。次にアイコンを押したときに入れ替わる
      expired()
    }
  }

  /** 別のページに切り替わった */
  function reset() {
    focused = null
    waiting = null
    hideAdder()
    setAnchors([])
    void announce()
  }

  // ---- 選択 ----

  function hideAdder() {
    selected = null
    overlay.hideAdder()
  }

  function updateAdder() {
    if (expired()) return
    const selection = document.getSelection()
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      // 保存できなかったことの案内は、次に操作するまで残す
      if (selected) hideAdder()
      return
    }
    const range = selection.getRangeAt(0)
    const { commonAncestorContainer: container } = range
    const parent =
      container instanceof HTMLElement ? container : container.parentElement
    // 文章を書いている欄では、入力の邪魔をしない
    if (parent?.isContentEditable) return hideAdder()
    const described = surface.describe(range)
    if (!described) return hideAdder()
    if (typeof described === 'string') {
      selected = null
      overlay.showMessage(
        range.cloneRange(),
        chrome.i18n.getMessage(`hint_${described}`)
      )
      return
    }
    selected = described
    overlay.showAdder(selected.range)
  }

  let dragging = false
  let selectionTimer = 0
  const scheduleAdder = () => {
    window.clearTimeout(selectionTimer)
    // ドラッグの途中では出さない
    if (!dragging) selectionTimer = window.setTimeout(updateAdder, 150)
  }
  const passive = { signal, capture: true, passive: true }
  document.addEventListener(
    'pointerdown',
    event => {
      if (event.target === overlay.host) return
      dragging = true
      hideAdder()
      if (focused !== null) focus(null, false)
    },
    passive
  )
  for (const type of ['pointerup', 'pointercancel'] as const)
    document.addEventListener(
      type,
      event => {
        if (event.target === overlay.host && !dragging) return
        dragging = false
        scheduleAdder()
      },
      passive
    )
  // キーボードでの選択と、選択の解除
  document.addEventListener('selectionchange', scheduleAdder, { signal })
  document.addEventListener(
    'keydown',
    ({ key }) => {
      if (key === 'Escape') hideAdder()
    },
    passive
  )

  // ---- 位置だけの変化 ----

  const resized = new ResizeObserver(overlay.schedule)
  resized.observe(document.documentElement)
  window.addEventListener('resize', overlay.schedule, { signal })
  document.addEventListener('scroll', overlay.schedule, passive)

  // ---- ハイライトのクリック ----

  document.addEventListener(
    'click',
    ({ isTrusted, target, clientX, clientY }) => {
      if (!isTrusted || target === overlay.host || places.size === 0) return
      // 文章の選択や、リンクとボタンの操作を優先する
      if (document.getSelection()?.isCollapsed === false) return
      if (
        target instanceof Element &&
        target.closest('a, button, input, select, textarea, label, summary')
      )
        return
      const ids = [...places].flatMap(([id, place]) =>
        [...(place?.range?.getClientRects() ?? [])].some(
          box =>
            clientX >= box.left &&
            clientX <= box.right &&
            clientY >= box.top &&
            clientY <= box.bottom
        )
          ? [id]
          : []
      )
      if (ids.length === 0) return
      focus(ids[0], false)
      openPanel({ type: 'clicked', ids })
    },
    passive
  )

  // ---- サイドパネル ----

  const onConnect = (connected: chrome.runtime.Port) => {
    if (connected.name !== 'panel') return
    port = connected
    connected.onMessage.addListener((message: unknown) => {
      if (!isRecord(message) || port !== connected) return
      const { type, id } = message
      if (type === 'anchors') setAnchors(parseAnchors(message.anchors))
      if (type === 'focus' && (id === null || typeof id === 'string'))
        focus(id, message.scroll === true)
    })
    connected.onDisconnect.addListener(() => {
      if (port === connected) port = null
    })
    void announce()
    if (waiting) send(waiting)
    waiting = null
  }
  chrome.runtime.onConnect.addListener(onConnect)

  // サイドパネルや他のタブで色を選んだとき
  const onStored = () => void readColor().then(color => overlay.setColor(color))
  chrome.storage.local.onChanged.addListener(onStored)

  function stop() {
    if (signal.aborted) return
    stopped.abort()
    resized.disconnect()
    window.clearTimeout(selectionTimer)
    overlay.remove()
    for (const name of [...painted.keys()]) setHighlight(name, [])
  }

  void announce()
  // 文章を選んでからアイコンを押した場合
  scheduleAdder()
  return {
    /** 拡張機能が更新・再読み込みされると、古いスクリプトは通信できなくなる */
    alive,
    expired,
    announce: () => void announce(),
    openPanel: () => openPanel(),
    redraw,
    reset,
    stop,
    /** 止まったときに中断する */
    signal,
    host: overlay.host,
    get empty() {
      return anchors.length === 0
    },
  }
}
