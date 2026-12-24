import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createDefinition, createScheduledRun } from '../src/domain.ts'
import { executeAutomationRun } from '../src/executor.ts'
import { AutomationService } from '../src/service.ts'
import {
  isWorkspaceDirectoryAvailable,
  resolveWorkspacePath,
  workspaceDisplayName,
} from '../src/workspace-compat.ts'

test('resolveWorkspacePath 优先使用 environments.mainDirectory，失败或缺失时记录诊断并回退旧 path', () => {
  const errors: unknown[] = []
  const registry = {
    environments: {
      mainDirectory(envId: string) {
        if (envId === 'env-ok') return '  D:\\work\\v4  '
        if (envId === 'env-empty') return '   '
        throw new Error(`unknown env ${envId}`)
      },
    },
  }

  assert.equal(
    resolveWorkspacePath(registry, { id: 'ws-1', defaultEnvironmentId: 'env-ok', path: 'D:\\work\\legacy' }),
    'D:\\work\\v4',
  )
  assert.equal(
    resolveWorkspacePath(registry, { id: 'ws-2', defaultEnvironmentId: 'env-empty', path: 'D:\\work\\legacy' }),
    'D:\\work\\legacy',
  )
  assert.equal(
    resolveWorkspacePath(registry, { id: 'ws-3', defaultEnvironmentId: '   ', path: 'D:\\work\\legacy' }),
    'D:\\work\\legacy',
  )
  assert.equal(
    resolveWorkspacePath(
      registry,
      { id: 'ws-4', defaultEnvironmentId: 'env-boom', path: 'D:\\work\\legacy' },
      { onError: error => errors.push(error) },
    ),
    'D:\\work\\legacy',
  )
  assert.equal(errors.length, 1)
  assert.equal(
    resolveWorkspacePath(
      registry,
      { id: 'ws-5', defaultEnvironmentId: 'env-boom' },
      { onError: error => errors.push(error) },
    ),
    undefined,
  )
  assert.equal(errors.length, 2)
  assert.equal(resolveWorkspacePath({}, { id: 'ws-6', cwd: 'D:\\work\\cwd-only' }), undefined)
  assert.equal(
    resolveWorkspacePath({}, { id: 'ws-6', cwd: 'D:\\work\\cwd-only' }, { allowCwdFallback: true }),
    'D:\\work\\cwd-only',
  )
  assert.equal(
    workspaceDisplayName(registry, { id: 'ws-1', defaultEnvironmentId: 'env-ok' }, 'ws-1'),
    'D:\\work\\v4',
  )
  assert.equal(
    workspaceDisplayName(registry, { id: 'ws-1', title: 'My Repo', defaultEnvironmentId: 'env-ok' }, 'ws-1'),
    'My Repo',
  )
})

test('isWorkspaceDirectoryAvailable 兼容旧 status()、0.4.0 environments.unavailable() 与 fs.stat 回退', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-auto-ws-compat-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const filePath = join(dir, 'not-a-dir.txt')
  await writeFile(filePath, 'x', 'utf8')
  const missingDir = join(dir, 'missing-dir')

  // 旧代 status() 优先
  assert.equal(
    await isWorkspaceDirectoryAvailable({}, { status: async () => 'ok' }, missingDir),
    true,
  )
  assert.equal(
    await isWorkspaceDirectoryAvailable({}, { status: async () => 'unavailable' }, dir),
    false,
  )
  const statusErrors: unknown[] = []
  assert.equal(
    await isWorkspaceDirectoryAvailable(
      {},
      { status: async () => { throw new Error('boom') } },
      dir,
      { onError: error => statusErrors.push(error) },
    ),
    false,
  )
  assert.equal(statusErrors.length, 1)

  // 0.4.0 无 status()：优先 environments.unavailable()
  const okRegistry = {
    environments: {
      unavailable: async (resources: readonly { kind: string; path: string }[]) => {
        assert.deepEqual(resources, [{ kind: 'dir', path: dir }])
        return []
      },
    },
  }
  assert.equal(await isWorkspaceDirectoryAvailable(okRegistry, {}, dir), true)
  const badRegistry = {
    environments: {
      unavailable: async () => [{ kind: 'dir', path: dir }],
    },
  }
  assert.equal(await isWorkspaceDirectoryAvailable(badRegistry, {}, dir), false)
  const throwErrors: unknown[] = []
  const throwRegistry = {
    environments: {
      unavailable: async () => { throw new Error('env unavailable boom') },
    },
  }
  assert.equal(
    await isWorkspaceDirectoryAvailable(throwRegistry, {}, dir, { onError: error => throwErrors.push(error) }),
    false,
  )
  assert.equal(throwErrors.length, 1)

  // 0.4.0 无 environments.unavailable()：回退 fs.stat
  assert.equal(await isWorkspaceDirectoryAvailable({}, {}, dir), true)
  assert.equal(await isWorkspaceDirectoryAvailable({}, {}, filePath), false)
  assert.equal(await isWorkspaceDirectoryAvailable({}, {}, missingDir), false)
  assert.equal(await isWorkspaceDirectoryAvailable({}, {}, undefined), false)
  assert.equal(await isWorkspaceDirectoryAvailable({}, {}, '   '), false)
})

