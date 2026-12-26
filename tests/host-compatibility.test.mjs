// 独立进程加载 npm 宿主实现，不使用 register-dsh-stubs；模型响应固定且不联网。
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { Context, Inject, resolveConfig } from "@deepseek-ai/cordis";

const requireResolver = createRequire(import.meta.url);
import { load } from "js-yaml";
import { applyEntryPatches } from "@deepseek-ai/cordis-plugin-include";
import LlmRuntime, { LlmAdapter } from "@deepseek-ai/dsh-llm";
import SessionProjectionRegistry from "@deepseek-ai/dsh-session-projection";
import SystemPrompt from "@deepseek-ai/dsh-system-prompt";
import ToolRuntime from "@deepseek-ai/dsh-tools";
import AgentRegistry from "@deepseek-ai/dsh-agent";
import AgentLoop from "@deepseek-ai/dsh-agent-loop";
import ApprovalService from "@deepseek-ai/dsh-user-approval";
import PermissionPresets from "@deepseek-ai/dsh-permission-presets";
import * as Connection from "@deepseek-ai/dsh-client-connection";
import { apply as applyAutomation, Config as HostConfig, inject as automationInject } from "../src/index.ts";
import { registerAutomationRpc } from "../src/rpc.ts";
import { createDefinition, createScheduledRun } from "../src/domain.ts";
import { executeAutomationRun } from "../src/executor.ts";

/**
 * 兼容 0.2.2～0.2.3-alpha.3（dsh-session 默认导出 SessionStore）
 * 与 0.2.3-alpha.4+（拆分 dsh-session-store 与 dsh-session-data-persisted）。
 */
async function installSessionHostPlugins(ctx) {
  const sessionMod = await import("@deepseek-ai/dsh-session");
  if (typeof sessionMod.default === "function") {
    await ctx.plugin(sessionMod.default);
    return;
  }
  const storeMod = await import("@deepseek-ai/dsh-session-store");
  const dataMod = await import("@deepseek-ai/dsh-session-data-persisted");
  if (typeof storeMod.default !== "function" || typeof dataMod.default !== "function") {
    throw new Error(
      `未知的 @deepseek-ai/dsh-session 宿主形状（${hostVersion}）：未找到 SessionStore 或 PersistedSessionDataService 默认导出`,
    );
  }
  await ctx.plugin(storeMod.default);
  await ctx.plugin(dataMod.default);
}

class FixedAdapter extends LlmAdapter {
  requests = [];
  async resolveModel(provider, model) {
    return { provider, id: model, name: model };
  }
  async *stream(request) {
    this.requests.push(request);
    yield { type: "block-start", index: 0, blockType: "text" };
    yield { type: "text-delta", index: 0, text: "兼容性验收通过" };
    yield {
      type: "block-end",
      index: 0,
      block: { type: "text", text: "兼容性验收通过" },
    };
    yield { type: "usage", usage: { inputTokens: 10, outputTokens: 5 } };
    yield { type: "finish", reason: { kind: "stop" } };
  }
}

async function ensureToolRuntimeReady(ctx) {
  const toolsDir = dirname(requireResolver.resolve("@deepseek-ai/dsh-tools"));
  const pipelineUrl = pathToFileURL(join(toolsDir, "pipeline.js")).href;
  if (typeof ctx.tools?.setRoot === "function") {
    const { NativeToolRegistry } = await import(pipelineUrl);
    ctx.tools.setRoot(new NativeToolRegistry());
    return;
  }
  if (typeof ctx.tools?.setExecutor === "function") {
    try {
      const indexUrl = pathToFileURL(join(toolsDir, "index.js")).href;
      const { ToolExecutionPipeline, executeToolBatch } = await import(pipelineUrl);
      const toolsMod = await import(indexUrl);
      const pipeline = new ToolExecutionPipeline(ctx);
      ctx.tools.setExecutor({
        describe: (tools) => ({ schemas: tools.map((d) => toolsMod.projectToolSchema ? toolsMod.projectToolSchema(d, false) : []) }),
        execute: async (input) => {
          const isSingleCall = !input.calls && input.name;
          const batchInput = isSingleCall
            ? { ...input, calls: [{ id: input.callId, name: input.name, arguments: JSON.stringify(input.arguments ?? {}) }] }
            : input;
          const outcome = await executeToolBatch(batchInput, pipeline, () => 10);
          return isSingleCall ? (outcome.results[0]?.result ?? outcome) : outcome;
        },
      });
    } catch {}
  }
}

