import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import type { PDFDocument as PDFDocumentType, PDFPage, degrees as degreesType } from 'pdf-lib'
import { combineRotation } from './lib/rotation'
import { findDocument, type PageItem } from './state'

export interface PdfRuntime {
  PDFDocument: typeof PDFDocumentType
  degrees: typeof degreesType
  pdfjs: typeof import('pdfjs-dist/legacy/build/pdf.mjs')
}

// 程式本身的模組下載失敗（斷線，或網站更新後舊分頁引用的檔案已不存在），與使用者的檔案無關。
export class RuntimeLoadError extends Error {
  name = 'RuntimeLoadError'
}

let pdfRuntimePromise: Promise<PdfRuntime> | undefined

export function loadPdfRuntime(): Promise<PdfRuntime> {
  pdfRuntimePromise ??= Promise.all([import('pdf-lib'), import('pdfjs-dist/legacy/build/pdf.mjs')]).then(([pdfLib, pdfjs]) => {
    pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl
    return { PDFDocument: pdfLib.PDFDocument, degrees: pdfLib.degrees, pdfjs }
  }).catch((error: unknown) => {
    pdfRuntimePromise = undefined
    throw new RuntimeLoadError('PDF 模組載入失敗', { cause: error })
  })
  return pdfRuntimePromise
}

// 匯出時才用 pdf-lib 解析來源檔案。同一次匯出（例如 ZIP 逐頁拆分）共用同一個快取，每份來源只解析一次。
export type PdfLibCache = Map<string, Promise<PDFDocumentType>>

// 匯出時某份來源讀不到（檔案被移動、刪除或改寫）或 pdf-lib 無法解析。
export class SourceReadError extends Error {
  constructor(readonly fileName: string, readonly reason: 'unreadable' | 'unparsable', options?: ErrorOptions) {
    super(reason === 'unreadable'
      ? `無法讀取「${fileName}」，檔案可能已被移動或刪除，請重新加入。`
      : `「${fileName}」的結構無法處理，無法匯出這份文件的頁面。`, options)
    this.name = 'SourceReadError'
  }
}

async function loadPdfLib(documentId: string, cache: PdfLibCache): Promise<PDFDocumentType> {
  let loading = cache.get(documentId)
  if (!loading) {
    const source = findDocument(documentId)
    if (!source) throw new Error('來源文件已被移除。')
    const { PDFDocument } = await loadPdfRuntime()
    const { name: fileName, file } = source
    loading = file.arrayBuffer()
      // 檔案在加入後被移動、刪除或改寫時，瀏覽器會拒絕讀取。
      .catch((error: unknown) => { throw new SourceReadError(fileName, 'unreadable', { cause: error }) })
      .then((bytes) => PDFDocument.load(bytes).catch((error: unknown) => {
        throw new SourceReadError(fileName, 'unparsable', { cause: error })
      }))
    cache.set(documentId, loading)
  }
  return loading
}

export async function createPdf(pages: readonly PageItem[], cache: PdfLibCache = new Map()): Promise<Uint8Array> {
  const { PDFDocument, degrees } = await loadPdfRuntime()
  const output = await PDFDocument.create()
  // 每份來源文件只呼叫一次 copyPages，共用的字型、圖片才不會被每頁重複複製。
  const indexesByDocument = new Map<string, Set<number>>()
  for (const page of pages) {
    let indexes = indexesByDocument.get(page.documentId)
    if (!indexes) indexesByDocument.set(page.documentId, (indexes = new Set()))
    indexes.add(page.sourceIndex)
  }
  const copiedPages = new Map<string, PDFPage>()
  for (const [documentId, indexSet] of indexesByDocument) {
    const sourcePdf = await loadPdfLib(documentId, cache)
    const indexes = [...indexSet]
    const copied = await output.copyPages(sourcePdf, indexes)
    indexes.forEach((sourceIndex, position) => copiedPages.set(`${documentId}:${sourceIndex}`, copied[position]))
  }
  for (const page of pages) {
    const copiedPage = copiedPages.get(`${page.documentId}:${page.sourceIndex}`)
    if (!copiedPage) throw new Error('複製頁面失敗。')
    copiedPage.setRotation(degrees(combineRotation(copiedPage.getRotation().angle, page.rotation)))
    output.addPage(copiedPage)
  }
  return output.save()
}
