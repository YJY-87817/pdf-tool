// 頁面原本的旋轉加上使用者的旋轉，正規化成 0–359。
// 規格要求 /Rotate 是 90 的倍數；不合規時與 pdf.js 的預覽一致，當作沒有旋轉。
export function combineRotation(pageRotation: number, userRotation: number): number {
  const base = pageRotation % 90 === 0 ? pageRotation : 0
  return ((base + userRotation) % 360 + 360) % 360
}
