import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { bridgesDirectory } from './profile.js';
export const KNOWN_BRIDGE_SPECS = {
    claude: {
        agentId: 'claude',
        packageName: '@agentclientprotocol/claude-agent-acp',
        pinnedVersion: '0.120.1',
        /**
         * Kept as Layer-2 managed by default because `@agentclientprotocol/claude-agent-acp`
         * transitively pulls a ~160 MB platform-specific SDK binary. Still resolves as
         * Layer 1 (`bundled-acp`) whenever pre-installed or injected via `resolveBundled`.
         */
        bundled: true,
        binName: 'claude-agent-acp',
    },
    codex: {
        agentId: 'codex',
        packageName: '@agentclientprotocol/codex-acp',
        pinnedVersion: 'latest',
        bundled: false,
        binName: 'codex-acp',
    },
};
function readPackageEntry(pkgJsonPath, preferredBin) {
    try {
        const raw = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
        const pkgDir = dirname(pkgJsonPath);
        let relEntry;
        if (typeof raw.bin === 'string') {
            relEntry = raw.bin;
        }
        else if (raw.bin && typeof raw.bin === 'object') {
            relEntry = (preferredBin && raw.bin[preferredBin]) || Object.values(raw.bin)[0];
        }
        if (!relEntry && typeof raw.main === 'string') {
            relEntry = raw.main;
        }
        if (!relEntry)
            return undefined;
        const full = join(pkgDir, relEntry);
        if (!existsSync(full))
            return undefined;
        return { entryPath: full, version: raw.version ?? '0.0.0' };
    }
    catch {
        return undefined;
    }
}
function defaultResolveBundled(packageName, preferredBin) {
    try {
        const req = createRequire(import.meta.url);
        const pkgJsonPath = req.resolve(`${packageName}/package.json`);
        return readPackageEntry(pkgJsonPath, preferredBin);
    }
    catch {
        return undefined;
    }
}
async function defaultManagedInstaller(opts) {
    const { installDir, packageSpec, signal, onProgress } = opts;
    mkdirSync(installDir, { recursive: true });
    const manifestPath = join(installDir, 'package.json');
    if (!existsSync(manifestPath)) {
        writeFileSync(manifestPath, JSON.stringify({ name: 'dsh-agent-delegate-bridges', private: true, version: '0.0.0' }, null, 2), 'utf8');
    }
    onProgress?.(15, `Installing ${packageSpec} into isolated bridge directory…`);
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const args = ['install', '--no-audit', '--no-fund', '--omit=dev', '--prefix', installDir, packageSpec];
    await new Promise((resolve, reject) => {
        const child = spawn(npmCmd, args, {
            cwd: installDir,
            stdio: ['ignore', 'pipe', 'pipe'],
            signal,
        });
        let stderr = '';
        let pct = 25;
        child.stdout?.on('data', () => {
            pct = Math.min(85, pct + 10);
            onProgress?.(pct, `Downloading ${packageSpec}…`);
        });
        child.stderr?.on('data', (chunk) => {
            stderr += chunk.toString('utf8');
        });
        child.on('error', reject);
        child.on('exit', (code, sig) => {
            if (code === 0) {
                onProgress?.(100, `Installed ${packageSpec}`);
                resolve();
            }
            else {
                reject(new Error(`Bridge install exited (${code ?? sig}): ${stderr.slice(0, 400)}`));
            }
        });
    });
}
/**
 * Three-tier zero-config ACP bridge manager:
 *  - Layer 1 (`bundled-acp`): pure-JS bridges declared in plugin dependencies
 *  - Layer 2 (`managed-acp`): version-pinned bridges installed on demand in `<profileDir>/agent-delegate/bridges/`
 *  - Layer 3 (`native-fallback`): direct native structured CLI fallback when no bridge is available
 *
 * Never uses `postinstall` scripts and never mutates global npm packages or installs third-party agent CLIs.
 */
