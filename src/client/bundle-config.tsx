import { createElement, Fragment, useEffect, useState, type ReactElement } from 'react'
import { SegmentedControl, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ConfigForm, ConfigFormSnapshot, ConfigForms } from '@deepseek-ai/dsh-client-ui-settings/client'
import { IconClockOutline } from './host-icons.js'
import type { ClientContext } from './contracts.js'
import {
  AUTOMATION_SETTINGS_NAMESPACE,
  DEFAULT_ENTRY_LOCATION,
  DEFAULT_HIDE_OFFICIAL_SCHEDULE,
  DEFAULT_TASK_TREE_SESSIONS,
  ENTRY_LOCATION_FIELD,
  HIDE_OFFICIAL_SCHEDULE_FIELD,
  TASK_TREE_SESSIONS_FIELD,
  normalizeEntryLocation,
  normalizeHideOfficialSchedule,
  normalizeTaskTreeSessions,
  type AutomationUiSettings,
  type EntryLocation,
} from '../plugin-settings.js'

export type { EntryLocation }

export const BUNDLE_KEY = '@michengai/dsh-automation'
export const SIDEBAR_PANEL_ID = 'dsh-automation'
export const SIDEBAR_PANEL_ORDER = 4
export const HIDE_OFFICIAL_SCHEDULE_STYLE_TAG = 'dsh-automation-hide-official-schedule'

/**
 * 宿主「自动化任务」侧栏面板标签的 8 语兜底清单。
 *
 * 宿主 `@deepseek-ai/dsh-client-ui-schedule` 用 `schedule.manager` 命名空间的 `panel` 词条渲染
 * 侧栏行的 aria-label，该词条随语言变化。清单取自宿主自带的 8 份语言包，
 * 用于在拿不到运行时标签（官方面板插件未装、命名空间被改名）时兜底。
 */
const OFFICIAL_SCHEDULE_LABELS: readonly string[] = [
  '自动化任务',
  'Automation tasks',
  '自動化タスク',
  'Tareas de automatización',
  "Tâches d'automatisation",
  'Automatisierungsaufgaben',
  'Задачи автоматизации',
  'Tarefas de automação',
]

/** 属性选择器里的双引号与反斜杠必须转义，控制字符与换行折叠为空格，避免破坏选择器语法。 */
function cssAttributeValue(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/[\r\n\f]/g, ' ')
}

/** 生成屏蔽规则：按传入的标签清单一律去重、去空白并转义，调用方负责合并运行时标签与兜底清单。无标签时返回空串。 */
export function hideOfficialScheduleCss(labels: readonly string[] = OFFICIAL_SCHEDULE_LABELS): string {
  const unique = [...new Set(labels.map(label => label.trim()).filter(label => label !== ''))]
  if (unique.length === 0) return ''
  const selectors = unique.map(label => `nav button[aria-label="${cssAttributeValue(label)}"]`)
  return `\n${selectors.join(',\n')} {\n  display: none !important;\n}\n`
}

export type OfficialScheduleLabelsContext = {
  readonly locale?: {
    bind?: (namespace: string) => (key: string, params?: Record<string, unknown>) => unknown
  }
}

/**
 * 屏蔽规则的候选标签：优先用宿主 `schedule.manager` 命名空间当前语言的 `panel` 词条，
 * 拿不到时（未装官方面板插件、宿主改命名空间、词条缺失返回键名）回落到 8 语兜底清单。
 */
export function resolveOfficialScheduleLabels(ctx?: OfficialScheduleLabelsContext): readonly string[] {
  const labels: string[] = []
  try {
    const locale = ctx?.locale
    if (typeof locale?.bind === 'function') {
      const raw = locale.bind('schedule.manager')('panel')
      const label = typeof raw === 'string' ? raw.trim() : ''
      // 词条缺失时宿主 bind 会原样返回键名（如 'panel' 或 'schedule.manager:panel'），不能当成标签写进选择器。
      if (
        label !== '' &&
        label !== 'panel' &&
        label !== 'schedule.manager:panel' &&
        !label.endsWith(':panel') &&
        !label.includes('schedule.manager')
      ) {
        labels.push(label)
      }
    }
  } catch {}
  return [...labels, ...OFFICIAL_SCHEDULE_LABELS]
}

