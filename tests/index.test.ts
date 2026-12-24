import assert from 'node:assert/strict'
import test from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import {
  apply,
  humanApprovalReason,
  inject,
  needsHumanApproval,
  sessionApprovalPolicy,
} from '../src/index.ts'
import { AUTOMATION_PROMPT_NAME, AUTOMATION_PROMPT_TEXT } from '../src/prompt.ts'

const { Context: CordisContext, Service: CordisService } = await import('@deepseek-ai/cordis') as unknown as {
  Context: new () => Context & {
    provide(name: string, value: unknown): void
    extend(meta?: Record<string, unknown>): Context & { provide(name: string, value: unknown): void }
    plugin(plugin: unknown): Promise<unknown>
    emit(name: string, ...args: unknown[]): void
    readonly fiber: { dispose(): Promise<void> }
  }
  Service: abstract new (ctx: Context, name: string, immediate?: boolean) => { ctx: Context & { scope?: string } }
}

test('Full access 的 never 策略不强制 ask，避免静默拒绝', () => {
  const signal = new AbortController().signal
  assert.equal(needsHumanApproval({ name: 'automation_create', signal }, true, 'never'), false)
  assert.equal(needsHumanApproval({ name: 'automation_delete', signal }, true, 'never'), false)
  assert.equal(needsHumanApproval({ name: 'automation_run_now', signal }, true), false)
})

test('Read Only / Workspace Write 的 ask 策略会走官方授权', () => {
  const signal = new AbortController().signal
  assert.equal(needsHumanApproval({ name: 'automation_create', signal }, true, 'ask'), true)
  assert.equal(needsHumanApproval({ name: 'automation_delete', signal }, true, 'ask'), true)
  assert.equal(needsHumanApproval({ name: 'automation_run_now', signal }, true, 'ask'), true)
  assert.equal(needsHumanApproval({
    name: 'automation_update',
    arguments: { id: 'automation-1', status: 'paused' },
    signal,
  }, true, 'ask'), false)
  assert.equal(needsHumanApproval({
    name: 'automation_update',
    arguments: { id: 'automation-1', name: '新名称' },
    signal,
  }, true, 'ask'), true)
  assert.equal(needsHumanApproval({ name: 'automation_list', signal }, true, 'ask'), false)
  assert.match(humanApprovalReason('automation_delete'), /永久删除/)
})

test('会话策略优先读 override，否则回退配置默认值', () => {
  assert.equal(sessionApprovalPolicy({
    overrideOf: () => 'never',
    config: { policy: 'ask' },
  }, {}), 'never')
  assert.equal(sessionApprovalPolicy({
    overrideOf: () => undefined,
    config: { policy: 'ask' },
  }, {}), 'ask')
  assert.equal(sessionApprovalPolicy(undefined, {}), undefined)
})

function memoryTable() {
  const map = new Map<string, any>()
  return {
    get: (key: string) => map.get(key),
    entries: () => map.entries(),
    keys: () => map.keys(),
    get size() { return map.size },
    async put(key: string, value: any) { map.set(key, value) },
    async delete(key: string) { return map.delete(key) },
    async update(key: string, transform: (v: any) => any) {
      const next = transform(map.get(key))
      map.set(key, next)
      return next
    },
  }
}

function makeFakeAgent(
  ctx: InstanceType<typeof CordisContext>,
  id: string,
  toolsByAgent: Map<string, string[]>,
  opts: {
    readonly origin?: string
    readonly delegationDepth?: number
    readonly subagentDepth?: number
  } = {},
) {
  const registered: string[] = []
  toolsByAgent.set(id, registered)
  const agentCtx = ctx.extend({ scope: id })
  return {
    registered,
    agent: {
      id,
      ctx: agentCtx,
      options: opts.subagentDepth === undefined ? {} : { subagentDepth: opts.subagentDepth },
      session: {
        id,
        header: {
          ...(opts.origin === undefined ? {} : { origin: opts.origin }),
          ...(opts.delegationDepth === undefined ? {} : { delegationDepth: opts.delegationDepth }),
        },
        snapshotEvents: () => [],
      },
    },
  }
}

