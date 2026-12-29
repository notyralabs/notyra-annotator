import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, inflateRawSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { packExtension } from '../scripts/pack.mjs'

/** ZIP の末尾の一覧から、ファイルを取り出す */
function unzip(zip: Buffer): Map<string, Buffer> {
  const files = new Map<string, Buffer>()
  const end = zip.length - 22
  expect(zip.readUInt32LE(end)).toBe(0x06054b50)
  let at = zip.readUInt32LE(end + 16)
  for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
    expect(zip.readUInt32LE(at)).toBe(0x02014b50)
    const size = zip.readUInt32LE(at + 20)
    const nameLength = zip.readUInt16LE(at + 28)
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength)

    const local = zip.readUInt32LE(at + 42)
    expect(zip.readUInt32LE(local)).toBe(0x04034b50)
    const start = local + 30 + zip.readUInt16LE(local + 26)
    const data = inflateRawSync(zip.subarray(start, start + size))
    expect(crc32(data)).toBe(zip.readUInt32LE(at + 16))
    expect(data.length).toBe(zip.readUInt32LE(at + 24))
    files.set(name, data)
    at += 46 + nameLength
  }
  expect(at).toBe(end)
  return files
}

describe('ストアに提出する ZIP', () => {
  let directory = ''
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'notyra-pack-'))
    await cp('public', directory, { recursive: true })
    await writeFile(join(directory, 'background.js'), 'const a = 1\n')
  })
  afterEach(() => rm(directory, { recursive: true, force: true }))

  it('key だけを外し、ほかはそのまま入れる', async () => {
    const { version, zip } = await packExtension(directory)
    const files = unzip(zip)

    const original = JSON.parse(await readFile('public/manifest.json', 'utf8'))
    expect(original.key).toBeTypeOf('string')
    const packed = JSON.parse(String(files.get('manifest.json')))
    expect(packed).toEqual({ ...original, key: undefined })
    expect('key' in packed).toBe(false)
    expect(version).toBe(original.version)

    expect([...files.keys()]).toEqual(
      expect.arrayContaining([
        '_locales/en/messages.json',
        '_locales/ja/messages.json',
        'background.js',
        'icons/128.png',
      ])
    )
    for (const [name, data] of files)
      if (name !== 'manifest.json')
        expect(data.equals(await readFile(join(directory, name))), name).toBe(
          true
        )
  })

  it('同じ内容からは同じ ZIP を作る', async () => {
    const first = await packExtension(directory)
    const second = await packExtension(directory)
    expect(first.zip.equals(second.zip)).toBe(true)
  })

  it('検査に通らないものはまとめない', async () => {
    await mkdir(join(directory, 'chunks'))
    await writeFile(join(directory, 'chunks/a.js'), 'fetch("/x")')
    await expect(packExtension(directory)).rejects.toThrow('chunks/a.js')
  })
})