export function applyHideOfficialScheduleStyle(hidden: boolean, labels?: readonly string[]): void {
  if (typeof document === 'undefined') return
  const selector = `style[data-plugin="${BUNDLE_KEY}"][data-plugin-css="${HIDE_OFFICIAL_SCHEDULE_STYLE_TAG}"]`
  const existing = document.querySelector(selector)
  if (hidden) {
    const css = hideOfficialScheduleCss(labels)
    if (existing) {
      // 样式内容变化时在同一张表里原地更新内容，避免重复插入 style 元素。
      if (existing.textContent !== css) existing.textContent = css
      return
    }
    const style = document.createElement('style')
    style.dataset.plugin = BUNDLE_KEY
    style.dataset.pluginCss = HIDE_OFFICIAL_SCHEDULE_STYLE_TAG
    style.textContent = css
    const container = document.head ?? document.documentElement
    if (container) {
      container.appendChild(style)
    }
  } else if (existing) {
    existing.remove()
  }
}

export function AutomationSidebarIcon(props: { readonly size?: number }): ReactElement {
  const size = props.size !== undefined && typeof props.size === 'number' ? props.size : 16
  return createElement(IconClockOutline, { size })
}

function localizedOrFallback(t: (key: string) => string, key: string, fallback: string): string {
  try {
    const text = t(key)
    return typeof text === 'string' && text !== '' && text !== key ? text : fallback
  } catch {
    return fallback
  }
}

export interface BundleConfigCardProps {
  readonly t: (key: string) => string
  readonly location?: EntryLocation
  readonly onLocationChange?: (location: EntryLocation) => void
  readonly errorMessage?: string | null
  readonly officialScheduleErrorMessage?: string | null
  readonly taskTreeSessionsErrorMessage?: string | null
  readonly enabled?: boolean
  readonly disabled?: boolean
  readonly onToggle?: (next: boolean) => void
  readonly hideOfficialScheduleEnabled?: boolean
  readonly hideOfficialScheduleDisabled?: boolean
  readonly onToggleHideOfficialSchedule?: (next: boolean) => void
  readonly taskTreeSessionsEnabled?: boolean
  readonly taskTreeSessionsDisabled?: boolean
  readonly onToggleTaskTreeSessions?: (next: boolean) => void
}

