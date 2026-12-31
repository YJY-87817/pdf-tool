import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import JSZip from 'jszip'
import { PDFDocument, PDFName, PDFNumber } from 'pdf-lib'

declare global {
  interface Window {
    __cards: HTMLElement[]
    __statsLog: string[]
    __cspViolations: string[]
  }
}

// 每個測試都檢查：建置後的頁面有 CSP，且整個操作過程沒有任何資源被 CSP 擋下。
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__cspViolations = []
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__cspViolations.push(`${event.effectiveDirective} ${event.blockedURI}`)
    })
  })
})

test.afterEach(async ({ page }) => {
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').count()).toBe(1)
  expect(await page.evaluate(() => window.__cspViolations)).toEqual([])
})

async function makePdf(pageCount: number): Promise<Buffer> {
  const doc = await PDFDocument.create()
  for (let i = 0; i < pageCount; i += 1) doc.addPage([300, 400]).drawText(`page ${i + 1}`)
  return Buffer.from(await doc.save())
}

test('add, rotate, reorder, delete, export and split', async ({ page }) => {
  const pageErrors: string[] = []
  const externalRequests: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  page.on('request', (request) => {
    if (!request.url().startsWith('http://localhost:4173/') && !request.url().startsWith('blob:') && !request.url().startsWith('data:')) externalRequests.push(request.url())
  })
  await page.goto('./')
  await page.setInputFiles('#file-input', [
    { name: 'a.pdf', mimeType: 'application/pdf', buffer: await makePdf(3) },
    { name: 'b.pdf', mimeType: 'application/pdf', buffer: await makePdf(2) },
    { name: 'bad.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf') },
  ])
  await expect(page.locator('.page-card')).toHaveCount(5)
  await expect(page.locator('#toast')).toContainText('bad.pdf')

  // 旋轉第 2 頁；其他卡片節點不應被重建。
  await page.evaluate(() => { window.__cards = [...document.querySelectorAll<HTMLElement>('.page-card')] })
  await page.locator('.page-check').nth(1).click()
  await page.click('[data-action="rotate-selected"]')
  await expect.poll(() => page.evaluate(() => window.__cards.every((card, i) => card === document.querySelectorAll('.page-card')[i]))).toBe(true)

  // 鍵盤把第 1 頁往後移一格。
  await page.locator('.page-check').nth(0).focus()
  await page.keyboard.press('Alt+ArrowRight')
  await expect(page.locator('.page-card').nth(1)).toHaveAttribute('data-page-id', await page.evaluate(() => window.__cards[0].dataset.pageId ?? ''))

  // 匯出合併檔，驗證頁數與旋轉角度（原第 2 頁現在是第 1 頁）。
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="merge"]')])
  expect(download.suggestedFilename()).toMatch(/^頁序-合併-\d{8}-\d{4}\.pdf$/)
  const exported = await PDFDocument.load(await readFile(await download.path()))
  expect(exported.getPageCount()).toBe(5)
  expect(exported.getPages().map((p) => p.getRotation().angle)).toEqual([90, 0, 0, 0, 0])

  // 刪光 b.pdf 的頁面後，來源文件應同步消失（先取消之前的選取，並等匯出結束）。
  await expect(page.locator('#toast')).toContainText('已匯出 5 頁')
  await page.click('[data-action="select-all"]') // 全選
  await page.click('[data-action="select-all"]') // 取消全選
  await page.locator('.page-check').nth(3).click()
  await page.locator('.page-check').nth(4).click()
  await page.click('[data-action="delete-selected"]')
  await expect(page.locator('#document-stats')).toContainText('共 3 頁，來自 1 份文件')

  // 拆分：全形範圍輸入。
  await page.click('[data-action="open-split"]')
  await page.fill('#page-range', '１－２')
  const [split] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="confirm-split"]')])
  const extracted = await PDFDocument.load(await readFile(await split.path()))
  expect(extracted.getPageCount()).toBe(2)
  expect(split.suggestedFilename()).toMatch(/^a-擷取頁面-\d{8}-\d{4}\.pdf$/)
  expect(pageErrors).toEqual([])
  expect(externalRequests).toEqual([])
})

