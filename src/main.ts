import './app.css'
import { app, fileInput, pageGrid, pageRangeInput, requireElement, splitDialog, splitError } from './dom'
import { exportFileName, zipEntryName } from './lib/filenames'
import { PageRangeError, formatPageRange, parsePageRange } from './lib/page-range'
import { reorderPages, restorePages, shiftPages, type RemovedEntry } from './lib/reorder'
import { RuntimeLoadError, SourceReadError, createPdf, loadPdfRuntime, type PdfLibCache } from './pdf-runtime'
import { clearToastAction, renderAll, renderPages, renderStatus, setBusy, setLoadingText, setProgress, showToast } from './render'
import { createId, findDocument, nextColorIndex, pruneEmptyDocuments, state, type PageItem, type SourceDocument } from './state'

// 部分瀏覽器（例如 Chrome 153）會記住下載失敗的模組，同一頁內再試也不會重新下載，所以要請使用者重新整理。
const RUNTIME_LOAD_MESSAGE = '程式元件載入失敗，請確認網路連線後重新整理頁面，再重新加入檔案。'
// 匯出時已經有編排好的頁面，重新整理會全部清除，所以先建議不會遺失編排的做法。
const EXPORT_RUNTIME_LOAD_MESSAGE = '程式元件載入失敗，請確認網路連線後再試一次。若仍失敗，可先用「擷取為一份 PDF」或「合併並匯出」保存結果，再重新整理頁面（會清除目前的編排）。'

// 模組下載失敗，或 pdf.js 的 worker 檔案下載失敗（pdf.js 沒有專屬的錯誤類別，只能看訊息）。
function isRuntimeLoadError(error: unknown): boolean {
  return error instanceof RuntimeLoadError
    || (error instanceof Error && error.message.startsWith('Setting up fake worker failed'))
}

// 加入失敗的原因，顯示在提示中。
function loadFailureReason(error: unknown): string {
  if (error instanceof Error && error.name === 'PasswordException') return '有密碼保護'
  // pdf.js 不需密碼就能開啟，但檔案帶有加密（常見於只限制列印或編輯的檔案）。
  if (error instanceof EncryptedPdfError) return '已加密（限制編輯或列印），目前無法處理'
  return '檔案損毀或格式不符'
}

// 匯出失敗時的提示：來源檔案有問題時指出是哪一份，其餘給通用訊息。
function exportErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof SourceReadError) return error.message
  if (isRuntimeLoadError(error)) return EXPORT_RUNTIME_LOAD_MESSAGE
  return fallback
}

// ---- 加入檔案 ----
// 每一批檔案排進同一個佇列依序讀取：讀取進度涵蓋所有尚未完成的批次，加入順序也與使用者操作一致。
let loadQueue: Promise<void> = Promise.resolve()
const loadProgress = { done: 0, total: 0 }

