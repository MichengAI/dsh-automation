/** 持久化定义、occurrence 认领、时钟与执行调度。 */

import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Context } from "@deepseek-ai/cordis";
import type {} from "@deepseek-ai/dsh-agent-default-model";
import { SessionId } from "@deepseek-ai/dsh-session";
import type { Domain, KvTable } from "@deepseek-ai/dsh-storage-domain";
import { WorkspaceId } from "@deepseek-ai/dsh-workspace";
import {
  automationDomainSpec,
  bindDefinitionSession,
  createDefinition,
  createManualRun,
  createScheduledRun,
  deleteDefinition,
  updateDefinition,
} from "./domain.ts";
import { executeAutomationRun, hasAutomationSource, type SessionOwnershipHint } from "./executor.ts";
import {
  isEqualSchedule,
  latestDueOccurrence,
  nextOccurrence,
} from "./recurrence.ts";
import {
  normalizePermissionPreset,
  type PermissionOption,
  type PermissionPresetService,
} from "./permission-presets.ts";
import {
  normalizeAgentPreset,
  type AgentPresetOption,
} from "./agent-presets.ts";
import {
  isWorkspaceDirectoryAvailable,
  resolveWorkspacePath,
  workspaceDisplayName,
} from "./workspace-compat.ts";
import {
  AUTOMATION_SESSION_PREFIX,
  type AutomationDefinition,
  type AutomationRun,
  type AutomationSchedule,
  type AutomationSessionMode,
  type PermissionPreset,
  type UpdateAutomationInput,
} from "./types.ts";

export { AUTOMATION_SESSION_PREFIX };

const MAX_TIMER_DELAY_MS = 2_147_483_647;
const OPTION_CACHE_TTL_MS = 30_000;

export interface AutomationConfig {
  readonly runTimeoutMs: number;
  readonly misfireGraceMs: number;
  readonly historyLimit: number;
}

export interface WorkspaceOption {
  readonly id: string;
  readonly title: string;
  readonly path: string;
}

export type ModelBadgeTone = "neutral" | "info" | "success" | "warning";

export type LocalizedText =
  | string
  | { readonly en: string; readonly [locale: string]: string };

export interface ModelBadge {
  readonly text: LocalizedText;
  readonly tone: ModelBadgeTone;
}

export interface ModelOption {
  readonly provider: string;
  readonly providerLabel: string;
  readonly model: string;
  readonly label: string;
  readonly description?: string;
  readonly badge?: ModelBadge;
  readonly reasoning?: {
    readonly efforts: readonly {
      readonly id: string;
      readonly name: string;
      readonly description?: string;
    }[];
    readonly defaultEffort?: string;
  };
}

export interface ModelCatalogFailure {
  readonly provider: string;
  readonly providerLabel: string;
  readonly message: string;
}

export interface CreateRequest {
  readonly name: string;
  readonly prompt: string;
  readonly schedule: AutomationSchedule;
  readonly maxConcurrentRuns?: number;
  readonly permissionPreset?: PermissionPreset;
  readonly workspaceId?: string;
  readonly cwd?: string;
  readonly workspace?: string;
  readonly provider?: string | null;
  readonly model?: string | null;
  readonly reasoningEffort?: string | null;
  readonly agentPreset?: string;
  readonly sessionMode?: AutomationSessionMode;
}

export interface AutomationScope {
  readonly sessionId: string;
  readonly creatorKind: "agent" | "web";
  readonly hostWide?: boolean;
  readonly allWorkspaces?: boolean;
  readonly crossWorkspace?: boolean;
}

export interface AutomationSnapshot {
  readonly generatedAt: string;
  readonly workspace: WorkspaceOption | null;
  readonly workspaces: readonly WorkspaceOption[];
  readonly models: readonly ModelOption[];
  readonly modelFailures: readonly ModelCatalogFailure[];
  readonly defaultModel: ModelOption | null;
  readonly skills: readonly { readonly id: string; readonly name: string }[];
  readonly permissions: readonly PermissionOption[];
  readonly defaultPermission: string;
  readonly agentPresets: readonly AgentPresetOption[];
  readonly defaultAgentPreset: string;
  readonly definitions: readonly AutomationDefinitionView[];
  readonly runs: readonly AutomationRun[];
}

export interface AutomationDefinitionView extends AutomationDefinition {
  readonly nextRunAt: string | null;
  readonly lastRun: AutomationRun | null;
  readonly workspaceTitle?: string | undefined;
}

/** 可安全返回给 RPC/工具调用方的输入、状态或权限错误。 */
export class AutomationRequestError extends Error {
  override readonly name = "AutomationRequestError";
}

function trimmedModelId(value: string | null | undefined): string | null | undefined {
  return typeof value === "string" ? value.trim() : value;
}

function normalizeModelFields<T extends { provider?: string | null | undefined; model?: string | null | undefined }>(input: T): T {
  return {
    ...input,
    ...(input.provider === undefined ? {} : { provider: trimmedModelId(input.provider) }),
    ...(input.model === undefined ? {} : { model: trimmedModelId(input.model) }),
  };
}

function completeSelection(
  selection: { readonly provider?: string | null | undefined; readonly model?: string | null | undefined } | null | undefined,
): { readonly provider: string; readonly model: string } | null {
  const provider = typeof selection?.provider === "string" ? selection.provider.trim() : "";
  const model = typeof selection?.model === "string" ? selection.model.trim() : "";
  return provider !== "" && model !== "" ? { provider, model } : null;
}

function validateModelPair(input: { readonly provider?: string | null | undefined; readonly model?: string | null | undefined }): void {
  if (input.provider === undefined && input.model === undefined) return;
  if (input.provider === null && input.model === null) return;
  if (typeof input.provider === "string" && input.provider !== "" &&
      typeof input.model === "string" && input.model !== "") return;
  throw new AutomationRequestError("provider 与 model 必须同时指定非空 ID 或同时为 null。");
}

function assertInheritedPair(
  omitted: boolean,
  provider: string | null,
  model: string | null,
  consultedSession: boolean,
): void {
  if (!omitted || (provider !== null && model !== null)) return;
  throw new AutomationRequestError(
    consultedSession
      ? "当前会话和全局选择都没有完整的模型配对，请同时指定 provider 和 model，或都设为 null。"
      : "全局选择没有完整的模型配对，请同时指定 provider 和 model，或都设为 null。",
  );
}

function asMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toIso(ms = Date.now()): string {
  return new Date(ms).toISOString();
}

function throwIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted === true)
    throw new AutomationRequestError("自动化请求已取消。");
}

function compareRuns(left: AutomationRun, right: AutomationRun): number {
  return (
    Date.parse(right.scheduledFor) - Date.parse(left.scheduledFor) ||
    right.id.localeCompare(left.id)
  );
}

export class AutomationService {
  private definitions!: KvTable<string, AutomationDefinition>;
  private runs!: KvTable<string, AutomationRun>;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private operationTail: Promise<void> = Promise.resolve();
  private pumpScheduled = false;
  private requested = false;
  private started = false;
  private stopping = false;
  private optionCatalogCache:
    | {
        readonly expiresAt: number;
        readonly models: ModelOption[];
        readonly modelFailures: ModelCatalogFailure[];
        readonly defaultModel: ModelOption | null;
        readonly skills: { readonly id: string; readonly name: string }[];
      }
    | undefined;
  private agentPresetCache:
    | {
        readonly expiresAt: number;
        readonly presets: readonly AgentPresetOption[];
      }
    | undefined;
  private warnedAgentPresetRoster = false;
  private readonly active = new Map<
    string,
    { readonly abort: AbortController; readonly promise: Promise<void> }
  >();

  private constructor(
    private readonly ctx: Context,
    private readonly domain: Domain<typeof automationDomainSpec>,
    private readonly config: AutomationConfig,
  ) {}

  static async open(
    ctx: Context,
    config: AutomationConfig,
  ): Promise<AutomationService> {
    const domain = await ctx.storageDomain.open(automationDomainSpec);
    try {
      const service = new AutomationService(ctx, domain, config);
      service.definitions = domain.table("definitions") as KvTable<
        string,
        AutomationDefinition
      >;
      service.runs = domain.table("runs") as KvTable<string, AutomationRun>;
      await service.migratePermissionPresets();
      await service.recoverInterruptedRuns();
      await service.reconcileMissingSessions();
      await service.pruneAllHistory();
      return service;
    } catch (error) {
      await domain.close().catch(() => {});
      throw error;
    }
  }

  start(): void {
    if (this.started || this.stopping) return;
    this.started = true;
    this.requestPump();
  }