const hostVersion = process.env.DSH_TEST_VERSION ?? "0.4.0-alpha.2";
const sessionHeaderVersion = 4;

test(`${hostVersion} 真实 Connection 在插件作用域注册和卸载自动化 RPC`, async (t) => {
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  const routes = new Set();
  const startupService = "webRuntime";
  ctx.provide(startupService, { trustedHosts: [] });
  // 与真实 Loader 一致：WebServer 来自兄弟插件，不能用根 Context 的无条件提供掩盖缺失注入。
  await ctx.plugin({
    apply(owner) {
      owner.provide("webServer", {
        port: 0,
        register(route) {
          routes.add(route);
          return () => routes.delete(route);
        },
        registerUpgrade() {
          return () => {};
        },
        tapIndex() {
          return () => {};
        },
      });
    },
  });
  let record;
  ctx.provide("credentials", {
    async readRecord() {
      return record;
    },
    async modifyRecord(_key, mutate) {
      record = await mutate(record);
      return record;
    },
  });
  const patches = load(
    await readFile(new URL("../cordis.patch.yml", import.meta.url), "utf8"),
  );
  assert.ok(Array.isArray(patches), "bundle 必须是 YAML 补丁列表");
  const warnings = [];
  const base = [
    {
      id: "connection",
      name: "@deepseek-ai/dsh-client-connection",
      inject: [startupService],
    },
  ];
  // 先用官方引擎替换配置，再按 Loader 语义合并插件源码依赖，覆盖两个层次。
  const applied = applyEntryPatches(base, patches, (...args) =>
    warnings.push(args),
  );
  const entries = Array.isArray(applied) ? applied : applied.data;
  const entry = entries.find((item) => item.id === "connection");
  assert.deepEqual(warnings, []);
  assert.deepEqual(entry?.inject, [startupService], "必须保留官方 Connection 的配置依赖");
  assert.deepEqual(base[0].inject, [startupService], "补丁不可污染原始 bundle");
  const inject = Inject.resolve(Connection.inject);
  Inject.resolve(entry.inject, inject);
  for (const dependency of Object.keys(Inject.resolve(Connection.inject)))
    assert.ok(dependency in inject);
  await ctx.plugin({ ...Connection, inject });
  let remove;
  await ctx.plugin({
    inject: automationInject.filter(service => service === "connection" || service === "webServer"),
    apply(owner) {
      remove = registerAutomationRpc(owner, {});
    },
  });
  assert.ok([...routes].some((route) => route.path === "/dsh-automation"));
  await remove();
  assert.ok(![...routes].some((route) => route.path === "/dsh-automation"));
});

test("自动化补丁保留 Connection 的配置及自定义注入", async () => {
  const patches = load(
    await readFile(new URL("../cordis.patch.yml", import.meta.url), "utf8"),
  );
  assert.ok(Array.isArray(patches));
  const service = "webRuntime";
  const base = [{
    id: "connection",
    name: "@deepseek-ai/dsh-client-connection",
    inject: [service, "customExtra"],
    config: {
      trustedHosts: { __jsExpr: `ctx.${service}.trustedHosts` },
      recovery: { maxRetries: 7 },
    },
  }];
  const appliedResult = applyEntryPatches(base, patches, () => assert.fail("补丁不应告警"));
  const applied = Array.isArray(appliedResult) ? appliedResult : appliedResult.data;
  assert.deepEqual(applied[0], base[0]);
  assert.notEqual(applied[0], base[0]);
});

