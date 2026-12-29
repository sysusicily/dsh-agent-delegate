var __runInitializers = (this && this.__runInitializers) || function (thisArg, initializers, value) {
    var useValue = arguments.length > 2;
    for (var i = 0; i < initializers.length; i++) {
        value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
    }
    return useValue ? value : void 0;
};
var __esDecorate = (this && this.__esDecorate) || function (ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
    function accept(f) { if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected"); return f; }
    var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
    var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
    var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
    var _, done = false;
    for (var i = decorators.length - 1; i >= 0; i--) {
        var context = {};
        for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
        for (var p in contextIn.access) context.access[p] = contextIn.access[p];
        context.addInitializer = function (f) { if (done) throw new TypeError("Cannot add initializers after decoration has completed"); extraInitializers.push(accept(f || null)); };
        var result = (0, decorators[i])(kind === "accessor" ? { get: descriptor.get, set: descriptor.set } : descriptor[key], context);
        if (kind === "accessor") {
            if (result === void 0) continue;
            if (result === null || typeof result !== "object") throw new TypeError("Object expected");
            if (_ = accept(result.get)) descriptor.get = _;
            if (_ = accept(result.set)) descriptor.set = _;
            if (_ = accept(result.init)) initializers.unshift(_);
        }
        else if (_ = accept(result)) {
            if (kind === "field") initializers.unshift(_);
            else descriptor[key] = _;
        }
    }
    if (target) Object.defineProperty(target, contextIn.name, descriptor);
    done = true;
};
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import { getAgentModelSuggestions, normalizeConfiguredModel, } from '../shared/models.js';
import { BUILTIN_CUSTOM_AGENT_PRESETS, toCustomAgentConfig } from '../shared/presets.js';
import { AntigravityAdapter } from './adapters/antigravity.js';
import { isAuthErrorText } from './adapters/base.js';
import { ClaudeAdapter } from './adapters/claude.js';
import { CodexAdapter } from './adapters/codex.js';
import { CursorAdapter } from './adapters/cursor.js';
import { CustomCliAdapter } from './adapters/custom-cli.js';
import { DoubaoAdapter } from './adapters/doubao.js';
import { QwenAdapter } from './adapters/qwen.js';
import { WorkBuddyAdapter } from './adapters/workbuddy.js';
import { DefaultBridgeRuntime } from './bridge-runtime.js';
import { installDelegationContext } from './context.js';
import { installLocalAgentCli } from './installer.js';
import { LocalAgentManager } from './manager.js';
import { discoverLocalAgentModels, launchLocalAgentLogin, launchLocalAgentModelConfig } from './model-config.js';
import { LocalAgentProbeService } from './probe.js';
import { collectLocalAgentQuota } from './quota.js';
import { resolveProfileDirectory } from './profile.js';
import { createLocalAgentToolDefinition, registerLocalAgentTool } from './tool.js';
/**
 * Host Typert Remote service (`remote.agentDelegate`) for `@sysusicily/dsh-agent-delegate`.
 * Mounts all 7 specification RPC methods, registers `delegate_local_agent`, and installs
 * the explicit-only `agent/pre-step` routing hook.
 */
let AgentDelegateRemote = (() => {
    let _classSuper = TypertRemoteService;
    let _instanceExtraInitializers = [];
    let _probeLocalAgents_decorators;
    let _probeLocalAgent_decorators;
    let _testLocalAgent_decorators;
    let _discoverLocalAgentModels_decorators;
    let _launchLocalAgentModelConfig_decorators;
    let _launchLocalAgentLogin_decorators;
    let _installLocalAgent_decorators;
    let _installLocalAgentBridge_decorators;
    let _listLocalAgentRuns_decorators;
    let _compareLocalAgentRuns_decorators;
    let _pollLocalAgentEvents_decorators;
    let _resolveLocalAgentApproval_decorators;
    let _cancelLocalAgentRun_decorators;
    let _saveLocalAgentConfig_decorators;
    let _getLocalAgentConfig_decorators;
    let _extendLocalAgentTimeout_decorators;
    let _readLocalAgentRunLog_decorators;
    let _mergeLocalAgentWorktree_decorators;
    let _setSessionDelegationMeta_decorators;
    return class AgentDelegateRemote extends _classSuper {
        static {
            const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
            _probeLocalAgents_decorators = [Remote];
            _probeLocalAgent_decorators = [Remote];
            _testLocalAgent_decorators = [Remote];
            _discoverLocalAgentModels_decorators = [Remote];
            _launchLocalAgentModelConfig_decorators = [Remote];
            _launchLocalAgentLogin_decorators = [Remote];
            _installLocalAgent_decorators = [Remote];
            _installLocalAgentBridge_decorators = [Remote];
            _listLocalAgentRuns_decorators = [Remote];
            _compareLocalAgentRuns_decorators = [Remote];
            _pollLocalAgentEvents_decorators = [Remote];
            _resolveLocalAgentApproval_decorators = [Remote];
            _cancelLocalAgentRun_decorators = [Remote];
            _saveLocalAgentConfig_decorators = [Remote];
            _getLocalAgentConfig_decorators = [Remote];
            _extendLocalAgentTimeout_decorators = [Remote];
            _readLocalAgentRunLog_decorators = [Remote];
            _mergeLocalAgentWorktree_decorators = [Remote];
            _setSessionDelegationMeta_decorators = [Remote];
            __esDecorate(this, null, _probeLocalAgents_decorators, { kind: "method", name: "probeLocalAgents", static: false, private: false, access: { has: obj => "probeLocalAgents" in obj, get: obj => obj.probeLocalAgents }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _probeLocalAgent_decorators, { kind: "method", name: "probeLocalAgent", static: false, private: false, access: { has: obj => "probeLocalAgent" in obj, get: obj => obj.probeLocalAgent }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _testLocalAgent_decorators, { kind: "method", name: "testLocalAgent", static: false, private: false, access: { has: obj => "testLocalAgent" in obj, get: obj => obj.testLocalAgent }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _discoverLocalAgentModels_decorators, { kind: "method", name: "discoverLocalAgentModels", static: false, private: false, access: { has: obj => "discoverLocalAgentModels" in obj, get: obj => obj.discoverLocalAgentModels }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _launchLocalAgentModelConfig_decorators, { kind: "method", name: "launchLocalAgentModelConfig", static: false, private: false, access: { has: obj => "launchLocalAgentModelConfig" in obj, get: obj => obj.launchLocalAgentModelConfig }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _launchLocalAgentLogin_decorators, { kind: "method", name: "launchLocalAgentLogin", static: false, private: false, access: { has: obj => "launchLocalAgentLogin" in obj, get: obj => obj.launchLocalAgentLogin }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _installLocalAgent_decorators, { kind: "method", name: "installLocalAgent", static: false, private: false, access: { has: obj => "installLocalAgent" in obj, get: obj => obj.installLocalAgent }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _installLocalAgentBridge_decorators, { kind: "method", name: "installLocalAgentBridge", static: false, private: false, access: { has: obj => "installLocalAgentBridge" in obj, get: obj => obj.installLocalAgentBridge }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _listLocalAgentRuns_decorators, { kind: "method", name: "listLocalAgentRuns", static: false, private: false, access: { has: obj => "listLocalAgentRuns" in obj, get: obj => obj.listLocalAgentRuns }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _compareLocalAgentRuns_decorators, { kind: "method", name: "compareLocalAgentRuns", static: false, private: false, access: { has: obj => "compareLocalAgentRuns" in obj, get: obj => obj.compareLocalAgentRuns }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _pollLocalAgentEvents_decorators, { kind: "method", name: "pollLocalAgentEvents", static: false, private: false, access: { has: obj => "pollLocalAgentEvents" in obj, get: obj => obj.pollLocalAgentEvents }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _resolveLocalAgentApproval_decorators, { kind: "method", name: "resolveLocalAgentApproval", static: false, private: false, access: { has: obj => "resolveLocalAgentApproval" in obj, get: obj => obj.resolveLocalAgentApproval }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _cancelLocalAgentRun_decorators, { kind: "method", name: "cancelLocalAgentRun", static: false, private: false, access: { has: obj => "cancelLocalAgentRun" in obj, get: obj => obj.cancelLocalAgentRun }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _saveLocalAgentConfig_decorators, { kind: "method", name: "saveLocalAgentConfig", static: false, private: false, access: { has: obj => "saveLocalAgentConfig" in obj, get: obj => obj.saveLocalAgentConfig }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _getLocalAgentConfig_decorators, { kind: "method", name: "getLocalAgentConfig", static: false, private: false, access: { has: obj => "getLocalAgentConfig" in obj, get: obj => obj.getLocalAgentConfig }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _extendLocalAgentTimeout_decorators, { kind: "method", name: "extendLocalAgentTimeout", static: false, private: false, access: { has: obj => "extendLocalAgentTimeout" in obj, get: obj => obj.extendLocalAgentTimeout }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _readLocalAgentRunLog_decorators, { kind: "method", name: "readLocalAgentRunLog", static: false, private: false, access: { has: obj => "readLocalAgentRunLog" in obj, get: obj => obj.readLocalAgentRunLog }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _mergeLocalAgentWorktree_decorators, { kind: "method", name: "mergeLocalAgentWorktree", static: false, private: false, access: { has: obj => "mergeLocalAgentWorktree" in obj, get: obj => obj.mergeLocalAgentWorktree }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _setSessionDelegationMeta_decorators, { kind: "method", name: "setSessionDelegationMeta", static: false, private: false, access: { has: obj => "setSessionDelegationMeta" in obj, get: obj => obj.setSessionDelegationMeta }, metadata: _metadata }, null, _instanceExtraInitializers);
            if (_metadata) Object.defineProperty(this, Symbol.metadata, { enumerable: true, configurable: true, writable: true, value: _metadata });
        }
        manager = __runInitializers(this, _instanceExtraInitializers);
        bridgeRuntime;
        probeService;
        sessionMeta = new Map();
        cleanups = [];
        installOptions;
        constructor(ctx, config) {
            super(ctx, 'agentDelegate');
            this.installOptions = config?.installOptions;
            const profileDir = config?.profileDir ?? resolveProfileDirectory(ctx);
            this.bridgeRuntime = config?.bridgeRuntime ?? new DefaultBridgeRuntime({ profileDir });
            this.probeService = new LocalAgentProbeService({ timeoutMs: config?.probeTimeoutMs });
            const adapterMap = new Map();
            const initialAdapters = config?.adapters ?? [
                new WorkBuddyAdapter(),
                new ClaudeAdapter({ bridgeRuntime: this.bridgeRuntime }),
                new CodexAdapter({ bridgeRuntime: this.bridgeRuntime }),
                new CursorAdapter(),
                new AntigravityAdapter(),
                new QwenAdapter(),
                new DoubaoAdapter(),
                ...BUILTIN_CUSTOM_AGENT_PRESETS.map(preset => new CustomCliAdapter(toCustomAgentConfig(preset), { builtin: true })),
            ];
            for (const adapter of initialAdapters) {
                adapterMap.set(adapter.id, adapter);
            }
            this.manager = new LocalAgentManager({
                profileDir,
                adapters: adapterMap,
                approvalTimeoutMs: config?.approvalTimeoutMs,
                onRunFinished: (result) => {
                    if (result.status === 'completed') {
                        const cached = this.probeService.getCached()?.agents.find(a => a.id === result.agent);
                        if (cached && (cached.state === 'needs-auth' || cached.state === 'unavailable')) {
                            this.probeService.markAgentHealth(result.agent, 'ready');
                        }
                        return;
                    }
                    if (result.status === 'failed') {
                        if (result.errorCode === 'AUTH_REQUIRED' || isAuthErrorText(result.error)) {
                            this.probeService.markAgentHealth(result.agent, 'needs-auth', result.error);
                        }
                        else if (result.errorCode === 'SPAWN_FAILED') {
                            this.probeService.markAgentHealth(result.agent, 'unavailable', result.error);
                        }
                    }
                },
            });
            // Sync any persisted custom agents from settings
            this.syncCustomAdapters(this.manager.getSettings());
            // Register `delegate_local_agent` host tool (immediately if available, or lazily once `tools` injects)
            const toolDef = createLocalAgentToolDefinition(this.manager);
            const unregisterTool = registerLocalAgentTool(ctx, toolDef);
            if (unregisterTool) {
                this.cleanups.push(unregisterTool);
            }
            else if (typeof ctx.inject === 'function') {
                let registered = false;
                ctx.inject(['tools'], (toolsCtx) => {
                    if (registered)
                        return;
                    const unreg = registerLocalAgentTool(toolsCtx, toolDef);
                    if (unreg) {
                        registered = true;
                        this.cleanups.push(unreg);
                    }
                });
            }
            // Install explicit-only `agent/pre-step` routing hook
            const unregisterPreStep = installDelegationContext(ctx, {
                getKnownAgentIds: () => new Set(this.manager.listAdapters().map(a => a.id)),
                getSessionMeta: (sessionId) => this.sessionMeta.get(sessionId),
            });
            if (unregisterPreStep)
                this.cleanups.push(unregisterPreStep);
            // Ensure all active child process trees are cleaned up on plugin dispose
            if (typeof ctx.on === 'function') {
                ;
                ctx.on('dispose', () => {
                    this.dispose();
                });
            }
        }
        syncCustomAdapters(settings) {
            const desiredIds = new Set();
            for (const cfg of settings.customAgents) {
                const bareId = cfg.id.startsWith('custom:') ? cfg.id.slice('custom:'.length) : cfg.id;
                // Skip legacy saved preset entries when the same agent is already registered as a built-in
                if (this.manager.getAdapter(bareId)) {
                    continue;
                }
                const adapter = new CustomCliAdapter(cfg);
                desiredIds.add(adapter.id);
                this.manager.registerAdapter(adapter);
            }
            for (const existing of this.manager.listAdapters()) {
                if (existing.id.startsWith('custom:') && !desiredIds.has(existing.id)) {
                    this.manager.unregisterAdapter(existing.id);
                }
            }
        }
        dispose() {
            this.manager.disposeAll();
            for (const fn of this.cleanups.splice(0)) {
                try {
                    fn();
                }
                catch {
                    // Ignore cleanup errors during dispose
                }
            }
        }
        async enrichProbeStatus(status, forceQuota = false) {
            const settings = this.manager.getSettings();
            const configuredModel = normalizeConfiguredModel(settings.agentModels?.[status.id]);
            const availableModels = getAgentModelSuggestions(status.id, settings.agentModelPresets?.[status.id], status.defaultModel, configuredModel);
            const quota = status.quota ?? await collectLocalAgentQuota(status, this.manager.listRuns(), { force: forceQuota });
            return {
                ...status,
                configuredModel,
                availableModels,
                quota,
            };
        }
        getLiveTestOptions(agentId) {
            const settings = this.manager.getSettings();
            const customCfg = agentId.startsWith('custom:')
                ? settings.customAgents.find(c => {
                    const fullId = c.id.startsWith('custom:') ? c.id : `custom:${c.id}`;
                    return fullId === agentId;
                })
                : undefined;
            return {
                model: normalizeConfiguredModel(settings.agentModels?.[agentId]),
                envPrefixes: customCfg?.envPrefixes ?? [],
            };
        }
        async probeLocalAgents(force) {
            const forceFlag = force ?? false;
            const report = await this.probeService.probeAll(this.manager.listAdapters(), forceFlag, (id) => this.getLiveTestOptions(id));
            const agents = await Promise.all(report.agents.map(a => this.enrichProbeStatus(a, forceFlag)));
            return {
                ...report,
                agents,
            };
        }
        async probeLocalAgent(agentId) {
            const adapter = this.manager.getAdapter(agentId);
            if (!adapter) {
                return {
                    id: agentId,
                    displayName: agentId,
                    state: 'unavailable',
                    bridgeTier: 'native-fallback',
                    capabilities: { streaming: false, resume: false, approvalBridge: false, readonlySandbox: false },
                    diagnostic: `Unknown local agent: ${agentId}`,
                    probedAt: new Date().toISOString(),
                    latencyMs: 0,
                };
            }
            const status = await this.probeService.probeSingleAndUpdateCache(adapter, this.getLiveTestOptions(agentId));
            return this.enrichProbeStatus(status, true);
        }
        async testLocalAgent(agentId) {
            const adapter = this.manager.getAdapter(agentId);
            if (!adapter) {
                return {
                    id: agentId,
                    displayName: agentId,
                    state: 'unavailable',
                    bridgeTier: 'native-fallback',
                    capabilities: { streaming: false, resume: false, approvalBridge: false, readonlySandbox: false },
                    diagnostic: `Unknown local agent: ${agentId}`,
                    probedAt: new Date().toISOString(),
                    latencyMs: 0,
                };
            }
            const status = await this.probeService.testSingleAndUpdateCache(adapter, this.getLiveTestOptions(agentId));
            return this.enrichProbeStatus(status, true);
        }
        async discoverLocalAgentModels(agentId) {
            return discoverLocalAgentModels(agentId);
        }
        async launchLocalAgentModelConfig(agentId, target) {
            return launchLocalAgentModelConfig(agentId, target ?? 'terminal');
        }
        async launchLocalAgentLogin(agentId) {
            return launchLocalAgentLogin(agentId);
        }
        async installLocalAgent(agentId) {
            const customCfg = this.manager.getSettings().customAgents.find(c => c.id === agentId || `custom:${c.id}` === agentId);
            return installLocalAgentCli(agentId, {
                ...this.installOptions,
                installHint: customCfg?.installHint,
            });
        }
        async installLocalAgentBridge(agentId) {
            const t0 = Date.now();
            const resolution = await this.bridgeRuntime.install(agentId);
            const ok = resolution.tier === 'bundled-acp' || resolution.tier === 'managed-acp';
            return {
                agentId,
                ok,
                resolution,
                error: ok ? undefined : resolution.reason,
                durationMs: Date.now() - t0,
            };
        }
        async listLocalAgentRuns(sessionId) {
            return this.manager.listRuns(sessionId || undefined);
        }
        async compareLocalAgentRuns(runIds, sessionId) {
            return this.manager.compareRuns(runIds, sessionId || undefined);
        }
        async pollLocalAgentEvents(runId, afterSeq) {
            return this.manager.pollEvents(runId, afterSeq ?? 0);
        }
        async resolveLocalAgentApproval(runId, approvalId, decision) {
            const normalized = typeof decision === 'string' ? { decision } : decision;
            return this.manager.resolveApproval(runId, approvalId, normalized);
        }
        async cancelLocalAgentRun(runId) {
            return this.manager.cancelRun(runId);
        }
        async saveLocalAgentConfig(config) {
            const saved = this.manager.saveSettings(config);
            this.syncCustomAdapters(saved);
            return saved;
        }
        async getLocalAgentConfig() {
            return this.manager.getSettings();
        }
        async extendLocalAgentTimeout(runId, extraSeconds) {
            return this.manager.extendTimeout(runId, extraSeconds ?? 300);
        }
        async readLocalAgentRunLog(runId) {
            return this.manager.readRunRawLog(runId);
        }
        async mergeLocalAgentWorktree(runId) {
            return this.manager.mergeWorktree(runId);
        }
        async setSessionDelegationMeta(sessionId, meta) {
            if (!sessionId)
                return { ok: false };
            if (!meta.lockedAgent && !meta.cwd && !meta.permissionMode && meta.resumeSession === undefined && !meta.model) {
                this.sessionMeta.delete(sessionId);
            }
            else {
                this.sessionMeta.set(sessionId, meta);
            }
            return { ok: true };
        }
    };
})();
export { AgentDelegateRemote };
//# sourceMappingURL=remote.js.map