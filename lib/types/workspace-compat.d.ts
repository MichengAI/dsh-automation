/** 兼容 0.2.x/0.3.x（Workspace.path / status()）与 0.4.0+（environments.mainDirectory）的工作区目录与可用性探测。 */
export interface WorkspaceCompatOptions {
    /** 在枚举兜底场景允许读取 legacy `cwd` 字段。 */
    readonly allowCwdFallback?: boolean;
    /** 诊断日志回调：读取 `mainDirectory` 或检查可用性抛错时调用。 */
    readonly onError?: (error: unknown) => void;
}
/**
 * 读取工作区主目录。
 * 优先走 0.4.0+ 的 `registry.environments.mainDirectory(workspace.defaultEnvironmentId)`；
 * 仅在缺失或抛错（已通知 `onError`）时回退到旧代 `workspace.path`。
 */
export declare function resolveWorkspacePath(registry: unknown, workspace: unknown, options?: WorkspaceCompatOptions): string | undefined;
/**
 * 检查工作区目录当前是否可用。
 * 旧宿主保留 `workspace.status() === 'ok'` 语义；
 * 0.4.0+ 移除 `status()` 后优先使用 `registry.environments.unavailable([{ kind: 'dir', path }])`，
 * 若宿主替身未提供该方法则回退 `fs.stat(path).isDirectory()`。
 */
export declare function isWorkspaceDirectoryAvailable(registry: unknown, workspace: unknown, path: string | undefined, options?: Pick<WorkspaceCompatOptions, 'onError'>): Promise<boolean>;
/** 读取用于提示消息的工作区显示名：标题优先，其次主目录，最后 ID。 */
export declare function workspaceDisplayName(registry: unknown, workspace: unknown, fallbackId: string, options?: Pick<WorkspaceCompatOptions, 'onError'>): string;