async function setupApplyHarness(
  t: test.TestContext,
  options: {
    readonly agentsService: (ctx: InstanceType<typeof CordisContext>, toolsByAgent: Map<string, string[]>) => Record<string, unknown>
    readonly subagentsService?: (ctx: InstanceType<typeof CordisContext>) => Record<string, unknown>
    readonly toolsExtras?: {
      readonly get?: (name: string, scope?: unknown, toolSet?: unknown) => unknown
      readonly getRegistration?: (name: string, scope?: unknown) => unknown
      readonly registered?: (name: string, scope?: unknown) => unknown
    }
    readonly onSection?: (section: { name: string; order: number; text: unknown }) => void
  },
) {
  const ctx = new CordisContext()
  const toolsByAgent = new Map<string, string[]>()
  const promptSections: Array<{ name: string; order: number; text: unknown }> = []
  t.after(async () => {
    await ctx.fiber.dispose()
  })
  const tables = new Map([
    ['definitions', memoryTable()],
    ['runs', memoryTable()],
  ])
  class FakeToolsService extends CordisService {
    constructor(rootCtx: Context) {
      super(rootCtx, 'tools', true)
    }
    register(definition: { readonly name: string }) {
      const scopeId = this.ctx.scope ?? '<root>'
      const list = toolsByAgent.get(scopeId) ?? []
      toolsByAgent.set(scopeId, list)
      list.push(definition.name)
      return () => {
        const index = list.indexOf(definition.name)
        if (index >= 0) list.splice(index, 1)
      }
    }
  }
  if (options.toolsExtras?.get !== undefined) {
    Object.defineProperty(FakeToolsService.prototype, 'get', {
      value(...args: unknown[]) {
        return (options.toolsExtras!.get as (...innerArgs: unknown[]) => unknown)(...args)
      },
      configurable: true,
    })
  }
  if (options.toolsExtras?.getRegistration !== undefined) {
    Object.defineProperty(FakeToolsService.prototype, 'getRegistration', {
      value(name: string, scope?: unknown) {
        return options.toolsExtras!.getRegistration!(name, scope)
      },
      configurable: true,
    })
  }
  if (options.toolsExtras?.registered !== undefined) {
    Object.defineProperty(FakeToolsService.prototype, 'registered', {
      value(name: string, scope?: unknown) {
        return options.toolsExtras!.registered!(name, scope)
      },
      configurable: true,
    })
  }
  await ctx.plugin(FakeToolsService)
  if (options.onSection !== undefined) {
    ctx.provide('systemPrompt', {
      section(input: { name: string; order: number; text: unknown }) {
        promptSections.push(input)
        options.onSection?.(input)
        return () => {}
      },
    })
  }
  ctx.provide('storageDomain', {
    async open() {
      return {
        name: 'dsh_automation',
        table: (name: string) => tables.get(name),
        async close() {},
      }
    },
  })
  ctx.provide('agents', options.agentsService(ctx, toolsByAgent))
  ctx.provide('sessions', { list: async () => [], get: () => undefined })
  ctx.provide('workspaceRegistry', { list: () => [], get: () => undefined, resolveByPath: async () => undefined })
  ctx.provide('agentDefaultModel', { currentSelection: () => undefined })
  ctx.provide('agentPresets', { defaultId: 'standard' })
  ctx.provide('permissionPresets', {
    names: ['read-only', 'workspace-write'],
    defaultPreset: 'workspace-write',
    optionOf: (value: string) => ({ value, name: value }),
    set() {},
  })
  ctx.provide('connection', { rpc: { handle: () => async () => {} } })
  ctx.provide('webServer', { register: () => () => {} })
  ctx.provide('llm', {})
  if (options.subagentsService !== undefined) {
    ctx.provide('subagents', options.subagentsService(ctx))
  }
  await ctx.plugin({
    inject,
    apply: (pluginCtx: Context) => apply(pluginCtx, {
      runTimeoutMinutes: 60,
      misfireGraceMinutes: 15,
      historyLimit: 200,
    }),
  })
  return { ctx, toolsByAgent, promptSections }
}

