# 頁序 PDF：問題盤點與修正規劃

- 檢查日期：2026-11-11（初次盤點）、2026-12-07（複查，見下一節）
- 初次盤點基準：`main` @ `4a55821`
- 初次盤點範圍：`src/main.js`（現已拆分並改寫為 `src/*.ts`）、`src/app.css`、`index.html`、`vite.config.js`（現為 `vite.config.ts`）、`package.json`、`.github/workflows/deploy.yml`、`README.md`
- 初次盤點方式：逐行閱讀全部原始碼；`npm ci`、`npm run build`、`npm audit`；以 Chromium 載入 production build，用自製測試 PDF 實際操作。
- 位置標示：原本指向 `src/main.js` 的行號，已改為對應到目前 TypeScript 原始碼的檔案與函式名稱（程式已拆成多個模組，舊行號不再適用）。CSS 與 HTML 的行號仍以檢查當時為準。

## 2026-12-07 複查

- 檢查基準：`main` @ `5d92741`（已改用 TypeScript）
- 檢查範圍：`src/` 全部 `.ts` 與 `app.css`、`index.html`、`vite.config.ts`、`playwright.config.ts`、`e2e/`、`.github/workflows/`、`package.json`
- 檢查方式：逐行閱讀全部原始碼；`npm ci`、`npm run typecheck`、`npm run lint`、`npm test`、`npm run build`、`npm run test:e2e` 全數通過；`npm audit`；以 Chromium 載入 production build，用自製 PDF 重現下列「已實測」項目。

### 結論

初次盤點的 22 項中，20 項已完成，2 項部分完成（C2、C3），都不影響正確性。這次新找到 12 項，同樣沒有會讓匯出內容錯誤的問題。最該先修的是 **E1、E2**：兩者都和刪除後的「復原」提示有關，已在瀏覽器重現，修正範圍都很小。

| 優先度 | 數量 | 項目 |
| --- | --- | --- |
| P1 | 2 | E1、E2 |
| P2 | 3 | E3、E4、E5 |
| P3 | 3 | E6、E7、E8 |
| P4 | 4 | E9、E10、E11、E12 |

### 初次盤點項目的狀態

| 項目 | 狀態 | 說明 |
| --- | --- | --- |
| A1–A5 | 已完成 | cMap／標準字型／wasm 由 `vite.config.ts` 提供；`PageRangeError` 分流；空文件清理；讀取進度；失敗清單。 |
| B1–B8 | 已完成 | 以 `page.id` 為 key 局部更新；`aria-label`；縮圖乘上 `devicePixelRatio`；刪除可復原；前移／後移按鈕；頁碼範圍正規化；插入線與多頁拖影。B6 仍未在 iOS Safari／Android Chrome 實機測試。 |
| C1 | 已完成 | 不再有 `thumbCache`；離開可視範圍的卡片會釋放 canvas。 |
| C2 | 部分完成 | 已有並行上限 3 的佇列，卡片離開範圍會移出佇列；但已開始的 `render()` 不會取消，只是畫完後丟棄。見 E8。 |
| C3 | 部分完成 | ZIP 模式已顯示「第 n / N 頁」；pdf-lib 仍在主執行緒，已寫入 README「已知限制」。 |
| C4 | 已完成 | JSZip 動態匯入、60 秒後 revoke、匯出使用快照。 |
| D1–D4 | 已完成 | 系統字型、無第三方請求（e2e 有驗證）；Vitest、ESLint、CI、Playwright；拆成模組並改用 TypeScript；README 已知限制。 |
| D5 | 已完成 | `theme-color`、品牌連結、ZIP 與下載檔名、`100dvh`、套件命名與 LICENSE 皆已處理。相依套件又有新版，見 E10。 |

### P1：功能錯誤

#### E1. 復原期限過後，看不見的提示仍會攔截點擊與鍵盤焦點 — 已實測，已修正

- 位置：`src/render.ts` 的 `showToast`、`src/app.css` 的 `.toast-actionable`
- 現象：刪除頁面後出現「已刪除 n 頁。復原」。8 秒後提示淡出，但只移除了 `toast-visible`，`toast-actionable`（`pointer-events: auto`）還在，看不見的「復原」按鈕也還在。實測期限過後，畫面底部中央約 200×58 px 的範圍點下去，命中的仍是 `#toast`，底下的頁面卡片點不到；用 Tab 也會停在這顆看不見的按鈕上。
- 修正：隱藏提示時一併移除 `toast-actionable` 和按鈕（`toastTimer` 到期與點擊「復原」時都要做）；或把 `pointer-events: auto` 只套在 `.toast-visible.toast-actionable`，並對隱藏中的提示加上 `inert`。
- 驗收：期限過後 `document.elementFromPoint` 在原提示位置命中底下的內容；Tab 不會停在隱藏的按鈕上。
- 修正結果：`hideToast` 隱藏提示時設定 `inert`；`pointer-events: auto` 只套用在顯示中的 `.toast-visible.toast-actionable`。e2e：`undo toast stops intercepting clicks after it expires`。

