import {changedModules, check} from './check.mts'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {lint, readOxlintReport} from './oxc.mts'
import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import exportsFixture from './exports.fixture.json' with {type: 'json'}
import path from 'node:path'
import process from 'node:process'
import test from 'node:test'
import {tmpdir} from 'node:os'

function fixtureDirectory(context: test.TestContext, prefix: string): string {
  const directory = mkdtempSync(path.join(tmpdir(), prefix))
  context.after(() => {
    rmSync(directory, {force: true, recursive: true})
  })
  return directory
}

await test('Oxlint distinguishes findings from broken or incomplete runs', () => {
  const expectedPair = 2
  const clean = {signal: null, status: 0, stderr: '', stdout: '{"number_of_files":1,"diagnostics":[]}'}
  assert.deepEqual(readOxlintReport(clean, 1), [])
  const issue = {code: 'rule', filename: 'sample.ts', labels: [], message: 'bad', severity: 'error'}
  const stdout = JSON.stringify({diagnostics: [issue], number_of_files: 1})
  assert.deepEqual(readOxlintReport({...clean, status: 1, stdout}, 1), [issue])
  assert.throws(() => readOxlintReport({...clean, status: 1}, 1), /without a rule error/u)
  assert.throws(() => readOxlintReport({...clean, stdout: 'bad config'}, 1), /Invalid Oxlint/u)
  assert.throws(() => readOxlintReport({...clean, stdout: '{}'}, 1), /number_of_files/u)
  assert.throws(() => readOxlintReport(clean, expectedPair), /1 of 2/u)
  assert.throws(() => readOxlintReport({...clean, signal: 'SIGTERM', status: null}, 1), /SIGTERM/u)
  assert.throws(() => readOxlintReport({...clean, error: new Error('timeout')}, 1), /Oxlint failed/u)
})

await test('nested source directories are checked and an empty diff selects nothing', () => {
  const files = ['src/private/api.js', 'src/output/feature.ts', 'src/generated/labels.mjs', 'vendor/ui.jsx']
  assert.deepEqual(changedModules([...files, 'README.md', ''].join('\0')), files)
  assert.deepEqual(changedModules(''), [])
})

const originalLine = 'export function old(value){return value}\n'
const unchangedExports = 'export const first=1\nexport const second=2\n'
// Keep the inputs and the exact list passed to the checker together.
const candidates = {
  'any.js': '/** @param {any} value */ export function bypass(value){return value.danger.foo}',
  'broken.d.ts': 'export type Contract = MissingType',
  'cast.ts': 'export function cast(x:unknown){return x as string}',
  'contract.d.ts': 'export type Contract = number\n',
  'floating.ts': 'Promise.resolve(1)\n',
  'hidden.ts': "// @ts-expect-error: deliberately suppress a bad type\nexport const n:number='bad'",
  'ignored.js': '// @ts-ignore\nexport const n=missing',
  'move.js': unchangedExports + originalLine,
  'new.ts': 'export const n:number=null\nexport function unsafe(x:any){return x}',
  'old.js': `\n${originalLine}export function added(x){return x?1:x===0?0:-1}\n`,
  'unchecked.ts': '// @ts-nocheck\nexport const x:number=null',
  'unreachable.js': 'export function run(){return 1;return 2}\n',
  'valid.d.ts':
    "import type {Contract} from './contract'\n\ndeclare global {\n  type TestContract = Contract\n}\n",
  'valid.js': '/** @type {number} */\nconst value = import.meta.url.length\nMath.abs(value)\n'
}

