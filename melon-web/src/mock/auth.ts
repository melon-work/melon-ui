// Authentication mock handlers

/** Mock 用户库条目（D8：与 mock/user.ts CRUD 共享同一数据源） */
export interface MockUserEntry {
  /** 密码字段——阶段 13 起存放派生值（明文不出前端调用栈；mock 不校验，透传展示） */
  password: string
  displayName: string
  scope: string[]
  createdAt: number
}

export const mockUsers = new Map<string, MockUserEntry>([
  ['admin', { password: 'admin', displayName: 'Administrator', scope: ['*'], createdAt: 1700000000 }],
  // e2e 专用测试账号池（与 e2e/helpers/test-accounts.ts 保持同步）：
  // spec 级账号分配用，mock 模式下无需后端引导即可登录
  ...Array.from({ length: 8 }, (_, i): [string, MockUserEntry] => [
    `tester${i + 1}`,
    { password: 'admin123', displayName: `Tester ${i + 1}`, scope: ['*'], createdAt: 1700000000 + i },
  ]),
])

/**
 * client/prepare mock（未公开的设计文档 §9）：返回固定 salt（"mock-salt" 的 hex）。
 * 派生在前端照常执行（passwordKdf.prepareAndDerive 经 mockCall 走到此 handler，
 * 保持真实路径行为覆盖）。
 */
export function prepareMock(): { salt: string } {
  return { salt: '6d6f636b2d73616c74' }
}

/**
 * client/authorize mock（未公开的设计文档 §9）：接受 secret（密码登录派生值）/ token（静默登录）
 * 任一形态，不校验正确性；返回假 token（前端把它当作服务端签发凭据走完整落盘/重连路径）。
 */
export function loginMock(params: { username: string; secret?: string; token?: string }) {
  const credential = params.secret ?? params.token
  if (!params.username || typeof credential !== 'string' || !credential) {
    const err: any = new Error('Invalid authorize params')
    err.code = -32044
    throw err
  }
  // 阶段 8a：authorize 响应带 services.http（client.ts 保存为 httpBaseUrl，
  // hosted 插件视图托管基址用；Mock 下指向内置示例页）
  return {
    routingId: params.username,
    services: { http: 'mock://hosted' },
    token: `mock-token-${Math.random().toString(36).slice(2, 10)}`,
  }
}
