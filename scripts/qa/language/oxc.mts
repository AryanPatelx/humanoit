import {spawnSync} from 'node:child_process'
import {resolve} from 'node:path'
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
export function lint(root: string, files: string[]) {
  if (!files.length) {
    return []
  }
  const binary = resolve(import.meta.dirname, 'node_modules/oxlint/bin/oxlint')
  const result = spawnSync(
    process.execPath,
    [binary, '--threads=4', '--no-ignore', '--disable-nested-config', '--format=json', '--', ...files],
    {cwd: root, encoding: 'utf8', maxBuffer: 16_000_000}
  )
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    throw Error(result.stderr || result.stdout)
  }
  const output = report.parse(JSON.parse(result.stdout))
  if (output.number_of_files !== files.length) {
    throw Error('Oxlint skipped a requested file')
  }
  return output.diagnostics
}

/** Compare source lines, keeping old formatting debt eligible for baseline matching. */
export async function formatting(file: string, source: string): Promise<number[]> {
  const result = await format(file, source, config)
  if (result.errors.length) {
    throw Error(result.errors.map(error => error.message).join('\n'))
  }
  const lines = source.split(/\r?\n/)
  const changed = new Set<number>()
  // The diff consumes an original line on matches and deletions, but not on insertions.
  let line = 0
  for (const [operation] of diff(lines, result.code.split(/\r?\n/))) {
    if (operation !== -1) {
      line++
    }
    if (operation !== 0) {
      changed.add(Math.max(1, line))
    }
  }
  return [...changed]
}
