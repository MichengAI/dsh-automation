import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";
import { load } from "js-yaml";

interface PackageManifest {
  name?: string;
  packageManager?: string;
  engines?: { node?: string; dsh?: string };
  exports?: Record<string, { default?: string } | string>;
  files?: string[];
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  dsh?: {
    bundle?: { patch?: string };
    client?: { platform?: string; inject?: string[] };
  };
}

const root = new URL("../", import.meta.url);

test("包保持可安装的 DSH bundle 与 Web client 契约", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("package.json", root), "utf8"),
  ) as PackageManifest;

  assert.equal(manifest.name, "@michengai/dsh-automation");
  assert.equal(manifest.packageManager, "pnpm@11.22.0");
  assert.equal(manifest.engines?.node, "^22.19.0 || >=24.0.0");
  assert.equal(manifest.dsh?.bundle?.patch, "./cordis.patch.yml");
  assert.equal(manifest.dsh?.client?.platform, "web");
  assert.deepEqual(manifest.dsh?.client?.inject, [
    "@deepseek-ai/dsh-client-connection",
    "@deepseek-ai/dsh-client-locale",
    "@deepseek-ai/dsh-client-ui-settings",
    "@deepseek-ai/dsh-client-ui-conversation",
    "@deepseek-ai/dsh-client-ui-primitives",
  ]);
  assert.deepEqual(manifest.exports?.["./client"], {
    types: "./lib/types/client/index.d.ts",
    default: "./lib/client.js",
  });
  assert.equal(manifest.exports?.["./locale/*.json"], "./locale/*.json");
  assert.ok(manifest.files?.includes("locale"));
  assert.ok(manifest.files?.includes("lib"));
  assert.ok(manifest.files?.includes("cordis.patch.yml"));
  assert.equal(manifest.scripts?.prepare, undefined);
  assert.equal(manifest.engines?.dsh, ">=0.2.2-rc.1 <0.5.0-0");
  assert.equal(manifest.peerDependencies?.react, "^18.2.0 || ^19.0.0");
  assert.equal(
    manifest.peerDependencies?.["@deepseek-ai/cordis"],
    ">=4.0.1 <5.0.0",
  );
  assert.equal(
    manifest.peerDependencies?.["@deepseek-ai/dsh-agent"],
    ">=0.2.2-rc.1 <0.5.0-0",
  );
  assert.equal(
    manifest.peerDependencies?.["@deepseek-ai/dsh-client-runtime"],
    undefined,
  );
  assert.equal(
    manifest.peerDependencies?.["@deepseek-ai/dsh-client-ui-renderer"],
    undefined,
  );
  assert.equal(
    manifest.peerDependencies?.["@deepseek-ai/dsh-client-ui-workspace"],
    undefined,
  );
  assert.equal(
    manifest.peerDependencies?.["@deepseek-ai/dsh-client-ui-primitives"],
    ">=0.2.2-rc.1 <0.5.0-0",
  );
  assert.equal(
    manifest.peerDependencies?.["@deepseek-ai/dsh-permission-presets"],
    ">=0.2.2-rc.1 <0.5.0-0",
  );
  assert.equal(
    manifest.peerDependencies?.["@deepseek-ai/schemastery"],
    ">=3.19.0 <4.0.0",
  );
  assert.equal(
    manifest.peerDependencies?.["@deepseek-ai/dsh-settings"],
    ">=0.2.2-rc.1 <0.5.0-0",
  );
  assert.deepEqual(
    manifest.peerDependenciesMeta?.["@deepseek-ai/dsh-client-ui-settings"],
    { optional: true },
  );
  assert.deepEqual(
    manifest.peerDependenciesMeta?.["@deepseek-ai/dsh-settings"],
    { optional: true },
  );
  assert.equal(
    manifest.peerDependencies?.["@deepseek-ai/dsh-host-webserver"],
    undefined,
  );
  assert.equal(
    manifest.devDependencies?.["@deepseek-ai/dsh-host-webserver"],
    undefined,
  );
  assert.equal(
    manifest.devDependencies?.["@deepseek-ai/dsh-settings"],
    "0.4.0-alpha.1",
  );
  assert.equal(
    manifest.devDependencies?.["@deepseek-ai/dsh-agent"],
    "0.4.0-alpha.1",
  );
  assert.equal(
    manifest.devDependencies?.["@deepseek-ai/dsh-client-ui-primitives"],
    "0.4.0-alpha.1",
  );
  const hostRange = ">=0.2.2-rc.1 <0.5.0-0";
  assert.equal(manifest.peerDependencies?.["@deepseek-ai/dsh-agent-presets"], undefined);
  assert.equal(manifest.peerDependenciesMeta?.["@deepseek-ai/dsh-agent-presets"], undefined);
  assert.equal(manifest.peerDependencies?.["@deepseek-ai/dsh-session-store"], undefined);
  assert.equal(manifest.peerDependencies?.["@deepseek-ai/dsh-session-data"], undefined);
  assert.equal(manifest.peerDependencies?.["@deepseek-ai/dsh-session-data-persisted"], undefined);
  for (const [name, range] of Object.entries(manifest.peerDependencies ?? {})) {
    if (!name.startsWith("@deepseek-ai/dsh-")) continue;
    assert.equal(range, hostRange, name);
  }
  for (const [name, version] of Object.entries(
    manifest.devDependencies ?? {},
  )) {
    if (name.startsWith("@deepseek-ai/dsh-"))
      assert.equal(version, "0.4.0-alpha.1", name);
  }
  assert.equal(manifest.devDependencies?.["@deepseek-ai/cordis"], "4.2.2-alpha.3");
  assert.equal(manifest.devDependencies?.["@deepseek-ai/cordis-plugin-include"], "1.2.2-alpha.3");
  assert.equal(manifest.devDependencies?.["@deepseek-ai/cordis-plugin-loader"], "1.2.2-alpha.3");
  assert.equal(manifest.devDependencies?.["@deepseek-ai/schemastery"], "3.20.2-alpha.3");

  const workspaceYaml = load(
    await readFile(new URL("pnpm-workspace.yaml", root), "utf8"),
  ) as { minimumReleaseAgeExclude?: string[] };
  const releaseExcludeByPkg = new Map<string, Set<string>>();
  for (const entry of workspaceYaml.minimumReleaseAgeExclude ?? []) {
    const splitAt = entry.lastIndexOf("@");
    if (splitAt <= 0) continue;
    const pkgName = entry.slice(0, splitAt);
    const versions = entry
      .slice(splitAt + 1)
      .split("||")
      .map((item) => item.trim())
      .filter(Boolean);
    const set = releaseExcludeByPkg.get(pkgName) ?? new Set<string>();
    for (const version of versions) set.add(version);
    releaseExcludeByPkg.set(pkgName, set);
  }
  for (const [name, version] of Object.entries(
    manifest.devDependencies ?? {},
  )) {
    if (name.startsWith("@deepseek-ai/")) {
      assert.ok(
        releaseExcludeByPkg.get(name)?.has(version),
        `pnpm-workspace.yaml minimumReleaseAgeExclude 缺少 ${name}@${version}`,
      );
    }
  }
  assert.deepEqual(manifest.peerDependenciesMeta?.react, { optional: true });
  assert.equal(manifest.peerDependencies?.["@deepseek-ai/dsh-agent-preset-registry"], undefined);

  const patch = await readFile(new URL("cordis.patch.yml", root), "utf8");
  const entries = load(patch) as Array<{
    id?: string;
    name?: string;
    inject?: string[];
    insert?: Array<{ id: string; name: string }>;
  }>;
  assert.ok(Array.isArray(entries));
  assert.deepEqual(
    entries.filter((entry) => entry.id === "connection"),
    [],
    "自动化 bundle 不覆盖官方 Connection 的注入或配置",
  );
  assert.ok(
    entries.some((entry) =>
      entry.insert?.some(
        (plugin) =>
          plugin.id === "dsh-automation" &&
          plugin.name === "@michengai/dsh-automation",
      ),
    ),
  );

  await Promise.all([
    access(new URL("lib/index.js", root)),
    access(new URL("lib/client.js", root)),
    access(new URL("lib/types/index.d.ts", root)),
    access(new URL("lib/types/client/index.d.ts", root)),
  ]);
  const clientBundle = await readFile(new URL("lib/client.js", root), "utf8");
  assert.match(clientBundle, /window\.__ModuleLoader__\.load\(/);
  assert.match(clientBundle, /@michengai\/dsh-automation/);
});

test("客户端入口一次注册全部内置语言词典", async () => {
  const source = await readFile(new URL("src/client/index.ts", root), "utf8");
  // 注册动作必须走 LOCALE_DICTIONARIES 这张表：改成写死 { zh, en } 会让其余 6 种语言静默回落 en，
  // 而词典用例只校验词典本身，发现不了注册点漏语言。
  assert.match(source, /ctx\.locale\.register\(NS, LOCALE_DICTIONARIES\)/);
});

test("客户端入口在插件生命周期内安装常驻会话同步桥", async () => {
  const source = await readFile(new URL("src/client/index.ts", root), "utf8");
  // 只校验接线事实，不锁定导入顺序、局部变量名或行的拆分方式。
  assert.match(
    source,
    /import \{[^}]*\bcreateAutomationRuntime\b[^}]*\binstallAutomationSessionSync\b[^}]*\} from '\.\/runtime\.js'/,
  );
  assert.match(
    source,
    /ctx\.effect\(\(\) => installAutomationSessionSync\(runtime, \(\) => ctx\.sessions\)/,
  );
  assert.match(source, /resolveClientSessionOpenAccess\(ctx\)/);
  assert.match(source, /openClientSession\(/);
});