  ownsSession(
    sessionId: string,
    hint: SessionOwnershipHint = [],
  ): boolean {
    if (sessionId.startsWith(AUTOMATION_SESSION_PREFIX)) return true;
    if ([...this.runs.entries()].some(([, run]) => run.sessionId === sessionId))
      return true;
    return hasAutomationSource(hint);
  }

  permissionNames(): readonly string[] {
    return this.permissionPresets().names;
  }

  permissionOptions(): readonly PermissionOption[] {
    const presets = this.permissionPresets();
    return presets.names.map((name) => presets.optionOf(name));
  }

  defaultPermission(): string {
    const presets = this.permissionPresets();
    const value = normalizePermissionPreset(
      presets.defaultPreset,
      presets.names,
    );
    if (value === undefined)
      throw new Error("Host 的默认权限预设不在官方权限列表中。");
    return value;
  }

  /**
   * 读取 Host Agent 预设名册。
   * 读不到名册时返回回退值且不写缓存，避免一次瞬时故障把合法预设误拒 30 秒。
   */
  private async readAgentPresetRoster(): Promise<{
    readonly presets: readonly AgentPresetOption[];
    readonly status: "available" | "empty" | "unavailable";
  }> {
    const now = Date.now();
    const cached = this.agentPresetCache;
    if (cached !== undefined && cached.expiresAt > now) {
      return { presets: cached.presets, status: "available" };
    }
    const service = this.ctx.agentPresets;
    const fallbackId = this.defaultAgentPreset();
    const fallback: readonly AgentPresetOption[] = fallbackId === "" ? [] : [{ id: fallbackId }];
    try {
      if (typeof service?.remoteExportList === "function") {
        const roster = await service.remoteExportList();
        const listed = Array.isArray(roster?.presets) ? roster.presets : [];
        if (listed.length === 0) {
          // 宿主明确声明了零预设：不能当成「读取失败」放行任意 id。
          return { presets: [], status: "empty" };
        }
        this.agentPresetCache = { expiresAt: now + OPTION_CACHE_TTL_MS, presets: listed };
        return { presets: listed, status: "available" };
      }
    } catch (error) {
      if (!this.warnedAgentPresetRoster) {
        this.warnedAgentPresetRoster = true;
        this.ctx.logger.warn(`agent preset roster unavailable: ${asMessage(error)}`);
      }
    }
    return { presets: fallback, status: "unavailable" };
  }

  /** 读取 Host 当前声明的 Agent 预设名册；取不到时回退到默认预设。 */
  async agentPresetOptions(): Promise<readonly AgentPresetOption[]> {
    return (await this.readAgentPresetRoster()).presets;
  }

  /** 校验显式传入的 Agent 预设；名册不可用时信任调用方，名册可用时拒绝未知和损坏项。 */
  private async requireAgentPreset(input: string): Promise<string> {
    const value = input.trim();
    if (value === "") throw new AutomationRequestError("Agent 预设不能为空。");
    const { presets, status } = await this.readAgentPresetRoster();
    if (status === "unavailable") return value;
    if (status === "empty") {
      throw new AutomationRequestError("宿主未声明任何 Agent 预设，无法保存指定预设。");
    }
    const normalized = normalizeAgentPreset(value, presets);
    if (normalized === undefined) {
      throw new AutomationRequestError(`Agent 预设「${value}」不在当前宿主名册中。`);
    }
    const option = presets.find((item) => item.id === normalized);
    if (option?.broken !== undefined) {
      throw new AutomationRequestError(`Agent 预设「${value}」当前不可用。`);
    }
    return normalized;
  }

  /** Host 未显式配置时的默认 Agent 预设。 */
  defaultAgentPreset(): string {
    const service = this.ctx.agentPresets;
    if (service === undefined) return "standard";
    try {
      const id = service.defaultId;
      // 显式空串或新版宿主显式声明 defaultId 为 undefined，均代表未配置默认预设。
      if (typeof id === "string") return id.trim();
      if (
        id === undefined &&
        (Object.hasOwn(service, "defaultId") || typeof service.remoteExportList === "function")
      ) {
        return "";
      }
    } catch {
      // 读取失败时保留旧宿主回退，避免把临时异常当成「零预设」。
    }
    return "standard";
  }

  async dispose(): Promise<void> {
    this.stopping = true;
    this.clearTimer();
    const pendingOperations = this.operationTail;
    const handles = [...this.active.values()];
    for (const handle of handles) handle.abort.abort();
    await Promise.allSettled([
      pendingOperations,
      ...handles.map((handle) => handle.promise),
    ]);
    this.active.clear();
    await this.domain.close();
  }

  async snapshot(
    scope: AutomationScope,
    signal?: AbortSignal,
  ): Promise<AutomationSnapshot> {
    return this.serialize(async () => {
      throwIfCancelled(signal);
      const now = toIso();
      const options = await this.collectOptions();
      const scoped =
        scope.hostWide === true ? undefined : await this.resolveScope(scope);
      const filterWorkspaceId =
        scope.hostWide === true || scope.allWorkspaces === true
          ? undefined
          : scoped?.workspace.id;
      const workspaceMap = new Map(options.workspaces.map((w) => [w.id, w.title]));
      const definitions = [...this.definitions.entries()]
        .map(([, definition]) => definition)
        .filter(
          (definition) =>
            filterWorkspaceId === undefined || definition.workspaceId === filterWorkspaceId,
        )
        .sort(
          (left, right) =>
            left.name.localeCompare(right.name) ||
            left.id.localeCompare(right.id),
        );
      const runs = [...this.runs.entries()]
        .map(([, run]) => run)
        .filter(
          (run) =>
            filterWorkspaceId === undefined ||
            run.targetSnapshot.workspaceId === filterWorkspaceId,
        )
        .sort(compareRuns);
      const lastByAutomation = new Map<string, AutomationRun>();
      for (const run of [...runs].reverse())
        lastByAutomation.set(run.automationId, run);
      return {
        generatedAt: now,
        workspace:
          scoped === undefined
            ? null
            : {
                id: scoped.workspace.id,
                title: scoped.workspace.title ?? scoped.workspace.id,
                path: scoped.workspacePath,
              },
        workspaces: options.workspaces,
        models: options.models,
        modelFailures: options.modelFailures,
        defaultModel: options.defaultModel,
        skills: options.skills,
        permissions: this.permissionOptions(),
        defaultPermission: this.defaultPermission(),
        agentPresets: await this.agentPresetOptions(),
        defaultAgentPreset: this.defaultAgentPreset(),
        definitions: definitions.map((definition) => ({
          ...definition,
          workspaceTitle: workspaceMap.get(definition.workspaceId),
          nextRunAt:
            definition.status === "active"
              ? nextOccurrence(definition.schedule, now)
              : null,
          lastRun: lastByAutomation.get(definition.id) ?? null,
        })),
        runs,
      };
    }, signal);
  }

  async create(
    scope: AutomationScope,
    request: CreateRequest,
    signal?: AbortSignal,
  ): Promise<AutomationDefinition> {
    const definition = await this.serialize(async () => {
      throwIfCancelled(signal);
      const now = toIso();
      try {
        if (
          request.schedule.kind === "once" &&
          nextOccurrence(request.schedule, now) === null
        ) {
          throw new AutomationRequestError("一次性自动化必须安排在未来时间。");
        }
      } catch (error) {
        if (error instanceof AutomationRequestError) throw error;
        throw new AutomationRequestError(asMessage(error));
      }
      const roster = await this.readAgentPresetRoster();
      if (roster.status === "empty") {
        throw new AutomationRequestError("宿主未声明任何 Agent 预设，无法创建定时任务。");
      }
      const target = await this.resolveCreateTarget(scope, request);
      if (request.agentPreset === undefined && target.agentPreset === "") {
        throw new AutomationRequestError("宿主未设置默认 Agent 预设，请显式指定 agent_preset。");
      }
      let value: AutomationDefinition;
      try {
        value = createDefinition({
          id: `automation_${randomUUID()}`,
          maxConcurrentRuns: request.maxConcurrentRuns ?? 1,
          name: request.name,
          prompt: request.prompt,
          schedule: request.schedule,
          workspaceId: target.workspaceId,
          cwd: target.cwd,
          agentPreset: target.agentPreset,
          provider: target.provider,
          model: target.model,
          ...(request.reasoningEffort === undefined
            ? {}
            : { reasoningEffort: request.reasoningEffort }),
          permissionPreset: this.requirePermission(request.permissionPreset),
          createdBy: { kind: scope.creatorKind, sessionId: scope.sessionId },
          now,
          ...(request.sessionMode === undefined ? {} : { sessionMode: request.sessionMode }),
        });
      } catch (error) {
        throw new AutomationRequestError(asMessage(error));
      }
      await this.definitions.put(value.id, value);
      return value;
    }, signal);
    this.requestPump();
    return definition;
  }