test(`${hostVersion} 真实 AgentLoop 执行自动化、保留权限日志并释放 Agent`, {
  timeout: 10_000,
}, async (t) => {
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  await ctx.plugin(LlmRuntime);
  await installSessionHostPlugins(ctx);
  await ctx.plugin(SessionProjectionRegistry);
  await ctx.plugin(SystemPrompt);
  await ctx.plugin(ToolRuntime);
  await ensureToolRuntimeReady(ctx);
  await ctx.plugin(AgentRegistry);
  await ctx.plugin(ApprovalService);
  // 此夹具不执行 shell，只提供权限预设读取的宿主能力描述。
  ctx.provide("shell", { sandboxMode: "workspace-write" });
  await ctx.plugin(PermissionPresets, { defaultPreset: "workspace-write" });
  await ctx.plugin(AgentLoop);
  const adapter = new FixedAdapter();
  ctx.llm.registerAdapter(["compat"], adapter);
  const cwd = process.cwd();
  const attached = [];
  const isV4Workspace = /^0\.(?:[4-9]|\d{2,})\./.test(hostVersion);
  ctx.provide("workspaceRegistry", isV4Workspace
    ? {
        environments: {
          mainDirectory: (envId) => (envId === "env-compat" ? cwd : undefined),
          unavailable: async () => [],
        },
        get: () => ({
          id: "compat-workspace",
          title: "compat",
          defaultEnvironmentId: "env-compat",
          attachSession: async (id) => {
            attached.push(id);
          },
        }),
      }
    : {
        get: () => ({
          path: cwd,
          status: async () => "ok",
          attachSession: async (id) => {
            attached.push(id);
          },
        }),
      });
  ctx.provide("agentDefaultModel", {
    currentSelection: () => ({ provider: "compat", model: "fixed" }),
  });
  ctx.provide("agentPresets", {
    mount: async (agentCtx) => {
      assert.throws(() => agentCtx.agent, /cannot get property "agent"/);
    },
  });
  let session;
  ctx.on("agent/created", ({ agent }) => {
    session = agent.session;
  });
  const definition = createDefinition({
    id: "compat",
    name: "新版宿主验收",
    prompt: "输出验收结果",
    schedule: { kind: "once", at: "2026-09-11T00:00:00Z", timeZone: "UTC" },
    workspaceId: "compat-workspace",
    cwd,
    agentPreset: "standard",
    provider: "compat",
    model: "fixed",
    permissionPreset: "danger-full-access",
    createdBy: { kind: "web", sessionId: "source" },
    now: "2026-09-10T00:00:00Z",
  });
  const run = createScheduledRun(definition, "2026-09-11T00:00:00Z");
  const result = await executeAutomationRun(ctx, definition, run, {
    sessionId: "compat-run",
    runTimeoutMs: 3_000,
  });
  assert.equal(result.status, "succeeded", JSON.stringify(result));
  assert.equal(result.summary, "兼容性验收通过");
  assert.equal(adapter.requests.length, 1);
  assert.deepEqual(attached, ["compat-run"]);
  const events =
    typeof session.snapshotEvents === "function"
      ? session.snapshotEvents()
      : session.events;
  assert.equal(session.header.version, sessionHeaderVersion);
  assert.equal(
    events.findLast((event) => event.type === "permission/preset")?.data.preset,
    "danger-full-access",
  );
  assert.equal(
    events.findLast((event) => event.type === "approval/policy")?.data.policy,
    "never",
  );
  assert.equal(ctx.agents.get("compat-run"), undefined);
  assert.equal(ctx.sessions.get("compat-run"), undefined);
});

test("真实 DSH Schema 可编译全部自动化管理工具", async () => {
  const { registerAutomationTools } = await import("../src/tools.ts");
  const registered = [];
  const agent = {
    id: "schema-regression",
    ctx: { tools: { register(definition) { registered.push(definition); return () => {}; } } },
  };
  const dispose = registerAutomationTools({ permissionNames: () => ["read-only"] }, agent);
  assert.equal(registered.length, 6);
  for (const name of ["automation_create", "automation_update"]) {
    const tool = registered.find(item => item.name === name);
    assert.equal(tool.parameters.properties.max_concurrent_runs.type, "integer");
    for (const field of ["provider", "model", "reasoning_effort"]) {
      assert.deepEqual(tool.parameters.properties[field].oneOf, [{ type: "string" }, { type: "null" }]);
      assert.equal(tool.parameters.required.includes(field), false);
    }
  }
  dispose();
});

