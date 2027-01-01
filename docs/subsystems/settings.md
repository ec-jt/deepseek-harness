# Plugin Configuration Forms

English | [中文](settings.zh.md)

The [settings service](../../packages/settings/settings/README.md) projects volatile Config fields from active profile entries. The [configuration editor](../../packages/boot/config-editor/README.md) persists edits through Cordis patches. Business consumers read `.get()` on their own Config references.

## Identity and values

A form namespace is the local id of a uniquely addressed entry in the active profile. Multiple plugin instances have separate forms when their entry ids differ. Ordinary fields are excluded. Descriptors carry resolved values, inherited values, explicit profile overrides, and an optimistic revision.

## Edits

`update` merges submitted fields. `replace` resets live fields to inherited configuration before applying submitted fields. `mutate` addresses individual paths, preserving secrets absent from a client response. Every write validates the complete Config and refuses stale revisions before persistence.

`settings/document-updated` invalidates form descriptors after Loader configuration changes. It is a UI notification; consumers use `loader/volatile-update` only when they need to refresh registration facts.

## Model catalog

`models/catalog` returns a `ModelCatalog` for the current Host generation, independent of any Session or Session projection. It lists the deployment default, routable provider IDs, models grouped by provider, and per-provider lookup failures.

When `ctx.auxiliaryModel` is available, `auxiliarySlots` lists active auxiliary tasks and is empty if none are registered. The Host omits this field when the service is absent. The Host previews Automatic from the same listings in `auxiliaryAutomatic`. A fixed pair identifies the preferred route, `primary` follows the current Session’s model, and `null` means a required provider lookup failed. The preview starts no extra discovery.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxclaudesubscriptioncontroller--claudesubscriptioncontroller"></a>

### `ctx.claudeSubscriptionController` — `ClaudeSubscriptionController`

Subscription actions for the local Claude Code profile in Settings → Models.

```ts cordis-catalog
/**
 * Check the local Claude Code profile without starting a sign-in flow.
 *
 * @returns Redacted account status and whether browser authorization is pending.
 */
@Remote async status(): Promise<ClaudeSubscriptionState>

/**
 * Start browser sign-in through Claude Code and wait for approval.
 *
 * @returns Verified status after the user approves the official browser flow.
 */
@Remote async signIn(): Promise<ClaudeSubscriptionState>

/**
 * Stop a pending sign-in and wait for the Claude Code process to exit.
 *
 * @returns Current status after the login process has stopped.
 */
@Remote async cancel(): Promise<ClaudeSubscriptionState>

/**
 * Sign out of the Claude Code profile used by Harness.
 *
 * @returns Verified status after the user explicitly disconnects this profile.
 */
@Remote async signOut(): Promise<ClaudeSubscriptionState>
```

Source: [`packages/api/settings-controller/src/claude-subscription.ts`](../../packages/api/settings-controller/src/claude-subscription.ts)

<a id="ctxmodelcontroller--modelcontroller"></a>

### `ctx.modelController` — `ModelController`

Global model selection API over the LLM registry and the configured Agent default.

```ts cordis-catalog
/**
 * Make the default an account model after login when no provider API key is configured.
 * A saved default naming a listed account model is retained with its reasoning effort.
 * @returns after saving the first available model or retaining the existing default.
 */
@Remote async initializeDefaultModel(): Promise<void>

/**
 * Describe every currently routable model for Host-generation selectors.
 * @returns the deployment default, routable provider IDs, models and failures by provider,
 * and active auxiliary tasks when the auxiliary model service is available.
 */
@Remote catalog(): Promise<ModelCatalog>
```

Source: [`packages/api/settings-controller/src/models.ts`](../../packages/api/settings-controller/src/models.ts)

<a id="ctxproviderconnectionscontroller--providerconnectionscontroller"></a>

### `ctx.providerConnectionsController` — `ProviderConnectionsController`

