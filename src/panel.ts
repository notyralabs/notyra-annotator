import { COLORS, type Color, readColor, writeColor } from './color'
import { giveConsent, hasConsent, onConsent } from './consent'
import {
  type Draft,
  type Edit,
  onDraftsChanged,
  readDrafts,
  readEdit,
  removeDraft,
  removeEdit,
  writeDraft,
  writeEdit,
} from './drafts'
import {
  createAnnotation,
  deleteAnnotation,
  type ErrorCode,
  getStatus,
  listAnnotations,
  NotyraError,
  updateAnnotation,
} from './native'
import { inject, isPdfUrl, showCount, sitePattern } from './site'
import {
  type Annotation,
  isRecord,
  MAX_NOTE,
  type Page,
  type PanelMessage,
  parsePageMessage,
  parseSelector,
  parseSource,
  type Selector,
  type Source,
  sameSource,
  toAnchor,
} from './types'

const t = (key: string, ...values: string[]) =>
  chrome.i18n.getMessage(key, values)

const errorCode = (error: unknown): ErrorCode =>
  error instanceof NotyraError ? error.code : 'internal'

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id)
  if (!found) throw new Error(`missing element: ${id}`)
  return found as T
}

/** 文字は必ず textContent で表示し、HTML として解釈させない */
function make<
  K extends 'blockquote' | 'button' | 'div' | 'li' | 'p' | 'textarea',
>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag)
  created.className = className
  created.textContent = text
  return created
}

function button(label: string, onClick: () => void, className = '') {
  const created = make('button', className, t(label))
  created.type = 'button'
  created.addEventListener('click', onClick)
  return created
}

function iconButton(icon: string, label: string, onClick: () => void) {
  const created = button(label, onClick, 'icon-button')
  created.replaceChildren(make('div', `icon ${icon}`))
  created.title = t(label)
  created.setAttribute('aria-label', t(label))
  return created
}

/** 色を選ぶボタンの並び。`mark` で選ばれている色を示す */
function makeSwatches(root: HTMLElement, onPick: (color: Color) => void) {
  const swatches = COLORS.map(color => {
    const swatch = button(`color_${color}`, () => onPick(color), 'color')
    swatch.textContent = ''
    swatch.title = t(`color_${color}`)
    swatch.setAttribute('aria-label', swatch.title)
    swatch.dataset.color = color
    return swatch
  })
  root.setAttribute('role', 'group')
  root.setAttribute('aria-label', t('color'))
  root.append(...swatches)
  return (color: Color) => {
    for (const swatch of swatches)
      swatch.setAttribute(
        'aria-pressed',
        String(swatch.dataset.color === color)
      )
  }
}

const relativeTime = new Intl.RelativeTimeFormat(chrome.i18n.getUILanguage(), {
  numeric: 'auto',
})

/** 「3 時間前」のような表示 */
function timeAgo(date: Date, now = Date.now()): string {
  const seconds = (date.getTime() - now) / 1000
  if (Number.isNaN(seconds)) return ''
  for (const [unit, size] of [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['day', 86_400],
    ['hour', 3_600],
    ['minute', 60],
  ] as const)
    if (Math.abs(seconds) >= size)
      return relativeTime.format(Math.trunc(seconds / size), unit)
  return t('justNow')
}

/** Ctrl + Enter で保存する。日本語の変換を確定する Enter では保存しない */
function onSubmitKey(input: HTMLTextAreaElement, submit: () => void) {
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    submit()
  })
}

const tabId = Number(new URLSearchParams(window.location.search).get('tab'))

// ---------------------------------------------------------------------------
// Notyra との接続の状態
// ---------------------------------------------------------------------------

const notice = element('notice')
const retry = element<HTMLButtonElement>('retry')

function showStatus(
  state: 'ok' | 'warning' | 'error',
  key: string,
  version = ''
) {
  notice.dataset.state = state
  element('status').textContent = t(`status_${key}`, version)
  const help = element('help')
  help.textContent = t(`help_${key}`)
  help.hidden = help.textContent === ''
  retry.hidden = state === 'ok'
}