test(`${hostVersion} 真实 AgentRegistry 下 apply 正常启动并仅向根会话挂载管理工具`, {
  timeout: 10_000,
}, async (t) => {
  const ctx = new Context();
  t.after(async () => {
    await ctx.fiber.dispose();
  });
  await ctx.plugin(LlmRuntime);
  await installSessionHostPlugins(ctx);
  await ctx.plugin(SessionProjectionRegistry);
  await ctx.plugin(SystemPrompt);
  await ctx.plugin(ToolRuntime);
  await ensureToolRuntimeReady(ctx);
  await ctx.plugin(AgentRegistry);
  await ctx.plugin(ApprovalService);
  ctx.provide("shell", { sandboxMode: "workspace-write" });
  await ctx.plugin(PermissionPresets, { defaultPreset: "workspace-write" });
  await ctx.plugin(AgentLoop);
  ctx.llm.registerAdapter(["compat"], new FixedAdapter());
  const cwd = process.cwd();
  const memTable = () => {
    const map = new Map();
    return {
      get: (k) => map.get(k),
      entries: () => map.entries(),
      keys: () => map.keys(),
      get size() { return map.size; },
      async put(k, v) { map.set(k, v); },
      async delete(k) { return map.delete(k); },
      async update(k, fn) { const n = fn(map.get(k)); map.set(k, n); return n; },
    };
  };
  const tables = new Map([["definitions", memTable()], ["runs", memTable()]]);
  ctx.provide("storageDomain", {
    async open() {
      return {
        name: "dsh_automation",
        table: (name) => tables.get(name),
        async close() {},
      };
    },
  });
  ctx.provide("workspaceRegistry", {
    list: () => [],
    get: () => undefined,
    resolveByPath: async () => undefined,
  });
  ctx.provide("agentDefaultModel", {
    currentSelection: () => ({ provider: "compat", model: "fixed" }),
  });
  ctx.provide("agentPresets", {
    defaultId: "standard",
    async mount() {},
  });
  ctx.provide("connection", {
    rpc: { handle: () => async () => {} },
  });
  ctx.provide("webServer", {
    register: () => () => {},
  });

  const legacyRoots = typeof ctx.agents.roots === "function";
  const createChild = async (sessionId, rootAgent) => ctx.agents.create(
    legacyRoots
      ? {
          sessionId,
          parentAgent: rootAgent,
          meta: { cwd },
          agentOptions: { provider: "compat", model: "fixed" },
          setup: async () => {},
        }
      : {
          sessionId,
          meta: { cwd, origin: "subagent", delegationDepth: 1 },
          agentOptions: { provider: "compat", model: "fixed", subagentDepth: 1 },
          setup: async () => {},
        },
  );

  const startupRoot = await ctx.agents.create({
    sessionId: "compat-apply-startup-root",
    meta: { cwd },
    agentOptions: { provider: "compat", model: "fixed" },
    setup: async () => {},
  });
  const startupChild = await createChild("compat-apply-startup-child", startupRoot.agent);

  await ctx.plugin({
    inject: automationInject,
    apply: (pluginCtx) => applyAutomation(pluginCtx, {
      runTimeoutMinutes: 60,
      misfireGraceMinutes: 15,
      historyLimit: 200,
    }),
  });

  assert.ok(ctx.tools.get("automation_create", startupRoot.agent) !== undefined);
  assert.equal(ctx.tools.get("automation_create", startupChild.agent), undefined);

  const liveRoot = await ctx.agents.create({
    sessionId: "compat-apply-live-root",
    meta: { cwd },
    agentOptions: { provider: "compat", model: "fixed" },
    setup: async () => {},
  });
  const liveChild = await createChild("compat-apply-live-child", liveRoot.agent);
  const ownedAutomation = await ctx.agents.create({
    sessionId: "dsh-automation-session-compat-owned",
    meta: { cwd },
    agentOptions: { provider: "compat", model: "fixed" },
    setup: async () => {},
  });

  assert.ok(ctx.tools.get("automation_create", liveRoot.agent) !== undefined);
  assert.equal(ctx.tools.get("automation_create", liveChild.agent), undefined);
  assert.equal(ctx.tools.get("automation_create", ownedAutomation.agent), undefined);
  if (typeof ctx.tools?.setRoot === "function") {
    const sideSession = await ctx.agents.create({
      sessionId: "compat-apply-side",
      meta: { cwd, origin: "side" },
      agentOptions: { provider: "compat", model: "fixed" },
      setup: async () => {},
    });
    assert.equal(ctx.tools.get("automation_create", sideSession.agent), undefined);

    const toolsDir = dirname(requireResolver.resolve("@deepseek-ai/dsh-tools"));
    const { ToolStep } = await import(pathToFileURL(join(toolsDir, "pipeline.js")).href);
    const hasAutomationPrompt = async (agent) => {
      const assembly = await ctx.systemPrompt.assemble({
        agent,
        session: agent.session,
        scope: agent,
        toolStep: ToolStep.capture(ctx.tools, agent),
      });
      const section = assembly.sections.find((entry) => entry.name === "tool:automation");
      return typeof section?.text === "string" && section.text.trim().length > 0;
    };

    assert.equal(await hasAutomationPrompt(startupRoot.agent), true, "普通根会话必须注入 automation prompt");
    assert.equal(await hasAutomationPrompt(startupChild.agent), false, "委派子代理必须隐藏 automation prompt");
    assert.equal(await hasAutomationPrompt(ownedAutomation.agent), false, "自动化自身会话必须隐藏 automation prompt");
    assert.equal(await hasAutomationPrompt(sideSession.agent), false, "side 会话必须隐藏 automation prompt");

    // 模拟 0.3.0-rc.3 chat 预设的受限 tool-registry-native（只放行 web_search/web_fetch）
    const chatRestricted = await ctx.agents.create({
      sessionId: "compat-apply-chat-restricted",
      meta: { cwd },
      agentOptions: { provider: "compat", model: "fixed" },
      setup: async () => {},
    });
    assert.ok(ctx.tools.get("automation_create", chatRestricted.agent) !== undefined, "未设受限根前已挂载工具");
    const restrictedRegistry = {
      register: () => () => {},
      include: () => () => {},
      get: (name) => name === "web_search" ? { name: "web_search", description: "search", parameters: {} } : undefined,
      getAll: () => [{ name: "web_search", description: "search", parameters: {} }],
    };
    const disposeRestricted = chatRestricted.agent.ctx.tools.setRoot(restrictedRegistry);
    assert.equal(ctx.tools.get("automation_create", chatRestricted.agent), undefined);
    assert.equal(await hasAutomationPrompt(chatRestricted.agent), false, "chat 受限预设隐藏 automation_create 时必须同步隐藏 prompt");
    disposeRestricted();

    // 模拟 PTC 模式（root 只暴露 run_code，tools.get('automation_create') 返回 undefined，但注册表已挂载工具）
    const ptcRoot = await ctx.agents.create({
      sessionId: "compat-apply-ptc-root",
      meta: { cwd },
      agentOptions: { provider: "compat", model: "fixed" },
      setup: async () => {},
    });
    const ptcRegistry = {
      register: () => () => {},
      include: () => () => {},
      get: (name) => name === "run_code" ? { name: "run_code", description: "ptc", parameters: {} } : undefined,
      getAll: () => [{ name: "run_code", description: "ptc", parameters: {} }],
    };
    const disposePtc = ptcRoot.agent.ctx.tools.setRoot(ptcRegistry);
    assert.equal(ctx.tools.get("automation_create", ptcRoot.agent), undefined);
    assert.equal(await hasAutomationPrompt(ptcRoot.agent), true, "PTC 根会话已挂载工具时必须保留 automation prompt");
    disposePtc();
  }
  const sessionPkg = await import("@deepseek-ai/dsh-session");
  let supportsRewindOrigin = false;
  if (typeof sessionPkg.checkSessionLog === "function" && typeof sessionPkg.buildSessionHeader === "function") {
    try {
      sessionPkg.checkSessionLog(
        "probe-rewind",
        sessionPkg.buildSessionHeader("probe-rewind", { origin: "rewind" }),
        undefined,
        undefined,
        "create",
      );
      supportsRewindOrigin = true;
    } catch {}
  }
  if (supportsRewindOrigin) {
    const rewindSession = await ctx.agents.create({
      sessionId: "compat-apply-rewind",
      meta: { cwd, origin: "rewind" },
      agentOptions: { provider: "compat", model: "fixed" },
      setup: async () => {},
    });
    assert.ok(ctx.tools.get("automation_create", rewindSession.agent) !== undefined);
  }
});

