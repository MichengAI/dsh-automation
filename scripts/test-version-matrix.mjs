// 每版使用独立 npm 依赖树，验证发布入口和真实宿主执行；不读取开发 node_modules。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const versions = ['0.2.2-rc.1', '0.2.2-rc.5', '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4', '0.3.0-rc.5', '0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-rc.1', '0.4.0-rc.2']
const versionsToRun = process.env.DSH_MATRIX_ONLY ? process.env.DSH_MATRIX_ONLY.split(',') : versions
const legacyPreset = '@deepseek-ai/dsh-agent-presets'
const presetRegistry = '@deepseek-ai/dsh-agent-preset-registry'
const sessionSplitPackages = new Set([
  '@deepseek-ai/dsh-session-store',
  '@deepseek-ai/dsh-session-data',
  '@deepseek-ai/dsh-session-data-persisted',
])
const TOOLCHAIN_022 = {
  '@deepseek-ai/cordis': '4.1.0',
  '@deepseek-ai/schemastery': '3.19.0',
  '@deepseek-ai/cordis-plugin-loader': '1.1.0',
  '@deepseek-ai/cordis-plugin-include': '1.1.0',
  '@deepseek-ai/cordis-plugin-group': '1.1.0',
  '@deepseek-ai/cordis-plugin-timer': '1.2.0',
}
const TOOLCHAIN_030 = {
  '@deepseek-ai/cordis': '4.2.0',
  '@deepseek-ai/schemastery': '3.20.0',
  '@deepseek-ai/cordis-plugin-loader': '1.2.0',
  '@deepseek-ai/cordis-plugin-include': '1.2.0',
  '@deepseek-ai/cordis-plugin-group': '1.2.0',
  '@deepseek-ai/cordis-plugin-timer': '1.3.0',
}
const TOOLCHAIN_030_RC3 = {
  '@deepseek-ai/cordis': '4.2.1',
  '@deepseek-ai/schemastery': '3.20.1',
  '@deepseek-ai/cordis-plugin-loader': '1.2.1',
  '@deepseek-ai/cordis-plugin-include': '1.2.1',
  '@deepseek-ai/cordis-plugin-group': '1.2.1',
  '@deepseek-ai/cordis-plugin-timer': '1.3.1',
}
const TOOLCHAIN_040_ALPHA1 = {
  '@deepseek-ai/cordis': '4.2.2-alpha.3',
  '@deepseek-ai/schemastery': '3.20.2-alpha.3',
  '@deepseek-ai/cordis-plugin-loader': '1.2.2-alpha.3',
  '@deepseek-ai/cordis-plugin-include': '1.2.2-alpha.3',
  '@deepseek-ai/cordis-plugin-group': '1.2.2-alpha.3',
  '@deepseek-ai/cordis-plugin-timer': '1.3.2-alpha.3',
}
const TOOLCHAIN_040_ALPHA2 = {
  '@deepseek-ai/cordis': '4.2.2-alpha.4',
  '@deepseek-ai/schemastery': '3.20.2-alpha.4',
  '@deepseek-ai/cordis-plugin-loader': '1.2.2-alpha.4',
  '@deepseek-ai/cordis-plugin-include': '1.2.2-alpha.4',
  '@deepseek-ai/cordis-plugin-group': '1.2.2-alpha.4',
  '@deepseek-ai/cordis-plugin-timer': '1.3.2-alpha.4',
}
const TOOLCHAIN_040_RC1 = {
  '@deepseek-ai/cordis': '4.3.0',
  '@deepseek-ai/schemastery': '3.21.0',
  '@deepseek-ai/cordis-plugin-loader': '1.3.0',
  '@deepseek-ai/cordis-plugin-include': '1.3.0',
  '@deepseek-ai/cordis-plugin-group': '1.3.0',
  '@deepseek-ai/cordis-plugin-timer': '1.4.0',
}
const HOST_SPEC_BY_VERSION = {
  '0.2.2-rc.1': { toolchain: TOOLCHAIN_022, sessionSplit: false },
  '0.2.2-rc.5': { toolchain: TOOLCHAIN_022, sessionSplit: false },
  '0.3.0-rc.1': { toolchain: TOOLCHAIN_030, sessionSplit: true },
  '0.3.0-rc.2': { toolchain: TOOLCHAIN_030, sessionSplit: true },
  '0.3.0-rc.3': { toolchain: TOOLCHAIN_030_RC3, sessionSplit: true },
  '0.3.0-rc.4': { toolchain: TOOLCHAIN_030_RC3, sessionSplit: true },
  '0.3.0-rc.5': { toolchain: TOOLCHAIN_030_RC3, sessionSplit: true },
  '0.4.0-alpha.1': { toolchain: TOOLCHAIN_040_ALPHA1, sessionSplit: true },
  '0.4.0-alpha.2': { toolchain: TOOLCHAIN_040_ALPHA2, sessionSplit: true },
  '0.4.0-rc.1': { toolchain: TOOLCHAIN_040_RC1, sessionSplit: true },
  '0.4.0-rc.2': { toolchain: TOOLCHAIN_040_RC1, sessionSplit: true },
}
function resolveHostSpec(version) {
  const spec = HOST_SPEC_BY_VERSION[version]
  if (spec === undefined) {
    throw new Error(`未登记的 DSH 测试矩阵版本：${version}`)
  }
  return spec
}
const hostRange = '>=0.2.2-rc.1 <0.5.0-0'
assert.equal(manifest.engines?.dsh, hostRange, 'engines.dsh 必须覆盖 0.2.2-rc.1 至 0.4.x 代际范围')
assert.equal(manifest.peerDependencies[legacyPreset], undefined, '旧包名不能进 peer，安装门不看 optional')
assert.equal(manifest.peerDependencies[presetRegistry], undefined, '插件走宿主 agentPresets 服务，不把改名后的包写进 peer')
for (const [name, value] of Object.entries(manifest.peerDependencies)) {
  if (!name.startsWith('@deepseek-ai/dsh-')) continue
  assert.equal(value, hostRange, name)
}
const directory = await mkdtemp(join(process.env.TMPDIR ?? tmpdir(), 'dsh-automation-matrix-'))
console.log(`矩阵证据目录：${directory}`)
function run(command, args, cwd, env = {}) {
  // Windows 直接调用 Node 随附 npm，避免全局旧版及 npm.cmd 的转义问题。
  const npmCli = process.env.DSH_MATRIX_NPM_CLI ?? (process.platform === 'win32'
    ? fileURLToPath(new URL('./node_modules/npm/bin/npm-cli.js', pathToFileURL(process.execPath))) : undefined)
  const useNpmCli = command === 'npm' && npmCli !== undefined
  const executable = useNpmCli ? process.execPath : command
  const parameters = useNpmCli ? [npmCli, ...args] : args
  const result = spawnSync(executable, parameters, { cwd, env: { ...process.env, ...env }, encoding: 'utf8' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')}\n${result.stdout}\n${result.stderr}`)
  return result.stdout
}
run('npm', ['pack', '--ignore-scripts', '--pack-destination', directory], root)
const archive = (await readdir(directory)).find(name => name.endsWith('.tgz'))
assert.ok(archive)
const results = []
// 官方间接 peer 使用 ^ 范围；新版发布后也必须保持每组宿主依赖完整同版。
async function pinOfficialDependencies(dependencies, version) {
  const visited = new Set()
  while (true) {
    const pending = Object.keys(dependencies).filter(name => name.startsWith('@deepseek-ai/dsh-') && !visited.has(name))
    if (pending.length === 0) return
    const manifests = await Promise.all(pending.map(async name => {
      const url = `https://registry.npmjs.org/${encodeURIComponent(name)}/${version}`
      let metadata
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try {
          const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          metadata = await response.json()
          break
        } catch (error) {
          if (attempt === 3) throw new Error(`读取 ${name}@${version} 失败`, { cause: error })
          console.warn(`读取 ${name}@${version} 暂时失败，重试 ${attempt}/2`)
        }
      }
      assert.equal(metadata.version, version, name)
      visited.add(name)
      return metadata
    }))
    for (const metadata of manifests) {
      for (const name of Object.keys({ ...metadata.dependencies, ...metadata.peerDependencies, ...metadata.optionalDependencies })) {
        if (name.startsWith('@deepseek-ai/dsh-')) dependencies[name] = version
      }
    }
  }
}
for (const version of versionsToRun) {
  const cwd = join(directory, version)
  await mkdir(cwd)
  try {
    const { toolchain, sessionSplit: hasSessionSplit } = resolveHostSpec(version)
    const dependencies = { [manifest.name]: `file:${join(directory, archive)}`, react: '18.3.1', 'react-dom': '18.3.1', tsx: '4.23.15', ...manifest.dependencies, ...toolchain }
    for (const name of ['js-yaml']) dependencies[name] = manifest.devDependencies[name]
    for (const name of Object.keys(manifest.devDependencies)) {
      if (!name.startsWith('@deepseek-ai/dsh-')) continue
      if (name === presetRegistry || name === legacyPreset) {
        if (name === presetRegistry) dependencies[presetRegistry] = version
        continue
      }
      if (sessionSplitPackages.has(name) && !hasSessionSplit) continue
      dependencies[name] = version
    }
    // 即使未来 devDependencies 移除拆分包声明，拆分宿主版本仍显式补齐这三个包。
    if (hasSessionSplit) {
      for (const name of sessionSplitPackages) dependencies[name] = version
    }
    await pinOfficialDependencies(dependencies, version)
    await writeFile(join(cwd, 'package.json'), JSON.stringify({ private: true, type: 'module', dependencies }, null, 2))
    console.log(`${version}：安装独立依赖`)
    run('npm', ['install', '--ignore-scripts', '--legacy-peer-deps', '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org'], cwd)
    const lock = JSON.parse(await readFile(join(cwd, 'package-lock.json'), 'utf8'))
    const official = Object.entries(lock.packages).filter(([path]) => /(?:^|\/)node_modules\/@deepseek-ai\/dsh-[^/]+$/.test(path))
    for (const [path, pkg] of official) assert.equal(pkg.version, version, `混入其他宿主版本：${path}`)
    await cp(join(root, 'src'), join(cwd, 'src'), { recursive: true })
    await cp(join(root, 'cordis.patch.yml'), join(cwd, 'cordis.patch.yml'))
    await mkdir(join(cwd, 'tests'))
    await cp(join(root, 'tests', 'host-compatibility.test.mjs'), join(cwd, 'tests', 'host-compatibility.test.mjs'))
    await cp(join(root, 'tests', 'connection-loader.test.mjs'), join(cwd, 'tests', 'connection-loader.test.mjs'))
    await cp(join(root, 'tests', 'service.test.ts'), join(cwd, 'tests', 'service.test.ts'))
    run(process.execPath, ['--input-type=module', '-e', `import assert from 'node:assert/strict'; const m = await import('${manifest.name}'); assert.equal(typeof m.apply, 'function')`], cwd)
    const output = run(process.execPath, ['--import', 'tsx', '--test', 'tests/host-compatibility.test.mjs', 'tests/connection-loader.test.mjs', 'tests/service.test.ts'], cwd, { DSH_TEST_VERSION: version })
    await writeFile(join(cwd, 'host-test.log'), output)
    results.push({ version, status: 'passed', officialPackages: official.length })
    console.log(`${version}：通过（${official.length} 个官方包版本一致）`)
  } catch (error) {
    results.push({ version, status: 'failed', error: String(error) })
    console.error(`${version}：${error}`)
  }
}
await writeFile(join(directory, 'results.json'), JSON.stringify(results, null, 2))
console.table(results.map(({ version, status, officialPackages }) => ({ version, status, officialPackages })))
if (results.some(result => result.status !== 'passed')) process.exitCode = 1
