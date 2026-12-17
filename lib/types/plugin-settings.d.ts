/**
 * 插件设置契约与纯归一化工具。
 *
 * 自接入 DSH 原生设置体系（`Config` + `ctx.settings` / `configForms`）起，
 * 插件不再读写独立的设置文件与自定义 HTTP 设置路由，
 * 仅在此模块保留跨宿主与浏览器端共用的命名空间常量、字段名、枚举及默认值规则。
 */
export declare const AUTOMATION_SETTINGS_NAMESPACE = "dsh-automation";
export declare const ENTRY_LOCATION_FIELD = "entryLocation";
export declare const HIDE_OFFICIAL_SCHEDULE_FIELD = "hideOfficialSchedule";
export declare const TASK_TREE_SESSIONS_FIELD = "taskTreeSessions";
export declare const ENTRY_LOCATIONS: readonly ["both", "sidebar", "settings"];
export type EntryLocation = (typeof ENTRY_LOCATIONS)[number];
export declare const DEFAULT_ENTRY_LOCATION: EntryLocation;
export declare const DEFAULT_HIDE_OFFICIAL_SCHEDULE = true;
export declare const DEFAULT_TASK_TREE_SESSIONS = false;
export interface AutomationUiSettings {
    entryLocation: EntryLocation;
    hideOfficialSchedule: boolean;
    taskTreeSessions: boolean;
}
/** 归一化入口展示位置；无效值回退默认 `"both"`。 */
export declare function normalizeEntryLocation(value: unknown): EntryLocation;
/** 归一化「屏蔽官方自动化入口」开关；非布尔值回退默认 `true`。 */
export declare function normalizeHideOfficialSchedule(value: unknown): boolean;
/** 归一化「在任务树显示定时会话」开关；非布尔值回退默认 `false`。 */
export declare function normalizeTaskTreeSessions(value: unknown): boolean;
/** 将任意配置对象归一化为完整设置结构。 */
export declare function normalizeAutomationUiSettings(value: unknown): AutomationUiSettings;