#### E2. 移除來源文件後，「復原」按鈕仍顯示但已失效，刪除的頁面無聲消失 — 已實測，已修正

- 位置：`src/main.ts` 的 `removeDocument`（呼叫 `finalizeUndo`）
- 現象：刪除 b.pdf 的一頁後，在復原期限內移除 a.pdf：`finalizeUndo` 清掉了復原資料，但提示仍顯示「已刪除 1 頁。復原」。按下「復原」沒有任何反應，也沒有任何說明。
- 修正：二擇一。
  1. 移除文件時只丟掉屬於該文件的復原項目，其餘仍可復原（較符合預期）。
  2. 若要維持現狀，`finalizeUndo` 時一併關閉復原提示（與 E1 共用同一個「隱藏提示」函式）。
- 驗收：上述操作後，按「復原」能找回 b.pdf 的那一頁；或提示已關閉、不再出現失效按鈕。
- 修正結果：採用做法 1。`removeDocument` 只釋放被移除的文件，並從復原清單拿掉它的頁面，提示上的頁數隨之更新；清單變空時直接關閉提示。e2e：`removing a document keeps undo for pages deleted from other documents`。

### P2：體驗與正確性

#### E3. 同時加入多批檔案時，讀取提示提早消失 — 已實測，已修正

- 位置：`src/main.ts` 的 `addFiles`、`fileInput` 的 `change` 與 `window` 的 `drop`
- 現象：大檔案還在讀取時，再拖入一個小檔案，兩次 `addFiles` 會交錯執行。小檔案讀完時呼叫 `setLoadingText('')`，頁尾變成「共 1 頁，來自 1 份文件」，但前一批的大檔案其實還在讀取。來源文件加入的順序也會和使用者加入的順序不同（實測先拖入的 big1.pdf 排在後拖入的 small.pdf 之後）。
- 修正：把 `addFiles` 串成佇列（保留一個 `Promise` 鏈，新的一批接在後面），讀取提示改顯示佇列的總進度；順序也就和加入順序一致。
- 驗收：讀取大檔時再拖入小檔，頁尾持續顯示讀取進度直到全部完成；側欄順序與加入順序相同。
- 修正結果：`addFiles` 把每一批排進佇列依序讀取，進度顯示所有批次的總數（例如「正在讀取 2 / 2」），全部讀完才清除；選檔後立刻清空 file input。e2e：`files added while others are loading are queued in order`。

#### E4. 只限制權限的加密 PDF 被當成「有密碼保護」拒絕 — 已實測，已修正

- 位置：`src/main.ts` 的 `addFiles`、`isEncryptedError`
- 現象：很多 PDF 帶有 `/Encrypt`，但只限制列印或編輯，沒有開啟密碼（帳單、公文常見）。pdf.js 能直接開啟這類檔案，pdf-lib 1.17.1 則一律丟出 `EncryptedPDFError`，所以檔案被拒絕，提示卻寫「有密碼保護」，使用者明明不用密碼就能開啟，會覺得莫名其妙。
- 修正：pdf.js 開檔成功、只有 pdf-lib 判定加密時，改用另一句提示，例如「已加密（限制編輯或列印），目前無法處理」，README 的已知限制也一併寫清楚。是否支援這類檔案屬於新功能，見文末「不在這次範圍」。
- 驗收：用 qpdf 產生「無開啟密碼、有擁有者密碼」的 PDF，加入時顯示新的提示文字。
- 修正結果：`loadFailureReason` 區分兩種情況：需要密碼才能開啟（pdf.js `PasswordException`）顯示「有密碼保護」；不需密碼即可開啟但帶有加密（pdf.js 回報 `EncryptFilterName`）顯示「已加密（限制編輯或列印），目前無法處理」。這類檔案仍不支援，README 的已知限制補充說明。e2e：`rejects encrypted PDFs, including ones that open without a password`（測試檔以 pypdf 產生）。

#### E5. 鍵盤 `Alt + ←/→` 只移動聚焦的那一頁，和工具列、拖曳的行為不一致 — 程式碼判讀，已修正

- 位置：`src/main.ts` 的 `pageGrid` `keydown` 處理
- 現象：拖曳與「前移／後移」都會一起移動所有已選取的頁面，`Alt + ←/→` 卻只交換聚焦的那一頁，即使它屬於多頁選取也一樣。
- 修正：聚焦的頁面在選取中時改呼叫 `shiftPages`（與工具列共用），否則維持只移動單頁。
- 修正結果：兩種情況都改用 `shiftPages`；多頁移動時提示「已移動 n 頁，此頁在第 m 頁」（n 是實際移動的頁數，選取範圍碰到邊界時可能少於選取數），焦點留在原本的按鈕上。e2e：`Alt + arrow keys move every selected page together`。

