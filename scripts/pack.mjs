/**
 * ビルド済みの拡張機能を、ストアに提出する ZIP にまとめる。
 *
 * manifest.json の `key` は、手動インストール版の ID を固定するためのもの。
 * ストアは独自の ID を割り当て、新規登録では `key` のある ZIP を受け付けないので外す。
 * ほかのファイルは、読み込んで試したものと 1 バイトも変えない。
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateRawSync } from 'node:zlib'
import { checkExtension } from './policy.mjs'

/** 1980-01-01。作った時刻を入れず、同じ内容から同じ ZIP を作る */
const DATE = 0x0021
const UTF8 = 0x0800
const DEFLATE = 8
const VERSION = 20

/** ファイル名と内容の組から ZIP を作る。 @param {[string, Buffer][]} files */
export function createZip(files) {
  const contents = []
  const directory = []
  let offset = 0
  for (const [name, data] of files) {
    const path = Buffer.from(name)
    const packed = deflateRawSync(data, { level: 9 })
    // 個々のファイルの前と、末尾の一覧の両方に入る、共通の情報
    const common = Buffer.alloc(26)
    common.writeUInt16LE(VERSION, 0)
    common.writeUInt16LE(UTF8, 2)
    common.writeUInt16LE(DEFLATE, 4)
    common.writeUInt16LE(DATE, 8)
    common.writeUInt32LE(crc32(data), 10)
    common.writeUInt32LE(packed.length, 14)
    common.writeUInt32LE(data.length, 18)
    common.writeUInt16LE(path.length, 22)

    contents.push(Buffer.from('PK\x03\x04', 'latin1'), common, path, packed)

    const made = Buffer.alloc(2)
    made.writeUInt16LE(VERSION)
    const rest = Buffer.alloc(14)
    rest.writeUInt32LE(offset, 10)
    directory.push(
      Buffer.from('PK\x01\x02', 'latin1'),
      made,
      common,
      rest,
      path
    )

    offset += 4 + common.length + path.length + packed.length
  }
  const list = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 'latin1')
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(list.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...contents, list, end])
}

/** @returns {Promise<{ version: string, zip: Buffer }>} */
export async function packExtension(directory) {
  const problems = await checkExtension(directory)
  if (problems.length > 0)
    throw new Error(`拡張機能の検査に失敗しました\n${problems.join('\n')}`)

  const entries = await readdir(directory, {
    recursive: true,
    withFileTypes: true,
  })
  const names = entries
    .filter(entry => entry.isFile())
    .map(entry =>
      relative(directory, join(entry.parentPath, entry.name)).replaceAll(
        '\\',
        '/'
      )
    )
    .sort()

  let version = ''
  const files = []
  for (const name of names) {
    let data = await readFile(join(directory, name))
    if (name === 'manifest.json') {
      const { key: _, ...manifest } = JSON.parse(data.toString('utf8'))
      version = manifest.version
      data = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`)
    }
    files.push([name, data])
  }
  return { version, zip: createZip(files) }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const { version, zip } = await packExtension(join(root, 'dist'))
  const output = join(root, 'package')
  await mkdir(output, { recursive: true })
  const path = join(output, `notyra-annotator-${version}.zip`)
  await writeFile(path, zip)
  console.log(`${path} (${(zip.length / 1024 / 1024).toFixed(1)} MB)`)
}
