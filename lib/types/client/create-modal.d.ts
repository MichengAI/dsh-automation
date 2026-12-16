import type { ModelTranslate, ResolveText, Translate } from './contracts.js';
import type { AgentPresetOption, LocalizedText, ModelCatalogFailure, ModelOption, PermissionOption } from './protocol.js';
import { type PermissionTranslate } from './permissions.js';
import { type PresetTranslate } from './agent-presets.js';
import { type AutomationFormState } from './helpers.js';
/** 按当前语言解析宿主模型 badge 文案，缺少宿主 resolveText 时按 locale 回退到 en。 */
export declare function resolveBadgeText(text: LocalizedText, resolveText?: ResolveText, locale?: string): string;
/** 按宿主下发的 model.badge 动态渲染模型名称与标签，缺失或空文本时仅返回纯文本标签。 */
export declare function renderModelOptionLabel(item: ModelOption, resolveText?: ResolveText): React.ReactNode;
export declare function CreateModal({ t, permissionT, modelT, resolveText, busy, workspaces, models, modelFailures, defaultModel, skills, permissions, defaultPermission, agentPresets, defaultAgentPreset, agentPresetsLoaded, presetT, draft, editing, onClose, onSubmit, onAddWorkspace, }: {
    readonly t: Translate;
    readonly permissionT: PermissionTranslate;
    readonly modelT: ModelTranslate;
    readonly resolveText?: ResolveText | undefined;
    readonly busy: boolean;
    readonly workspaces: readonly {
        id: string;
        title: string;
        path: string;
    }[];
    readonly models: readonly ModelOption[];
    readonly modelFailures: readonly ModelCatalogFailure[];
    readonly defaultModel: ModelOption | null;
    readonly skills: readonly {
        id: string;
        name: string;
    }[];
    readonly permissions: readonly PermissionOption[];
    readonly defaultPermission: string;
    readonly agentPresets: readonly AgentPresetOption[];
    readonly defaultAgentPreset: string;
    readonly agentPresetsLoaded?: boolean;
    readonly presetT?: PresetTranslate | undefined;
    readonly draft?: Partial<AutomationFormState>;
    readonly editing?: boolean;
    readonly onClose: () => void;
    readonly onSubmit: (form: AutomationFormState) => Promise<void>;
    readonly onAddWorkspace?: () => Promise<string | undefined>;
}): JSX.Element;
