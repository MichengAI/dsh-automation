/** 独立自动化的 Cordis Host 插件入口。 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import z from '@deepseek-ai/schemastery'
import { AUTOMATION_PROMPT_NAME, AUTOMATION_PROMPT_ORDER, AUTOMATION_PROMPT_TEXT } from './prompt.ts'
import { registerAutomationRpc } from './rpc.ts'
import { AutomationService } from './service.ts'
import { registerAutomationTools } from './tools.ts'
import {
  DEFAULT_ENTRY_LOCATION,
  DEFAULT_HIDE_OFFICIAL_SCHEDULE,
  DEFAULT_TASK_TREE_SESSIONS,
  ENTRY_LOCATIONS,
  type EntryLocation,
} from './plugin-settings.ts'

export const name = 'dsh-automation'
export const inject = [
  'storageDomain', 'agents', 'sessions', 'workspaceRegistry', 'agentDefaultModel',
  // registerAutomationRpc 通过 connection.rpc.handle() 注册路由：
  // 0.2.2-rc.x 会直接读取 owner.webServer（缺注入必抛），0.3.x/0.4.x 同样要求 webServer 就绪。
  'agentPresets', 'permissionPresets', 'tools', 'connection', 'llm', 'webServer',
]

export type VolatileConfigValue<T> = T | { get(): T }

export interface Config {
  readonly runTimeoutMinutes?: number
  readonly misfireGraceMinutes?: number
  readonly historyLimit?: number
  readonly entryLocation?: VolatileConfigValue<EntryLocation>
  readonly hideOfficialSchedule?: VolatileConfigValue<boolean>
  readonly taskTreeSessions?: VolatileConfigValue<boolean>
}

export const Config = z.object({
  runTimeoutMinutes: z.number().step(1).min(1).max(1_440).default(60),
  misfireGraceMinutes: z.number().step(1).min(0).max(10_080).default(15),
  historyLimit: z.number().step(1).min(1).max(5_000).default(200),
  entryLocation: z.union([...ENTRY_LOCATIONS]).default(DEFAULT_ENTRY_LOCATION).volatile(),
  hideOfficialSchedule: z.boolean().default(DEFAULT_HIDE_OFFICIAL_SCHEDULE).volatile(),
  taskTreeSessions: z.boolean().default(DEFAULT_TASK_TREE_SESSIONS).volatile(),
})

const MUTATING_TOOLS = new Set([
  'automation_create', 'automation_update', 'automation_run_now', 'automation_delete',
])

export type SessionApprovalPolicy = 'ask' | 'never'

export interface ApprovalPolicyReader {
  readonly config?: { readonly policy?: SessionApprovalPolicy }
  overrideOf?(session: unknown): SessionApprovalPolicy | undefined
}

/** 读取当前会话实际审批策略；自定义权限预设也以 Host 投影结果为准。 */
export function sessionApprovalPolicy(
  approval: ApprovalPolicyReader | undefined,
  session: unknown,
): SessionApprovalPolicy | undefined {
  const override = approval?.overrideOf?.(session)
  if (override === 'ask' || override === 'never') return override
  const fallback = approval?.config?.policy
  if (fallback === 'ask' || fallback === 'never') return fallback
  return undefined
}

/**
 * 只在实际 ask 策略下二次确认。never 策略再 ask，
 * 会被映射成 “the user rejected tool”，且不会弹窗。
 */
export function needsHumanApproval(
  exec: { readonly name: string; readonly arguments?: unknown; readonly signal: AbortSignal },
  isMountedAgent: boolean,
  policy?: SessionApprovalPolicy,
): boolean {
  if (!isMountedAgent || exec.signal.aborted || !MUTATING_TOOLS.has(exec.name)) return false
  if (policy !== 'ask') return false
  if (exec.name !== 'automation_update') return true
  const args = typeof exec.arguments === 'object' && exec.arguments !== null
    ? exec.arguments as Record<string, unknown>
    : {}
  return !(args.status === 'paused' && Object.keys(args).every(key => key === 'id' || key === 'status'))
}