  async update(
    scope: AutomationScope,
    id: string,
    input: Omit<UpdateAutomationInput, "now"> & {
      readonly status?: "active" | "paused";
      readonly workspace?: string;
    },
    signal?: AbortSignal,
  ): Promise<AutomationDefinition> {
    const next = await this.serialize(async () => {
      const current = await this.ownedDefinition(scope, id);
      throwIfCancelled(signal);
      const now = toIso();
      const { status, workspace: workspaceSelector, ...rawFields } = input;
      const fields = normalizeModelFields(rawFields);
      validateModelPair(fields);
      let normalizedFields = fields;
      if (fields.permissionPreset !== undefined) {
        normalizedFields = {
          ...normalizedFields,
          permissionPreset: this.requirePermission(fields.permissionPreset),
        };
      }
      if (fields.agentPreset !== undefined) {
        normalizedFields = {
          ...normalizedFields,
          agentPreset:
            fields.agentPreset === current.agentPreset
              ? current.agentPreset
              : await this.requireAgentPreset(fields.agentPreset),
        };
      }
      if (
        (fields.provider !== undefined || fields.model !== undefined) &&
        (fields.provider !== current.provider || fields.model !== current.model) &&
        fields.reasoningEffort === undefined
      ) {
        normalizedFields = { ...normalizedFields, reasoningEffort: null };
      }
      if (
        workspaceSelector !== undefined ||
        fields.workspaceId !== undefined ||
        fields.cwd !== undefined
      ) {
        const target = await this.resolveUpdateWorkspace(
          current,
          workspaceSelector,
          fields.workspaceId,
          fields.cwd,
        );
        if (scope.hostWide !== true) {
          const { workspace } = await this.resolveScope(scope);
          if (target.id !== workspace.id && scope.crossWorkspace !== true) {
            const targetWs = (this.ctx.workspaceRegistry as any)?.get?.(WorkspaceId(target.id));
            const targetName = workspaceDisplayName(this.ctx.workspaceRegistry, targetWs, target.id, {
              onError: error => this.ctx.logger.warn(`dsh-automation: failed to resolve workspace directory: ${asMessage(error)}`),
            });
            throw new AutomationRequestError(
              `将自动化迁移到其他工作区「${targetName}」（ID: ${target.id}）需要显式确认。请设置 cross_workspace: true，或切换到目标工作区会话执行。`,
            );
          }
        }
        normalizedFields = {
          ...normalizedFields,
          workspaceId: target.id,
          cwd: target.path,
        };
      }
      try {
        const scheduleChanged =
          fields.schedule !== undefined &&
          !isEqualSchedule(fields.schedule, current.schedule);
        if (
          scheduleChanged &&
          fields.schedule?.kind === "once" &&
          nextOccurrence(fields.schedule, now) === null
        ) {
          throw new AutomationRequestError("一次性自动化必须安排在未来时间。");
        }
      } catch (error) {
        if (error instanceof AutomationRequestError) throw error;
        throw new AutomationRequestError(asMessage(error));
      }
      const statusChanged = status !== undefined && status !== current.status;
      let value: AutomationDefinition;
      try {
        value =
          Object.keys(normalizedFields).length === 0 && !statusChanged
            ? current
            : updateDefinition(current, {
                ...normalizedFields,
                ...(status === undefined ? {} : { status }),
                now,
              });
      } catch (error) {
        throw new AutomationRequestError(asMessage(error));
      }
      if (value !== current) await this.definitions.put(id, value);
      return value;
    }, signal);
    this.requestPump();
    return next;
  }

  async delete(
    scope: AutomationScope,
    id: string,
    signal?: AbortSignal,
  ): Promise<{ readonly id: string; readonly deleted: boolean }> {
    const deleted = await this.serialize(async () => {
      const current = await this.ownedDefinition(scope, id);
      throwIfCancelled(signal);
      deleteDefinition(current);
      for (const [runId, run] of this.runs.entries()) {
        if (run.automationId !== current.id) continue;
        if (run.automationName === current.name) continue;
        await this.runs.update(runId, (latest) =>
          latest.automationId === current.id &&
          latest.automationName !== current.name
            ? { ...latest, automationName: current.name }
            : latest,
        );
      }
      return this.definitions.delete(id);
    }, signal);
    this.requestPump();
    return { id, deleted };
  }

  async runNow(
    scope: AutomationScope,
    id: string,
    signal?: AbortSignal,
  ): Promise<AutomationRun> {
    const run = await this.serialize(async () => {
      const definition = await this.ownedDefinition(scope, id);
      throwIfCancelled(signal);
      const limit = definition.sessionMode === "reuse" ? 1 : (definition.maxConcurrentRuns ?? 1);
      const activeCount = [...this.runs.entries()].filter(
        ([, candidate]) =>
          candidate.automationId === id &&
          (candidate.status === "queued" || candidate.status === "running"),
      ).length;
      if (activeCount >= limit)
        throw new AutomationRequestError(`该自动化已有排队或运行中的任务，已达到并发上限（${limit}）。`);
      const value = createManualRun(definition, toIso());
      await this.runs.put(value.id, value);
      return value;
    }, signal);
    this.requestPump();
    return run;
  }

  async markRead(
    scope: AutomationScope,
    runId: string,
    signal?: AbortSignal,
  ): Promise<AutomationRun> {
    return this.serialize(async () => {
      const run = this.runs.get(runId);
      if (run === undefined)
        throw new AutomationRequestError(`unknown automation run '${runId}'`);
      throwIfCancelled(signal);
      if (scope.hostWide !== true) {
        const { workspace } = await this.resolveScope(scope);
        if (run.targetSnapshot.workspaceId !== workspace.id && scope.crossWorkspace !== true) {
          const targetWs = (this.ctx.workspaceRegistry as any)?.get?.(WorkspaceId(run.targetSnapshot.workspaceId));
          const targetName = workspaceDisplayName(this.ctx.workspaceRegistry, targetWs, run.targetSnapshot.workspaceId, {
            onError: error => this.ctx.logger.warn(`dsh-automation: failed to resolve workspace directory: ${asMessage(error)}`),
          });
          throw new AutomationRequestError(
            `该运行记录属于工作区「${targetName}」（ID: ${run.targetSnapshot.workspaceId}）。跨工作区操作请显式确认设置 cross_workspace: true，或切换到目标工作区会话执行。`,
          );
        }
      }
      return this.runs.update(runId, (current) =>
        current.unread ? { ...current, unread: false } : current,
      );
    }, signal);
  }

  async forgetSession(sessionId: string): Promise<void> {
    const id = sessionId.trim();
    if (id === "") return;
    await this.serialize(async () => {
      for (const [runId, run] of this.runs.entries()) {
        if (run.sessionId !== id) continue;
        await this.runs.update(runId, (latest) =>
          latest.sessionId === id ? { ...latest, sessionId: null } : latest,
        );
      }
    });
  }

  async reconcileMissingSessions(): Promise<void> {
    const known = await this.knownSessionIds();
    if (known === undefined) return;
    await this.serialize(async () => {
      for (const [runId, run] of this.runs.entries()) {
        if (typeof run.sessionId !== "string" || run.sessionId === "") continue;
        if (known.has(run.sessionId)) continue;
        const missingSessionId = run.sessionId;
        await this.runs.update(runId, (latest) =>
          latest.sessionId === missingSessionId
            ? { ...latest, sessionId: null }
            : latest,
        );
      }
    });
  }

  private async knownSessionIds(): Promise<Set<string> | undefined> {
    const live = this.ctx.sessions as { list?: () => unknown } | undefined;
    const persistence = this.ctx.get?.("sessionPersistence") as
      | {
          list?: () => Promise<unknown>;
        }
      | undefined;
    // 活会话列表不包含已卸载的历史，不能单独作为删除关联的依据。
    if (typeof persistence?.list !== "function") return undefined;
    const ids = new Set<string>();
    let lists: unknown[];
    try {
      lists = [
        typeof live?.list === "function" ? live.list() : [],
        await persistence.list(),
      ];
    } catch (error) {
      this.ctx.logger.warn(
        `dsh-automation: 会话枚举失败，本轮保留全部会话关联：${asMessage(error)}`,
      );
      return undefined;
    }
    for (const list of lists) {
      if (!Array.isArray(list)) {
        this.ctx.logger.warn(
          "dsh-automation: 会话枚举格式异常，本轮保留全部会话关联。",
        );
        return undefined;
      }
      for (const item of list) {
        const id = readListedSessionId(item);
        // 枚举不完整时，不能把未识别的会话视作已删除。
        if (id === undefined) {
          this.ctx.logger.warn(
            "dsh-automation: 会话枚举包含无效 ID，本轮保留全部会话关联。",
          );
          return undefined;
        }
        ids.add(id);
      }
    }
    return ids;
  }

