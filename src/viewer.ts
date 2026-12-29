/**
 * PDF ビューア。描画は同梱した PDF.js が行う。
 *
 * PDF はブラウザーが受信したものを読むだけで、もう一度取得しない。
 * 開けない PDF は、ブラウザー標準のビューアに戻す。
 */
import {
  AnnotationMode,
  GlobalWorkerOptions,
  getDocument,
  type PDFDocumentProxy,
  VerbosityLevel,
} from 'pdfjs-dist'
import {
  EventBus,
  LinkTarget,
  PDFFindController,
  PDFLinkService,
  PDFViewer,
} from 'pdfjs-dist/web/pdf_viewer.mjs'
import { startAnnotator } from './annotator'
import { hasConsent } from './consent'
import { PdfSurface } from './pdf'
import { MAX_TITLE, type Page } from './types'

const t = (key: string, ...values: string[]) =>
  chrome.i18n.getMessage(key, values)

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id)
  if (!found) throw new Error(`missing element: ${id}`)
  return found as T
}

const notice = element('notice')
function showNotice(message: string) {
  notice.textContent = message
  notice.hidden = message === ''
}

const fallBack = () => void chrome.mimeHandler.abortAndFallbackToNativeHandler()

/** URL の最後の部分。フォルダーの名前は含めない */
function fileName(url: URL): string {
  const encoded = url.pathname.split('/').at(-1) ?? ''
  try {
    return decodeURIComponent(encoded)
  } catch {
    return encoded
  }
}

async function identify(pdf: PDFDocumentProxy, original: URL): Promise<Page> {
  const { protocol } = original
  const [fingerprint] = pdf.fingerprints
  const page = (title: string, url?: string): Page => ({
    source: { ...(url && { url }), ...(fingerprint && { pdf: fingerprint }) },
    title: title.trim().slice(0, MAX_TITLE).toWellFormed(),
  })
  if (protocol === 'http:' || protocol === 'https:') {
    const { info } = await pdf.getMetadata()
    const title = 'Title' in info ? String(info.Title ?? '') : ''
    return page(
      title.trim() || fileName(original),
      original.href.split('#', 1)[0]
    )
  }
  // PC 内の PDF。パスには利用者の名前が含まれることが多いので、使わない
  return page(protocol === 'file:' ? fileName(original) : 'PDF')
}

async function open() {
  if (!(await hasConsent())) return fallBack()
  const { originalUrl, streamUrl } = await chrome.mimeHandler.getStreamInfo()
  const resource = (path: string) => chrome.runtime.getURL(`pdfjs/${path}`)
  GlobalWorkerOptions.workerSrc = resource('build/pdf.worker.mjs')
  const task = getDocument({
    url: streamUrl,
    // 受信済みのデータなので、途中からは読めない
    disableRange: true,
    cMapUrl: resource('cmaps/'),
    standardFontDataUrl: resource('standard_fonts/'),
    wasmUrl: resource('wasm/'),
    // CSP を緩めずに済むように、同梱の JavaScript 版を使う
    useWasm: false,
    // 少し規格から外れた PDF でも出る警告を、拡張機能のエラーとして残さない
    verbosity: VerbosityLevel.ERRORS,
  })
  // パスワードは、標準のビューアに入力してもらう
  task.onPassword = fallBack
  showNotice(t('pdf_loading'))
  const pdf = await task.promise
  const original = new URL(originalUrl)
  const page = await identify(pdf, original)
  showNotice('')
  element('title').textContent = page.title
  document.title = page.title
  show(pdf, page, original.hash)
}