await test('line shifts preserve old findings while new JS and TS errors fail', async context => {
  const base = fixtureDirectory(context, 'language-base-')
  const root = fixtureDirectory(context, 'language-root-')
  writeFileSync(path.join(base, 'old.js'), originalLine)
  writeFileSync(path.join(base, 'move.js'), originalLine + unchangedExports)
  childProcess.execFileSync('git', ['init', '--quiet'], {cwd: base})
  childProcess.execFileSync('git', ['add', '--force', '--', 'old.js', 'move.js'], {cwd: base})
  assert.deepEqual(await check(base, root, []), [])

  for (const [file, contents] of Object.entries(candidates)) {
    writeFileSync(path.join(root, file), contents)
  }
  const issues = await check(base, root, Object.keys(candidates))
  const hasFinding = (file: string, rule: string): boolean =>
    issues.some(issue => issue.file === file && issue.rule === rule)
  await context.test('type, lint and format findings retain their source', () => {
    assert.ok(issues.some(issue => issue.rule === 'oxlint/typescript(no-floating-promises)'))
    assert.ok(hasFinding('unreachable.js', 'oxlint/eslint(no-unreachable)'))
    assert.ok(hasFinding('unreachable.js', 'oxfmt'))
    assert.ok(hasFinding('move.js', 'TS7006'))
    assert.ok(issues.some(issue => issue.rule === '@typescript-eslint/no-unsafe-type-assertion'))
    assert.ok(!issues.some(issue => issue.file === 'valid.d.ts'))
    assert.ok(hasFinding('contract.d.ts', 'oxlint/import(no-named-export)'))
    assert.ok(hasFinding('broken.d.ts', 'TS2304'))
    assert.ok(hasFinding('any.js', 'jsdoc-any'))
  })
  await context.test('suppressions and moved lines remain visible', () => {
    for (const file of ['hidden.ts', 'ignored.js', 'unchecked.ts']) {
      assert.ok(hasFinding(file, '@typescript-eslint/ban-ts-comment'), file)
    }
    assert.ok(!issues.some(issue => issue.file === 'valid.js'))
    // The second export creates a new grouping issue on the otherwise unchanged line.
    const shiftedLine = 2
    const shifted = issues.filter(issue => issue.file === 'old.js' && issue.line === shiftedLine)
    assert.deepEqual(
      shifted.map(issue => issue.rule),
      ['oxlint/import(group-exports)']
    )
    const rules = new Set(issues.map(issue => issue.rule))
    for (const rule of ['TS7006', 'TS2322', 'no-nested-ternary', '@typescript-eslint/no-explicit-any']) {
      assert.ok(rules.has(rule), rule)
    }
  })
})

await test('CLI requires a clean independent base and checks staged paths with spaces', async context => {
  const scratch = fixtureDirectory(context, 'language cli-')
  const base = path.join(scratch, 'base')
  const candidate = path.join(scratch, 'candidate')
  const checker = path.resolve(import.meta.dirname, 'check.mts')
  const git = (...args: readonly string[]): void => {
    childProcess.execFileSync('git', args, {cwd: scratch, stdio: 'pipe'})
  }
  const run = (...args: readonly string[]): childProcess.SpawnSyncReturns<string> =>
    childProcess.spawnSync(process.execPath, [checker, ...args], {cwd: candidate, encoding: 'utf8'})

  git('init', 'base')
  writeFileSync(path.join(base, '.gitignore'), 'src/output/\n')
  git('-C', base, 'add', '.gitignore')
  const identity = ['-c', 'user.email=test@example.invalid', '-c', 'user.name=Fixture']
  git('-C', base, ...identity, '-c', 'commit.gpgSign=false', 'commit', '-m', 'Baseline')
  git('clone', '--local', base, candidate)
  await context.test('missing and self-referential baselines fail, empty diff passes', () => {
    assert.match(run().stderr, /Usage:/u)
    assert.match(run(candidate).stderr, /separate worktree/u)
    const empty = run(base)
    assert.equal(empty.status, 0, empty.stderr)
    assert.match(empty.stdout, /0 changed files/u)
  })
  await context.test('ignored copies cannot hide staged errors', () => {
    mkdirSync(path.join(candidate, 'src', 'output'), {recursive: true})
    const modulePath = 'src/output/example file.ts'
    writeFileSync(path.join(candidate, modulePath), 'export const count: number = null\n')
    git('-C', candidate, 'add', '--force', '--', modulePath)
    // Even an identical ignored file on disk cannot make a new source file inherited.
    mkdirSync(path.join(base, 'src', 'output'), {recursive: true})
    writeFileSync(path.join(base, modulePath), 'export const count: number = null\n')
    const invalid = run(base)
    assert.equal(invalid.status, 1)
    assert.match(invalid.stderr, /example file\.ts:1 TS2322/u)
  })
  await context.test('dirty baselines fail', () => {
    writeFileSync(path.join(base, 'dirty.js'), 'export const stale = true\n')
    assert.match(run(base).stderr, /untracked changes/u)
    git('-C', base, 'add', 'dirty.js')
    assert.match(run(base).stderr, /tracked changes/u)
  })
})