  async forgetAutomationSessions(automationId: string): Promise<void> {
    const id = automationId.trim();
    if (id === "") return;
    await this.serialize(async () => {
      for (const [runId, run] of this.runs.entries()) {
        if (run.automationId !== id || run.sessionId === null) continue;
        await this.runs.update(runId, (latest) =>
          latest.automationId === id && latest.sessionId !== null
            ? { ...latest, sessionId: null }
            : latest,
        );
      }
    });
  }

  async registerWorkspaceDirectory(path: string): Promise<{ readonly id: string; readonly path: string }> {
    const trimmed = path.trim();
    if (trimmed === "") throw new AutomationRequestError("请选择工作区目录。");
    const registry = this.ctx.workspaceRegistry as {
      create?: (directory: string, title?: string) => Promise<{ id?: unknown; path?: unknown }>;
    };
    if (typeof registry.create !== "function") {
      throw new AutomationRequestError("当前宿主不能新建工作区。");
    }
    const title = trimmed.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || trimmed;
    const created = await registry.create(trimmed, title);
    const id = created?.id === undefined ? "" : String(created.id);
    const createdPath = resolveWorkspacePath(registry, created, {
      onError: error => this.ctx.logger.warn(`dsh-automation: failed to resolve created workspace directory: ${asMessage(error)}`),
    }) ?? trimmed;
    if (id === "") throw new AutomationRequestError("添加工作区失败。");
    return { id, path: createdPath };
  }

  async adoptSession(sessionId: string): Promise<void> {
    const id = sessionId.trim();
    if (id === "") return;
    const run = [...this.runs.entries()]
      .map(([, item]) => item)
      .find((item) => item.sessionId === id);
    if (run === undefined) return;
    const workspace = this.ctx.workspaceRegistry.get(
      WorkspaceId(run.targetSnapshot.workspaceId),
    );
    if (workspace === undefined) return;
    const workspacePath = resolveWorkspacePath(this.ctx.workspaceRegistry, workspace, {
      onError: error => this.ctx.logger.warn(`dsh-automation: failed to resolve workspace directory during adoptSession: ${asMessage(error)}`),
    });
    // 0.4.0-alpha.1 起 attachSession 不再校验会话 cwd，异常或变更目录必须拒绝静默误挂载。
    if (workspacePath === undefined || workspacePath !== run.targetSnapshot.cwd) return;
    const session = this.ctx.sessions?.get?.(SessionId(id));
    if (session !== undefined) {
      const sessionCwd =
        session.header?.cwd ??
        session.meta?.cwd ??
        (session as any).cwd;
      if (typeof sessionCwd === "string" && sessionCwd.trim() !== "" && sessionCwd !== workspacePath) {
        return;
      }
    }
    await workspace.attachSession(SessionId(id));
  }

  private async findRegisteredWorkspace(
    selector: string,
  ): Promise<{ readonly id: string; readonly path: string; readonly title?: string | undefined } | undefined> {
    const trimmed = selector.trim();
    if (!trimmed) return undefined;
    const registry = this.ctx.workspaceRegistry as {
      get?: (id: unknown) => any;
      resolveByPath?: (path: string) => Promise<any> | any;
      list?: () => Iterable<any>;
      values?: () => Iterable<any>;
      entries?: () => Iterable<[string, any]>;
    };

    const onError = (error: unknown) => {
      this.ctx.logger.warn(`dsh-automation: failed to resolve workspace directory: ${asMessage(error)}`);
    };

    // 1. 尝试直接按 ID 查（精确且唯一）
    const byId = registry.get?.(WorkspaceId(trimmed));
    const byIdPath = byId ? resolveWorkspacePath(registry, byId, { onError }) : undefined;
    if (byId && byId.id && byIdPath !== undefined) {
      return { id: String(byId.id), path: byIdPath, title: byId.title ? String(byId.title) : undefined };
    }

    // 2. 仅当选择器具备路径特征时尝试 resolveByPath，且捕获宿主 TypeError (非全限定) 和 ENOENT
    const isLikelyPath = trimmed.includes('/') || trimmed.includes('\\') || /^[a-zA-Z]:/.test(trimmed);
    if (isLikelyPath && typeof registry.resolveByPath === 'function') {
      try {
        const byPath = await registry.resolveByPath(trimmed);
        const byPathDir = byPath ? resolveWorkspacePath(registry, byPath, { onError }) : undefined;
        if (byPath && byPath.id && byPathDir !== undefined) {
          return { id: String(byPath.id), path: byPathDir, title: byPath.title ? String(byPath.title) : undefined };
        }
      } catch {
        // 忽略非全限定路径或目录不存在抛出的异常，继续尝试注册表枚举匹配
      }
    }

    // 3. 枚举已注册工作区，进行智能候选匹配
    const raw =
      registry.list !== undefined
        ? [...registry.list()]
        : registry.values !== undefined
          ? [...registry.values()]
          : registry.entries !== undefined
            ? [...registry.entries()].map(([, v]) => v)
            : [];
    const normalizedTarget = trimmed.toLowerCase().replace(/\\/g, '/').replace(/\/$/, '');
    const candidates = raw
      .map((item) => ({
        id: String(item.id ?? item.workspaceId ?? ''),
        title: String(item.title ?? item.name ?? ''),
        path: resolveWorkspacePath(registry, item, { allowCwdFallback: true, onError }) ?? '',
      }))
      .filter((item) => item.id !== '' && item.path !== '');

    // 3.1 精确匹配 ID
    const matchedById = candidates.filter((item) => item.id.toLowerCase() === normalizedTarget);
    if (matchedById.length === 1) return matchedById[0];

    // 3.2 精确匹配完整路径
    const matchedByPath = candidates.filter(
      (item) => item.path.toLowerCase().replace(/\\/g, '/').replace(/\/$/, '') === normalizedTarget,
    );
    if (matchedByPath.length === 1) return matchedByPath[0];

    // 3.3 匹配工作区名称/标题（带歧义保护）
    const matchedByTitle = candidates.filter((item) => item.title.toLowerCase() === normalizedTarget);
    if (matchedByTitle.length > 1) {
      throw new AutomationRequestError(
        `存在多个名为「${selector}」的工作区，请使用工作区 ID 或绝对路径指定。`,
      );
    }
    if (matchedByTitle.length === 1) return matchedByTitle[0];

    // 3.4 匹配末级目录名（带歧义保护）
    const matchedByBasename = candidates.filter((item) => {
      const norm = item.path.replace(/\\/g, '/').replace(/\/$/, '');
      return norm.split('/').pop()?.toLowerCase() === normalizedTarget;
    });
    if (matchedByBasename.length > 1) {
      throw new AutomationRequestError(
        `存在多个目录名匹配「${selector}」的工作区，请使用工作区 ID 或绝对路径指定。`,
      );
    }
    if (matchedByBasename.length === 1) return matchedByBasename[0];

    return undefined;
  }

  private async resolveUpdateWorkspace(
    current: AutomationDefinition,
    workspaceSelector?: string,
    workspaceId?: string,
    cwd?: string,
  ): Promise<{ readonly id: string; readonly path: string }> {
    if (workspaceSelector !== undefined && workspaceSelector.trim() !== "") {
      const found = await this.findRegisteredWorkspace(workspaceSelector);
      if (found === undefined) {
        throw new AutomationRequestError(`所选工作区「${workspaceSelector}」不存在或目录未注册。`);
      }
      return { id: found.id, path: found.path };
    }
    const reqId = workspaceId?.trim();
    const reqPath = cwd?.trim();
    if (reqId && reqPath) {
      const byId = await this.findRegisteredWorkspace(reqId);
      const byPath = await this.findRegisteredWorkspace(reqPath);
      if (
        byId === undefined ||
        byPath === undefined ||
        byId.id !== byPath.id ||
        byId.path !== byPath.path
      ) {
        throw new AutomationRequestError(
          "更新后的工作区必须是同一个已注册目录。",
        );
      }
      return { id: byId.id, path: byId.path };
    }
    if (reqId) {
      const byId = await this.findRegisteredWorkspace(reqId);
      if (byId === undefined) throw new AutomationRequestError("所选工作区不存在或目录未注册。");
      return { id: byId.id, path: byId.path };
    }
    if (reqPath) {
      const byPath = await this.findRegisteredWorkspace(reqPath);
      if (byPath === undefined) throw new AutomationRequestError("所选工作区不存在或目录未注册。");
      return { id: byPath.id, path: byPath.path };
    }
    return { id: current.workspaceId, path: current.cwd };
  }