export function AutomationBundleConfigCard(props: BundleConfigCardProps): ReactElement {
  const {
    t,
    location: propLocation,
    onLocationChange,
    errorMessage,
    officialScheduleErrorMessage,
    taskTreeSessionsErrorMessage,
    enabled = true,
    disabled = false,
    onToggle,
    hideOfficialScheduleEnabled = DEFAULT_HIDE_OFFICIAL_SCHEDULE,
    hideOfficialScheduleDisabled = false,
    onToggleHideOfficialSchedule,
    taskTreeSessionsEnabled = DEFAULT_TASK_TREE_SESSIONS,
    taskTreeSessionsDisabled = false,
    onToggleTaskTreeSessions,
  } = props

  const effectiveLocation: EntryLocation = propLocation ?? (enabled ? 'both' : 'settings')

  const handleLocationChange = (next: string) => {
    if (next === 'both' || next === 'sidebar' || next === 'settings') {
      if (typeof onLocationChange === 'function') {
        onLocationChange(next)
      } else if (typeof onToggle === 'function') {
        onToggle(next !== 'settings')
      }
    }
  }

  const rows = [
    createElement('div', { key: 'entry-location', className: 'dsh-st-bundle-row' },
      createElement('div', { className: 'dsh-st-bundle-label-box' },
        createElement('span', { className: 'dsh-st-bundle-title' }, t('entry.location.title') || t('sidebar.entry.title')),
        createElement('span', { className: 'dsh-st-bundle-desc' }, t('entry.location.desc') || t('sidebar.entry.desc')),
        errorMessage ? createElement('span', { className: 'dsh-st-bundle-error', role: 'alert' }, errorMessage) : null,
      ),
      createElement(SegmentedControl, {
        id: 'dsh-st-bundle-entry-location',
        value: effectiveLocation,
        onChange: handleLocationChange,
        label: t('entry.location.title') || t('sidebar.entry.title'),
        disabled,
        options: [
          { value: 'both', label: t('entry.location.both') || '两边显示' },
          { value: 'sidebar', label: t('entry.location.sidebar') || '仅侧边栏' },
          { value: 'settings', label: t('entry.location.settings') || '仅设置' },
        ],
      }),
    ),
  ]

  if (typeof onToggleHideOfficialSchedule === 'function') {
    rows.push(
      createElement('div', { key: 'official-schedule', className: 'dsh-st-bundle-row' },
        createElement('div', { className: 'dsh-st-bundle-label-box' },
          createElement('span', { className: 'dsh-st-bundle-title' }, t('officialSchedule.entry.title')),
          createElement('span', { className: 'dsh-st-bundle-desc' }, t('officialSchedule.entry.desc')),
          officialScheduleErrorMessage
            ? createElement('span', { className: 'dsh-st-bundle-error', role: 'alert' }, officialScheduleErrorMessage)
            : null,
        ),
        createElement(Switch, {
          checked: hideOfficialScheduleEnabled,
          onChange: onToggleHideOfficialSchedule,
          label: t('officialSchedule.entry.toggle'),
          disabled: hideOfficialScheduleDisabled,
        }),
      ),
    )
  }

  if (typeof onToggleTaskTreeSessions === 'function') {
    rows.push(
      createElement('div', { key: 'task-tree-sessions', className: 'dsh-st-bundle-row' },
        createElement('div', { className: 'dsh-st-bundle-label-box' },
          createElement('span', { className: 'dsh-st-bundle-title' }, t('taskTreeSessions.entry.title')),
          createElement('span', { className: 'dsh-st-bundle-desc' }, t('taskTreeSessions.entry.desc')),
          taskTreeSessionsErrorMessage
            ? createElement('span', { className: 'dsh-st-bundle-error', role: 'alert' }, taskTreeSessionsErrorMessage)
            : null,
        ),
        createElement(Switch, {
          checked: taskTreeSessionsEnabled,
          onChange: onToggleTaskTreeSessions,
          label: t('taskTreeSessions.entry.toggle'),
          disabled: taskTreeSessionsDisabled,
        }),
      ),
    )
  }

  return createElement(Fragment, null, rows)
}

export interface BundleConfigWrapperProps {
  readonly t: (key: string) => string
  readonly getLocation: () => EntryLocation
  readonly setLocation: (next: EntryLocation) => Promise<EntryLocation>
  readonly getEnabled?: () => boolean
  readonly setSidebar?: (next: boolean) => Promise<boolean>
  readonly getHideOfficialScheduleEnabled?: () => boolean
  readonly setHideOfficialSchedule?: (next: boolean) => Promise<boolean>
  readonly getTaskTreeSessionsEnabled?: () => boolean
  readonly setTaskTreeSessions?: (next: boolean) => Promise<boolean>
  readonly isWritable?: () => boolean
  readonly subscribe: (listener: () => void) => () => void
}

