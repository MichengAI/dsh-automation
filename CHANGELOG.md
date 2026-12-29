# Changelog

## [1.2.6] - 2026-12-29

### Host Compatibility

- **Verified compatibility with DeepSeek Harness `0.4.0-rc.2`**: scheduled tasks, the sidebar switcher, task views, and plugin details settings now run cleanly on DeepSeek Harness `0.4.0-rc.2` while continuing to support `0.2.2-rc.1` through `0.4.x` (`<0.5.0-0`). Existing tasks and settings require no migration.

## [1.2.5] - 2026-12-27

### Host Compatibility

- **Verified compatibility with DeepSeek Harness `0.4.0-rc.1`**: scheduled tasks, the sidebar switcher, task views, and plugin details settings now run cleanly on DeepSeek Harness `0.4.0-rc.1` while continuing to support `0.2.2-rc.1` through `0.4.x` (`<0.5.0-0`). Existing tasks and settings require no migration.
- **Improved multi-plugin compatibility on `0.4.0-rc.1`**: updated plugin type declarations to match the latest DeepSeek Harness message-source conventions so Automation works smoothly alongside other plugins.

## [1.2.4] - 2026-12-26

### Host Compatibility

- **Verified compatibility with DeepSeek Harness `0.4.0-alpha.2`**: scheduled tasks, the sidebar switcher, task views, and plugin details settings now run and pass checks on DeepSeek Harness `0.4.0-alpha.2` while continuing to support `0.2.2-rc.1` through `0.4.x` (`<0.5.0-0`). Existing tasks and settings require no migration.

## [1.2.3] - 2026-12-24

### Bug Fixes