  private async collectOptions(): Promise<{
    readonly workspaces: WorkspaceOption[];
    readonly models: ModelOption[];
    readonly modelFailures: ModelCatalogFailure[];
    readonly defaultModel: ModelOption | null;
    readonly skills: { readonly id: string; readonly name: string }[];
  }> {
    const registry = this.ctx.workspaceRegistry as {
      list?: () => Iterable<any>;
      values?: () => Iterable<any>;
      entries?: () => Iterable<[string, any]>;
    };
    const raw =
      registry.list === undefined
        ? registry.values === undefined
          ? registry.entries === undefined
            ? []
            : [...registry.entries()].map(([, value]) => value)
          : [...registry.values()]
        : [...registry.list()];
    const workspaces = raw
      .map((item) => {
        const resolvedPath = resolveWorkspacePath(registry, item, {
          allowCwdFallback: true,
          onError: error => this.ctx.logger.warn(`dsh-automation: failed to resolve workspace directory: ${asMessage(error)}`),
        }) ?? "";
        return {
          id: String(item.id ?? item.workspaceId ?? ""),
          title: String(item.title ?? item.name ?? item.id ?? (resolvedPath || "")),
          path: resolvedPath,
        };
      })
      .filter((item) => item.id !== "" && item.path !== "");
    const now = Date.now();
    let catalog = this.optionCatalogCache;
    if (catalog === undefined || catalog.expiresAt <= now) {
      const collected = await collectModelOptions(this.ctx);
      catalog = {
        expiresAt: now + OPTION_CACHE_TTL_MS,
        models: collected.models,
        modelFailures: collected.failures,
        defaultModel: collected.defaultModel,
        skills: collectSkillOptions(),
      };
      this.optionCatalogCache = catalog;
    }
    return {
      workspaces,
      models: catalog.models,
      modelFailures: catalog.modelFailures,
      defaultModel: catalog.defaultModel,
      skills: catalog.skills,
    };
  }

  private async resolveCreateTarget(
    scope: AutomationScope,
    request: CreateRequest,
  ) {
    const explicit = normalizeModelFields({ provider: request.provider, model: request.model });
    validateModelPair(explicit);
    const omitted = explicit.provider === undefined && explicit.model === undefined;
    const fallbackPair = completeSelection(this.ctx.agentDefaultModel?.currentSelection?.());
    let workspaceId = request.workspaceId?.trim() ?? "";
    let cwd = request.cwd?.trim() ?? "";
    let agentPreset =
      request.agentPreset === undefined
        ? this.defaultAgentPreset()
        : await this.requireAgentPreset(request.agentPreset);
    let provider: string | null = explicit.provider === undefined ? fallbackPair?.provider ?? null : explicit.provider;
    let model: string | null = explicit.model === undefined ? fallbackPair?.model ?? null : explicit.model;
    let consultedSession = false;
    if (request.workspace !== undefined && request.workspace.trim() !== "") {
      const found = await this.findRegisteredWorkspace(request.workspace);
      if (found === undefined) {
        throw new AutomationRequestError(`所选工作区「${request.workspace}」不存在或目录未注册。`);
      }
      workspaceId = found.id;
      cwd = found.path;
    } else if (workspaceId !== "" || cwd !== "") {
      if (workspaceId !== "" && cwd !== "") {
        const byId = await this.findRegisteredWorkspace(workspaceId);
        const byPath = await this.findRegisteredWorkspace(cwd);
        if (
          byId === undefined ||
          byPath === undefined ||
          byId.id !== byPath.id ||
          byId.path !== byPath.path
        ) {
          throw new AutomationRequestError(
            "创建任务的工作区 ID 和目录必须指向同一个已注册目录。",
          );
        }
        workspaceId = byId.id;
        cwd = byId.path;
      } else if (workspaceId !== "") {
        const byId = await this.findRegisteredWorkspace(workspaceId);
        if (byId === undefined)
          throw new AutomationRequestError("所选工作区不存在或目录未注册。");
        workspaceId = byId.id;
        cwd = byId.path;
      } else {
        const byPath = await this.findRegisteredWorkspace(cwd);
        if (byPath === undefined)
          throw new AutomationRequestError("所选工作区不存在或目录未注册。");
        workspaceId = byPath.id;
        cwd = byPath.path;
      }
    } else {
      const resolved = await this.resolveScope(scope);
      workspaceId = resolved.workspace.id;
      cwd = resolved.workspacePath;
      agentPreset =
        this.ctx.agentPresets?.composedPreset(resolved.agent.ctx) ??
        resolved.agent.session.header.agentPreset ??
        agentPreset;
      consultedSession = true;
      if (omitted) {
        const sessionPair = completeSelection(resolved.agent.session.requestHeader()?.config);
        if (sessionPair !== null) {
          provider = sessionPair.provider;
          model = sessionPair.model;
        }
      }
    }
    if (!consultedSession && scope.hostWide !== true) {
      let currentWsId: string | undefined;
      const agent = this.ctx.agents.get(SessionId(scope.sessionId));
      if (agent === undefined) {
        throw new AutomationRequestError(
          "自动化界面或工具需要一个存活的来源 Session。",
        );
      }
      const agentCwd = agent.session.header.cwd;
      if (agentCwd !== undefined) {
        try {
          const currentWs = await this.ctx.workspaceRegistry.resolveByPath(agentCwd);
          currentWsId = currentWs?.id;
        } catch {
          // 来源会话目录未注册或路径不全时保留 undefined
        }
      }
      if (workspaceId !== currentWsId && scope.crossWorkspace !== true) {
        const targetWs = (this.ctx.workspaceRegistry as any)?.get?.(WorkspaceId(workspaceId));
        const targetName = workspaceDisplayName(this.ctx.workspaceRegistry, targetWs, workspaceId, {
          onError: error => this.ctx.logger.warn(`dsh-automation: failed to resolve workspace directory: ${asMessage(error)}`),
        });
        throw new AutomationRequestError(
          `将自动化创建到其他工作区「${targetName}」（ID: ${workspaceId}）需要显式确认。请设置 cross_workspace: true，或切换到目标工作区会话执行。`,
        );
      }
    }
    assertInheritedPair(omitted, provider, model, consultedSession);
    return { workspaceId, cwd, agentPreset, provider, model };
  }

  private async resolveScope(scope: AutomationScope) {
    const agent = this.ctx.agents.get(SessionId(scope.sessionId));
    if (agent === undefined)
      throw new AutomationRequestError(
        "自动化界面或工具需要一个存活的来源 Session。",
      );
    const cwd = agent.session.header.cwd;
    if (cwd === undefined)
      throw new AutomationRequestError("来源 Session 没有工作区目录。");
    const workspace = await this.ctx.workspaceRegistry.resolveByPath(cwd);
    if (workspace === undefined)
      throw new AutomationRequestError(
        "来源 Session 目录尚未注册为 DSH 工作区。",
      );
    const workspacePath = resolveWorkspacePath(this.ctx.workspaceRegistry, workspace, {
      onError: error => this.ctx.logger.warn(`dsh-automation: failed to resolve workspace directory: ${asMessage(error)}`),
    });
    if (workspacePath === undefined)
      throw new AutomationRequestError("无法读取来源工作区目录。");
    if (this.ctx.agents.get(SessionId(scope.sessionId)) !== agent) {
      throw new AutomationRequestError(
        "自动化界面或工具需要一个存活的来源 Session。",
      );
    }
    return { agent, workspace, workspacePath };
  }

  private async ownedDefinition(
    scope: AutomationScope,
    id: string,
  ): Promise<AutomationDefinition> {
    const definition = this.definitions.get(id);
    if (definition === undefined)
      throw new AutomationRequestError(`unknown automation '${id}'`);
    if (scope.hostWide !== true) {
      const { workspace } = await this.resolveScope(scope);
      if (definition.workspaceId !== workspace.id && scope.crossWorkspace !== true) {
        const targetWs = (this.ctx.workspaceRegistry as any)?.get?.(WorkspaceId(definition.workspaceId));
        const targetName = workspaceDisplayName(this.ctx.workspaceRegistry, targetWs, definition.workspaceId, {
          onError: error => this.ctx.logger.warn(`dsh-automation: failed to resolve workspace directory: ${asMessage(error)}`),
        });
        throw new AutomationRequestError(
          `该自动化属于工作区「${targetName}」（ID: ${definition.workspaceId}）。跨工作区操作请显式确认设置 cross_workspace: true，或切换到目标工作区会话执行。`,
        );
      }
    }
    return definition;
  }