test('undo delete, move buttons, drop indicator and loading text', async ({ page }) => {
  await page.goto('./')
  await page.setInputFiles('#file-input', [
    { name: 'a.pdf', mimeType: 'application/pdf', buffer: await makePdf(3) },
    { name: 'b.pdf', mimeType: 'application/pdf', buffer: await makePdf(2) },
  ])
  await expect(page.locator('.page-card')).toHaveCount(5)
  const ids = () => page.locator('.page-card').evaluateAll((cards) => cards.map((card) => card.dataset.pageId))
  const original = await ids()

  // 移動按鈕（觸控替代方案）：選取第 3 頁後前移一格。
  await page.locator('.page-check').nth(2).click()
  await page.click('[data-action="move-earlier"]')
  expect(await ids()).toEqual([original[0], original[2], original[1], original[3], original[4]])
  await page.click('[data-action="move-later"]')
  expect(await ids()).toEqual(original)

  // 刪光 b.pdf 的頁面：側欄文件立即減少，按「復原」後全部回來且位置不變。
  await page.click('[data-action="select-all"]')
  await page.click('[data-action="select-all"]')
  await page.locator('.page-check').nth(3).click()
  await page.locator('.page-check').nth(4).click()
  await page.click('[data-action="delete-selected"]')
  await expect(page.locator('#document-stats')).toContainText('共 3 頁，來自 1 份文件')
  await page.click('.toast-action')
  await expect(page.locator('.page-card')).toHaveCount(5)
  await expect(page.locator('#document-stats')).toContainText('共 5 頁，來自 2 份文件')
  expect(await ids()).toEqual(original)

  // Ctrl+Z 也能復原。
  await page.click('[data-action="delete-selected"]')
  await expect(page.locator('.page-card')).toHaveCount(3)
  await page.keyboard.press('Control+z')
  await expect(page.locator('.page-card')).toHaveCount(5)

  // 拖曳時依左右半邊顯示插入線。
  const target = page.locator('.page-card').nth(2)
  const box = await target.boundingBox()
  if (!box) throw new Error('page card is not visible')
  await page.locator('.page-card').nth(0).dispatchEvent('dragstart', { dataTransfer: await page.evaluateHandle(() => new DataTransfer()) })
  await target.dispatchEvent('dragover', { clientX: box.x + box.width * 0.8, clientY: box.y + 10, dataTransfer: await page.evaluateHandle(() => new DataTransfer()) })
  await expect(target).toHaveClass(/is-drop-after/)
  await target.dispatchEvent('dragover', { clientX: box.x + box.width * 0.2, clientY: box.y + 10, dataTransfer: await page.evaluateHandle(() => new DataTransfer()) })
  await expect(target).toHaveClass(/is-drop-before/)
  await page.locator('.page-card').nth(0).dispatchEvent('dragend')
  await expect(page.locator('.is-drop-before, .is-drop-after')).toHaveCount(0)
})

test('undo toast stops intercepting clicks after it expires', async ({ page }) => {
  await page.clock.install()
  await page.goto('./')
  await page.setInputFiles('#file-input', [{ name: 'a.pdf', mimeType: 'application/pdf', buffer: await makePdf(3) }])
  await expect(page.locator('.page-card')).toHaveCount(3)
  await page.locator('.page-check').nth(0).click()
  await page.click('[data-action="delete-selected"]')
  await expect(page.locator('.toast-action')).toBeVisible()

  await page.clock.fastForward(9000)
  await expect(page.locator('#toast')).not.toHaveClass(/toast-visible/)
  // 原提示位置的點擊要落到底下的內容，隱藏的「復原」按鈕也不能被聚焦。
  const hit = await page.evaluate(() => {
    const box = document.querySelector('#toast')!.getBoundingClientRect()
    return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('#toast') !== null
  })
  expect(hit).toBe(false)
  expect(await page.evaluate(() => (document.querySelector('#toast') as HTMLElement).inert)).toBe(true)
})

