import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'

export interface SourceDocument {
  id: string
  colorIndex: number
  name: string
  size: number
  pageCount: number
  /** 原始檔案。由瀏覽器管理、不佔 JS 記憶體；匯出時才交給 pdf-lib 解析。 */
  file: File
  pdfJs: PDFDocumentProxy
  loadingTask: PDFDocumentLoadingTask
}

export interface PageItem {
  id: string
  documentId: string
  /** 在來源文件中的頁面索引（0 起算）。 */
  sourceIndex: number
  /** 使用者額外加上的旋轉角度（0、90、180、270）。 */
  rotation: number
}

export interface AppState {
  documents: SourceDocument[]
  pages: PageItem[]
  selectedPages: Set<string>
  draggedPageId: string | null
  busy: boolean
  /** 匯出或拆分的進度，忙碌期間取代選取摘要。 */
  progressText: string
  loadingText: string
}

export const state: AppState = {
  documents: [],
  pages: [],
  selectedPages: new Set(),
  draggedPageId: null,
  busy: false,
  progressText: '',
  loadingText: '',
}

export const SOURCE_COLOR_COUNT = 6
let documentCounter = 0

export function nextColorIndex(): number {
  return documentCounter++ % SOURCE_COLOR_COUNT
}

export function createId(): string {
  return crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export function findDocument(documentId: string): SourceDocument | undefined {
  return state.documents.find((sourceDoc) => sourceDoc.id === documentId)
}

// 釋放已無任何頁面的來源文件（pdf.js 物件）。
export function pruneEmptyDocuments(): void {
  const used = new Set(state.pages.map((page) => page.documentId))
  for (const sourceDoc of state.documents) if (!used.has(sourceDoc.id)) void sourceDoc.loadingTask.destroy()
  state.documents = state.documents.filter((sourceDoc) => used.has(sourceDoc.id))
}

// 仍有頁面的來源文件。刪除頁面後文件可能暫時留在 state.documents（等待復原期限），畫面只算有頁面的。
export function activeDocuments(): SourceDocument[] {
  const used = new Set(state.pages.map((page) => page.documentId))
  return state.documents.filter((sourceDoc) => used.has(sourceDoc.id))
}