function addFiles(fileCollection: Iterable<File>): Promise<void> {
  const pdfFiles = [...fileCollection].filter((file) => file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'))
  if (pdfFiles.length === 0) {
    showToast('請選擇 PDF 檔案。', true)
    return loadQueue
  }
  loadProgress.total += pdfFiles.length
  // 某一批意外失敗時，佇列仍要能繼續處理後面的批次。
  loadQueue = loadQueue.then(() => loadFiles(pdfFiles)).catch((error: unknown) => console.error(error))
  return loadQueue
}

class EncryptedPdfError extends Error {
  name = 'EncryptedPdfError'
}

// 讀取一份 PDF 並加入工作區；失敗時丟出錯誤，由呼叫端彙整。
// 這裡只用 pdf.js 開檔（縮圖需要）；pdf-lib 留到匯出時才解析，加入大檔時更快、也更省記憶體。
async function loadFile(file: File): Promise<void> {
  const { pdfjs } = await loadPdfRuntime()
  const assetBase = `${import.meta.env.BASE_URL}pdfjs/`
  const loadingTask = pdfjs.getDocument({
    // 這份資料會整個轉交給 pdf.js worker，主執行緒不再保留副本。
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: `${assetBase}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${assetBase}standard_fonts/`,
    wasmUrl: `${assetBase}wasm/`,
  })
  try {
    const pdfJs = await loadingTask.promise
    // 加密檔案必須被拒絕：pdf-lib 無法解密，匯出的頁面內容會損毀。
    // 只限制權限（不需開啟密碼）的檔案 pdf.js 能直接開啟，所以要另外檢查。
    const { info } = await pdfJs.getMetadata()
    if ((info as { EncryptFilterName?: string | null }).EncryptFilterName) throw new EncryptedPdfError()
    const documentId = createId()
    const colorIndex = nextColorIndex()
    const sourceDoc: SourceDocument = { id: documentId, colorIndex, name: file.name, size: file.size, pageCount: pdfJs.numPages, file, pdfJs, loadingTask }
    state.documents.push(sourceDoc)
    for (let sourceIndex = 0; sourceIndex < sourceDoc.pageCount; sourceIndex += 1) {
      state.pages.push({ id: createId(), documentId, sourceIndex, rotation: 0 })
    }
  } catch (error) {
    void loadingTask.destroy()
    throw error
  }
  renderAll()
}

async function loadFiles(pdfFiles: File[]): Promise<void> {
  let addedCount = 0
  const failures: string[] = []
  let notLoadedCount = 0 // 因程式元件載入失敗而沒有加入，不是檔案的問題
  try {
    for (const file of pdfFiles) {
      loadProgress.done += 1
      setLoadingText(`正在讀取 ${loadProgress.done} / ${loadProgress.total}：${file.name}`)
      try {
        await loadFile(file)
        addedCount += 1
      } catch (error) {
        if (isRuntimeLoadError(error)) notLoadedCount += 1
        else failures.push(`「${file.name}」${loadFailureReason(error)}`)
        console.error(error)
      }
    }
  } finally {
    // 佇列裡還有其他批次時，讀取提示要保留到全部讀完。
    if (loadProgress.done >= loadProgress.total) {
      loadProgress.done = 0
      loadProgress.total = 0
      setLoadingText('')
    }
  }

  if (failures.length > 0 || notLoadedCount > 0) {
    const added = addedCount > 0 ? `已加入 ${addedCount} 個 PDF；` : ''
    const unreadable = failures.length > 0 ? `${failures.length} 個無法讀取：${failures.join('、')}。` : ''
    const notLoaded = notLoadedCount > 0 ? `${notLoadedCount} 個未加入：${RUNTIME_LOAD_MESSAGE}` : ''
    showToast(`${added}${unreadable}${notLoaded}`, true, 8000)
  } else if (addedCount > 0) {
    showToast(`已加入 ${addedCount} 個 PDF。`)
  }
}

function togglePage(pageId: string): void {
  if (state.selectedPages.has(pageId)) state.selectedPages.delete(pageId)
  else state.selectedPages.add(pageId)
  const card = pageGrid.querySelector(`[data-page-id="${pageId}"]`)
  const check = card?.querySelector('.page-check')
  card?.classList.toggle('is-selected', state.selectedPages.has(pageId))
  check?.setAttribute('aria-pressed', String(state.selectedPages.has(pageId)))
  const pageNumber = state.pages.findIndex((page) => page.id === pageId) + 1
  check?.setAttribute('aria-label', `${state.selectedPages.has(pageId) ? '取消選取' : '選取'}第 ${pageNumber} 頁`)
  renderStatus()
}

function removeDocument(documentId: string): void {
  if (state.busy) return
  const source = findDocument(documentId)
  if (!source) return
  state.pages = state.pages.filter((page) => page.documentId !== documentId)
  state.selectedPages = new Set([...state.selectedPages].filter((pageId) => state.pages.some((page) => page.id === pageId)))
  // 只釋放被移除的文件；其他文件剛刪掉的頁面仍可在期限內復原。
  void source.loadingTask.destroy()
  state.documents = state.documents.filter((sourceDoc) => sourceDoc.id !== documentId)
  dropUndoEntries(documentId)
  renderAll()
}

// ---- 刪除與復原 ----
// 刪除後保留被刪頁面一段時間；期間來源文件不釋放，期限過後才真正清理。
const UNDO_WINDOW_MS = 8000
interface PendingUndo {
  entries: RemovedEntry<PageItem>[]
  timer: ReturnType<typeof setTimeout>
  expiresAt: number
}
let undo: PendingUndo | null = null

function finalizeUndo(): void {
  if (!undo) return
  clearTimeout(undo.timer)
  undo = null
  clearToastAction()
  pruneEmptyDocuments()
}

function showUndoToast(count: number, duration: number): void {
  showToast(`已刪除 ${count} 頁。`, false, duration, { label: '復原', standaloneLabel: '復原刪除', onClick: undoDelete })
}

// 來源文件被移除後，它的頁面無法再復原：從復原清單拿掉，並更新提示上的頁數。
function dropUndoEntries(documentId: string): void {
  if (!undo) return
  const remaining = undo.entries.filter(({ page }) => page.documentId !== documentId)
  if (remaining.length === undo.entries.length) return
  if (remaining.length === 0) {
    clearTimeout(undo.timer)
    undo = null
    clearToastAction()
    return
  }
  undo.entries = remaining
  showUndoToast(remaining.length, Math.max(0, undo.expiresAt - Date.now()))
}

function deleteSelectedPages(): void {
  if (state.selectedPages.size === 0) return
  finalizeUndo()
  const entries: RemovedEntry<PageItem>[] = []
  state.pages.forEach((page, index) => {
    if (state.selectedPages.has(page.id)) entries.push({ page, index })
  })
  state.pages = state.pages.filter((page) => !state.selectedPages.has(page.id))
  state.selectedPages.clear()
  renderAll()
  undo = { entries, timer: setTimeout(finalizeUndo, UNDO_WINDOW_MS), expiresAt: Date.now() + UNDO_WINDOW_MS }
  showUndoToast(entries.length, UNDO_WINDOW_MS)
}

function undoDelete(): void {
  if (!undo || state.busy) return
  const { entries } = undo
  clearTimeout(undo.timer)
  undo = null
  clearToastAction()
  state.pages = restorePages(state.pages, entries)
  state.selectedPages = new Set(entries.map(({ page }) => page.id))
  renderAll()
  showToast(`已復原 ${entries.length} 頁。`)
}

document.addEventListener('keydown', (event) => {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.key.toLowerCase() !== 'z') return
  if ((event.target instanceof Element && event.target.closest('input, textarea, [contenteditable]')) || splitDialog.open) return
  if (!undo) return
  event.preventDefault()
  undoDelete()
})