test('removing a document keeps undo for pages deleted from other documents', async ({ page }) => {
  await page.goto('./')
  await page.setInputFiles('#file-input', [
    { name: 'a.pdf', mimeType: 'application/pdf', buffer: await makePdf(2) },
    { name: 'b.pdf', mimeType: 'application/pdf', buffer: await makePdf(2) },
    { name: 'c.pdf', mimeType: 'application/pdf', buffer: await makePdf(2) },
  ])
  await expect(page.locator('.page-card')).toHaveCount(6)
  // 刪除 b.pdf 與 c.pdf 各一頁，再移除 c.pdf：只剩 b.pdf 的那一頁可以復原。
  await page.locator('.page-check').nth(2).click()
  await page.locator('.page-check').nth(4).click()
  await page.click('[data-action="delete-selected"]')
  await expect(page.locator('#toast')).toContainText('已刪除 2 頁')
  await page.click('[data-action="remove-document"][aria-label="移除 c.pdf"]')
  await expect(page.locator('#toast')).toContainText('已刪除 1 頁')
  await page.click('.toast-action')
  await expect(page.locator('.page-card')).toHaveCount(4)
  await expect(page.locator('#document-stats')).toContainText('共 4 頁，來自 2 份文件')
  await expect(page.locator('.page-caption', { hasText: 'b.pdf' })).toHaveCount(2)

  // 若被移除的正是刪除頁面的來源，復原提示直接關閉，不留下無效的按鈕。
  await page.click('[data-action="select-all"]') // 復原後被選取的頁面先全選
  await page.click('[data-action="select-all"]') // 再取消全選
  await page.locator('.page-check').nth(0).click()
  await page.click('[data-action="delete-selected"]')
  await page.click('[data-action="remove-document"][aria-label="移除 a.pdf"]')
  await expect(page.locator('#toast')).not.toHaveClass(/toast-visible/)
})

test('files added while others are loading are queued in order', async ({ page }) => {
  await page.goto('./')
  // 記錄頁尾每一次的文字，確認讀取提示不會在全部讀完前消失。
  await page.evaluate(() => {
    const stats = document.querySelector('#document-stats')!
    window.__statsLog = []
    new MutationObserver(() => window.__statsLog.push(stats.textContent ?? '')).observe(stats, { childList: true, characterData: true, subtree: true })
  })
  const big = await makePdf(600)
  const small = await makePdf(1)
  // 選檔後不等讀取完成就立刻拖入第二個檔案。
  await page.setInputFiles('#file-input', [{ name: 'big.pdf', mimeType: 'application/pdf', buffer: big }])
  await page.evaluate((bytes) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([new Uint8Array(bytes)], 'small.pdf', { type: 'application/pdf' }))
    window.dispatchEvent(new DragEvent('drop', { dataTransfer, cancelable: true }))
  }, [...small])
  await expect(page.locator('#document-stats')).toContainText('/ 2')
  await expect(page.locator('#document-stats')).toHaveText('共 601 頁，來自 2 份文件', { timeout: 30_000 })
  expect(await page.$$eval('.source-details strong', (names) => names.map((name) => name.textContent))).toEqual(['big.pdf', 'small.pdf'])
  const totals = (await page.evaluate(() => window.__statsLog)).filter((text) => text.startsWith('共'))
  expect(totals).toEqual(['共 601 頁，來自 2 份文件'])
})