Host service backing the generated `ctx.remote.providerConnections` namespace. It reads only credential metadata for status, drives the registered ChatGPT authorization flows for sign-in, and removes a record for sign-out. Every notice it forwards is secret-free.

```ts cordis-catalog
/**
 * Read the saved sign-in status of the ChatGPT connections and whether an
 * attempt is running. Credential metadata only: no secret value crosses this call.
 * @returns the saved and live connection state.
 */
@Remote async status(): Promise<ProviderConnectionStatus>

/**
 * Start a device sign-in for one ChatGPT route when it is not already connected.
 * The watch stream carries its progress.
 * @param route - the connection to sign in.
 * @returns the current connection status.
 * @throws RemoteError when no flow claims the route, a sign-in is already running, or it is already connected.
 */
@Remote async begin(route: CodexAccount): Promise<ProviderConnectionStatus>

/**
 * Withdraw only the attempt started here. Leave saved sign-ins untouched.
 * @returns the status after cancellation.
 */
@Remote async cancel(): Promise<ProviderConnectionStatus>

/**
 * Remove one saved ChatGPT sign-in while preserving the other slot and route
 * settings. Confirmed removal is re-reading {@link status}. Only the ChatGPT
 * OAuth grant record is removed; an Anthropic API-key credential is never
 * touched by this controller.
 * @param route - route named in the confirmation dialog.
 * @returns the status after removal.
 */
@Remote async signOut(route: CodexAccount): Promise<ProviderConnectionStatus>

/**
 * Set or clear the user-set custom label for one ChatGPT account, stored on its
 * pi-ai profile so it survives sign-out, restarts, and token refreshes. An empty
 * or whitespace-only label clears the override.
 * @param route - the route to label.
 * @param label - the custom label; empty clears it.
 * @returns the status after the change.
 * @throws RemoteError when the label is too long, no settings provider is mounted, or the write is refused.
 */
@Remote async setLabel(route: CodexAccount, label: string): Promise<ProviderConnectionStatus>

/**
 * Stream the connection view: the current state first, then every change. Each
 * subscriber owns its own signal; disposal also ends the stream.
 * @param signal - the Client's observation lifetime.
 * @returns the current view, then each changed view until the signal or host ends it.
 */
@Remote({ mode: 'stream' }) async *watch(signal: AbortSignal): AsyncIterable<ProviderConnectionView>
```

Source: [`packages/api/settings-controller/src/provider-connections.ts`](../../packages/api/settings-controller/src/provider-connections.ts)

<a id="ctxsettings--settingsforms"></a>

### `ctx.settings` — `SettingsForms`

Project Config schemas into forms and own optional instance-level UI policy.

```ts cordis-catalog
/** Register the calling plugin instance's page policy without changing its Config.
 * @param presentation Automatic-page policy for this instance; `auto` defaults to true.
 * @param owner Plugin instance the policy belongs to; defaults to the calling fiber.
 * @returns Disposer; register it with the calling plugin's effects.
 * @throws If this instance already has a registered policy.
 */
configure(presentation: { auto?: boolean }, owner: Fiber = this.ctx.fiber): () => void

/** Locate the profile patch for native editing.
 * @returns The existing profile patch path.
 */
prepareDocument(): Promise<string>

/** Read active plugin schemas and their live values.
 * @param options Redaction required for remote callers.
 * @returns Forms keyed by unique profile entry ids.
 */
describe(options?: SettingsDescribeOptions): SettingsDescriptor[]

/** Merge editable fields into an entry's config.
 * @param ns Profile entry id.
 * @param patch Fields to merge.
 * @param expectedRevision Revision returned by describe.
 */
async update(ns: string, patch: object, expectedRevision?: number): Promise<void>

/** Reset all live fields, then set the supplied fields; ordinary config is preserved.
 * @param ns Profile entry id.
 * @param section Complete form values.
 * @param expectedRevision Revision returned by describe.
 */
async replace(ns: string, section: object, expectedRevision?: number): Promise<void>

/** Apply field edits without restating redacted secrets; unsetting an array index removes its element.
 * @param ns Profile entry id.
 * @param ops Ordered form edits.
 * @param expectedRevision Revision returned by describe.
 */
async mutate(ns: string, ops: readonly SettingsPathOp[], expectedRevision?: number): Promise<void>
```

