/**
 * Resilient chunked NDJSON / JSONL line parser that handles partial UTF-8 chunks
 * and gracefully passes non-JSON diagnostic lines without throwing.
 */
export class NdjsonLineParser {
    onJson;
    onNonJson;
    buffer = '';
    constructor(onJson, onNonJson) {
        this.onJson = onJson;
        this.onNonJson = onNonJson;
    }
    push(chunk) {
        this.buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
        let newlineIndex = this.buffer.indexOf('\n');
        while (newlineIndex !== -1) {
            const line = this.buffer.slice(0, newlineIndex).replace(/\r$/, '');
            this.buffer = this.buffer.slice(newlineIndex + 1);
            this.handleLine(line);
            newlineIndex = this.buffer.indexOf('\n');
        }
    }
    flush() {
        const remaining = this.buffer.replace(/\r$/, '');
        this.buffer = '';
        if (remaining.trim().length > 0) {
            this.handleLine(remaining);
        }
    }
    handleLine(line) {
        const trimmed = line.trim();
        if (trimmed.length === 0)
            return;
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
            try {
                const parsed = JSON.parse(trimmed);
                if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
                    this.onJson(parsed, line);
                    return;
                }
            }
            catch {
                // Fall through to non-JSON handler
            }
        }
        this.onNonJson?.(line);
    }
}
/**
 * Terminate a child process and its entire Unix process group cleanly using
 * SIGINT -> SIGTERM -> SIGKILL cascade so grandchild processes do not leak.
 */
export function killProcessTree(pid, graceMs = 600) {
    if (!pid || pid <= 0)
        return Promise.resolve();
    return new Promise(resolve => {
        const send = (sig) => {
            try {
                if (process.platform !== 'win32') {
                    process.kill(-pid, sig);
                }
                else {
                    process.kill(pid, sig);
                }
                return true;
            }
            catch {
                try {
                    process.kill(pid, sig);
                    return true;
                }
                catch {
                    return false;
                }
            }
        };
        if (!send('SIGINT')) {
            resolve();
            return;
        }
        const t1 = setTimeout(() => {
            if (!send('SIGTERM')) {
                resolve();
                return;
            }
            const t2 = setTimeout(() => {
                send('SIGKILL');
                resolve();
            }, graceMs);
            t2.unref?.();
        }, graceMs);
        t1.unref?.();
    });
}
//# sourceMappingURL=base.js.map