### P3：效能與記憶體

#### E6. 每份來源檔在記憶體中保留多份，且加入時就完整解析 — 已實測，已修正

- 位置：`src/main.ts` 的 `addFiles`、`src/state.ts` 的 `SourceDocument.pdfLib`
- 現象：加入檔案時，`file.arrayBuffer()` 讀一份，`bytes.slice(0)` 再複製一份交給 pdf.js worker，同時 `PDFDocument.load(bytes)` 完整解析成 pdf-lib 物件並一直保留到文件移除。大檔會佔用數倍於檔案大小的記憶體；而 pdf-lib 的完整解析也是加入大檔時最慢的一步，結果卻要到匯出才用得到。
- 修正：`SourceDocument` 改存 `File`（由瀏覽器管理，不佔 JS heap），加入時只用 pdf.js 開檔（加密判斷交給 pdf.js 與 E4 的檢查）；匯出時才以 pdf-lib 載入需要的來源，並快取到匯出結束。
- 驗收：加入 200 MB 的 PDF 時，加入耗時與 JS heap 明顯下降；匯出結果不變（e2e 驗證頁數與旋轉）。
- 修正結果：`SourceDocument` 改存 `File`，加入時只用 pdf.js 開檔，資料直接轉交 worker；匯出時才以 pdf-lib 解析，同一次匯出共用快取（ZIP 逐頁拆分每份來源只解析一次）。加密檢查改用 pdf.js 回報的 `EncryptFilterName`。匯出時讀不到或解析不了來源檔，提示會指出是哪一份。
- 實測：以 47.7 MB、1,500 頁的 PDF 在 Chromium 比較修正前後（各兩次）。加入後主執行緒記憶體（JS heap 加 ArrayBuffer）由約 57 MB 降到約 6.5 MB，其中 ArrayBuffer 由 48.6 MB 降到 1.4 MB；加入耗時由約 570 ms 降到約 400 ms；合併匯出耗時不變（約 5 秒，主要花在 `save()`）。
- 副作用：匯出時才讀取原始檔案，加入後若移動、刪除或改寫原檔，匯出會失敗並提示重新加入（已寫入 README）。pdf.js 能開、但 pdf-lib 解析不了的檔案，現在要到匯出時才會發現。

#### E7. 縮圖畫完後沒有釋放 pdf.js 的頁面資源 — 程式碼判讀，已修正

- 位置：`src/thumbnails.ts` 的 `drawCardThumbnail`
- 現象：canvas 已有釋放機制（C1），但 `pdfPage` 在 pdf.js 內仍保留解析後的運算清單與圖片。捲過上千頁的文件後，這部分記憶體只會增加，要到移除文件時才釋放。
- 修正：畫完並複製到卡片 canvas 後呼叫 `pdfPage.cleanup()`。
- 驗收：在 1,500 頁文件中從頭捲到尾，Chrome 工作管理員中的記憶體不再隨頁數持續成長。
- 修正結果：每次繪製結束（成功、取消或失敗）都呼叫 `pdfPage.cleanup()`。記憶體下降幅度尚未量測。

#### E8. 已開始的縮圖繪製不會取消（C2 剩下的部分）— 程式碼判讀，已修正

- 位置：`src/thumbnails.ts` 的 `drawCardThumbnail`
- 現象：快速捲動時，已開始的繪製會跑完才丟棄結果，佔住並行上限，新進入畫面的頁面要等它們結束。
- 修正：保留 `pdfPage.render()` 回傳的 `RenderTask`，卡片離開可視範圍或被移除時呼叫 `cancel()`，並忽略 `RenderingCancelledException`。
- 修正結果：新增 `cancelThumbnail`，在卡片離開可視範圍、被移除或旋轉時取消繪製；`getPage` 回來後若卡片已不需要，就不開始繪製。實測在 300 頁文件中快速捲到底，取消了 21 次繪製，最後一頁的縮圖仍正常畫出。e2e：`thumbnails keep up after scrolling quickly through a long document`。

### P4：工程品質

#### E9. 縮圖失敗後的狀態不會復原 — 程式碼判讀，已修正

