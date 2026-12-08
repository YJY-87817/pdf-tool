# AGENTS.md

## Agent 工作方式

本文件是提供給 Codex 與其他程式代理的 repository 層級指示。若使用者或更高層級指示與本文件衝突，遵循較高優先級指示。

### 開始工作前
- 先閱讀 `README.md`、`CLAUDE.md`、`docs/CODE_REVIEW.md`、`SECURITY.md`、`package.json` 與受影響的 `src/`、`tests/`。
- 本專案是瀏覽器端 PDF 頁序工具，使用 TypeScript strict、Vite、pdf.js、pdf-lib。使用者 PDF 與文件內容應保持本機處理。
- 修改前檢查 Git 狀態、資料模型、頁碼索引與匯入／匯出流程；不可覆蓋使用者未提交的修改。
- 不自行改變支援的 PDF 範圍或 README 已知限制。

### 實作原則
- 維持 1-based UI 頁碼與 0-based 程式索引的明確轉換；排序、拆分、旋轉、刪除、Undo／Redo 與匯出須一致。
- 將檔案、頁碼、拆分範圍與分享／匯出輸入視為不可信資料，先驗證長度、值域、格式及邊界。
- 未經明確需求與安全評估，不新增上傳 PDF、第三方傳輸、遙測或遠端儲存。
- 妥善釋放 PDF.js Worker、Object URL、Blob、ArrayBuffer 與大型暫存資料；避免無必要的全檔複製。
- 不在 UI component 中重複實作核心頁面操作規則。

### Code Review 與驗證
- 審查完整 PR Diff 與呼叫流程，先閱讀 `docs/CODE_REVIEW.md`。
- Critical／High findings 是合併阻擋項，修正後重新驗證。
- 建議驗證：
  ```bash
  npm ci
  npm run typecheck
  npm run lint
  npm test
  npm run build
  npm run test:e2e
  ```
- 測試涵蓋多份 PDF、排序、旋轉、刪除／復原、拆分範圍與合併下載；只回報實際執行結果。

### 提交規則
- PR 使用 `.github/PULL_REQUEST_TEMPLATE.md`。
- 每次 commit 前執行可用的 `/code-review`；若環境沒有此指令，明確說明並手動依 `docs/CODE_REVIEW.md` 審查。
- 不提交 PDF 樣本中的個資、使用者文件、憑證或本機產物。