export class DefaultBridgeRuntime {
    profileDir;
    resolveBundledFn;
    installer;
    installTimeoutMs;
    activeInstalls = new Map();
    constructor(options) {
        this.profileDir = options.profileDir;
        this.resolveBundledFn = options.resolveBundled;
        this.installer = options.installer ?? defaultManagedInstaller;
        this.installTimeoutMs = options.installTimeoutMs ?? 120_000;
    }
    getBridgeSpec(agentId) {
        return KNOWN_BRIDGE_SPECS[agentId];
    }
    async resolve(agentId) {
        const spec = KNOWN_BRIDGE_SPECS[agentId];
        if (!spec) {
            return {
                tier: 'native-fallback',
                reason: `No ACP bridge package configured for ${agentId}; using native protocol.`,
            };
        }
        // Layer 1: Plugin-bundled dependency (fast, local, zero side effects)
        if (spec.bundled) {
            const bundled = this.resolveBundledFn
                ? this.resolveBundledFn(spec.packageName)
                : defaultResolveBundled(spec.packageName, spec.binName);
            if (bundled) {
                return {
                    tier: 'bundled-acp',
                    entryPath: bundled.entryPath,
                    version: bundled.version,
                    packageName: spec.packageName,
                };
            }
        }
        // Layer 2: Plugin-managed isolated directory (<profileDir>/agent-delegate/bridges/)
        const managedDir = bridgesDirectory(this.profileDir);
        const managedPkgJson = join(managedDir, 'node_modules', ...spec.packageName.split('/'), 'package.json');
        if (existsSync(managedPkgJson)) {
            const managed = readPackageEntry(managedPkgJson, spec.binName);
            if (managed) {
                return {
                    tier: 'managed-acp',
                    entryPath: managed.entryPath,
                    version: managed.version,
                    packageName: spec.packageName,
                };
            }
        }
        // Layer 3: Native structured CLI fallback
        return {
            tier: 'native-fallback',
            reason: `ACP bridge ${spec.packageName} is not installed locally; falling back to native structured CLI.`,
            installablePackage: spec.packageName,
        };
    }
    async install(agentId, onProgress) {
        const spec = KNOWN_BRIDGE_SPECS[agentId];
        if (!spec) {
            return {
                tier: 'native-fallback',
                reason: `Agent ${agentId} does not have a managed ACP bridge package.`,
            };
        }
        // Fast path if already bundled or managed
        const current = await this.resolve(agentId);
        if (current.tier === 'bundled-acp' || current.tier === 'managed-acp') {
            onProgress?.(100, `${spec.packageName} is already ready (${current.tier})`);
            return current;
        }
        const existing = this.activeInstalls.get(agentId);
        if (existing) {
            return existing;
        }
        const task = this.runLockedInstall(spec, onProgress).finally(() => {
            this.activeInstalls.delete(agentId);
        });
        this.activeInstalls.set(agentId, task);
        return task;
    }
    async runLockedInstall(spec, onProgress) {
        const installDir = bridgesDirectory(this.profileDir);
        const pkgSpec = spec.pinnedVersion === 'latest' ? spec.packageName : `${spec.packageName}@${spec.pinnedVersion}`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.installTimeoutMs);
        try {
            await this.installer({
                installDir,
                packageSpec: pkgSpec,
                signal: controller.signal,
                onProgress,
            });
            const after = await this.resolve(spec.agentId);
            if (after.tier === 'managed-acp' || after.tier === 'bundled-acp') {
                return after;
            }
            return {
                tier: 'native-fallback',
                reason: `Bridge package ${spec.packageName} installed but entry point was not found; falling back to native CLI.`,
                installablePackage: spec.packageName,
            };
        }
        catch (err) {
            return {
                tier: 'native-fallback',
                reason: `Bridge installation failed (${err instanceof Error ? err.message : String(err)}); falling back to native CLI.`,
                installablePackage: spec.packageName,
            };
        }
        finally {
            clearTimeout(timer);
        }
    }
}
//# sourceMappingURL=bridge-runtime.js.map