- 位置：`src/thumbnails.ts` 的 `drawCardThumbnail`、`releaseThumbnail`
- 現象：繪製失敗時，`.preview-loading` 的內容被換成「無法預覽」且不再還原。之後卡片捲出再捲回時，`releaseThumbnail` 顯示的是這段錯誤文字而不是載入動畫；重試成功後錯誤文字也只是被隱藏。
- 修正：錯誤訊息改用獨立元素或 class 切換，開始繪製時重設回載入狀態。
- 修正結果：載入動畫與「無法預覽」都是固定的元素，以 `.preview-loading.is-error` 切換；每次開始繪製都先移除 `is-error`；繪製失敗時一併清掉舊縮圖，避免錯誤提示底下還是舊角度的畫面。以暫時讓第一次繪製失敗的方式手動驗證：失敗時只顯示「無法預覽」，旋轉觸發重繪成功後錯誤狀態清除。沒有自動化測試（正常 PDF 無法穩定觸發繪製失敗）。

#### E10. 開發用相依套件有已知弱點，多個套件有新版 — 已實測，已修正

- 位置：`package.json`、`package-lock.json`
- 現象：`npm audit` 回報 4 項（1 critical、3 moderate），都來自 ESLint 的相依套件（`cross-spawn`、`minimatch`），只在開發與 CI 使用；`npm audit --omit=dev` 為 0，上線網站不受影響。另外 `vite` 8.4.1、`eslint` 10.16.0、`lucide` 1.88.0、`@playwright/test` 1.65.2、`vitest` 5.1.2 都有新版。
- 修正：`npm audit fix` 並升級上述套件，跑完整檢查（含 e2e）後合併。`typescript` 7 是主要版本更新，另案評估。
- 修正結果：在現有主版本內升級 `vite` 8.4.2、`vitest` 5.1.2、`eslint` 10.16.0、`typescript-eslint` 8.75.0、`globals` 17.15.0、`lucide` 1.89.0，並執行 `npm audit fix`；`npm audit` 為 0。`@playwright/test` 暫留 1.63.0：開發環境預裝的 Chromium 對應 1.63，升級後無法在本機跑 e2e；它沒有已知弱點，之後與瀏覽器一起升級。`typescript` 7、`@types/node` 26 仍另案評估。

#### E11. 端對端測試缺少幾個關鍵情境 — 程式碼判讀，已修正

- 位置：`e2e/smoke.spec.ts`
- 現象：目前沒有測到：中文（未內嵌字型）PDF 的縮圖、加密 PDF 被拒絕的提示、ZIP 拆分的檔案內容、復原期限過後的狀態（E1）、移除文件與復原的互動（E2）。A1、E1、E2 這類問題回歸時不會被 CI 發現。
- 修正：與 E1、E2 一起補上對應測試；測試用 PDF 以 pdf-lib 產生或放進 `e2e/fixtures/`。
- 修正結果：E1、E2、E3、加密 PDF（含只限制權限的檔案）、ZIP 拆分與中文縮圖都已有測試。中文縮圖測試使用 reportlab `UnicodeCIDFont('MSung-Light')` 產生的 `e2e/fixtures/cjk-cid-font.pdf`，檢查縮圖的深色像素比例；拿掉 `cMapUrl` 時此測試會失敗（比例為 0）。

#### E12. 沒有 Content Security Policy — 程式碼判讀，已修正

- 位置：`index.html`
- 現象：「不會向第三方發出請求」目前只靠程式碼自律和 e2e 檢查，瀏覽器層沒有強制。
- 修正：加上 `<meta http-equiv="Content-Security-Policy">`，例如 `default-src 'self'; img-src 'self' blob: data:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'`；需確認 pdf.js worker、wasm 與 Vite 開發伺服器都能正常運作（開發模式可只在建置時注入）。
- 修正結果：`vite.config.ts` 的 `contentSecurityPolicy` 外掛只在建置時把 CSP 注入 `index.html`，開發伺服器不受影響。政策比上面的例子更嚴：`style-src 'self'`（不需要 `'unsafe-inline'`）、`script-src 'self' 'wasm-unsafe-eval'`（pdf.js 解碼器）、`connect-src 'self'`、`object-src 'none'`、`form-action 'none'`。meta 形式不支援 `frame-ancestors`，GitHub Pages 也無法設定回應標頭。每個 e2e 測試結束時都會檢查頁面有 CSP、且沒有發生任何 `securitypolicyviolation`；故意把 `style-src` 改成 `'none'` 時測試會失敗。

### 建議的執行順序

| 階段 | 內容 | 項目 | 規模 |
| --- | --- | --- | --- |
| 6 | 復原提示與加入檔案的狀態 | E1、E2、E3，以及 E11 的對應測試（已完成） | 小 |
| 7 | 記憶體與效能 | E6、E7、E8（已完成） | 中 |
| 8 | 收尾 | E4、E5、E9、E10、E11（中文縮圖）、E12（已完成） | 小 |

- 階段 6 都是使用者會直接碰到的問題，改動集中在 `main.ts` 與 `render.ts`，先修。
- E6 改變了來源文件的保存方式，會影響 E4 的加密判斷，所以 E4 排在 E6 之後。

---

## 以下為 2026-11-11 初次盤點

