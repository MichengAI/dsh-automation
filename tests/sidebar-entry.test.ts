import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import {
  setupSidebarEntry,
  AutomationBundleConfigCard,
  AutomationBundleConfigCardWrapper,
  BUNDLE_KEY,
  SIDEBAR_PANEL_ID,
  SIDEBAR_PANEL_ORDER,
} from '../src/client/bundle-config.tsx'
import { AUTOMATION_SETTINGS_NAMESPACE } from '../src/plugin-settings.ts'
import { formatSchedule } from '../src/client/helpers.ts'
import { de, en, zh } from '../src/client/locales.ts'

function createMockConfigForms(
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
    listenerCount: () => listeners.size,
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
        const ok = await options.onSet(field, value)
        if (!ok) return false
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

test('客户端侧边栏入口、configForms 同步与 bundle.config 开关槽位生命周期', async () => {
  const slotRegistrations = new Map<string, { meta: any; component: any }>()
  const slotInjections = new Map<string, () => void>()
  let currentActivePanel: string | null = null

  const mock = createMockConfigForms()
  const mockCtx = {
    locale: {
      bind: (ns: string) => (key: string) => (ns === 'schedule.manager' && key === 'panel' ? 'Runtime Schedule Label' : key),
    },
    get: (name: string) => (name === 'configForms' ? mock.forms : undefined),
    slots: {
      register: (meta: any, component: any) => {
        slotRegistrations.set(meta.name, { meta, component })
        return () => {
          if (slotRegistrations.get(meta.name)?.meta === meta) {
            slotRegistrations.delete(meta.name)
          }
        }
      },
      inject: (name: string, handler: () => void) => {
        slotInjections.set(name, handler)
        return () => { slotInjections.delete(name) }
      },
    },
    inject: (names: string[], callback: (scoped: any) => void) => {
      if (names.includes('layout')) {
        callback({
          layout: {
            panelInfo: {
              getSnapshot: () => ({ activePanelId: currentActivePanel }),
            },
            selectPanel: (id: string | null) => {
              currentActivePanel = id
            },
          },
        })
      }
      if (names.includes('configForms')) {
        return callback({ configForms: mock.forms })
      }
    },
  } as any

  const mockWorkspaces = { create: (input: any) => ({ id: 'ws-mock-id', ...input }) }

  const controller = setupSidebarEntry(mockCtx, {
    renderPanel: (ownerProps: any) => createElement('div', { id: 'panel' }, JSON.stringify(ownerProps)),
    ns: 'dsh-automation',
    injectProps: () => ({
      createWorkspace: (input: any) => mockWorkspaces.create(input),
      pickDirectory: async () => 'D:/mock-dir',
      permissionT: (k: string) => 'perm:' + k,
      modelT: (k: string) => 'model:' + k,
    }),
  })

  // 1. 默认平替接管开启状态
  assert.equal(controller.isEnabled(), true)
  assert.equal(controller.isSupported(), false)
  assert.equal(slotRegistrations.has('main'), false)
  assert.equal(slotRegistrations.has('sidebar.panellist'), false)

  // 触发 sidebar.panellist 插槽注入事件
  const panellistHandler = slotInjections.get('sidebar.panellist')
  assert.ok(panellistHandler, '必须注入 sidebar.panellist')
  panellistHandler!()
  assert.equal(controller.isSupported(), true)
  assert.ok(slotRegistrations.has('main'), '平替接管：插槽支持后自动注册 main 槽位')
  assert.equal(slotRegistrations.get('main')?.meta.key, SIDEBAR_PANEL_ID)

  const mainMeta = slotRegistrations.get('main')!.meta
  assert.equal(typeof mainMeta.inject, 'function', 'main 必须包含 inject 函数')
  const injected = mainMeta.inject()
  assert.equal(typeof injected.createWorkspace, 'function', 'main 必须注入 createWorkspace')
  assert.equal(injected.createWorkspace({ name: 'demo' }).id, 'ws-mock-id')
  assert.equal(typeof injected.pickDirectory, 'function', 'main 必须注入 pickDirectory')
  assert.equal(typeof injected.permissionT, 'function', 'main 必须注入 permissionT')
  assert.equal(typeof injected.modelT, 'function', 'main 必须注入 modelT')

  assert.ok(slotRegistrations.has('sidebar.panellist'), '平替接管：插槽支持后自动注册 sidebar.panellist 槽位')
  assert.equal(slotRegistrations.get('sidebar.panellist')?.meta.id, SIDEBAR_PANEL_ID)
  assert.equal(slotRegistrations.get('sidebar.panellist')?.meta.order, SIDEBAR_PANEL_ORDER)

  // 2. 当前处于该面板时关闭侧边栏入口，验证触发 selectPanel(null) 并通过 form.set 写回
  currentActivePanel = SIDEBAR_PANEL_ID
  await controller.setEnabled(false)
  assert.equal(controller.isEnabled(), false)
  assert.equal(controller.getLocation(), 'settings')
  assert.deepEqual(mock.form.setCalls.at(-1), { field: 'entryLocation', value: 'settings' })
  assert.equal(slotRegistrations.has('main'), false, '关闭后注销 main')
  assert.equal(slotRegistrations.get('sidebar.panellist'), undefined, '关闭后注销 sidebar.panellist')
  assert.equal(currentActivePanel, null, '关闭面板时如果当前激活该面板，安全调用 selectPanel(null)')

  // 3. 再次开启侧边栏入口
  await controller.setEnabled(true)
  assert.equal(controller.isEnabled(), true)
  assert.equal(controller.getLocation(), 'both')
  assert.ok(slotRegistrations.has('main'), '重新开启后注册 main')
  assert.ok(slotRegistrations.has('sidebar.panellist'), '重新开启后注册 sidebar.panellist')

  // 4. 验证 plugins.bundle.config 插槽卡片
  const bundleHandler = slotInjections.get('plugins.bundle.config')
  assert.ok(bundleHandler, '必须注入 plugins.bundle.config')
  bundleHandler!()
  assert.ok(slotRegistrations.has('plugins.bundle.config'))
  const configEntry = slotRegistrations.get('plugins.bundle.config')!
  assert.equal(configEntry.meta.key, BUNDLE_KEY)
  assert.equal(configEntry.component({ view: 'summary' }), null, 'view 为 summary 时返回 null')

  controller.destroy()
  assert.equal(mock.form.listenerCount(), 0, 'destroy 必须释放 form 订阅')

  // 5. 验证屏蔽官方自动化入口的生命周期、样式标签清理及激活态重置
  const originalDocument = (globalThis as any).document
  let styleCreated = false
  let styleRemoved = false
  let styleContent = ''
  const mockStyleElement: any = {
    dataset: {},
    set textContent(val: string) {
      styleContent = val
    },
    get textContent() {
      return styleContent
    },
    remove: () => {
      styleRemoved = true
      styleCreated = false
    },
  }
  ;(globalThis as any).document = {
    querySelector: (selector: string) => {
      if (selector.includes('dsh-automation-hide-official-schedule')) {
        return styleCreated ? mockStyleElement : null
      }
      return null
    },
    createElement: (tag: string) => (tag === 'style' ? mockStyleElement : {}),
    head: {
      appendChild: (el: any) => {
        if (el === mockStyleElement) {
          styleCreated = true
          styleRemoved = false
        }
      },
    },
  }

  try {
    currentActivePanel = 'schedules'
    const officialMock = createMockConfigForms({ hideOfficialSchedule: true })
    const officialController = setupSidebarEntry({
      ...mockCtx,
      get: (name: string) => (name === 'configForms' ? officialMock.forms : undefined),
      inject: (names: string[], callback: (scoped: any) => void) => {
        if (names.includes('layout')) return mockCtx.inject(names, callback)
        if (names.includes('configForms')) return callback({ configForms: officialMock.forms })
      },
    }, {
      renderPanel: () => createElement('div'),
      ns: 'dsh-automation',
    })

    assert.equal(officialController.isHideOfficialScheduleEnabled(), true, '默认开启屏蔽官方自动化入口')
    assert.equal(styleCreated, true, '默认挂载隐藏样式标签')
    assert.ok(styleContent.includes('nav button[aria-label='), 'CSS 选择器精准限定在 nav 侧栏容器内')
    for (const label of [
      '自动化任务',
      'Automation tasks',
      '自動化タスク',
      'Tareas de automatización',
      "Tâches d'automatisation",
      'Automatisierungsaufgaben',
      'Задачи автоматизации',
      'Tarefas de automação',
    ]) {
      assert.ok(styleContent.includes(`nav button[aria-label="${label}"]`), `默认规则缺少宿主语言标签: ${label}`)
    }
    assert.ok(
      styleContent.includes('nav button[aria-label="Runtime Schedule Label"]'),
      '运行时标签必须通过宿主 schedule.manager 命名空间的 panel 词条读取',
    )
    assert.equal(currentActivePanel, null, '隐藏官方入口时自动将官方 schedules 面板重置切回默认会话')

    await officialController.setHideOfficialSchedule(false)
    assert.equal(officialController.isHideOfficialScheduleEnabled(), false, '成功关闭屏蔽')
    assert.equal(styleRemoved, true, '关闭屏蔽后样式标签被立即移除')

    await officialController.setHideOfficialSchedule(true)
    assert.equal(officialController.isHideOfficialScheduleEnabled(), true, '重新开启屏蔽')

    officialController.destroy()
    assert.equal(styleRemoved, true, '插件销毁/卸载时样式标签被自动清理复原')

    // 6. 验证 taskTreeSessions 与拒写回滚 / 只读门控 / 在途滞后快照防回弹
    let taskTreeCallbackValue: boolean | undefined = undefined
    let releaseDelayedSet!: () => void
    const refusedMock = createMockConfigForms(
      { entryLocation: 'both', hideOfficialSchedule: true, taskTreeSessions: false },
      {
        onSet: async (field) => {
          if (field === 'taskTreeSessions') return true
          if (field === 'hideOfficialSchedule') return false
          await new Promise<void>((resolve) => { releaseDelayedSet = resolve })
          return true
        },
      },
    )
    const guardedController = setupSidebarEntry({
      locale: mockCtx.locale,
      slots: mockCtx.slots,
      get: (name: string) => (name === 'configForms' ? refusedMock.forms : undefined),
    } as any, {
      renderPanel: () => createElement('div'),
      ns: 'dsh-automation',
      onTaskTreeSessionsChange: (enabled: boolean) => {
        taskTreeCallbackValue = enabled
      },
    })

    assert.equal(guardedController.isTaskTreeSessionsEnabled(), false, '默认在任务树隐藏定时会话')
    await guardedController.setTaskTreeSessions(true)
    assert.equal(guardedController.isTaskTreeSessionsEnabled(), true, '成功开启在任务树显示')
    assert.equal(taskTreeCallbackValue, true, 'onTaskTreeSessionsChange 回调收到通知')

    // 宿主拒写返回 false 时抛出并回滚到先前值
    await assert.rejects(() => guardedController.setHideOfficialSchedule(false), /rejected hideOfficialSchedule/)
    assert.equal(guardedController.isHideOfficialScheduleEnabled(), true, '拒写后必须回滚到 true')

    // 在途写期间收到滞后旧快照不得短暂打回乐观值
    const pendingLocation = guardedController.setLocation('sidebar')
    assert.equal(guardedController.getLocation(), 'sidebar')
    refusedMock.form.pushHostUpdate({
      status: 'ready',
      value: { entryLocation: 'both', hideOfficialSchedule: true, taskTreeSessions: true },
      base: {},
      user: {},
      revision: 1,
      writable: true,
    })
    assert.equal(guardedController.getLocation(), 'sidebar', '在途写期间滞后快照不得覆盖乐观态')
    releaseDelayedSet()
    await pendingLocation
    assert.equal(guardedController.getLocation(), 'sidebar')
    guardedController.destroy()

    // internal/service 晚到达与 forms.get 异常降级
    let lateForms: any = undefined
    const serviceListeners = new Set<(name: unknown) => void>()
    const lateController = setupSidebarEntry({
      locale: mockCtx.locale,
      slots: mockCtx.slots,
      get: (name: string) => (name === 'configForms' ? lateForms : undefined),
      on: (event: string, fn: (name: unknown) => void) => {
        if (event === 'internal/service') serviceListeners.add(fn)
        return () => { serviceListeners.delete(fn) }
      },
    } as any, {
      renderPanel: () => createElement('div'),
      ns: 'dsh-automation',
    })
    await assert.rejects(() => lateController.setLocation('settings'), /unavailable/)
    lateForms = createMockConfigForms({ entryLocation: 'settings', hideOfficialSchedule: false, taskTreeSessions: true }).forms
    for (const fn of serviceListeners) fn('configForms')
    assert.equal(lateController.getLocation(), 'settings')
    assert.equal(lateController.isHideOfficialScheduleEnabled(), false)
    assert.equal(lateController.isTaskTreeSessionsEnabled(), true)
    lateController.destroy()
    assert.equal(serviceListeners.size, 0, 'destroy 时必须移除 internal/service 监听')

    const readonlyMock = createMockConfigForms({}, { writable: false })
    const readonlyController = setupSidebarEntry({
      locale: mockCtx.locale,
      slots: mockCtx.slots,
      get: (name: string) => (name === 'configForms' ? readonlyMock.forms : undefined),
    } as any, {
      renderPanel: () => createElement('div'),
      ns: 'dsh-automation',
    })
    await assert.rejects(() => readonlyController.setLocation('settings'), /read-only/)
    readonlyController.destroy()
  } finally {
    if (originalDocument === undefined) {
      delete (globalThis as any).document
    } else {
      (globalThis as any).document = originalDocument
    }
  }
})

test('设置卡片仅渲染 2 个 Switch 与 1 个 SegmentedControl，共 3 行，并支持错误提示显示', () => {
  const card = AutomationBundleConfigCard({
    t: (k: string) => k,
    errorMessage: 'loc error',
    officialScheduleErrorMessage: 'official error',
    taskTreeSessionsErrorMessage: 'tree error',
    onLocationChange: () => {},
    onToggleHideOfficialSchedule: () => {},
    onToggleTaskTreeSessions: () => {},
  })

  // card 为 React.Fragment，包含 rows 数组
  const rows = card.props.children as Array<{ props?: { children?: any[] } }>
  assert.equal(rows.length, 3, '卡片必须严格包含 3 行配置')

  const controlRow0 = rows[0]?.props?.children?.[1]
  const switchRow1 = rows[1]?.props?.children?.[1]
  const switchRow2 = rows[2]?.props?.children?.[1]

  assert.equal(controlRow0?.type?.name, 'SegmentedControl', '首行必须是 SegmentedControl 位置选择器')
  assert.equal(switchRow1?.type?.name, 'Switch', '第 2 行必须是 Switch 原生开关')
  assert.equal(switchRow2?.type?.name, 'Switch', '第 3 行必须是 Switch 原生开关')

  const alerts = rows.map(r => r?.props?.children?.[0]?.props?.children?.[2])
  assert.equal(alerts[0]?.props?.role, 'alert')
  assert.equal(alerts[0]?.props?.children, 'loc error')
  assert.equal(alerts[1]?.props?.children, 'official error')
  assert.equal(alerts[2]?.props?.children, 'tree error')
  assert.equal(typeof AutomationBundleConfigCardWrapper, 'function')
})

test('周几排程在不同语言下的分隔符测试（西文逗号空格 vs 中日文顿号）', () => {
  const schedule = {
    kind: 'weekly' as const,
    weekdays: [1, 3, 5] as const,
    time: '09:00',
  }

  const createT = (dict: Record<string, string>) => (k: string, params?: Record<string, string | number>) => {
    let text = dict[k] ?? k
    if (params) {
      for (const [pKey, pVal] of Object.entries(params)) {
        text = text.replace(new RegExp(`\\{${pKey}\\}`, 'g'), String(pVal))
      }
    }
    return text
  }

  // 中文：周一、周三、周五 · 09:00
  const zhText = formatSchedule(schedule, createT(zh as any) as any)
  assert.equal(zhText, '周一、周三、周五 · 09:00')

  // 英文：Mon, Wed, Fri · 09:00
  const enText = formatSchedule(schedule, createT(en as any) as any)
  assert.equal(enText, 'Mon, Wed, Fri · 09:00')

  // 德文：Mo, Mi, Fr · 09:00
  const deText = formatSchedule(schedule, createT(de as any) as any)
  assert.equal(deText, 'Mo, Mi, Fr · 09:00')

  // 当宿主缺失词条回退裸键名时，必须安全回退为逗号空格，不得泄漏键名
  const fallbackText = formatSchedule(schedule, ((k: string, p?: any) => {
    if (k === 'schedule.weeklyAt') return `{days} · {time}`.replace('{days}', p?.days).replace('{time}', p?.time)
    if (k.startsWith('day.')) return `D${k.slice(4)}`
    return k // 裸键名回退
  }) as any)
  assert.equal(fallbackText, 'D1, D3, D5 · 09:00', '裸键名必须被过滤，回退为逗号空格')
})

test('applySideEffects 抛错时不泄漏 pending 计数且允许后续快照同步', async () => {
  const mock = createMockConfigForms({
    entryLocation: 'settings',
    hideOfficialSchedule: false,
    taskTreeSessions: false,
  })
  let shouldThrow = true
  const controller = setupSidebarEntry({
    locale: { bind: () => (k: string) => k, register: () => () => {} },
    slots: {
      inject: (name: string, handler: () => void) => {
        if (name === 'sidebar.panellist') handler()
        return () => {}
      },
      register: () => {
        if (shouldThrow) {
          shouldThrow = false
          throw new Error('slot register failure')
        }
        return () => {}
      },
    },
    get: (name: string) => (name === 'configForms' ? mock.forms : undefined),
    inject: (names: string[], callback: (scoped: any) => void) => {
      if (names.includes('configForms')) return callback({ configForms: mock.forms })
      return () => {}
    },
  } as any, {
    renderPanel: () => createElement('div'),
    ns: 'dsh-automation',
  })

  await assert.rejects(() => controller.setLocation('both'), /slot register failure/)
  assert.equal(controller.getLocation(), 'settings', '副作用抛错后必须回滚位置状态')
  assert.equal(mock.form.setCalls.length, 0, '副作用抛错后不应再触发 form.set')

  // 若 pending 计数未卡死，宿主后续推送的新快照仍应正常生效
  const currentSnap = mock.form.getSnapshot()
  mock.form.pushHostUpdate({
    ...currentSnap,
    revision: currentSnap.revision + 1,
    value: { ...currentSnap.value, entryLocation: 'sidebar' },
  })
  assert.equal(controller.getLocation(), 'sidebar', '后续快照更新必须正常同步')
  controller.destroy()
})