test('0.2.2-rc.2 缺失 ctx.agents.roots() 时仍能启动，仅向根会话注册管理工具并保留可选 subagents 兜底', async (t) => {
  assert.equal(inject.includes('subagents'), false, 'subagents 不得写入必需 inject')
  assert.equal(inject.includes('webServer'), true, 'registerAutomationRpc 依赖 connection.rpc.handle() 注册路由，必须声明 webServer 注入')
  const live = new Map<string, any>()
  let createdRoot!: ReturnType<typeof makeFakeAgent>
  let createdSubOrigin!: ReturnType<typeof makeFakeAgent>
  let createdSideOrigin!: ReturnType<typeof makeFakeAgent>
  let createdSubUnauthorized!: ReturnType<typeof makeFakeAgent>
  let rootAtStartup!: ReturnType<typeof makeFakeAgent>
  let forkedRootAtStartup!: ReturnType<typeof makeFakeAgent>
  let subOriginAtStartup!: ReturnType<typeof makeFakeAgent>
  let sideOriginAtStartup!: ReturnType<typeof makeFakeAgent>
  let subDepthAtStartup!: ReturnType<typeof makeFakeAgent>
  let subOptDepthAtStartup!: ReturnType<typeof makeFakeAgent>
  let subResidentAtStartup!: ReturnType<typeof makeFakeAgent>
  let ownedAutomationAtStartup!: ReturnType<typeof makeFakeAgent>

  const { ctx, toolsByAgent } = await setupApplyHarness(t, {
    agentsService(rootCtx, toolsMap) {
      rootAtStartup = makeFakeAgent(rootCtx, 'root-startup', toolsMap, { delegationDepth: 0 })
      forkedRootAtStartup = makeFakeAgent(rootCtx, 'fork-root', toolsMap, { delegationDepth: 0 })
      subOriginAtStartup = makeFakeAgent(rootCtx, 'sub-origin', toolsMap, { origin: 'subagent', delegationDepth: 1 })
      sideOriginAtStartup = makeFakeAgent(rootCtx, 'side-origin', toolsMap, { origin: 'side' })
      subDepthAtStartup = makeFakeAgent(rootCtx, 'sub-depth', toolsMap, { delegationDepth: 1 })
      subOptDepthAtStartup = makeFakeAgent(rootCtx, 'sub-opt-depth', toolsMap, { subagentDepth: 2 })
      subResidentAtStartup = makeFakeAgent(rootCtx, 'sub-resident', toolsMap)
      ownedAutomationAtStartup = makeFakeAgent(rootCtx, 'dsh-automation-session-run-1', toolsMap)
      for (const item of [
        rootAtStartup,
        forkedRootAtStartup,
        subOriginAtStartup,
        sideOriginAtStartup,
        subDepthAtStartup,
        subOptDepthAtStartup,
        subResidentAtStartup,
        ownedAutomationAtStartup,
      ]) {
        live.set(item.agent.id, item.agent)
      }
      return {
        get: (id: string) => live.get(id),
        list: () => [...live.values()],
      }
    },
    subagentsService() {
      return {
        marker: 'bound-subagents',
        rootOf(this: { marker?: string }, caller: any) {
          assert.equal(this?.marker, 'bound-subagents', '调用 rootOf 必须保留 service 的 this 上下文')
          if (caller.id === 'sub-resident') return rootAtStartup.agent
          if (caller.id === 'sub-unauthorized') {
            throw Object.assign(new Error('agent has no active runtime owner'), { code: 'UNAUTHORIZED' })
          }
          return caller
        },
      }
    },
  })

  assert.equal(rootAtStartup.registered.length, 6)
  assert.equal(forkedRootAtStartup.registered.length, 6)
  assert.equal(subOriginAtStartup.registered.length, 0)
  assert.equal(sideOriginAtStartup.registered.length, 0)
  assert.equal(subDepthAtStartup.registered.length, 0)
  assert.equal(subOptDepthAtStartup.registered.length, 0)
  assert.equal(subResidentAtStartup.registered.length, 0)
  assert.equal(ownedAutomationAtStartup.registered.length, 0)

  createdRoot = makeFakeAgent(ctx, 'root-created', toolsByAgent)
  createdSubOrigin = makeFakeAgent(ctx, 'sub-created', toolsByAgent, { origin: 'subagent', delegationDepth: 1 })
  createdSideOrigin = makeFakeAgent(ctx, 'side-created', toolsByAgent, { origin: 'side' })
  createdSubUnauthorized = makeFakeAgent(ctx, 'sub-unauthorized', toolsByAgent)
  for (const item of [createdRoot, createdSubOrigin, createdSideOrigin, createdSubUnauthorized]) {
    live.set(item.agent.id, item.agent)
    ctx.emit('agent/created', { agent: item.agent })
  }

  assert.equal(createdRoot.registered.length, 6)
  assert.equal(createdSubOrigin.registered.length, 0)
  assert.equal(createdSideOrigin.registered.length, 0)
  assert.equal(createdSubUnauthorized.registered.length, 0)
})

