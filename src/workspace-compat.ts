/** 兼容 0.2.x/0.3.x（Workspace.path / status()）与 0.4.0+（environments.mainDirectory）的工作区目录与可用性探测。 */

import { stat } from 'node:fs/promises'

export interface WorkspaceCompatOptions {
  /** 在枚举兜底场景允许读取 legacy `cwd` 字段。 */
  readonly allowCwdFallback?: boolean
  /** 诊断日志回调：读取 `mainDirectory` 或检查可用性抛错时调用。 */
  readonly onError?: (error: unknown) => void
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * 读取工作区主目录。
 * 优先走 0.4.0+ 的 `registry.environments.mainDirectory(workspace.defaultEnvironmentId)`；
 * 仅在缺失或抛错（已通知 `onError`）时回退到旧代 `workspace.path`。
 */
export function resolveWorkspacePath(
  registry: unknown,
  workspace: unknown,
  options?: WorkspaceCompatOptions,
): string | undefined {
  if (workspace === null || typeof workspace !== 'object') return undefined
  const ws = workspace as {
    readonly defaultEnvironmentId?: unknown
    readonly path?: unknown
    readonly cwd?: unknown
  }
  const envId = nonEmptyString(ws.defaultEnvironmentId)
  const mainDirectory = (registry as { readonly environments?: { readonly mainDirectory?: unknown } } | null | undefined)
    ?.environments?.mainDirectory
  if (envId !== undefined && typeof mainDirectory === 'function') {
    try {
      const environments = (registry as { readonly environments: { mainDirectory(id: string): unknown } }).environments
      const resolved = nonEmptyString(environments.mainDirectory(envId))
      if (resolved !== undefined) return resolved
    } catch (error: unknown) {
      options?.onError?.(error)
    }
  }
  const legacyPath = nonEmptyString(ws.path)
  if (legacyPath !== undefined) return legacyPath
  if (options?.allowCwdFallback === true) return nonEmptyString(ws.cwd)
  return undefined
}

/**
 * 检查工作区目录当前是否可用。
 * 旧宿主保留 `workspace.status() === 'ok'` 语义；
 * 0.4.0+ 移除 `status()` 后优先使用 `registry.environments.unavailable([{ kind: 'dir', path }])`，
 * 若宿主替身未提供该方法则回退 `fs.stat(path).isDirectory()`。
 */
export async function isWorkspaceDirectoryAvailable(
  registry: unknown,
  workspace: unknown,
  path: string | undefined,
  options?: Pick<WorkspaceCompatOptions, 'onError'>,
): Promise<boolean> {
  if (workspace === null || typeof workspace !== 'object') return false
  const ws = workspace as { status?: unknown }
  if (typeof ws.status === 'function') {
    try {
      return (await (ws as { status(): Promise<unknown> | unknown }).status()) === 'ok'
    } catch (error: unknown) {
      options?.onError?.(error)
      return false
    }
  }
  const normalizedPath = nonEmptyString(path)
  if (normalizedPath === undefined) return false
  const unavailable = (registry as { readonly environments?: { readonly unavailable?: unknown } } | null | undefined)
    ?.environments?.unavailable
  if (typeof unavailable === 'function') {
    try {
      const environments = (registry as {
        readonly environments: { unavailable(resources: readonly { kind: 'dir'; path: string }[]): Promise<unknown> }
      }).environments
      const result = await environments.unavailable([{ kind: 'dir', path: normalizedPath }])
      return Array.isArray(result) && result.length === 0
    } catch (error: unknown) {
      options?.onError?.(error)
      return false
    }
  }
  try {
    return (await stat(normalizedPath)).isDirectory()
  } catch (error: unknown) {
    options?.onError?.(error)
    return false
  }
}

/** 读取用于提示消息的工作区显示名：标题优先，其次主目录，最后 ID。 */
export function workspaceDisplayName(
  registry: unknown,
  workspace: unknown,
  fallbackId: string,
  options?: Pick<WorkspaceCompatOptions, 'onError'>,
): string {
  const title = nonEmptyString((workspace as { readonly title?: unknown } | null | undefined)?.title)
  if (title !== undefined) return title
  return resolveWorkspacePath(registry, workspace, options) ?? fallbackId
}
