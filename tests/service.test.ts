import assert from "node:assert/strict";
import test from "node:test";
import { createDefinition, createManualRun } from "../src/domain.ts";
import { AutomationService, AUTOMATION_SESSION_PREFIX, type AutomationConfig } from "../src/service.ts";
import type { AutomationDefinition, AutomationRun } from "../src/types.ts";
import { registerAutomationTools } from "../src/tools.ts";

const permissionPresets = {
  names: ["read-only", "workspace-write", "danger-full-access"],
  defaultPreset: "workspace-write",
  optionOf: (value: string) => ({ value, name: value }),
  set() {},
};

class MemoryTable<V> {
  private readonly values = new Map<string, V>();
  beforeMutation?: (kind: "put" | "update", key: string) => Promise<void>;
  get(key: string): V | undefined {
    return this.values.get(key);
  }
  entries(): IterableIterator<[string, V]> {
    return this.values.entries();
  }
  keys(): IterableIterator<string> {
    return this.values.keys();
  }
  get size(): number {
    return this.values.size;
  }
  setNow(key: string, value: V): void {
    this.values.set(key, value);
  }
  async put(key: string, value: V): Promise<void> {
    await this.beforeMutation?.("put", key);
    this.values.set(key, value);
  }
  async delete(key: string): Promise<boolean> {
    return this.values.delete(key);
  }
  async update(key: string, transform: (current: V) => V): Promise<V> {
    await this.beforeMutation?.("update", key);
    const current = this.values.get(key);
    if (current === undefined) throw new Error(`missing ${key}`);
    const next = transform(current);
    this.values.set(key, next);
    return next;
  }
}

function config(overrides: Partial<AutomationConfig> = {}): AutomationConfig {
  return {
    runTimeoutMs: 60_000,
    misfireGraceMs: 15 * 60_000,
    historyLimit: 3,
    ...overrides,
  };
}

function makeService(
  initial: {
    definitions?: AutomationDefinition[];
    runs?: AutomationRun[];
  } = {},
  overrides: Partial<AutomationConfig> = {},
  ctxOverrides: Record<string, unknown> = {},
) {
  const definitions = new MemoryTable<AutomationDefinition>();
  const runs = new MemoryTable<AutomationRun>();
  for (const item of initial.definitions ?? [])
    void definitions.put(item.id, item);
  for (const item of initial.runs ?? []) void runs.put(item.id, item);
  const agent = {
    session: {
      header: { cwd: "D:\\work\\demo", agentPreset: "standard" },
      requestHeader: () => ({ config: { provider: "deepseek", model: "v4" } }),
    },
    ctx: {},
  };
  const ctx = {
    permissionPresets,
    logger: { warn() {} },
    storageDomain: {
      async open() {
        return {
          name: "dsh_automation",
          table(name: string) {
            return name === "definitions" ? definitions : runs;
          },
          async close() {},
        };
      },
    },
    agents: {
      get() {
        return agent;
      },
    },
    workspaceRegistry: {
      get(id: unknown) {
        return String(id) === "ws_1"
          ? { id: "ws_1", title: "demo", path: "D:\\work\\demo" }
          : undefined;
      },
      async resolveByPath(path: string) {
        return path === "D:\\work\\demo"
          ? { id: "ws_1", title: "demo", path: "D:\\work\\demo" }
          : undefined;
      },
    },
    agentDefaultModel: {
      currentSelection: () => ({ provider: "deepseek", model: "v4" }),
    },
    agentPresets: { composedPreset: () => "standard" },
    ...ctxOverrides,
  };
  return AutomationService.open(ctx as never, config(overrides)).then(
    async (service) => {
      Object.assign(service as any, { definitions, runs });
      return { service, definitions, runs };
    },
  );
}

function sampleDefinition(
  overrides: Partial<AutomationDefinition> = {},
): AutomationDefinition {
  return createDefinition({
    id: "automation_1",
    name: "每日检查",
    prompt: "检查测试",
    schedule: { kind: "once", at: "2026-08-16T01:00:00.000Z", timeZone: "UTC" },
    workspaceId: "ws_1",
    cwd: "D:\\work\\demo",
    agentPreset: "standard",
    createdBy: { kind: "web", sessionId: "session_1" },
    now: "2026-08-16T00:00:00.000Z",
    ...overrides,
  });
}

test("Agent 工具可固定、修复和清空模型目标，省略字段保留原值", async () => {
  const { service, definitions } = await makeService();
  const tools = new Map<string, any>();
  const agent = {
    id: "session_1",
    ctx: { tools: { register(tool: any) { tools.set(tool.name, tool); return () => {}; } } },
  };
  const dispose = registerAutomationTools(service, agent);
  const context = { agent, signal: new AbortController().signal };
  const base = { name: "检查", prompt: "检查测试", kind: "interval", every_minutes: 10, time_zone: "UTC" };
  const target = (value: any) => [value.provider, value.model, value.reasoningEffort];
  try {
    const created = await tools.get("automation_create").execute({ ...base, provider: "custom", model: "old-model", reasoning_effort: "high" }, context);
    assert.equal(created.ok, true);
    const id = created.automation.id;
    assert.deepEqual(target(created.automation), ["custom", "old-model", "high"]);
    assert.deepEqual(target(definitions.get(id)), ["custom", "old-model", "high"]);

    const repaired = await tools.get("automation_update").execute({ id, provider: "custom", model: "new-model", reasoning_effort: "low" }, context);
    assert.equal(repaired.ok, true);
    assert.deepEqual(target(repaired.automation), ["custom", "new-model", "low"]);
    const renamed = await tools.get("automation_update").execute({ id, name: "改名" }, context);
    assert.deepEqual(target(renamed.automation), ["custom", "new-model", "low"]);

    const cleared = await tools.get("automation_update").execute({ id, provider: null, model: null, reasoning_effort: null }, context);
    assert.equal(cleared.ok, true);
    assert.deepEqual(target(cleared.automation), [null, null, null]);
    assert.deepEqual(target(definitions.get(id)), [null, null, null]);
    const listing = await tools.get("automation_list").execute({}, context);
    assert.deepEqual(target(listing.automations.find((item: any) => item.id === id)), [null, null, null]);

    // 列表默认不回显 prompt 全文，只给字数；需要原文时显式 include_prompt
    const briefed = listing.automations.find((item: any) => item.id === id);
    assert.equal(briefed.prompt, undefined);
    assert.equal(briefed.promptChars, base.prompt.length);
    const listingWithPrompt = await tools.get("automation_list").execute({ include_prompt: true }, context);
    assert.equal(
      listingWithPrompt.automations.find((item: any) => item.id === id).prompt,
      base.prompt,
    );

    const inherited = await tools.get("automation_create").execute(base, context);
    assert.deepEqual(target(inherited.automation), ["deepseek", "v4", undefined]);
    const global = await tools.get("automation_create").execute({ ...base, provider: null, model: null }, context);
    assert.deepEqual(target(global.automation), [null, null, undefined]);
  } finally {
    dispose();
    await service.dispose();
  }
});

test("Agent 精简列表在两种正文模式下保留任务配置", async () => {
  const definition = sampleDefinition({ maxConcurrentRuns: 3, permissionPreset: "read-only" });
  const { service } = await makeService({ definitions: [definition] });
  const tools = new Map<string, any>();
  const agent = {
    id: "session_1",
    ctx: { tools: { register(tool: any) { tools.set(tool.name, tool); return () => {}; } } },
  };
  const dispose = registerAutomationTools(service, agent);
  try {
    const context = { agent, signal: new AbortController().signal };
    for (const includePrompt of [false, true]) {
      const result = await tools.get("automation_list").execute({ include_prompt: includePrompt }, context);
      assert.equal(result.ok, true);
      const item = result.automations.find((entry: any) => entry.id === definition.id);
      assert.deepEqual(
        [item.maxConcurrentRuns, item.cwd, item.permissionPreset],
        [3, definition.cwd, "read-only"],
      );
      assert.equal(item.prompt, includePrompt ? definition.prompt : undefined);
    }
  } finally {
    dispose();
    await service.dispose();
  }
});

test("Web 指定工作区创建时显式 null 不被全局模型覆盖", async () => {
  const { service } = await makeService();
  try {
    const definition = await service.create({ sessionId: "session_1", creatorKind: "web", hostWide: true }, {
      name: "跟随全局", prompt: "检查测试", workspaceId: "ws_1",
      schedule: { kind: "interval", everyMinutes: 10, anchor: new Date().toISOString(), timeZone: "UTC" },
      provider: null, model: null, reasoningEffort: null,
    });
    assert.equal(definition.provider, null);
    assert.equal(definition.model, null);
    assert.equal(definition.reasoningEffort, null);
  } finally {
    await service.dispose();
  }
});

test("创建和更新拒绝不完整模型配对且不写库，切换模型清除陈旧推理等级", async () => {
  const { service, definitions } = await makeService();
  const scope = { sessionId: "session_1", creatorKind: "agent" as const };
  const base = { name: "检查", prompt: "检查", schedule: { kind: "daily" as const, time: "09:00", timeZone: "UTC" } };
  try {
    const saved = await service.create(scope, { ...base, provider: "deepseek", model: "v4", reasoningEffort: "high" });
    for (const partial of [
      { provider: "pi-ai" }, { model: "gemini" }, { provider: null }, { model: null },
      { provider: "pi-ai", model: null }, { provider: null, model: "gemini" },
      { provider: "", model: "gemini" }, { provider: "pi-ai", model: "  " },
    ]) {
      await assert.rejects(service.create(scope, { ...base, ...partial }), /provider 与 model 必须同时/);
      await assert.rejects(service.create({ ...scope, hostWide: true }, { ...base, workspaceId: "ws_1", ...partial }), /provider 与 model 必须同时/);
      await assert.rejects(service.update(scope, saved.id, partial), /provider 与 model 必须同时/);
      assert.equal(definitions.size, 1);
      assert.deepEqual(definitions.get(saved.id), saved);
    }
    const unchanged = await service.update(scope, saved.id, { provider: "deepseek", model: "v4" });
    assert.equal(unchanged.reasoningEffort, "high");
    const changed = await service.update(scope, saved.id, { provider: "pi-ai", model: "gemini" });
    assert.equal(changed.reasoningEffort, null);
    const explicit = await service.update(scope, saved.id, { provider: "deepseek", model: "v4", reasoningEffort: "low" });
    assert.equal(explicit.reasoningEffort, "low");
    const global = await service.update(scope, saved.id, { provider: null, model: null });
    assert.equal(global.reasoningEffort, null);
  } finally { await service.dispose(); }
});

function selectionAgent(config: Record<string, unknown>) {
  const agent = {
    session: {
      header: { cwd: "D:\\work\\demo", agentPreset: "standard" },
      requestHeader: () => ({ config }),
    },
    ctx: {},
  };
  return { get: () => agent };
}

test("省略模型时整对继承，保存时去掉空白，不拼接不同来源", async () => {
  const scope = { sessionId: "session_1", creatorKind: "agent" as const };
  const base = { name: "检查", prompt: "检查", schedule: { kind: "daily" as const, time: "09:00", timeZone: "UTC" } };
  const partial = await makeService({}, {}, {
    agents: selectionAgent({ provider: "antigravity", model: "  " }),
    agentDefaultModel: { currentSelection: () => ({ provider: " deepseek ", model: " v4 " }) },
  });
  try {
    const inherited = await partial.service.create(scope, base);
    assert.deepEqual([inherited.provider, inherited.model], ["deepseek", "v4"]);
  } finally { await partial.service.dispose(); }

  const sessionWins = await makeService({}, {}, {
    agents: selectionAgent({ provider: " antigravity ", model: " gemini " }),
    agentDefaultModel: { currentSelection: () => ({ provider: "deepseek", model: "v4" }) },
  });
  try {
    const inherited = await sessionWins.service.create(scope, base);
    assert.deepEqual([inherited.provider, inherited.model], ["antigravity", "gemini"]);
  } finally { await sessionWins.service.dispose(); }

  const missing = await makeService({}, {}, {
    agents: selectionAgent({ provider: "antigravity" }),
    agentDefaultModel: { currentSelection: () => ({ provider: "deepseek" }) },
  });
  try {
    await assert.rejects(missing.service.create(scope, base), /当前会话和全局选择都没有完整的模型配对/);
    assert.equal(missing.definitions.size, 0);
    const followed = await missing.service.create(scope, { ...base, provider: null, model: null });
    assert.equal(followed.provider, null);
    assert.equal(followed.model, null);
    await assert.rejects(
      missing.service.create({ ...scope, creatorKind: "web", hostWide: true }, { ...base, workspaceId: "ws_1" }),
      /全局选择没有完整的模型配对/,
    );
  } finally { await missing.service.dispose(); }

  const { service } = await makeService();
  try {
    const created = await service.create(scope, { ...base, provider: " pi-ai ", model: " gemini ", reasoningEffort: "high" });
    assert.deepEqual([created.provider, created.model, created.reasoningEffort], ["pi-ai", "gemini", "high"]);
    const kept = await service.update(scope, created.id, { provider: " pi-ai ", model: " gemini " });
    assert.equal(kept.provider, "pi-ai");
    assert.equal(kept.model, "gemini");
    assert.equal(kept.reasoningEffort, "high");
  } finally { await service.dispose(); }
});