export function AutomationBundleConfigCardWrapper(props: BundleConfigWrapperProps): ReactElement {
  const resolveWritable = (): boolean => (typeof props.isWritable === 'function' ? props.isWritable() : true)
  const [location, setLocation] = useState<EntryLocation>(props.getLocation)
  const [hideOfficialScheduleEnabled, setHideOfficialScheduleEnabled] = useState(
    props.getHideOfficialScheduleEnabled ? props.getHideOfficialScheduleEnabled : () => DEFAULT_HIDE_OFFICIAL_SCHEDULE,
  )
  const [taskTreeSessionsEnabled, setTaskTreeSessionsEnabled] = useState(
    props.getTaskTreeSessionsEnabled ? props.getTaskTreeSessionsEnabled : () => DEFAULT_TASK_TREE_SESSIONS,
  )
  const [writable, setWritable] = useState<boolean>(resolveWritable)
  const [locationError, setLocationError] = useState<string | null>(null)
  const [officialScheduleError, setOfficialScheduleError] = useState<string | null>(null)
  const [taskTreeSessionsError, setTaskTreeSessionsError] = useState<string | null>(null)
  const [savingLocation, setSavingLocation] = useState(false)
  const [savingOfficialSchedule, setSavingOfficialSchedule] = useState(false)
  const [savingTaskTreeSessions, setSavingTaskTreeSessions] = useState(false)

  useEffect(() => {
    const syncState = () => {
      setLocation(props.getLocation())
      setWritable(typeof props.isWritable === 'function' ? props.isWritable() : true)
      if (props.getHideOfficialScheduleEnabled) {
        setHideOfficialScheduleEnabled(props.getHideOfficialScheduleEnabled())
      }
      if (props.getTaskTreeSessionsEnabled) {
        setTaskTreeSessionsEnabled(props.getTaskTreeSessionsEnabled())
      }
    }
    syncState()
    return props.subscribe(syncState)
  }, [props])

  const onLocationChange = (next: EntryLocation): void => {
    setSavingLocation(true)
    setLocationError(null)
    setLocation(next)
    props.setLocation(next).catch((err) => {
      console.error('dsh-automation: setLocation failed:', err)
      setLocation(props.getLocation())
      setLocationError(
        localizedOrFallback(props.t, 'entry.location.saveFailed', '保存入口展示位置失败，请检查网络或重启宿主进程'),
      )
    }).finally(() => {
      setSavingLocation(false)
    })
  }

  const setHideOfficialScheduleFn = props.setHideOfficialSchedule
  const onToggleHideOfficialSchedule = setHideOfficialScheduleFn ? (next: boolean): void => {
    setSavingOfficialSchedule(true)
    setOfficialScheduleError(null)
    setHideOfficialScheduleEnabled(next)
    setHideOfficialScheduleFn(next).catch((err) => {
      console.error('dsh-automation: setHideOfficialSchedule failed:', err)
      if (props.getHideOfficialScheduleEnabled) {
        setHideOfficialScheduleEnabled(props.getHideOfficialScheduleEnabled())
      }
      setOfficialScheduleError(
        localizedOrFallback(
          props.t,
          'officialSchedule.entry.saveFailed',
          '保存屏蔽官方自动化入口设置失败，请检查网络或重启宿主进程',
        ),
      )
    }).finally(() => {
      setSavingOfficialSchedule(false)
    })
  } : undefined

  const setTaskTreeSessionsFn = props.setTaskTreeSessions
  const onToggleTaskTreeSessions = setTaskTreeSessionsFn ? (next: boolean): void => {
    setSavingTaskTreeSessions(true)
    setTaskTreeSessionsError(null)
    setTaskTreeSessionsEnabled(next)
    setTaskTreeSessionsFn(next).catch((err) => {
      console.error('dsh-automation: setTaskTreeSessions failed:', err)
      if (props.getTaskTreeSessionsEnabled) {
        setTaskTreeSessionsEnabled(props.getTaskTreeSessionsEnabled())
      }
      setTaskTreeSessionsError(
        localizedOrFallback(
          props.t,
          'taskTreeSessions.entry.saveFailed',
          '保存在任务树显示定时会话设置失败，请检查网络或重启宿主进程',
        ),
      )
    }).finally(() => {
      setSavingTaskTreeSessions(false)
    })
  } : undefined

  return createElement(AutomationBundleConfigCard, {
    t: props.t,
    location,
    errorMessage: locationError,
    officialScheduleErrorMessage: officialScheduleError,
    taskTreeSessionsErrorMessage: taskTreeSessionsError,
    disabled: savingLocation || !writable,
    onLocationChange,
    hideOfficialScheduleEnabled,
    hideOfficialScheduleDisabled: savingOfficialSchedule || !writable,
    ...(onToggleHideOfficialSchedule !== undefined ? { onToggleHideOfficialSchedule } : {}),
    taskTreeSessionsEnabled,
    taskTreeSessionsDisabled: savingTaskTreeSessions || !writable,
    ...(onToggleTaskTreeSessions !== undefined ? { onToggleTaskTreeSessions } : {}),
  })
}

export interface SetupSidebarEntryOptions {
  readonly renderPanel: (ownerProps: any) => ReactElement
  readonly ns: string
  readonly settingsNamespace?: string
  readonly configForms?: ConfigForms
  readonly injectProps?: Record<string, unknown> | (() => Record<string, unknown>)
  readonly onTaskTreeSessionsChange?: (enabled: boolean) => void
  readonly onLocationChange?: (location: EntryLocation) => void
}

