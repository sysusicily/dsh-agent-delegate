import { createElement, useEffect, useState } from 'react';
import { DelegateBar } from './DelegateBar.js';
import { DelegationRunCard } from './DelegationRunCard.js';
import { DiffDrawer } from './DiffDrawer.js';
import { createTranslator } from './i18n.js';
import { DelegateIcon } from './Icon.js';
import { LocalAgentsPage } from './LocalAgentsPage.js';
import { en, NS, zh } from './locales.js';
import { applyUaepEvents, toDelegationMirrorRow, useDelegationRun } from './mirror.js';
import { agentDelegateRemote } from './remote.js';
import './slots.js';
export const PANEL_ID = 'dsh-agent-delegate';
export const inject = ['slots', 'locale', 'remote'];
async function unwrap(pending) {
    const result = await pending;
    if (result.ok !== true) {
        throw new Error(`dsh-agent-delegate remote failed: ${result.error.message}`);
    }
    return result.value;
}
function ComposerDelegateSeat(props) {
    const [agents, setAgents] = useState([]);
    const [lockedAgent, setLockedAgent] = useState(null);
    const [cwd, setCwd] = useState('');
    const [permissionMode, setPermissionMode] = useState('approve');
    const [resumeSession, setResumeSession] = useState(true);
    useEffect(() => {
        void props.api.probeLocalAgents(false).then(r => setAgents(r.agents)).catch(() => { });
        void props.api.getLocalAgentConfig().then(c => setPermissionMode(c.defaultPermissionMode)).catch(() => { });
    }, [props.api]);
    const syncMeta = (next) => {
        if (!props.sessionId)
            return;
        void props.api.setSessionDelegationMeta(props.sessionId, {
            lockedAgent: next.lockedAgent !== undefined ? next.lockedAgent : lockedAgent,
            cwd: (next.cwd ?? cwd) || undefined,
            permissionMode: next.permissionMode ?? permissionMode,
            resumeSession: next.resumeSession ?? resumeSession,
        });
    };
    return createElement(DelegateBar, {
        agents,
        lockedAgent,
        onLockAgent: (id) => {
            setLockedAgent(id);
            syncMeta({ lockedAgent: id });
        },
        onOpenManage: () => { },
        cwd: cwd || '.',
        onChangeCwd: (nextCwd) => {
            setCwd(nextCwd);
            syncMeta({ cwd: nextCwd });
        },
        permissionMode,
        onChangePermissionMode: (mode) => {
            setPermissionMode(mode);
            syncMeta({ permissionMode: mode });
        },
        resumeSession,
        onChangeResumeSession: (resume) => {
            setResumeSession(resume);
            syncMeta({ resumeSession: resume });
        },
        t: props.t,
    });
}
export async function apply(ctx) {
    await ctx.remote.$mount(agentDelegateRemote);
    ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-agent-delegate: dictionaries');
    const hostBound = ctx.locale.bind(NS);
    const t = createTranslator((key) => hostBound(key));
    // DSH >= 0.4 uses `:` for associated service keys; DSH 0.3 uses `.`
    const usesColonKeys = ctx.get('remote:agentDelegate', false) !== undefined;
    const remoteKey = usesColonKeys ? 'remote:agentDelegate' : 'remote.agentDelegate';
    ctx.inject([remoteKey], (delegateCtx) => {
        const svc = delegateCtx.remote.agentDelegate;
        const api = {
            probeLocalAgents: (force) => unwrap(svc.probeLocalAgents(force)),
            installLocalAgentBridge: (agentId) => unwrap(svc.installLocalAgentBridge(agentId)),
            listLocalAgentRuns: (sessionId) => unwrap(svc.listLocalAgentRuns(sessionId)),
            pollLocalAgentEvents: (runId, afterSeq) => unwrap(svc.pollLocalAgentEvents(runId, afterSeq)),
            resolveLocalAgentApproval: (runId, approvalId, decision) => unwrap(svc.resolveLocalAgentApproval(runId, approvalId, decision)),
            cancelLocalAgentRun: (runId) => unwrap(svc.cancelLocalAgentRun(runId)),
            saveLocalAgentConfig: (config) => unwrap(svc.saveLocalAgentConfig(config)),
            getLocalAgentConfig: () => unwrap(svc.getLocalAgentConfig()),
            extendLocalAgentTimeout: (runId, extraSeconds) => unwrap(svc.extendLocalAgentTimeout(runId, extraSeconds)),
            readLocalAgentRunLog: (runId) => unwrap(svc.readLocalAgentRunLog(runId)),
            mergeLocalAgentWorktree: (runId) => unwrap(svc.mergeLocalAgentWorktree(runId)),
            setSessionDelegationMeta: (sessionId, meta) => unwrap(svc.setSessionDelegationMeta(sessionId, meta)),
        };
        delegateCtx.slots.inject('sidebar.panellist', () => delegateCtx.slots.register({
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 45,
            locale: NS,
            label: () => t('panel'),
        }, DelegateIcon));
        delegateCtx.slots.inject('main', () => delegateCtx.slots.register({
            name: 'main',
            key: PANEL_ID,
            locale: NS,
            inject: () => api,
        }, () => createElement(LocalAgentsPage, { api, t })));
        delegateCtx.slots.inject('conversation.composer', () => delegateCtx.slots.register({
            name: 'conversation.composer',
            id: `${PANEL_ID}-composer`,
            order: 20,
            locale: NS,
            inject: () => api,
        }, (slotProps) => createElement(ComposerDelegateSeat, { sessionId: slotProps?.sessionId, api, t })));
    });
}
export { agentDelegateRemote, applyUaepEvents, createTranslator, DelegateBar, DelegateIcon, DelegationRunCard, DiffDrawer, LocalAgentsPage, toDelegationMirrorRow, useDelegationRun, };
//# sourceMappingURL=index.js.map