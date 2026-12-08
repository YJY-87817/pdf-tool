# CLAUDE.md

## 專案工作規則

- 專案是瀏覽器端 PDF 頁序工具，使用 TypeScript strict、Vite、pdf.js 與 pdf-lib；先讀 `README.md`、`package.json`、相關 `src/` 與 `tests/`。
- 使用者的 PDF 必須保持本機處理；未經明確需求與安全評估，不可新增上傳、第三方請求、遙測或遠端儲存。
- 先理解頁面資料模型、索引規則、匯入／匯出流程及 undo 狀態，再進行最小修改。
- 不自行改變支援的 PDF 範圍或 README 已知限制；加密 PDF、文件 metadata、書籤及表單欄位的處理需依既有規格。
- 嚴格驗證檔案、頁碼與範圍；注意 0-based／1-based index、全形分隔符號、越界、空值及損壞檔案。
- 清理 Object URL、Worker、Blob、ArrayBuffer 等資源；大型檔案不可無必要地重複複製整份資料。
- 變更前檢查 `git status` 與完整呼叫流程，不覆蓋使用者既有變更。

## Commit 與 PR 流程

1. 審查前先閱讀 `docs/CODE_REVIEW.md`，檢查完整 Diff 與相關測試。
2. 每次 commit 前執行 `/code-review`；若目前環境沒有此指令，明確說明並逐項手動套用 `docs/CODE_REVIEW.md`，不可聲稱已執行。
3. 修正 Critical／High；中低優先級問題應列入回報，不進行無關重構。
4. 執行 typecheck、lint、unit test、build 及相關 E2E；只回報實際執行結果。
5. PR 使用 `.github/PULL_REQUEST_TEMPLATE.md`；不得把本機未執行或 CI 尚未完成的檢查標成通過。

## 驗證命令

```bash
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
```