test('0.3.0-alpha.1 回溯重开会话（origin: rewind）按普通根会话挂载管理工具', async (t) => {
  // `rewind` 是 DSH 0.3.0 才引入的 SessionOrigin 值：宿主在撤回消息后新建替代会话时写入，
  // 语义上仍是普通主会话，必须与无来源的根会话一样拿到定时任务管理工具。
  // 该枚举不在 0.2.x 校验器内，所以用假宿主夹具覆盖，避免把 0.3.0 语义挂到旧宿主用例名下。
  const live = new Map<string, any>()
  let rootPlain!: ReturnType<typeof makeFakeAgent>
  let rootRewind!: ReturnType<typeof makeFakeAgent>
  let childSubagent!: ReturnType<typeof makeFakeAgent>
  let childSide!: ReturnType<typeof makeFakeAgent>
  let childUnknownOrigin!: ReturnType<typeof makeFakeAgent>

  const { ctx, toolsByAgent } = await setupApplyHarness(t, {
    agentsService(rootCtx, toolsMap) {
      rootPlain = makeFakeAgent(rootCtx, 'root-plain', toolsMap)
      rootRewind = makeFakeAgent(rootCtx, 'root-rewind', toolsMap, { origin: 'rewind' })
      childSubagent = makeFakeAgent(rootCtx, 'child-subagent', toolsMap, { origin: 'subagent', delegationDepth: 1 })
      childSide = makeFakeAgent(rootCtx, 'child-side', toolsMap, { origin: 'side' })
      childUnknownOrigin = makeFakeAgent(rootCtx, 'child-background', toolsMap, { origin: 'background' })
      for (const item of [rootPlain, rootRewind, childSubagent, childSide, childUnknownOrigin]) {
        live.set(item.agent.id, item.agent)
      }
      return {
        get: (id: string) => live.get(id),
        list: () => [...live.values()],
      }
    },
  })

  assert.equal(rootPlain.registered.length, 6)
  assert.equal(rootRewind.registered.length, 6, '回溯重开会话必须与普通根会话一样挂载管理工具')
  assert.equal(childSubagent.registered.length, 0)
  assert.equal(childSide.registered.length, 0)
  assert.equal(childUnknownOrigin.registered.length, 0, '未知来源不能被当成根会话放行')

  // 运行中新建的回溯重开会话同样要挂上，不能只在启动枚举时生效。
  const createdRewind = makeFakeAgent(ctx, 'created-rewind', toolsByAgent, { origin: 'rewind' })
  live.set(createdRewind.agent.id, createdRewind.agent)
  ctx.emit('agent/created', { agent: createdRewind.agent })
  assert.equal(createdRewind.registered.length, 6)
})

test('0.2.2-rc.2 无 subagents 服务时仍可启动并按会话字段区分根会话与子代理', async (t) => {
  const live = new Map<string, any>()
  let rootAtStartup!: ReturnType<typeof makeFakeAgent>
  let subAtStartup!: ReturnType<typeof makeFakeAgent>
  const { ctx, toolsByAgent } = await setupApplyHarness(t, {
    agentsService(rootCtx, toolsMap) {
      rootAtStartup = makeFakeAgent(rootCtx, 'root-no-subagents', toolsMap)
      subAtStartup = makeFakeAgent(rootCtx, 'sub-no-subagents', toolsMap, { origin: 'subagent', delegationDepth: 1 })
      live.set(rootAtStartup.agent.id, rootAtStartup.agent)
      live.set(subAtStartup.agent.id, subAtStartup.agent)
      return {
        get: (id: string) => live.get(id),
        list: () => [...live.values()],
      }
    },
  })
  assert.equal(rootAtStartup.registered.length, 6)
  assert.equal(subAtStartup.registered.length, 0)
  const createdSub = makeFakeAgent(ctx, 'sub-created-no-svc', toolsByAgent, { subagentDepth: 1 })
  live.set(createdSub.agent.id, createdSub.agent)
  ctx.emit('agent/created', { agent: createdSub.agent })
  assert.equal(createdSub.registered.length, 0)
})