test('rejects encrypted PDFs, including ones that open without a password', async ({ page }) => {
  await page.goto('./')
  // 兩個測試檔以 pypdf 產生（RC4-128）：一個沒有開啟密碼、只限制權限，一個需要密碼才能開啟。
  const fixture = async (name: string) => ({ name, mimeType: 'application/pdf', buffer: await readFile(new URL(`./fixtures/${name}`, import.meta.url)) })
  await page.setInputFiles('#file-input', [
    await fixture('owner-only-encrypted.pdf'),
    await fixture('password-encrypted.pdf'),
    { name: 'ok.pdf', mimeType: 'application/pdf', buffer: await makePdf(1) },
  ])
  await expect(page.locator('#toast')).toContainText('2 個無法讀取')
  await expect(page.locator('#toast')).toContainText('「owner-only-encrypted.pdf」已加密（限制編輯或列印），目前無法處理')
  await expect(page.locator('#toast')).toContainText('「password-encrypted.pdf」有密碼保護')
  await expect(page.locator('.page-card')).toHaveCount(1)
})

test('ZIP split parses each source once and exports one page per file', async ({ page }) => {
  await page.goto('./')
  await page.setInputFiles('#file-input', [
    { name: 'a.pdf', mimeType: 'application/pdf', buffer: await makePdf(3) },
    { name: 'b.pdf', mimeType: 'application/pdf', buffer: await makePdf(2) },
  ])
  await expect(page.locator('.page-card')).toHaveCount(5)
  await page.click('[data-action="open-split"]')
  await page.fill('#page-range', '2-4')
  await page.check('input[name="split-mode"][value="zip"]')
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="confirm-split"]')])
  const zip = await JSZip.loadAsync(await readFile(await download.path()))
  const names = Object.keys(zip.files).sort()
  expect(names).toEqual(['001-a-p2.pdf', '002-a-p3.pdf', '003-b-p1.pdf'])
  for (const name of names) {
    const entry = await PDFDocument.load(await zip.files[name].async('uint8array'))
    expect(entry.getPageCount()).toBe(1)
  }
})

test('thumbnails keep up after scrolling quickly through a long document', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.goto('./')
  await page.setInputFiles('#file-input', [{ name: 'long.pdf', mimeType: 'application/pdf', buffer: await makePdf(300) }])
  await expect(page.locator('.page-card')).toHaveCount(300)
  // 一路捲到底：途中開始的繪製會被取消，最後畫面上的縮圖仍要畫出來，且不能出現「無法預覽」。
  for (let step = 0; step < 10; step += 1) await page.mouse.wheel(0, 4000)
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  const last = page.locator('.page-card').last()
  await expect.poll(() => last.locator('canvas').evaluate((canvas: HTMLCanvasElement) => canvas.width), { timeout: 15_000 }).toBeGreaterThan(0)
  await expect(page.locator('.preview-loading.is-error')).toHaveCount(0)
  expect(pageErrors).toEqual([])
})

test('Alt + arrow keys move every selected page together', async ({ page }) => {
  await page.goto('./')
  await page.setInputFiles('#file-input', [{ name: 'a.pdf', mimeType: 'application/pdf', buffer: await makePdf(5) }])
  await expect(page.locator('.page-card')).toHaveCount(5)
  const ids = () => page.locator('.page-card').evaluateAll((cards) => cards.map((card) => (card as HTMLElement).dataset.pageId))
  const original = await ids()

  // 選取第 1、2 頁後，在第 2 頁按 Alt + →：兩頁一起後移一格。
  await page.locator('.page-check').nth(0).click()
  await page.locator('.page-check').nth(1).click()
  await page.locator('.page-check').nth(1).focus()
  await page.keyboard.press('Alt+ArrowRight')
  expect(await ids()).toEqual([original[2], original[0], original[1], original[3], original[4]])
  await expect(page.locator('#toast')).toContainText('已移動 2 頁')
  await expect(page.locator(`.page-check[data-page-id="${original[1]}"]`)).toBeFocused()

  // 選取範圍碰到邊界時，提示只算實際移動的頁數。
  await page.click('[data-action="select-all"]')
  await page.click('[data-action="select-all"]')
  await page.locator('.page-check').nth(0).click()
  await page.locator('.page-check').nth(2).click()
  await page.locator('.page-check').nth(0).focus()
  await page.keyboard.press('Alt+ArrowLeft')
  expect(await ids()).toEqual([original[2], original[1], original[0], original[3], original[4]])
  await expect(page.locator('#toast')).toContainText('已移動 1 頁，此頁在第 1 頁')
  await page.click('[data-action="select-all"]')
  await page.click('[data-action="select-all"]')

  // 未選取的頁面只移動自己。
  await page.locator(`.page-check[data-page-id="${original[4]}"]`).focus()
  await page.keyboard.press('Alt+ArrowLeft')
  expect(await ids()).toEqual([original[2], original[1], original[0], original[4], original[3]])
})