// 工具列的「前移／後移」：觸控與鍵盤都能用，重用 shiftPages。
function shiftSelected(direction: -1 | 1): void {
  const shifted = shiftPages(state.pages, state.selectedPages, direction)
  if (!shifted) return
  state.pages = shifted
  renderPages()
  renderStatus()
  const first = state.pages.find((page) => state.selectedPages.has(page.id))
  if (first) pageGrid.querySelector(`[data-page-id="${first.id}"]`)?.scrollIntoView({ block: 'nearest' })
}

function getDefaultSplitRange(): string {
  const selectedNumbers = state.pages
    .map((page, index) => (state.selectedPages.has(page.id) ? index + 1 : null))
    .filter((pageNumber): pageNumber is number => pageNumber !== null)
  return selectedNumbers.length ? formatPageRange(selectedNumbers) : `1-${state.pages.length}`
}

function sourceNamesOf(pages: readonly PageItem[]): string[] {
  return pages.map((page) => findDocument(page.documentId)?.name ?? '頁序')
}

function downloadFile(contents: Uint8Array, filename: string, mimeType: string): void {
  const url = URL.createObjectURL(new Blob([contents as Uint8Array<ArrayBuffer>], { type: mimeType }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  // 連結要掛進文件中，部分瀏覽器才會採用 download 指定的檔名。
  link.hidden = true
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

async function exportMergedPdf(): Promise<void> {
  if (state.pages.length === 0 || state.busy) return
  setBusy(true, '正在整理頁面並匯出…')
  try {
    const snapshot = [...state.pages]
    const bytes = await createPdf(snapshot)
    downloadFile(bytes, exportFileName(sourceNamesOf(snapshot), '合併', 'pdf'), 'application/pdf')
    showToast(`已匯出 ${snapshot.length} 頁 PDF。`)
  } catch (error) {
    showToast(exportErrorMessage(error, '匯出失敗，請再試一次。'), true)
    console.error(error)
  } finally {
    setBusy(false)
    renderStatus()
  }
}

// 對話框開著時，外面的提示會被遮罩蓋住且無法操作，所以錯誤要顯示在對話框裡。
function showSplitError(message: string, isRangeError: boolean): void {
  if (!splitDialog.open) {
    showToast(message, true)
    return
  }
  splitError.textContent = message
  if (!isRangeError) return
  pageRangeInput.setAttribute('aria-invalid', 'true')
  pageRangeInput.focus()
}

function clearSplitError(): void {
  splitError.textContent = ''
  pageRangeInput.removeAttribute('aria-invalid')
}

async function splitPdf(): Promise<void> {
  clearSplitError()
  try {
    const pages = parsePageRange(pageRangeInput.value, state.pages.length).map((index) => state.pages[index])
    if (pages.length === 0) throw new PageRangeError('請至少指定一頁。')
    const mode = requireElement<HTMLInputElement>('input[name="split-mode"]:checked').value
    setBusy(true, '正在拆分 PDF…')

    if (mode === 'zip') {
      // JSZip 只有逐頁拆分才用得到，延後載入。
      const { default: JSZip } = await import('jszip').catch((error: unknown) => {
        throw new RuntimeLoadError('JSZip 載入失敗', { cause: error })
      })
      const zip = new JSZip()
      const cache: PdfLibCache = new Map() // 每份來源只解析一次，不必每頁重來
      for (let index = 0; index < pages.length; index += 1) {
        setProgress(`正在拆分第 ${index + 1} / ${pages.length} 頁…`)
        await new Promise((resolve) => setTimeout(resolve, 0)) // 讓出執行權，進度文字才畫得出來
        const page = pages[index]
        const [sourceName] = sourceNamesOf([page])
        const bytes = await createPdf([page], cache)
        zip.file(zipEntryName(index, pages.length, sourceName, page.sourceIndex), bytes)
      }
      setProgress('正在壓縮 ZIP…')
      const archive = await zip.generateAsync({ type: 'uint8array' })
      downloadFile(archive, exportFileName(sourceNamesOf(pages), '逐頁拆分', 'zip'), 'application/zip')
    } else {
      const bytes = await createPdf(pages)
      downloadFile(bytes, exportFileName(sourceNamesOf(pages), '擷取頁面', 'pdf'), 'application/pdf')
    }

    splitDialog.close()
    showToast(`已完成 ${pages.length} 頁拆分。`)
  } catch (error) {
    if (error instanceof PageRangeError) {
      showSplitError(error.message, true)
    } else {
      showSplitError(exportErrorMessage(error, '拆分失敗，請再試一次。'), false)
      console.error(error)
    }
  } finally {
    setBusy(false)
    renderStatus()
  }
}

app.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return
  const actionButton = event.target.closest<HTMLElement>('[data-action]')
  const card = event.target.closest<HTMLElement>('.page-card')

  if (card && !actionButton) {
    if (card.dataset.pageId) togglePage(card.dataset.pageId)
    return
  }
  if (!actionButton) return

  const { action, documentId, pageId } = actionButton.dataset
  if (action === 'add-files') fileInput.click()
  if (action === 'toggle-page' && pageId) togglePage(pageId)
  if (action === 'remove-document' && documentId) removeDocument(documentId)
  if (state.busy && ['rotate-selected', 'delete-selected', 'select-all', 'open-split'].includes(action ?? '')) return
  if (action === 'rotate-selected') {
    state.pages.forEach((page) => {
      if (state.selectedPages.has(page.id)) page.rotation = (page.rotation + 90) % 360
    })
    renderPages()
  }
  if (action === 'delete-selected') deleteSelectedPages()
  if (action === 'move-earlier') shiftSelected(-1)
  if (action === 'move-later') shiftSelected(1)
  if (action === 'select-all') {
    if (state.selectedPages.size === state.pages.length) state.selectedPages.clear()
    else state.selectedPages = new Set(state.pages.map((page) => page.id))
    renderPages()
    renderStatus()
  }
  if (action === 'merge') void exportMergedPdf()
  if (action === 'open-split') {
    pageRangeInput.value = getDefaultSplitRange()
    requireElement('#page-range-help').textContent = state.selectedPages.size
      ? `已帶入勾選的 ${state.selectedPages.size} 頁`
      : '例如：1-3, 5'
    clearSplitError()
    splitDialog.showModal()
  }
  if (action === 'close-split') splitDialog.close()
  if (action === 'confirm-split') void splitPdf()
})

pageRangeInput.addEventListener('input', clearSplitError)

pageRangeInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !state.busy) {
    event.preventDefault()
    void splitPdf()
  }
})