test("Agent 列表提供模型 ID、推理等级、全局选择和目录故障", async () => {
  const { service } = await makeService({}, {}, {
    llm: {
      listProviders: () => [{ id: "deepseek" }, { id: "offline" }],
      async listModels(provider: string) {
        if (provider === "offline") throw new Error("catalog offline");
        return [{ id: "v4", name: "V4" }];
      },
      async resolveModelInfo() { return { reasoning: { efforts: [{ id: "low", name: "Low" }], defaultEffort: "low" } }; },
    },
  });
  const tools = new Map<string, any>();
  const agent = { id: "session_1", ctx: { tools: { register(tool: any) { tools.set(tool.name, tool); return () => {}; } } } };
  const dispose = registerAutomationTools(service, agent);
  try {
    const result = await tools.get("automation_list").execute({}, { agent, signal: new AbortController().signal });
    assert.equal(result.ok, true);
    assert.equal(result.models[0].provider, "deepseek");
    assert.equal(result.models[0].model, "v4");
    assert.deepEqual(result.models[0].reasoning.efforts, [{ id: "low", name: "Low" }]);
    assert.equal(result.defaultModel.model, "v4");
    assert.equal(result.modelFailures[0].provider, "offline");
  } finally { dispose(); await service.dispose(); }
});

test("运行历史只回最近 20 条精简记录，不带 promptSnapshot", async () => {
  const definition = sampleDefinition({ name: "批量检查" });
  const { service, runs } = await makeService({ definitions: [definition] });
  const tools = new Map<string, any>();
  const agent = {
    id: "session_1",
    ctx: { tools: { register(tool: any) { tools.set(tool.name, tool); return () => {}; } } },
  };
  const dispose = registerAutomationTools(service, agent);
  try {
    for (let index = 0; index < 25; index++) {
      const run = createManualRun(definition, `2026-08-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`);
      await runs.put(run.id, {
        ...run,
        status: "succeeded",
        summary: "s".repeat(400),
        sessionId: "sess_1",
        unread: true,
      });
    }

    const listed = await tools.get("automation_runs").execute({}, { agent, signal: new AbortController().signal });
    assert.equal(listed.ok, true);
    assert.equal(listed.total, 25);
    assert.equal(listed.runs.length, 20);
    assert.equal(listed.truncated, true);
    assert.equal(listed.runs[0].scheduledFor, "2026-08-25T00:00:00.000Z");
    assert.equal(listed.runs[0].promptSnapshot, undefined);
    assert.equal(listed.runs[0].targetSnapshot, undefined);
    assert.equal(listed.runs[0].summary.length, 241);

    const filtered = await tools.get("automation_runs").execute(
      { automation_id: "automation_missing", limit: 5 },
      { agent, signal: new AbortController().signal },
    );
    assert.equal(filtered.total, 0);
    assert.equal(filtered.runs.length, 0);
    assert.equal(filtered.truncated, false);
  } finally { dispose(); await service.dispose(); }
});

test("重启后只把遗留 running 标记为 host_interrupted，并保留尚未启动的 queued", async () => {
  const definition = sampleDefinition();
  const { runs } = await makeService({
    definitions: [definition],
    runs: [
      {
        version: 1,
        id: "run_old",
        automationId: definition.id,
        definitionRevision: 1,
        occurrenceKey: "k",
        trigger: "schedule",
        scheduledFor: "2026-08-16T00:30:00.000Z",
        status: "running",
        promptSnapshot: definition.prompt,
        targetSnapshot: {
          workspaceId: definition.workspaceId,
          cwd: definition.cwd,
          agentPreset: definition.agentPreset,
          provider: null,
          model: null,
          permissionPreset: "read-only",
        },
        sessionId: "sess",
        startedAt: "2026-08-16T00:30:00.000Z",
        finishedAt: null,
        summary: null,
        error: null,
        unread: true,
      },
      {
        version: 1,
        id: "run_queued",
        automationId: definition.id,
        definitionRevision: 1,
        occurrenceKey: "queued",
        trigger: "manual",
        scheduledFor: "2026-08-16T00:31:00.000Z",
        status: "queued",
        promptSnapshot: definition.prompt,
        targetSnapshot: {
          workspaceId: definition.workspaceId,
          cwd: definition.cwd,
          agentPreset: definition.agentPreset,
          provider: null,
          model: null,
          permissionPreset: "read-only",
        },
        sessionId: null,
        startedAt: null,
        finishedAt: null,
        summary: null,
        error: null,
        unread: false,
      },
    ],
  });
  const recovered = runs.get("run_old");
  assert.equal(recovered?.status, "failed");
  assert.equal(recovered?.error?.code, "host_interrupted");
  assert.equal(runs.get("run_queued")?.status, "queued");
  assert.equal(runs.get("run_queued")?.error, null);
});

test("重启后调度泵会领取已准入的 queued，且不按 misfire 窗口重新判定", async () => {
  const definition = sampleDefinition();
  let resolveWorkspaceStatus: ((status: string) => void) | undefined;
  const workspaceStatus = new Promise<string>((resolve) => {
    resolveWorkspaceStatus = resolve;
  });
  const { service, runs } = await makeService(
    {
      definitions: [definition],
      runs: [
        {
          version: 1,
          id: "run_queued",
          automationId: definition.id,
          definitionRevision: 1,
          occurrenceKey: "queued",
          trigger: "schedule",
          scheduledFor: "2026-08-16T01:00:00.000Z",
          status: "queued",
          promptSnapshot: definition.prompt,
          targetSnapshot: {
            workspaceId: definition.workspaceId,
            cwd: definition.cwd,
            agentPreset: definition.agentPreset,
            provider: null,
            model: null,
            permissionPreset: "read-only",
          },
          sessionId: null,
          startedAt: null,
          finishedAt: null,
          summary: null,
          error: null,
          unread: false,
        },
      ],
    },
    {},
    {
      workspaceRegistry: {
        get(id: unknown) {
          if (String(id) !== "ws_1") return undefined;
          return {
            id: "ws_1",
            title: "demo",
            path: "D:\\work\\demo",
            status: async () => workspaceStatus,
          };
        },
      },
    },
  );

  try {
    service.start();
    for (
      let attempt = 0;
      attempt < 20 && runs.get("run_queued")?.status === "queued";
      attempt += 1
    ) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    const claimed = runs.get("run_queued");
    assert.equal(claimed?.status, "running");
    assert.match(claimed?.sessionId ?? "", /^dsh-automation-session-/);
    assert.equal(typeof claimed?.startedAt, "string");
    assert.equal(runs.size, 1);
  } finally {
    resolveWorkspaceStatus?.("unavailable");
    await service.dispose();
  }
});

test("ownsSession 通过前缀、运行记录和消息来源识别自动化会话", async () => {
  const { service } = await makeService();
  assert.equal(service.ownsSession("dsh-automation-session-abc"), true);
  assert.equal(
    service.ownsSession("user-session", [
      { type: "user/message", data: { source: { kind: "automation" } } },
    ]),
    true,
  );
  assert.equal(
    service.ownsSession("user-session", [
      { type: "user/message", data: { source: { kind: "user" } } },
    ]),
    false,
  );
  assert.equal(
    service.ownsSession("user-session", {
      deriveMessages: () => [{ source: { kind: "automation" } }],
      snapshotEvents: () => {
        throw new Error("deprecated");
      },
    }),
    true,
  );
});

test("创建和立即运行都限制在来源工作区", async () => {
  const { service } = await makeService();
  const created = await service.create(
    { sessionId: "session_1", creatorKind: "web" },
    {
      name: "一次性",
      prompt: "跑测试",
      schedule: {
        kind: "once",
        at: "2099-01-01T10:00:00.000Z",
        timeZone: "UTC",
      },
    },
  );
  assert.equal(created.workspaceId, "ws_1");
  const run = await service.runNow(
    { sessionId: "session_1", creatorKind: "web" },
    created.id,
  );
  assert.equal(run.trigger, "manual");
  await assert.rejects(
    () =>
      service.runNow(
        { sessionId: "session_1", creatorKind: "web" },
        created.id,
      ),
    /已有排队/,
  );
});

test("同目录的不同自动化全部启动，仍阻止同一自动化重叠和停止后的调度", async () => {
  const { service, runs } = await makeService();
  const internals = service as unknown as {
    active: Map<string, unknown>;
    stopping: boolean;
    startRun(run: AutomationRun): void;
    startQueuedRuns(): Promise<void>;
  };
  const now = "2026-09-12T00:00:00.000Z";
  const busyDefinition = sampleDefinition({ id: "busy" });
  const busy = createManualRun(busyDefinition, now);
  await runs.put(busy.id, { ...busy, status: "running" });
  internals.active.set(busy.id, {});
  const blocked = createManualRun(busyDefinition, now);
  await runs.put(blocked.id, blocked);
  const expected: string[] = [];
  for (let index = 0; index < 40; index++) {
    const definition = sampleDefinition({ id: `independent_${index}` });
    const run = createManualRun(definition, now);
    await runs.put(run.id, run);
    expected.push(run.id);
    if (index === 0) {
      const duplicate = createManualRun(definition, now);
      await runs.put(duplicate.id, duplicate);
    }
  }
  const started: string[] = [];
  // 在执行器边界记录启动，避免模型调用干扰调度行为的验证。
  internals.startRun = (run) => { started.push(run.id); };
  await internals.startQueuedRuns();
  assert.deepEqual(started, expected);
  internals.stopping = true;
  await internals.startQueuedRuns();
  assert.deepEqual(started, expected);
});

test("权限列表、默认值和校验均来自 Host 官方服务", async () => {
  const { service } = await makeService();
  const snapshot = await service.snapshot({
    sessionId: "session_1",
    creatorKind: "web",
    hostWide: true,
  });
  assert.deepEqual(
    snapshot.permissions.map((item) => item.value),
    permissionPresets.names,
  );
  assert.equal(snapshot.defaultPermission, "workspace-write");
  const created = await service.create(
    { sessionId: "session_1", creatorKind: "web" },
    {
      name: "官方默认权限",
      prompt: "检查状态",
      schedule: {
        kind: "once",
        at: "2099-01-01T10:00:00.000Z",
        timeZone: "UTC",
      },
    },
  );
  assert.equal(created.permissionPreset, "workspace-write");
  await assert.rejects(
    () =>
      service.update(
        { sessionId: "session_1", creatorKind: "web" },
        created.id,
        { permissionPreset: "not-official" },
      ),
    /unknown permission preset/,
  );
});

test("Agent 预设名册、默认值和校验均来自 Host 官方服务", async () => {
  const agentPresets = {
    defaultId: "minimal",
    composedPreset: () => "standard",
    async remoteExportList() {
      return {
        presets: [
          { id: "standard" },
          { id: "minimal", name: "极简模式" },
          { id: "broken", broken: "无法加载" },
        ],
      };
    },
  };
  const { service } = await makeService({}, {}, { agentPresets });
  const snapshot = await service.snapshot({
    sessionId: "session_1",
    creatorKind: "web",
    hostWide: true,
  });
  assert.equal(snapshot.defaultAgentPreset, "minimal");
  assert.deepEqual(
    snapshot.agentPresets.map((item) => item.id),
    ["standard", "minimal", "broken"],
  );

  const created = await service.create(
    { sessionId: "session_1", creatorKind: "web", hostWide: true },
    {
      name: "指定预设",
      prompt: "检查状态",
      schedule: { kind: "once", at: "2099-01-01T10:00:00.000Z", timeZone: "UTC" },
      agentPreset: "minimal",
      workspaceId: "ws_1",
      cwd: "D:\\work\\demo",
      permissionPreset: "read-only",
    },
  );
  assert.equal(created.agentPreset, "minimal");

  const inherited = await service.create(
    { sessionId: "session_1", creatorKind: "web", hostWide: true },
    {
      name: "默认预设",
      prompt: "检查状态",
      schedule: { kind: "once", at: "2099-01-02T10:00:00.000Z", timeZone: "UTC" },
      workspaceId: "ws_1",
      cwd: "D:\\work\\demo",
      permissionPreset: "read-only",
    },
  );
  assert.equal(inherited.agentPreset, "minimal");

  await assert.rejects(
    () =>
      service.update(
        { sessionId: "session_1", creatorKind: "web", hostWide: true },
        created.id,
        { agentPreset: "not-official" },
      ),
    /不在当前宿主名册中/,
  );
  const updated = await service.update(
    { sessionId: "session_1", creatorKind: "web", hostWide: true },
    created.id,
    { agentPreset: "standard" },
  );
  assert.equal(updated.agentPreset, "standard");
  await service.dispose();
});