function lintScope(ctx: test.TestContext, files: readonly string[], text: string): Map<string, Set<string>> {
  const root = fixtureDirectory(ctx, 'policy-')
  for (const file of files) {
    mkdirSync(path.dirname(path.join(root, file)), {recursive: true})
    writeFileSync(path.join(root, file), text)
  }
  const findings = lint(root, files)
  const results = new Map<string, Set<string>>()
  for (const file of files) {
    const issues = findings.get(path.join(root, file)) ?? []
    const codes = new Set(issues.map(({code}: {readonly code: string}) => code))
    assert.ok(codes.has('typescript(no-floating-promises)'), file)
    results.set(file, codes)
  }
  assert.equal(existsSync(path.join(root, '.humanoit-review.json')), false)
  return results
}

await test('only the exact helper path permits named exports and still checks promises', context => {
  const files = exportsFixture.paths.flatMap(file => [file, `nested/${file}`])
  for (const [file, codes] of lintScope(context, files, exportsFixture.source)) {
    assert.equal(codes.has('import(no-named-export)'), !exportsFixture.paths.includes(file))
    assert.equal(codes.has('import(prefer-default-export)'), !exportsFixture.single.includes(file))
    assert.ok(codes.has('typescript(no-unsafe-call)'))
  }
})

await test('review staging preserves existing configs even after a partial setup failure', context => {
  const root = fixtureDirectory(context, 'preserve-')
  const policy = path.join(root, '.humanoit-review.json')
  const project = path.join(root, 'tsconfig.json')
  const audit = 'scripts/package-audit.mjs'
  mkdirSync(path.join(root, 'scripts'))
  writeFileSync(path.join(root, audit), '')
  writeFileSync(project, 'caller project')
  assert.throws(() => lint(root, [audit]), {code: 'EEXIST'})
  assert.equal(readFileSync(project, 'utf8'), 'caller project')
  assert.equal(existsSync(policy), false)
  writeFileSync(policy, 'caller policy')
  assert.throws(() => lint(root, [audit]), {code: 'EEXIST'})
  assert.equal(readFileSync(policy, 'utf8'), 'caller policy')
})

const motionSuite = 'photo-studio/motion-budget.test.mjs'
function writePhotoFixture(root: string, suite: string): readonly string[] {
  const sources = {
    'mcp/server.mjs': '',
    'photo-studio/photo.test.mjs': [
      "import {test} from 'node:test'",
      "import assert from 'node:assert/strict'",
      "await test('mock', async () => { assert.ok(await Promise.resolve(true)) })",
      'new AbortController()',
      'document.createElement("div")',
      'JSON.parse("{}").unsafe()'
    ].join('\n'),
    'scripts/package-audit.mjs': '',
    'scripts/qa/language/node_modules/@types/node/index.d.ts': [
      "declare module 'node:test' { export function test(name:string, run:()=>Promise<void>):void }",
      "declare module 'node:assert/strict' { const assert:{ok(value:unknown):void}; export default assert }"
    ].join('\n'),
    'src/app/photo-studio.js': 'document.createElement("div")\nunknownName()\nPromise.resolve()',
    'tests/platform/package-audit.test.mjs': ''
  }
  for (const [file, source] of Object.entries(sources)) {
    mkdirSync(path.dirname(path.join(root, file)), {recursive: true})
    writeFileSync(path.join(root, file), source)
  }
  const sample = sources['photo-studio/photo.test.mjs']
  writeFileSync(path.join(root, motionSuite), sample.replace('new AbortController()', ''))
  return ['src/app/photo-studio.js', suite]
}

function undefinedNames(issues: readonly {readonly code: string; readonly message: string}[]): string[] {
  return issues.filter(issue => issue.code === 'eslint(no-undef)').map(issue => issue.message)
}

