import {execFileSync, spawnSync} from 'node:child_process'
import {existsSync, lstatSync} from 'node:fs'
import {resolve} from 'node:path'
import {ESLint} from 'eslint'
import {defineConfig} from 'eslint/config'
import js from '@eslint/js'
import globals from 'globals'
import ts from 'typescript'
import tseslint from 'typescript-eslint'
import {lint as oxlint, formatting} from './oxc.mts'

/** A diagnostic on a one-based line in a repository-relative file. */
type Finding = {file: string; line: number; rule: string; message: string; source: string}

// Use the same compiler and lint policy on both trees. Configuration failures
// stop the run before any baseline filtering can hide them.
async function inspect(root: string, files: string[]): Promise<Finding[]> {
  if (!files.length) return []
  for (const file of files) {
    if (!lstatSync(resolve(root, file)).isFile()) throw Error('Expected a regular file ' + file)
  }
  const diagnostics = oxlint(root, files)
  const program = ts.createProgram(
    files.map(file => resolve(root, file)),
    {
      strict: true,
      noEmit: true,
      checkJs: true,
      allowJs: true,
      target: ts.ScriptTarget.ES2023,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      jsx: ts.JsxEmit.ReactJSX,
      allowImportingTsExtensions: true,
      noUncheckedIndexedAccess: true,
      noImplicitReturns: true,
      noFallthroughCasesInSwitch: true,
      noImplicitOverride: true,
      types: ['node'],
      typeRoots: [resolve(import.meta.dirname, 'node_modules/@types')]
    }
  )
  const errors = [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics()]
  if (errors.length)
    throw Error(
      errors.map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')).join('\n')
    )
  const lint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    allowInlineConfig: false,
    overrideConfig: defineConfig(
      {
        files: ['**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}'],
        extends: [js.configs.recommended],
        languageOptions: {
          globals: {...globals.browser, ...globals.node},
          parserOptions: {ecmaFeatures: {jsx: true}}
        },
        plugins: {'@typescript-eslint': tseslint.plugin},
        rules: {
          'no-nested-ternary': 'error',
          'no-sequences': 'error',
          eqeqeq: ['error', 'always', {null: 'ignore'}],
          'no-shadow': 'error',
          'no-implicit-coercion': 'error'
        }
      },
      {
        files: ['**/*.{ts,mts,cts,tsx}'],
        extends: [tseslint.configs.strictTypeChecked],
        languageOptions: {parserOptions: {programs: [program]}},
        rules: {
          'no-shadow': 'off',
          '@typescript-eslint/no-shadow': 'error',
          '@typescript-eslint/no-unsafe-type-assertion': 'error'
        }
      },
      {
        rules: {
          '@typescript-eslint/ban-ts-comment': [
            'error',
            {
              'ts-expect-error': true,
              'ts-ignore': true,
              'ts-nocheck': true
            }
          ]
        }
      }
    )
  })
  const findings: Finding[] = []
  for (const file of files) {
    const path = resolve(root, file)
    const source = program.getSourceFile(path)
    if (!source) throw Error('Missing input ' + file)
    const lines = source.text.split(/\r?\n/)
    function report(line: number, rule: string, message: string) {
      const detail = message.replaceAll(root.replaceAll('\\', '/'), '<root>')
      findings.push({file, line, rule, message: detail, source: lines[line - 1] ?? ''})
    }
    for (const issue of diagnostics) {
      if (resolve(root, issue.filename) === path)
        report(issue.labels[0]?.span.line ?? 1, 'oxlint/' + issue.code, issue.message)
    }
    for (const line of await formatting(file, source.text)) report(line, 'oxfmt', 'Check formatting')
    // ESLint's TS rules don't see type nodes inside JavaScript comments.
    if (/\.[cm]?jsx?$/.test(file)) {
      const visit = (node: ts.Node): void => {
        if (node.kind === ts.SyntaxKind.AnyKeyword || node.kind === ts.SyntaxKind.JSDocAllType) {
          const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
          report(line, 'jsdoc-any', 'Use a concrete type or narrow unknown at the boundary')
        }
        node.getChildren(source).forEach(visit)
      }
      visit(source)
    }
    const [result] = await lint.lintText(source.text, {filePath: path, warnIgnored: true})
    if (!result) throw Error('ESLint skipped ' + file)
    for (const issue of result.messages) report(issue.line, issue.ruleId ?? 'eslint', issue.message)
    for (const issue of [
      ...program.getSyntacticDiagnostics(source),
      ...program.getSemanticDiagnostics(source)
    ]) {
      const line = source.getLineAndCharacterOfPosition(issue.start ?? 0).line + 1
      report(line, `TS${String(issue.code)}`, ts.flattenDiagnosticMessageText(issue.messageText, ' '))
    }
  }
  return findings
}