const showError = (code: ErrorCode) =>
  showStatus(code === 'noFolder' ? 'warning' : 'error', code)

async function checkStatus() {
  retry.disabled = true
  try {
    const { appVersion, ready } = await getStatus()
    if (ready) showStatus('ok', 'connected', appVersion)
    else showError('noFolder')
  } catch (error) {
    showError(errorCode(error))
  } finally {
    retry.disabled = false
  }
}

// ---------------------------------------------------------------------------
// 表示中のページ
// ---------------------------------------------------------------------------

let port: chrome.runtime.Port | null = null
let page: Page | null = null
let annotations: Annotation[] = []
let missing = new Set<string>()

const post = (message: PanelMessage) => port?.postMessage(message)

function connect() {
  if (!Number.isSafeInteger(tabId) || tabId <= 0) return
  // PDF ビューアは、タブの一番外側のフレームではない
  const connected = chrome.tabs.connect(tabId, { name: 'panel' })
  port = connected
  connected.onMessage.addListener((message: unknown) => {
    if (port === connected && isRecord(message)) receive(message)
  })
  connected.onDisconnect.addListener(() => {
    // スクリプトのないページでは、すぐに切れる。エラーの記録を残さない
    void chrome.runtime.lastError
    if (port !== connected) return
    port = null
    setPage(null)
  })
}

/** ページの URL は、ブラウザーが送信元を保証するこの知らせだけから決める */
chrome.runtime.onMessage.addListener((message, sender) => {
  const announced = parsePageMessage(message, sender)
  if (announced?.tab !== tabId || announced.type !== 'page') return
  // つながると、ページからもう一度届く
  if (!announced.panel) connect()
  else setPage(announced)
})

/** ページで押されたもの。ページと一覧の準備ができてから処理する */
let toAnnotate: { source: Source; selector: Selector } | null = null
let toReveal: string[] = []

function receive(message: Record<string, unknown>) {
  const { type } = message
  if (type === 'annotate') {
    const source = parseSource(message.source)
    const selector = parseSelector(message.selector)
    toAnnotate = source && selector && { source, selector }
    void compose()
  } else if (type === 'clicked' && Array.isArray(message.ids)) {
    toReveal = message.ids.filter(id => typeof id === 'string')
    revealCards()
  } else if (type === 'located' && Array.isArray(message.missing)) {
    missing = new Set(message.missing)
    renderNotes()
  } else if (type === 'changed') void refresh()
}

function revealCards() {
  const found = toReveal.flatMap(id => cards.get(id) ?? [])
  if (found.length === 0) return
  toReveal = []
  // 先頭のカードが見える位置で止まるように、逆の順に動かす
  for (const card of found.toReversed()) card.reveal()
}

/** 題名がなければ URL。PC 内の PDF には、必ず題名（ファイル名）がある */
const pageName = ({ title, source }: Page) => title || (source.url ?? '')

function setPage(next: Page | null) {
  const moved = !sameSource(next?.source, page?.source)
  page = next && { source: next.source, title: next.title }
  if (moved) {
    annotations = []
    missing = new Set()
    // 書き始めたメモは残し、元のページに保存する
    if (draft && !draft.note) draft = null
  }
  element('page').textContent = page ? pageName(page) : ''
  renderComposer()
  renderNotes()
  void renderAuto()
  void compose()
  if (page) void refresh()
}

let refreshes = 0
async function refresh() {
  if (!page) return checkStatus()
  const { source } = page
  refreshes += 1
  const current = refreshes
  try {
    const list = await listAnnotations(source)
    if (current !== refreshes || !sameSource(page?.source, source)) return
    annotations = list.annotations
    const unreadable = element('unreadable')
    unreadable.hidden = list.unreadable === 0
    unreadable.textContent = t('unreadable', String(list.unreadable))
    changed()
    revealCards()
  } catch {
    // 理由は下の確認で表示する
  }
  await checkStatus()
}

