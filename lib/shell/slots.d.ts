/**
 * Structural slot declarations for `@sysusicily/dsh-agent-delegate`.
 * Keeps the Shell decoupled from the host's internal UI type graph.
 */
declare module '@deepseek-ai/dsh-client-ui-slots' {
    interface LocaleNamespaceMap {
        'dsh-agent-delegate': keyof typeof import('./locales.js').zh;
    }
    interface SlotMap {
        'sidebar.panellist': {
            kind: 'list';
            scope: 'root';
            owner: {
                size: number;
                active: boolean;
            };
        };
        'main': {
            kind: 'keyed';
            scope: 'root';
        };
        'conversation.composer': {
            kind: 'list';
            scope: 'session';
            owner: {
                sessionId: string;
            };
        };
        'conversation.input.overlay': {
            kind: 'list';
            scope: 'session';
            owner: {
                sessionId: string;
            };
        };
        'conversation.input.dock': {
            kind: 'list';
            scope: 'session';
            owner: {
                session?: {
                    readonly sessionId?: string;
                    readonly running?: boolean;
                    readonly phase?: string;
                };
                input?: {
                    readonly draft?: string;
                };
            };
        };
        'conversation.input.reference.icon': {
            kind: 'keyed';
            scope: 'session';
            inline: true;
            owner: {
                reference: string;
                size?: number;
                className?: string;
            };
        };
        'conversation.user.text.node': {
            kind: 'keyed';
            scope: 'session';
            inline: true;
            owner: {
                raw: string;
                interactive: boolean;
                node: unknown;
            };
        };
        'tool.call.toolview': {
            kind: 'keyed';
            scope: 'session';
            owner: {
                phase: 'preparing' | 'start' | 'result';
                callId: string;
                toolName: string;
                block: unknown;
            };
        };
    }
}
export {};
//# sourceMappingURL=slots.d.ts.map