export function humanApprovalReason(toolName: string): string {
  return toolName === 'automation_delete'
    ? '此操作会永久删除自动化定义。运行历史会保留，但计划无法自动恢复。'
    : '此操作会创建或扩大无人值守的未来工作。请核对任务说明、计划、工作区和权限边界。'
}

const AUTOMATION_VISIBILITY_TOOL = 'automation_create'

/** 提示词按轮组装时宿主传入的上下文子集，兼容 0.2.2 toolSet 与 0.3.0 toolStep。 */
export interface PromptAssembleContext {
  readonly scope?: unknown
  readonly agent?: unknown
  readonly toolSet?: unknown
  readonly toolStep?: { readonly declarations?: readonly { readonly name?: unknown }[] }
}

interface ToolsLookupService {
  get?(name: string, scope?: unknown, toolSet?: unknown): unknown
  getRegistration?(name: string, scope?: unknown): unknown
  registered?(name: string, scope?: unknown): unknown
}

function isRegistryUnavailableError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const record = error as { readonly name?: unknown; readonly code?: unknown }
  return record.name === 'ToolRegistryUnavailableError' || record.code === 'TOOL_REGISTRY_UNAVAILABLE'
}

// 0.4.0-alpha.1 起宿主移除 private tools.registered 并提供公开 tools.getRegistration；
// 优先使用 getRegistration，缺失时回退 0.3.0 rc 的 registered。任一方法抛错均 fail-closed 返回 false，
// 避免 getRegistration 抛错后越权二次回退。
function hasRegisteredAutomationTool(ctx: Context, tools: ToolsLookupService, scope: unknown): boolean {
  const lookup = typeof tools.getRegistration === 'function'
    ? tools.getRegistration
    : typeof tools.registered === 'function'
      ? tools.registered
      : undefined
  if (lookup === undefined) return false
  try {
    return lookup.call(tools, AUTOMATION_VISIBILITY_TOOL, scope) !== undefined
  } catch (error: unknown) {
    ctx.logger?.warn?.(`dsh-automation: failed to inspect registered tools for prompt visibility: ${String(error)}`)
    return false
  }
}

function readToolFromRuntime(tools: ToolsLookupService, name: string, scope: unknown, toolSet: unknown): unknown {
  return toolSet !== undefined ? tools.get!(name, scope, toolSet) : tools.get!(name, scope)
}

/**
 * 判断当前提示词组装上下文是否应显示自动化说明段落：
 * - 受限预设（如 0.3.0-rc.3 chat preset）或未挂载会话不得暴露自动化指令；
 * - PTC 模式（仅 `run_code` 出现在模型工具表）核对当前作用域是否已注册 `automation_create`；
 * - 极简测试替身未提供 `toolStep.declarations` 与工具查询接口时保持可见。
 */
export function isAutomationPromptVisible(ctx: Context, assembleContext?: PromptAssembleContext): boolean {
  const declarations = assembleContext?.toolStep?.declarations
  if (Array.isArray(declarations)) {
    if (declarations.some(item => item?.name === AUTOMATION_VISIBILITY_TOOL)) return true
    if (!declarations.some(item => item?.name === 'run_code')) return false
  }

  let tools: ToolsLookupService | undefined
  try {
    tools = ctx.get('tools') as ToolsLookupService | undefined
  } catch (error: unknown) {
    ctx.logger?.warn?.(`dsh-automation: failed to read tools service for prompt visibility: ${String(error)}`)
    return false
  }

  const scope = assembleContext?.scope ?? assembleContext?.agent
  const hasGet = typeof tools?.get === 'function'
  const hasRegistered = typeof tools?.getRegistration === 'function' || typeof tools?.registered === 'function'

  if (!hasGet) {
    if (hasRegistered) return hasRegisteredAutomationTool(ctx, tools!, scope)
    return !Array.isArray(declarations)
  }

  try {
    const toolSet = assembleContext?.toolSet
    if (readToolFromRuntime(tools!, AUTOMATION_VISIBILITY_TOOL, scope, toolSet) !== undefined) {
      return true
    }
    if (readToolFromRuntime(tools!, 'run_code', scope, toolSet) !== undefined) {
      return hasRegisteredAutomationTool(ctx, tools!, scope)
    }
    return false
  } catch (error: unknown) {
    if (isRegistryUnavailableError(error)) {
      return hasRegisteredAutomationTool(ctx, tools!, scope)
    }
    ctx.logger?.warn?.(`dsh-automation: failed to query tools.get for prompt visibility: ${String(error)}`)
    return false
  }
}

