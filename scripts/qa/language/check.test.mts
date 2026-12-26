import assert from 'node:assert/strict'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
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