test('0.2.2-rc.1 提供 ctx.agents.roots() 时沿用 roots() 判据', async (t) => {
  const rootsSet = new Set<any>()
  const live = new Map<string, any>()
  let rootAgent!: ReturnType<typeof makeFakeAgent>
  let legacyChild!: ReturnType<typeof makeFakeAgent>
  const { ctx, toolsByAgent } = await setupApplyHarness(t, {
    agentsService(rootCtx, toolsMap) {
      rootAgent = makeFakeAgent(rootCtx, 'legacy-root', toolsMap)
      legacyChild = makeFakeAgent(rootCtx, 'legacy-child', toolsMap)
      rootsSet.add(rootAgent.agent)
      live.set(rootAgent.agent.id, rootAgent.agent)
      live.set(legacyChild.agent.id, legacyChild.agent)
      return {
        get: (id: string) => live.get(id),
        list: () => [...live.values()],
        roots: () => [...rootsSet],
      }
    },
  })
  assert.equal(rootAgent.registered.length, 6)
  assert.equal(legacyChild.registered.length, 0)
  const createdLegacyChild = makeFakeAgent(ctx, 'legacy-child-created', toolsByAgent)
  live.set(createdLegacyChild.agent.id, createdLegacyChild.agent)
  ctx.emit('agent/created', { agent: createdLegacyChild.agent })
  assert.equal(createdLegacyChild.registered.length, 0)
})

function renderCapturedSection(
  section: { readonly name: string; readonly text: unknown },
  assembleContext: unknown,
): string {
  assert.equal(section.name, AUTOMATION_PROMPT_NAME)
  return typeof section.text === 'function'
    ? String((section.text as (ctx: unknown) => unknown)(assembleContext))
    : String(section.text)
}

test('systemPrompt.section 在 chat 受限预设与非根会话隐藏，仅在 automation_create 实际可用或 PTC 根会话可见', async (t: test.TestContext) => {
  const live = new Map<string, any>()
  let rootAgent!: ReturnType<typeof makeFakeAgent>
  let subAgent!: ReturnType<typeof makeFakeAgent>
  let restrictedMode = false
  let ptcMode = false
  let registeredCalls = 0
  let toolsError: Error | undefined
  let registeredError: Error | undefined

  const { promptSections } = await setupApplyHarness(t, {
    agentsService(rootCtx, toolsMap) {
      rootAgent = makeFakeAgent(rootCtx, 'prompt-root', toolsMap)
      subAgent = makeFakeAgent(rootCtx, 'prompt-sub', toolsMap, { origin: 'subagent', delegationDepth: 1 })
      live.set(rootAgent.agent.id, rootAgent.agent)
      live.set(subAgent.agent.id, subAgent.agent)
      return {
        get: (id: string) => live.get(id),
        list: () => [...live.values()],
      }
    },
    toolsExtras: {
      get(name: string, scope?: any) {
        if (toolsError !== undefined) throw toolsError
        const scopeId = scope?.id ?? scope
        if (ptcMode) {
          return name === 'run_code' ? { name: 'run_code' } : undefined
        }
        if (restrictedMode) {
          return name === 'web_search' ? { name: 'web_search' } : undefined
        }
        return scopeId === rootAgent.agent.id && name === 'automation_create'
          ? { name: 'automation_create' }
          : undefined
      },
      registered(name: string, scope?: any) {
        registeredCalls += 1
        if (registeredError !== undefined) throw registeredError
        const scopeId = scope?.id ?? scope
        return scopeId === rootAgent.agent.id && name === 'automation_create'
          ? { name: 'automation_create' }
          : undefined
      },
    },
    onSection: () => {},
  })

  assert.equal(promptSections.length, 1)
  const section = promptSections[0]!

  // 1. toolStep.declarations 含 automation_create -> 可见
  assert.equal(
    renderCapturedSection(section, {
      scope: rootAgent.agent,
      toolStep: { declarations: [{ name: 'automation_create' }] },
    }),
    AUTOMATION_PROMPT_TEXT,
  )

  // 2. Native 允许的根会话（无 toolStep 时走 tools.get）-> 可见
  assert.equal(renderCapturedSection(section, { scope: rootAgent.agent }), AUTOMATION_PROMPT_TEXT)

  // 3. chat 受限预设：toolStep.declarations 不含 automation_create 且不含 run_code -> 隐藏，不得触发 registered
  registeredCalls = 0
  assert.equal(
    renderCapturedSection(section, {
      scope: rootAgent.agent,
      toolStep: { declarations: [{ name: 'web_search' }, { name: 'web_fetch' }] },
    }),
    '',
  )
  assert.equal(registeredCalls, 0)

  // 4. chat 受限预设：无 toolStep 时 tools.get 均返回 undefined，即使 registered 存在也不得回退显示
  restrictedMode = true
  registeredCalls = 0
  assert.equal(renderCapturedSection(section, { scope: rootAgent.agent }), '')
  assert.equal(registeredCalls, 0)
  restrictedMode = false

  // 5. PTC 模式（toolStep.declarations 含 run_code）：根会话已挂载 -> 可见；子代理未挂载 -> 隐藏
  ptcMode = true
  assert.equal(
    renderCapturedSection(section, {
      scope: rootAgent.agent,
      toolStep: { declarations: [{ name: 'run_code' }] },
    }),
    AUTOMATION_PROMPT_TEXT,
  )
  assert.equal(
    renderCapturedSection(section, {
      scope: subAgent.agent,
      toolStep: { declarations: [{ name: 'run_code' }] },
    }),
    '',
  )
  // PTC 下 tools.registered 抛非预期错误 -> 记录告警并 fail-closed 隐藏
  registeredError = new Error('boom-registered')
  assert.equal(
    renderCapturedSection(section, {
      scope: rootAgent.agent,
      toolStep: { declarations: [{ name: 'run_code' }] },
    }),
    '',
  )
  registeredError = undefined
  ptcMode = false

  // 6. tools.get 抛出 ToolRegistryUnavailableError（name 或 code）时才回退 tools.registered
  toolsError = Object.assign(new Error('no root'), { name: 'ToolRegistryUnavailableError' })
  assert.equal(renderCapturedSection(section, { scope: rootAgent.agent }), AUTOMATION_PROMPT_TEXT)
  assert.equal(renderCapturedSection(section, { scope: subAgent.agent }), '')

  toolsError = Object.assign(new Error('no root'), { code: 'TOOL_REGISTRY_UNAVAILABLE' })
  assert.equal(renderCapturedSection(section, { scope: rootAgent.agent }), AUTOMATION_PROMPT_TEXT)

  // 7. tools.get 抛出其他非预期错误 -> 记录告警并 fail-closed 隐藏，不回退 registered
  registeredCalls = 0
  toolsError = new Error('unexpected tools error')
  assert.equal(renderCapturedSection(section, { scope: rootAgent.agent }), '')
  assert.equal(registeredCalls, 0)
  toolsError = undefined
})

