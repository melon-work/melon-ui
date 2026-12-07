// desktop-log 纯逻辑单测：node --test（tsc 编译后跑 dist/desktop-log.test.js）

import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { appendDesktopLog, StderrTail } from './desktop-log'

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'melon-desktop-log-'))
}

test('appendDesktopLog：按天文件名落盘，自动补时间戳，多行追加', () => {
  const dir = tmpDir()
  appendDesktopLog('line-1', dir)
  appendDesktopLog('line-2', dir)
  const day = new Date().toISOString().slice(0, 10)
  const file = path.join(dir, `desktop-main.log.${day}`)
  const content = fs.readFileSync(file, 'utf8')
  assert.match(content, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z line-1\n/)
  assert.match(content, /line-2\n$/)
  assert.equal(content.split('\n').length, 3) // 两行 + 尾换行
})

test('appendDesktopLog：超长单条截断（防巨帧刷屏）', () => {
  const dir = tmpDir()
  appendDesktopLog('x'.repeat(5000), dir)
  const day = new Date().toISOString().slice(0, 10)
  const content = fs.readFileSync(path.join(dir, `desktop-main.log.${day}`), 'utf8')
  assert.ok(content.length < 2200, `单条应截断到 ~2000 字符，实际 ${content.length}`)
  assert.match(content, /…\(truncated\)/)
})

test('appendDesktopLog：落盘失败静默（目录不存在等不抛异常）', () => {
  assert.doesNotThrow(() => appendDesktopLog('boom', path.join(tmpDir(), 'not-exist')))
})

test('StderrTail：保留尾部内容，超限淘汰最旧块（单块超限则整体换成最新块）', () => {
  const tail = new StderrTail(16)
  tail.push(Buffer.from('aaaa'))
  tail.push(Buffer.from('bbbb'))
  tail.push(Buffer.from('cccc')) // 12B，未超限
  assert.equal(tail.text(), 'aaaabbbbcccc')
  tail.push(Buffer.from('dddd')) // 16B = 上限，未超（> 才淘汰）
  assert.equal(tail.text(), 'aaaabbbbccccdddd')
  tail.push(Buffer.from('eeee')) // 20B 超限 → 淘汰最旧 → bbbbccccddddeeee
  assert.equal(tail.text(), 'bbbbccccddddeeee')
  tail.push(Buffer.from('f'.repeat(20))) // 单块即超限：旧块全淘汰，保最新整块（panic 场景）
  assert.equal(tail.text(), 'f'.repeat(20))
})

test('StderrTail：空缓冲返回空串', () => {
  assert.equal(new StderrTail().text(), '')
})
