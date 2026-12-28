import { cp, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  checkExtension,
  checkFile,
  checkManifest,
  PDFJS_ROOT,
} from '../scripts/policy.mjs'

const manifest = () => JSON.parse(readFileSync('public/manifest.json', 'utf8'))

describe('拡張機能の検査', () => {
  it.each([
    'fetch("/x")',
    'globalThis["fetch"](u)',
    'new XMLHttpRequest()',
    'new WebSocket(u)',
    'new EventSource(u)',
    'navigator.sendBeacon(u, d)',
    'new RTCPeerConnection()',
    'importScripts(u)',
    'eval(s)',
    'new Function(s)',
    'window.open(u)',
    'location.href = u',
    'location = u',
    'location.assign(u)',
    'chrome.tabs.create({ url })',
    'chrome.tabs.update(id, { url })',
    'el.innerHTML = s',
    'img.src = "https://example.com/" + memo',
    'img.src = u',
    'new Image()',
    'document.createElement("img")',
    'el.setAttribute("src", u)',
    'el.setAttribute(name, u)',
    'el.style.backgroundImage = u',
    'el.style.setProperty("background", u)',
    'sheet = "a { background: url(" + u',
    'link.href = u',
    'link.click()',
    'form.submit()',
    'navigation.navigate(u)',
    'history.pushState(null, "", u)',
    'import("./x.js")',
    'window.postMessage(memo, "*")',
    'document.cookie = memo',
    'localStorage.x = memo',
  ])('通信や遷移ができるコードを拒否する: %s', code => {
    expect(checkFile('a.js', code)).not.toEqual([])
  })

  it('通常のコードは許可する', () => {
    expect(
      checkFile(
        'a.js',
        'if (location.href === u) el.textContent = chrome.i18n.getMessage("x"); port.postMessage(m); el.setAttribute("aria-label", l); el.style.setProperty("--x", x); new URL(u)'
      )
    ).toEqual([])
  })

  it.each([
    ['a.css', 'a { background: url(https://example.com/a.png) }'],
    ['a.css', '@import "//example.com/a.css";'],
    ['a.css', 'a { background: url(a.png) }'],
    ['a.html', '<img src="//example.com/a.png">'],
    ['a.html', '<script>x()</script>'],
    ['a.html', '<p onclick="x()">'],
    ['a.html', '<meta http-equiv="refresh" content="0">'],
    ['a.html', '<iframe src="a.html"></iframe>'],
  ])('外部の読み込みを拒否する: %s %s', (name, source) => {
    expect(checkFile(name, source)).not.toEqual([])
  })

  it('現在の manifest を許可する', () => {
    expect(checkManifest(manifest())).toEqual([])
  })

  it.each([
    { host_permissions: ['<all_urls>'] },
    { optional_host_permissions: ['<all_urls>'] },
    { content_scripts: [{ matches: ['<all_urls>'], js: ['content.js'] }] },
    { web_accessible_resources: [] },
    { externally_connectable: { matches: ['*://*/*'] } },
    { permissions: ['nativeMessaging', 'cookies'] },
    { content_security_policy: undefined },
    { mime_types_handler: undefined },
    {
      mime_types_handler: {
        'application/pdf': { handler_url: 'viewer.html', can_embed: true },
      },
    },
    {
      mime_types_handler: {
        ...manifest().mime_types_handler,
        'text/html': { handler_url: 'viewer.html', can_embed: false },
      },
    },
    {
      content_security_policy: {
        extension_pages:
          "default-src 'none'; connect-src https://example.com; form-action 'none'; base-uri 'none'",
      },
    },
    {
      content_security_policy: {
        extension_pages: "default-src 'self'; script-src 'self'",
      },
    },
  ])('権限や CSP を緩める変更を拒否する: %j', change => {
    expect(checkManifest({ ...manifest(), ...change })).not.toEqual([])
  })

  it('ライセンスの一覧に、同梱している版を書いている', () => {
    const { version } = JSON.parse(
      readFileSync(join(PDFJS_ROOT, 'package.json'), 'utf8')
    )
    expect(readFileSync('public/THIRD_PARTY_LICENSES.txt', 'utf8')).toContain(
      `PDF.js ${version} `
    )
  })

  it('同梱する PDF.js は、配布元のファイルと同じ場合だけ許可する', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'notyra-policy-'))
    try {
      const build = join(directory, 'pdfjs/build')
      await mkdir(build, { recursive: true })
      await cp('public/manifest.json', join(directory, 'manifest.json'))
      await cp(join(PDFJS_ROOT, 'build/pdf.mjs'), join(build, 'pdf.mjs'))
      expect(await checkExtension(directory)).toEqual([])

      await writeFile(join(build, 'pdf.mjs'), '// 変更')
      await writeFile(join(build, 'extra.mjs'), '')
      const problems = await checkExtension(directory)
      expect(problems).toHaveLength(2)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
