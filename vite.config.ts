import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

const BASE = '/pdf-tool/'
const PDFJS_ASSET_DIRS = ['cmaps', 'standard_fonts', 'wasm']

// 把 pdf.js 的 CJK cMap、標準字型與 wasm 解碼器放到 /pdfjs/，開發與建置都提供。
function pdfjsAssets(): Plugin {
  const require = createRequire(import.meta.url)
  const root = dirname(require.resolve('pdfjs-dist/package.json'))
  const prefix = `${BASE}pdfjs/`
  const files: string[] = []
  for (const dir of PDFJS_ASSET_DIRS) {
    for (const name of readdirSync(join(root, dir))) files.push(`${dir}/${name}`)
  }
  return {
    name: 'pdfjs-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = decodeURIComponent((req.url ?? '').split('?')[0])
        if (!path.startsWith(prefix)) return next()
        const relative = path.slice(prefix.length)
        if (!files.includes(relative) || !existsSync(join(root, relative))) return next()
        res.end(readFileSync(join(root, relative)))
      })
    },
    generateBundle() {
      for (const relative of files) {
        this.emitFile({ type: 'asset', fileName: `pdfjs/${relative}`, source: readFileSync(join(root, relative)) })
      }
    },
  }
}

// 建置後的頁面加上 Content Security Policy：資源只能來自本站，讓「不向第三方發出請求」由瀏覽器強制執行。
// 只在建置時注入：Vite 開發伺服器的 HMR 需要行內 script。
// - script-src 'wasm-unsafe-eval'：pdf.js 的 JPEG 2000／JBIG2 解碼器是 WebAssembly。
// - img-src blob: data:：pdf.js 與 lucide 圖示可能使用 blob／data URL 的圖片。
// meta 形式不支援 frame-ancestors，GitHub Pages 也無法設定回應標頭，所以沒有列入。
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' blob: data:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ')

function contentSecurityPolicy(): Plugin {
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CONTENT_SECURITY_POLICY }, injectTo: 'head-prepend' },
    ],
  }
}

export default defineConfig({
  base: BASE,
  plugins: [pdfjsAssets(), contentSecurityPolicy()],
})
