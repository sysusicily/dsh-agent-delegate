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
    }
}
export {};
//# sourceMappingURL=slots.d.ts.map