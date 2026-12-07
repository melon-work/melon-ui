// Window control mock handlers (no-op in web environment)

export function minimizeMock() {
  return { ok: true }
}

export function maximizeMock() {
  return { ok: true }
}

export function closeMock() {
  return { ok: true }
}
