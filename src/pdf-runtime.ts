import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import type { PDFDocument as PDFDocumentType, PDFPage, degrees as degreesType } from 'pdf-lib'
import { findDocument, type PageItem } from './state'

export interface PdfRuntime {
  PDFDocument: typeof PDFDocumentType
  degrees: typeof degreesType
  pdfjs: typeof import('pdfjs-dist/legacy/build/pdf.mjs')
}

let pdfRuntimePromise: Promise<PdfRuntime> | undefined

export function loadPdfRuntime(): Promise<PdfRuntime> {
  pdfRuntimePromise ??= Promise.all([import('pdf-lib'), import('pdfjs-dist/legacy/build/pdf.mjs')]).then(([pdfLib, pdfjs]) => {
    pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl
    return { PDFDocument: pdfLib.PDFDocument, degrees: pdfLib.degrees, pdfjs }
  }).catch((error: unknown) => {
    pdfRuntimePromise = undefined
    throw error
  })
  return pdfRuntimePromise
}

export async function createPdf(pages: readonly PageItem[]): Promise<Uint8Array> {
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
    const source = findDocument(documentId)
    if (!source) throw new Error('來源文件已被移除。')
    const indexes = [...indexSet]
    const copied = await output.copyPages(source.pdfLib, indexes)
    indexes.forEach((sourceIndex, position) => copiedPages.set(`${documentId}:${sourceIndex}`, copied[position]))
  }
  for (const page of pages) {
    const copiedPage = copiedPages.get(`${page.documentId}:${page.sourceIndex}`)
    if (!copiedPage) throw new Error('複製頁面失敗。')
    const rotation = ((copiedPage.getRotation().angle + page.rotation) % 360 + 360) % 360
    copiedPage.setRotation(degrees(rotation))
    output.addPage(copiedPage)
  }
  return output.save()
}