function verifyPhoto(root: string, suite: string): void {
  const findings = lint(root, writePhotoFixture(root, suite))
  const browser = findings.get(path.join(root, 'src/app/photo-studio.js'))
  const node = findings.get(path.join(root, suite))
  assert.ok(browser && node)
  assert.deepEqual(undefinedNames(browser), ["'unknownName' is not defined."])
  assert.deepEqual(undefinedNames(node), ["'document' is not defined."])
  assert.ok(browser.some(({code}: {readonly code: string}) => code === 'typescript(no-floating-promises)'))
  const unsafeCalls = node.filter(({code}: {readonly code: string}) => code === 'typescript(no-unsafe-call)')
  assert.equal(unsafeCalls.length, 1)
  const deliberateUnsafeCall = 6
  assert.ok(unsafeCalls[0])
  assert.ok(unsafeCalls[0].labels[0])
  assert.equal(unsafeCalls[0].labels[0].span.line, deliberateUnsafeCall)
  const codes = new Set(node.map(({code}: {readonly code: string}) => code))
  assert.ok(!codes.has('oxc(no-async-await)') && !codes.has('node(no-top-level-await)'))
}

await test('Photo Studio resolves Node tests without leaking globals or masking unsafe calls', context => {
  verifyPhoto(fixtureDirectory(context, 'photo-policy-'), 'photo-studio/photo.test.mjs')
  verifyPhoto(fixtureDirectory(context, 'motion-policy-'), motionSuite)
})

await test('the Photo Studio callback bridge policy stops at the browser host', context => {
  const host = 'src/app/photo-studio.js'
  const source = `export function ready() { return new Promise(resolve => window.addEventListener("load", resolve)) }
function afterExport() { return 1 }
Promise.resolve()`
  const local = ['promise(avoid-new)', 'import(exports-last)', 'import(no-named-export)', 'eslint(no-undef)']
  for (const [file, codes] of lintScope(context, [host, 'src/app/other.js'], source)) {
    for (const code of local) {
      assert.equal(codes.has(code), file !== host, code)
    }
  }
})

const panel = 'src/app/sequence-panel.js'
const fitCli = 'scripts/qa/creator-fit.mjs'
await test('sequence panel and Creator Fit rules stay local and retain type checks', context => {
  const files = [panel, `nested/${panel}`, fitCli, `nested/${fitCli}`, 'scripts/qa/creator-fit-copy.mjs']
  const source = `export const cancel = () => null
export const maximum = 256_000_000
export default await Promise.resolve(maximum)
JSON.parse("{}").notify(); Promise.resolve()`
  for (const [file, codes] of lintScope(context, files, source)) {
    const local = ['import(no-named-export)', 'import(group-exports)', 'eslint(one-var)', 'unicorn(no-null)']
    for (const code of local) {
      assert.equal(codes.has(code), file !== panel, code)
    }
    assert.equal(codes.has('node(no-top-level-await)'), file !== fitCli)
    assert.ok(codes.has('import(no-default-export)'))
    assert.ok(codes.has('typescript(no-unsafe-call)'))
  }
})

await test('part checks allow simple choices and keep numeric bounds and nested choices strict', context => {
  const viewer = 'scripts/fit/part-review.ts'
  const source = 'scripts/fit/part-source.ts'
  const cli = 'scripts/fit/rigid-parts.mts'
  const files = [viewer, source, cli, `nested/${viewer}`]
  for (const [literal, host] of Object.entries({0: viewer, 1: cli})) {
    const sample = `const pick = (a: string[]) => a.length === ${literal} ? "" : a[${literal}]; Promise.resolve()`
    for (const [file, codes] of lintScope(context, files, sample)) {
      assert.equal(codes.has('eslint(no-magic-numbers)'), file !== source && file !== host, file)
      assert.equal(codes.has('eslint(no-ternary)'), file !== source && file !== viewer, file)
    }
  }
  const unsafe = 'const size = a ? b ? 4096 : c : d; if (size > 4096) JSON.parse("{}").x(); Promise.resolve()'
  for (const codes of lintScope(context, files, unsafe).values()) {
    assert.ok(codes.has('eslint(no-magic-numbers)'))
    assert.ok(codes.has('eslint(no-nested-ternary)'))
    assert.ok(codes.has('typescript(no-unsafe-call)'))
  }
})