test('renders thumbnails of PDFs that use non-embedded Chinese fonts', async ({ page }) => {
  const consoleWarnings: string[] = []
  page.on('console', (message) => {
    if (/cMap|standardFontDataUrl|wasmUrl/i.test(message.text())) consoleWarnings.push(message.text())
  })
  await page.goto('./')
  // 以 reportlab 的 UnicodeCIDFont('MSung-Light') 產生：字型未內嵌，需要 cMap 才畫得出文字。
  const buffer = await readFile(new URL('./fixtures/cjk-cid-font.pdf', import.meta.url))
  await page.setInputFiles('#file-input', [{ name: 'cjk.pdf', mimeType: 'application/pdf', buffer }])
  const canvas = page.locator('.page-card canvas').first()
  await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) => element.width), { timeout: 15_000 }).toBeGreaterThan(0)
  // 文字有畫出來時，會有相當比例的深色像素；空白頁幾乎為 0。
  const darkRatio = await canvas.evaluate((element: HTMLCanvasElement) => {
    const { data } = element.getContext('2d')!.getImageData(0, 0, element.width, element.height)
    let dark = 0
    for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] < 384) dark += 1
    return dark / (data.length / 4)
  })
  expect(darkRatio).toBeGreaterThan(0.02)
  expect(consoleWarnings).toEqual([])
})

const pdfFile = async (name: string, pageCount: number) => ({ name, mimeType: 'application/pdf', buffer: await makePdf(pageCount) })

test('split errors are shown inside the dialog', async ({ page }) => {
  await page.goto('./')
  await page.setInputFiles('#file-input', [await pdfFile('a.pdf', 3)])
  await expect(page.locator('.page-card')).toHaveCount(3)
  await page.click('[data-action="open-split"]')
  await page.fill('#page-range', '99')
  await page.click('[data-action="confirm-split"]')
  const error = page.locator('#split-dialog #split-error')
  await expect(error).toHaveText('頁碼範圍需介於 1 到 3 頁。')
  await expect(page.locator('#page-range')).toHaveAttribute('aria-invalid', 'true')
  await expect(page.locator('#page-range')).toBeFocused()

  await page.fill('#page-range', '1')
  await expect(error).toBeHidden()
  await expect(page.locator('#page-range')).not.toHaveAttribute('aria-invalid')

  // 模組載入失敗也顯示在對話框裡，並提醒重新整理會清除編排（舊版 Chrome 不會重新下載失敗過的模組）。
  await page.route(/assets\/jszip/, (route) => route.abort())
  await page.check('input[name="split-mode"][value="zip"]')
  await page.click('[data-action="confirm-split"]')
  await expect(error).toContainText('程式元件載入失敗')
  await expect(error).toContainText('會清除目前的編排')
  // 對話框仍可操作：改用不需要該模組的輸出方式，不必重新整理就能完成。
  await page.check('input[name="split-mode"][value="extract"]')
  await Promise.all([page.waitForEvent('download'), page.click('[data-action="confirm-split"]')])
  await expect(page.locator('#split-dialog')).toBeHidden()
})

for (const [name, pattern] of [['module', /assets\/pdf-[^/]*\.js/], ['worker', /assets\/pdf\.worker/]] as const) {
  test(`a failed ${name} download is not reported as a damaged file`, async ({ page }) => {
    await page.route(pattern, (route) => route.abort())
    await page.goto('./')
    await page.setInputFiles('#file-input', [await pdfFile('a.pdf', 1), await pdfFile('b.pdf', 1)])
    await expect(page.locator('#toast')).toContainText('2 個未加入：程式元件載入失敗')
    await expect(page.locator('#toast')).not.toContainText('檔案損毀')
    await expect(page.locator('#document-stats')).toHaveText('尚未加入文件')
  })
}