  private requestPump(): void {
    if (this.stopping || !this.started) return;
    this.clearTimer();
    this.requested = true;
    if (this.pumpScheduled) return;
    this.pumpScheduled = true;
    void this.serialize(async () => {
      try {
        while (this.requested && !this.stopping) {
          this.requested = false;
          await this.pumpOnce();
        }
      } catch (error: unknown) {
        this.ctx.logger.warn(
          `dsh-automation: scheduler pump failed: ${asMessage(error)}`,
        );
        this.armRetryTimer();
      } finally {
        this.pumpScheduled = false;
      }
    }).catch((error: unknown) => {
      if (!this.stopping)
        this.ctx.logger.warn(
          `dsh-automation: scheduler admission failed: ${asMessage(error)}`,
        );
    });
  }

  private async pumpOnce(): Promise<void> {
    if (this.stopping) return;
    const now = toIso();
    const runsByAutomation = new Map<string, AutomationRun[]>();
    for (const [, run] of this.runs.entries()) {
      const related = runsByAutomation.get(run.automationId) ?? [];
      related.push(run);
      runsByAutomation.set(run.automationId, related);
    }
    for (const [, definition] of this.definitions.entries()) {
      if (definition.status !== "active") continue;
      await this.claimLatestDue(
        definition,
        now,
        runsByAutomation.get(definition.id) ?? [],
      );
    }
    if (this.stopping) return;
    await this.startQueuedRuns();
    if (this.stopping) return;
    this.armNextTimer(now);
  }

  private async claimLatestDue(
    definition: AutomationDefinition,
    now: string,
    related: readonly AutomationRun[],
  ): Promise<void> {
    const scheduledFor = latestDueOccurrence(definition.schedule, now);
    if (
      scheduledFor === null ||
      Date.parse(scheduledFor) <= Date.parse(definition.updatedAt)
    )
      return;
    if (
      related.some(
        (run) =>
          run.trigger === "schedule" && run.scheduledFor === scheduledFor,
      )
    )
      return;
    const candidate = createScheduledRun(definition, scheduledFor);
    if (this.runs.get(candidate.id) !== undefined) return;
    const limit = definition.sessionMode === "reuse" ? 1 : (definition.maxConcurrentRuns ?? 1);
    const overlapping = related.filter(
      (run) => run.status === "queued" || run.status === "running",
    ).length >= limit;
    const age = Date.parse(now) - Date.parse(scheduledFor);
    if (overlapping || age > this.config.misfireGraceMs) {
      const reason = overlapping
        ? { code: "overlap", message: "已达到该自动化的并发上限，本次已跳过。" }
        : {
            code: "misfire",
            message: "Host 恢复时已超出补跑窗口，本次已跳过。",
          };
      await this.runs.put(candidate.id, {
        ...candidate,
        status: "skipped",
        finishedAt: now,
        error: reason,
      });
      await this.pruneWorkspaceHistory(candidate.targetSnapshot.workspaceId);
      return;
    }
    await this.runs.put(candidate.id, candidate);
  }

  private async startQueuedRuns(): Promise<void> {
    if (this.stopping) return;
    const activeCounts = new Map<string, number>();
    for (const id of this.active.keys()) {
      const automationId = this.runs.get(id)?.automationId;
      if (automationId !== undefined) activeCounts.set(automationId, (activeCounts.get(automationId) ?? 0) + 1);
    }
    const candidates = [...this.runs.entries()]
      .map(([, run]) => run)
      .filter((run) => run.status === "queued" && !this.active.has(run.id))
      .sort(
        (left, right) =>
          Date.parse(left.scheduledFor) - Date.parse(right.scheduledFor),
      );
    const queued: AutomationRun[] = [];
    for (const run of candidates) {
      const count = activeCounts.get(run.automationId) ?? 0;
      const def = this.definitions.get(run.automationId);
      const limit = def?.sessionMode === "reuse" ? 1 : (def?.maxConcurrentRuns ?? 1);
      if (count >= limit) continue;
      activeCounts.set(run.automationId, count + 1);
      queued.push(run);
    }
    for (const run of queued) this.startRun(run);
  }

  private startRun(run: AutomationRun): void {
    const abort = new AbortController();
    const promise = this.executeRun(run, abort.signal)
      .catch(async (error: unknown) => {
        this.ctx.logger.warn(
          `dsh-automation: run '${run.id}' failed outside its execution boundary: ${asMessage(error)}`,
        );
        try {
          const current = this.runs.get(run.id);
          if (
            current === undefined ||
            (current.status !== "queued" && current.status !== "running")
          )
            return;
          await this.runs.put(run.id, {
            ...current,
            status: "failed",
            finishedAt: toIso(),
            error: { code: "executor_error", message: asMessage(error) },
            unread: true,
          });
        } catch (persistError: unknown) {
          this.ctx.logger.warn(
            `dsh-automation: failed to persist run failure: ${asMessage(persistError)}`,
          );
        }
      })
      .finally(() => {
        this.active.delete(run.id);
        this.requestPump();
      });
    this.active.set(run.id, { abort, promise });
  }

  private async resolveReusableAgent(
    workspaceId: string,
    expectedCwd: string,
    expectedAgentPreset: string | undefined,
    sessionId: string,
  ): Promise<any | undefined> {
    const trimmed = sessionId.trim();
    if (trimmed === "") return undefined;
    const registry = this.ctx.workspaceRegistry as {
      get?: (id: unknown) => any;
      archivedSessionIds?: readonly string[];
    };
    if (registry?.archivedSessionIds?.includes(trimmed)) return undefined;
    const ws = registry?.get?.(WorkspaceId(workspaceId));
    if (ws === undefined) return undefined;
    const wsPath = resolveWorkspacePath(registry, ws, {
      onError: error => this.ctx.logger.warn(`dsh-automation: failed to resolve workspace directory: ${asMessage(error)}`),
    });
    if (wsPath === undefined || wsPath !== expectedCwd) {
      return undefined;
    }
    if (!(await isWorkspaceDirectoryAvailable(registry, ws, wsPath, {
      onError: error => this.ctx.logger.warn(`dsh-automation: failed to check workspace availability: ${asMessage(error)}`),
    }))) {
      return undefined;
    }

    // 1. 优先尝试从活跃内存中获取 Live Agent
    const live = this.ctx.agents?.get?.(SessionId(trimmed));
    if (
      live !== undefined &&
      typeof live.whenIdle === "function" &&
      typeof live.followup === "function"
    ) {
      const sessionCwd =
        live.session?.header?.cwd ??
        live.session?.meta?.cwd ??
        (live as any).meta?.cwd;
      if (
        sessionCwd !== undefined &&
        sessionCwd !== expectedCwd &&
        sessionCwd !== wsPath
      ) {
        return undefined;
      }
      const sessionPreset =
        live.session?.header?.agentPreset ??
        live.session?.meta?.agentPreset ??
        (live as any).meta?.agentPreset;
      if (
        sessionPreset !== undefined &&
        expectedAgentPreset !== undefined &&
        sessionPreset !== expectedAgentPreset
      ) {
        return undefined;
      }
      return live;
    }

    // 2. 若宿主提供了 sessionController，尝试解析/唤醒会话
    const sessionController = (this.ctx as any).get?.("sessionController") ?? (this.ctx as any).sessionController;
    if (typeof sessionController?.resolveAgent === "function") {
      try {
        const resolved = await sessionController.resolveAgent(trimmed);
        if (resolved && !("error" in resolved)) {
          const agent = resolved.agent ?? resolved;
          const sessionCwd =
            agent?.session?.header?.cwd ??
            agent?.session?.meta?.cwd ??
            agent?.meta?.cwd;
          if (
            sessionCwd !== undefined &&
            sessionCwd !== expectedCwd &&
            sessionCwd !== wsPath
          ) {
            return undefined;
          }
          const sessionPreset =
            agent?.session?.header?.agentPreset ??
            agent?.session?.meta?.agentPreset ??
            agent?.meta?.agentPreset;
          if (
            sessionPreset !== undefined &&
            expectedAgentPreset !== undefined &&
            sessionPreset !== expectedAgentPreset
          ) {
            return undefined;
          }
          return agent;
        }
      } catch {
        return undefined;
      }
    }

    return undefined;
  }