/**
 * 枚举当前存活的候选 Agent。
 * DSH 0.2.2-rc.1 提供 ctx.agents.roots()；0.2.2-rc.2 起宿主移除 roots()，
 * 改由 ctx.agents.list() 枚举存活实例并交由 isRootAgent 过滤委派子代理。
 */
function listLiveAgents(ctx: Context): readonly any[] {
  const agents = ctx.agents as {
    roots?(): readonly any[]
    list?(): readonly any[]
  } | undefined
  if (typeof agents?.roots === 'function') return agents.roots()
  if (typeof agents?.list === 'function') return agents.list()
  return []
}

/**
 * 判断 Agent 是否为应挂载管理工具的顶层根会话。
 * 旧宿主沿用 ctx.agents.roots()；新宿主按会话 origin（放行普通会话及撤回重开 rewind 会话，
 * 拦截 subagent/side 等非根来源）、delegationDepth、运行选项 subagentDepth
 * 以及可选 subagents.rootOf() 共同拦截非根会话。
 */
export function isRootAgent(ctx: Context, agent: any): boolean {
  const agents = ctx.agents as { roots?(): readonly any[] } | undefined
  if (typeof agents?.roots === 'function') {
    return agents.roots().includes(agent)
  }
  const header = agent?.session?.header as {
    readonly origin?: unknown
    readonly delegationDepth?: unknown
  } | undefined
  // 真实宿主对撤回重开子会话写入 origin: 'rewind'，语义上仍属普通主会话；
  // 其余非空来源（如 subagent、side 及未来后台枚举）一律按非根会话拦截。
  if (header?.origin !== undefined && header.origin !== 'rewind') return false
  if (typeof header?.delegationDepth === 'number' && header.delegationDepth > 0) return false
  if (typeof agent?.options?.subagentDepth === 'number' && agent.options.subagentDepth > 0) return false

  let subagents: { rootOf?(caller: unknown): unknown } | undefined
  try {
    subagents = ctx.get('subagents') as { rootOf?(caller: unknown): unknown } | undefined
  } catch {
    subagents = undefined
  }
  if (typeof subagents?.rootOf === 'function') {
    try {
      // 保留 subagents 服务实例的 this 上下文，避免 Cordis traceable 代理丢失接收者。
      if (subagents.rootOf(agent) !== agent) return false
    } catch {
      return false
    }
  }
  return true
}

