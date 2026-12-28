// Verifies strict Host / Shell isolation: src/shell/** must never import src/host/**.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const shellDir = join(root, 'src', 'shell')

function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) out.push(...walk(full))
    else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry)) out.push(full)
  }
  return out
}

const violations = []
const hostImportRe = /(?:from\s+['"]|import\s*\(\s*['"]|require\s*\(\s*['"])([^'"]*(?:\/host\/|\.\.\/host(?:\b|\/))[^'"]*)['"]/g

for (const file of walk(shellDir)) {
  const content = readFileSync(file, 'utf8')
  let match
  while ((match = hostImportRe.exec(content)) !== null) {
    violations.push(`${relative(root, file)} -> ${match[1]}`)
  }
}

if (violations.length > 0) {
  console.error('Shell/Host boundary violation detected:\n' + violations.join('\n'))
  process.exit(1)
}

console.log('Shell/Host boundary check passed: zero src/host imports in src/shell.')