- **Fixed startup failure on DeepSeek Harness `0.2.2` (#36)**: resolved an issue introduced in `1.2.0` where the plugin failed to activate and scheduled tasks stopped running on DeepSeek Harness `0.2.2-rc.1`, `0.2.2-rc.5`, and other `0.2.2` releases. Upgrading restores normal startup on `0.2.2` and also prevents startup-order failures on `0.3.x` / `0.4.x`. Existing tasks and settings require no migration.

## [1.2.2] - 2026-12-24

### Host Compatibility

- **Compatible with DeepSeek Harness `0.4.0-alpha.1` and `0.3.0-rc.5`**: scheduled tasks now work seamlessly across DeepSeek Harness `0.2.2-rc.1` through `0.4.x` (`<0.5.0-0`), including the updated workspace directory model and newer React runtime in `0.4.0-alpha.1`.
- **Safer session attachment and tool-prompt behavior on `0.4.0-alpha.1`**: tasks refuse to run or attach sessions when the target workspace directory is missing or has changed, and unavailable scheduled-task prompt instructions stay hidden when tools are restricted.
- **English package description**: updated the npm package description to English for clearer discovery across registries.

## [1.2.1] - 2026-12-17

### Host Compatibility

- **Verified compatibility with DeepSeek Harness `0.3.0-rc.4`**: Automations are now developed and verified against `0.3.0-rc.4`, with existing scheduled tasks and settings continuing to work across `0.2.2-rc.1` through `0.3.x` (`<0.4.0-0`).
- **Support matrix and documentation updated**: added `0.3.0-rc.4` to milestone host matrix verification and updated multi-language README compatibility notes.

## [1.2.0] - 2026-12-17

### Settings & UX Improvements

- **Profile-managed display settings (upgrade note)**: The three toggles on the Automation plugin details page—entry location, hiding the built-in host automation entry, and showing scheduled sessions in the workspace task tree—are now stored directly in your active DeepSeek Harness profile configuration rather than a separate plugin settings file or browser cache, keeping preferences consistent across browsers and restarts. Upgrading from earlier versions resets these three switches to their defaults (`both` / hide built-in entry enabled / task tree scheduled sessions disabled) without migrating the legacy standalone file, and the `stateDir` plugin option has been removed.
- **Instant multi-view sync and save-failure recovery**: Updating any display option immediately updates the sidebar, main panel, and task-tree filter; if saving fails, the control reverts cleanly and displays a clear error message.

## [1.1.10] - 2026-12-16

### Host Compatibility

- **Cleaner behavior in restricted host presets**: under restricted presets such as `chat` on DeepSeek Harness `0.3.0-rc.3` and in subagent sessions, unavailable scheduled-task prompt instructions are hidden automatically.
- **Verification baseline moved to DeepSeek Harness `0.3.0-rc.3`**: Automations are now developed and verified against `0.3.0-rc.3`. The supported host range (`0.2.2-rc.1` upward, ending just before `0.4.0`), compatibility matrix, and multi-language README compatibility notes are updated accordingly.

## [1.1.9] - 2026-12-16

### Model Selector & UI Fixes

- **Dynamic model badges from host catalog**: The model dropdown in the scheduled-task creation and edit modal no longer displays a hardcoded `1017` badge for DeepSeek Flash models. It now renders the badge label, localized text, and status tone provided by the host model listing—automatically updating or hiding the badge when official models change.

## [1.1.8] - 2026-12-15

### Host Compatibility

- **Verification baseline moved to DeepSeek Harness `0.3.0-rc.2`**: Automations are now developed and verified against the newest `0.3.0` release candidate. The supported host range (`0.2.2-rc.1` upward, ending just before `0.4.0`) and existing automation behavior remain unchanged.
- **Support matrix streamlined**: compatibility is now verified on `0.2.2-rc.1`, `0.2.2-rc.5`, `0.3.0-rc.1`, and `0.3.0-rc.2`, dropping intermediate alpha releases, with multi-language README compatibility notes updated to match.

## [1.1.7] - 2026-12-13

### Host Compatibility

- **Verification baseline moved to DeepSeek Harness `0.3.0-rc.1`**: Automations are now developed and verified against the newest `0.3.0` release candidate. The supported host range is unchanged (`0.2.2-rc.1` upward, ending just before the `0.4.0` generation) and nothing changes in how existing automations behave.
- **Support matrix trimmed to milestone hosts**: compatibility is now verified on `0.2.2-rc.1`, `0.2.2-rc.5`, `0.2.3-alpha.4`, and `0.3.0-rc.1`; the intermediate alpha releases in between are no longer verified separately.

## [1.1.6] - 2026-12-12

### Host Compatibility

- **DeepSeek Harness `0.3.0-alpha.1` host support**: Automations now install and run on DSH `0.3.0-alpha.1` and later `0.3.x` hosts, while hosts on `0.2.2-rc.1` through `0.2.3-alpha.4` keep working unchanged.
- **Scheduled-task tools in reopened conversations**: A conversation that replaces one you retracted a message from now offers the same scheduled-task tools as any ordinary conversation, so automations can be created and managed there as well.
- **"Chat mode" preset copy**: When the host offers its built-in Chat mode preset, the scheduled-task form shows a localized name and description for it instead of the raw preset id, in all 8 bundled languages.

## [1.1.5] - 2026-12-07

### Host Compatibility

- **DeepSeek Harness `0.2.3-alpha.4` host compatibility**: Verified full compatibility with DSH `0.2.3-alpha.4`, maintaining support across `0.2.2-rc.1` through `0.2.3-alpha.4` and subsequent `0.2.x` releases so scheduled tasks, sidebar views, settings integration, and automation sessions continue operating smoothly after host upgrades.

## [1.1.4] - 2026-11-29

### Host Compatibility & UI Fixes

- **DeepSeek Harness `0.2.3-alpha.3` host compatibility**: Full compatibility with the latest DSH `0.2.3-alpha.3` host environment, enabling scheduled task creation and management even when no default agent preset is configured, while maintaining support across `0.2.2-rc.1` through `0.2.3-alpha.3`.
- **Non-primary session isolation**: Prevents automation management tools from being attached inside secondary or side conversations, keeping auxiliary chat workflows focused and uninterrupted.
- **Narrow sidebar drawer icon fix**: Resolved an issue where opening the sidebar drawer on narrow viewports rendered a duplicate clock icon on the Scheduled Tasks entry; it now consistently displays a single icon across layouts.

## [1.1.3] - 2026-11-25

### Stability & Performance Improvements

- **Sidebar and task list data loading fix**: Resolved an issue where accessing the automation sidebar entry, scheduled tasks, and session lists could occasionally fail to load UI data on certain host environments. All automation views, scheduled states, and task sessions now reliably load and refresh in real time.
- **Host communication reliability**: Enhanced communication stability and error handling across DSH host environments, ensuring uninterrupted background task scheduling and management panel operations.

## [1.1.2] - 2026-11-24

### Host Compatibility & Stability

- **Support for DeepSeek Harness 0.2.3 host environment**: Added full compatibility and verified support for the latest DSH host releases, ensuring automated tasks, settings, management panel, and sidebar entries continue to operate smoothly and securely after host upgrades.

## [1.1.1] - 2026-11-21

### UI & Workspace Menu Improvements

- **Task group context menu cleanup**: Resolved an issue where non-task options (such as Reveal in Finder, Archive, and Delete workspace) along with trailing divider lines and empty container spacing remained visible when right-clicking on task-grouped workspaces. The context menu now cleanly displays only the task settings entry.
- **Menu item icon and label stability**: Fixed label text and icon rendering across varying host menu templates (including templates with keyboard shortcut hints or plain-text labels), ensuring the task settings action consistently presents the intended icon and text without residual shortcut tags or misplaced styles.

## [1.1.0] - 2026-11-19

### Host Compatibility (Breaking Changes)

- **Narrow supported host versions to 0.2.2 series**: Supported host range is now `>=0.2.2-rc.1 <0.3.0-0`, with official package baselines aligned to `0.2.2-rc.5` and verified across `0.2.2-rc.1` through `0.2.2-rc.5`. Hosts on earlier `0.2.0`/`0.2.1` versions should remain on plugin `1.0.29`; hosts on `0.1.x` should continue using `0.1.66`.

### UX & Performance Improvements

- **Asset and bundle cleanup**: Removed deprecated icons and unused localization strings to streamline client bundle size and optimize runtime performance.

## [1.0.29] - 2026-11-18

### Sidebar Tab Strip & Layout Stability

- **Sidebar single-strip layout fix**: Resolved an issue where multiple stacked tab bars could occasionally appear in the sidebar under duplicate plugin initialization or repeated view re-entry, which compressed and truncated the workspace and session list. The sidebar now strictly maintains a single unified tab strip across all view transitions, ensuring uninterrupted visibility for workspace sessions.

## [1.0.28] - 2026-11-17

### New Features

- **Dedicated session reuse (#31)**: support selecting "Reuse session" when creating or editing an automation task. Subsequent scheduled executions will continue injecting messages into the same dedicated session, preserving original context, history, and workspace progress. If the session is removed or unavailable, a new session is automatically created and bound.

### UX & Layout Fixes

- **Concurrency locking in reuse mode**: when reuse mode is selected, the concurrency input is automatically locked to serial execution with descriptive hints to prevent interleaved turns within the shared session.
- **Sidebar session deduplication**: resolved an issue where scheduled tasks in reuse mode listed duplicate entries for the same session in the sidebar task tree; now shows a single consolidated session item with the latest execution status.

## [1.0.27] - 2026-11-15

### UI & Layout Fixes

- The Task / Channel / Scheduled tab strip no longer scrolls out of view when the sidebar workspace list is scrolled: the sidebar shell now matches the scroll area exactly, so the tabs stay in place while the list scrolls beneath them.

## [1.0.26] - 2026-11-14

### Host Compatibility

- DSH host support now covers `0.2.2-rc.3`; the verified host list, development baseline and localized README badges follow the same version.

## [1.0.25] - 2026-11-13

### UI & Layout Fixes

- **Sidebar workspace tree width and button alignment**: resolved an issue where the sidebar workspace tree failed to stretch to the full column width on certain host versions, causing the search, view options, and add workspace action buttons to stop short of the right margin. The workspace tree and row highlights now cleanly span the full sidebar width with properly right-aligned header controls.

## [1.0.24] - 2026-11-13

### Settings UI Standardization

- Unified settings header card: standardized heading typography to 24px bold and wrapped it in a bordered card container.
- Native button and icon styling: updated the issue feedback action to use the host's native pen icon and outline button primitive.

## [1.0.23] - 2026-11-12

### Fixes & Compatibility

- **DSH `0.2.2-rc.2` startup fix (#29)**: fixed plugin startup and scheduler initialization failing on DeepSeek Harness `0.2.2-rc.2`, while continuing to restrict automation management tools to top-level root sessions (and ordinary session forks) and keeping delegated subagents and automation-owned sessions isolated. Compatible across the full DSH `0.2.x` series (`0.2.0-rc.1` through `0.2.2-rc.2` and subsequent `0.2.x` releases).
- **Removed legacy online updater routes**: cleaned up the remaining obsolete in-plugin update endpoints and `updater` / `onlineUpdate` options; updates are now managed directly through DeepSeek Harness.

## [1.0.22] - 2026-11-09

### Fixes

- **Reasoning effort propagation**: passed configured `reasoningEffort` through `AgentOptions` during execution agent creation, resolving an issue on DSH `0.2.2-rc.1` and newer where scheduled runs silently fell back to the model default effort. Backwards compatibility across all DSH `0.2.x` versions is fully preserved.

## [1.0.21] - 2026-11-09

### Features

- **Full 8-language localization**: added complete translations and plugin metadata (`locale/*.json`) for Japanese, Spanish, French, German, Russian, and Portuguese alongside English and Simplified Chinese.
- **Dedicated multi-language documentation**: provided full standalone README guides for all 8 supported languages, including safety boundary specifications, data cautions, and validation matrix instructions.

### Fixes & Improvements

- **Multi-language official schedule entry hiding**: resolved official schedule entry suppression across all 8 languages, preventing the duplicate entry from reappearing in non-English/non-Chinese locales.
- **Eliminated duplicate approximation copy**: refined "next run" time formatters to prevent duplicate approx words (e.g., "about about").
- **Localized weekday delimiters**: weekdays are now formatted with locale-aware delimiters (commas for Western languages, enumeration marks for CJK) with fallback guards against raw key leakage.
- **Streamlined settings view**: removed obsolete online update controls from the settings panel, keeping the configuration card focused on task scheduling and sidebar preferences.

## [1.0.20] - 2026-11-07

### Performance

- `automation_runs` now returns at most the latest 20 runs (up to 100 via `limit`, filter with `automation_id`) with status, timestamps, a 240-character summary, error, and result session — no `promptSnapshot` / `targetSnapshot`. A 46-run history drops from ~137 KB to ~13 KB. When truncated, the response reports `total` and `truncated`.
- `automation_list` no longer echoes full `prompt` bodies or `lastRun.promptSnapshot` / `lastRun.targetSnapshot`. Each automation still returns its metadata — including the concurrency limit, working directory, and permission preset — plus `promptChars` and a run summary capped at 240 characters; pass `include_prompt: true` when the verbatim text is needed. A five-task listing drops from ~37 KB to ~10 KB of tool output.

## [1.0.19] - 2026-11-07

### Features

- **Agent preset visibility**: choose the Agent preset when creating or editing a scheduled task, see the current preset on task cards, and see the preset each run actually used in Run history.
- **Preset-aware tools**: `automation_create` and `automation_update` accept `agent_preset`; `automation_list` returns `agentPresets` and `defaultAgentPreset`.
- Broken presets are shown but disabled; omitting the preset follows the Host default.

### Fixes

- Preserve existing tasks whose preset was removed: renaming or editing other fields no longer fails with an unknown-preset error.
- Do not cache a failed preset-roster read, so a transient Host failure no longer blocks valid presets for 30 seconds.
- Keep the task card border visible on hover in light themes.
- Use the locale's own parentheses for unavailable presets, so English no longer shows full-width CJK brackets.
- Add a tooltip to the task card's next-run label and let preset chips shrink before it, so the text is never silently truncated.
- Reject explicit presets when the Host declares an empty preset roster, instead of accepting arbitrary ids.
- When the Host declares no presets at all, explain the missing capability in the create dialog and disable saving instead of submitting a preset the server will reject.
- Add a tooltip to the schedule chip so narrow-card truncation is not silent.
- Require an explicit preset when the Host exposes presets but no default id.
- Return an actionable Chinese error when the preset is omitted in that case, instead of the internal `agentPreset must not be blank`; the tool description now says an explicit preset is required.
- Show the required-preset hint as neutral guidance instead of a danger alert.
- Do not disable creation when a new client receives an old snapshot that lacks preset fields.

[简体中文](CHANGELOG.zh-CN.md)

## [1.0.18] - 2026-11-04

### Compatibility & Dependencies

- Align with official DSH `0.2.2-rc.1` release; upgrade development dependencies to `0.2.2-rc.1`.
- Clean up obsolete alpha versions from the host compatibility matrix; support all `0.2.x` RC hosts (`0.2.0-rc.1` through `0.2.2-rc.1`).
- Update documentation badges and verified build ranges.

[简体中文](CHANGELOG.zh-CN.md)

Upcoming changes and recent published versions are listed below. Git tags and GitHub Releases now mirror these entries; historical sections retain links to their original release commits.

## 1.0.17 - 2026-11-04

- **Settings nav icon fix**: the "Scheduled tasks" entry in the settings sidebar now keeps the clock icon on older DSH hosts (including the bundled desktop client) instead of falling back to the default gear, and still avoids duplicate icons on newer hosts that render the native icon slot.
- **Icon follows the entry location**: switching the plugin entry between the sidebar and the settings page now shows or hides the settings nav icon accordingly, with no leftover icon after switching to sidebar-only mode.

## 1.0.16 - 2026-11-03

- **Prevent dual settings nav icons**: gracefully detect host slot container and skip legacy pseudo-element marker, avoiding duplicate nav icons on newer hosts.

## 1.0.15 - 2026-11-03

- **Host compatibility extension & settings icon integration**: verified compatibility across DSH latest prerelease `0.2.2-alpha.3` and all RCs up to `0.2.1-rc.5`; integrated official settings section icon slot to ensure the scheduled tasks settings entry presents the native vector icon on newer hosts.

## 1.0.13 - 2026-10-29

- **Fix "Create in Chat" Feedback from Main Panel**: Resolves an issue where clicking "Create in chat" inside the sidebar main panel produced no visual feedback or navigation (Issue #25).
  - Injects a graceful exit callback for the sidebar main panel, falling back to `layout.selectPanel(null)` when `ownerProps.close` is omitted to close the panel and return to the active chat session;
  - Enhances DOM prefill compatibility to support modern DSH Lexical/Slate rich-text composer fields (`[contenteditable="true"]`) alongside standard textarea inputs;
  - Adds tiered timing retries (30ms, 120ms, 300ms, 600ms) to ensure draft prefill and editor focus succeed as the chat view mounts.

## 1.0.12 - 2026-10-27

- **Cross-Workspace Automation Operations & Workspace Migration**: Resolves limitations in managing scheduled tasks across multiple workspaces (Issue #24).
  - `automation_update` accepts an optional `workspace` parameter (matching by workspace title, ID, absolute path, or directory basename) to migrate existing automations between workspaces with automatic path reconciliation;
  - `automation_create` accepts an optional `workspace` parameter to create tasks directly in target workspaces without requiring the session to switch directories;
  - `automation_list` adds `all_workspaces: true` flag to discover automations across all registered workspaces with human-friendly `workspaceTitle` metadata;
  - **Bidirectional Cross-Workspace Security Guard**: To safeguard against prompt injection and silent sandbox escapes, cross-workspace operations (including task migration, mutations to foreign tasks, `run_now`, `delete`, and cross-workspace creation) are rejected by default with actionable guidance unless `cross_workspace: true` is explicitly provided;
  - **Resilient Resolution & Ambiguity Protection**: Bypasses host `TypeError` on unqualified path identifiers and detects duplicate workspace names with clear guidance.

## 1.0.11 - 2026-10-27

- **Show Automation Sessions in Task Tree Switch (`taskTreeSessions`)**: Adds a new configuration toggle under the plugin bundle configuration card, disabled by default. When disabled, scheduled task run sessions are automatically filtered out from the primary workspace task tree, keeping daily development workspaces uncluttered while leaving all runs fully accessible for audit and replay under "Schedule → Records". Powered by the standard `NativeTabRegistry.sessionFilters` contract without invasive host interception, coexisting smoothly with third-party filters such as IM Connect (Issues #19, #23).
- **Dual-Mode IM Session ID Compatibility**: Adds forward-compatible dual-mode detection for IM Connect's path-safe session IDs (`dsh-im-session-*`) while maintaining seamless backwards compatibility with legacy `im:` prefixes for sidebar tab mapping and session activation.

## 1.0.10 - 2026-10-24

- Upgrade host admission policy: Declare `engines.dsh: ">=0.2.0-rc.1 <0.3.0-0"` to support the entire DeepSeek Harness `0.2.x` line (including `0.2.0-rc.1` onwards, future alphas, RCs, and stable releases) without requiring routine plugin version bumps.
- Decouple peerDependencies locks: Broaden all `@deepseek-ai/dsh-*` peer dependencies to the `0.2.x` generation range.
- Upgrade build-time development dependencies: Synchronize all `@deepseek-ai/dsh-*` devDependencies to latest `0.2.1-rc.3`.
- Matrix test adaptation: Update isolated dependency installation logic to handle prerelease generation ranges.

## 1.0.8 - 2026-10-24

- Support DeepSeek Harness `0.2.1-rc.3` while retaining all existing supported versions.

## 1.0.7 - 2026-10-23

- **Dedicated Sidebar Activity Bar Entry**: Supports toggling a dedicated scheduled tasks icon on the primary activity bar from the plugin bundle configuration card. Enabled by default on new installs to seamlessly replace the built-in entry, expanding into a full 960px centered workbench for editing long prompts, recurrence rules, and audit logs.
- **Hide Official Automation Entry Toggle**: Supports toggling whether to hide the host's built-in "Automation tasks" (`ui-schedule`) entry. Enabled by default; automatically resets active panel to default conversation if official panel is open; features persistent client caching against network flicker; restores built-in entry cleanly when disabled or if this plugin is uninstalled.
- **Online Update Switch & Enterprise Lockdown**: Supports toggling update check status from the plugin card. Supports declaring `updater: false` or `onlineUpdate: false` in Cordis configuration for full lockdown (403 blocked and UI disabled with notice).
- **Reverse Proxy Subpath Support**: Resolves API endpoints against `document.baseURI` with trailing slash guards, preventing 404 errors when DSH is hosted behind reverse proxies with path prefixes.
- **Persistent Settings & Security Hardening**: Supports `stateDir` configuration; secures settings HTTP endpoints with host authentication check, CSRF marker validation, and payload size bounds.

## 1.0.6 - 2026-10-22

- Fix sidebar rebound on collapse after searching: prevent the official workspace tree from mistakenly triggering `expandSidebar` on narrow rail mount due to historical search requests, keeping sidebar collapse stable (Issue #20).
- Fix sidebar tabs remaining in English in Chinese locale: resolve segment tab memo caching, dynamically refreshing tab labels to "任务" (Tasks) and "定时" (Scheduled) once locale dictionaries are ready (Issue #20).
- Secondary view persistence: preserve the active view selection (Records vs. Tasks) in local storage so collapsing the sidebar or remounting does not reset view state.

## 1.0.5 - 2026-10-20

- Fix the session list (including pinned sessions) being cleared when collapsing the sidebar on desktop or opening the drawer on mobile (Issue #18).
- The Records view now adopts the host's native workspace tree: supporting independent grouping by task or workspace, official sorting, and direct shortcuts to Task settings from group menus, with a restored New scheduled task button in the header.
- Tasks overview enhancements: added search, sorting, and create buttons, allowing quick filtering by task name.
- Seamless sidebar tab coordination: top-level Tasks, Channels, and Scheduled tabs as well as Records/Tasks view tabs match host styling with adaptive padding that prevents label wrapping. Tab selection is shared and preserved alongside the IM plugin across reloads.
- Session integration and icon refinements: idle scheduled sessions show the official clock icon in the main task tree, and dropdown arrows now flip correctly when expanding menus.

## 1.0.4 - 2026-10-19

- Let the settings page fill the host content column by removing the 1080px cap.
- Scroll the body of the create/edit task modal when content exceeds the viewport while keeping the footer actions visible.
- Fix the sidebar "Scheduled tasks" entry collapsing into vertical text: only decorate buttons with a direct host `svg`, and only inside the native settings dialog, so sidebar and Codex UI entries keep their own icons.

## 1.0.3 - 2026-10-19

- The Scheduled tasks entry icon in Settings now displays reliably and is no longer hidden or replaced by third-party themes or skins.
- The Tasks and Run history tabs now align with the selection thumb, without slight overflow or drift.
- Sharper tab labels: "定时任务" in Chinese and "Tasks" in English.

## 1.0.2 - 2026-10-19

- Fix sidebar Channels tab crash: render registered channel contributions directly via foreign tab renderer instead of bypassing it to invoke undeclared child slot `sidebar.channels`.
- Align channel availability strictly with native tab registry; gracefully fall back to official task tree upon tab removal.
- Clean up own schedule contribution when the active sidebar host unregisters, safely reconnecting on next notification.

## 1.0.1 - 2026-10-18

- Migrated primary sidebar tabs (Tasks/Channels/Schedule) and secondary view switcher (Records/Tasks) to official host `SegmentedTabs` primitives.
- Styled outer segment tracks with subtle transparent borders, matching concentric pill radiuses and symmetric 12px margins.
- Simplified secondary view labels to Records and Tasks with dedicated line icons.
- Aligned task overview card bounds to match segment controls precisely.
- Added explicit WAI-ARIA tabpanel bindings (`SHELL_PANEL_ID` and `SCHEDULE_VIEW_PANEL_ID`) and safe tab fallback on unregistration.

## 1.0.0 - 2026-10-17

- This line starts at `1.0.0` and requires DeepSeek Harness `0.2.0-rc.1`, `0.2.0-rc.2`, `0.2.1-rc.1`, or `0.2.1-rc.2`. Development dependencies are pinned to `0.2.1-rc.2`, Cordis to `4.0.5`, and Schemastery to `3.18.5`. Hosts still on `0.1.x` should stay on plugin `0.1.66`.
- Completely dropped Ant Design in favor of host native primitives (buttons, switches, inputs, menus, segmented tabs, and dialog modals).
- Switched settings page tabs and sidebar view switcher to official `SegmentedTabs`, featuring pill segments, smooth sliding indicators, and wireframe icons.
- Fully aligned sidebar icons and controls with host design system: folders use `IconFolderClose` and `IconFolderOpen`, chevrons use `IconTriangleRightFill`, unarchive uses `IconUnarchiveOutline`, pulse statuses use official `StateDot`, and overview controls use `IconSlidersTwoOutline` with 28px borderless circular hover styling.
- Added Hide archived (`IconArchiveOffOutline`) to view options filter menu, matching official 3-way radio selection and default state.
- Aligned session ellipsis menus with official slots, supporting Copy Session ID; group rows support Restore all conversations and batch restore dialogs; archived sessions guarantee restore and deletion fallbacks.
- Aligned destructive action buttons with skills manager and archive manager: deletion and group archive confirm buttons use red outlined buttons (`variant="outline"` with `.dsh-st-btn-danger`) instead of filled primary buttons.
- Aligned model select dropdown with official Chat: `deepseek-account` is prioritized at top, localized to DeepSeek 账号 in Chinese, and official Flash models mount the 1017 blue badge.
- Aligned workspace directory picking with IM Assistant: dynamically probes `__DSH_DIRECTORY_PICKER__`, `uiWorkspace`, `dialog`, and `workspaces`, supporting creation directly through `workspaces.create`.
- Successful self-update automatically records the exact version in the profile release-age allowlist to prevent subsequent install rejections.
- Scheduled session opening strictly uses `uiWorkspace.openSession`.
- Dialog confirmations place instructions in host modal descriptions rather than body text.

## 0.1.66 - 2026-10-15

- Support DSH `0.2.1-alpha.3` while retaining all existing supported versions; pin development `@deepseek-ai/dsh*` dependencies to host `0.2.1-alpha.3`, Cordis to `4.0.5-alpha.2`, and Schemastery to `3.18.5-alpha.2`.
- Pin `cordis-plugin-timer` in the Host version matrix so `0.2.1-alpha.2` installs stay on `1.1.7-alpha.1` under npm strict peer resolution.
- No production plugin API breaks for this release (peer / documentation / development dependency / matrix alignment only).

## 0.1.64 - 2026-10-14

- Adjust settings navigation section order to ensure stable placement and avoid conflicts with other plugins.

## 0.1.63 - 2026-10-12

- Fix Web startup on DSH `0.2.1-alpha.2` while retaining compatibility with the previously supported Host versions.
- Preserve the Host’s trusted-address configuration and register scheduled-task requests in the automation plugin’s own scope.
- Restart DSH and refresh the page after upgrading.

## 0.1.62 - 2026-10-12

- Support DSH `0.2.1-alpha.2` while retaining all existing supported versions.

## 0.1.61 - 2026-10-09

- The new-task form can add a workspace. An existing workspace no longer blocks that action. After you choose a folder, the new workspace is selected and the list closes.
- Add workspace matches Instant Messaging: a plus icon, and blue at rest instead of only on hover.
- Workspace, model, reasoning effort, and permission sit in two columns above the prompt. Type / in the prompt to recall a skill. Recalled skills appear as chips, like chat.
- Interval is a short number: every N minutes. Every few days is every N days at a chosen time, with a one-line explanation.
- Fully quit and reopen DSH Desktop after upgrading. A refresh is not enough.

## 0.1.60 - 2026-10-08

- The Tasks / Schedule sidebar keeps its layout when another plugin reloads. Its runtime styles now belong to this plugin (#16).
- Restart DSH and refresh the page after upgrading.

## 0.1.59 - 2026-10-08

- Creating a session from the schedule tab returns the sidebar to Tasks. A scheduled session still stays on Schedule.
- Restart DSH and refresh the page after upgrading.

## 0.1.58 - 2026-10-07

- Official Desktop can update this plugin in place. It no longer targets the web profile by mistake.
- A new version is marked with a warning color. Version numbers keep their normal color.
- After updating, fully quit and reopen DSH Desktop.

## 0.1.55 - 2026-10-07

- Agent automation create/update tools support provider, model, and reasoning effort, including resetting to the runtime global model or model default (#15).
- Reject incomplete provider/model pairs and preserve explicit null on creation. Switching models clears an omitted reasoning override. `automation_list` now includes model IDs, supported reasoning efforts, the global model, and catalog failures.
- Trim model IDs on save. Omitted model fields inherit a complete pair and never splice a session provider with the global model.

## 0.1.54 - 2026-10-06

- The installed-plugin list shows “Automation” and a localized description instead of the package name. Titles and descriptions come from `meta.title` and `meta.description` in `locale/zh.json` and `locale/en.json`.

## 0.1.53 - 2026-09-30

- Supports DeepSeek Harness `0.2.0-rc.2`. `0.2.0-rc.1`, `0.1.7-rc.2`, `0.1.7-rc.1`, `0.1.5-rc.2`, `0.1.5-rc.1`, `0.1.2-rc.1`, `0.1.1-rc.2`, and `0.1.0-rc.8` still work.
- `0.2.0-rc.2` still stores sessions as V4. Those sessions cannot be opened after you downgrade the host. Restart DSH and refresh the page after upgrading.

## 0.1.52 - 2026-09-28

- Supports DeepSeek Harness `0.2.0-rc.1`. `0.1.7-rc.2`, `0.1.7-rc.1`, `0.1.5-rc.2`, `0.1.5-rc.1`, `0.1.2-rc.1`, `0.1.1-rc.2`, and `0.1.0-rc.8` still work.
- `0.2.0-rc.1` still stores sessions as V4. Those sessions cannot be opened after you downgrade the host. Restart DSH and refresh the page after upgrading.

## 0.1.51 - 2026-09-25

- Supports DeepSeek Harness `0.1.7-rc.2`. `0.1.7-rc.1`, `0.1.5-rc.2`, `0.1.5-rc.1`, `0.1.2-rc.1`, `0.1.1-rc.2`, and `0.1.0-rc.8` still work.
- No plugin behavior changes were needed: the host exports and interfaces `0.1.7-rc.2` removed or renamed are ones this plugin does not use.
- `0.1.7` stores sessions as V4. Those sessions cannot be opened after you downgrade the host. Restart DSH and refresh the page after upgrading.

## 0.1.50 - 2026-09-24

- DeepSeek Harness 0.1.7-rc.1 can install this plugin again. The host install gate checks every `@deepseek-ai/dsh-*` peer, including optional ones, so the old `@deepseek-ai/dsh-agent-presets` range rejected 0.1.49.
- That package is no longer a peer. Listing either the old name or `@deepseek-ai/dsh-agent-preset-registry` would fail the other host line. Scheduled tasks still use the host `agentPresets` service. Supported older hosts are unchanged.
- Restart DSH and refresh the page after upgrading.

## 0.1.49 - 2026-09-24

- On older DeepSeek Harness hosts, the Scheduled tab opens again. It no longer fails when the host has no inline session action slot.
- Restart DSH and refresh the page after upgrading.

## 0.1.48 - 2026-09-23

- Supports DeepSeek Harness 0.1.7-rc.1. Versions 0.1.0-rc.8, 0.1.1-rc.2, 0.1.2-rc.1, 0.1.5-rc.1, and 0.1.5-rc.2 still work.
- If your host is still on 0.1.6, upgrade it to 0.1.7-rc.1 before installing this version.
- 0.1.7 stores sessions as V4. Those sessions cannot be opened after you downgrade the host. Restart DSH and refresh the page after upgrading.

## 0.1.47 - 2026-09-23

- Scheduled rows always use the 0.1.7 session list: 5px scrollbar, 10px caption time, 10px action gap, 12px workspace-tree indent, archived caption color, animated title scroll, 800ms hover cards, workspace tree, archived filters, and double-click rename. Older hosts still open menus through the items API those menus actually have. Relative time includes months and years. Pin and manual sort stay unavailable.
- Restart DSH and refresh the page after upgrading.

## 0.1.46 - 2026-09-23

- Works on DeepSeek Harness 0.1.7, and still works on older hosts. The scheduled sidebar stays visible on 0.1.7.
- The scheduled session list now matches the official task sidebar: workspace tree, archived filters, and hover cards for completed, pending, subagent, and archived sessions. Pin is not offered.
- Session menus can delete when archive-manager is installed. Stop-and-archive and undo still use the host actions.
- Settings, create and delete dialogs, sort, and the overview switch share one interface. Escape closes only the current dialog, not the whole settings page.
- Check for updates uses the same dialog as skills. The web client loads a smaller package.

## 0.1.45 - 2026-09-18

- Support DSH `0.1.6-alpha.2` while keeping older hosts. Open scheduled sessions through `uiWorkspace.openSession` when present, and fall back to `sessions.open` on older clients.
- Fix scheduled sessions that could not be opened from the sidebar on alpha.2: probe official `openSession` with `reflect.get('uiWorkspace')` instead of reading `ctx.uiWorkspace` (Cordis throws without inject) or the removed `sessions.open`.
- Resolve the selected session from `retainedBy.mainView` when the session list no longer exposes `current`.
- Align the scheduled session list with official WorkspaceBrowser chrome (indent, hover folder-to-chevron, scrollbar gutter, search and empty states). With archive-manager installed, session menus can delete.
- Forward host rename/archive/delete/fork onto the self-drawn scheduled list when no tab registry is present, so those menus match the hosted tab path.

## 0.1.44 - 2026-09-16

- Keep only turn-boundary events in the live run-summary buffer, dropping request headers and tool results.
- Treat plugin-fiber unload (`INACTIVE_EFFECT`) or an aborted run signal mid-execution as `cancelled`, not `executor_error`.

## 0.1.43 - 2026-09-16

- Add support for DSH `0.1.6-alpha.1`, retaining compatibility with `0.1.0-rc.8`, `0.1.1-rc.2`, `0.1.2-rc.1`, `0.1.5-rc.1`, and `0.1.5-rc.2`.
- On DSH `0.1.6+` hosts, collect run summaries from live `session/event` updates and fall back to the deprecated snapshot when that stream is missing or incomplete. Owned-session detection prefers `deriveMessages` and still reads events on older hosts.
- Open scheduled-task settings from overview cards on the Codex UI settings page, not only the official settings dialog.

## 0.1.42 - 2026-09-14

- Preserve a replacement sidebar tab when an older registration with the same ID is unloaded.

## 0.1.41 - 2026-09-14

- Fix Scheduled and execution-history navigation disappearing when used with the archive and IM plugins.

## 0.1.40 - 2026-09-12

- Configure concurrency per automation to allow overlapping executions of the same task. The default is `1`, preserving existing task behavior. When full, scheduled triggers are skipped and manual starts are rejected; lowering the limit does not cancel existing runs.
- Reduce the minimum interval from 5 minutes to 1 minute.
- Agent create/update tools accept `max_concurrent_runs`, and Web RPC accepts per-task `maxConcurrentRuns`; these are separate from the retired plugin-level global concurrency setting.

## 0.1.39 - 2026-09-12

- Remove the global concurrency cap for different automations, including those in the same directory, so they no longer wait for one of the previous two execution slots.
- The legacy `maxConcurrentRuns` setting no longer takes effect. Duplicate-run protection remains for each automation: an existing queued or running record blocks another manual start, and overlapping scheduled occurrences are still skipped.

## 0.1.38 - 2026-09-11

- Add support for DSH `0.1.5-rc.2`, retaining compatibility with `0.1.0-rc.8`, `0.1.1-rc.2`, `0.1.2-rc.1`, and `0.1.5-rc.1`.

## 0.1.37 - 2026-09-11

- This version was not published to npm; install `0.1.38` or later.
- Add support for DSH `0.1.5-rc.2`, retaining compatibility with `0.1.0-rc.8`, `0.1.1-rc.2`, `0.1.2-rc.1`, and `0.1.5-rc.1`.

## 0.1.36 - 2026-09-10

- Support DSH `0.1.5-rc.1` Agent setup and Web RPC dependency injection while retaining legacy interfaces. Correct manual/scheduled history labels and cover the official patch engine, real Connection, AgentLoop, and permissions.
- Accept both persisted session-list formats; preserve all session links when enumeration is unavailable or malformed, avoiding accidental unlinking of existing cold sessions.
- Pin development dependencies to `0.1.5-rc.1` and restrict official Host peers to `0.1.0-rc.8 || 0.1.1-rc.2 || 0.1.2-rc.1 || 0.1.5-rc.1`. Other versions fall outside the declared range and fail strict peer installation. Add new versions to the standalone `pnpm test:matrix` before expanding support.

## 0.1.35 - 2026-09-09

- Adjust model menu sizing and hint containers, and simplify model rows.

- Unified settings headings, descriptions, and action layouts; maintenance controls no longer squeeze titles or versions. The layout adapts to native DSH settings without Codex UI.

## 0.1.34 - 2026-09-07

- Aligned the release workflow's pnpm version with the package-declared version so tag publishing can start its checks.

## 0.1.33 - 2026-09-07

- Added independent in-product update checks with automatic updates when a verified DSH update service is available and a profile-specific manual fallback otherwise.
- Removed the update-button dependency on `react-dom/client` so the client can load on Hosts that do not register that module id.

## 0.1.32 — 2026-09-06

- Removed the fixed unattended tool allowlist and background-shell ban so tool calls and background process management follow DSH. Retained automatic rejection of approval requests and task timeout cancellation.

## 0.1.31 — 2026-09-05

- Aligned the scheduled-task editor with the Host modal surface, elevation, themed mask, and borderless close icon while preserving its existing dismissal behavior.
- Opened the exact automation settings from task overview cards instead of navigating to the latest run session, removed the trailing session arrow, kept schedule icons visible, and replaced the verbose English next-run label with a compact right-aligned countdown while preserving the full accessible description.
- Rearmed Host session synchronization every five minutes after a missing set exhausts its fast retries, and excluded terminal runs older than 24 hours so slow propagation is not abandoned permanently and stale sessions do not consume retry state.
- Updated local automation status immediately after successful pause or resume mutations even when the following snapshot refresh fails, and reused the shared toggle semantics in Settings.
- Used low-frequency snapshot polling while only the background synchronization bridge is subscribed, accelerating by run state only after UI subscribers mount. Host recovery now marks only started runs as interrupted and lets queued work resume through the scheduler.

## 0.1.30 — 2026-09-04

- Kept standalone Web and Codex UI scheduled-task lists current without requiring a mounted plugin page, and refreshed the Host session index when Automation runs reference sessions that have not appeared there yet.
- Added bounded refresh-cycle backoff for delayed Host session creation, dynamically reading the current Host session store while suppressing repeated refresh warnings.
- Refined the native and Codex UI schedule sidebars with aligned folder and card gutters, more compact task cards, and accessible pause/resume switches in place of status badges.

## 0.1.29 — 2026-09-04

- Refreshed scheduled execution records immediately when the DSH page regains focus or becomes visible, avoiding stale history when Chromium throttles background-tab timers.
- Removed page-resume listeners after the final client subscriber disconnects.

## 0.1.28 — 2026-09-04

- Compared normalized schedules semantically so property order no longer makes an unchanged overdue one-time schedule look edited.
- Formatted scheduled-session and execution-record titles in the task's IANA time zone. Host-local fallback formatting now follows the runtime time zone dynamically.
- Clarified that the unattended tool guard is layered on top of the selected permission preset, and ignored the repository-local pnpm store.

## 0.1.27 — 2026-09-03

- Fixed the scheduled execution-record list staying empty after a run until the sidebar was switched several times. New runs now stay visible even when the Host session index has not caught up yet, the snapshot refreshes immediately when the open session is a scheduled run, and polling speeds up while a run is queued or running.

## 0.1.26 — 2026-09-03

- Added compatibility with DeepSeek Harness `0.1.2-rc.1`, keeping scheduled automations responsive to session events in current Hosts.

## 0.1.25 — 2026-09-03

- Fixed scheduled-task select menus so their backgrounds, borders, shadows, and hover states follow the DSH theme. Time options now remain readable in light mode.

## 0.1.24 — 2026-09-03

- Corrected the DSH peer range to `>=0.1.0-rc.5 <0.2.0`; the development test baseline remains `0.1.2-alpha.5`.

## 0.1.23 — 2026-09-02

- Declared the DSH peer compatibility range as `>=0.1.0-rc.5 <0.2.0` and pinned the development test baseline to `0.1.2-alpha.5`.
- Kept only common client injections so legacy hosts do not need alpha-only UI packages.
- Aligned the Settings GitHub and Issues links with Archive Manager, including icons, dimensions, and localized labels.

## 0.1.22 — 2026-08-28

- Enabled npm Trusted Publishing through the repository's GitHub Actions release workflow.

Published package: [`@michengai/dsh-automation@0.1.22`](https://www.npmjs.com/package/@michengai/dsh-automation/v/0.1.22).

## 0.1.21 — 2026-08-27

- Localized the scheduled-session more-actions accessibility label in both English and Chinese.
- Added regression coverage for opening the scheduled-task settings section, including delayed dialog mounting, cleanup, timeout handling, and cross-plugin request delivery.
- Replaced the native session and workspace hook `any` signatures with shared typed selectors and narrowed unknown Host props at the adapter boundary.
- Made legacy task-name fallback fail closed when multiple tasks share the same name, preventing the wrong task settings from opening.

Published package: [`@michengai/dsh-automation@0.1.21`](https://www.npmjs.com/package/@michengai/dsh-automation/v/0.1.21).

## 0.1.20 — 2026-08-27

- Merged [PR #4](https://github.com/MichengAI/dsh-automation/pull/4) by [@louishzwang](https://github.com/louishzwang), adding a read-only task overview beside execution history and persistent default sorting by created or planned time.
- Refined the native and Codex-style schedule sidebars with compact task cards, matching toolbar rhythm and typography, symmetric card gutters, and an icon-only sorting trigger.
- Added official-style scheduled-session folders that preserve existing session actions, keep stable group ordering, highlight only expanded folders containing the current session, and open the exact task settings directly.
- Added optional whole-group archiving with a confirmation step when Archive Manager is installed, while keeping long lists independently scrollable so the Settings footer remains available.

Published package: [`@michengai/dsh-automation@0.1.20`](https://www.npmjs.com/package/@michengai/dsh-automation/v/0.1.20).

## 0.1.19 — 2026-08-26

- Preserved time-zone and interval-anchor data while editing scheduled tasks, and made overdue recurrence recovery cadence-aware.
- Prevented stale concurrent updates from overwriting run history; safely reconciled deleted or missing scheduled sessions.
- Added a confirmation step before deleting a task, validated workspace ID and path agreement, and exposed interrupted runs in history filters.
- Aligned Agent creation and update with all supported schedule types, including hourly, monthly, and custom plans.

Published package: [`@michengai/dsh-automation@0.1.19`](https://www.npmjs.com/package/@michengai/dsh-automation/v/0.1.19).

## 0.1.18 — 2026-08-26

- Replaced the native task and status filters in run history with the same styled dropdown used for task sorting.
- Added consistent selected states, long-label truncation, scrolling, outside-click dismissal, and Escape handling for those filters.

Published package: [`@michengai/dsh-automation@0.1.18`](https://www.npmjs.com/package/@michengai/dsh-automation/v/0.1.18).

## 0.1.17 — 2026-08-26

- Removed the redundant full-width divider below the scheduled-task tabs while retaining the active-tab underline.
- Matched the sorting control to Qianwen with a filled pill trigger, compact four-option menu, smaller arrow, and neutral selected state.

Published package: [`@michengai/dsh-automation@0.1.17`](https://www.npmjs.com/package/@michengai/dsh-automation/v/0.1.17).

## 0.1.16 — 2026-08-26

- Added an Edit action to each scheduled-task card menu, reusing the existing task editor.
- Added a compact sorting dropdown for created time and planned time in ascending or descending order.
- Kept tasks without a next planned run at the end of the list and preserved created-time descending as the default.

Published package: [`@michengai/dsh-automation@0.1.16`](https://www.npmjs.com/package/@michengai/dsh-automation/v/0.1.16).

## 0.1.15 — 2026-08-26

- Restored localized built-in permission labels in the scheduled-task composer instead of exposing missing `preset.*` translation keys.
- Kept full-access confirmation copy in the Host-owned permission namespace while moving display labels into this plugin's bilingual dictionary.
- Moved the Changelog link from the README footer into the top navigation in both languages.

Published package: [`@michengai/dsh-automation@0.1.15`](https://www.npmjs.com/package/@michengai/dsh-automation/v/0.1.15).

## 0.1.14 — 2026-08-23

- Added bilingual changelogs covering the five most recent releases.
- Linked the release history from both README editions and included it in the npm package.

Published package: [`@michengai/dsh-automation@0.1.14`](https://www.npmjs.com/package/@michengai/dsh-automation/v/0.1.14).