test('systemPrompt.section 在极简测试替身缺失 tools.get 与 tools.registered 时保持可见', async (t: test.TestContext) => {
  let rootAgent!: ReturnType<typeof makeFakeAgent>
  const { promptSections } = await setupApplyHarness(t, {
    agentsService(rootCtx, toolsMap) {
      rootAgent = makeFakeAgent(rootCtx, 'stub-root', toolsMap)
      return {
        get: (id: string) => (id === rootAgent.agent.id ? rootAgent.agent : undefined),
        list: () => [rootAgent.agent],
      }
    },
    onSection: () => {},
  })

  assert.equal(promptSections.length, 1)
  assert.equal(
    renderCapturedSection(promptSections[0]!, { scope: rootAgent.agent }),
    AUTOMATION_PROMPT_TEXT,
  )
})

test('systemPrompt.section 按 toolSet 是否定义切换 tools.get 参数并在读取 tools 服务抛错时 fail-closed', async (t: test.TestContext) => {
  const recordedCalls: unknown[][] = []
  let throwOnToolsLookup = false
  let rootAgent!: ReturnType<typeof makeFakeAgent>
  const { ctx, promptSections } = await setupApplyHarness(t, {
    agentsService(rootCtx, toolsMap) {
      rootAgent = makeFakeAgent(rootCtx, 'sig-root', toolsMap)
      return {
        get: (id: string) => (id === rootAgent.agent.id ? rootAgent.agent : undefined),
        list: () => [rootAgent.agent],
      }
    },
    toolsExtras: {
      get(...args: unknown[]) {
        recordedCalls.push(args)
        const [name, , toolSet] = args as [string, unknown, { allowAutomation?: boolean } | undefined]
        if (toolSet !== undefined) {
          return name === 'automation_create' && toolSet.allowAutomation === true ? { name } : undefined
        }
        return name === 'automation_create' ? { name } : undefined
      },
    },
    onSection: () => {},
  })

  assert.equal(promptSections.length, 1)
  const section = promptSections[0]!

  // 未传 toolSet 时仅传 2 个参数（兼容 0.3.x 宿主两参签名）
  assert.equal(renderCapturedSection(section, { scope: rootAgent.agent }), AUTOMATION_PROMPT_TEXT)
  assert.deepEqual(recordedCalls, [['automation_create', rootAgent.agent]])

  // 传入 toolSet 时透传第 3 个参数（兼容 0.2.2-rc.1/rc.5 宿主三参签名）
  recordedCalls.length = 0
  assert.equal(
    renderCapturedSection(section, { scope: rootAgent.agent, toolSet: { allowAutomation: true } }),
    AUTOMATION_PROMPT_TEXT,
  )
  assert.deepEqual(recordedCalls, [['automation_create', rootAgent.agent, { allowAutomation: true }]])

  recordedCalls.length = 0
  assert.equal(
    renderCapturedSection(section, { scope: rootAgent.agent, toolSet: { allowAutomation: false } }),
    '',
  )
  assert.deepEqual(recordedCalls, [
    ['automation_create', rootAgent.agent, { allowAutomation: false }],
    ['run_code', rootAgent.agent, { allowAutomation: false }],
  ])

  // ctx.get('tools') 本身抛错时 fail-closed 隐藏且告警，不向调用方抛异常
  const originalGet = ctx.get.bind(ctx)
  const warnings: string[] = []
  const originalWarn = ctx.logger.warn.bind(ctx.logger)
  ctx.logger.warn = (message: string) => {
    warnings.push(message)
    originalWarn(message)
  }
  ;(ctx as { get: (name: string) => unknown }).get = (name: string) => {
    if (name === 'tools' && throwOnToolsLookup) throw new Error('tools service unavailable')
    return originalGet(name as never)
  }

  throwOnToolsLookup = true
  assert.equal(renderCapturedSection(section, { scope: rootAgent.agent }), '')
  assert.ok(warnings.some(line => line.includes('failed to read tools service')))
})