test('undo stays available while other messages are shown', async ({ page }) => {
  await page.clock.install()
  await page.goto('./')
  await page.setInputFiles('#file-input', [await pdfFile('a.pdf', 4)])
  await expect(page.locator('.page-card')).toHaveCount(4)
  await page.locator('.page-check').nth(0).click()
  await page.click('[data-action="delete-selected"]')
  await page.locator('.page-check').nth(0).focus()
  await page.keyboard.press('Alt+ArrowRight')
  await expect(page.locator('#toast')).toContainText('已移到第 2 頁')
  await expect(page.locator('.toast-action')).toHaveText('復原刪除')
  // 新提示結束後換回原本的提示，按鈕仍可使用，鍵盤焦點也留在按鈕上。
  await page.locator('.toast-action').focus()
  await page.clock.runFor(3500)
  await expect(page.locator('#toast')).toContainText('已刪除 1 頁')
  await expect(page.locator('.toast-action')).toBeFocused()
  await page.click('.toast-action')
  await expect(page.locator('.page-card')).toHaveCount(4)
  await expect(page.locator('#toast')).toHaveText('已復原 1 頁。')

  // 復原期限在其他提示顯示期間到期：訊息留著，按鈕拿掉。
  await page.click('[data-action="delete-selected"]')
  await page.clock.runFor(7000)
  await page.locator('.page-check').nth(0).focus()
  await page.keyboard.press('Alt+ArrowRight')
  await expect(page.locator('.toast-action')).toBeVisible()
  await page.clock.runFor(1500)
  await expect(page.locator('#toast')).toHaveClass(/toast-visible/)
  await expect(page.locator('.toast-action')).toHaveCount(0)
})

test('exporting keeps its progress text and the undo button', async ({ page }) => {
  await page.goto('./')
  await page.setInputFiles('#file-input', [await pdfFile('a.pdf', 5)])
  await expect(page.locator('.page-card')).toHaveCount(5)
  await page.locator('.page-check').nth(0).click()
  await page.click('[data-action="delete-selected"]')
  // 在同一個工作內完成，匯出不可能在中途結束。
  const during = await page.evaluate(() => {
    document.querySelector<HTMLElement>('[data-action="merge"]')!.click()
    document.querySelector<HTMLElement>('.page-check')!.click()
    const undoButton = document.querySelector<HTMLButtonElement>('.toast-action')!
    undoButton.click()
    return { summary: document.querySelector('#selection-summary')!.textContent, undoDisabled: undoButton.disabled }
  })
  expect(during).toEqual({ summary: '正在整理頁面並匯出…', undoDisabled: true })
  await expect(page.locator('#toast')).toContainText('已匯出 4 頁')
  await expect(page.locator('#selection-summary')).toHaveText('已選取 1 / 4 頁')
  await expect(page.locator('.toast-action')).toBeEnabled()
  await page.click('.toast-action')
  await expect(page.locator('.page-card')).toHaveCount(5)
})

test('exports pages whose /Rotate is not a multiple of 90', async ({ page }) => {
  const doc = await PDFDocument.load(await makePdf(2))
  doc.getPage(0).node.set(PDFName.of('Rotate'), PDFNumber.of(45))
  await page.goto('./')
  await page.setInputFiles('#file-input', [{ name: 'odd.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) }])
  await expect(page.locator('.page-card')).toHaveCount(2)
  await page.click('[data-action="select-all"]')
  await page.click('[data-action="rotate-selected"]')
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="merge"]')])
  const output = await PDFDocument.load(await readFile(await download.path()))
  expect(output.getPages().map((item) => item.getRotation().angle)).toEqual([90, 90])
})