test("Agent 预设名册读取失败不缓存，恢复后立即可用", async () => {
  let calls = 0;
  const agentPresets = {
    defaultId: "standard",
    composedPreset: () => "standard",
    async remoteExportList() {
      calls += 1;
      if (calls === 1) throw new Error("registry not ready");
      return { presets: [{ id: "standard" }, { id: "ptc" }] };
    },
  };
  const { service } = await makeService({}, {}, { agentPresets });
  const first = await service.agentPresetOptions();
  assert.deepEqual(first.map((item) => item.id), ["standard"]);
  const second = await service.agentPresetOptions();
  assert.deepEqual(second.map((item) => item.id), ["standard", "ptc"]);
  await service.dispose();
});

test("Agent 预设名册不可用时显式预设放行", async () => {
  const agentPresets = {
    defaultId: "standard",
    composedPreset: () => "standard",
    async remoteExportList() {
      throw new Error("down");
    },
  };
  const { service } = await makeService({}, {}, { agentPresets });
  const created = await service.create(
    { sessionId: "session_1", creatorKind: "web", hostWide: true },
    {
      name: "名册不可用",
      prompt: "检查状态",
      schedule: { kind: "once", at: "2099-01-01T10:00:00.000Z", timeZone: "UTC" },
      agentPreset: "ptc",
      workspaceId: "ws_1",
      cwd: "D:\\work\\demo",
      permissionPreset: "read-only",
    },
  );
  assert.equal(created.agentPreset, "ptc");
  await service.dispose();
});

test("Agent 预设名册为空时拒绝显式预设，不当成读取失败", async () => {
  const agentPresets = {
    defaultId: "standard",
    composedPreset: () => "standard",
    async remoteExportList() {
      return { presets: [] };
    },
  };
  const { service } = await makeService({}, {}, { agentPresets });
  assert.deepEqual(await service.agentPresetOptions(), []);
  await assert.rejects(
    () =>
      service.create(
        { sessionId: "session_1", creatorKind: "web", hostWide: true },
        {
          name: "空名册",
          prompt: "检查状态",
          schedule: { kind: "once", at: "2099-01-01T10:00:00.000Z", timeZone: "UTC" },
          agentPreset: "whatever",
          workspaceId: "ws_1",
          cwd: "D:\\work\\demo",
          permissionPreset: "read-only",
        },
      ),
    /未声明任何 Agent 预设/,
  );
  await service.dispose();
});

test("宿主声明零预设且无默认值时，快照默认值为空并拒绝创建", async () => {
  const agentPresets = {
    defaultId: "",
    composedPreset: () => "standard",
    async remoteExportList() {
      return { presets: [] };
    },
  };
  const { service } = await makeService({}, {}, { agentPresets });
  assert.equal(service.defaultAgentPreset(), "");
  const snapshot = await service.snapshot({
    sessionId: "session_1",
    creatorKind: "web",
    hostWide: true,
  });
  assert.equal(snapshot.defaultAgentPreset, "");
  assert.deepEqual(snapshot.agentPresets, []);
  await assert.rejects(
    () =>
      service.create(
        { sessionId: "session_1", creatorKind: "web", hostWide: true },
        {
          name: "零预设宿主",
          prompt: "检查状态",
          schedule: { kind: "once", at: "2099-01-01T10:00:00.000Z", timeZone: "UTC" },
          workspaceId: "ws_1",
          cwd: "D:\\work\\demo",
          permissionPreset: "read-only",
        },
      ),
    /未声明任何 Agent 预设/,
  );
  await service.dispose();
});

test("有预设但无默认值时，省略预设给中文错误，显式预设可创建", async () => {
  const agentPresets = {
    defaultId: "",
    composedPreset: () => "",
    async remoteExportList() {
      return { presets: [{ id: "standard" }, { id: "ptc" }] };
    },
  };
  const { service } = await makeService({}, {}, { agentPresets });
  const scope = { sessionId: "session_1", creatorKind: "web" as const, hostWide: true };
  const base = {
    name: "无默认预设",
    prompt: "检查状态",
    schedule: { kind: "once" as const, at: "2099-01-01T10:00:00.000Z", timeZone: "UTC" },
    workspaceId: "ws_1",
    cwd: "D:\\work\\demo",
    permissionPreset: "read-only",
  };
  await assert.rejects(() => service.create(scope, base), /请显式指定 agent_preset/);
  const created = await service.create(scope, { ...base, agentPreset: "ptc" });
  assert.equal(created.agentPreset, "ptc");
  await service.dispose();
});

test("宿主 defaultId 为原型 getter 且返回 undefined（0.2.3-alpha.3 AgentPresetRegistry）时视作未设置默认预设", async () => {
  class FakeAgentPresetRegistry {
    get defaultId(): string | undefined {
      return undefined;
    }
    composedPreset(): string {
      return "";
    }
    async remoteExportList() {
      return { presets: [{ id: "standard" }, { id: "ptc" }] };
    }
  }
  const agentPresets = new FakeAgentPresetRegistry();
  assert.equal(Object.hasOwn(agentPresets, "defaultId"), false);
  const { service } = await makeService({}, {}, { agentPresets });
  assert.equal(service.defaultAgentPreset(), "");
  const scope = { sessionId: "session_1", creatorKind: "web" as const, hostWide: true };
  const snapshot = await service.snapshot(scope);
  assert.equal(snapshot.defaultAgentPreset, "");
  const base = {
    name: "无默认预设",
    prompt: "检查状态",
    schedule: { kind: "once" as const, at: "2099-01-01T10:00:00.000Z", timeZone: "UTC" },
    workspaceId: "ws_1",
    cwd: "D:\\work\\demo",
    permissionPreset: "read-only",
  };
  await assert.rejects(() => service.create(scope, base), /请显式指定 agent_preset/);
  const created = await service.create(scope, { ...base, agentPreset: "ptc" });
  assert.equal(created.agentPreset, "ptc");
  await service.dispose();
});

test("宿主以自有属性显式声明 defaultId 为 undefined（无 remoteExportList）时也视作未设置默认预设", async () => {
  const agentPresets = {
    defaultId: undefined,
    composedPreset: () => "",
  };
  assert.equal(Object.hasOwn(agentPresets, "defaultId"), true);
  const { service } = await makeService({}, {}, { agentPresets });
  assert.equal(service.defaultAgentPreset(), "");
  await service.dispose();
});

test("名册读取失败且默认值为空时，回退名册不产生空 id 选项", async () => {
  const agentPresets = {
    defaultId: "",
    composedPreset: () => "",
    async remoteExportList() {
      throw new Error("down");
    },
  };
  const { service } = await makeService({}, {}, { agentPresets });
  assert.deepEqual(await service.agentPresetOptions(), []);
  await service.dispose();
});

test("Agent 预设名册可用时拒绝未知和损坏预设", async () => {
  const agentPresets = {
    defaultId: "standard",
    composedPreset: () => "standard",
    async remoteExportList() {
      return { presets: [{ id: "standard" }, { id: "broken", broken: "无法加载" }] };
    },
  };
  const { service } = await makeService({}, {}, { agentPresets });
  const scope = { sessionId: "session_1", creatorKind: "web" as const, hostWide: true };
  const base = {
    name: "预设校验",
    prompt: "检查状态",
    schedule: { kind: "once" as const, at: "2099-01-01T10:00:00.000Z", timeZone: "UTC" },
    workspaceId: "ws_1",
    cwd: "D:\\work\\demo",
    permissionPreset: "read-only",
  };
  await assert.rejects(
    () => service.create(scope, { ...base, agentPreset: "unknown" }),
    /不在当前宿主名册中/,
  );
  await assert.rejects(
    () => service.create(scope, { ...base, agentPreset: "broken" }),
    /当前不可用/,
  );
  await service.dispose();
});

test("存量任务预设已删除时仅改名仍可保存，改成未知值仍被拒绝", async () => {
  const agentPresets = {
    defaultId: "standard",
    composedPreset: () => "standard",
    async remoteExportList() {
      return { presets: [{ id: "standard" }] };
    },
  };
  const { service } = await makeService(
    { definitions: [sampleDefinition({ agentPreset: "deleted-preset" })] },
    {},
    { agentPresets },
  );
  const scope = { sessionId: "session_1", creatorKind: "web" as const, hostWide: true };
  const renamed = await service.update(scope, "automation_1", {
    name: "改名",
    agentPreset: "deleted-preset",
  });
  assert.equal(renamed.name, "改名");
  assert.equal(renamed.agentPreset, "deleted-preset");
  await assert.rejects(
    () => service.update(scope, "automation_1", { agentPreset: "unknown" }),
    /不在当前宿主名册中/,
  );
  await service.dispose();
});

test("启动时把旧 full-access 迁移成官方 danger-full-access", async () => {
  const legacy = sampleDefinition({ permissionPreset: "full-access" });
  const { definitions } = await makeService({ definitions: [legacy] });
  assert.equal(
    definitions.get(legacy.id)?.permissionPreset,
    "danger-full-access",
  );
});

test("服务端接受 Host 官方完全访问权限", async () => {
  const { service } = await makeService();
  const created = await service.create(
    { sessionId: "session_1", creatorKind: "web" },
    {
      name: "危险任务",
      prompt: "修改任意文件",
      schedule: {
        kind: "once",
        at: "2099-01-01T10:00:00.000Z",
        timeZone: "UTC",
      },
      permissionPreset: "danger-full-access",
    },
  );
  assert.equal(created.permissionPreset, "danger-full-access");
});

test("编辑已到期 once 的非计划字段时允许保留原时间", async () => {
  const definition = sampleDefinition();
  const { service } = await makeService({ definitions: [definition] });
  const updated = await service.update(
    { sessionId: "session_1", creatorKind: "web", hostWide: true },
    definition.id,
    { name: "改名后", schedule: definition.schedule },
  );
  assert.equal(updated.name, "改名后");
  const sameSchedule = await service.update(
    { sessionId: "session_1", creatorKind: "web", hostWide: true },
    definition.id,
    {
      schedule: {
        timeZone: "UTC",
        at: definition.schedule.kind === "once" ? definition.schedule.at : "",
        kind: "once",
      },
    },
  );
  assert.deepEqual(sameSchedule.schedule, definition.schedule);
  await assert.rejects(
    () =>
      service.update(
        { sessionId: "session_1", creatorKind: "web", hostWide: true },
        definition.id,
        {
          schedule: {
            kind: "once",
            at: "2026-08-17T01:00:00.000Z",
            timeZone: "UTC",
          },
        },
      ),
    /必须安排在未来/,
  );
});

test("更新工作区时必须由 id 和路径解析到同一个注册目录", async () => {
  const definition = sampleDefinition();
  const { service } = await makeService({ definitions: [definition] });
  await assert.rejects(
    () =>
      service.update(
        { sessionId: "session_1", creatorKind: "web", hostWide: true },
        definition.id,
        { workspaceId: "ws_1", cwd: "D:\\other" },
      ),
    /同一个已注册目录/,
  );
});

test("创建工作区时 id 和路径也必须解析到同一个注册目录", async () => {
  const { service } = await makeService();
  const scope = {
    sessionId: "session_1",
    creatorKind: "web" as const,
    hostWide: true,
  };
  const request = {
    name: "工作区检查",
    prompt: "检查状态",
    schedule: {
      kind: "once" as const,
      at: "2099-01-01T10:00:00.000Z",
      timeZone: "UTC",
    },
  };
  await assert.rejects(
    () =>
      service.create(scope, {
        ...request,
        workspaceId: "missing",
        cwd: "D:\\work\\demo",
      }),
    /同一个已注册目录/,
  );
  await assert.rejects(
    () =>
      service.create(scope, {
        ...request,
        workspaceId: "ws_1",
        cwd: "D:\\other",
      }),
    /同一个已注册目录/,
  );
  const byId = await service.create(scope, {
    ...request,
    name: "仅 ID",
    workspaceId: "ws_1",
  });
  const byPath = await service.create(scope, {
    ...request,
    name: "仅目录",
    cwd: "D:\\work\\demo",
  });
  assert.equal(byId.workspaceId, "ws_1");
  assert.equal(byId.cwd, "D:\\work\\demo");
  assert.equal(byPath.workspaceId, "ws_1");
  assert.equal(byPath.cwd, "D:\\work\\demo");
});

