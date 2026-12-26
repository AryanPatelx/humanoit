import {spawnSync} from 'node:child_process'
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
      code: z.string(),
      labels: z.array(z.object({span: z.object({line: z.int().positive()})}))
    })
  )
})

/** Run only on named tracked files. Reject skipped inputs and tool failures. */
export function lint(root: string, files: readonly string[]): z.infer<typeof report>['diagnostics'] {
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
      maxBuffer: 16_000_000
    }
  )
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout)
  }
  const output = report.parse(JSON.parse(result.stdout))
  if (output.number_of_files !== files.length) {
    throw new Error('Oxlint skipped a requested file')
  }
  return output.diagnostics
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
