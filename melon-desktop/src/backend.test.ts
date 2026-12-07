import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { buildBackendArgs, resolveUserDir } from './backend'

describe('backend CLI args', () => {
  it('includes --ws and --http-addr when userDir is omitted', () => {
    const args = buildBackendArgs({ wsPort: 19001, httpPort: 19100 })
    assert.deepEqual(args, [
      '--ws',
      '127.0.0.1:19001',
      '--http-addr',
      '127.0.0.1:19100',
    ])
  })

  it('appends --user-dir when userDir is provided', () => {
    const userDir = resolveUserDir('/tmp/melon-userData')
    const args = buildBackendArgs({ wsPort: 19001, httpPort: 19100, userDir })
    assert.deepEqual(args, [
      '--ws',
      '127.0.0.1:19001',
      '--http-addr',
      '127.0.0.1:19100',
      '--user-dir',
      path.join('/tmp/melon-userData', 'melon'),
    ])
  })

  it('ignores blank userDir', () => {
    const args = buildBackendArgs({ wsPort: 19001, httpPort: 19100, userDir: '   ' })
    assert.equal(args.includes('--user-dir'), false)
  })
})