test("连续 snapshot 在短 TTL 内复用模型和技能目录结果", async () => {
  let listModelsCalls = 0;
  let resolveCalls = 0;
  const { service } = await makeService(
    {},
    {},
    {
      llm: {
        listProviders: () => [{ id: "deepseek", name: "DeepSeek" }],
        async listModels() {
          listModelsCalls += 1;
          return [{ id: "v4", name: "V4" }];
        },
        async resolveModelInfo() {
          resolveCalls += 1;
          return {};
        },
      },
    },
  );
  const scope = {
    sessionId: "session_1",
    creatorKind: "web" as const,
    hostWide: true,
  };
  await service.snapshot(scope);
  await service.snapshot(scope);
  assert.equal(listModelsCalls, 1);
  assert.equal(resolveCalls, 1);
});

test("forgetSession 会摘掉已删除 Session，但保留运行历史", async () => {
  const definition = sampleDefinition();
  const { service, runs } = await makeService({
    definitions: [definition],
    runs: [
      {
        version: 1,
        id: "run_keep",
        automationId: definition.id,
        definitionRevision: 1,
        occurrenceKey: "k2",
        trigger: "schedule",
        scheduledFor: "2026-08-16T00:30:00.000Z",
        status: "succeeded",
        promptSnapshot: definition.prompt,
        targetSnapshot: {
          workspaceId: definition.workspaceId,
          cwd: definition.cwd,
          agentPreset: definition.agentPreset,
          provider: null,
          model: null,
          permissionPreset: "read-only",
        },
        sessionId: "dead-session",
        startedAt: "2026-08-16T00:30:00.000Z",
        finishedAt: "2026-08-16T00:31:00.000Z",
        summary: "ok",
        error: null,
        unread: false,
      },
    ],
  });
  await service.forgetSession("dead-session");
  const kept = runs.get("run_keep");
  assert.equal(kept?.status, "succeeded");
  assert.equal(kept?.sessionId, null);
});

test("forgetSession 与运行完成并发时不会把终态覆盖回 running", async () => {
  const definition = sampleDefinition();
  const running: AutomationRun = {
    version: 1,
    id: "run_race_forget",
    automationId: definition.id,
    definitionRevision: 1,
    occurrenceKey: "race-forget",
    trigger: "schedule",
    scheduledFor: "2026-08-16T00:30:00.000Z",
    status: "running",
    promptSnapshot: definition.prompt,
    targetSnapshot: {
      workspaceId: definition.workspaceId,
      cwd: definition.cwd,
      agentPreset: definition.agentPreset,
      provider: null,
      model: null,
      permissionPreset: "read-only",
    },
    sessionId: "dead-session",
    startedAt: "2026-08-16T00:30:00.000Z",
    finishedAt: null,
    summary: null,
    error: null,
    unread: false,
  };
  const { service, runs } = await makeService({
    definitions: [definition],
    runs: [running],
  });
  runs.setNow(running.id, running);
  let release!: () => void;
  let mutationStarted!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    mutationStarted = resolve;
  });
  let blocked = false;
  runs.beforeMutation = async (_kind, key) => {
    if (key !== running.id || blocked) return;
    blocked = true;
    mutationStarted();
    await gate;
  };

  const forgetting = service.forgetSession("dead-session");
  await started;
  runs.setNow(running.id, {
    ...running,
    status: "succeeded",
    finishedAt: "2026-08-16T00:31:00.000Z",
    summary: "ok",
    unread: true,
  });
  release();
  await forgetting;

  const completed = runs.get(running.id);
  assert.equal(completed?.status, "succeeded");
  assert.equal(completed?.summary, "ok");
  assert.equal(completed?.sessionId, null);
});

test("删除定义与运行完成并发时只更新历史任务名", async () => {
  const definition = sampleDefinition({ name: "当前任务名" });
  const running: AutomationRun = {
    version: 1,
    id: "run_race_delete",
    automationId: definition.id,
    automationName: "旧任务名",
    definitionRevision: 1,
    occurrenceKey: "race-delete",
    trigger: "schedule",
    scheduledFor: "2026-08-16T00:30:00.000Z",
    status: "running",
    promptSnapshot: definition.prompt,
    targetSnapshot: {
      workspaceId: definition.workspaceId,
      cwd: definition.cwd,
      agentPreset: definition.agentPreset,
      provider: null,
      model: null,
      permissionPreset: "read-only",
    },
    sessionId: "live-session",
    startedAt: "2026-08-16T00:30:00.000Z",
    finishedAt: null,
    summary: null,
    error: null,
    unread: false,
  };
  const { service, runs } = await makeService({
    definitions: [definition],
    runs: [running],
  });
  runs.setNow(running.id, running);
  let release!: () => void;
  let mutationStarted!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    mutationStarted = resolve;
  });
  let blocked = false;
  runs.beforeMutation = async (_kind, key) => {
    if (key !== running.id || blocked) return;
    blocked = true;
    mutationStarted();
    await gate;
  };

  const deleting = service.delete(
    { sessionId: "session_1", creatorKind: "web", hostWide: true },
    definition.id,
  );
  await started;
  runs.setNow(running.id, {
    ...running,
    status: "succeeded",
    finishedAt: "2026-08-16T00:31:00.000Z",
    summary: "ok",
    unread: true,
  });
  release();
  await deleting;

  const completed = runs.get(running.id);
  assert.equal(completed?.status, "succeeded");
  assert.equal(completed?.summary, "ok");
  assert.equal(completed?.automationName, "当前任务名");
});

for (const scenario of [
  {
    name: "旧版已删除会话",
    stored: [{ id: "other" }],
    live: [],
    expected: null,
  },
  {
    name: "旧版冷会话",
    stored: [{ id: "ghost" }],
    live: [],
    expected: "ghost",
  },
  {
    name: "新版冷会话",
    stored: [{ header: { id: "ghost" }, revision: "r1" }],
    live: [],
    expected: "ghost",
  },
  {
    name: "新版已删除会话",
    stored: [{ header: { id: "other" }, revision: "r1" }],
    live: [],
    expected: null,
  },
  {
    name: "尚未落盘的活会话",
    stored: [],
    live: [{ id: "ghost" }],
    expected: "ghost",
  },
  { name: "持久化枚举抛错时保留关联", stored: [], live: [], expected: "ghost", warns: true, storedThrows: true },
  { name: "活会话枚举抛错时保留关联", stored: [], live: [], expected: "ghost", warns: true, liveThrows: true },
  { name: "缺少持久化枚举", stored: undefined, live: [], expected: "ghost" },
  {
    name: "枚举缺少 id 时保留关联",
    stored: [{ header: {} }],
    live: [],
    expected: "ghost",
    warns: true,
  },
  {
    name: "枚举不是数组时保留关联",
    stored: { items: [] },
    live: [],
    expected: "ghost",
    warns: true,
  },
  {
    name: "枚举空项时保留关联",
    stored: [null],
    live: [],
    expected: "ghost",
    warns: true,
  },
  {
    name: "枚举空白 id 时保留关联",
    stored: [{ id: " " }],
    live: [],
    expected: "ghost",
    warns: true,
  },
  {
    name: "部分枚举损坏时停止清理",
    stored: [{ id: "other" }, { id: 123 }],
    live: [],
    expected: "ghost",
    warns: true,
  },
  {
    name: "无关 header 回退顶层 id",
    stored: [{ id: "ghost", header: { title: "旧元数据" } }],
    live: [],
    expected: "ghost",
  },
  {
    name: "空 header 回退顶层 id",
    stored: [{ id: "ghost", header: null }],
    live: [],
    expected: "ghost",
  },
  {
    name: "活会话枚举异常时保留关联",
    stored: [],
    live: [{}],
    expected: "ghost",
    warns: true,
  },
]) {
  test(`启动对账保留真实关联：${scenario.name}`, async () => {
    const definition = sampleDefinition();
    const definitions = new MemoryTable<AutomationDefinition>();
    const runs = new MemoryTable<AutomationRun>();
    await definitions.put(definition.id, definition);
    await runs.put("run_ghost", {
      version: 1,
      id: "run_ghost",
      automationId: definition.id,
      definitionRevision: 1,
      occurrenceKey: "k3",
      trigger: "schedule",
      scheduledFor: "2026-08-16T00:30:00.000Z",
      status: "succeeded",
      promptSnapshot: definition.prompt,
      targetSnapshot: {
        workspaceId: definition.workspaceId,
        cwd: definition.cwd,
        agentPreset: definition.agentPreset,
        provider: null,
        model: null,
        permissionPreset: "read-only",
      },
      sessionId: "ghost",
      startedAt: "2026-08-16T00:30:00.000Z",
      finishedAt: "2026-08-16T00:31:00.000Z",
      summary: "ok",
      error: null,
      unread: false,
    });
    const warnings: string[] = [];
    const ctx = {
      permissionPresets,
      logger: {
        warn(message: string) {
          warnings.push(message);
        },
      },
      get(name: string) {
        return name === "sessionPersistence" && scenario.stored !== undefined
          ? {
              async list() {
                if ("storedThrows" in scenario) throw new Error("枚举读取失败");
                return scenario.stored;
              },
            }
          : undefined;
      },
      sessions: {
        list() {
          if ("liveThrows" in scenario) throw new Error("活会话枚举失败");
          return scenario.live;
        },
      },
      storageDomain: {
        async open() {
          return {
            name: "dsh_automation",
            table(name: string) {
              return name === "definitions" ? definitions : runs;
            },
            async close() {},
          };
        },
      },
      agents: {
        get() {
          return {
            session: { header: {}, requestHeader: () => ({ config: {} }) },
            ctx: {},
          };
        },
      },
      workspaceRegistry: {
        async resolveByPath() {
          return { id: "ws_1", title: "demo", path: "D:\\work\\demo" };
        },
      },
      agentDefaultModel: {
        currentSelection: () => ({ provider: "deepseek", model: "v4" }),
      },
      agentPresets: { composedPreset: () => "standard" },
    };
    const service = await AutomationService.open(ctx as never, config());
    Object.assign(service, { definitions, runs });
    const ghost = runs.get("run_ghost");
    assert.equal(ghost?.status, "succeeded");
    assert.equal(ghost?.sessionId, scenario.expected);
    assert.equal(warnings.length, "warns" in scenario ? 1 : 0);
  });
}

test("单任务并发上限统一约束手动准入、定时准入和队列启动", async () => {
  const definition = sampleDefinition({ maxConcurrentRuns: 2 });
  const { service, runs } = await makeService({ definitions: [definition] });
  const scope = { sessionId: "session_1", creatorKind: "web" as const };
  const results = await Promise.allSettled(Array.from({ length: 3 }, () => service.runNow(scope, definition.id)));
  assert.equal(results.filter(result => result.status === "fulfilled").length, 2);
  assert.equal(results.filter(result => result.status === "rejected").length, 1);
  const internals = service as any;
  const started: string[] = [];
  internals.startRun = (run: AutomationRun) => started.push(run.id);
  await internals.startQueuedRuns();
  assert.equal(started.length, 2);
  await internals.claimLatestDue(definition, "2026-08-16T01:00:00.000Z", [...runs.entries()].map(([, run]) => run));
  assert.equal([...runs.entries()].filter(([, run]) => run.status === "skipped").length, 1);
});

test("定时任务有剩余并发名额时准入，降低上限后等待现有运行结束", async () => {
  const definition = sampleDefinition({ maxConcurrentRuns: 2 });
  const { service, runs, definitions } = await makeService({ definitions: [definition] });
  const first = createManualRun(definition, "2026-08-16T00:50:00.000Z");
  await runs.put(first.id, { ...first, status: "running" });
  const internals = service as any;
  internals.active.set(first.id, {});
  await internals.claimLatestDue(definition, "2026-08-16T01:00:00.000Z", [...runs.entries()].map(([, run]) => run));
  assert.equal([...runs.entries()].filter(([, run]) => run.status === "queued").length, 1);
  await definitions.put(definition.id, { ...definition, maxConcurrentRuns: 1 });
  const started: string[] = [];
  internals.startRun = (run: AutomationRun) => started.push(run.id);
  await internals.startQueuedRuns();
  assert.equal(started.length, 0);
  internals.active.delete(first.id);
  await runs.put(first.id, { ...first, status: "succeeded" });
  await internals.startQueuedRuns();
  assert.equal(started.length, 1);
});

