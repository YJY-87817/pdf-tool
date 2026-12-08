import { requireElement } from './dom'
import type { PDFPageProxy, RenderTask } from 'pdfjs-dist'
import { findDocument, state, type PageItem } from './state'

const THUMB_CSS_WIDTH = 228
const THUMB_CONCURRENCY = 3
export const pendingThumbs = new Map<string, HTMLElement>() // pageId -> card，等待繪製
const visibleCards = new WeakSet<Element>()
const activeRenders = new Map<HTMLElement, RenderTask>() // 正在繪製的卡片，用來中途取消
let activeThumbJobs = 0

export const thumbObserver = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    const card = entry.target as HTMLElement
    if (entry.isIntersecting) {
      visibleCards.add(card)
      if (card.dataset.drawnKey !== card.dataset.wantedKey) {
        pendingThumbs.set(card.dataset.pageId ?? '', card)
      }
    } else {
      visibleCards.delete(card)
      cancelThumbnail(card)
      releaseThumbnail(card)
    }
  }
  pumpThumbnails()
}, { rootMargin: '800px 0px' })

export function thumbKey(page: PageItem): string {
  return `${page.id}:${page.rotation}`
}

// 取消這張卡片尚未開始或正在進行的縮圖繪製。
export function cancelThumbnail(card: HTMLElement): void {
  pendingThumbs.delete(card.dataset.pageId ?? '')
  activeRenders.get(card)?.cancel()
}

function releaseThumbnail(card: HTMLElement): void {
  if (!card.dataset.drawnKey) return
  const canvas = requireElement<HTMLCanvasElement>('canvas', card)
  canvas.width = 0
  canvas.height = 0
  delete card.dataset.drawnKey
  requireElement('.preview-loading', card).hidden = false
}

function pumpThumbnails(): void {
  while (activeThumbJobs < THUMB_CONCURRENCY && pendingThumbs.size > 0) {
    const next = pendingThumbs.entries().next()
    if (next.done) break
    const [pageId, card] = next.value
    pendingThumbs.delete(pageId)
    activeThumbJobs += 1
    void drawCardThumbnail(card).finally(() => {
      activeThumbJobs -= 1
      pumpThumbnails()
    })
  }
}

// 這張卡片目前是否還需要這個版本的縮圖：卡片仍在畫面附近、頁面還在、旋轉角度沒變。
function isStillWanted(card: HTMLElement, key: string): boolean {
  const current = state.pages.find((candidate) => candidate.id === card.dataset.pageId)
  return current !== undefined && card.isConnected && visibleCards.has(card) && thumbKey(current) === key
}

async function drawCardThumbnail(card: HTMLElement): Promise<void> {
  const page = state.pages.find((candidate) => candidate.id === card.dataset.pageId)
  if (!page) return
  const key = thumbKey(page)
  const loading = requireElement('.preview-loading', card)
  const source = findDocument(page.documentId)
  if (!source) return
  let pdfPage: PDFPageProxy | undefined
  const offscreen = document.createElement('canvas')
  try {
    loading.classList.remove('is-error') // 重試時先回到載入狀態
    pdfPage = await source.pdfJs.getPage(page.sourceIndex + 1)
    if (!isStillWanted(card, key)) return
    const baseViewport = pdfPage.getViewport({ scale: 1 })
    const cssScale = Math.min(1, THUMB_CSS_WIDTH / baseViewport.width)
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
    // getViewport 的 rotation 會取代頁面本身的 /Rotate，所以要疊加。
    const rotation = (pdfPage.rotate + page.rotation) % 360
    const cssViewport = pdfPage.getViewport({ scale: cssScale, rotation })
    const pageViewport = pdfPage.getViewport({ scale: cssScale * pixelRatio, rotation })
    offscreen.width = Math.ceil(pageViewport.width)
    offscreen.height = Math.ceil(pageViewport.height)
    const context = offscreen.getContext('2d', { alpha: false })
    if (!context) throw new Error('無法建立 canvas 2D context。')
    const renderTask = pdfPage.render({ canvas: null, canvasContext: context, viewport: pageViewport })
    activeRenders.set(card, renderTask)
    try {
      await renderTask.promise
    } finally {
      if (activeRenders.get(card) === renderTask) activeRenders.delete(card)
    }

    // 繪製期間卡片可能已被移除、捲出範圍或再次旋轉，此時丟棄結果。
    if (!isStillWanted(card, key)) return
    const canvas = requireElement<HTMLCanvasElement>('canvas', card)
    canvas.width = offscreen.width
    canvas.height = offscreen.height
    canvas.style.width = `${Math.round(cssViewport.width)}px`
    canvas.getContext('2d', { alpha: false })?.drawImage(offscreen, 0, 0)
    card.dataset.drawnKey = key
    loading.hidden = true
  } catch (error) {
    // 卡片捲出範圍、被移除或旋轉時，cancelThumbnail 會中止繪製；這不是錯誤。
    if (error instanceof Error && error.name === 'RenderingCancelledException') return
    console.error(error)
    releaseThumbnail(card) // 不要在錯誤提示底下留著舊角度的縮圖
    loading.hidden = false
    loading.classList.add('is-error')
  } finally {
    offscreen.width = 0 // 立即釋放離屏 canvas，只留下卡片上的一份。
    // 釋放 pdf.js 為這一頁保留的解析結果與圖片；之後要重畫時會重新解析。
    pdfPage?.cleanup()
  }
}
