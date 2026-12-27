import {componentFindings, findingCode} from '../conform/character-quality.js'
import {commands} from './controls-protocol.js'
import {inspectFigure} from './inspect-figure.js'
import {z} from 'zod'

/**
 * @typedef {z.infer<typeof findingCode>} Code
 * @typedef {import('../conform/character-quality.js').Summary['component']} Component
 * @typedef {Extract<Component, {codes: readonly Code[]}>} Measured
 * @typedef {Readonly<{clear: readonly Code[], open: readonly Code[]}>} Run
 * @typedef {Readonly<{id: string, revision?: string, runs: readonly Run[], scope?: Measured['scope'], source: Measured['source'], version: number}>} History
 * @typedef {Readonly<Record<'added' | 'cleared' | 'firstMeasured' | 'returned', readonly Code[]>>} Changes
 * @typedef {Readonly<{history: History, status: 'first'}> | Readonly<{changes: Changes, history: History, status: 'compared'}> | Readonly<{reason: string, status: 'notComparable'}> | Readonly<{status: 'malformedHistory'}>} Result
 */

class Comparison {
  static limits = {latest: -1, one: 1, runs: 8, text: 256, version: 1}
  static codes = z.array(findingCode)
  static run = z.strictObject({clear: Comparison.codes, open: Comparison.codes}).refine(
    /**
     * @param {Run} stored - One stored run.
     * @returns {boolean} Whether each code has one state, listed once.
     */
    ({clear, open}) => new Set([...clear, ...open]).size === clear.length + open.length
  )
  static text = z.string().max(Comparison.limits.text)
  static history = z.strictObject({
    id: Comparison.text,
    revision: Comparison.text.optional(),
    runs: z.array(Comparison.run).min(Comparison.limits.one).max(Comparison.limits.runs),
    scope: z.strictObject({against: Comparison.text.nullable(), zone: Comparison.text.nullable()}).optional(),
    source: z.enum(['glb', 'editor']),
    version: z.literal(Comparison.limits.version)
  })
  /** @param {Measured} component - Current component. */
  constructor(component) {
    this.component = component
  }
  /**
   * @param {History} past - Valid history.
   * @param {boolean} stated - The caller says component and neighbor correspond.
   * @returns {string} Why the two cannot be compared, or empty.
   */
  refusal(past, stated) {
    const {id, revision, scope, source} = this.component
    if (past.source !== source || past.id !== id) {
      return 'Different source or component.'
    }
    // A GLB with invalid weights has no scope. All its neighbor checks are unknown, so any scope fits.
    if (past.scope && scope && (past.scope.against !== scope.against || past.scope.zone !== scope.zone)) {
      return 'Different neighbor or zone.'
    }
    if (!stated && (source !== 'glb' || typeof revision !== 'string' || past.revision !== revision)) {
      return 'Not the same GLB revision, and sameComponent is not set.'
    }
    return ''
  }
  /**
   * @param {readonly Run[]} runs - Earlier runs, possibly none.
   * @returns {{changes: Changes, now: Run}} What changed since the latest run, and the state to keep.
   */
  diff(runs) {
    const {codes: found, scope, unknown} = this.component,
      {against} = scope ?? {},
      // Without a requested neighbor, contact and penetration do not apply.
      applicable = findingCode.options.filter(
        code => against !== null || !['contact', 'penetration'].includes(code)
      ),
      before = runs.at(Comparison.limits.latest) ?? {clear: [], open: []},
      measured = applicable.filter(code => !unknown.includes(code)),
      present = applicable.filter(code => found.includes(code)),
      regressed = present.filter(code => before.clear.includes(code)),
      returned = regressed.filter(code => runs.some(earlier => earlier.open.includes(code)))
    return {
      changes: {
        added: regressed.filter(code => !returned.includes(code)),
        cleared: measured.filter(code => before.open.includes(code) && !found.includes(code)),
        firstMeasured: present.filter(code => !before.open.includes(code) && !before.clear.includes(code)),
        returned
      },
      // An unknown check keeps its earlier state.
      now: {
        clear: applicable.filter(
          code => !found.includes(code) && (measured.includes(code) || before.clear.includes(code))
        ),
        open: applicable.filter(
          code => found.includes(code) || (unknown.includes(code) && before.open.includes(code))
        )
      }
    }
  }
  /**
   * @param {Partial<History>} past - Comparable history, or empty on the first run.
   * @returns {Extract<Result, {status: 'compared'}>} Changes and the history to keep next.
   */
  advance({runs = [], scope}) {
    const {id, revision, source} = this.component,
      {changes, now} = this.diff(runs),
      anchor = scope ?? this.component.scope,
      /** @type {History} */
      history = {
        id,
        runs: [...runs, now].slice(-Comparison.limits.runs),
        source,
        version: Comparison.limits.version
      }
    return {
      changes,
      history: Object.assign(history, anchor && {scope: anchor}, typeof revision === 'string' && {revision}),
      status: 'compared'
    }
  }
  /**
   * @param {unknown} kept - What the caller kept, or nothing on the first run.
   * @param {boolean} stated - The caller says component and neighbor correspond.
   * @returns {Result} Comparison with that history.
   */
  resolve(kept, stated) {
    const parsed = Comparison.history.optional().safeParse(kept)
    if (!parsed.success) {
      return {status: 'malformedHistory'}
    }
    if (parsed.data) {
      const reason = this.refusal(parsed.data, stated)
      if (reason) {
        return {reason, status: 'notComparable'}
      }
      return this.advance(parsed.data)
    }
    return {history: this.advance({}).history, status: 'first'}
  }
}