test('systemPrompt.section 在 0.4.0 下优先使用 tools.getRegistration，抛错时 fail-closed 不回退 registered', async (t: test.TestContext) => {
  let rootAgent!: ReturnType<typeof makeFakeAgent>
  let subAgent!: ReturnType<typeof makeFakeAgent>
  let getRegistrationCalls = 0
  let registeredCalls = 0
  let throwGetRegistration = false
  const { promptSections } = await setupApplyHarness(t, {
    agentsService(rootCtx, toolsMap) {
      rootAgent = makeFakeAgent(rootCtx, 'v4-root', toolsMap)
      subAgent = makeFakeAgent(rootCtx, 'v4-sub', toolsMap, { origin: 'subagent', delegationDepth: 1 })
      return {
        get: (id: string) => (id === rootAgent.agent.id ? rootAgent.agent : id === subAgent.agent.id ? subAgent.agent : undefined),
        list: () => [rootAgent.agent, subAgent.agent],
      }
    },
    toolsExtras: {
      get: (name: string) => (name === 'run_code' ? { name: 'run_code' } : undefined),
      getRegistration(name: string, scope?: any) {
        getRegistrationCalls += 1
        if (throwGetRegistration) throw new Error('boom-getRegistration')
        const scopeId = scope?.id ?? scope
        return scopeId === rootAgent.agent.id && name === 'automation_create'
          ? { name: 'automation_create' }
          : undefined
      },
      registered() {
        registeredCalls += 1
        return { name: 'automation_create' }
      },
    },
    onSection: () => {},
  })

  assert.equal(promptSections.length, 1)
  const section = promptSections[0]!

  assert.equal(renderCapturedSection(section, { scope: rootAgent.agent }), AUTOMATION_PROMPT_TEXT)
  assert.equal(renderCapturedSection(section, { scope: subAgent.agent }), '')
  assert.equal(getRegistrationCalls, 2)
  assert.equal(registeredCalls, 0)

  throwGetRegistration = true
  assert.equal(renderCapturedSection(section, { scope: rootAgent.agent }), '')
  assert.equal(registeredCalls, 0)
})