test("Agent 工具支持跨工作区查询、修改、迁移工作空间及运行与删除", async () => {
  const ws1 = { id: "ws_1", title: "demo", path: "D:\\work\\demo" };
  const ws2 = { id: "ws_2", title: "yyrenting", path: "D:\\Repository\\yyrenting" };
  const wsList = [ws1, ws2];
  const definitionWs2 = sampleDefinition({
    id: "auto_weather",
    name: "每日深圳天气查询",
    workspaceId: "ws_2",
    cwd: "D:\\Repository\\yyrenting",
    maxConcurrentRuns: 5,
  });
  const { service, definitions } = await makeService(
    { definitions: [definitionWs2] },
    {},
    {
      workspaceRegistry: {
        get(id: unknown) {
          return wsList.find((w) => w.id === String(id));
        },
        async resolveByPath(path: string) {
          // 对齐真宿主真实契约：非全限定抛 TypeError，路径不存在抛 ENOENT
          if (!path.includes("/") && !path.includes("\\") && !/^[a-zA-Z]:/.test(path)) {
            throw new TypeError(`Workspace path is not fully qualified: '${path}'`);
          }
          const found = wsList.find((w) => w.path === path);
          if (!found) {
            const err = new Error(`ENOENT: no such file or directory, realpath '${path}'`);
            (err as any).code = "ENOENT";
            throw err;
          }
          return found;
        },
        list() {
          return wsList;
        },
      },
    },
  );

  const tools = new Map<string, any>();
  const agent = {
    id: "session_1", // 属于 ws_1
    ctx: { tools: { register(tool: any) { tools.set(tool.name, tool); return () => {}; } } },
  };
  const dispose = registerAutomationTools(service, agent as any);
  const context = { agent, signal: new AbortController().signal };

  try {
    // 1. 默认仅列出当前工作区 (ws_1)，不包含 ws_2 任务
    const listDefault = await tools.get("automation_list").execute({}, context);
    assert.equal(listDefault.ok, true);
    assert.equal(listDefault.automations.length, 0);

    // 2. all_workspaces: true 可查到 ws_2 任务并带有工作区信息
    const listAll = await tools.get("automation_list").execute({ all_workspaces: true }, context);
    assert.equal(listAll.ok, true);
    assert.equal(listAll.automations.length, 1);
    assert.equal(listAll.automations[0].id, "auto_weather");
    assert.equal(listAll.automations[0].workspaceTitle, "yyrenting");

    // 3. 跨工作区操作未传 cross_workspace 时必须被拒绝，并返回目标工作区引导提示
    // 3.1 update 未确认拒绝
    const rejectedUpdate = await tools.get("automation_update").execute({
      id: "auto_weather",
      prompt: "新天气查询提示词",
    }, context);
    assert.equal(rejectedUpdate.ok, false);
    assert.match(rejectedUpdate.message, /该自动化属于工作区「yyrenting」/);
    assert.match(rejectedUpdate.message, /cross_workspace: true/);

    // 3.2 run_now 未确认拒绝
    const rejectedRun = await tools.get("automation_run_now").execute({ id: "auto_weather" }, context);
    assert.equal(rejectedRun.ok, false);
    assert.match(rejectedRun.message, /该自动化属于工作区「yyrenting」/);
    assert.match(rejectedRun.message, /cross_workspace: true/);

    // 3.3 delete 未确认拒绝
    const rejectedDelete = await tools.get("automation_delete").execute({ id: "auto_weather" }, context);
    assert.equal(rejectedDelete.ok, false);
    assert.match(rejectedDelete.message, /该自动化属于工作区「yyrenting」/);
    assert.match(rejectedDelete.message, /cross_workspace: true/);

    // 4. 显式声明 cross_workspace: true 时跨工作区修改和立即运行成功
    const updated = await tools.get("automation_update").execute({
      id: "auto_weather",
      prompt: "新天气查询提示词",
      status: "paused",
      cross_workspace: true,
    }, context);
    assert.equal(updated.ok, true);
    assert.equal(updated.automation.prompt, "新天气查询提示词");
    assert.equal(updated.automation.status, "paused");

    const runNowResult = await tools.get("automation_run_now").execute({ id: "auto_weather", cross_workspace: true }, context);
    assert.equal(runNowResult.ok, true);
    assert.equal(runNowResult.run.automationId, "auto_weather");
    const ws2RunId = runNowResult.run.id;

    // 5. markRead 针对别区记录测试：未确认拒绝，显式确认后成功
    await assert.rejects(
      () => service.markRead({ sessionId: "session_1", creatorKind: "agent" }, ws2RunId),
      /该运行记录属于工作区「yyrenting」/,
    );
    const marked = await service.markRead({ sessionId: "session_1", creatorKind: "agent", crossWorkspace: true }, ws2RunId);
    assert.equal(marked.unread, false);

    // 6. 跨工作区新建：直接新建到 yyrenting (ws_2) 未确认拒绝，确认后成功
    const rejectedCreate = await tools.get("automation_create").execute({
      name: "跨区新建",
      prompt: "新任务",
      kind: "hourly",
      minute: 10,
      time_zone: "UTC",
      workspace: "yyrenting",
    }, context);
    assert.equal(rejectedCreate.ok, false);
    assert.match(rejectedCreate.message, /将自动化创建到其他工作区「yyrenting」/);

    const allowedCreate = await tools.get("automation_create").execute({
      name: "跨区新建",
      prompt: "新任务",
      kind: "hourly",
      minute: 10,
      time_zone: "UTC",
      workspace: "yyrenting",
      cross_workspace: true,
    }, context);
    assert.equal(allowedCreate.ok, true);
    assert.equal(allowedCreate.automation.workspaceId, "ws_2");

    // 7. 迁移工作空间：未传 cross_workspace 拒绝迁移，传了之后迁移至 demo (ws_1)
    const rejectedMigrate = await tools.get("automation_update").execute({
      id: "auto_weather",
      workspace: "demo",
    }, context);
    assert.equal(rejectedMigrate.ok, false);

    const migrated = await tools.get("automation_update").execute({
      id: "auto_weather",
      workspace: "demo",
      cross_workspace: true,
    }, context);
    assert.equal(migrated.ok, true);
    assert.equal(migrated.automation.workspaceId, "ws_1");
    assert.equal(migrated.automation.cwd, "D:\\work\\demo");

    // 8. 不存在的工作区抛出明确中文错误，而不是外泄英文 TypeError/ENOENT
    const notFoundWorkspace = await tools.get("automation_update").execute({
      id: "auto_weather",
      workspace: "non_existent_workspace",
      cross_workspace: true,
    }, context);
    assert.equal(notFoundWorkspace.ok, false);
    assert.match(notFoundWorkspace.message, /所选工作区「non_existent_workspace」不存在或目录未注册。/);

    // 9. 任务已迁移至当前工作区 ws_1，此时不带 cross_workspace 也可运行
    const localRun = await tools.get("automation_run_now").execute({ id: "auto_weather" }, context);
    assert.equal(localRun.ok, true);

    // 9.1 迁出到其他工作区 (ws_2)：未声明 cross_workspace 必须被阻断
    const rejectedOutMigrate = await tools.get("automation_update").execute({
      id: "auto_weather",
      workspace: "yyrenting",
    }, context);
    assert.equal(rejectedOutMigrate.ok, false);
    assert.match(rejectedOutMigrate.message, /将自动化迁移到其他工作区「yyrenting」/);

    // 9.2 声明 cross_workspace: true 允许迁出至 ws_2
    const allowedOutMigrate = await tools.get("automation_update").execute({
      id: "auto_weather",
      workspace: "yyrenting",
      cross_workspace: true,
    }, context);
    assert.equal(allowedOutMigrate.ok, true);
    assert.equal(allowedOutMigrate.automation.workspaceId, "ws_2");

    // 10. 删除任务（其他区带 cross_workspace 删）
    const deleteResult = await tools.get("automation_delete").execute({ id: "auto_weather", cross_workspace: true }, context);
    assert.equal(deleteResult.ok, true);
    assert.equal(definitions.get("auto_weather"), undefined);
    await tools.get("automation_delete").execute({ id: allowedCreate.automation.id, cross_workspace: true }, context);
  } finally {
    dispose();
    await service.dispose();
  }
});

test("存在多个同名工作区时迁移会提示歧义并阻止误操作", async () => {
  const wsList = [
    { id: "ws_a", title: "same_name", path: "D:\\a\\project" },
    { id: "ws_b", title: "same_name", path: "D:\\b\\project" },
  ];
  const definition = sampleDefinition({ id: "auto_dup", workspaceId: "ws_a", cwd: "D:\\a\\project" });
  const { service } = await makeService(
    { definitions: [definition] },
    {},
    {
      workspaceRegistry: {
        get(id: unknown) { return wsList.find((w) => w.id === String(id)); },
        async resolveByPath() { throw new TypeError("not qualified"); },
        list() { return wsList; },
      },
    },
  );
  try {
    await assert.rejects(
      () => service.update({ sessionId: "session_1", creatorKind: "web", hostWide: true }, definition.id, {
        workspace: "same_name",
      }),
      /存在多个名为「same_name」的工作区/,
    );
  } finally {
    await service.dispose();
  }
});

test("来源会话目录未注册工作区时，显式指定工作区并确认 cross_workspace 可创建成功", async () => {
  const ws = { id: "ws_registered", title: "registered", path: "D:/repo/reg" };
  const { service } = await makeService(
    {},
    {},
    {
      workspaceRegistry: {
        get(id: unknown) { return String(id) === ws.id ? ws : undefined; },
        async resolveByPath(p: string) { return p === ws.path ? ws : undefined; },
        list() { return [ws]; },
      },
      agents: {
        get() {
          return {
            session: {
              header: { cwd: "D:/unregistered/path" },
              requestHeader: () => ({ config: { provider: "deepseek", model: "v4" } }),
            },
            ctx: {},
          };
        },
      },
    },
  );
  try {
    const scope = { sessionId: "session_1", creatorKind: "agent" as const };
    const request = {
      name: "未注册目录会话创建任务",
      prompt: "执行",
      schedule: { kind: "once" as const, at: "2099-01-01T00:00:00.000Z", timeZone: "UTC" },
      workspace: "registered",
    };
    // 未带 cross_workspace 提示需要显式确认
    await assert.rejects(
      () => service.create(scope, request),
      /将自动化创建到其他工作区「registered」.*需要显式确认/,
    );
    // 声明 cross_workspace: true 成功创建
    const created = await service.create({ ...scope, crossWorkspace: true }, request);
    assert.equal(created.workspaceId, "ws_registered");
    assert.equal(created.cwd, "D:/repo/reg");
  } finally {
    await service.dispose();
  }
});