/** 一覧が変わったことを、ページのハイライトと件数に反映する */
function changed() {
  renderNotes()
  void showCount(tabId, annotations.length)
  // メモの内容はページに渡さない
  post({
    type: 'anchors',
    anchors: annotations.map(toAnchor),
  })
}

// ---------------------------------------------------------------------------
// 新しいメモ
// ---------------------------------------------------------------------------

const composer = element('composer')
const note = element<HTMLTextAreaElement>('note')
const composerColor = makeSwatches(element('composer-colors'), color => {
  if (!draft) return
  draft.color = color
  void writeColor(color)
  if (draft.note) void writeDraft(draft)
  renderComposer()
})
let draft: Draft | null = null

function renderComposer() {
  composer.hidden = draft === null
  element('quote').textContent = draft?.selector.quote ?? ''
  if (note.value !== (draft?.note ?? '')) note.value = draft?.note ?? ''
  if (draft) {
    composer.dataset.color = draft.color
    composerColor(draft.color)
  }
  // 別のページのメモを書いているとき
  const source = element('composer-source')
  source.hidden = !draft || sameSource(draft.source, page?.source)
  source.textContent = draft ? pageName(draft) : ''
  const hint = element('hint')
  hint.textContent = t(page ? 'hint_select' : 'hint_inactive')
  hint.hidden = draft !== null
}

/** 下書きを入力欄に移す。書きかけのものがあれば「保存していないメモ」に残す */
async function openDraft(next: Draft) {
  if (draft?.note) await writeDraft({ ...draft, tab: undefined })
  draft = { ...next, tab: tabId }
  renderComposer()
  composer.scrollIntoView({ block: 'nearest' })
  window.focus()
  note.focus()
}

/** ページで「メモ」が押されたら、その文章の入力欄を開く */
async function compose() {
  if (!page || !toAnnotate || !sameSource(toAnnotate.source, page.source))
    return
  const { source, title } = page
  const { selector } = toAnnotate
  toAnnotate = null
  const color = await readColor()
  const id = crypto.randomUUID()
  const at = Date.now()
  await openDraft({ id, source, title, selector, color, note: '', at })
}

/** 途中で閉じても残るように、入力のたびに下書きへ書く */
function keepDraft() {
  if (!draft) return
  draft.note = note.value
  void writeDraft(draft)
}

async function saveNew() {
  if (!draft) return
  const saving = { ...draft, note: note.value, tab: undefined }
  // 保存できなくても失われないように、先に下書きへ移す
  await writeDraft(saving)
  draft = null
  renderComposer()
  await saveDrafts([saving])
}

function discard() {
  if (draft) void removeDraft(draft.id)
  draft = null
  renderComposer()
}

// ---------------------------------------------------------------------------
// 保存していないメモ
// ---------------------------------------------------------------------------

const saveDraftsButton = element<HTMLButtonElement>('save-drafts')
/** 保存している最中のものは「保存していないメモ」に表示しない */
const saving = new Set<string>()

async function saveDrafts(drafts: Draft[]) {
  saveDraftsButton.disabled = true
  for (const { id } of drafts) saving.add(id)
  try {
    for (const item of drafts) {
      const annotation = await createAnnotation(item)
      await removeDraft(item.id)
      saving.delete(item.id)
      if (
        sameSource(item.source, page?.source) &&
        !annotations.some(({ id }) => id === annotation.id)
      ) {
        annotations = [...annotations, annotation]
        changed()
      }
    }
    await checkStatus()
  } catch (error) {
    showError(errorCode(error))
  } finally {
    for (const { id } of drafts) saving.delete(id)
    saveDraftsButton.disabled = false
    await renderDrafts()
  }
}

/** 他のタブで入力中のものを除いた、保存していないメモ */
const unsavedDrafts = async () =>
  (await readDrafts()).filter(
    ({ id, tab }) => tab === undefined && !saving.has(id)
  )

