import { cp, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin, type UserConfig } from 'vite'
import { extensionPolicy, PDFJS_ROOT } from './scripts/policy.mjs'

const root = fileURLToPath(new URL('.', import.meta.url))

/**
 * PDF.js は、配布されているファイルを加工せずに同梱する。
 * 拡張機能の検査で、元のファイルと1バイトも違わないことを確かめられるようにするため。
 */
const PDFJS_FILES = [
  'LICENSE',
  'build/pdf.mjs',
  'build/pdf.worker.mjs',
  'web/pdf_viewer.mjs',
  'web/pdf_viewer.css',
  'web/images',
  'cmaps',
  'standard_fonts',
  // WebAssembly を使わずに画像を展開する部品
  'wasm/jbig2_nowasm_fallback.js',
  'wasm/openjpeg_nowasm_fallback.js',
  'wasm/LICENSE_JBIG2',
  'wasm/LICENSE_OPENJPEG',
  'wasm/LICENSE_PDFJS_JBIG2',
  'wasm/LICENSE_PDFJS_OPENJPEG',
]

function pdfjs(): Plugin {
  return {
    name: 'notyra-pdfjs',
    async writeBundle({ dir }) {
      if (!dir) throw new Error('出力先がありません')
      for (const file of PDFJS_FILES) {
        const target = join(dir, 'pdfjs', file)
        await mkdir(dirname(target), { recursive: true })
        await cp(join(PDFJS_ROOT, file), target, { recursive: true })
      }
    },
  }
}

/**
 * Web ページに挿入するスクリプト（content）は `import` を使えないので、
 * 1ファイルにまとめる別のビルドにする。検査は両方のビルドの最後に行う。
 */
export default defineConfig(
  ({ mode }): UserConfig => ({
    root,
    // 拡張機能のページから相対パスで読み込む
    base: './',
    plugins: [mode !== 'content' && pdfjs(), extensionPolicy()],
    build: {
      outDir: 'dist',
      emptyOutDir: mode !== 'content',
      copyPublicDir: mode !== 'content',
      target: 'chrome151',
      // 審査と検査で読めるように圧縮しない
      minify: false,
      // 既定の polyfill は fetch を使う。Chrome では不要
      modulePreload: false,
      rollupOptions: {
        input:
          mode === 'content'
            ? { content: `${root}src/content.ts` }
            : {
                panel: `${root}panel.html`,
                viewer: `${root}viewer.html`,
                background: `${root}src/background.ts`,
              },
        external: ['pdfjs-dist', 'pdfjs-dist/web/pdf_viewer.mjs'],
        output: {
          format: mode === 'content' ? 'iife' : 'es',
          paths: {
            'pdfjs-dist': './pdfjs/build/pdf.mjs',
            'pdfjs-dist/web/pdf_viewer.mjs': './pdfjs/web/pdf_viewer.mjs',
          },
          // 依存ライブラリのコメントにある URL を、検査の対象に残さない
          comments: false,
          entryFileNames: '[name].js',
          chunkFileNames: 'chunks/[name].js',
          assetFileNames: 'assets/[name][extname]',
        },
      },
    },
  })
)
