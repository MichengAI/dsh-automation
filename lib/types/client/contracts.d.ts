import type { ComponentType, ReactNode } from 'react';
import type { ConfigForms } from '@deepseek-ai/dsh-client-ui-settings/client';
import type { AutomationLocaleKey } from './locales.js';
import type { LocalizedText } from './protocol.js';
import type { AutomationRuntime } from './runtime.js';
import type { PermissionTranslate } from './permissions.js';
import type { PresetTranslate } from './agent-presets.js';
import type { SessionListState, WorkspaceListState } from './schedule-rail-model.js';
export type Translate = (key: AutomationLocaleKey, params?: Record<string, unknown>) => string;
export type ModelTranslate = (key: string, params?: Record<string, unknown>) => string;
export type ResolveText = (text: LocalizedText) => string;
export type SessionSelector = <Selected>(select: (state: SessionListState) => Selected, equals?: (left: Selected, right: Selected) => boolean) => Selected;
export type WorkspaceSelector = <Selected>(select: (state: WorkspaceListState) => Selected, equals?: (left: Selected, right: Selected) => boolean) => Selected;
export interface AutomationViewProps {
    readonly t: Translate;
    readonly permissionT: PermissionTranslate;
    readonly modelT: ModelTranslate;
    readonly resolveText?: ResolveText | undefined;
    readonly presetT?: PresetTranslate | undefined;
    readonly runtime: AutomationRuntime;
    readonly closeSettings?: () => void;
    readonly addWorkspace?: () => Promise<string | undefined>;
}
export interface ClientRpc {
    call(channel: string, endpoint: string, payload: unknown, signal?: AbortSignal): Promise<unknown>;
}
export interface SlotRegisterOptions {
    readonly name: string;
    readonly id?: string;
    readonly key?: string;
    readonly order?: number;
    readonly locale?: string;
    readonly label?: () => string;
    readonly icon?: string;
    readonly priority?: number;
    readonly children?: Record<string, {
        readonly kind: string;
        readonly scope: string;
    }>;
    readonly inject?: () => Record<string, unknown>;
}
export interface ClientContext {
    effect(factory: () => void | (() => void), label?: string): void;
    get?(name: string): unknown;
    inject?(dependencies: readonly string[], callback: (scoped: Record<string, unknown>) => (() => void) | void): unknown;
    on?(event: string, listener: (...args: unknown[]) => void): () => void;
    reflect?: {
        get?(name: string): unknown;
    };
    configForms?: ConfigForms;
    connection: {
        readonly rpc: ClientRpc;
    };
    sessions?: {
        refresh?: () => Promise<void>;
        list?: {
            getSnapshot(): {
                ids?: readonly string[];
                byId?: Record<string, unknown>;
            };
        };
    };
    uiWorkspace?: {
        openSession(id: string): void;
    };
    locale: {
        register(namespace: string, dictionaries: {
            readonly zh: Record<string, string>;
            readonly en: Record<string, string>;
            readonly ja?: Record<string, string>;
            readonly es?: Record<string, string>;
            readonly fr?: Record<string, string>;
            readonly de?: Record<string, string>;
            readonly ru?: Record<string, string>;
            readonly pt?: Record<string, string>;
        }): () => void;
        bind(namespace: string): (key: string, params?: Record<string, unknown>) => string;
        resolveText?(text: LocalizedText): string;
        getLocale?(): {
            readonly active: string;
        };
        getSnapshot?(): {
            readonly active: string;
        };
    };
    slots: {
        inject(name: string, register: () => void | (() => void)): void;
        register(options: SlotRegisterOptions, component: ComponentType<any>): () => void;
        entries?(name: string): readonly unknown[];
        entriesOfSlot?(name: string): readonly unknown[];
        subscribe?(name: string, listener: () => void): () => void;
    };
}
export interface NativeSwitcherProps {
    readonly wide?: boolean;
    readonly openSession?: (sessionId: string) => void;
    readonly open?: (sessionId: string) => void;
    readonly useSessions?: SessionSelector;
    readonly useWorkspaces?: WorkspaceSelector;
    readonly renderSlot?: (name: string, props?: Record<string, unknown>, opts?: {
        readonly hookContext?: unknown;
    }) => ReactNode;
}