async function renderDrafts() {
  const drafts = await unsavedDrafts()
  element('drafts').hidden = drafts.length === 0
  element('drafts-title').textContent = t('drafts', String(drafts.length))
  element('draft-list').replaceChildren(
    ...drafts.map(item => {
      const card = make('li', 'card')
      card.dataset.color = item.color
      const actions = make('div', 'actions')
      actions.append(
        iconButton('edit', 'resume', async () => {
          const resumed = { ...item, tab: tabId }
          await writeDraft(resumed)
          await openDraft(resumed)
        }),
        iconButton('delete', 'discard', () => void removeDraft(item.id))
      )
      if (!sameSource(item.source, page?.source))
        card.append(make('p', 'source', pageName(item)))
      card.append(
        make('blockquote', '', item.selector.quote),
        make('p', 'text', item.note),
        actions
      )
      return card
    })
  )
}

// ---------------------------------------------------------------------------
// 保存したメモ
// ---------------------------------------------------------------------------

interface Card {
  root: HTMLLIElement
  update(annotation: Annotation): void
  edit(text: string): void
  reveal(): void
}
const cards = new Map<string, Card>()

/** 編集中のメモ。画面が切り替わっても、Notyra で消されても、入力した内容を失わない */
let editor: Edit | null = null

function stopEditing() {
  editor = null
  void removeEdit(tabId)
  renderNotes()
}

function renderNotes() {
  // ページの上から順に並べ、位置が見つからないものは最後にする
  const shown = annotations.toSorted(
    (a, b) =>
      Number(missing.has(a.id)) - Number(missing.has(b.id)) ||
      (a.selector.page ?? 0) - (b.selector.page ?? 0) ||
      a.selector.start - b.selector.start
  )
  if (editor && !shown.some(({ id }) => id === editor?.annotation.id))
    shown.push(editor.annotation)
  element('notes').hidden = page === null && editor === null
  element('notes-title').textContent = t(
    page?.source.pdf ? 'pdf_count' : 'notes',
    String(shown.length)
  )

  const list = element('note-list')
  const ids = new Set(shown.map(({ id }) => id))
  for (const [id, { root }] of cards)
    if (!ids.has(id)) {
      root.remove()
      cards.delete(id)
    }
  shown.forEach((annotation, index) => {
    let card = cards.get(annotation.id)
    if (!card) {
      card = makeCard(annotation)
      cards.set(annotation.id, card)
    }
    card.update(annotation)
    // 入力中の欄からフォーカスが外れるので、必要なときだけ動かす
    if (list.children[index] !== card.root)
      list.insertBefore(card.root, list.children[index] ?? null)
  })
}

