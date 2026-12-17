/**
 * 插件设置契约与纯归一化工具。
 *
 * 自接入 DSH 原生设置体系（`Config` + `ctx.settings` / `configForms`）起，
 * 插件不再读写独立的设置文件与自定义 HTTP 设置路由，
 * 仅在此模块保留跨宿主与浏览器端共用的命名空间常量、字段名、枚举及默认值规则。
 */

export const AUTOMATION_SETTINGS_NAMESPACE = 'dsh-automation'
export const ENTRY_LOCATION_FIELD = 'entryLocation'
export const HIDE_OFFICIAL_SCHEDULE_FIELD = 'hideOfficialSchedule'
export const TASK_TREE_SESSIONS_FIELD = 'taskTreeSessions'

export const ENTRY_LOCATIONS = ['both', 'sidebar', 'settings'] as const
export type EntryLocation = (typeof ENTRY_LOCATIONS)[number]
export const DEFAULT_ENTRY_LOCATION: EntryLocation = 'both'
export const DEFAULT_HIDE_OFFICIAL_SCHEDULE = true
export const DEFAULT_TASK_TREE_SESSIONS = false

export interface AutomationUiSettings {
  entryLocation: EntryLocation
  hideOfficialSchedule: boolean
  taskTreeSessions: boolean
}

/** 归一化入口展示位置；无效值回退默认 `"both"`。 */
export function normalizeEntryLocation(value: unknown): EntryLocation {
  if (value === 'both' || value === 'sidebar' || value === 'settings') return value
  return DEFAULT_ENTRY_LOCATION
}

/** 归一化「屏蔽官方自动化入口」开关；非布尔值回退默认 `true`。 */
export function normalizeHideOfficialSchedule(value: unknown): boolean {
  return typeof value === 'boolean' ? value : DEFAULT_HIDE_OFFICIAL_SCHEDULE
}

/** 归一化「在任务树显示定时会话」开关；非布尔值回退默认 `false`。 */
export function normalizeTaskTreeSessions(value: unknown): boolean {
  return typeof value === 'boolean' ? value : DEFAULT_TASK_TREE_SESSIONS
}

/** 将任意配置对象归一化为完整设置结构。 */
export function normalizeAutomationUiSettings(value: unknown): AutomationUiSettings {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return {
      entryLocation: DEFAULT_ENTRY_LOCATION,
      hideOfficialSchedule: DEFAULT_HIDE_OFFICIAL_SCHEDULE,
      taskTreeSessions: DEFAULT_TASK_TREE_SESSIONS,
    }
  }
  const item = value as Record<string, unknown>
  return {
    entryLocation: normalizeEntryLocation(item.entryLocation),
    hideOfficialSchedule: normalizeHideOfficialSchedule(item.hideOfficialSchedule),
    taskTreeSessions: normalizeTaskTreeSessions(item.taskTreeSessions),
  }
}