## 總結

建置與相依套件狀態正常（build 通過、`npm audit` 0 個弱點），核心的合併、拆分、旋轉、排序流程可用，先前修過的縮圖旋轉、加密檔拒絕、匯出去重都還有效。

這次找到 22 個問題，沒有會讓匯出檔案內容錯誤的問題。最需要先處理的是 **中文 PDF 縮圖空白**（A1）：這是面向中文使用者的工具，而未內嵌字型的中文 PDF 目前預覽是一張白紙。

| 優先度 | 數量 | 性質 |
| --- | --- | --- |
| P1 | 5 | 使用者會直接碰到的錯誤或誤導 |
| P2 | 8 | 體驗與無障礙 |
| P3 | 4 | 大檔案效能與記憶體 |
| P4 | 5 | 工程品質與文件 |

「狀態」欄：**已實測** 表示在瀏覽器重現；**程式碼判讀** 表示由程式碼推得、未另外重現。

---

## P1：功能錯誤與誤導

### A1. 中文（CJK）PDF 縮圖空白 — 已實測

- 位置：`src/main.ts` 的 `addFiles`（`pdfjs.getDocument`）
- 現象：使用未內嵌 CID 字型的 PDF（中日韓文件常見）縮圖完全空白，console 出現 `Ensure that the cMapUrl API parameter is provided.`。匯出的檔案本身正確，只有預覽壞掉，但使用者無法靠預覽辨認頁面。
- 原因：`getDocument` 沒有提供 `cMapUrl`、`standardFontDataUrl`、`wasmUrl`。後兩者缺少時，未內嵌標準 14 字型的文字、JPEG 2000 / JBIG2 影像（掃描檔常見）同樣會畫不出來。
- 修正：
  1. 建置時把 `node_modules/pdfjs-dist/` 下的 `cmaps/`（1.7 MB）、`standard_fonts/`（820 KB）、`wasm/`（1.6 MB）複製到 `dist/pdfjs/`（`vite-plugin-static-copy` 或一支 prebuild 腳本）。
  2. `getDocument` 加上 `cMapUrl`、`cMapPacked: true`、`standardFontDataUrl`、`wasmUrl`，路徑以 `import.meta.env.BASE_URL` 組成，才能在 `/pdf-tool/` 子路徑下運作。
- 驗收：用 reportlab `UnicodeCIDFont('MSung-Light')` 產生的 PDF 縮圖顯示文字；console 無 cMap 警告；這些資源只在需要時才被請求。

### A2. 拆分失敗時直接顯示內部英文錯誤訊息 — 程式碼判讀

- 位置：`src/main.ts` 的 `splitPdf`（`catch` 區塊）
- 現象：`showToast(error.message || '拆分失敗…')`，只要錯誤物件有 message（pdf-lib、JSZip 的錯誤都有），使用者看到的就是原始英文訊息，中文備援訊息幾乎不會出現。另外用 `/頁碼|指定/` 比對訊息文字來判斷是不是使用者輸入錯誤，訊息一改字就會失效。
- 修正：新增 `class PageRangeError extends Error`，`parsePageRange` 與「請至少指定一頁」丟這個型別；`catch` 以 `instanceof PageRangeError` 分流：是則顯示其訊息，否則顯示固定中文訊息並 `console.error`。
- 驗收：輸入錯誤顯示對應中文提示；模擬 `createPdf` 丟錯時顯示「拆分失敗…」而非英文。

### A3. 頁面全部刪除後，來源文件仍留在清單並計入統計 — 已實測

- 位置：`src/main.ts` 的 `deleteSelectedPages`（刪除）、`src/render.ts` 的 `renderStatus`（統計）
- 現象：加入兩份文件後刪光其中一份的頁面，頁尾仍顯示「來自 2 份文件」，側欄也還列著該檔案與原始頁數；該文件的 pdf.js / pdf-lib 物件也持續佔用記憶體。
- 修正：刪除頁面後，移除已無任何頁面的來源文件（呼叫 `pdfJs.destroy()` 並自 `state.documents` 移除），可與 `removeDocument` 共用一個清理函式。若之後做 B5 的復原功能，則改為延後到復原期限過後才清理。
- 驗收：刪光某文件的頁面後，側欄與頁尾數字同步減少。

### A4. 加入檔案時沒有任何載入提示 — 程式碼判讀

- 位置：`src/main.ts` 的 `addFiles`
- 現象：第一次加入檔案要先下載約 900 KB 的 PDF 執行階段再解析，大檔案更久；這段期間畫面完全不變（空白狀態原樣停留），使用者無法分辨是否有反應，容易重複拖放。
- 修正：`addFiles` 開始時顯示進度狀態（例如頁尾或空白狀態顯示「正在讀取 2 / 5：檔名」），結束時還原。不要沿用 `state.busy`，因為它會鎖住旋轉、刪除等操作。
- 驗收：以節流網路加入大檔時，從放開到縮圖出現之間持續看得到進度文字。