test('executeAutomationRun 支持 0.4.0 无 path / 无 status() 的 Workspace 并在目录异常时 fail-closed', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-auto-exec-v4-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const definition = createDefinition({
    id: 'automation_v4',
    name: 'v4 兼容检查',
    prompt: '执行检查',
    schedule: { kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai' },
    workspaceId: 'ws_v4',
    cwd: dir,
    agentPreset: 'standard',
    permissionPreset: 'read-only',
    createdBy: { kind: 'web', sessionId: 'source' },
    now: '2026-12-24T00:00:00.000Z',
  })
  const run = createScheduledRun(definition, '2026-12-24T01:00:00.000Z')
  let attached: string | undefined
  let envPath = dir
  let unavailable: Array<{ kind: 'dir'; path: string }> = []
  const warnings: string[] = []
  const events: Array<{ seq: number; type: string; data: Record<string, unknown> }> = []
  const listeners: Array<(session: unknown, event: any) => void> = []
  const session = {
    get seq() { return events.length },
    snapshotEvents() { return events },
    append(type: string, data: Record<string, unknown>) {
      const event = { seq: events.length, type, data }
      events.push(event)
      for (const listener of listeners) listener(session, event)
    },
  }
  const agent = {
    session,
    async whenIdle() {},
    followup() {
      session.append('turn/start', {})
      session.append('turn/end', { reason: { kind: 'completed' } })
    },
  }
  const makeCtx = (registry: Record<string, unknown>) => ({
    workspaceRegistry: registry,
    agentDefaultModel: { currentSelection: () => ({ provider: 'test', model: 'test' }) },
    agentPresets: { mount: async () => {} },
    permissionPresets: { set() {} },
    agents: {
      withoutInitiator: (fn: () => unknown) => fn(),
      async create(options: { setup: (ctx: unknown, agent: unknown) => Promise<void> }) {
        await options.setup({}, agent)
        return { agent, async dispose() {} }
      },
    },
    sessions: { flush: async () => {} },
    logger: { warn: (msg: string) => warnings.push(msg) },
    get: () => undefined,
    on(name: string, listener: (session: unknown, event: any) => void) {
      if (name !== 'session/event') return () => {}
      listeners.push(listener)
      return () => {
        const idx = listeners.indexOf(listener)
        if (idx >= 0) listeners.splice(idx, 1)
      }
    },
  })

  const v4Workspace = {
    id: 'ws_v4',
    title: 'v4-ws',
    defaultEnvironmentId: 'env_v4',
    attachSession: async (id: string) => { attached = String(id) },
  }
  const okResult = await executeAutomationRun(
    makeCtx({
      get: () => v4Workspace,
      environments: {
        mainDirectory: () => envPath,
        unavailable: async () => unavailable,
      },
    }) as never,
    definition,
    run,
    { sessionId: 'dsh-automation-session-v4', runTimeoutMs: 1_000 },
  )
  assert.equal(okResult.status, 'succeeded')
  assert.equal(attached, 'dsh-automation-session-v4')

  // 目录不可用时 fail-closed
  attached = undefined
  unavailable = [{ kind: 'dir', path: dir }]
  const unavailableResult = await executeAutomationRun(
    makeCtx({
      get: () => v4Workspace,
      environments: {
        mainDirectory: () => envPath,
        unavailable: async () => unavailable,
      },
    }) as never,
    definition,
    run,
    { sessionId: 'dsh-automation-session-v4-bad', runTimeoutMs: 1_000 },
  )
  assert.equal(unavailableResult.status, 'failed')
  assert.equal(unavailableResult.error?.code, 'workspace_unavailable')
  assert.equal(attached, undefined)

  // mainDirectory 抛错且无 legacy path -> 记录告警并 fail-closed
  unavailable = []
  const errResult = await executeAutomationRun(
    makeCtx({
      get: () => v4Workspace,
      environments: {
        mainDirectory: () => { throw new Error('missing environment') },
        unavailable: async () => [],
      },
    }) as never,
    definition,
    run,
    { sessionId: 'dsh-automation-session-v4-err', runTimeoutMs: 1_000 },
  )
  assert.equal(errResult.status, 'failed')
  assert.equal(errResult.error?.code, 'workspace_unavailable')
  assert.ok(warnings.some(msg => msg.includes('missing environment')))
  envPath = join(dir, 'other')
  const mismatchResult = await executeAutomationRun(
    makeCtx({
      get: () => v4Workspace,
      environments: {
        mainDirectory: () => envPath,
        unavailable: async () => [],
      },
    }) as never,
    definition,
    run,
    { sessionId: 'dsh-automation-session-v4-mismatch', runTimeoutMs: 1_000 },
  )
  assert.equal(mismatchResult.status, 'failed')
  assert.equal(mismatchResult.error?.code, 'workspace_unavailable')
})

