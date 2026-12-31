import { emptyState, fileList, pageGrid, refreshIcons, requireElement, toast } from './dom'
import { escapeHtml } from './lib/html'
import { formatBytes } from './lib/format'
import { activeDocuments, findDocument, state, type PageItem, type SourceDocument } from './state'
import { cancelThumbnail, thumbKey, thumbObserver } from './thumbnails'

export interface ToastAction {
  label: string
  /** 按鈕附在其他訊息上時的文字，要能單獨看懂。 */
  standaloneLabel: string
  onClick: () => void
}

interface PendingToast {
  message: string
  action: ToastAction
  expiresAt: number
}

let toastTimer: ReturnType<typeof setTimeout> | undefined
// 仍在期限內的操作（復原）。期間出現其他提示時，按鈕會附在新提示上；新提示結束後再換回原本的提示。
let pendingToast: PendingToast | null = null
const MIN_RESTORE_MS = 500 // 剩餘時間太短就不換回原本的提示，避免一閃而過

export function showToast(message: string, isError = false, duration = 3200, action: ToastAction | null = null): void {
  if (action) pendingToast = { message, action, expiresAt: Date.now() + duration }
  const hadFocus = toast.contains(document.activeElement) // 按鈕會重建，鍵盤焦點要跟著移過去
  toast.inert = false
  toast.textContent = message
  toast.classList.toggle('toast-actionable', Boolean(pendingToast))
  if (pendingToast) {
    const { action: pendingAction } = pendingToast
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'toast-action'
    button.textContent = action ? pendingAction.label : pendingAction.standaloneLabel
    button.disabled = state.busy
    button.addEventListener('click', () => pendingAction.onClick())
    toast.append(button)
    if (hadFocus) button.focus()
  }
  toast.classList.toggle('toast-error', isError)
  toast.classList.add('toast-visible')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(endToast, duration)
}

function endToast(): void {
  const remaining = pendingToast ? pendingToast.expiresAt - Date.now() : 0
  if (pendingToast && remaining >= MIN_RESTORE_MS) showToast(pendingToast.message, false, remaining, pendingToast.action)
  else hideToast()
}

// 淡出期間文字仍看得到，但按鈕要立刻失效：不能再被點到，也不能被 Tab 聚焦。
function hideToast(): void {
  clearTimeout(toastTimer)
  toast.classList.remove('toast-visible')
  toast.inert = true
}

// 操作已執行或失效：關閉它的提示；若目前顯示的是其他訊息，只拿掉按鈕。
export function clearToastAction(): void {
  if (!pendingToast) return
  const isOwnToast = toast.firstChild?.textContent === pendingToast.message
  pendingToast = null
  if (isOwnToast) {
    hideToast()
    return
  }
  toast.querySelector('.toast-action')?.remove()
  toast.classList.remove('toast-actionable')
}

export function setBusy(busy: boolean, message = ''): void {
  state.busy = busy
  state.progressText = busy ? message : ''
  renderStatus()
  requireElement<HTMLButtonElement>('[data-action="confirm-split"]').disabled = busy
  document.querySelectorAll<HTMLButtonElement>('.source-remove, .toast-action').forEach((button) => {
    button.disabled = busy
  })
}

export function renderFiles(): void {
  const documents = activeDocuments()
  requireElement('#file-count').textContent = String(documents.length)
  if (documents.length === 0) {
    fileList.innerHTML = '<p class="file-list-empty">尚無文件</p>'
    return
  }

  fileList.innerHTML = documents.map((sourceDoc) => `
    <article class="source-file source-${sourceDoc.colorIndex}">
      <span class="source-icon"><i data-lucide="files"></i></span>
      <div class="source-details">
        <strong title="${escapeHtml(sourceDoc.name)}">${escapeHtml(sourceDoc.name)}</strong>
        <span>${sourceDoc.pageCount} 頁 · ${formatBytes(sourceDoc.size)}</span>
      </div>
      <button class="icon-button source-remove" type="button" data-action="remove-document" data-document-id="${sourceDoc.id}" aria-label="移除 ${escapeHtml(sourceDoc.name)}" title="移除文件">
        <i data-lucide="x"></i>
      </button>
    </article>
  `).join('')
  refreshIcons()
}

// ---- 頁面格線：以 page.id 為 key 的局部更新 ----
// 卡片節點在整個生命週期內保持不變，只更新會變的部分（頁碼、選取狀態、旋轉後的縮圖），
// 所以旋轉、排序、全選都不會重建 DOM，也不會重播進場動畫。
const cards = new Map<string, HTMLElement>()

function sourceOf(page: PageItem): SourceDocument {
  const source = findDocument(page.documentId)
  if (!source) throw new Error(`找不到來源文件：${page.documentId}`)
  return source
}

