/**
 * Browser-safe failure vocabulary and model catalog values of the configuration
 * surfaces this package serves. The redacted views live with their seam in
 * `@deepseek-ai/dsh-settings/types`, whose Cordis event declarations already
 * register that file for the Client compilation face.
 *
 * @module @deepseek-ai/dsh-api-settings-controller/types
 */

import type { AuxiliarySlotDescriptor } from '@deepseek-ai/dsh-auxiliary-model/types'
import type { LlmModelBadge } from '@deepseek-ai/dsh-llm/types'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /**
     * Every seam refusal that is not a stale write: an unregistered or malformed
     * namespace, a read-only provider, schema validation, storage.
     */
    'settings/rejected': { readonly ns: string }
    /**
     * The stored revision moved after the caller read it. Its own outcome rather
     * than an invalid request: the caller must re-read and re-apply.
     */
    'settings/conflict': { readonly ns: string; readonly expected: number; readonly actual: number }
    /**
     * The provider refused a valid credential write, for example because the
     * stored document no longer parses. The details name only the reference,
     * never the value.
     */
    'credential/rejected': { readonly ref: string }
    /** Default-model initialization cannot inspect configured provider API keys. */
    'models/provider-credentials-unavailable': Record<string, never>
    /** The account provider lists no model to save as the default. */
    'models/provider-models-unavailable': { readonly provider: string }
    /** No authorization flow claims the ChatGPT subscription credential record. */
    'provider-connection/no-flow': Record<string, never>
    /** A ChatGPT sign-in is already running for the credential record. */
    'provider-connection/already-in-flight': Record<string, never>
    'provider-connection/invalid-account': Record<string, never>
    'provider-connection/already-connected': Record<string, never>
    /** A custom account label exceeded the accepted length. */
    'provider-connection/invalid-label': { readonly length: number }
    /** The official Claude Code CLI could not be resolved or reached on this machine. */
    'claude-subscription/unavailable': Record<string, never>
    /** A Claude subscription sign-in is already in flight for this profile. */
    'claude-subscription/already-in-flight': Record<string, never>
    /** The user withdrew the in-flight Claude subscription sign-in. */
    'claude-subscription/cancelled': Record<string, never>
    /** The official sign-in did not reach a connected state within the approval window. */
    'claude-subscription/timeout': Record<string, never>
  }
}

/**
 * A secret-free progress report from a running ChatGPT sign-in. The device code
 * is a short-lived value the human types into the provider's own verification
 * page, not a credential secret; the access and refresh tokens never appear.
 */
export interface ProviderConnectionNotice {
  /** What is happening, or what the human must do next. */
  readonly message: string
  /** A page the human must open to continue. */
  readonly url?: string
  /** A short code the human must enter on that page. */
  readonly code?: string
}

/** How the most recent ChatGPT sign-in attempt ended. */
export type ProviderConnectionOutcome = 'authorized' | 'cancelled' | 'failed'

/**
 * A stable, secret-free reason a sign-in attempt failed, for the client to
 * localize. `not-committed` means the flow finished without saving the account.
 */
export type ProviderConnectionFailure = 'not-committed' | 'failed'

/** The two isolated, selectable ChatGPT routes. */
export type CodexAccount = 'openai-codex' | 'openai-codex-2'

/**
 * The secret-free display identity of one signed-in ChatGPT account. It carries
 * only what the connection card names the account by — never an access or refresh
 * token, which stays server-side in the credential record.
 */
export interface CodexAccountIdentity {
  /** The account's email, when the stored credential carries one. */
  readonly email?: string
  /** The account id, when the stored credential carries one. */
  readonly accountId?: string
  /** The user-set custom label, when one is set; it overrides the email on screen. */
  readonly label?: string
}

/** The saved sign-in status of the ChatGPT subscription connections. */
export interface ProviderConnectionStatus {
  /** Whether the original ChatGPT login is stored. */
  readonly configured: boolean
  /** True while an independent second ChatGPT login is stored. */
  readonly secondaryConfigured?: boolean
  /** Whether a sign-in attempt is running now. */
  readonly inFlight: boolean
  /**
   * The secret-free display identity of each signed-in ChatGPT account, keyed by
   * route. Present for a configured account whose credential or label carries
   * something to show; absent for an account with neither.
   */
  readonly identities?: Readonly<Partial<Record<CodexAccount, CodexAccountIdentity>>>
}

/** The live view a watch stream publishes for the connection. */
export interface ProviderConnectionView extends ProviderConnectionStatus {
  /** The latest secret-free notice from the running attempt; absent when none or settled. */
  readonly notice?: ProviderConnectionNotice
  /** How the most recent attempt ended; absent until one has settled. */
  readonly outcome?: ProviderConnectionOutcome
  /** Why the most recent attempt failed; present with outcome `failed`. */
  readonly failure?: ProviderConnectionFailure
}

/** Confirmation that the settings document was handed to the native editor. */
export interface SettingsDocumentOpenValue {
  readonly opened: true
}

/** One adapter-owned reasoning effort for an exact model route. */
export interface ModelReasoningEffort {
  readonly id: string
  readonly name: string
  readonly description?: string
}

/** Selectable reasoning metadata for one exact model route. */
export interface ModelReasoning {
  readonly efforts: readonly ModelReasoningEffort[]
  readonly defaultEffort?: string
}

/** One model displayed inside its provider group. */
export interface ModelCatalogModel {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly reasoning?: ModelReasoning
  /** Provider-authored label shown beside the name; display data only. */
  readonly badge?: LlmModelBadge
}

/** One provider and its successfully loaded model catalog. */
export interface ModelProviderGroup {
  readonly id: string
  readonly name: string
  readonly models: readonly ModelCatalogModel[]
}

/** One provider whose model catalog lookup failed. */
export interface ModelCatalogFailure {
  readonly id: string
  readonly name: string
  readonly message: string
}

/** Exact model route saved as the deployment default. */
export interface ModelCatalogSelection {
  readonly provider: string
  readonly model: string
  readonly reasoningEffort?: string
}

/** Host-generation model catalog and the default used by unconfigured Sessions. */
export interface ModelCatalog {
  readonly default: ModelCatalogSelection
  /** Tasks that offer model selection in this profile. Absent without the auxiliary service. */
  readonly auxiliarySlots?: readonly AuxiliarySlotDescriptor[]
  /** Automatic selection for these listings, 'primary' for fallback, or null when discovery failed. */
  readonly auxiliaryAutomatic?: ModelCatalogSelection | 'primary' | null
  /** Provider routes with at least one currently available catalog model. */
  readonly routableProviders: readonly string[]
  readonly groups: readonly ModelProviderGroup[]
  readonly failures: readonly ModelCatalogFailure[]
}

/**
 * Redacted official Claude Code subscription state for Settings → Models.
 * `connected` means the official CLI reports an active subscription login;
 * `signed-out` means no active login; `unavailable` means the official CLI
 * could not be reached. Never carries tokens, URLs, codes, or raw output.
 */
export interface ClaudeSubscriptionState {
  readonly state: 'connected' | 'signed-out' | 'unavailable'
  /** Whether a sign-in attempt is currently in flight (waiting on browser approval). */
  readonly inFlight: boolean
}