fileInput.addEventListener('change', () => {
  const files = [...(fileInput.files ?? [])]
  fileInput.value = '' // 立刻清空，讀取期間也能再選同一個檔案
  void addFiles(files)
})

// 依游標在卡片左半或右半，決定插入點在目標之前或之後。
function dropSide(event: MouseEvent, target: Element): 'before' | 'after' {
  const bounds = target.getBoundingClientRect()
  return event.clientX > bounds.left + bounds.width / 2 ? 'after' : 'before'
}

function clearDropIndicators(): void {
  pageGrid.querySelectorAll('.is-drop-before, .is-drop-after').forEach((card) => card.classList.remove('is-drop-before', 'is-drop-after'))
}

// 事件目標若是元素，回傳最近的頁面卡片。
function cardFromEvent(event: Event): HTMLElement | null {
  return event.target instanceof Element ? event.target.closest<HTMLElement>('.page-card') : null
}

pageGrid.addEventListener('dragstart', (event) => {
  const card = cardFromEvent(event)
  const pageId = card?.dataset.pageId
  if (!card || !pageId || !event.dataTransfer) return
  state.draggedPageId = pageId
  card.classList.add('is-dragging')
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', pageId)
  // 一次拖多頁時，拖影顯示頁數。
  if (state.selectedPages.has(pageId) && state.selectedPages.size > 1) {
    const badge = document.createElement('div')
    badge.className = 'drag-badge'
    badge.textContent = `${state.selectedPages.size} 頁`
    document.body.append(badge)
    event.dataTransfer.setDragImage(badge, 20, 16)
    setTimeout(() => badge.remove(), 0)
  }
})

