import { describe, it, expect } from 'vitest'
import { base64ToArrayBuffer } from '../base64'

function bytesOf(arr: number[]): ArrayBuffer {
  return new Uint8Array(arr).buffer
}

describe('base64ToArrayBuffer', () => {
  it('空串解码为 0 字节', () => {
    expect(base64ToArrayBuffer('')).toEqual(bytesOf([]))
  })

  it('单字节(带 padding)', () => {
    expect(base64ToArrayBuffer('QQ==')).toEqual(bytesOf([0x41]))
  })

  it('常规 ASCII 字节', () => {
    expect(base64ToArrayBuffer(btoa('hello'))).toEqual(bytesOf([0x68, 0x65, 0x6c, 0x6c, 0x6f]))
  })

  it('二进制字节(含 0x00/0xFF)无损往返', () => {
    const raw = [0x00, 0xff, 0x80, 0x7f, 0x01]
    expect(base64ToArrayBuffer(btoa(String.fromCharCode(...raw)))).toEqual(bytesOf(raw))
  })
})