  private async canResumeSession(
    workspaceId: string,
    expectedCwd: string,
    expectedAgentPreset: string | undefined,
    sessionId: string,
    boundPreset?: string | null | undefined,
  ): Promise<boolean> {
    const trimmed = sessionId.trim();
    if (trimmed === "") return false;
    if (!trimmed.startsWith(AUTOMATION_SESSION_PREFIX)) return false;
    if (
      typeof this.ctx.agents?.resume !== "function" &&
      typeof (this.ctx as any).sessionController?.resolveAgent !== "function"
    ) {
      return false;
    }

    const registry = this.ctx.workspaceRegistry as {
      get?: (id: unknown) => any;
      archivedSessionIds?: readonly string[];
    };
    if (registry?.archivedSessionIds?.includes(trimmed)) return false;
    const ws = registry?.get?.(WorkspaceId(workspaceId));
    if (ws === undefined) return false;
    const wsPath = resolveWorkspacePath(registry, ws, {
      onError: error => this.ctx.logger.warn(`dsh-automation: failed to resolve workspace directory: ${asMessage(error)}`),
    });
    if (wsPath === undefined || wsPath !== expectedCwd) {
      return false;
    }
    if (!(await isWorkspaceDirectoryAvailable(registry, ws, wsPath, {
      onError: error => this.ctx.logger.warn(`dsh-automation: failed to check workspace availability: ${asMessage(error)}`),
    }))) {
      return false;
    }

    if (
      boundPreset !== undefined &&
      boundPreset !== null &&
      expectedAgentPreset !== undefined &&
      boundPreset !== expectedAgentPreset
    ) {
      return false;
    }

    const session = this.ctx.sessions?.get?.(SessionId(trimmed));
    if (session !== undefined) {
      const sessionCwd =
        session.header?.cwd ??
        session.meta?.cwd ??
        (session as any).cwd;
      if (
        sessionCwd !== undefined &&
        sessionCwd !== expectedCwd &&
        sessionCwd !== wsPath
      ) {
        return false;
      }
      const sessionPreset =
        session.header?.agentPreset ??
        session.meta?.agentPreset ??
        (session as any).agentPreset;
      if (
        sessionPreset !== undefined &&
        expectedAgentPreset !== undefined &&
        sessionPreset !== expectedAgentPreset
      ) {
        return false;
      }
    }
    return true;
  }

  private async executeRun(
    run: AutomationRun,
    signal: AbortSignal,
  ): Promise<void> {
    const definition = this.definitions.get(run.automationId);
    if (definition === undefined) {
      await this.runs.put(run.id, {
        ...run,
        status: "failed",
        finishedAt: toIso(),
        error: {
          code: "definition_deleted",
          message: "自动化定义在本次运行启动前已被删除。",
        },
      });
      await this.pruneWorkspaceHistory(run.targetSnapshot.workspaceId);
      return;
    }
    const startedAt = toIso();
    let sessionId: string;
    let reusedAgent: any | undefined;
    let resumeSession = false;
    if (
      definition.sessionMode === "reuse" &&
      typeof definition.activeSessionId === "string" &&
      definition.activeSessionId.trim() !== ""
    ) {
      reusedAgent = await this.resolveReusableAgent(
        definition.workspaceId,
        definition.cwd,
        definition.agentPreset,
        definition.activeSessionId,
      );
      if (reusedAgent !== undefined) {
        sessionId = definition.activeSessionId;
      } else if (
        await this.canResumeSession(
          definition.workspaceId,
          definition.cwd,
          definition.agentPreset,
          definition.activeSessionId,
          definition.activeSessionPreset,
        )
      ) {
        sessionId = definition.activeSessionId;
        resumeSession = true;
      } else {
        sessionId = `${AUTOMATION_SESSION_PREFIX}${randomUUID()}`;
      }
    } else {
      sessionId = `${AUTOMATION_SESSION_PREFIX}${randomUUID()}`;
    }

    const running: AutomationRun = {
      ...run,
      status: "running",
      startedAt,
      sessionId,
    };
    await this.runs.put(run.id, running);
    const previousActiveSessionId = definition.activeSessionId;
    const previousActiveSessionPreset = definition.activeSessionPreset;
    let didEarlyBind = false;
    if (definition.sessionMode === "reuse") {
      const latestDef = this.definitions.get(definition.id);
      if (
        latestDef !== undefined &&
        (latestDef.activeSessionId !== sessionId ||
          latestDef.activeSessionPreset !== definition.agentPreset)
      ) {
        const updatedDef = bindDefinitionSession(
          latestDef,
          sessionId,
          definition.agentPreset,
          toIso(),
        );
        await this.definitions.put(latestDef.id, updatedDef);
        didEarlyBind = true;
      }
      await this.adoptSession(sessionId).catch(() => undefined);
    }
    const completion = await executeAutomationRun(this.ctx, definition, run, {
      runTimeoutMs: this.config.runTimeoutMs,
      sessionId,
      signal,
      reusedAgent,
      resumeSession,
    });
    const finishedAt = toIso();
    const effectiveSessionId =
      typeof completion.sessionId === "string" && completion.sessionId !== ""
        ? completion.sessionId
        : undefined;
    await this.runs.update(run.id, (current) => ({
      ...current,
      status: completion.status,
      sessionId: effectiveSessionId ?? null,
      finishedAt,
      summary: completion.summary ?? null,
      error: completion.error ?? null,
      unread: true,
    }));
    if (effectiveSessionId !== undefined) {
      await this.adoptSession(effectiveSessionId).catch(() => undefined);
      if (definition.sessionMode === "reuse") {
        const latestDef = this.definitions.get(definition.id);
        if (
          latestDef !== undefined &&
          (latestDef.activeSessionId !== effectiveSessionId ||
            latestDef.activeSessionPreset !== definition.agentPreset)
        ) {
          const updatedDef = bindDefinitionSession(
            latestDef,
            effectiveSessionId,
            definition.agentPreset,
            toIso(),
          );
          await this.definitions.put(latestDef.id, updatedDef);
        }
      }
    } else if (didEarlyBind) {
      const latestDef = this.definitions.get(definition.id);
      if (latestDef !== undefined && latestDef.activeSessionId === sessionId) {
        const revertedDef = bindDefinitionSession(
          latestDef,
          previousActiveSessionId ?? null,
          previousActiveSessionPreset,
          toIso(),
        );
        await this.definitions.put(latestDef.id, revertedDef);
      }
    }
    await this.pruneWorkspaceHistory(run.targetSnapshot.workspaceId);
  }