/**
 * @typedef {Readonly<{against?: string, expectedLayout?: string, id: string, zone?: string}>} AuditRequest
 * @typedef {Readonly<{found: Readonly<{bounds?: unknown, layout?: string}>, id: string, report: unknown}>} AuditRead
 * @typedef {Readonly<{history?: unknown, sameComponent?: boolean}>} Earlier
 */

// Only the fields the audit result repeats. The whole report still goes to componentFindings.
const auditContract = 1,
  auditDetail = z.looseObject({layout: z.string().optional()}),
  auditEntry = z.looseObject({audit: auditDetail.optional(), worldBounds: z.unknown().optional()}),
  auditEnvelope = z.looseObject({rows: z.array(auditEntry)}),
  /**
   * @param {unknown} ctx - Editor state.
   * @param {AuditRequest} request - One component.
   * @returns {AuditRead} Its audit.
   * @type {(ctx: unknown, request: AuditRequest) => AuditRead}
   */
  auditFetch = (ctx, {against, expectedLayout, id, zone}) => {
    const audited = auditEnvelope.parse(inspectFigure(ctx, {against, audit: true, id, zone})),
      [{audit: {layout} = {}, worldBounds} = {}] = audited.rows,
      // The path may now hold another mesh, so nothing measured there is reported.
      changed = typeof expectedLayout === 'string' && typeof layout === 'string' && layout !== expectedLayout,
      message = 'The layout changed. Inspect this ID again.',
      read = {found: {bounds: worldBounds, layout}, id, report: audited}
    if (changed) {
      read.report = {rows: [], source: 'editor', unavailable: message, version: auditContract}
    }
    return read
  },
  /**
   * Audit one to four components of the open editor. Synchronous, so all are read at one moment.
   * @param {unknown} ctx - Editor state.
   * @param {unknown} query - Arguments of humanoit_audit_character.
   * @returns {object} Findings, and one summary per request in request order.
   * @type {(ctx: unknown, query: unknown) => object}
   */
  auditFigure = (ctx, query) => {
    const {components} = commands.humanoit_audit_character.inputSchema.parse(query),
      reads = components.map(request => auditFetch(ctx, request)),
      summary = componentFindings(reads.map(read => ({report: read.report}))),
      views = reads.map(({found, id}, index) => {
        const part = summary.components.at(index) ?? {},
          // An unknown ID has no row to take the ID from, so the requested one stays.
          /** @type {[string, unknown][]} */
          shown = [['id', id], ...Object.entries(part)]
        if (!('unavailable' in part)) {
          shown.push(...Object.entries(found))
        }
        return Object.fromEntries(shown)
      })
    return {
      components: views,
      findings: summary.findings,
      omitted: summary.omitted,
      source: 'editor',
      units: 'm',
      version: auditContract
    }
  },
  /**
   * Compare one `componentFindings` component with the caller's history. Neither input is changed.
   * @param {Component} component - Current component.
   * @param {Earlier} earlier - No history on the first run.
   * `sameComponent` states that component and neighbor correspond across two GLB files or editor reports.
   * @returns {Result} A new history only for `first` and `compared`. Otherwise keep the old one,
   * except after `malformedHistory`: leave out the history to start again.
   * @type {(component: Component, earlier: Earlier) => Result}
   */
  compareRun = (component, {history, sameComponent = false}) => {
    if ('unavailable' in component) {
      return {reason: 'The component is unavailable.', status: 'notComparable'}
    }
    return new Comparison(component).resolve(history, sameComponent)
  },
  /** What the caller holds between runs: the last known state of each check, oldest run first. */
  historySchema = Comparison.history

export {componentFindings} from '../conform/character-quality.js'
export {auditFigure, compareRun, historySchema}