### A5. 一次加入多個檔案時，個別失敗訊息被蓋掉 — 程式碼判讀

- 位置：`src/main.ts` 的 `addFiles`（失敗處理與結束提示）
- 現象：失敗檔案的提示會立刻被下一個提示覆蓋，最後只剩「已加入 1 個 PDF，1 個失敗」，不知道是哪一個、為什麼。
- 修正：迴圈中收集失敗清單，結束後一次顯示，列出檔名；並區分「有密碼保護」（pdf.js `PasswordException` / pdf-lib `EncryptedPDFError`）與「檔案損毀或格式不符」。含失敗項目時提示停留時間拉長。
- 驗收：同時加入一個正常檔、一個加密檔、一個損毀檔，提示能指出後兩者的檔名與原因。

---

## P2：體驗與無障礙

### B1. 每次操作都重建整個頁面格線，卡片進場動畫全部重播 — 已實測

- 位置：`src/render.ts` 的 `renderPages`、`src/app.css:201`
- 現象：旋轉、全選、拖曳排序、鍵盤移動都會 `innerHTML` 重建所有卡片，每張卡片重新播放 `arrive` 動畫，畫面整片閃一下；旋轉一頁也會讓其他頁閃動。
- 修正：
  - 全選／取消全選：只切換既有卡片的 class 與 `aria-pressed`（`togglePage` 已是這個做法）。
  - 旋轉：只重畫被旋轉卡片的 canvas。
  - 排序：搬動既有 DOM 節點並更新頁碼文字，不重建。
  - `arrive` 動畫只套用在新加入的卡片。
- 驗收：旋轉一頁時其他卡片節點不變（DOM 節點同一性）、無動畫重播。

### B2. `aria-live` 掛在整個頁面格線上 — 程式碼判讀

- 位置：`src/dom.ts`（`#page-grid` 的頁面標記）
- 現象：格線每次重建，螢幕報讀器會把全部頁面重念一次。
- 修正：移除 `#page-grid` 的 `aria-live`；狀態變化改由既有的 `#toast`（`role="status"`）或 `#selection-summary` 播報。

### B3. 行動版「加入 PDF」按鈕沒有無障礙名稱 — 已實測

- 位置：`src/dom.ts`（頂部列「加入 PDF」按鈕）、`src/app.css:267`
- 現象：寬度 760px 以下文字被 `display: none`，按鈕沒有 `aria-label` 也沒有 `title`，報讀器只會念「按鈕」。
- 修正：按鈕加上 `aria-label="加入 PDF"`。工具列的旋轉／拆分／刪除目前靠 `title` 提供名稱，一併補上 `aria-label` 較穩妥。

### B4. 高解析度螢幕上縮圖模糊 — 程式碼判讀

- 位置：`src/thumbnails.ts` 的 `drawCardThumbnail`
- 現象：縮圖固定以最多 228 CSS px 寬繪製，沒有乘上 `devicePixelRatio`，在 Retina 與手機螢幕上明顯模糊。
- 修正：`scale` 乘上 `Math.min(devicePixelRatio, 2)`，顯示尺寸交給 CSS。需與 C1 一起做，否則記憶體用量變成 4 倍。

### B5. 刪除無法復原 — 程式碼判讀

- 位置：`src/main.ts` 的 `deleteSelectedPages`
- 現象：刪除立即生效，沒有確認也沒有復原；誤刪只能重新加入整份檔案再重排。
- 修正：刪除後在提示中提供「復原」按鈕（保留被刪頁面與原位置數秒）；可順便支援 `Ctrl/Cmd+Z`。提示目前是 `pointer-events: none`，需要調整成可互動。

### B6. 觸控裝置上排序缺乏引導 — 程式碼判讀（未實機測試）

- 位置：`src/app.css:286-288`
- 現象：行動版把拖曳把手與排序提示都隱藏，唯一說明的替代方式是鍵盤 `Alt + ←/→`。HTML5 拖曳在觸控螢幕上需長按才會觸發，各瀏覽器行為不一。
- 修正：卡片選取後在工具列提供「往前移／往後移」按鈕（重用 `movePages`），觸控與鍵盤都能用；確認做法前先在實機 iOS Safari 與 Android Chrome 測試現況。

### B7. 頁碼範圍輸入容錯不足、錯誤訊息不精確 — 已實測

- 位置：`src/lib/page-range.ts` 的 `parsePageRange`
- 現象：
  - `3-1` 回報「頁碼範圍需介於 1 到 3 頁」，但真正的問題是起訖顛倒。
  - `1-3,`（結尾逗號）被判為格式錯誤。
  - 全形輸入 `１-２`、`，`、`、`、`～` 被判為格式錯誤；中文輸入法下很容易打出全形。
