import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import test from 'node:test'
import {changedModules, check} from './check.mts'

await test('nested source directories are checked and an empty diff selects nothing', () => {
  const files = ['src/private/api.js', 'src/output/feature.ts', 'src/generated/labels.mjs', 'vendor/ui.jsx']
  assert.deepEqual(changedModules([...files, 'README.md', ''].join('\0')), files)
  assert.deepEqual(changedModules(''), [])
})

await test('line shifts preserve old findings while new JS and TS errors fail', async context => {
  const scratch = () => mkdtempSync(join(tmpdir(), 'language-'))
  const base = scratch()
  const root = scratch()
  context.after(() => {
    for (const dir of [base, root]) rmSync(dir, {recursive: true, force: true})
  })
  const line = 'export function old(value){return value}\n'
  writeFileSync(join(base, 'old.js'), line)
  writeFileSync(join(root, 'old.js'), '\n' + line + 'export function added(x){return x?1:x===0?0:-1}\n')
  writeFileSync(
    join(root, 'valid.js'),
    '/** @param {number} n */\nexport function twice(n) {\n  return n * 2\n}\n'
  )
  writeFileSync(join(root, 'new.ts'), 'export const n:number=null\nexport function unsafe(x:any){return x}')
  writeFileSync(
    join(root, 'any.js'),
    '/** @param {any} value */ export function bypass(value){return value.danger.foo}'
  )
  writeFileSync(
    join(root, 'hidden.ts'),
    "// @ts-expect-error: deliberately suppress a bad type\nexport const n:number='bad'"
  )
  writeFileSync(join(root, 'ignored.js'), '// @ts-ignore\nexport const n=missing')
  writeFileSync(join(root, 'unchecked.ts'), '// @ts-nocheck\nexport const x:number=null')
  writeFileSync(join(root, 'valid.d.ts'), 'export type Contract = number\n')
  writeFileSync(join(root, 'broken.d.ts'), 'export type Contract = MissingType')
  const anchors = 'export const first=1\nexport const second=2\n'
  writeFileSync(join(base, 'move.js'), line + anchors)
  writeFileSync(join(root, 'move.js'), anchors + line)
  writeFileSync(join(root, 'cast.ts'), 'export function cast(x:unknown){return x as string}')
  execFileSync('git', ['init', '--quiet'], {cwd: base})
  execFileSync('git', ['add', '--force', '--', 'old.js', 'move.js'], {cwd: base})
  assert.deepEqual(await check(base, root, []), [])
  writeFileSync(join(root, 'unreachable.js'), 'export function run(){return 1;return 2}\n')
  const issues = await check(base, root, [
    'unreachable.js',
    'valid.d.ts',
    'broken.d.ts',
    'old.js',
    'valid.js',
    'new.ts',
    'any.js',
    'hidden.ts',
    'ignored.js',
    'unchecked.ts',
    'move.js',
    'cast.ts'
  ])
  assert.ok(
    issues.some(issue => issue.file === 'unreachable.js' && issue.rule === 'oxlint/eslint(no-unreachable)')
  )
  assert.ok(issues.some(issue => issue.file === 'unreachable.js' && issue.rule === 'oxfmt'))
  assert.ok(issues.some(issue => issue.file === 'move.js' && issue.rule === 'TS7006'))
  assert.ok(issues.some(issue => issue.rule === '@typescript-eslint/no-unsafe-type-assertion'))
  assert.ok(!issues.some(issue => issue.file === 'valid.d.ts'))
  assert.ok(issues.some(issue => issue.file === 'broken.d.ts' && issue.rule === 'TS2304'))
  assert.ok(issues.some(issue => issue.file === 'any.js' && issue.rule === 'jsdoc-any'))
  for (const file of ['hidden.ts', 'ignored.js', 'unchecked.ts']) {
    assert.ok(
      issues.some(issue => issue.file === file && issue.rule === '@typescript-eslint/ban-ts-comment'),
      file
    )
  }
  assert.ok(!issues.some(issue => issue.file === 'valid.js' || (issue.file === 'old.js' && issue.line === 2)))
  const rules = issues.map(issue => issue.rule)
  for (const rule of ['TS7006', 'TS2322', 'no-nested-ternary', '@typescript-eslint/no-explicit-any']) {
    assert.ok(rules.includes(rule), rule)
  }
})

await test('CLI requires a clean independent base and checks staged paths with spaces', context => {
  const scratch = mkdtempSync(join(tmpdir(), 'language cli-'))
  context.after(() => {
    rmSync(scratch, {recursive: true, force: true})
  })
  const base = join(scratch, 'base')
  const candidate = join(scratch, 'candidate')
  const checker = resolve(import.meta.dirname, 'check.mts')
  const git = (...args: string[]) => execFileSync('git', args, {cwd: scratch, stdio: 'pipe'})
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [checker, ...args], {cwd: candidate, encoding: 'utf8'})

  git('init', 'base')
  writeFileSync(join(base, '.gitignore'), 'src/output/\n')
  git('-C', base, 'add', '.gitignore')
  git(
    '-C',
    base,
    '-c',
    'user.email=test@example.invalid',
    '-c',
    'user.name=Fixture',
    '-c',
    'commit.gpgSign=false',
    'commit',
    '-m',
    'Baseline'
  )
  git('clone', '--local', base, candidate)
  assert.match(run().stderr, /Usage:/)
  assert.match(run(candidate).stderr, /separate worktree/)
  const empty = run(base)
  assert.equal(empty.status, 0, empty.stderr)
  assert.match(empty.stdout, /0 changed files/)

  mkdirSync(join(candidate, 'src', 'output'), {recursive: true})
  const modulePath = 'src/output/example file.ts'
  writeFileSync(join(candidate, modulePath), 'export const count: number = null\n')
  git('-C', candidate, 'add', '--force', '--', modulePath)
  // Even an identical ignored file on disk cannot make a new source file inherited.
  mkdirSync(join(base, 'src', 'output'), {recursive: true})
  writeFileSync(join(base, modulePath), 'export const count: number = null\n')
  const invalid = run(base)
  assert.equal(invalid.status, 1)
  assert.match(invalid.stderr, /example file\.ts:1 TS2322/)

  writeFileSync(join(base, 'dirty.js'), 'export const stale = true\n')
  assert.match(run(base).stderr, /untracked changes/)
  git('-C', base, 'add', 'dirty.js')
  assert.match(run(base).stderr, /tracked changes/)
})