function makeCard(initial: Annotation): Card {
  let annotation = initial
  const { id } = initial
  const root = make('li', 'card')
  root.addEventListener('mouseenter', () =>
    post({ type: 'focus', id, scroll: false })
  )
  root.addEventListener('mouseleave', () =>
    post({ type: 'focus', id: null, scroll: false })
  )
  const quote = button(
    'jump',
    () => post({ type: 'focus', id, scroll: true }),
    'quote'
  )
  quote.title = t('jump')
  const time = make('div', 'time')
  const lost = make('p', 'lost', t('missing'))
  const text = make('p', 'text')
  const problem = make('p', 'problem')
  const input = make('textarea', '')
  input.rows = 5
  input.maxLength = MAX_NOTE
  input.setAttribute('aria-label', t('note'))

  const run = async (work: () => Promise<void>) => {
    root.inert = true
    problem.textContent = ''
    try {
      await work()
    } catch (error) {
      const code = errorCode(error)
      problem.textContent = `${t(`status_${code}`)} ${t(`help_${code}`)}`
      if (code === 'conflict') await showLatest()
      else if (code !== 'notFound') showError(code)
    } finally {
      root.inert = false
      problem.hidden = problem.textContent === ''
    }
  }

  /** 競合したときに、今の内容を見てから置き換えられるようにする */
  const showLatest = async () => {
    if (!editor) return
    const list = await listAnnotations(editor.source).catch(() => null)
    const latest = list?.annotations.find(item => item.id === id)
    if (!latest || !editor) return
    editor = { ...editor, annotation: latest }
    annotations = annotations.map(item => (item.id === id ? latest : item))
    void writeEdit(tabId, editor)
    renderNotes()
  }

  const save = () =>
    run(async () => {
      if (!editor) return
      const { source } = editor
      const saved = await updateAnnotation(source, id, annotation.note, {
        note: input.value,
        color: annotation.color,
      })
      annotations = annotations.map(item => (item.id === id ? saved : item))
      stopEditing()
    })
  const remove = () =>
    run(async () => {
      if (!page) return
      await deleteAnnotation(page.source, id)
      annotations = annotations.filter(item => item.id !== id)
      changed()
    })

  const recolor = (color: Color) =>
    run(async () => {
      if (!page) return
      const saved = await updateAnnotation(page.source, id, annotation.note, {
        note: annotation.note,
        color,
      })
      annotations = annotations.map(item => (item.id === id ? saved : item))
      show(view)
      void writeColor(color)
      changed()
    })

  const view = make('div', 'actions')
  const coloring = make('div', 'actions')
  const editing = make('div', 'actions')
  const confirming = make('div', 'actions')
  const show = (actions: HTMLElement) => {
    for (const item of [view, coloring, editing, confirming])
      item.hidden = item !== actions
    input.hidden = actions !== editing
  }
  const showColor = makeSwatches(coloring, color => void recolor(color))
  coloring.append(button('cancel', () => show(view)))
  view.append(
    time,
    iconButton('palette', 'color', () => show(coloring)),
    iconButton('edit', 'edit', () => {
      // 編集は1つずつ。編集中のものがあれば、そこへ移動する
      if (editor) return cards.get(editor.annotation.id)?.reveal()
      if (!page) return
      editor = { source: page.source, annotation, note: annotation.note }
      edit(annotation.note)
      input.focus()
    }),
    iconButton('delete', 'delete', () => {
      show(confirming)
      confirming.querySelector('button')?.focus()
    })
  )
  const edit = (value: string) => {
    input.value = value
    show(editing)
  }
  input.addEventListener('input', () => {
    if (!editor) return
    editor.note = input.value
    void writeEdit(tabId, editor)
  })
  const cancelEditing = () => {
    problem.hidden = true
    show(view)
    stopEditing()
  }
  editing.append(
    button('save', () => void save(), 'primary'),
    button('cancel', cancelEditing)
  )
  confirming.append(
    button('confirmDelete', () => void remove(), 'danger'),
    button('cancel', () => show(view))
  )
  onSubmitKey(input, () => void save())
  problem.hidden = true
  show(view)
  root.append(
    quote,
    lost,
    text,
    input,
    problem,
    view,
    coloring,
    editing,
    confirming
  )

  return {
    root,
    edit,
    update(next) {
      annotation = next
      root.dataset.color = next.color
      showColor(next.color)
      const updated = new Date(next.updatedAt)
      const { page: number } = next.selector
      time.textContent = [number && `p. ${number}`, timeAgo(updated)]
        .filter(Boolean)
        .join(' · ')
      time.title = Number.isNaN(updated.getTime())
        ? ''
        : updated.toLocaleString(chrome.i18n.getUILanguage())
      quote.textContent = next.selector.quote
      lost.hidden = !missing.has(id)
      // 編集中も現在の内容を見せて、Notyra での変更に気付けるようにする
      text.textContent = next.note
      if (!editing.hidden && editor?.annotation.id !== id) show(view)
    },
    reveal() {
      root.scrollIntoView({ block: 'center' })
      root.animate({ outlineColor: ['#ff8c00', 'transparent'] }, 2000)
    },
  }
}

// ---------------------------------------------------------------------------
// 自動表示
// ---------------------------------------------------------------------------

const auto = element<HTMLInputElement>('auto')

/** PDF は専用のビューアで開くので、サイトの許可を使わない */
const autoPattern = () =>
  page?.source.url && !page.source.pdf ? sitePattern(page.source.url) : null

async function renderAuto() {
  const pattern = autoPattern()
  element('auto-row').hidden = !pattern
  if (pattern)
    auto.checked = await chrome.permissions.contains({ origins: [pattern] })
}