- 修正：解析前先正規化（`normalize('NFKC')`，把 `，、；` 轉成 `,`、`～~–—` 轉成 `-`），忽略空白片段；顛倒範圍給專屬訊息。此函式抽成純函式（接收 `pageCount`），方便 D2 寫測試。

### B8. 拖曳放置位置不明確 — 程式碼判讀

- 位置：`src/main.ts` 的 `dragstart`／`dragover`／`drop` 事件處理、`src/app.css:206`
- 現象：目標卡片整張加虛線框，但實際是依滑鼠在卡片左半或右半決定插在前或後，畫面看不出來；一次拖多頁時也只看到一張卡片的拖影。
- 修正：`dragover` 時依左右半邊加上 `is-drop-before` / `is-drop-after`，以卡片側邊的直線標示插入點；多選拖曳時用 `setDragImage` 顯示頁數。

---

## P3：大檔案效能與記憶體

### C1. 縮圖記憶體沒有上限，且每頁存兩份 — 已實測（400 頁文件產生 404 個 DOM canvas）

- 位置：`src/thumbnails.ts`
- 現象：每頁在 `thumbCache` 存一張離屏 canvas，再複製一份到卡片上的 canvas。每張約 270 KB，兩份合計每頁約 0.5 MB；上千頁文件會到數百 MB，行動裝置可能直接當掉分頁。
- 修正：快取改存 `ImageBitmap` 或直接重用同一個 canvas 節點（配合 B1 不再重建 DOM 後，快取可以大幅簡化）；離開可視範圍較遠的卡片釋放 canvas，回到範圍內再重畫。

### C2. 縮圖繪製沒有並行上限也無法取消 — 程式碼判讀

- 位置：`src/thumbnails.ts` 的 `pumpThumbnails`、`thumbObserver`
- 現象：快速捲動時所有進入範圍的頁面同時開始繪製，已捲離的頁面仍會畫完。
- 修正：加一個小型佇列（並行 2 至 4），卡片離開可視範圍時從佇列移除或呼叫 `renderTask.cancel()`。

### C3. 匯出期間介面凍結 — 程式碼判讀

- 位置：`src/pdf-runtime.ts` 的 `createPdf`、`src/main.ts` 的 `splitPdf`（ZIP 迴圈）
- 現象：pdf-lib 在主執行緒執行，大檔合併時頁面無法互動，「正在整理頁面並匯出…」之外沒有進度。ZIP 模式逐頁呼叫 `createPdf`，但只有文字提示。
- 修正：短期在 ZIP 迴圈顯示「第 n / N 頁」；長期評估把 pdf-lib 移到 Web Worker。

### C4. 其他小項 — 程式碼判讀

- `src/main.ts` 的 `splitPdf`：JSZip 是靜態匯入（進入主 bundle），只有 ZIP 拆分才用得到，應比照 pdf-lib 改為動態匯入。
- `src/render.ts` 的 `renderPages`：原本對每張卡片做 `state.pages.find`，是 O(n²)；B1 完成後自然消失。
- `src/main.ts` 的 `downloadFile`：`URL.revokeObjectURL` 固定 1 秒後執行，大檔在較慢的裝置上可能下載尚未開始；改為 60 秒或更久。
- `src/main.ts` 的 `exportMergedPdf`：`createPdf(state.pages)` 直接傳入可變陣列，匯出期間仍可加入檔案。實測未重現問題（複製階段不會讓出執行權），建議改傳 `[...state.pages]` 作為防禦，並讓成功訊息的頁數取自這份快照。

---

## P4：工程品質與文件

### D1. 外部字型請求與「不會上傳」的訴求不一致 — 已實測

- 位置：`src/app.css:1`
- 現象：頁面載入時向 `fonts.googleapis.com`、`fonts.gstatic.com` 發出十多個請求。檔案確實沒有上傳，但對主打本機處理的工具，第三方請求會削弱可信度；離線時也會拖慢首次繪製。
- 修正：二擇一：改用系統字型堆疊（`system-ui, 'PingFang TC', 'Microsoft JhengHei', sans-serif`），或以 `@fontsource` 自行託管。建議前者，Noto Sans TC 自行託管體積很大。
- 驗收：載入頁面時沒有任何非同源請求。

### D2. 沒有測試、沒有 lint、PR 沒有 CI — 程式碼判讀

- 位置：`package.json`、`.github/workflows/deploy.yml`
- 現象：唯一的 workflow 只在推到 `main` 時部署；PR 不會跑 build，壞掉的變更要合併後才會發現。
- 修正：
  1. 把 `parsePageRange`、`formatPageRange`、`movePages` 的排序邏輯、`formatBytes` 抽到 `src/lib/` 成為純函式，用 Vitest 寫單元測試。
  2. 加 ESLint。
  3. 新增 `ci.yml`：`pull_request` 時跑 lint、test、build。
  4. 一支 Playwright smoke test：加入檔案、旋轉、匯出，再用 pdf-lib 驗證輸出頁數與旋轉角度。

