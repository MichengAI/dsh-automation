import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import {
  AUTOMATION_SETTINGS_NAMESPACE,
  DEFAULT_ENTRY_LOCATION,
  DEFAULT_HIDE_OFFICIAL_SCHEDULE,
  DEFAULT_TASK_TREE_SESSIONS,
  normalizeAutomationUiSettings,
  normalizeEntryLocation,
  normalizeHideOfficialSchedule,
  normalizeTaskTreeSessions,
} from '../src/plugin-settings.ts'
import { apply as applyHost, Config as HostConfig, inject as hostInject } from '../src/index.ts'
import { setupSidebarEntry } from '../src/client/bundle-config.tsx'

const { Context } = await import('@deepseek-ai/cordis') as unknown as {
  Context: new () => any
}

function createMockConfigForm(
  initial: Partial<{ entryLocation: string; hideOfficialSchedule: boolean; taskTreeSessions: boolean }> = {},
  options: {
    writable?: boolean
    status?: 'loading' | 'ready' | 'unavailable'
    onSet?: (field: string, value: unknown) => Promise<boolean>
  } = {},
) {
  let snap = {
    status: options.status ?? 'ready',
    value: {
      entryLocation: 'both',
      hideOfficialSchedule: true,
      taskTreeSessions: false,
      ...initial,
    },
    base: {},
    user: {},
    revision: 1,
    writable: options.writable ?? true,
  }
  const listeners = new Set<() => void>()
  const setCalls: Array<{ field: string; value: unknown }> = []

  const form = {
    setCalls,
    getSnapshot: () => snap,
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    pushHostUpdate(nextSnap: typeof snap) {
      snap = nextSnap
      for (const fn of [...listeners]) fn()
    },
    async set(field: string, value: unknown) {
      setCalls.push({ field, value })
      if (options.onSet) {
        const accepted = await options.onSet(field, value)
        if (!accepted) return false
      }
      if (!snap.writable || snap.status !== 'ready') return false
      snap = {
        ...snap,
        revision: (snap.revision ?? 0) + 1,
        value: { ...snap.value, [field]: value },
      }
      for (const fn of [...listeners]) fn()
      return true
    },
  }

  return {
    form,
    forms: {
      get: (ns: string) => {
        if (ns !== AUTOMATION_SETTINGS_NAMESPACE) throw new Error(`unexpected namespace: ${ns}`)
        return form
      },
    },
  }
}

test('plugin-settings 纯契约常量与归一化回退', () => {
  assert.equal(AUTOMATION_SETTINGS_NAMESPACE, 'dsh-automation')
  assert.equal(DEFAULT_ENTRY_LOCATION, 'both')
  assert.equal(DEFAULT_HIDE_OFFICIAL_SCHEDULE, true)
  assert.equal(DEFAULT_TASK_TREE_SESSIONS, false)

  assert.equal(normalizeEntryLocation('both'), 'both')
  assert.equal(normalizeEntryLocation('sidebar'), 'sidebar')
  assert.equal(normalizeEntryLocation('settings'), 'settings')
  assert.equal(normalizeEntryLocation('invalid'), 'both')
  assert.equal(normalizeEntryLocation(undefined), 'both')

  assert.equal(normalizeHideOfficialSchedule(false), false)
  assert.equal(normalizeHideOfficialSchedule(true), true)
  assert.equal(normalizeHideOfficialSchedule('false'), true)

  assert.equal(normalizeTaskTreeSessions(true), true)
  assert.equal(normalizeTaskTreeSessions(false), false)
  assert.equal(normalizeTaskTreeSessions('true'), false)

  assert.deepEqual(normalizeAutomationUiSettings(null), {
    entryLocation: 'both',
    hideOfficialSchedule: true,
    taskTreeSessions: false,
  })
  assert.deepEqual(normalizeAutomationUiSettings({
    entryLocation: 'sidebar',
    hideOfficialSchedule: false,
    taskTreeSessions: true,
  }), {
    entryLocation: 'sidebar',
    hideOfficialSchedule: false,
    taskTreeSessions: true,
  })
})