// Zero-context Git hunks distinguish added lines from inherited text, even
// when a new suppression or defect copies the exact wording of an old one.
function addedLines(base: string, root: string, file: string): Set<number> {
  const result = spawnSync(
    'git',
    [
      'diff',
      '--no-index',
      '--no-ext-diff',
      '--no-textconv',
      '--no-color',
      '--text',
      '--unified=0',
      '--',
      resolve(base, file),
      resolve(root, file)
    ],
    {encoding: 'utf8'}
  )
  if (result.status !== 0 && result.status !== 1) throw Error(result.stderr || 'Could not compare ' + file)
  const lines = new Set<number>()
  for (const match of result.stdout.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(match[1])
    const count = Number(match[2] ?? 1)
    for (let offset = 0; offset < count; offset++) lines.add(start + offset)
  }
  return lines
}

/**
 * Compare tracked JS/TS paths in two installed, trusted checkout roots.
 * Return new findings only. Missing inputs, invalid tools or failed diffs throw.
 * Each inherited occurrence can match once and only outside added lines.
 */
export async function check(base: string, root: string, files: string[]): Promise<Finding[]> {
  const key = ({file, rule, message, source}: Finding) => JSON.stringify([file, rule, message, source])
  const counts = new Map<string, number>()
  for (const issue of await inspect(
    base,
    files.filter(file => existsSync(resolve(base, file)))
  )) {
    const id = key(issue)
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  const added = new Map<string, Set<number>>()
  return (await inspect(root, files)).filter(issue => {
    const id = key(issue)
    const remaining = counts.get(id) ?? 0
    if (!remaining) return true
    let lines = added.get(issue.file)
    if (!lines) {
      lines = addedLines(base, root, issue.file)
      added.set(issue.file, lines)
    }
    if (lines.has(issue.line)) return true
    counts.set(id, remaining - 1)
    return false
  })
}

/** Git supplies only tracked paths. A source directory name is never an exemption. */
export function changedModules(paths: string): string[] {
  return paths.split('\0').filter(file => /\.(?:[cm]?[jt]s|[jt]sx)$/.test(file))
}

if (import.meta.main) {
  const base = resolve(process.argv[2] ?? '')
  const git = (...args: string[]) => execFileSync('git', args, {encoding: 'utf8'})
  if (base === process.cwd() || git('-C', base, 'status', '--porcelain', '--untracked-files=no'))
    throw Error('Provide the separate clean PR base worktree')
  const target = git('-C', base, 'rev-parse', 'HEAD').trim()
  const paths = git('diff', '--name-only', '--no-renames', '--diff-filter=AMT', '-z', target, '--')
  const files = changedModules(paths)
  const issues = await check(base, process.cwd(), files)
  for (const {file, line, rule, message} of issues) console.error(`${file}:${String(line)}`, rule, message)
  console.log(files.length, 'changed files,', issues.length, 'new diagnostics')
  if (issues.length) process.exitCode = 1
}
