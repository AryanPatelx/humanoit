import {execFileSync, spawnSync} from 'node:child_process'
import {lstatSync, realpathSync} from 'node:fs'
import {resolve} from 'node:path'
import process from 'node:process'
import console from 'node:console'
import {ESLint} from 'eslint'
import {defineConfig} from 'eslint/config'
import js from '@eslint/js'
import globals from 'globals'
import ts from 'typescript'
import tseslint from 'typescript-eslint'
import {lint as oxlint, formatting} from './oxc.mts'

/** A diagnostic on a one-based line in a repository-relative file. */
interface Finding {
  file: string
  line: number
  rule: string
  message: string
  source: string
}

function git(worktreePath: string, ...args: string[]): string {
  return execFileSync('git', ['-C', worktreePath, ...args], {encoding: 'utf8'})
}

function createTypeProgram(root: string, files: string[]): ts.Program {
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
  if (errors.length > 0) {
    throw new Error(
      errors.map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')).join('\n')
    )
  }
  return program
}

// Pass the same program to typed rules so imports resolve exactly as they do for checkJs.
function createTypedLinter(root: string, program: ts.Program): ESLint {
  return new ESLint({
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
}

/*
 * Use the same compiler and lint policy on both trees. Configuration failures
 * stop the run before any baseline filtering can hide them.
 */
async function inspect(root: string, files: string[]): Promise<Finding[]> {
  if (files.length === 0) {
    return []
  }
  for (const file of files) {
    if (!lstatSync(resolve(root, file)).isFile()) {
      throw new Error(`Expected a regular file ${file}`)
    }
  }
  const diagnostics = oxlint(root, files)
  const program = createTypeProgram(root, files)
  const lint = createTypedLinter(root, program)
  const findings: Finding[] = []
  for (const file of files) {
    const path = resolve(root, file)
    const source = program.getSourceFile(path)
    if (!source) {
      throw new Error(`Missing input ${file}`)
    }
    const lines = source.text.split(/\r?\n/)
    const report = (line: number, rule: string, message: string): void => {
      // Absolute checkout paths must not make identical diagnostics look different.
      const detail = message.replaceAll(root.replaceAll('\\', '/'), '<root>')
      findings.push({file, line, rule, message: detail, source: lines[line - 1] ?? ''})
    }
    for (const issue of diagnostics) {
      if (resolve(root, issue.filename) === path) {
        report(issue.labels[0]?.span.line ?? 1, `oxlint/${issue.code}`, issue.message)
      }
    }
    for (const line of await formatting(file, source.text)) {
      report(line, 'oxfmt', 'Check formatting')
    }
    // ESLint's TS rules don't see type nodes inside JavaScript comments.
    if (/\.[cm]?jsx?$/u.test(file)) {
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
    if (!result) {
      throw new Error(`ESLint skipped ${file}`)
    }
    for (const issue of result.messages) {
      report(issue.line, issue.ruleId ?? 'eslint', issue.message)
    }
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

/*
 * Zero-context Git hunks distinguish added lines from inherited text, even
 * when a new suppression or defect copies the exact wording of an old one.
 */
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
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(result.stderr || `Could not compare ${file}`)
  }
  const lines = new Set<number>()
  for (const match of result.stdout.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gmu)) {
    const start = Number(match[1])
    const count = Number(match[2] ?? 1)
    for (let offset = 0; offset < count; offset += 1) {
      lines.add(start + offset)
    }
  }
  return lines
}

/**
 * Compare tracked JS/TS paths in two installed, trusted checkout roots.
 * Return new findings only. Missing inputs, invalid tools or failed diffs throw.
 * Each inherited occurrence can match once and only outside added lines.
 */
export async function check(
  baseRoot: string,
  candidateRoot: string,
  modulePaths: string[]
): Promise<Finding[]> {
  const fingerprint = ({file, rule, message, source}: Finding): string =>
    JSON.stringify([file, rule, message, source])
  const inheritedCounts = new Map<string, number>()
  // Ignored local copies are not part of the baseline, even if their text matches.
  const trackedBasePaths = new Set(git(baseRoot, 'ls-files', '-z').split('\0'))
  const existingPaths = modulePaths.filter(file => trackedBasePaths.has(file))
  for (const finding of await inspect(baseRoot, existingPaths)) {
    const identity = fingerprint(finding)
    inheritedCounts.set(identity, (inheritedCounts.get(identity) ?? 0) + 1)
  }

  const additionsByFile = new Map<string, Set<number>>()
  const candidateFindings = await inspect(candidateRoot, modulePaths)
  return candidateFindings.filter(finding => {
    const identity = fingerprint(finding)
    const remaining = inheritedCounts.get(identity) ?? 0
    if (remaining === 0) {
      return true
    }

    let addedLineNumbers = additionsByFile.get(finding.file)
    if (!addedLineNumbers) {
      addedLineNumbers = addedLines(baseRoot, candidateRoot, finding.file)
      additionsByFile.set(finding.file, addedLineNumbers)
    }
    if (addedLineNumbers.has(finding.line)) {
      return true
    }
    inheritedCounts.set(identity, remaining - 1)
    return false
  })
}

function requireWorktreeRoot(directory: string): string {
  const absolutePath = realpathSync(directory)
  const repositoryRoot = realpathSync(git(absolutePath, 'rev-parse', '--show-toplevel').trim())
  if (repositoryRoot !== absolutePath) {
    throw new Error('Expected a worktree root: ' + directory)
  }
  return repositoryRoot
}

/*
 * Baseline diagnostics come from disk but the diff starts at HEAD. A dirty
 * baseline would let uncommitted edits change which errors the gate accepts.
 */
function readBaseCommit(baseWorktreePath: string, candidateWorktreePath: string): string {
  if (baseWorktreePath === candidateWorktreePath) {
    throw new Error('The PR base must be a separate worktree')
  }
  if (git(baseWorktreePath, 'status', '--porcelain', '--untracked-files=normal')) {
    throw new Error('The PR base has tracked or untracked changes')
  }
  return git(baseWorktreePath, 'rev-parse', 'HEAD').trim()
}

/** Decode NUL-separated Git paths without losing whitespace or skipping nested sources. */
export function changedModules(trackedPaths: string): string[] {
  return trackedPaths.split('\0').filter(file => /\.(?:[cm]?[jt]s|[jt]sx)$/u.test(file))
}

function listChangedModules(candidateWorktreePath: string, baseCommit: string): string[] {
  /*
   * Include staged additions and tracked edits. A rename is a new path and
   * cannot inherit diagnostics from the old location. Deleted files have no source.
   */
  const trackedPaths = git(
    candidateWorktreePath,
    'diff',
    '--name-only',
    '--no-renames',
    '--diff-filter=AMT',
    '-z',
    baseCommit,
    '--'
  )
  return changedModules(trackedPaths)
}

function reportFindings(moduleCount: number, findings: Finding[]): void {
  for (const {file, line, rule, message} of findings) {
    console.error(`${file}:${String(line)}`, rule, message)
  }
  console.log(moduleCount, 'changed files,', findings.length, 'new diagnostics')
  if (findings.length > 0) {
    process.exitCode = 1
  }
}

if (import.meta.main) {
  const [baseArgument, ...extraArguments] = process.argv.slice(2)
  if (baseArgument === undefined || baseArgument === '' || extraArguments.length > 0) {
    throw new Error('Usage: node scripts/qa/language/check.mts <clean-base-worktree>')
  }

  const baseWorktreePath = requireWorktreeRoot(baseArgument)
  const candidateWorktreePath = requireWorktreeRoot(process.cwd())
  const baseCommit = readBaseCommit(baseWorktreePath, candidateWorktreePath)
  const changedModulePaths = listChangedModules(candidateWorktreePath, baseCommit)
  const findings = await check(baseWorktreePath, candidateWorktreePath, changedModulePaths)
  reportFindings(changedModulePaths.length, findings)
}
