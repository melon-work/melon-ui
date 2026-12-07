/**
 * Base64 字符串 → ArrayBuffer。
 *
 * 后端 fs/readFileBase64 返回标准 Base64;@vue-office 系列预览组件的 `src`
 * 接收 ArrayBuffer。atob 解出 latin1 字符串后按 charCodeAt 逐字节还原。
 * 几 MB 级文档的还原耗时可忽略(单遍循环,无逐字节分配)。
 */
export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes.buffer
}