test('宿主 apply 注册 settings auto:false 策略，且在缺少 settings 时仍可启动', async () => {
  assert.equal(hostInject.includes('webServer'), true, 'registerAutomationRpc 依赖 connection.rpc.handle() 注册路由，必须声明 webServer 注入')
  assert.ok(HostConfig, '必须导出 Config schema')

  const makeTable = () => ({
    size: 0,
    get: () => undefined,
    entries: () => [][Symbol.iterator](),
    keys: () => [][Symbol.iterator](),
    put: async () => {},
    delete: async () => false,
    update: async () => undefined,
  })
  const provideBaseServices = (ctx: any) => {
    ctx.provide('storageDomain', {
      open: async () => ({ name: 'dsh_automation', table: makeTable, close: async () => {} }),
    })
    ctx.provide('agents', { list: () => [], onCreated: () => () => {} })
    ctx.provide('sessions', { list: async () => [], get: () => undefined })
    ctx.provide('workspaceRegistry', { list: () => [], get: () => undefined, resolveByPath: async () => undefined })
    ctx.provide('agentDefaultModel', { currentSelection: () => undefined })
    ctx.provide('agentPresets', { defaultId: 'standard' })
    ctx.provide('permissionPresets', { names: ['read-only'], defaultPreset: 'read-only', optionOf: (v: string) => ({ value: v }), set() {} })
    ctx.provide('tools', { register: () => () => {} })
    ctx.provide('connection', { rpc: { handle: () => async () => {} } })
    ctx.provide('webServer', { register: () => () => {} })
    ctx.provide('llm', {})
  }

  // 1. 有 settings 服务时调用 settings.configure({ auto: false }, fiber)
  const ctxWithSettings = new Context() as any
  const configureCalls: Array<{ policy: unknown; owner: unknown }> = []
  let disposedPolicy = false
  provideBaseServices(ctxWithSettings)
  ctxWithSettings.provide('settings', {
    configure(policy: unknown, owner: unknown) {
      configureCalls.push({ policy, owner })
      return () => { disposedPolicy = true }
    },
  })
  const fiber1 = ctxWithSettings.plugin({ inject: hostInject, apply: applyHost })
  await fiber1
  assert.equal(configureCalls.length, 1, '必须调用一次 settings.configure')
  assert.deepEqual(configureCalls[0]!.policy, { auto: false })
  assert.equal(configureCalls[0]!.owner, fiber1.ctx.fiber)
  await ctxWithSettings.fiber.dispose()
  assert.equal(disposedPolicy, true, '卸载插件时清理 settings policy')

  // 2. 缺少 settings 时仍能激活
  const ctxMinimal = new Context() as any
  provideBaseServices(ctxMinimal)
  await ctxMinimal.plugin({ inject: hostInject, apply: applyHost })
  await ctxMinimal.fiber.dispose()

  // 3. settings 缺少 configure 方法时不抛错，且异步 disposer 在卸载时被等待
  const ctxNoConfigure = new Context() as any
  provideBaseServices(ctxNoConfigure)
  ctxNoConfigure.provide('settings', {})
  await ctxNoConfigure.plugin({ inject: hostInject, apply: applyHost })
  await ctxNoConfigure.fiber.dispose()

  const ctxAsyncDispose = new Context() as any
  let asyncDisposed = false
  provideBaseServices(ctxAsyncDispose)
  ctxAsyncDispose.provide('settings', {
    configure() {
      return async () => {
        await new Promise((resolve) => setTimeout(resolve, 10))
        asyncDisposed = true
      }
    },
  })
  await ctxAsyncDispose.plugin({ inject: hostInject, apply: applyHost })
  await ctxAsyncDispose.fiber.dispose()
  assert.equal(asyncDisposed, true, '卸载插件时必须等待异步 policy disposer 完成')
})

test('真实 Cordis Context 中 configForms 延迟挂载、写入同步与卸载恢复', async () => {
  const rootCtx = new Context() as any
  rootCtx.provide('locale', { bind: () => (key: string) => key })
  rootCtx.provide('slots', {
    inject: () => () => {},
    register: () => () => {},
  })

  const observedLocations: string[] = []
  const observedTaskTree: boolean[] = []
  const ctrl = setupSidebarEntry(rootCtx, {
    renderPanel: () => createElement('div'),
    ns: 'dsh-automation',
    onLocationChange: (loc) => observedLocations.push(loc),
    onTaskTreeSessionsChange: (enabled) => observedTaskTree.push(enabled),
  })

  // 未提供 configForms 时处于默认值但不可写
  assert.equal(ctrl.getLocation(), 'both')
  assert.equal(ctrl.isHideOfficialScheduleEnabled(), true)
  assert.equal(ctrl.isTaskTreeSessionsEnabled(), false)
  await assert.rejects(() => ctrl.setLocation('settings'), '未提供 configForms 时写操作应拒绝')
  await assert.rejects(() => ctrl.setHideOfficialSchedule(false))
  await assert.rejects(() => ctrl.setTaskTreeSessions(true))

  // 延迟 provide configForms 后自动同步三项值
  const mock = createMockConfigForm({
    entryLocation: 'sidebar',
    hideOfficialSchedule: false,
    taskTreeSessions: true,
  })
  const disposeForms = rootCtx.provide('configForms', mock.forms)
  await new Promise(resolve => setTimeout(resolve, 20))

  assert.equal(ctrl.getLocation(), 'sidebar')
  assert.equal(ctrl.isHideOfficialScheduleEnabled(), false)
  assert.equal(ctrl.isTaskTreeSessionsEnabled(), true)
  assert.deepEqual(observedLocations, ['sidebar'])
  assert.deepEqual(observedTaskTree, [true])

  // 写入通过 configForms.set 落盘
  await ctrl.setLocation('settings')
  await ctrl.setHideOfficialSchedule(true)
  await ctrl.setTaskTreeSessions(false)
  assert.deepEqual(mock.form.setCalls, [
    { field: 'entryLocation', value: 'settings' },
    { field: 'hideOfficialSchedule', value: true },
    { field: 'taskTreeSessions', value: false },
  ])
  assert.equal(ctrl.getLocation(), 'settings')
  assert.equal(ctrl.isHideOfficialScheduleEnabled(), true)
  assert.equal(ctrl.isTaskTreeSessionsEnabled(), false)

  // 卸载 configForms 后恢复不可写
  disposeForms()
  await new Promise(resolve => setTimeout(resolve, 20))
  await assert.rejects(() => ctrl.setLocation('both'), '卸载 configForms 后写操作必须拒绝')

  ctrl.destroy()
  await rootCtx.fiber.dispose()
})
