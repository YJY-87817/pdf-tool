/// <reference types="vite/client" />

// pdf.js 的 legacy 建置沒有附型別宣告，API 與主建置相同。
declare module 'pdfjs-dist/legacy/build/pdf.mjs' {
  export * from 'pdfjs-dist'
}