export function createCard(page: PageItem): HTMLElement {
  const source = sourceOf(page)
  const card = document.createElement('article')
  card.className = `page-card is-new source-${source.colorIndex}`
  card.draggable = true
  card.dataset.pageId = page.id
  card.innerHTML = `
    <div class="page-preview">
      <div class="preview-loading"><span class="preview-spinner"></span><span class="preview-error">無法預覽</span></div>
      <canvas class="page-canvas" role="img"></canvas>
      <button class="page-check" type="button" data-action="toggle-page" data-page-id="${page.id}" aria-pressed="false">
        <i data-lucide="check"></i>
      </button>
      <span class="page-number"></span>
      <span class="page-grip" aria-hidden="true"><i data-lucide="grip-vertical"></i></span>
    </div>
    <div class="page-caption"><span class="source-dot" aria-hidden="true"></span><span title="${escapeHtml(source.name)}">${escapeHtml(source.name)}</span><span>p.${page.sourceIndex + 1}</span></div>
  `
  card.addEventListener('animationend', () => card.classList.remove('is-new'), { once: true })
  const canvas = requireElement<HTMLCanvasElement>('canvas', card)
  canvas.width = 0 // 預設 300×150 的畫布；未繪製前不佔用像素
  canvas.height = 0
  return card
}

export function updateCard(card: HTMLElement, page: PageItem, index: number): void {
  const source = sourceOf(page)
  const isSelected = state.selectedPages.has(page.id)
  const number = index + 1
  const label = `第 ${number} 頁，來源：${source.name}`
  if (card.getAttribute('aria-label') !== label) card.setAttribute('aria-label', label)
  card.classList.toggle('is-selected', isSelected)
  const check = requireElement('.page-check', card)
  check.setAttribute('aria-pressed', String(isSelected))
  check.setAttribute('aria-label', `${isSelected ? '取消選取' : '選取'}第 ${number} 頁`)
  const numberText = String(number).padStart(2, '0')
  const numberEl = requireElement('.page-number', card)
  if (numberEl.textContent !== numberText) numberEl.textContent = numberText
  requireElement('canvas', card).setAttribute('aria-label', `第 ${number} 頁預覽`)
  // 旋轉角度改變：舊縮圖保留到新縮圖畫好為止；重新觀察以觸發重畫。
  if (card.dataset.wantedKey !== thumbKey(page)) {
    card.dataset.wantedKey = thumbKey(page)
    cancelThumbnail(card) // 舊角度的繪製不必畫完
    thumbObserver.unobserve(card)
    thumbObserver.observe(card)
  }
}

export function renderPages(): void {
  const hasPages = state.pages.length > 0
  emptyState.hidden = hasPages
  pageGrid.hidden = !hasPages

  const live = new Set(state.pages.map((page) => page.id))
  for (const [pageId, card] of cards) {
    if (live.has(pageId)) continue
    thumbObserver.unobserve(card)
    cancelThumbnail(card)
    card.remove()
    cards.delete(pageId)
  }

  let createdAny = false
  state.pages.forEach((page, index) => {
    let card = cards.get(page.id)
    if (!card) {
      card = createCard(page)
      cards.set(page.id, card)
      createdAny = true
    }
    // 只在位置不對時才搬動節點。
    if (pageGrid.children[index] !== card) pageGrid.insertBefore(card, pageGrid.children[index] ?? null)
    updateCard(card, page, index)
  })
  if (createdAny) refreshIcons()
}

export function renderStatus(): void {
  const selectedCount = state.selectedPages.size
  const allSelected = state.pages.length > 0 && selectedCount === state.pages.length
  requireElement('#document-stats').textContent = state.loadingText || (state.pages.length
    ? `共 ${state.pages.length} 頁，來自 ${activeDocuments().length} 份文件`
    : '尚未加入文件')
  requireElement('#selection-summary').textContent = state.progressText || (selectedCount
    ? `已選取 ${selectedCount} / ${state.pages.length} 頁`
    : state.pages.length ? '點選頁面' : '尚未加入頁面')
  requireElement<HTMLButtonElement>('[data-action="move-earlier"]').disabled = selectedCount === 0 || state.busy
  requireElement<HTMLButtonElement>('[data-action="move-later"]').disabled = selectedCount === 0 || state.busy
  requireElement<HTMLButtonElement>('[data-action="rotate-selected"]').disabled = selectedCount === 0 || state.busy
  requireElement<HTMLButtonElement>('[data-action="delete-selected"]').disabled = selectedCount === 0 || state.busy
  const selectAllButton = requireElement<HTMLButtonElement>('[data-action="select-all"]')
  selectAllButton.disabled = state.pages.length === 0 || state.busy
  selectAllButton.classList.toggle('is-all', allSelected)
  selectAllButton.classList.toggle('is-partial', selectedCount > 0 && !allSelected)
  requireElement('span:last-child', selectAllButton).textContent = allSelected ? '取消全選' : '全選'
  requireElement<HTMLButtonElement>('[data-action="merge"]').disabled = state.pages.length === 0 || state.busy
  requireElement<HTMLButtonElement>('[data-action="open-split"]').disabled = state.pages.length === 0 || state.busy
}

export function renderAll(): void {
  renderFiles()
  renderPages()
  renderStatus()
}

export function setLoadingText(text: string): void {
  state.loadingText = text
  renderStatus()
}

export function setProgress(text: string): void {
  state.progressText = text
  renderStatus()
}