test("sessionMode 为 reuse 时遵循「没有或者不可用就新建，可以则复用」的自愈流", async () => {
  const liveSessions = new Map<string, any>();
  const events: any[] = [];
  const listeners: any[] = [];
  const createMockAgent = (sessionId: string) => {
    const session = {
      id: sessionId,
      get seq() { return events.length },
      append(type: string, data: any) {
        const evt = { seq: events.length, type, data };
        events.push(evt);
        for (const l of listeners) l(session, evt);
      },
    };
    const agentObj = {
      session,
      async whenIdle() {},
      followup() {
        session.append("turn/start", {});
        session.append("assistant/message", { message: { content: [{ type: "text", text: "已执行" }] } });
        session.append("turn/end", { reason: { kind: "completed" } });
      },
      cancel() {},
    };
    return agentObj;
  };

  const defaultAgent = {
    session: {
      header: { cwd: "D:\\work\\demo", agentPreset: "standard" },
      requestHeader: () => ({ config: { provider: "deepseek", model: "v4" } }),
    },
    ctx: {},
  };

  const { service, definitions, runs } = await makeService({}, {}, {
    agents: {
      withoutInitiator: (callback: () => unknown) => callback(),
      get(id: unknown) {
        if (String(id) === "session_1") return defaultAgent;
        return liveSessions.get(String(id));
      },
      async create(options: any) {
        const newSessionId = String(options.sessionId);
        const newAgent = createMockAgent(newSessionId);
        await options?.setup?.({ on: () => () => {} }, newAgent);
        liveSessions.set(newSessionId, newAgent);
        return {
          agent: newAgent,
          async dispose() {},
        };
      },
    },
    workspaceRegistry: {
      get(id: unknown) {
        return String(id) === "ws_1"
          ? { id: "ws_1", title: "demo", path: "D:\\work\\demo", status: async () => "ok", attachSession: async () => {} }
          : undefined;
      },
      async resolveByPath(path: string) {
        return path === "D:\\work\\demo"
          ? { id: "ws_1", title: "demo", path: "D:\\work\\demo", status: async () => "ok", attachSession: async () => {} }
          : undefined;
      },
    },
    agentPresets: {
      mount: async () => {},
      composedPreset: () => "standard",
    },
    sessions: { flush: async () => {} },
    get: () => undefined,
    on(name: string, listener: any) {
      if (name === "session/event") listeners.push(listener);
      return () => {};
    },
  });

  try {
    const scope = { sessionId: "session_1", creatorKind: "web" as const };
    // 1. 创建 reuse 模式任务
    const created = await service.create(scope, {
      name: "长期巡检任务",
      prompt: "检查状态",
      schedule: { kind: "daily", time: "09:00", timeZone: "Asia/Shanghai" },
      sessionMode: "reuse",
    });
    assert.equal(created.sessionMode, "reuse");
    assert.equal(created.activeSessionId, null);

    service.start();

    // 2. 首次运行：没有会话 -> 自动新建会话
    const run1 = await service.runNow(scope, created.id);
    const waitSettled = async (runId: string) => {
      for (let i = 0; i < 50; i++) {
        const item = runs.get(runId);
        if (item && item.status !== "queued" && item.status !== "running") return item;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return runs.get(runId);
    };

    const finished1 = await waitSettled(run1.id);
    assert.equal(finished1?.status, "succeeded", `首轮运行应成功: ${JSON.stringify(finished1?.error)}`);
    assert.ok(finished1?.sessionId, "首轮应产生 sessionId");
    const session1Id = finished1!.sessionId!;
    await new Promise((resolve) => setTimeout(resolve, 50));
    const defAfterRun1 = definitions.get(created.id);
    assert.equal(defAfterRun1?.activeSessionId, session1Id, "首轮完成后应将新创建的 sessionId 绑定到定义中");

    // 3. 第二次运行：会话可用 -> 复用该会话
    const run2 = await service.runNow(scope, created.id);
    const finished2 = await waitSettled(run2.id);
    assert.equal(finished2?.status, "succeeded", `第二轮运行应成功: ${JSON.stringify(finished2?.error)}`);
    assert.equal(finished2?.sessionId, session1Id, "第二轮应复用 session1Id");
    const defAfterRun2 = definitions.get(created.id);
    assert.equal(defAfterRun2?.activeSessionId, session1Id, "复用后绑定的 sessionId 保持不变");

    // 4. 模拟会话不可用（从活跃中移除，模拟被用户删除或归档）
    liveSessions.delete(session1Id);

    // 5. 第三次运行：会话不可用 -> 自动自愈新建新会话，并重新绑定
    const run3 = await service.runNow(scope, created.id);
    const finished3 = await waitSettled(run3.id);
    assert.equal(finished3?.status, "succeeded");
    assert.ok(finished3?.sessionId);
    assert.notEqual(finished3!.sessionId, session1Id, "会话不可用时应自愈创建新会话");
    const session2Id = finished3!.sessionId!;
    await new Promise((resolve) => setTimeout(resolve, 50));
    const defAfterRun3 = definitions.get(created.id);
    assert.equal(defAfterRun3?.activeSessionId, session2Id, "自愈后应将新会话 ID 重新绑定到定义中");
  } finally {
    await service.dispose();
  }
});

test("sessionMode 为 reuse 时，若任务迁移到其他工作区，必须拒绝跨工作区复用并自愈新建", async () => {
  const liveSessions = new Map<string, any>();
  const events: any[] = [];
  const listeners: any[] = [];
  const createMockAgent = (sessionId: string, cwd: string) => {
    const session = {
      id: sessionId,
      header: { cwd },
      get seq() { return events.length },
      append(type: string, data: any) {
        const evt = { seq: events.length, type, data };
        events.push(evt);
        for (const l of listeners) l(session, evt);
      },
    };
    return {
      session,
      async whenIdle() {},
      followup() {
        session.append("turn/start", {});
        session.append("assistant/message", { message: { content: [{ type: "text", text: "已执行" }] } });
        session.append("turn/end", { reason: { kind: "completed" } });
      },
      cancel() {},
    };
  };

  const workspaces: Record<string, any> = {
    ws_1: { id: "ws_1", title: "ws1", path: "D:\\work\\ws1", status: async () => "ok", attachSession: async () => {} },
    ws_2: { id: "ws_2", title: "ws2", path: "D:\\work\\ws2", status: async () => "ok", attachSession: async () => {} },
  };

  const defaultAgent = {
    session: {
      header: { cwd: "D:\\work\\ws1", agentPreset: "standard" },
      requestHeader: () => ({ config: { provider: "deepseek", model: "v4" } }),
    },
    ctx: {},
  };

  let createdCount = 0;
  const { service, definitions, runs } = await makeService({}, {}, {
    agents: {
      withoutInitiator: (callback: () => unknown) => callback(),
      get(id: unknown) {
        if (String(id) === "session_1") {
          return defaultAgent;
        }
        return liveSessions.get(String(id));
      },
      async create(options: any) {
        createdCount++;
        const newSessionId = String(options.sessionId);
        const cwd = options?.meta?.cwd ?? "D:\\work\\ws1";
        const newAgent = createMockAgent(newSessionId, cwd);
        await options?.setup?.({ on: () => () => {} }, newAgent);
        liveSessions.set(newSessionId, newAgent);
        return {
          agent: newAgent,
          async dispose() {},
        };
      },
    },
    workspaceRegistry: {
      get(id: unknown) {
        return workspaces[String(id)];
      },
      async resolveByPath(path: string) {
        return Object.values(workspaces).find((w) => w.path === path);
      },
    },
    agentPresets: {
      mount: async () => {},
      composedPreset: () => "standard",
    },
    sessions: {
      flush: async () => {},
      get(id: unknown) {
        return liveSessions.get(String(id))?.session;
      },
    },
    get: () => undefined,
    on(name: string, listener: any) {
      if (name === "session/event") listeners.push(listener);
      return () => {};
    },
  });

  try {
    const scope = { sessionId: "session_1", creatorKind: "web" as const };
    const created = await service.create(scope, {
      name: "跨区自愈任务",
      prompt: "检查",
      schedule: { kind: "daily", time: "09:00", timeZone: "Asia/Shanghai" },
      sessionMode: "reuse",
      workspace: "ws_1",
    });

    service.start();

    // 1. 在 ws_1 下首轮运行，绑定了 session1（cwd: D:\work\ws1）
    const run1 = await service.runNow(scope, created.id);
    for (let i = 0; i < 50; i++) {
      const item = runs.get(run1.id);
      if (item && item.status !== "queued" && item.status !== "running") break;
      await new Promise((r) => setTimeout(r, 20));
    }
    await new Promise((r) => setTimeout(r, 50));
    const def1 = definitions.get(created.id);
    const session1Id = def1?.activeSessionId;
    assert.ok(session1Id, "首轮必须绑定 activeSessionId");

    // 2. 将任务迁移到 ws_2（cwd: D:\work\ws2）
    await service.update({ ...scope, hostWide: true }, created.id, {
      workspace: "ws_2",
    });
    const defMigrated = definitions.get(created.id);
    assert.equal(defMigrated?.workspaceId, "ws_2");
    assert.equal(defMigrated?.activeSessionId, session1Id, "更新未清空 activeSessionId");

    // 3. 在 ws_2 下触发第二轮运行：原 session1 属于 ws1，必须拒绝复用，自愈新建绑定到 ws_2
    const run2 = await service.runNow({ ...scope, hostWide: true }, created.id);
    for (let i = 0; i < 50; i++) {
      const item = runs.get(run2.id);
      if (item && item.status !== "queued" && item.status !== "running") break;
      await new Promise((r) => setTimeout(r, 20));
    }
    await new Promise((r) => setTimeout(r, 50));
    const def2 = definitions.get(created.id);
    assert.ok(def2?.activeSessionId);
    assert.notEqual(def2?.activeSessionId, session1Id, "跨工作区时必须拒绝复用旧会话并自愈新建");
  } finally {
    await service.dispose();
  }
});

test("sessionMode 为 reuse 时，宿主重启导致 Live Agent 丢失后，能通过 resume 恢复复用已有会话", async () => {
  const liveSessions = new Map<string, any>();
  const persistedSessions = new Map<string, any>();
  const events: any[] = [];
  const listeners: any[] = [];
  const createMockAgent = (sessionId: string, cwd: string) => {
    const session = {
      id: sessionId,
      header: { cwd },
      get seq() { return events.length },
      append(type: string, data: any) {
        const evt = { seq: events.length, type, data };
        events.push(evt);
        for (const l of listeners) l(session, evt);
      },
    };
    persistedSessions.set(sessionId, session);
    return {
      session,
      async whenIdle() {},
      followup() {
        session.append("turn/start", {});
        session.append("assistant/message", { message: { content: [{ type: "text", text: "已执行" }] } });
        session.append("turn/end", { reason: { kind: "completed" } });
      },
      cancel() {},
    };
  };

  const workspaces: Record<string, any> = {
    ws_1: { id: "ws_1", title: "ws1", path: "D:\\work\\ws1", status: async () => "ok", attachSession: async () => {} },
  };

  const defaultAgent = {
    session: {
      header: { cwd: "D:\\work\\ws1", agentPreset: "standard" },
      requestHeader: () => ({ config: { provider: "deepseek", model: "v4" } }),
    },
    ctx: {},
  };

  let resumeCalled = false;
  const { service, definitions, runs } = await makeService({}, {}, {
    agents: {
      withoutInitiator: (callback: () => unknown) => callback(),
      get(id: unknown) {
        if (String(id) === "session_1") {
          return defaultAgent;
        }
        return liveSessions.get(String(id));
      },
      async create(options: any) {
        const newSessionId = String(options.sessionId);
        const cwd = options?.meta?.cwd ?? "D:\\work\\ws1";
        const newAgent = createMockAgent(newSessionId, cwd);
        await options?.setup?.({ on: () => () => {} }, newAgent);
        liveSessions.set(newSessionId, newAgent);
        return {
          agent: newAgent,
          async dispose() {},
        };
      },
      async resume(options: any) {
        resumeCalled = true;
        const sessionId = String(options.resumeSessionId);
        const session = persistedSessions.get(sessionId);
        if (!session) throw new Error("persisted session not found");
        const resumedAgent = {
          session,
          async whenIdle() {},
          followup() {
            session.append("turn/start", {});
            session.append("assistant/message", { message: { content: [{ type: "text", text: "恢复执行" }] } });
            session.append("turn/end", { reason: { kind: "completed" } });
          },
          cancel() {},
        };
        await options?.setup?.({ on: () => () => {} }, resumedAgent);
        liveSessions.set(sessionId, resumedAgent);
        return {
          agent: resumedAgent,
          async dispose() {},
        };
      },
    },
    workspaceRegistry: {
      get(id: unknown) {
        return workspaces[String(id)];
      },
      async resolveByPath(path: string) {
        return Object.values(workspaces).find((w) => w.path === path);
      },
    },
    agentPresets: {
      mount: async () => {},
      composedPreset: () => "standard",
    },
    sessions: {
      flush: async () => {},
      get(id: unknown) {
        return persistedSessions.get(String(id));
      },
    },
    get: () => undefined,
    on(name: string, listener: any) {
      if (name === "session/event") listeners.push(listener);
      return () => {};
    },
  });

  try {
    const scope = { sessionId: "session_1", creatorKind: "web" as const };
    const created = await service.create(scope, {
      name: "重启恢复测试",
      prompt: "检查",
      schedule: { kind: "daily", time: "09:00", timeZone: "Asia/Shanghai" },
      sessionMode: "reuse",
      workspace: "ws_1",
    });

    service.start();

    // 1. 首轮运行，绑定 session1
    const run1 = await service.runNow(scope, created.id);
    for (let i = 0; i < 50; i++) {
      const item = runs.get(run1.id);
      if (item && item.status !== "queued" && item.status !== "running") break;
      await new Promise((r) => setTimeout(r, 20));
    }
    await new Promise((r) => setTimeout(r, 50));
    const def1 = definitions.get(created.id);
    const session1Id = def1?.activeSessionId;
    assert.ok(session1Id, "首轮必须绑定 activeSessionId");

    // 2. 模拟宿主重启：清空内存中存活的 Agent，只保留持久化数据库 session 记录
    liveSessions.clear();
    assert.equal(liveSessions.size, 0, "内存 Agent 已随宿主重启清空");

    // 3. 再次触发运行：必须通过 resume 恢复旧会话
    const run2 = await service.runNow(scope, created.id);
    for (let i = 0; i < 50; i++) {
      const item = runs.get(run2.id);
      if (item && item.status !== "queued" && item.status !== "running") break;
      await new Promise((r) => setTimeout(r, 20));
    }
    await new Promise((r) => setTimeout(r, 50));
    const def2 = definitions.get(created.id);
    assert.equal(resumeCalled, true, "宿主重启后必须调用 agents.resume 恢复会话");
    assert.equal(def2?.activeSessionId, session1Id, "恢复成功后必须继续复用同一个 activeSessionId");
  } finally {
    await service.dispose();
  }
});


test("sessionMode 为 reuse 时，若任务变更了 agentPreset，必须拒绝复用旧预设会话并自愈新建", async () => {
  const liveSessions = new Map<string, any>();
  const events: any[] = [];
  const listeners: any[] = [];
  const createMockAgent = (sessionId: string, cwd: string, preset: string) => {
    const session = {
      id: sessionId,
      header: { cwd, agentPreset: preset },
      get seq() { return events.length },
      append(type: string, data: any) {
        const evt = { seq: events.length, type, data };
        events.push(evt);
        for (const l of listeners) l(session, evt);
      },
    };
    return {
      session,
      async whenIdle() {},
      followup() {
        session.append("turn/start", {});
        session.append("assistant/message", { message: { content: [{ type: "text", text: "已执行" }] } });
        session.append("turn/end", { reason: { kind: "completed" } });
      },
      cancel() {},
    };
  };

  const workspaces: Record<string, any> = {
    ws_1: { id: "ws_1", title: "ws1", path: "D:\\work\\ws1", status: async () => "ok", attachSession: async () => {} },
  };

  const defaultAgent = {
    session: {
      header: { cwd: "D:\\work\\ws1", agentPreset: "standard" },
      requestHeader: () => ({ config: { provider: "deepseek", model: "v4" } }),
    },
    ctx: {},
  };

  let createdPreset: string | undefined;
  const { service, definitions, runs } = await makeService({}, {}, {
    agents: {
      withoutInitiator: (callback: () => unknown) => callback(),
      get(id: unknown) {
        if (String(id) === "session_1") return defaultAgent;
        return liveSessions.get(String(id));
      },
      async create(options: any) {
        const newSessionId = String(options.sessionId);
        const cwd = options?.meta?.cwd ?? "D:\\work\\ws1";
        const preset = options?.meta?.agentPreset ?? "standard";
        createdPreset = preset;
        const newAgent = createMockAgent(newSessionId, cwd, preset);
        await options?.setup?.({ on: () => () => {} }, newAgent);
        liveSessions.set(newSessionId, newAgent);
        return {
          agent: newAgent,
          async dispose() {},
        };
      },
    },
    workspaceRegistry: {
      get(id: unknown) {
        return workspaces[String(id)];
      },
      async resolveByPath(path: string) {
        return Object.values(workspaces).find((w) => w.path === path);
      },
    },
    agentPresets: {
      mount: async () => {},
      composedPreset: () => "standard",
    },
    sessions: {
      flush: async () => {},
      get: (id: unknown) => liveSessions.get(String(id))?.session,
    },
    get: () => undefined,
    on(name: string, listener: any) {
      if (name === "session/event") listeners.push(listener);
      return () => {};
    },
  });

  try {
    const scope = { sessionId: "session_1", creatorKind: "web" as const };
    const created = await service.create(scope, {
      name: "预设切换自愈测试",
      prompt: "检查",
      schedule: { kind: "daily", time: "09:00", timeZone: "Asia/Shanghai" },
      sessionMode: "reuse",
      agentPreset: "standard",
      workspace: "ws_1",
    });

    service.start();

    // 1. 首轮运行，绑定 standard 预设的会话
    const run1 = await service.runNow(scope, created.id);
    for (let i = 0; i < 50; i++) {
      const item = runs.get(run1.id);
      if (item && item.status !== "queued" && item.status !== "running") break;
      await new Promise((r) => setTimeout(r, 20));
    }
    await new Promise((r) => setTimeout(r, 50));
    const def1 = definitions.get(created.id);
    const session1Id = def1?.activeSessionId;
    assert.ok(session1Id, "首轮必须绑定 activeSessionId");
    assert.equal(createdPreset, "standard");

    // 2. 更新任务，将 agentPreset 切换为 ptc
    await service.update(scope, created.id, {
      agentPreset: "ptc",
    });

    // 3. 再次触发运行：必须拒绝复用 standard 预设会话，重新新建 ptc 会话
    const run2 = await service.runNow(scope, created.id);
    for (let i = 0; i < 50; i++) {
      const item = runs.get(run2.id);
      if (item && item.status !== "queued" && item.status !== "running") break;
      await new Promise((r) => setTimeout(r, 20));
    }
    await new Promise((r) => setTimeout(r, 50));
    const def2 = definitions.get(created.id);
    assert.equal(createdPreset, "ptc", "必须以 ptc 预设重新创建");
    assert.notEqual(def2?.activeSessionId, session1Id, "预设不一致时必须绑定新会话 ID");
  } finally {
    await service.dispose();
  }
});

test("sessionMode 为 reuse 时，若 activeSessionId 处于 archivedSessionIds 中，必须拒绝 resume 并自愈新建", async () => {
  const persistedSessions = new Map<string, any>();
  const archivedIds: string[] = [];
  const events: any[] = [];
  const listeners: any[] = [];
  const createMockAgent = (sessionId: string, cwd: string) => {
    const session = {
      id: sessionId,
      header: { cwd, agentPreset: "standard" },
      get seq() { return events.length },
      append(type: string, data: any) {
        const evt = { seq: events.length, type, data };
        events.push(evt);
        for (const l of listeners) l(session, evt);
      },
    };
    persistedSessions.set(sessionId, session);
    return {
      session,
      async whenIdle() {},
      followup() {
        session.append("turn/start", {});
        session.append("assistant/message", { message: { content: [{ type: "text", text: "已执行" }] } });
        session.append("turn/end", { reason: { kind: "completed" } });
      },
      cancel() {},
    };
  };

  const workspaces: Record<string, any> = {
    ws_1: { id: "ws_1", title: "ws1", path: "D:\\work\\ws1", status: async () => "ok", attachSession: async () => {} },
  };

  const defaultAgent = {
    session: {
      header: { cwd: "D:\\work\\ws1", agentPreset: "standard" },
      requestHeader: () => ({ config: { provider: "deepseek", model: "v4" } }),
    },
    ctx: {},
  };

  let resumeCalled = false;
  let createCount = 0;
  const { service, definitions, runs } = await makeService({}, {}, {
    agents: {
      withoutInitiator: (callback: () => unknown) => callback(),
      get(id: unknown) {
        if (String(id) === "session_1") return defaultAgent;
        return undefined; // 模拟已重启，内存无 liveAgent
      },
      async create(options: any) {
        createCount++;
        const newSessionId = String(options.sessionId);
        const cwd = options?.meta?.cwd ?? "D:\\work\\ws1";
        const newAgent = createMockAgent(newSessionId, cwd);
        await options?.setup?.({ on: () => () => {} }, newAgent);
        return {
          agent: newAgent,
          async dispose() {},
        };
      },
      async resume(options: any) {
        resumeCalled = true;
        const sessionId = String(options.resumeSessionId);
        const session = persistedSessions.get(sessionId);
        const resumedAgent = createMockAgent(sessionId, "D:\\work\\ws1");
        await options?.setup?.({ on: () => () => {} }, resumedAgent);
        return {
          agent: resumedAgent,
          async dispose() {},
        };
      },
    },
    workspaceRegistry: {
      get(id: unknown) {
        return workspaces[String(id)];
      },
      async resolveByPath(path: string) {
        return Object.values(workspaces).find((w) => w.path === path);
      },
      get archivedSessionIds() {
        return archivedIds;
      },
    },
    agentPresets: {
      mount: async () => {},
      composedPreset: () => "standard",
    },
    sessions: {
      flush: async () => {},
      get(id: unknown) {
        return persistedSessions.get(String(id));
      },
    },
    get: () => undefined,
    on(name: string, listener: any) {
      if (name === "session/event") listeners.push(listener);
      return () => {};
    },
  });

  try {
    const scope = { sessionId: "session_1", creatorKind: "web" as const };
    const created = await service.create(scope, {
      name: "归档防御测试",
      prompt: "检查",
      schedule: { kind: "daily", time: "09:00", timeZone: "Asia/Shanghai" },
      sessionMode: "reuse",
      workspace: "ws_1",
    });

    service.start();

    // 1. 首轮运行
    const run1 = await service.runNow(scope, created.id);
    for (let i = 0; i < 50; i++) {
      const item = runs.get(run1.id);
      if (item && item.status !== "queued" && item.status !== "running") break;
      await new Promise((r) => setTimeout(r, 20));
    }
    await new Promise((r) => setTimeout(r, 50));
    const def1 = definitions.get(created.id);
    const session1Id = def1?.activeSessionId;
    assert.ok(session1Id, "首轮必须绑定 activeSessionId");

    // 2. 将 session1Id 标记为已归档
    archivedIds.push(session1Id!);

    // 3. 再次运行：必须拒绝 resume 已归档会话，自愈新建
    const run2 = await service.runNow(scope, created.id);
    for (let i = 0; i < 50; i++) {
      const item = runs.get(run2.id);
      if (item && item.status !== "queued" && item.status !== "running") break;
      await new Promise((r) => setTimeout(r, 20));
    }
    await new Promise((r) => setTimeout(r, 50));
    const def2 = definitions.get(created.id);
    assert.equal(resumeCalled, false, "已归档会话严禁调用 resume");
    assert.notEqual(def2?.activeSessionId, session1Id, "必须自愈重新绑定新会话");
    assert.equal(createCount, 2, "必须通过 create 新建会话");
  } finally {
    await service.dispose();
  }
});

test("sessionMode 为 reuse 且宿主无 LiveAgent 时，若持久化会话的预设与任务当前预设不一致，canResumeSession 必须拒绝并自愈新建", async () => {
  const persistedSessions = new Map<string, any>();
  const events: any[] = [];
  const listeners: any[] = [];
  const createMockAgent = (sessionId: string, cwd: string, preset: string) => {
    const session = {
      id: sessionId,
      header: { cwd, agentPreset: preset },
      get seq() { return events.length },
      append(type: string, data: any) {
        const evt = { seq: events.length, type, data };
        events.push(evt);
        for (const l of listeners) l(session, evt);
      },
    };
    persistedSessions.set(sessionId, session);
    return {
      session,
      async whenIdle() {},
      followup() {
        session.append("turn/start", {});
        session.append("assistant/message", { message: { content: [{ type: "text", text: "已执行" }] } });
        session.append("turn/end", { reason: { kind: "completed" } });
      },
      cancel() {},
    };
  };

  const workspaces: Record<string, any> = {
    ws_1: { id: "ws_1", title: "ws1", path: "D:\\work\\ws1", status: async () => "ok", attachSession: async () => {} },
  };

  const defaultAgent = {
    session: {
      header: { cwd: "D:\\work\\ws1", agentPreset: "standard" },
      requestHeader: () => ({ config: { provider: "deepseek", model: "v4" } }),
    },
    ctx: {},
  };

  let createCount = 0;
  let resumeCalled = false;
  const { service, definitions, runs } = await makeService({}, {}, {
    agents: {
      withoutInitiator: (callback: () => unknown) => callback(),
      get(id: unknown) {
        if (String(id) === "session_1") return defaultAgent;
        // 模拟重启后无 LiveAgent
        return undefined;
      },
      async create(options: any) {
        createCount++;
        const newSessionId = String(options.sessionId);
        const cwd = options?.meta?.cwd ?? "D:\\work\\ws1";
        const preset = options?.meta?.agentPreset ?? "standard";
        const newAgent = createMockAgent(newSessionId, cwd, preset);
        await options?.setup?.({ on: () => () => {} }, newAgent);
        return {
          agent: newAgent,
          async dispose() {},
        };
      },
      async resume(options: any) {
        resumeCalled = true;
        const sessionId = String(options.resumeSessionId);
        const session = persistedSessions.get(sessionId);
        const resumedAgent = createMockAgent(sessionId, session?.header?.cwd ?? "D:\\work\\ws1", session?.header?.agentPreset ?? "standard");
        await options?.setup?.({ on: () => () => {} }, resumedAgent);
        return {
          agent: resumedAgent,
          async dispose() {},
        };
      },
    },
    workspaceRegistry: {
      get(id: unknown) {
        return workspaces[String(id)];
      },
      async resolveByPath(path: string) {
        return Object.values(workspaces).find((w) => w.path === path);
      },
    },
    agentPresets: {
      mount: async () => {},
      composedPreset: () => "standard",
    },
    sessions: {
      flush: async () => {},
      // 真实宿主冷启动时内存中无 live session，sessions.get 必须返回 undefined
      get: () => undefined,
    },
    get: () => undefined,
    on(name: string, listener: any) {
      if (name === "session/event") listeners.push(listener);
      return () => {};
    },
  });

  try {
    const scope = { sessionId: "session_1", creatorKind: "web" as const };
    const created = await service.create(scope, {
      name: "持久化预设不一致防御测试",
      prompt: "检查",
      schedule: { kind: "daily", time: "09:00", timeZone: "Asia/Shanghai" },
      sessionMode: "reuse",
      agentPreset: "standard",
      workspace: "ws_1",
    });

    service.start();

    // 1. 首轮运行，绑定 standard 预设会话
    const run1 = await service.runNow(scope, created.id);
    for (let i = 0; i < 50; i++) {
      const item = runs.get(run1.id);
      if (item && item.status !== "queued" && item.status !== "running") break;
      await new Promise((r) => setTimeout(r, 20));
    }
    await new Promise((r) => setTimeout(r, 50));
    const def1 = definitions.get(created.id);
    const session1Id = def1?.activeSessionId;
    assert.ok(session1Id, "首轮必须绑定 activeSessionId");
    assert.equal(def1?.activeSessionPreset, "standard", "首轮必须记录 activeSessionPreset 为 standard");

    // 2. 将任务的预设更新为 ptc
    await service.update(scope, created.id, {
      agentPreset: "ptc",
    });

    // 3. 再次运行：canResumeSession 必须检测出持久化会话的预设(standard)与目标预设(ptc)不一致，严禁调用 resume
    resumeCalled = false;
    const run2 = await service.runNow(scope, created.id);
    for (let i = 0; i < 50; i++) {
      const item = runs.get(run2.id);
      if (item && item.status !== "queued" && item.status !== "running") break;
      await new Promise((r) => setTimeout(r, 20));
    }
    await new Promise((r) => setTimeout(r, 50));
    const def2 = definitions.get(created.id);
    assert.equal(resumeCalled, false, "预设不一致时 canResumeSession 必须返回 false，严禁调用 resume");
    assert.notEqual(def2?.activeSessionId, session1Id, "必须自愈重新绑定新会话");
    assert.equal(def2?.activeSessionPreset, "ptc", "重新自愈后必须更新 activeSessionPreset 为 ptc");
    assert.equal(createCount, 2, "必须通过 create 新建会话");
  } finally {
    await service.dispose();
  }
});

test("canResumeSession: 当工作区物理路径与 expectedCwd 不一致时必须拒绝 resume 返回 false", async () => {
  const sessionId = AUTOMATION_SESSION_PREFIX + "test_path_mismatch";
  const workspaces: Record<string, any> = {
    ws_1: { id: "ws_1", title: "ws1", path: "D:\work\ws1_migrated", status: async () => "ok" },
  };
  const persistedSessions = new Map<string, any>([
    [sessionId, { id: sessionId, header: { cwd: "D:\work\ws1", agentPreset: "standard" } }],
  ]);
  const { service } = await makeService({}, {}, {
    agents: {
      get: () => undefined,
      resume: async () => ({}),
    },
    workspaceRegistry: {
      get: (id: unknown) => workspaces[String(id)],
    },
    sessions: {
      get: (id: unknown) => persistedSessions.get(String(id)),
    },
  });

  try {
    const canResume = await (service as any).canResumeSession("ws_1", "D:\work\ws1", "standard", sessionId);
    assert.equal(canResume, false, "ws.path !== expectedCwd 时必须拒绝 resume 返回 false");
  } finally {
    await service.dispose();
  }
});

test("canResumeSession: 当 boundPreset 与 expectedAgentPreset 不一致时必须拒绝 resume 返回 false", async () => {
  const sessionId = AUTOMATION_SESSION_PREFIX + "test_preset_mismatch";
  const workspaces: Record<string, any> = {
    ws_1: { id: "ws_1", title: "ws1", path: "D:/work/ws1", status: async () => "ok" },
  };
  const { service } = await makeService({}, {}, {
    agents: {
      get: () => undefined,
      resume: async () => ({}),
    },
    workspaceRegistry: {
      get: (id: unknown) => workspaces[String(id)],
    },
    sessions: {
      get: () => undefined,
    },
  });

  try {
    const canResumeMismatch = await (service as any).canResumeSession("ws_1", "D:/work/ws1", "ptc", sessionId, "standard");
    assert.equal(canResumeMismatch, false, "boundPreset 与 expectedAgentPreset 不一致时必须返回 false");

    const canResumeMatch = await (service as any).canResumeSession("ws_1", "D:/work/ws1", "ptc", sessionId, "ptc");
    assert.equal(canResumeMatch, true, "boundPreset 与 expectedAgentPreset 一致时应返回 true");
  } finally {
    await service.dispose();
  }
});

test("sessionMode 为 reuse 时无论 maxConcurrentRuns 设置为几，有效并发限制都强制为 1，运行中禁止并发触发", async () => {
  const definition = sampleDefinition({
    sessionMode: "reuse",
    maxConcurrentRuns: 3,
  });
  const { service, runs } = await makeService({ definitions: [definition] });
  const scope = { sessionId: "session_1", creatorKind: "web" as const };

  try {
    // 第一次手动触发成功，排队 1 个
    const first = await service.runNow(scope, definition.id);
    assert.equal(first.status, "queued");

    // 第二次手动触发应该被拒绝（reuse 模式同一时间只能有 1 个任务）
    await assert.rejects(
      () => service.runNow(scope, definition.id),
      /并发上限/
    );

    // 定时调度 claimLatestDue 也应跳过
    const internals = service as any;
    await internals.claimLatestDue(
      definition,
      "2026-08-16T01:00:00.000Z",
      [...runs.entries()].map(([, r]) => r)
    );
    const skipped = [...runs.entries()].map(([, r]) => r).filter((r) => r.status === "skipped");
    assert.equal(skipped.length, 1);
    assert.equal(skipped[0]?.error?.code, "overlap");
  } finally {
    await service.dispose();
  }
});

test("sessionMode 为 reuse 时首次运行分配 sessionId 后在执行中 definition 的 activeSessionId 就已提前绑定", async () => {
  let capturedSessionIdDuringRun: string | null = null;
  let runningPromiseResolve: (() => void) | undefined;
  const runningGate = new Promise<void>((resolve) => {
    runningPromiseResolve = resolve;
  });

  const mockAgent = {
    session: { id: "mock", append: () => {} },
    whenIdle: async () => {},
    followup: () => {},
    cancel: () => {},
  };

  const definition = sampleDefinition({
    sessionMode: "reuse",
  });

  const { service, definitions, runs } = await makeService(
    { definitions: [definition] },
    {},
    {
      agents: {
        withoutInitiator: (cb: () => unknown) => cb(),
        get: () => undefined,
        async create(opts: any) {
          const sid = String(opts.sessionId);
          // 在执行开始时检查 definition 的 activeSessionId 是否已经提前被写入！
          const currentDef = definitions.get(definition.id);
          capturedSessionIdDuringRun = currentDef?.activeSessionId ?? null;
          await opts?.setup?.({ on: () => () => {} }, mockAgent);
          return {
            agent: mockAgent,
            async dispose() {},
          };
        },
      },
      workspaceRegistry: {
        get: () => ({ id: "ws_1", path: definition.cwd, status: async () => "ok", attachSession: async () => {} }),
      },
      sessions: { flush: async () => {} },
    }
  );

  try {
    const internals = service as any;
    const run = createManualRun(definition, "2026-08-16T00:50:00.000Z");
    await internals.executeRun(run, new AbortController().signal);
    assert.ok(capturedSessionIdDuringRun !== null, "执行期间 definition.activeSessionId 必须已提前绑定");
    assert.match(capturedSessionIdDuringRun!, /^dsh-automation-session-/);
  } finally {
    await service.dispose();
  }
});

test("sessionMode 为 reuse 且首次运行创建失败未产出会话时，必须回滚提前绑定的 activeSessionId", async () => {
  const definition = sampleDefinition({ sessionMode: "reuse", activeSessionId: null });
  const { service, definitions } = await makeService(
    { definitions: [definition] },
    {},
    {
      agents: {
        withoutInitiator: (cb: () => unknown) => cb(),
        get: () => undefined,
        async create() {
          throw new Error("工作区不存在，会话创建失败");
        },
      },
      workspaceRegistry: {
        get: () => ({ id: "ws_1", path: definition.cwd, status: async () => "ok", attachSession: async () => {} }),
      },
      sessions: { flush: async () => {} },
    }
  );

  try {
    const internals = service as any;
    const run = createManualRun(definition, "2026-08-16T00:50:00.000Z");
    await internals.executeRun(run, new AbortController().signal);
    const updatedDef = definitions.get(definition.id);
    assert.equal(updatedDef?.activeSessionId, null, "执行失败未产出会话时，activeSessionId 必须回滚为 null，杜绝幽灵会话");
  } finally {
    await service.dispose();
  }
});

test("sessionMode 为 reuse 且 maxConcurrentRuns 为 2 时，startQueuedRuns 也严格限制并发数为 1", async () => {
  const definition = sampleDefinition({ sessionMode: "reuse", maxConcurrentRuns: 2 });
  const { service, runs } = await makeService({ definitions: [definition] });
  const first = createManualRun(definition, "2026-08-16T00:50:00.000Z");
  const second = createManualRun(definition, "2026-08-16T00:51:00.000Z");
  await runs.put(first.id, { ...first, status: "queued" });
  await runs.put(second.id, { ...second, status: "queued" });

  const internals = service as any;
  const started: string[] = [];
  internals.startRun = (run: AutomationRun) => started.push(run.id);
  await internals.startQueuedRuns();
  assert.equal(started.length, 1, "reuse 模式下 startQueuedRuns 必须只启动 1 个排队任务");
});

test("collectModelOptions 透传宿主模型的字符串与 LocalizedText badge，缺失或无效时忽略", async () => {
  const { service } = await makeService({}, {}, {
    llm: {
      listProviders: () => [
        { id: "deepseek-account", name: "DeepSeek Account" },
        { id: "deepseek-official", name: "DeepSeek" },
      ],
      async listModels(provider: string) {
        if (provider === "deepseek-account") {
          return [
            { id: "deepseek-flash", name: "DeepSeek-V4.1-Flash" },
            {
              id: "deepseek-v4-pro",
              name: "DeepSeek-V4-Pro",
              badge: { text: { en: "Pro", zh: "专业版" }, tone: "success" },
            },
            {
              id: "deepseek-empty-badge",
              name: "DeepSeek-Empty",
              badge: { text: "   ", tone: "info" },
            },
          ];
        }
        return [
          {
            id: "deepseek-flash",
            name: "DeepSeek-V4.1-Flash",
            badge: { text: "1017", tone: "info" },
          },
          {
            id: "deepseek-resolved",
            name: "DeepSeek-Resolved",
            badge: { text: "Old", tone: "neutral" },
          },
          {
            id: "deepseek-bad-tone",
            name: "DeepSeek-BadTone",
            badge: { text: "Beta", tone: "invalid-tone" },
          },
        ];
      },
      async resolveModelInfo(_provider: string, model: string) {
        if (model === "deepseek-resolved") {
          return {
            badge: { text: { en: "Updated", zh: "新版" }, tone: "warning" },
          };
        }
        return {};
      },
    },
  });

  try {
    const snap = await service.snapshot({
      sessionId: "settings",
      creatorKind: "web",
      hostWide: true,
    });
    const byKey = new Map(snap.models.map((item) => [`${item.provider}::${item.model}`, item]));

    // 老宿主或未下发 badge 时，deepseek-flash 不得自带或伪造 badge
    assert.equal(byKey.get("deepseek-account::deepseek-flash")?.badge, undefined);
    // 多语言对象 badge 应完整透传
    assert.deepEqual(byKey.get("deepseek-account::deepseek-v4-pro")?.badge, {
      text: { en: "Pro", zh: "专业版" },
      tone: "success",
    });
    // 空文本与非法 tone 应安全忽略
    assert.equal(byKey.get("deepseek-account::deepseek-empty-badge")?.badge, undefined);
    assert.equal(byKey.get("deepseek-official::deepseek-bad-tone")?.badge, undefined);
    // 字符串 badge 与 resolveModelInfo 覆盖优先
    assert.deepEqual(byKey.get("deepseek-official::deepseek-flash")?.badge, {
      text: "1017",
      tone: "info",
    });
    assert.deepEqual(byKey.get("deepseek-official::deepseek-resolved")?.badge, {
      text: { en: "Updated", zh: "新版" },
      tone: "warning",
    });
  } finally {
    await service.dispose();
  }
});
