/**
 * Notyra との唯一の通信経路。
 *
 * ブラウザーの Native Messaging だけを使い、ネットワークは使わない。
 * 応答も信頼せず、形式を確認してから使う。
 */

import { type Color, isColor } from './color'
import { hasConsent } from './consent'
import {
  type Annotation,
  isRecord,
  type NewAnnotation,
  parseSelector,
  type Source,
} from './types'

/** Notyra 本体が登録する名前と同じ（`tests/contract.json`） */
const HOST_NAME = 'net.y_shin.notyra.annotator'
/** Notyra 本体が受け付ける版と同じ（`tests/contract.json`） */
const PROTOCOL_VERSION = 1

export type ErrorCode =
  /** データの扱いの説明に同意していない */
  | 'noConsent'
  /** Notyra が起動していないか、ブラウザー連携が無効 */
  | 'notRunning'
  /** ブラウザー連携が一度も有効にされていない（ブラウザーに未登録） */
  | 'notRegistered'
  /** 登録された Notyra と、この拡張機能の ID が一致しない */
  | 'forbidden'
  | 'untrustedPeer'
  | 'timeout'
  | 'unsupportedVersion'
  /** 保存先が未設定か、見つからない */
  | 'noFolder'
  /** メモが Notyra で削除されている */
  | 'notFound'
  /** メモが Notyra で編集されている */
  | 'conflict'
  | 'saveFailed'
  | 'internal'

export class NotyraError extends Error {
  constructor(readonly code: ErrorCode) {
    super(code)
    this.name = 'NotyraError'
  }
}

export interface Status {
  appVersion: string
  /** 保存先のフォルダーが使える */
  ready: boolean
}

/** Notyra からのエラーのうち、利用者への案内が変わるもの */
const APP_ERRORS: ReadonlySet<string> = new Set<ErrorCode>([
  'notRunning',
  'forbidden',
  'untrustedPeer',
  'timeout',
  'unsupportedVersion',
  'noFolder',
  'notFound',
  'conflict',
  'saveFailed',
])

/** Chrome / Edge が返す定型の英文を分類する（コードは提供されていない） */
function browserErrorCode(error: unknown): ErrorCode {
  const message = error instanceof Error ? error.message : String(error)
  if (/host not found/i.test(message)) return 'notRegistered'
  if (/forbidden/i.test(message)) return 'forbidden'
  return 'internal'
}

let nextId = 0

async function request(
  op: string,
  params?: object
): Promise<Record<string, unknown>> {
  if (!(await hasConsent())) throw new NotyraError('noConsent')
  nextId += 1
  const id = nextId
  let response: unknown
  try {
    response = await chrome.runtime.sendNativeMessage(HOST_NAME, {
      v: PROTOCOL_VERSION,
      id,
      op,
      ...(params && { params }),
    })
  } catch (error) {
    throw new NotyraError(browserErrorCode(error))
  }
  if (!isRecord(response) || response.id !== id)
    throw new NotyraError('internal')
  if (response.ok === true && isRecord(response.result)) return response.result
  throw new NotyraError(
    typeof response.error === 'string' && APP_ERRORS.has(response.error)
      ? (response.error as ErrorCode)
      : 'internal'
  )
}

export async function getStatus(): Promise<Status> {
  const { appVersion, ready } = await request('status')
  if (typeof appVersion !== 'string' || typeof ready !== 'boolean')
    throw new NotyraError('internal')
  return { appVersion, ready }
}

function parseAnnotation(value: unknown): Annotation | null {
  if (!isRecord(value)) return null
  const { id, createdAt, updatedAt, color, note } = value
  const selector = parseSelector(value.selector)
  return typeof id === 'string' &&
    typeof createdAt === 'string' &&
    typeof updatedAt === 'string' &&
    typeof note === 'string' &&
    isColor(color) &&
    selector
    ? { id, createdAt, updatedAt, color, selector, note }
    : null
}

function requireAnnotation(value: unknown): Annotation {
  const annotation = parseAnnotation(value)
  if (!annotation) throw new NotyraError('internal')
  return annotation
}

export interface AnnotationList {
  annotations: Annotation[]
  /** 大きすぎるなどの理由で読み取れなかった件数 */
  unreadable: number
}

export async function listAnnotations(source: Source): Promise<AnnotationList> {
  const annotations: Annotation[] = []
  let unreadable = 0
  let offset = 0
  for (;;) {
    const { items, next } = await request('list', { source, offset })
    if (!Array.isArray(items)) throw new NotyraError('internal')
    for (const item of items) {
      const annotation = parseAnnotation(item)
      if (annotation) annotations.push(annotation)
      else unreadable += 1
    }
    if (next === null) return { annotations, unreadable }
    // 必ず先に進む応答だけを認め、終わらない繰り返しを防ぐ
    if (!Number.isSafeInteger(next) || (next as number) <= offset)
      throw new NotyraError('internal')
    offset = next as number
  }
}

export const createAnnotation = async (annotation: NewAnnotation) => {
  // 下書きだけの項目を送らない
  const { id, source, title, selector, color, note } = annotation
  return requireAnnotation(
    await request('create', { id, source, title, selector, color, note })
  )
}

export const updateAnnotation = async (
  source: Source,
  id: string,
  baseNote: string,
  { note, color }: { note: string; color: Color }
) =>
  requireAnnotation(
    await request('update', { source, id, baseNote, note, color })
  )

export const deleteAnnotation = async (source: Source, id: string) => {
  await request('delete', { source, id })
}
