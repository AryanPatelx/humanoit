import {spawnSync, type SpawnSyncReturns} from 'node:child_process'
import {delimiter, resolve} from 'node:path'
import process from 'node:process'
import {diff} from 'node:util'
import {format} from 'oxfmt'
import {z} from 'zod'
import config from './format.mts'

const report = z.object({
  number_of_files: z.int(),
  diagnostics: z.array(
    z.object({
      filename: z.string(),
      message: z.string(),
      // Syntax diagnostics can omit the rule code.
      code: z.string().min(1).default('syntax'),
      severity: z.enum(['error', 'warning']),
      labels: z.array(z.object({span: z.object({line: z.int().positive()})}))
    })
  )
})

type Diagnostics = z.infer<typeof report>['diagnostics']

/**
 * Oxlint can exit 1 for either rule violations or invalid configuration.
 * Only a complete report containing an error can explain a nonzero exit.
 */
export function readOxlintReport(
  result: Pick<SpawnSyncReturns<string>, 'error' | 'status' | 'signal' | 'stdout' | 'stderr'>,
  expectedFiles: number
): Diagnostics {
  const {error, status, signal, stdout, stderr} = result
  if (error || signal || (status !== 0 && status !== 1)) {
    throw new Error(`Oxlint failed (${signal ?? String(status)}): ${stderr}`, {cause: error})
  }

  let payload: unknown
  try {
    payload = JSON.parse(stdout)
  } catch (cause) {
    throw new Error(`Invalid Oxlint report: ${stderr || stdout.slice(0, 500)}`, {cause})
  }
  const output = report.parse(payload)
  if (output.number_of_files !== expectedFiles) {
    throw new Error(`Oxlint checked ${String(output.number_of_files)} of ${String(expectedFiles)} files`)
  }
  if (status === 1 && !output.diagnostics.some(issue => issue.severity === 'error')) {
    throw new Error(`Oxlint exited without a rule error: ${stderr}`)
  }
  return output.diagnostics
}

/** Run only on named tracked files. Reject skipped inputs and tool failures. */
export function lint(root: string, files: readonly string[]): Diagnostics {
  if (files.length === 0) {
    return []
  }
  // Resolve the pinned type-aware peer even when linting a separate baseline checkout.
  const tools = resolve(import.meta.dirname, 'node_modules/.bin')
  const binary = resolve(import.meta.dirname, 'node_modules/oxlint/bin/oxlint')
  const result = spawnSync(
    process.execPath,
    [
      binary,
      '--threads=4',
      '--no-ignore',
      '--disable-nested-config',
      '--format=json',
      '--type-aware',
      '--node-plugin',
      '--import-plugin',
      '--promise-plugin',
      '--jsdoc-plugin',
      // "all" excludes nursery. Collect both as diagnostics for the same blocking diff.
      '-W',
      'all',
      '-W',
      'nursery',
      '--',
      ...files
    ],
    {
      cwd: root,
      encoding: 'utf8',
      env: {...process.env, GOMAXPROCS: '4', PATH: `${tools}${delimiter}${process.env.PATH ?? ''}`},
      timeout: 120_000,
      maxBuffer: 16_000_000
    }
  )
  return readOxlintReport(result, files.length)
}

/** Compare source lines, keeping old formatting debt eligible for baseline matching. */
export async function formatting(file: string, source: string): Promise<number[]> {
  const result = await format(file, source, config)
  if (result.errors.length > 0) {
    throw new Error(result.errors.map(error => error.message).join('\n'))
  }
  const lines = source.split(/\r?\n/u)
  const changed = new Set<number>()
  // The diff consumes an original line on matches and deletions, but not on insertions.
  let line = 0
  for (const [operation] of diff(lines, result.code.split(/\r?\n/))) {
    if (operation !== -1) {
      line += 1
    }
    if (operation !== 0) {
      changed.add(Math.max(1, line))
    }
  }
  return [...changed]
}