export interface SidebarController {
  getLocation(): EntryLocation
  setLocation(next: EntryLocation): Promise<EntryLocation>
  isSettingsSectionEnabled(): boolean
  isEnabled(): boolean
  isSupported(): boolean
  setEnabled(next: boolean): Promise<boolean>
  isHideOfficialScheduleEnabled(): boolean
  setHideOfficialSchedule(next: boolean): Promise<boolean>
  isTaskTreeSessionsEnabled(): boolean
  setTaskTreeSessions(next: boolean): Promise<boolean>
  destroy(): void
}

export function setupSidebarEntry(ctx: ClientContext, options: SetupSidebarEntryOptions): SidebarController {
  if (!ctx.locale) {
    return {
      getLocation: () => DEFAULT_ENTRY_LOCATION,
      setLocation: async () => DEFAULT_ENTRY_LOCATION,
      isSettingsSectionEnabled: () => true,
      isEnabled: () => false,
      isSupported: () => false,
      setEnabled: async () => false,
      isHideOfficialScheduleEnabled: () => DEFAULT_HIDE_OFFICIAL_SCHEDULE,
      setHideOfficialSchedule: async () => false,
      isTaskTreeSessionsEnabled: () => DEFAULT_TASK_TREE_SESSIONS,
      setTaskTreeSessions: async () => false,
      destroy: () => {},
    }
  }

  const { renderPanel, ns } = options
  const settingsNamespace = options.settingsNamespace ?? AUTOMATION_SETTINGS_NAMESPACE
  let entryLocation: EntryLocation = DEFAULT_ENTRY_LOCATION
  let hideOfficialScheduleEnabled = DEFAULT_HIDE_OFFICIAL_SCHEDULE
  let taskTreeSessionsEnabled = DEFAULT_TASK_TREE_SESSIONS
  let sidebarSupported = false
  let destroyed = false
  let offPanel: (() => void) | null = null
  let offRow: (() => void) | null = null
  let layoutService: { panelInfo?: { getSnapshot(): { activePanelId?: string | null } }; selectPanel?(id: string | null): void } | undefined
  let attachedForms: ConfigForms | undefined
  let activeForm: ConfigForm<AutomationUiSettings> | undefined
  let unsubscribeForm: (() => void) | null = null
  let configFormsInjectDisposer: (() => void) | null = null
  let configFormsServiceDisposer: (() => void) | null = null
  let layoutInjectDisposer: (() => void) | null = null
  let locationEpoch = 0
  let officialEpoch = 0
  let taskTreeEpoch = 0
  let pendingLocationWrites = 0
  let pendingOfficialWrites = 0
  let pendingTaskTreeWrites = 0
  const listeners = new Set<() => void>()

  const isSidebarEnabled = () => entryLocation === 'both' || entryLocation === 'sidebar'
  const isSettingsSectionEnabled = () => entryLocation === 'both' || entryLocation === 'settings'
  const isFormWritable = (): boolean => {
    if (!activeForm) return false
    const snap = activeForm.getSnapshot()
    return snap.status === 'ready' && snap.writable
  }

  const notify = (): void => {
    if (destroyed) return
    for (const listener of listeners) {
      try { listener() } catch {}
    }
  }

  const officialScheduleLabels = (): readonly string[] => resolveOfficialScheduleLabels(ctx)

  const syncOfficialPanelReset = (hidden: boolean): void => {
    if (hidden && layoutService?.panelInfo && typeof layoutService.selectPanel === 'function') {
      try {
        if (layoutService.panelInfo.getSnapshot().activePanelId === 'schedules') {
          layoutService.selectPanel(null)
        }
      } catch {}
    }
  }

  const unmountSidebar = (): void => {
    if (layoutService?.panelInfo && typeof layoutService.selectPanel === 'function') {
      try {
        if (layoutService.panelInfo.getSnapshot().activePanelId === SIDEBAR_PANEL_ID) {
          layoutService.selectPanel(null)
        }
      } catch {}
    }
    if (offRow) {
      try { offRow() } catch {}
      offRow = null
    }
    if (offPanel) {
      try { offPanel() } catch {}
      offPanel = null
    }
  }

  const sync = (): void => {
    if (destroyed) return
    if (sidebarSupported && isSidebarEnabled()) {
      if (!offPanel) {
        const res = ctx.slots.register({
          name: 'main',
          key: SIDEBAR_PANEL_ID,
          locale: ns,
          inject: () => {
            const extra = typeof options.injectProps === 'function' ? options.injectProps() : options.injectProps
            return Object.assign({ t: ctx.locale?.bind ? ctx.locale.bind(ns) : undefined }, extra)
          },
        }, (ownerProps: any) => createElement('div', { className: 'dsh-st-main-panel' }, renderPanel({
          ...ownerProps,
          close: typeof ownerProps?.close === 'function'
            ? ownerProps.close
            : () => {
                if (typeof layoutService?.selectPanel === 'function') {
                  try { layoutService.selectPanel(null) } catch {}
                }
              },
        })))
        offPanel = typeof res === 'function' ? res : () => {}
      }
      if (!offRow) {
        const res = ctx.slots.register({
          name: 'sidebar.panellist',
          id: SIDEBAR_PANEL_ID,
          order: SIDEBAR_PANEL_ORDER,
          label: () => (ctx.locale?.bind ? ctx.locale.bind(ns)('tab') : '定时任务'),
          locale: ns,
        }, (ownerProps: any) => createElement(AutomationSidebarIcon, ownerProps))
        offRow = typeof res === 'function' ? res : () => {}
      }
    } else {
      unmountSidebar()
    }
  }

  const emitLocationChange = (next: EntryLocation): void => {
    if (typeof options.onLocationChange === 'function') {
      try { options.onLocationChange(next) } catch {}
    }
  }

  const emitTaskTreeSessionsChange = (next: boolean): void => {
    if (typeof options.onTaskTreeSessionsChange === 'function') {
      try { options.onTaskTreeSessionsChange(next) } catch {}
    }
  }

  const applyLocationSideEffects = (next: EntryLocation): void => {
    sync()
    emitLocationChange(next)
  }

  const applyOfficialSideEffects = (next: boolean): void => {
    applyHideOfficialScheduleStyle(next, officialScheduleLabels())
    syncOfficialPanelReset(next)
  }

  applyOfficialSideEffects(hideOfficialScheduleEnabled)

  const adoptSnapshot = (snap: ConfigFormSnapshot<AutomationUiSettings>): void => {
    if (destroyed) return
    if (snap.status === 'ready' && snap.value) {
      if (pendingLocationWrites === 0) {
        const nextLocation = normalizeEntryLocation(snap.value.entryLocation)
        if (nextLocation !== entryLocation) {
          entryLocation = nextLocation
          applyLocationSideEffects(entryLocation)
        }
      }
      if (pendingOfficialWrites === 0) {
        const nextOfficial = normalizeHideOfficialSchedule(snap.value.hideOfficialSchedule)
        if (nextOfficial !== hideOfficialScheduleEnabled) {
          hideOfficialScheduleEnabled = nextOfficial
          applyOfficialSideEffects(hideOfficialScheduleEnabled)
        }
      }
      if (pendingTaskTreeWrites === 0) {
        const nextTaskTree = normalizeTaskTreeSessions(snap.value.taskTreeSessions)
        if (nextTaskTree !== taskTreeSessionsEnabled) {
          taskTreeSessionsEnabled = nextTaskTree
          emitTaskTreeSessionsChange(taskTreeSessionsEnabled)
        }
      }
    }
    notify()
  }

  const releaseCurrentForm = (): void => {
    if (unsubscribeForm) {
      try { unsubscribeForm() } catch {}
      unsubscribeForm = null
    }
    attachedForms = undefined
    activeForm = undefined
    notify()
  }

  const attachConfigForms = (forms: ConfigForms | undefined): (() => void) => {
    if (destroyed || !forms || typeof forms.get !== 'function') return () => {}
    let form: ConfigForm<AutomationUiSettings> | undefined
    try {
      form = forms.get<AutomationUiSettings>(settingsNamespace)
    } catch {
      releaseCurrentForm()
      return () => {}
    }
    if (!form || typeof form.getSnapshot !== 'function' || typeof form.subscribe !== 'function') {
      releaseCurrentForm()
      return () => {}
    }
    const release = () => {
      if (activeForm !== form) return
      releaseCurrentForm()
    }
    if (attachedForms === forms && activeForm === form) return release
    if (unsubscribeForm) {
      try { unsubscribeForm() } catch {}
      unsubscribeForm = null
    }
    attachedForms = forms
    activeForm = form
    try {
      unsubscribeForm = form.subscribe(() => {
        adoptSnapshot(form.getSnapshot())
      })
      adoptSnapshot(form.getSnapshot())
    } catch {
      releaseCurrentForm()
      return () => {}
    }
    return release
  }

  const requireWritableForm = (): ConfigForm<AutomationUiSettings> => {
    if (!activeForm) throw new Error('dsh-automation: settings form is unavailable')
    const snap = activeForm.getSnapshot()
    if (snap.status !== 'ready' || !snap.writable) {
      throw new Error('dsh-automation: settings form is read-only or not ready')
    }
    return activeForm
  }

  const commitField = async <K extends keyof AutomationUiSettings>(spec: {
    readonly field: K
    readonly next: AutomationUiSettings[K]
    readonly getCurrent: () => AutomationUiSettings[K]
    readonly setCurrent: (value: AutomationUiSettings[K]) => void
    readonly nextEpoch: () => number
    readonly currentEpoch: () => number
    readonly addPending: (delta: number) => number
    readonly normalize: (raw: unknown) => AutomationUiSettings[K]
    readonly applySideEffects: (value: AutomationUiSettings[K]) => void
  }): Promise<AutomationUiSettings[K]> => {
    if (destroyed) return spec.getCurrent()
    const form = requireWritableForm()
    const writeEpoch = spec.nextEpoch()
    const previous = spec.getCurrent()
    spec.addPending(1)
    try {
      spec.setCurrent(spec.next)
      spec.applySideEffects(spec.next)
      notify()
      const accepted = await form.set(spec.field, spec.next)
      if (!accepted) {
        throw new Error(`dsh-automation: host rejected ${spec.field} update`)
      }
      return spec.getCurrent()
    } catch (err) {
      if (!destroyed && writeEpoch === spec.currentEpoch()) {
        const latest = activeForm?.getSnapshot()
        const restored = latest?.status === 'ready' && latest.value
          ? spec.normalize(latest.value[spec.field])
          : previous
        spec.setCurrent(restored)
        try {
          spec.applySideEffects(restored)
        } finally {
          notify()
        }
      }
      throw err
    } finally {
      const remaining = spec.addPending(-1)
      if (!destroyed && remaining === 0 && activeForm) {
        adoptSnapshot(activeForm.getSnapshot())
      }
    }
  }

  const setLocation = (next: EntryLocation): Promise<EntryLocation> =>
    commitField({
      field: ENTRY_LOCATION_FIELD,
      next,
      getCurrent: () => entryLocation,
      setCurrent: (value) => { entryLocation = value },
      nextEpoch: () => ++locationEpoch,
      currentEpoch: () => locationEpoch,
      addPending: (delta) => { pendingLocationWrites = Math.max(0, pendingLocationWrites + delta); return pendingLocationWrites },
      normalize: normalizeEntryLocation,
      applySideEffects: applyLocationSideEffects,
    })

  const setEnabled = async (next: boolean): Promise<boolean> => {
    await setLocation(next ? 'both' : 'settings')
    return isSidebarEnabled()
  }

  const setHideOfficialSchedule = (next: boolean): Promise<boolean> =>
    commitField({
      field: HIDE_OFFICIAL_SCHEDULE_FIELD,
      next,
      getCurrent: () => hideOfficialScheduleEnabled,
      setCurrent: (value) => { hideOfficialScheduleEnabled = value },
      nextEpoch: () => ++officialEpoch,
      currentEpoch: () => officialEpoch,
      addPending: (delta) => { pendingOfficialWrites = Math.max(0, pendingOfficialWrites + delta); return pendingOfficialWrites },
      normalize: normalizeHideOfficialSchedule,
      applySideEffects: applyOfficialSideEffects,
    })

  const setTaskTreeSessions = (next: boolean): Promise<boolean> =>
    commitField({
      field: TASK_TREE_SESSIONS_FIELD,
      next,
      getCurrent: () => taskTreeSessionsEnabled,
      setCurrent: (value) => { taskTreeSessionsEnabled = value },
      nextEpoch: () => ++taskTreeEpoch,
      currentEpoch: () => taskTreeEpoch,
      addPending: (delta) => { pendingTaskTreeWrites = Math.max(0, pendingTaskTreeWrites + delta); return pendingTaskTreeWrites },
      normalize: normalizeTaskTreeSessions,
      applySideEffects: emitTaskTreeSessionsChange,
    })

  const safeGetConfigForms = (): ConfigForms | undefined => {
    if (options.configForms) return options.configForms
    if (typeof ctx.get !== 'function') return undefined
    try {
      return ctx.get('configForms') as ConfigForms | undefined
    } catch {
      return undefined
    }
  }

  const initialForms = safeGetConfigForms()
  if (initialForms) {
    attachConfigForms(initialForms)
  }

  if (typeof ctx.inject === 'function') {
    const layoutHandle = ctx.inject(['layout'], (scoped) => {
      if (destroyed) return
      layoutService = scoped.layout as typeof layoutService
      syncOfficialPanelReset(hideOfficialScheduleEnabled)
    })
    if (layoutHandle && typeof (layoutHandle as { dispose?: () => void }).dispose === 'function') {
      layoutInjectDisposer = () => {
        try { (layoutHandle as { dispose: () => void }).dispose() } catch {}
      }
    }
    const formsHandle = ctx.inject(['configForms'], (scoped) => {
      if (destroyed || !scoped.configForms) return
      return attachConfigForms(scoped.configForms as ConfigForms)
    })
    if (formsHandle && typeof (formsHandle as { dispose?: () => void }).dispose === 'function') {
      configFormsInjectDisposer = () => {
        try { (formsHandle as { dispose: () => void }).dispose() } catch {}
      }
    }
  } else if (typeof ctx.on === 'function') {
    configFormsServiceDisposer = ctx.on('internal/service', (serviceName: unknown) => {
      if (destroyed || serviceName !== 'configForms') return
      const latestForms = safeGetConfigForms()
      if (latestForms) attachConfigForms(latestForms)
      else releaseCurrentForm()
    })
  }

  ctx.slots.inject('sidebar.panellist', () => {
    if (destroyed) return
    sidebarSupported = true
    sync()
    return () => {
      sidebarSupported = false
      unmountSidebar()
    }
  })

  ctx.slots.inject('plugins.bundle.config', () => {
    if (destroyed) return
    return ctx.slots.register({
      name: 'plugins.bundle.config',
      key: BUNDLE_KEY,
      locale: ns,
    }, (ownerProps: any) => {
      if (ownerProps && ownerProps.view === 'summary') return null
      return createElement(AutomationBundleConfigCardWrapper, {
        t: ctx.locale.bind(ns),
        getLocation: () => entryLocation,
        setLocation,
        getEnabled: () => isSidebarEnabled(),
        setSidebar: setEnabled,
        getHideOfficialScheduleEnabled: () => hideOfficialScheduleEnabled,
        setHideOfficialSchedule,
        getTaskTreeSessionsEnabled: () => taskTreeSessionsEnabled,
        setTaskTreeSessions,
        isWritable: () => isFormWritable(),
        subscribe: (fn) => {
          listeners.add(fn)
          return () => { listeners.delete(fn) }
        },
      })
    })
  })

  return {
    getLocation: () => entryLocation,
    setLocation,
    isSettingsSectionEnabled,
    isEnabled: () => isSidebarEnabled(),
    isSupported: () => sidebarSupported,
    setEnabled,
    isHideOfficialScheduleEnabled: () => hideOfficialScheduleEnabled,
    setHideOfficialSchedule,
    isTaskTreeSessionsEnabled: () => taskTreeSessionsEnabled,
    setTaskTreeSessions,
    destroy: () => {
      if (destroyed) return
      destroyed = true
      locationEpoch++
      officialEpoch++
      taskTreeEpoch++
      if (unsubscribeForm) {
        try { unsubscribeForm() } catch {}
        unsubscribeForm = null
      }
      if (configFormsInjectDisposer) {
        configFormsInjectDisposer()
        configFormsInjectDisposer = null
      }
      if (configFormsServiceDisposer) {
        try { configFormsServiceDisposer() } catch {}
        configFormsServiceDisposer = null
      }
      if (layoutInjectDisposer) {
        layoutInjectDisposer()
        layoutInjectDisposer = null
      }
      attachedForms = undefined
      activeForm = undefined
      layoutService = undefined
      listeners.clear()
      applyHideOfficialScheduleStyle(false)
      unmountSidebar()
    },
  }
}