test('AutomationService 支持 0.4.0 Workspace 并阻止异常工作区静默 adoptSession 与复用', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-auto-svc-v4-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const makeTable = () => {
    const map = new Map<string, any>()
    return {
      get: (k: string) => map.get(k),
      entries: () => map.entries(),
      keys: () => map.keys(),
      get size() { return map.size },
      async put(k: string, v: any) { map.set(k, v) },
      async delete(k: string) { return map.delete(k) },
      async update(k: string, fn: (cur: any) => any) {
        const next = fn(map.get(k))
        map.set(k, next)
        return next
      },
    }
  }
  const definitions = makeTable()
  const runs = makeTable()
  const attached: string[] = []
  let mainDir: string | undefined = dir
  let shouldThrowMainDir = false
  const ws = {
    id: 'ws_v4',
    title: 'V4 Project',
    defaultEnvironmentId: 'env_v4',
    attachSession: async (id: string) => { attached.push(String(id)) },
  }
  const warnings: string[] = []
  const srcAgent = {
    id: 'src_session',
    ctx: {},
    session: { header: { cwd: dir, agentPreset: 'standard' }, requestHeader: () => ({ config: { provider: 'p', model: 'm' } }) },
  }
  const ctx = {
    storageDomain: {
      async open() {
        return {
          name: 'dsh_automation',
          table: (name: string) => (name === 'definitions' ? definitions : runs),
          async close() {},
        }
      },
    },
    workspaceRegistry: {
      get: (id: unknown) => (String(id) === 'ws_v4' ? ws : undefined),
      list: () => [ws],
      resolveByPath: async (p: string) => (p === dir ? ws : undefined),
      create: async () => ws,
      environments: {
        mainDirectory: () => {
          if (shouldThrowMainDir) throw new Error('env gone')
          return mainDir
        },
        unavailable: async () => [],
      },
    },
    agents: {
      get: (id: unknown) => (String(id) === 'src_session' ? srcAgent : undefined),
      list: () => [],
    },
    sessions: { get: () => undefined, list: async () => [] },
    agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
    agentPresets: {
      defaultId: 'standard',
      list: () => [{ id: 'standard', name: 'Standard' }],
      composedPreset: () => 'standard',
    },
    permissionPresets: { names: ['read-only'], defaultPreset: 'read-only', optionOf: (v: string) => ({ value: v, name: v }) },
    llm: {},
    logger: { warn: (msg: string) => warnings.push(msg) },
    get: () => undefined,
  }

  const service = await AutomationService.open(ctx as never, {
    runTimeoutMs: 1_000,
    misfireGraceMs: 60_000,
    historyLimit: 50,
  })
  t.after(() => service.dispose())

  const snap = await service.snapshot({ sessionId: 'src_session', creatorKind: 'web' })
  assert.equal(snap.workspace?.path, dir)
  assert.equal(snap.workspaces[0]?.path, dir)

  const reg = await service.registerWorkspaceDirectory(dir)
  assert.deepEqual(reg, { id: 'ws_v4', path: dir })

  const created = await service.create(
    { sessionId: 'src_session', creatorKind: 'web' },
    {
      name: 'v4-task',
      prompt: 'ping',
      schedule: { kind: 'daily', time: '09:00', timeZone: 'Asia/Shanghai' },
      workspace: 'V4 Project',
      permissionPreset: 'read-only',
      sessionMode: 'reuse',
    },
  )
  assert.equal(created.workspaceId, 'ws_v4')
  assert.equal(created.cwd, dir)

  const run = createScheduledRun(created, '2026-12-24T01:00:00.000Z')
  await runs.put(run.id, { ...run, sessionId: 'dsh-automation-session-adopt-ok' })

  // mainDirectory 异常时 adoptSession 必须拒绝静默误挂载
  shouldThrowMainDir = true
  await service.adoptSession('dsh-automation-session-adopt-ok')
  assert.equal(attached.length, 0)
  assert.ok(warnings.some(msg => msg.includes('env gone')))

  // 正常时允许挂载
  shouldThrowMainDir = false
  await service.adoptSession('dsh-automation-session-adopt-ok')
  assert.deepEqual(attached, ['dsh-automation-session-adopt-ok'])

  // 若会话记录自身带 mismatched cwd，也不得挂载
  await runs.put('run_bad_cwd', { ...run, id: 'run_bad_cwd', sessionId: 'dsh-automation-session-mismatch' })
  ctx.sessions.get = () => ({ header: { cwd: join(dir, 'other') } }) as never
  await service.adoptSession('dsh-automation-session-mismatch')
  assert.deepEqual(attached, ['dsh-automation-session-adopt-ok'])

  // mainDir 变化时也不得挂载
  ctx.sessions.get = () => undefined
  mainDir = join(dir, 'moved')
  await service.adoptSession('dsh-automation-session-adopt-ok')
  assert.deepEqual(attached, ['dsh-automation-session-adopt-ok'])
})
