/**
 * 保存前のメモ。`storage.session` はメモリーだけに置かれ、ディスクには書かれない。
 * ブラウザーの終了や、拡張機能の再読み込みで消える。
 */
import type { Annotation, NewAnnotation, Source } from './types'

export interface Draft extends NewAnnotation {
  /** 作成した順に並べるための時刻 */
  at: number
  /** 入力中のタブ。保存を試みて失敗したものと、タブが閉じたものにはない */
  tab?: number
}

const PREFIX = 'draft:'

export async function readDrafts(): Promise<Draft[]> {
  const items = await chrome.storage.session.get(null)
  return Object.entries(items)
    .filter(([key]) => key.startsWith(PREFIX))
    .map(([, draft]) => draft as Draft)
    .sort((a, b) => a.at - b.at)
}

export const writeDraft = (draft: Draft) =>
  chrome.storage.session.set({ [PREFIX + draft.id]: draft })

export const removeDraft = (id: string) =>
  chrome.storage.session.remove(PREFIX + id)

/** 保存済みのメモの、編集中の内容 */
export interface Edit {
  source: Source
  /** 編集を始めたときのメモ */
  annotation: Annotation
  note: string
}

const editKey = (tab: number) => `edit:${tab}`

export async function readEdit(tab: number): Promise<Edit | undefined> {
  const items = await chrome.storage.session.get(editKey(tab))
  return items[editKey(tab)] as Edit | undefined
}

export const writeEdit = (tab: number, edit: Edit) =>
  chrome.storage.session.set({ [editKey(tab)]: edit })

export const removeEdit = (tab: number) =>
  chrome.storage.session.remove(editKey(tab))

/** 閉じたタブで入力中だった新しいメモを、他のタブから保存できるようにする */
export async function releaseDrafts(tab: number): Promise<void> {
  await removeEdit(tab)
  for (const draft of await readDrafts())
    if (draft.tab === tab) await writeDraft({ ...draft, tab: undefined })
}

export function onDraftsChanged(listener: () => void) {
  chrome.storage.session.onChanged.addListener(changes => {
    if (Object.keys(changes).some(key => key.startsWith(PREFIX))) listener()
  })
}
