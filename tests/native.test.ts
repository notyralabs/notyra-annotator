import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { COLORS } from '../src/color'
import {
  createAnnotation,
  deleteAnnotation,
  getStatus,
  listAnnotations,
  updateAnnotation,
} from '../src/native'
import { MAX_NOTE, MAX_QUOTE } from '../src/types'
import contract from './contract.json'

const send = vi.fn()
/** `storage.local` の内容。1 は、今の説明に同意していることを表す */
let stored: Record<string, unknown> = { consent: 1 }

describe('Notyra との通信', () => {
  beforeEach(() => {
    send.mockReset()
    vi.stubGlobal('chrome', {
      runtime: { sendNativeMessage: send },
      storage: { local: { get: async () => stored } },
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const reply = (response: object) =>
    send.mockImplementation(async (_host, { id }) => ({
      v: 1,
      id,
      ...response,
    }))

  it('状態を取得する', async () => {
    reply({ ok: true, result: { appVersion: '4.1.0', ready: true } })
    await expect(getStatus()).resolves.toEqual({
      appVersion: '4.1.0',
      ready: true,
    })
    expect(send).toHaveBeenCalledWith('net.y_shin.notyra.annotator', {
      v: 1,
      id: expect.any(Number),
      op: 'status',
    })
  })

  it.each([{}, { consent: 0 }, { consent: true }])(
    '今の説明に同意するまでは、何も渡さない: %j',
    async items => {
      stored = items
      try {
        await expect(getStatus()).rejects.toMatchObject({ code: 'noConsent' })
        await expect(
          listAnnotations({ url: 'https://example.com/' })
        ).rejects.toMatchObject({ code: 'noConsent' })
      } finally {
        stored = { consent: 1 }
      }
      expect(send).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['Specified native messaging host not found.', 'notRegistered'],
    [
      'Access to the specified native messaging host is forbidden.',
      'forbidden',
    ],
    ['Native host has exited.', 'internal'],
  ])('ブラウザーのエラー「%s」を %s に分類する', async (message, code) => {
    send.mockRejectedValue(new Error(message))
    await expect(getStatus()).rejects.toMatchObject({ code })
  })

  it.each([
    [{ ok: false, error: 'notRunning' }, 'notRunning'],
    [{ ok: false, error: 'noFolder' }, 'noFolder'],
    [{ ok: false, error: 'unknownOperation' }, 'internal'],
    [{ ok: false, error: '<b>x</b>' }, 'internal'],
    [{ ok: true, result: { appVersion: 1, ready: true } }, 'internal'],
    [{ ok: true }, 'internal'],
    [{ id: -1, ok: true, result: {} }, 'internal'],
  ])('想定外の応答 %j を %s として扱う', async (response, code) => {
    reply(response)
    await expect(getStatus()).rejects.toMatchObject({ code })
  })
})

describe('メモの読み書き', () => {
  const source = { url: 'https://example.com/article' }
  const pdf = '0123456789abcdef0123456789abcdef'
  const annotation = {
    id: '123e4567-e89b-42d3-a456-426614174000',
    createdAt: '2026-12-28T00:00:00.000Z',
    updatedAt: '2026-12-28T00:00:00.000Z',
    selector: {
      quote: 'quoted text',
      prefix: 'before ',
      suffix: ' after',
      start: 7,
      end: 18,
    },
    color: 'green' as const,
    note: 'memo',
  }
  const answer = (...results: object[]) => {
    for (const result of results)
      send.mockImplementationOnce(async (_host, { id }) => ({
        v: 1,
        id,
        ok: true,
        result,
      }))
  }

  beforeEach(() => {
    send.mockReset()
    vi.stubGlobal('chrome', {
      runtime: { sendNativeMessage: send },
      storage: { local: { get: async () => stored } },
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('アプリのテストと同じ要求を送る', async () => {
    answer(
      { appVersion: '1', ready: true },
      annotation,
      { items: [annotation], next: null },
      { ...annotation, note: 'edited' },
      {},
      annotation,
      { items: [], next: null }
    )
    await getStatus()
    const { id, selector, color, note } = annotation
    await createAnnotation({
      id,
      source,
      title: 'Article',
      selector,
      color,
      note,
      // 下書きだけの項目は送られない
      ...{ tab: 1, at: 2 },
    })
    await listAnnotations(source)
    await updateAnnotation(source, id, 'memo', {
      note: 'edited',
      color: 'pink',
    })
    await deleteAnnotation(source, id)
    await createAnnotation({
      id: id.replace(/0$/, '1'),
      source: { url: 'https://example.com/paper.pdf', pdf },
      title: 'Paper',
      selector: {
        quote: 'quoted text',
        prefix: '',
        suffix: ' after',
        start: 0,
        end: 11,
        page: 3,
      },
      color: 'yellow',
      note: '',
    })
    await listAnnotations({ pdf })
    expect(
      send.mock.calls.map(([, message], index) => ({
        ...message,
        id: index + 1,
      }))
    ).toEqual(contract.requests)
  })

  it('一覧の続きを最後まで受け取り、読めない項目を数える', async () => {
    answer(
      { items: [annotation, { ...annotation, color: 'x' }], next: 2 },
      { items: [annotation], next: null }
    )
    await expect(listAnnotations(source)).resolves.toEqual({
      annotations: [annotation, annotation],
      unreadable: 1,
    })
    expect(send.mock.calls[1][1].params).toEqual({ source, offset: 2 })
  })

  it('PDF のメモは、ページ番号も受け取る', async () => {
    const paged = (page: unknown) => ({
      ...annotation,
      selector: { ...annotation.selector, page },
    })
    answer({ items: [paged(3), paged(0), paged('1')], next: null })
    await expect(listAnnotations({ pdf })).resolves.toEqual({
      annotations: [paged(3)],
      unreadable: 2,
    })
  })

  it('先に進まない応答で、繰り返しを続けない', async () => {
    answer({ items: [], next: 0 })
    await expect(listAnnotations(source)).rejects.toMatchObject({
      code: 'internal',
    })
  })
})

// `contract.json` は Notyra 本体にも同じものがあり、本体のテストで照合している
describe('アプリとの取り決め', () => {
  const read = (path: string) => readFileSync(path, 'utf8')

  it('manifest の key から決まる ID が、アプリの許可する ID と同じ', () => {
    const { key } = JSON.parse(read('public/manifest.json'))
    const id = [
      ...createHash('sha256')
        .update(Buffer.from(key, 'base64'))
        .digest()
        .subarray(0, 16),
    ]
      .flatMap(byte => [byte >> 4, byte & 15])
      .map(nibble => 'abcdefghijklmnop'[nibble])
      .join('')
    expect(id).toBe(contract.extensionId)
  })

  it('ホスト名と、日英の文言のキーが揃っている', () => {
    expect(read('src/native.ts')).toContain(`'${contract.hostName}'`)
    const keys = (language: string) =>
      Object.keys(JSON.parse(read(`public/_locales/${language}/messages.json`)))
    expect(keys('ja')).toEqual(keys('en'))
    for (const code of [
      'noConsent',
      'notRunning',
      'notRegistered',
      'forbidden',
      'untrustedPeer',
      'timeout',
      'unsupportedVersion',
      'noFolder',
      'notFound',
      'conflict',
      'saveFailed',
      'internal',
    ])
      expect(keys('ja')).toEqual(
        expect.arrayContaining([`status_${code}`, `help_${code}`])
      )
  })
  it('文字数の上限が、アプリと同じ', () => {
    expect([MAX_NOTE, MAX_QUOTE]).toEqual([contract.maxNote, contract.maxQuote])
  })

  it('色が、アプリ・ページ・サイドパネルで揃っている', () => {
    expect([...COLORS]).toEqual(contract.colors)
    const swatches = (path: string) =>
      read(path).match(/\[data-color="\w+"\] \{\s+--color: #\w+;/g)
    expect(swatches('src/overlay.css')).toHaveLength(COLORS.length)
    expect(swatches('src/overlay.css')).toEqual(swatches('src/panel.css'))
    for (const color of COLORS)
      expect(read('public/content.css')).toContain(
        `::highlight(notyra-annotator-${color})`
      )
  })

  it('画面で使う文言が、すべて用意されている', () => {
    const keys = Object.keys(
      JSON.parse(read('public/_locales/ja/messages.json'))
    )
    const source = (name: string) => read(`src/${name}.ts`)
    const panel = source('panel')
    const used = [
      ...[panel, ...['annotator', 'overlay', 'viewer'].map(source)]
        .join('\n')
        .matchAll(/\b(?:t|getMessage)\(\s*'(\w+)'/g),
      ...panel.matchAll(/\bbutton\(\s*'(\w+)'/g),
      ...panel.matchAll(/iconButton\('\w+', '(\w+)'/g),
      ...panel.matchAll(/'(hint_\w+)'/g),
      ...(panel + source('viewer')).matchAll(/\['[\w-]+', '(\w+)'\]/g),
    ]
      .map(match => match[1])
      .concat(COLORS.map(color => `color_${color}`))
      .concat(
        'adder_note',
        'adder_highlight',
        'hint_tooLong',
        'hint_onePage',
        'pdf_count'
      )
    expect(used.length).toBeGreaterThan(15)
    expect(keys).toEqual(expect.arrayContaining(used))
  })
})