test(`${hostVersion} 原生 Config volatile 设置字段与 settings.configure 策略兼容性`, async (t) => {
  assert.ok(automationInject.includes("webServer"), "registerAutomationRpc 依赖 connection.rpc.handle() 注册路由，必须声明 webServer 注入");
  assert.equal(HostConfig.dict.entryLocation?.meta?.volatile, true, "entryLocation 必须声明为 volatile");
  assert.equal(HostConfig.dict.hideOfficialSchedule?.meta?.volatile, true, "hideOfficialSchedule 必须声明为 volatile");
  assert.equal(HostConfig.dict.taskTreeSessions?.meta?.volatile, true, "taskTreeSessions 必须声明为 volatile");
  assert.notEqual(HostConfig.dict.runTimeoutMinutes?.meta?.volatile, true, "runTimeoutMinutes 保持非 volatile");
  assert.notEqual(HostConfig.dict.misfireGraceMinutes?.meta?.volatile, true, "misfireGraceMinutes 保持非 volatile");
  assert.notEqual(HostConfig.dict.historyLimit?.meta?.volatile, true, "historyLimit 保持非 volatile");
  assert.equal(HostConfig.dict.stateDir, undefined, "不得再在 Config 中声明废弃的 stateDir");

  const defaults = resolveConfig({ Config: HostConfig }, {});
  assert.equal(defaults.runTimeoutMinutes, 60);
  assert.equal(defaults.misfireGraceMinutes, 15);
  assert.equal(defaults.historyLimit, 200);
  assert.equal(defaults.entryLocation.get(), "both");
  assert.equal(defaults.hideOfficialSchedule.get(), true);
  assert.equal(defaults.taskTreeSessions.get(), false);

  for (const loc of ["both", "sidebar", "settings"]) {
    const resolved = resolveConfig({ Config: HostConfig }, { entryLocation: loc });
    assert.equal(resolved.entryLocation.get(), loc);
  }
  assert.throws(
    () => resolveConfig({ Config: HostConfig }, { entryLocation: "invalid" }),
    "非法 entryLocation 必须被宿主 schema 拒绝",
  );

  // 同时验证真实 Cordis + settings.configure({ auto: false }, fiber) 与可选缺省兼容
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  const configureCalls = [];
  ctx.provide("settings", {
    configure(policy, owner) {
      configureCalls.push({ policy, owner });
      return () => {};
    },
  });
  const memTable = () => ({
    size: 0,
    get: () => undefined,
    entries: () => [][Symbol.iterator](),
    keys: () => [][Symbol.iterator](),
    put: async () => {},
    delete: async () => false,
    update: async () => undefined,
  });
  ctx.provide("storageDomain", {
    async open() {
      return { name: "dsh_automation", table: memTable, async close() {} };
    },
  });
  ctx.provide("agents", { list: () => [], onCreated: () => () => {} });
  ctx.provide("sessions", { list: async () => [], get: () => undefined });
  ctx.provide("workspaceRegistry", { list: () => [], get: () => undefined, resolveByPath: async () => undefined });
  ctx.provide("agentDefaultModel", { currentSelection: () => undefined });
  ctx.provide("agentPresets", { defaultId: "standard" });
  ctx.provide("permissionPresets", { names: ["read-only"], defaultPreset: "read-only", optionOf: (v) => ({ value: v }), set() {} });
  ctx.provide("tools", { register: () => () => {} });
  ctx.provide("connection", { rpc: { handle: () => async () => {} } });
  ctx.provide("webServer", { register: () => () => {} });
  ctx.provide("llm", {});

  const fiber = ctx.plugin({ Config: HostConfig, inject: automationInject, apply: applyAutomation }, {
    runTimeoutMinutes: 45,
    entryLocation: "sidebar",
    hideOfficialSchedule: false,
    taskTreeSessions: true,
  });
  await fiber;
  assert.equal(configureCalls.length, 1, "必须通知 settings 关闭自动页面生成");
  assert.deepEqual(configureCalls[0].policy, { auto: false });
  assert.equal(configureCalls[0].owner, fiber.ctx.fiber);
});