export async function apply(ctx: Context, rawConfig: Config): Promise<void> {
  // 自有插件详情页设置卡负责编辑，通知宿主不额外自动生成配置页面；settings 缺失或不含 configure 时静默跳过。
  if (typeof (ctx as any).inject === 'function') {
    ctx.effect(() => {
      const policyFiber = (ctx as any).inject(['settings'], (child: any) => {
        if (typeof child.settings?.configure !== 'function') return
        child.effect(() => ((ctx as any).fiber ? child.settings.configure({ auto: false }, (ctx as any).fiber) : () => {}))
      })
      return () => Promise.resolve(policyFiber?.dispose?.()).catch(() => {})
    }, 'dsh-automation: settings policy')
  }
  const runTimeoutMinutes = rawConfig?.runTimeoutMinutes ?? 60
  const misfireGraceMinutes = rawConfig?.misfireGraceMinutes ?? 15
  const historyLimit = rawConfig?.historyLimit ?? 200
  await ctx.effect(async () => {
    let alive = true
    const service = await AutomationService.open(ctx, {
      runTimeoutMs: runTimeoutMinutes * 60_000,
      misfireGraceMs: misfireGraceMinutes * 60_000,
      historyLimit,
    })
    const agentTools = new Map<object, () => void | Promise<void>>()
    let cleaned = false
    let stopCreated = () => {}
    let stopDisposed = () => {}
    let stopApproval = () => {}
    let stopPrompt = () => {}
    let stopSessionGone = () => {}
    let removeRpc = async (): Promise<void> => {}

    const cleanup = async (): Promise<void> => {
      if (cleaned) return
      cleaned = true
      alive = false
      for (const stop of [stopCreated, stopDisposed, stopApproval, stopPrompt, stopSessionGone]) {
        try { stop() } catch (error: unknown) {
          ctx.logger.warn(`dsh-automation: lifecycle cleanup failed: ${String(error)}`)
        }
      }
      const results = await Promise.allSettled([
        removeRpc(),
        ...[...agentTools.values()].reverse().map(dispose => Promise.resolve().then(dispose)),
      ])
      for (const result of results) {
        if (result.status === 'rejected') {
          ctx.logger.warn(`dsh-automation: contribution cleanup failed: ${String(result.reason)}`)
        }
      }
      agentTools.clear()
      await service.dispose()
    }

    try {
      const mountTools = (agent: any): void => {
        if (!alive || agentTools.has(agent)
          || service.ownsSession(String(agent.id), agent.session)) return
        if (!isRootAgent(ctx, agent)) return
        const dispose = agent.ctx.effect(
          () => registerAutomationTools(service, agent),
          'dsh-automation: management tools',
        )
        agentTools.set(agent, dispose)
      }
      for (const agent of listLiveAgents(ctx)) mountTools(agent)
      stopCreated = ctx.on('agent/created', ({ agent }: any) => { mountTools(agent) })
      stopDisposed = ctx.on('agent/disposed', ({ agent }: any) => { agentTools.delete(agent) })
      stopSessionGone = ctx.on('session/disposed', (session: { readonly id?: string }) => {
        const id = String(session?.id ?? '')
        if (id === '') return
        void service.forgetSession(id)
      })
      const systemPrompt = ctx.get('systemPrompt') as {
        section?(input: { name: string; order: number; text: string | ((context: PromptAssembleContext) => string) }): () => void
      } | undefined
      if (typeof systemPrompt?.section === 'function') {
        stopPrompt = systemPrompt.section({
          name: AUTOMATION_PROMPT_NAME,
          order: AUTOMATION_PROMPT_ORDER,
          text: assembleContext => (isAutomationPromptVisible(ctx, assembleContext) ? AUTOMATION_PROMPT_TEXT : ''),
        })
      }
      stopApproval = ctx.on('tools/pre-execute', async (exec: any, next: () => Promise<any>) => {
        const downstream = await next()
        const approval = ctx.get('approval') as ApprovalPolicyReader | undefined
        const policy = sessionApprovalPolicy(approval, exec.agent?.session)
        if (downstream.kind !== 'allow' || !needsHumanApproval(exec, agentTools.has(exec.agent), policy)) {
          return downstream
        }
        return {
          kind: 'ask' as const,
          reason: humanApprovalReason(exec.name),
        }
      })
      removeRpc = registerAutomationRpc(ctx, service)

      const loader = ctx.get('loader') as { await(): Promise<void> } | undefined
      if (loader === undefined) service.start()
      else {
        void loader.await().then(() => {
          if (alive) service.start()
        }, (error: unknown) => {
          if (alive) ctx.logger.warn(`dsh-automation: Loader did not settle; clock remains stopped: ${String(error)}`)
        })
      }

      return cleanup
    } catch (error) {
      await cleanup()
      throw error
    }
  }, 'dsh-automation: host service')
}

export type * from './types.ts'
export { automationDomainSpec } from './domain.ts'