Source: [`packages/settings/settings/src/index.ts`](../../packages/settings/settings/src/index.ts)

<a id="ctxsettingscontroller--settingscontroller"></a>

### `ctx.settingsController` — `SettingsController`

Host service backing the generated `ctx.remote.settings` namespace. Every remote read uses `redactSecrets: true`, so a `role('secret')` field cannot ride a response. Writes expose the settings service's merge, replacement, and path-addressed operations, and classify every provider refusal as `settings/conflict` or `settings/rejected` with the service's message.

```ts cordis-catalog
/**
 * Describe every registered namespace for a configuration page: redacted
 * layered values plus the serialized schema the page renders its form from.
 * @returns provider writability, local-document presence, and one view per namespace.
 * @throws RemoteError when no settings provider is mounted.
 */
@Remote describe(): SettingsDescribeValue

/**
 * Merge a patch into one namespace's stored user section.
 * @param ns - namespace key to write.
 * @param patch - fields to merge into the user section.
 * @param expectedRevision - revision the caller read; `undefined` writes unconditionally.
 * @returns the namespace's redacted view after the write.
 * @throws RemoteError when the request is invalid, no provider is mounted, or the provider refuses the write.
 */
@Remote update( ns: string, patch: Record<string, JsonValue>, expectedRevision: number | undefined, ): Promise<SettingsNamespaceView>

/**
 * Replace one namespace's stored user section wholesale.
 * @param ns - namespace key to write.
 * @param section - complete replacement user section.
 * @param expectedRevision - revision the caller read; `undefined` writes unconditionally.
 * @returns the namespace's redacted view after the write.
 * @throws RemoteError when the request is invalid, no provider is mounted, or the provider refuses the write.
 */
@Remote replace( ns: string, section: Record<string, JsonValue>, expectedRevision: number | undefined, ): Promise<SettingsNamespaceView>

/**
 * Apply path-addressed edits to one namespace's user section, resolved against
 * the section as stored rather than against whatever the caller last read,
 * then answer with that namespace's new redacted view.
 * @param ns - namespace key to write.
 * @param ops - the edits to apply, in order.
 * @param expectedRevision - revision the caller read; `undefined` writes unconditionally.
 * @returns the namespace's redacted view after the write.
 * @throws RemoteError when the request is invalid, no provider is mounted, or the provider refuses the write.
 */
@Remote async mutate( ns: string, ops: SettingsPathOpView[], expectedRevision: number | undefined, ): Promise<SettingsNamespaceView>

/**
 * Materialize the provider-owned settings document and open it in a native text editor.
 * @param signal - caller lifetime; abort terminates preparation or the native command.
 * @returns confirmation after the native opener accepts the document.
 * @throws RemoteError when no document exists, preparation fails, or opening fails.
 */
@Remote async openSettingsDocument(signal: AbortSignal): Promise<SettingsDocumentOpenValue>
```

Source: [`packages/api/settings-controller/src/index.ts`](../../packages/api/settings-controller/src/index.ts)

<a id="settings-events"></a>

### `settings/*` events

<a id="settingsdocument-updated--emit"></a>

#### `settings/document-updated` — emit

One profile entry's form values, availability, or page policy changed. Form clients re-read its schema, resolved values, and revision.

```ts cordis-catalog
/**
 * One profile entry's form values, availability, or page policy changed.
 * Form clients re-read its schema, resolved values, and revision.
 * @param ns Profile entry id.
 * @param revision The entry's new revision.
 * @mode emit
 */
'settings/document-updated'(ns: SettingsNamespace, revision: number): void
```

Source: [`packages/settings/settings/src/types.ts`](../../packages/settings/settings/src/types.ts)
<!-- END GENERATED cordis-surface -->