### D3. 原 `src/main.js` 單檔 675 行，且區域變數遮蔽全域 `document` — 程式碼判讀

- 位置：原 `src/main.js` 多處；現已拆成 `src/state.ts`、`src/render.ts`、`src/thumbnails.ts`、`src/pdf-runtime.ts`、`src/dom.ts`、`src/main.ts`
- 現象：多處以 `document` 當作來源文件的變數名稱，`addFiles` 內甚至是區塊層級的 `const document`。目前沒有出錯，但之後在同一區塊加一行 DOM 操作就會踩到。
- 修正：改名為 `doc` / `sourceDoc`；配合 D2 拆成 `state`、`render`、`thumbnails`、`export`、`events` 幾個模組。ESLint `no-shadow`（含 `builtinGlobals`）可防止再犯。

### D4. 匯出的已知限制沒有寫在 README — 已實測（書籤）／程式碼判讀（表單）

- 現象：匯出後書籤（outline）消失：測試檔有 3 個書籤，匯出後為 0。這是 pdf-lib `copyPages` 的行為；同理，可填寫表單欄位、文件內部連結、文件屬性（標題、作者）也不會保留。
- 修正：README 新增「已知限制」一節列出上述項目，以及「不支援加密／有密碼的 PDF」。是否要自行重建書籤屬於新功能，另案評估。

### D5. 零星項目

| 位置 | 問題 | 修正 |
| --- | --- | --- |
| `index.html:6` | `theme-color` 固定為 `#ffffff`，深色模式下瀏覽器介面仍是白色 | 用兩個帶 `media="(prefers-color-scheme: …)"` 的 meta |
| `src/dom.ts`（品牌連結） | 品牌連結 `href="#"` 沒有作用，點了只會在網址加上 `#` | 改為非連結元素，或指向 `import.meta.env.BASE_URL` |
| `src/lib/filenames.ts` 的 `zipEntryName` | ZIP 內檔名的序號是「擷取順序」，不是工作區頁碼也不是來源頁碼，例如 `a-001.pdf`、`b-002.pdf` | 改為 `{序號}-{來源檔名}-p{來源頁碼}.pdf`，序號放前面才會依序排列 |
| `src/lib/filenames.ts` 的 `exportFileName` | 下載檔名固定，連續匯出會互相覆蓋或變成 `(1)`、`(2)` | 單一來源時沿用來源檔名，或附上時間戳 |
| `src/app.css:75`、`86` | 行動瀏覽器上 `100vh` 會超出可視高度 | 加上 `100dvh` |
| `package.json` | 套件名 `pdf-studio`、版本 `0.0.0`，與 repo 名、產品名不一致；沒有 LICENSE | 統一命名，補授權檔 |
| 相依套件 | `pdfjs-dist` 6.4.299 → 6.5.438、`lucide` 1.52 → 1.71、`vite` 8.3.3 → 8.3.7 可更新 | 與 A1 一起升級並重測縮圖 |

---

## 建議的執行順序

每個階段各自一個 PR，都可以獨立上線。

| 階段 | 內容 | 項目 | 規模 |
| --- | --- | --- | --- |
| 1 | 縮圖正確性與錯誤訊息 | A1、A2、A3、A5、C4（快照與 revoke） | 小 |
| 2 | 測試基礎 | D2、D3（先抽純函式與改名）、B7 | 中 |
| 3 | 渲染方式改為局部更新 | B1、B2、B3、C1、C2、B4 | 大 |
| 4 | 操作體驗 | A4、B5、B6、B8、C3（ZIP 進度） | 中 |
| 5 | 收尾 | D1、D4、D5、C4（JSZip 動態匯入） | 小 |

排序理由：

- 階段 1 都是小改動，能立刻修掉最明顯的問題（A1）。
- 階段 2 先於階段 3：階段 3 會大幅改寫 `renderPages` 與排序邏輯，需要測試保護。
- B4（高解析度縮圖）必須在 C1（記憶體）之後，所以放在同一階段的最後。
- B5（復原）會影響 A3 的清理時機，實作 B5 時要回頭調整 A3。

## 不在這次範圍

- 支援加密 PDF（輸入密碼後解鎖）：pdf-lib 1.17.1 不支援，且該套件自 2021 年後沒有新版本；需要時再評估替代方案。
- 保留或重建書籤、表單欄位。
- PWA／離線安裝。
- 逆時針旋轉、Shift 連選、`Delete` / `Ctrl+A` 快捷鍵等新功能。