function show(pdf: PDFDocumentProxy, page: Page, hash: string) {
  const container = element<HTMLDivElement>('container')
  const eventBus = new EventBus()
  const linkService = new PDFLinkService({
    eventBus,
    externalLinkTarget: LinkTarget.BLANK,
    // リンク先に、この PDF の URL を渡さない
    externalLinkRel: 'noopener noreferrer nofollow',
  })
  const findController = new PDFFindController({ eventBus, linkService })
  const viewer = new PDFViewer({
    container,
    eventBus,
    linkService,
    findController,
    // リンクと注釈は表示し、フォームの入力とスクリプトは使わない
    annotationMode: AnnotationMode.ENABLE,
    enableAutoLinking: false,
    imageResourcesPath: './pdfjs/web/images/',
  })
  linkService.setViewer(viewer)

  // ---- ページと拡大率 ----

  const number = element<HTMLInputElement>('page')
  const showPage = () => {
    number.value = String(viewer.currentPageNumber)
  }
  eventBus.on('pagesinit', () => {
    viewer.currentScaleValue = 'auto'
    showPage()
    // 「…/a.pdf#page=3」のようなリンク
    if (hash.length > 1) linkService.setHash(hash.slice(1))
  })
  eventBus.on('pagechanging', showPage)
  eventBus.on('scalechanging', () => {
    element('scale').textContent = `${Math.round(viewer.currentScale * 100)}%`
  })
  element('pages').textContent = `/ ${pdf.numPages}`
  number.addEventListener('focus', () => number.select())
  number.addEventListener('change', () => {
    const wanted = Number(number.value)
    if (Number.isInteger(wanted) && wanted >= 1 && wanted <= pdf.numPages)
      viewer.currentPageNumber = wanted
    showPage()
  })
  element('zoom-out').addEventListener('click', () => viewer.decreaseScale())
  element('zoom-in').addEventListener('click', () => viewer.increaseScale())
  element('fit').addEventListener('click', () => {
    viewer.currentScaleValue = 'page-width'
  })
  element('native').addEventListener('click', fallBack)

  // ---- 検索 ----

  const findBar = element('find-bar')
  const query = element<HTMLInputElement>('query')
  const find = (type: '' | 'again', findPrevious = false) =>
    eventBus.dispatch('find', {
      source: window,
      type,
      query: query.value,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious,
      matchDiacritics: false,
    })
  const openFind = () => {
    findBar.hidden = false
    query.select()
    query.focus()
    if (query.value) find('')
  }
  const closeFind = () => {
    findBar.hidden = true
    eventBus.dispatch('findbarclose', { source: window })
    container.focus()
  }
  const showMatches = ({
    matchesCount: { current, total },
  }: {
    matchesCount: { current: number; total: number }
  }) => {
    element('matches').textContent = query.value ? `${current} / ${total}` : ''
  }
  eventBus.on('updatefindmatchescount', showMatches)
  eventBus.on('updatefindcontrolstate', showMatches)
  element('find').addEventListener('click', openFind)
  element('close').addEventListener('click', closeFind)
  element('next').addEventListener('click', () => find('again'))
  element('previous').addEventListener('click', () => find('again', true))
  query.addEventListener('input', () => find(''))
  query.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing)
      find('again', event.shiftKey)
  })
  window.addEventListener('keydown', event => {
    const command = (event.ctrlKey || event.metaKey) && !event.altKey
    const key = event.key.toLowerCase()
    if (command && key === 'f') {
      event.preventDefault()
      openFind()
    } else if (command && key === 'p') {
      // 描画したページしか印刷できないので、標準のビューアを案内する
      event.preventDefault()
      showNotice(t('pdf_print'))
    } else if (event.key === 'Escape' && !findBar.hidden) closeFind()
  })

  // ---- メモ ----

  const surface = new PdfSurface(page, pdf, container)
  const annotator = startAnnotator(surface)
  surface.onChange(() => {
    if (!annotator.expired()) annotator.redraw()
  })
  element('notes').addEventListener('click', event => {
    if (event.isTrusted) annotator.openPanel()
  })
  // アイコンを押したときに、Service Worker がこのタブを見分けるため
  chrome.runtime.connect({ name: 'pdf' })

  viewer.setDocument(pdf)
  linkService.setDocument(pdf)
  container.focus()
  void surface.hasText().then(found => {
    if (!found) showNotice(t('pdf_noText'))
  })
}

for (const [id, key] of [
  ['fit', 'pdf_fit'],
  ['find', 'pdf_find'],
  ['notes', 'pdf_notes'],
  ['native', 'pdf_native'],
])
  element(id).textContent = t(key)
for (const [id, key] of [
  ['page', 'pdf_page'],
  ['zoom-out', 'pdf_zoomOut'],
  ['zoom-in', 'pdf_zoomIn'],
  ['query', 'pdf_find'],
  ['previous', 'pdf_previous'],
  ['next', 'pdf_next'],
  ['close', 'pdf_close'],
]) {
  element(id).title = t(key)
  element(id).setAttribute('aria-label', t(key))
}
document.documentElement.lang = chrome.i18n.getUILanguage()

open().catch(fallBack)
