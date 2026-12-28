/**
 * Notyra Annotator（ブラウザー拡張機能）が Notyra 以外と通信しないことの検査。
 *
 * CSP は拡張機能のページの通信を止めるが、Web ページに挿入するスクリプトの通信と、
 * 画面遷移による送信は止められない。そのため、ビルドした結果に通信できる API が
 * 1つでも含まれていれば、ビルドを失敗させる。
 *
 * これは誤って混入させないための検査で、悪意のある難読化を見破るものではない。
 *
 * 同梱する PDF.js は通信できる API を含むので、代わりに配布元のファイルと同じことを
 * 確かめる。動くのは拡張機能のページの中だけなので、外部との通信は CSP が止める。
 */
import { readdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, extname, join, relative } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

/** インストールした pdfjs-dist。内容は pnpm-lock.yaml のハッシュで固定している */
export const PDFJS_ROOT = dirname(
  createRequire(import.meta.url).resolve('pdfjs-dist/package.json')
)
/** 同梱先のフォルダー */
const PDFJS = 'pdfjs/'

const FORBIDDEN_CODE = [
  ['fetch', /\bfetch\b/],
  ['XMLHttpRequest', /\bXMLHttpRequest\b/],
  ['WebSocket', /\bWebSocket(?:Stream)?\b/],
  ['WebTransport', /\bWebTransport\b/],
  ['EventSource', /\bEventSource\b/],
  ['sendBeacon', /\bsendBeacon\b/],
  ['RTCPeerConnection', /\bRTCPeerConnection\b/],
  ['importScripts', /\bimportScripts\b/],
  ['eval', /\beval\b|\bnew Function\b/],
  ['window.open', /\bwindow\.open\b/],
  [
    'location の変更',
    /\blocation(?:\.href)?\s*=[^=]|\blocation\.(?:assign|replace)\b/,
  ],
  [
    '画面遷移',
    /\bnavigation\.(?:navigate|reload|back|forward|traverseTo)\b|\bhistory\.|\.(?:submit|requestSubmit|click)\(/,
  ],
  // 要素に URL を設定するだけで、ブラウザーが読み込みを始める
  [
    'URL の設定',
    /\.(?:src|srcset|href|action|formAction|poster|background\w*|cssText)\s*=[^=]|\.style\b(?!\.setProperty\(\s*["'`]--)|\bsetAttribute(?:NS)?\(\s*(?!["'`](?:aria-[a-z]+|role)["'`])/,
  ],
  [
    '読み込みを行う要素の作成',
    /\bcreateElement(?:NS)?\(\s*["'`]|\bnew (?:Image|Audio|Worker|SharedWorker|FontFace)\b/,
  ],
  ['動的な読み込み', /\bimport\s*\(/],
  // ページに重ねる部品の CSS は、JavaScript の中に入る
  ['CSS からの読み込み', /(?<!\bnew )\burl\(|\bimage-set\(|@import\b/i],
  // ページや、ページのサイトに渡る経路
  [
    'ページへの受け渡し',
    /\b(?:window|document|self|globalThis|parent|top)\.(?:postMessage|dispatchEvent)\b|\bBroadcastChannel\b|\b(?:document\.cookie|localStorage|sessionStorage|indexedDB)\b/,
  ],
  ['ページを開く API', /\bchrome\.(?:tabs|windows)\.(?:create|update)\b/],
  [
    'HTML の挿入',
    /\b(?:innerHTML|outerHTML|insertAdjacentHTML|srcdoc)\b|\bdocument\.write\b/,
  ],
  ['外部の URL', /\b(?:https?|wss?):\/\//i],
]
// CSS と HTML からの読み込みも、同梱したファイルだけに限る
const FORBIDDEN_MARKUP = [
  ['CSS からの読み込み', /\burl\(|\bimage-set\(|@import\b/i],
  ['外部の URL', /(?:\b(?:https?|wss?|ftp):)?\/\/[a-z0-9]/i],
  ['インラインのスクリプト', /<script(?![^>]*\bsrc=)|\son[a-z]+\s*=/i],
  [
    'ページの遷移',
    /http-equiv\s*=\s*["']?refresh|<(?:form|iframe|object|embed|base)\b/i,
  ],
]

/** 理由を `docs/design.md` に書いたうえで、必要になった段階で追加する */
const ALLOWED_PERMISSIONS = new Set([
  'activeTab',
  'nativeMessaging',
  'scripting',
  'sidePanel',
  'storage',
])
/** 利用者がサイトごとに許可したときだけ有効になる。インストール時には要求しない */
const OPTIONAL_HOSTS = 'http://*/* https://*/*'
const ALLOWED_MANIFEST_KEYS = new Set([
  'manifest_version',
  'name',
  'description',
  'version',
  'default_locale',
  'minimum_chrome_version',
  'key',
  'icons',
  'action',
  'background',
  'permissions',
  'optional_host_permissions',
  'content_security_policy',
  'mime_types_handler',
])
/** 引き受けるのは PDF だけで、ページに埋め込まれたものには手を出さない */
const MIME_TYPES_HANDLER = {
  'application/pdf': { handler_url: 'viewer.html', can_embed: false },
}

/** @returns {string[]} */
export function checkFile(name, source) {
  const extension = extname(name)
  const rules =
    extension === '.js'
      ? FORBIDDEN_CODE
      : extension === '.css' || extension === '.html'
        ? FORBIDDEN_MARKUP
        : []
  return rules
    .filter(([, pattern]) => pattern.test(source))
    .map(([label]) => `${name}: ${label}`)
}

/** @returns {string[]} */
export function checkManifest(manifest) {
  const problems = []
  for (const key of Object.keys(manifest))
    if (!ALLOWED_MANIFEST_KEYS.has(key)) problems.push(`manifest.json: ${key}`)
  for (const permission of manifest.permissions ?? [])
    if (!ALLOWED_PERMISSIONS.has(permission))
      problems.push(`manifest.json: 権限 ${permission}`)
  if (manifest.optional_host_permissions?.join(' ') !== OPTIONAL_HOSTS)
    problems.push('manifest.json: optional_host_permissions')
  if (!isDeepStrictEqual(manifest.mime_types_handler, MIME_TYPES_HANDLER))
    problems.push('manifest.json: mime_types_handler')

  const csp = new Map(
    (manifest.content_security_policy?.extension_pages ?? '')
      .split(';')
      .map(directive => directive.trim().split(/\s+/))
      .map(([name, ...values]) => [name, values])
  )
  if (csp.get('default-src')?.join(' ') !== "'none'")
    problems.push("manifest.json: default-src は 'none' にする")
  // `frame-ancestors 'none'` を付けると、ブラウザーが PDF ビューアを表示できない。
  // `web_accessible_resources` がないので、Web ページには埋め込まれない
  for (const name of ['form-action', 'base-uri'])
    if (csp.get(name)?.join(' ') !== "'none'")
      problems.push(`manifest.json: ${name} は 'none' にする`)
  for (const [name, values] of csp)
    for (const value of values)
      if (value !== "'self'" && value !== "'none'")
        problems.push(`manifest.json: ${name} ${value}`)
  return problems
}

async function isOriginal(path, name) {
  const original = await readFile(join(PDFJS_ROOT, name)).catch(() => null)
  return original?.equals(await readFile(path)) ?? false
}

/** ビルド済みの拡張機能を検査する。 @returns {Promise<string[]>} */
export async function checkExtension(directory) {
  const problems = []
  const entries = await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  })
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    const name = relative(directory, path).replaceAll('\\', '/')
    if (name.startsWith(PDFJS)) {
      if (!(await isOriginal(path, name.slice(PDFJS.length))))
        problems.push(`${name}: 配布元の PDF.js と違う`)
    } else if (name === 'manifest.json')
      problems.push(...checkManifest(JSON.parse(await readFile(path, 'utf8'))))
    else if (['.js', '.css', '.html'].includes(extname(name)))
      problems.push(...checkFile(name, await readFile(path, 'utf8')))
    else if (!['.json', '.png', '.txt'].includes(extname(name)))
      problems.push(`${name}: 検査できない種類のファイル`)
  }
  if (!entries.some(entry => entry.name === 'manifest.json'))
    problems.push('manifest.json がありません')
  return problems
}

/** ビルドの最後に検査する Vite プラグイン */
export function extensionPolicy() {
  let directory = ''
  return {
    name: 'notyra-extension-policy',
    configResolved(config) {
      directory = join(config.root, config.build.outDir)
    },
    async closeBundle() {
      const problems = await checkExtension(directory)
      if (problems.length > 0)
        throw new Error(`拡張機能の検査に失敗しました\n${problems.join('\n')}`)
    },
  }
}
