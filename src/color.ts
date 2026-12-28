/** ハイライトの色。Notyra 本体の `Color` と同じ（`tests/contract.json`） */
export const COLORS = ['yellow', 'green', 'blue', 'pink', 'purple'] as const
export type Color = (typeof COLORS)[number]

export const isColor = (value: unknown): value is Color =>
  COLORS.includes(value as Color)

/** 最後に使った色。ブラウザーを終了しても残す（メモの内容は含まない） */
const KEY = 'color'

export async function readColor(): Promise<Color> {
  const { [KEY]: color } = await chrome.storage.local.get(KEY)
  return isColor(color) ? color : 'yellow'
}

export const writeColor = (color: Color) =>
  chrome.storage.local.set({ [KEY]: color })