pageGrid.addEventListener('dragend', () => {
  state.draggedPageId = null
  pageGrid.querySelectorAll('.is-dragging').forEach((card) => card.classList.remove('is-dragging'))
  clearDropIndicators()
})

pageGrid.addEventListener('dragover', (event) => {
  const target = cardFromEvent(event)
  if (!target || !state.draggedPageId || target.dataset.pageId === state.draggedPageId) return
  event.preventDefault()
  const side = dropSide(event, target)
  if (target.classList.contains(`is-drop-${side}`)) return
  clearDropIndicators()
  target.classList.add(`is-drop-${side}`)
})

pageGrid.addEventListener('drop', (event) => {
  if (state.busy) return
  const target = cardFromEvent(event)
  const targetId = target?.dataset.pageId
  if (!target || !targetId || !state.draggedPageId || targetId === state.draggedPageId) return
  event.preventDefault()
  const placeAfter = dropSide(event, target) === 'after'
  clearDropIndicators()
  movePages(state.draggedPageId, targetId, placeAfter)
})

// 拖曳已選取的頁面時，會一併移動所有已選取的頁面。
function movePages(draggedId: string, targetId: string, placeAfter: boolean): void {
  const reordered = reorderPages(state.pages, state.selectedPages, draggedId, targetId, placeAfter)
  if (!reordered) return
  state.pages = reordered
  renderPages()
  renderStatus()
}

// 鍵盤替代方案：在頁面的選取按鈕上按 Alt + 左右方向鍵移動頁面。
// 該頁在選取中時，與工具列的「前移／後移」一樣移動所有選取的頁面；否則只移動這一頁。
pageGrid.addEventListener('keydown', (event) => {
  const check = event.target instanceof Element ? event.target.closest<HTMLElement>('.page-check') : null
  if (!check || !event.altKey || state.busy || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
  event.preventDefault()
  const { pageId } = check.dataset
  if (!pageId) return
  const direction = event.key === 'ArrowRight' ? 1 : -1
  const movingIds = state.selectedPages.has(pageId) ? state.selectedPages : new Set([pageId])
  const shifted = shiftPages(state.pages, movingIds, direction)
  if (!shifted) return
  // 選取範圍碰到邊界時只有部分頁面能移動，提示要以實際移動的頁數為準。
  const before = new Map(state.pages.map((page, index) => [page.id, index]))
  const movedCount = shifted.filter((page, index) => movingIds.has(page.id) && before.get(page.id) !== index).length
  state.pages = shifted
  renderPages()
  renderStatus()
  pageGrid.querySelector<HTMLElement>(`.page-check[data-page-id="${pageId}"]`)?.focus()
  const position = state.pages.findIndex((page) => page.id === pageId) + 1
  const focusedMoved = before.get(pageId) !== position - 1
  showToast(movedCount === 1 && focusedMoved ? `已移到第 ${position} 頁。` : `已移動 ${movedCount} 頁，此頁在第 ${position} 頁。`)
})

window.addEventListener('dragover', (event) => {
  if (event.dataTransfer?.types.includes('Files')) {
    event.preventDefault()
    app.classList.add('is-file-dragging')
  }
})

window.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) app.classList.remove('is-file-dragging')
})

window.addEventListener('drop', (event) => {
  app.classList.remove('is-file-dragging')
  if (event.dataTransfer?.files.length) {
    event.preventDefault()
    void addFiles(event.dataTransfer.files)
  }
})

renderAll()