async function changeAuto() {
  const pattern = autoPattern()
  if (!pattern) return
  try {
    if (auto.checked) await chrome.permissions.request({ origins: [pattern] })
    else await chrome.permissions.remove({ origins: [pattern] })
  } finally {
    // 断った場合や、ブラウザー側で広く許可している場合は、元の状態に戻す
    await renderAuto()
  }
}

// ---------------------------------------------------------------------------
// PDF を開くビューア
// ---------------------------------------------------------------------------

const PDF = 'application/pdf'
const pdfToggle = element<HTMLInputElement>('pdf')

async function renderPdfToggle() {
  const { enabled } = await chrome.mimeHandler.getMimeHandlerOptions(PDF)
  pdfToggle.checked = enabled
}

async function changePdfToggle() {
  const enabled = pdfToggle.checked
  await chrome.mimeHandler.setMimeHandlerOptions(PDF, { enabled })
  await renderPdfToggle()
}

// ---------------------------------------------------------------------------
// データの扱いへの同意
// ---------------------------------------------------------------------------

/** 説明だけを表示して待つ。別のウィンドウで同意したときも進む */
async function waitForConsent() {
  if (await hasConsent()) return
  document.body.dataset.consent = 'needed'
  const agreed = new Promise<void>(onConsent)
  element('agree').addEventListener('click', () => void giveConsent())
  await agreed
  delete document.body.dataset.consent

  // アイコンを押したページで、そのまま使い始められるようにする
  const tab = await chrome.tabs.get(tabId).catch(() => undefined)
  if (tab?.url && sitePattern(tab.url) && !isPdfUrl(tab.url)) void inject(tabId)
}

// ---------------------------------------------------------------------------
// 開始
// ---------------------------------------------------------------------------

async function start() {
  document.documentElement.lang = chrome.i18n.getUILanguage()
  document.title = t('name')
  for (const [id, key] of [
    ['retry', 'retry'],
    ['save', 'save'],
    ['cancel', 'cancel'],
    ['drafts-help', 'draftsHelp'],
    ['save-drafts', 'saveDrafts'],
    ['auto-label', 'autoDisplay'],
    ['pdf-label', 'pdfViewer'],
    ['consent-title', 'consent_title'],
    ['consent-lead', 'consent_lead'],
    ['consent-page', 'consent_page'],
    ['consent-pdf', 'consent_pdf'],
    ['consent-note', 'consent_note'],
    ['consent-promise', 'consent_promise'],
    ['consent-viewer', 'consent_viewer'],
    ['consent-decline', 'consent_decline'],
    ['agree', 'consent_agree'],
  ])
    element(id).textContent = t(key)
  note.placeholder = t('note')
  note.setAttribute('aria-label', t('note'))
  note.maxLength = MAX_NOTE
  await waitForConsent()

  retry.addEventListener('click', () => void refresh())
  note.addEventListener('input', keepDraft)
  element('save').addEventListener('click', () => void saveNew())
  element('cancel').addEventListener('click', discard)
  onSubmitKey(note, () => void saveNew())
  saveDraftsButton.addEventListener(
    'click',
    async () => void saveDrafts(await unsavedDrafts())
  )
  auto.addEventListener('change', () => void changeAuto())
  pdfToggle.addEventListener('change', () => void changePdfToggle())
  void renderPdfToggle()
  onDraftsChanged(() => void renderDrafts())
  chrome.permissions.onAdded.addListener(() => void renderAuto())
  chrome.permissions.onRemoved.addListener(() => void renderAuto())
  // Notyra での変更や起動を、サイドパネルに戻ったときに反映する
  window.addEventListener('focus', () => void refresh())

  // 入力の途中で閉じていた場合は、続きから書けるようにする
  draft = (await readDrafts()).findLast(({ tab }) => tab === tabId) ?? null
  renderComposer()
  editor = (await readEdit(tabId)) ?? null
  renderNotes()
  if (editor) cards.get(editor.annotation.id)?.edit(editor.note)
  await renderDrafts()
  void checkStatus()
  connect()
}

void start()
