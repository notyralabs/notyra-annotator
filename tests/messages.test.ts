import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sitePattern, syncAutoDisplay } from '../src/site'
import { groupMarks, Overlay } from '../src/overlay'
import { parsePageMessage } from '../src/types'

afterEach(() => vi.unstubAllGlobals())

describe('ページからの知らせの確認', () => {
  beforeEach(() =>
    vi.stubGlobal('chrome', {
      runtime: {
        id: 'self',
        getURL: (path: string) => `chrome-extension://self/${path}`,
      },
    })
  )

  const message = {
    type: 'page',
    source: { url: 'https://example.com/a' },
    title: 't',
    panel: false,
  }
  const sender = {
    id: 'self',
    frameId: 0,
    origin: 'https://example.com',
    tab: { id: 3 },
  } as chrome.runtime.MessageSender

  it('送信元と一致する知らせだけを受け付ける', () => {
    expect(parsePageMessage(message, sender)).toEqual({ ...message, tab: 3 })
  })

  it('ハイライトの保存は、位置と色が正しいときだけ受け付ける', () => {
    const selector = { quote: 'q', prefix: '', suffix: '', start: 0, end: 1 }
    const highlight = {
      type: 'highlight',
      source: message.source,
      title: 't',
      selector,
      color: 'blue',
    }
    expect(parsePageMessage(highlight, sender)).toEqual({
      ...highlight,
      tab: 3,
    })
    expect(
      parsePageMessage({ ...highlight, color: 'url(x)' }, sender)
    ).toBeNull()
    expect(
      parsePageMessage({ ...highlight, selector: { quote: 1 } }, sender)
    ).toBeNull()
  })

  const pdf = '0123456789abcdef0123456789abcdef'
  const viewer = {
    id: 'self',
    frameId: 9,
    origin: 'chrome-extension://self',
    url: 'chrome-extension://self/viewer.html',
    tab: { id: 3 },
  } as chrome.runtime.MessageSender

  it.each([{ url: 'https://example.com/a.pdf', pdf }, { pdf }])(
    'PDF ビューアからは、PDF の知らせを受け付ける: %j',
    source => {
      expect(parsePageMessage({ ...message, source }, viewer)).toEqual({
        ...message,
        source,
        tab: 3,
      })
      // Web ページは、PDF ビューアを名乗れない
      expect(parsePageMessage({ ...message, source }, sender)).toBeNull()
    }
  )

  it.each([
    [
      '拡張機能の別の画面',
      { pdf },
      { url: 'chrome-extension://self/panel.html' },
    ],
    ['PDF の識別子がない', message.source, {}],
    ['識別子の形式の違い', { pdf: '../x' }, {}],
    ['対象がない', {}, {}],
  ])('PDF ビューアの形をした知らせを無視する: %s', (_name, source, from) => {
    expect(
      parsePageMessage({ ...message, source }, { ...viewer, ...from })
    ).toBeNull()
  })

  it.each([
    ['別の拡張機能', message, { ...sender, id: 'other' }],
    ['ページ内の枠', message, { ...sender, frameId: 1 }],
    ['タブ以外', message, { ...sender, tab: undefined }],
    [
      '別のサイト',
      { ...message, source: { url: 'https://bank.example/' } },
      sender,
    ],
    ['不正な URL', { ...message, source: { url: 'x' } }, sender],
    ['別の種類', { ...message, type: 'x' }, sender],
    ['形式の違い', null, sender],
  ])('%s からの知らせを無視する', (_name, value, from) => {
    expect(
      parsePageMessage(value, from as chrome.runtime.MessageSender)
    ).toBeNull()
  })
})

describe('メモの位置の印', () => {
  const marks = (...positions: number[]) =>
    positions.map((y, index) => ({
      id: String(index),
      color: 'blue' as const,
      y,
    }))

  it('近いものをまとめ、画面の外にあるものは近い順に上下へ寄せる', () => {
    const { above, inside, below } = groupMarks(
      marks(300, -500, 310, 2000, -20, 400, 900),
      800
    )
    expect(inside.map(({ ids, y }) => [ids, y])).toEqual([
      [['0', '2'], 300],
      [['5'], 400],
    ])
    expect(above?.ids).toEqual(['4', '1'])
    expect(below?.ids).toEqual(['6', '3'])
  })

  it('拡張機能が再読み込みされた後は、描き直さない', async () => {
    const getMessage = vi.fn(() => 'x')
    vi.stubGlobal('chrome', { i18n: { getMessage } })
    let reloaded = false
    const overlay = new Overlay(
      {
        expired: () => reloaded,
        annotate: vi.fn(),
        highlight: vi.fn(),
        open: vi.fn(),
      },
      () => undefined
    )
    overlay.setMarks([{ id: '1', color: 'blue', top: () => 100 }])
    const nextFrame = () =>
      new Promise(resolve => requestAnimationFrame(resolve))

    getMessage.mockClear()
    overlay.schedule()
    await nextFrame()
    expect(getMessage).toHaveBeenCalled()

    // 再読み込みの後は、`chrome.i18n` が例外を投げる
    reloaded = true
    getMessage.mockClear()
    overlay.schedule()
    await nextFrame()
    expect(getMessage).not.toHaveBeenCalled()
    overlay.remove()
  })

  it('印がなければ何も出さない', () => {
    expect(groupMarks([], 800)).toEqual({
      above: null,
      inside: [],
      below: null,
    })
  })
})

describe('ページのスクリプト', () => {
  it('拡張機能が使えなくなった環境では、何もせずに終わる', async () => {
    // 無効になった環境では、`chrome.i18n` や `chrome.storage` は undefined になる
    vi.stubGlobal('chrome', { runtime: {} })
    await import('../src/content')
    expect(globalThis).not.toHaveProperty('__notyraAnnotator')
  })
})

describe('自動表示の許可', () => {
  it.each([
    ['https://example.com:8443/a?b#c', 'https://example.com/*'],
    ['http://localhost:3000/', 'http://localhost/*'],
    ['file:///C:/a.html', null],
    ['chrome://settings/', null],
    ['', null],
  ])('%s の許可は %s を対象にする', (url, pattern) => {
    expect(sitePattern(url)).toBe(pattern)
  })

  it.each([
    [1, [], [], 'none'],
    [1, [], [{}], 'unregisterContentScripts'],
    [1, ['https://a.example/*'], [], 'registerContentScripts'],
    [1, ['https://a.example/*'], [{}], 'updateContentScripts'],
    // 同意していなければ、許可したサイトでも動かさない
    [0, ['https://a.example/*'], [], 'none'],
    [0, ['https://a.example/*'], [{}], 'unregisterContentScripts'],
  ])(
    '同意 %j、許可 %j、登録 %j のとき %s',
    async (consent, origins, registered, expected) => {
      const scripting = {
        getRegisteredContentScripts: vi.fn(async () => registered),
        registerContentScripts: vi.fn(),
        unregisterContentScripts: vi.fn(),
        updateContentScripts: vi.fn(),
      }
      vi.stubGlobal('chrome', {
        permissions: { getAll: async () => ({ origins }) },
        storage: { local: { get: async () => ({ consent }) } },
        scripting,
      })
      await syncAutoDisplay()
      for (const [name, call] of Object.entries(scripting).slice(1))
        expect(call).toHaveBeenCalledTimes(name === expected ? 1 : 0)
      if (consent && origins.length > 0)
        expect(
          scripting[expected as 'registerContentScripts'].mock.calls[0][0]
        ).toEqual([expect.objectContaining({ matches: origins })])
    }
  )
})