  private armNextTimer(now: string): void {
    if (this.stopping) return;
    let target: number | undefined;
    for (const [, definition] of this.definitions.entries()) {
      if (definition.status !== "active") continue;
      const next = nextOccurrence(definition.schedule, now);
      if (next === null) continue;
      const candidate = Date.parse(next);
      if (target === undefined || candidate < target) target = candidate;
    }
    if (target === undefined) return;
    const delay = Math.max(
      1,
      Math.min(target - Date.parse(now), MAX_TIMER_DELAY_MS),
    );
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.requestPump();
    }, delay);
  }

  private armRetryTimer(): void {
    if (this.stopping || this.timer !== undefined) return;
    const delay = Math.max(
      1_000,
      Math.min(60_000, this.config.misfireGraceMs || 60_000),
    );
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.requestPump();
    }, delay);
  }

  private clearTimer(): void {
    if (this.timer === undefined) return;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private serialize<T>(
    operation: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (this.stopping) return Promise.reject(new Error("自动化服务正在停止。"));
    if (signal?.aborted === true)
      return Promise.reject(new Error("自动化请求已取消。"));
    const result = this.operationTail.then(async () => {
      throwIfCancelled(signal);
      return operation();
    });
    this.operationTail = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  private permissionPresets(): PermissionPresetService {
    return (
      this.ctx as Context & { permissionPresets: PermissionPresetService }
    ).permissionPresets;
  }

  private requirePermission(input?: PermissionPreset): PermissionPreset {
    const presets = this.permissionPresets();
    if (input === undefined) return this.defaultPermission();
    const value = normalizePermissionPreset(input, presets.names);
    if (value === undefined)
      throw new AutomationRequestError(`unknown permission preset '${input}'`);
    return value;
  }

  /** 把旧版 full-access 及已移除的预设收敛到 Host 当前可用列表。 */
  private async migratePermissionPresets(): Promise<void> {
    const presets = this.permissionPresets();
    const fallback = this.defaultPermission();
    for (const [id, definition] of this.definitions.entries()) {
      const permissionPreset =
        normalizePermissionPreset(definition.permissionPreset, presets.names) ??
        fallback;
      if (permissionPreset === definition.permissionPreset) continue;
      await this.definitions.put(id, { ...definition, permissionPreset });
    }
    for (const [id, run] of this.runs.entries()) {
      const permissionPreset =
        normalizePermissionPreset(
          run.targetSnapshot.permissionPreset,
          presets.names,
        ) ?? fallback;
      if (permissionPreset === run.targetSnapshot.permissionPreset) continue;
      await this.runs.put(id, {
        ...run,
        targetSnapshot: { ...run.targetSnapshot, permissionPreset },
      });
    }
  }

  private async recoverInterruptedRuns(): Promise<void> {
    const finishedAt = toIso();
    for (const [id, run] of this.runs.entries()) {
      // queued 已在上次进程完成准入，启动后的调度泵会继续领取且不再应用 misfireGraceMs；
      // 只有 running 代表宿主中断了执行。
      if (run.status !== "running") continue;
      await this.runs.put(id, {
        ...run,
        status: "failed",
        finishedAt,
        error: {
          code: "host_interrupted",
          message: "DSH Host 在本次运行到达终态前停止。",
        },
        unread: true,
      });
    }
  }

  private async pruneWorkspaceHistory(workspaceId: string): Promise<void> {
    const terminalByAutomation = new Map<string, AutomationRun[]>();
    for (const run of [...this.runs.entries()]
      .map(([, run]) => run)
      .filter(
        (run) =>
          run.targetSnapshot.workspaceId === workspaceId &&
          run.status !== "queued" &&
          run.status !== "running",
      )) {
      const existing = terminalByAutomation.get(run.automationId) ?? [];
      existing.push(run);
      terminalByAutomation.set(run.automationId, existing);
    }
    for (const terminal of terminalByAutomation.values()) {
      terminal.sort(compareRuns);
      for (const run of terminal.slice(this.config.historyLimit))
        await this.runs.delete(run.id);
    }
  }

  private async pruneAllHistory(): Promise<void> {
    const workspaces = new Set(
      [...this.runs.entries()].map(([, run]) => run.targetSnapshot.workspaceId),
    );
    for (const workspaceId of workspaces)
      await this.pruneWorkspaceHistory(workspaceId);
  }
}

/** 兼容新版快照 header.id 和旧版顶层 id，不把异常值转换为字符串。 */
function readListedSessionId(item: unknown): string | undefined {
  if (typeof item !== "object" || item === null) return undefined;
  const value = item as { id?: unknown; header?: unknown };
  const header =
    typeof value.header === "object" && value.header !== null
      ? (value.header as { id?: unknown })
      : undefined;
  for (const id of [header?.id, value.id]) {
    if (typeof id === "string" && id.trim() !== "") return id;
  }
  return undefined;
}

/** 校验并分离宿主模型 badge（兼容字符串或 LocalizedText）；缺失或无效时安全忽略。 */
function normalizeModelBadge(raw: unknown): ModelBadge | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return undefined;
  }
  const candidate = raw as { text?: unknown; tone?: unknown };
  if (
    candidate.tone !== "neutral" &&
    candidate.tone !== "info" &&
    candidate.tone !== "success" &&
    candidate.tone !== "warning"
  ) {
    return undefined;
  }
  if (typeof candidate.text === "string") {
    return candidate.text.trim() === ""
      ? undefined
      : { text: candidate.text, tone: candidate.tone };
  }
  if (
    typeof candidate.text === "object" &&
    candidate.text !== null &&
    !Array.isArray(candidate.text)
  ) {
    const entries = Object.entries(candidate.text).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    );
    if (entries.length === 0) return undefined;
    const localized = Object.fromEntries(entries) as Record<string, string>;
    const en = localized.en ?? entries[0]?.[1] ?? "";
    if (Object.values(localized).every((value) => value.trim() === "")) {
      return undefined;
    }
    return {
      text: { ...localized, en },
      tone: candidate.tone,
    };
  }
  return undefined;
}

async function collectModelOptions(ctx: Context): Promise<{
  readonly models: ModelOption[];
  readonly failures: ModelCatalogFailure[];
  readonly defaultModel: ModelOption | null;
}> {
  const found: ModelOption[] = [];
  const failures: ModelCatalogFailure[] = [];
  const seen = new Set<string>();
  const push = (item: ModelOption): void => {
    const { provider, model } = item;
    if (provider === "" || model === "") return;
    const key = `${provider}::${model}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push(item);
  };

  const current = ctx.agentDefaultModel?.currentSelection?.() ?? null;
  const llm = (
    ctx as Context & {
      llm?: {
        listProviders?: () => readonly {
          id?: string;
          provider?: string;
          name?: string;
        }[];
        listModels?: (
          provider: string,
        ) => Promise<
          readonly {
            id?: string;
            name?: string;
            description?: string;
            badge?: unknown;
          }[]
        >;
        resolveModelInfo?: (
          provider: string,
          model: string,
        ) => Promise<{
          description?: string;
          badge?: unknown;
          reasoning?: {
            efforts: readonly {
              id: string;
              name: string;
              description?: string;
            }[];
            defaultEffort?: string;
          };
        }>;
      };
    }
  ).llm;
  for (const item of llm?.listProviders?.() ?? []) {
    const provider = String(item.id ?? item.provider ?? "");
    if (provider === "") continue;
    const providerLabel = String(item.name ?? provider);
    try {
      const models = (await llm?.listModels?.(provider)) ?? [];
      const entries = await Promise.all(
        models.map(
          async (model: {
            id?: string;
            name?: string;
            description?: string;
            badge?: unknown;
          }): Promise<ModelOption | null> => {
            const modelId = String(model.id ?? "");
            if (modelId === "") return null;
            const resolved =
              llm?.resolveModelInfo === undefined
                ? undefined
                : await llm.resolveModelInfo(provider, modelId);
            const badge = normalizeModelBadge(resolved?.badge ?? model.badge);
            const reasoning =
              resolved?.reasoning === undefined
                ? undefined
                : {
                    efforts: resolved.reasoning.efforts.map(
                      (effort: {
                        id: string;
                        name: string;
                        description?: string;
                      }) => ({
                        id: String(effort.id),
                        name: String(effort.name),
                        ...(effort.description === undefined
                          ? {}
                          : { description: String(effort.description) }),
                      }),
                    ),
                    ...(resolved.reasoning.defaultEffort === undefined
                      ? {}
                      : {
                          defaultEffort: String(
                            resolved.reasoning.defaultEffort,
                          ),
                        }),
                  };
            return {
              provider,
              providerLabel,
              model: modelId,
              label:
                model.name?.trim() || prettyModelLabel({}, provider, modelId),
              ...((resolved?.description ?? model.description) === undefined
                ? {}
                : {
                    description: String(
                      resolved?.description ?? model.description,
                    ),
                  }),
              ...(badge === undefined ? {} : { badge }),
              ...(reasoning === undefined ? {} : { reasoning }),
            };
          },
        ),
      );
      for (const entry of entries) {
        if (entry !== null) push(entry);
      }
    } catch (error) {
      failures.push({
        provider,
        providerLabel,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const defaultModel =
    current === null
      ? (found[0] ?? null)
      : (found.find(
          (item) =>
            item.provider === current.provider && item.model === current.model,
        ) ??
        found[0] ??
        null);
  return { models: found, failures, defaultModel };
}

function prettyModelLabel(
  _item: any,
  _provider: string,
  model: string,
): string {
  return (
    model
      .split(/[-_]/g)
      .map((part) => {
        if (part.toLowerCase() === "deepseek") return "DeepSeek";
        if (/^v\d/i.test(part))
          return part.slice(0, 1).toUpperCase() + part.slice(1);
        if (part === "") return part;
        return part.slice(0, 1).toUpperCase() + part.slice(1);
      })
      .join("-") || model
  );
}

function collectSkillOptions(): {
  readonly id: string;
  readonly name: string;
}[] {
  const seen = new Set<string>();
  const skills: { readonly id: string; readonly name: string }[] = [];
  const home =
    process.env.USERPROFILE?.trim() || process.env.HOME?.trim() || homedir();
  const roots = [
    join(process.env.DSH_HOME?.trim() || join(home, ".dsh"), "skills"),
    join(home, ".dsh", "skills"),
    join(
      process.env.DSH_AGENTS_HOME?.trim() || join(home, ".agents"),
      "skills",
    ),
    join(home, ".agents", "skills"),
  ];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    let entries: import("node:fs").Dirent[] = [];
    try {
      entries = readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (entry.isDirectory()) {
        const id = entry.name;
        if (seen.has(id)) continue;
        seen.add(id);
        skills.push({
          id,
          name: readSkillTitle(join(root, id, "SKILL.md")) ?? id,
        });
      } else if (entry.name.endsWith(".md")) {
        const id = entry.name.replace(/\.md$/i, "");
        if (id === "" || seen.has(id)) continue;
        seen.add(id);
        skills.push({ id, name: readSkillTitle(join(root, entry.name)) ?? id });
      }
    }
  }
  return skills;
}

function readSkillTitle(file: string): string | undefined {
  if (!existsSync(file)) return undefined;
  try {
    const text = readFileSync(file, "utf8");
    const match = text.match(/^name:\s*(.+)$/m);
    const value = match?.[1]?.trim();
    return value === "" ? undefined : value;
  } catch {
    return undefined;
  }
}
