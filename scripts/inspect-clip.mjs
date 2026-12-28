import {componentFindings} from '../src/conform/character-quality.js'
import {geometryQuery} from '../src/automation/controls-protocol.js'
import {glbScene} from '../src/conform/geometry.js'
import {label} from '../src/conform/inspection.js'
import {z} from 'zod'

/**
 * @typedef {Readonly<ArrayLike<number> & {byteLength: number}>} Bytes
 * @typedef {(bytes: unknown, query: Readonly<object>) => unknown} Inspect
 * @typedef {Readonly<{id: string}>} Component
 * @typedef {Readonly<{bytes: Bytes, components: readonly Component[], inspect: Inspect}>} Source
 * @typedef {Readonly<{clip: number, time: number}>} Instant
 */
const {against, id: optionalId, limits, zone} = geometryQuery.shape,
  LIMITS = {components: 4, times: 8},
  authored = z.object({extras: z.looseObject({role: z.unknown()}).optional().catch(undefined)}),
  clearanceSchema = z.object({
    deepest: z.object({distance: z.number()}).nullish(),
    insideSamples: z.number().nullish(),
    triangleContact: z.boolean().nullish()
  }),
  auditSchema = z.object({
    clearance: clearanceSchema.nullish(),
    limits: z.object({checks: z.array(z.object({code: z.string(), observed: z.unknown()}))}).optional()
  }),
  // Measurements repeated from one inspector row.
  rowSchema = z.object({
    audit: auditSchema.optional(),
    maxEdgeLengthChange: z.number().nullish(),
    skin: z.unknown(),
    topology: z.object({degenerate: z.number()}).optional(),
    // Absent when the part cannot be posed, as with invalid skin weights.
    worldBounds: z.unknown().default(null)
  }),
  envelope = z.object({rows: z.array(rowSchema)}),
  // The sampler checks the clip and each time, so a bad one costs only its own sample.
  requestSchema = z.strictObject({
    animation: z
      .strictObject({clip: z.number(), times: z.array(z.number()).nonempty().max(LIMITS.times)})
      .optional(),
    components: z
      .array(z.strictObject({against, id: optionalId.unwrap(), limits, zone}))
      .nonempty()
      .max(LIMITS.components)
  }),
  tree = z.object({
    meshes: z.array(authored).default([]),
    nodes: z.array(authored.extend({mesh: z.number().optional()}))
  }),
  /** @type {(report: unknown) => object} */
  measured = report => {
    const found = envelope.parse(report).rows.at(0)
    if (!found) {
      return {}
    }
    const {audit, maxEdgeLengthChange = null, skin, topology, worldBounds: bounds} = found,
      clearance = audit?.clearance,
      attachment = audit?.limits?.checks.find(({code}) => code === 'attachment'),
      apart = clearance?.triangleContact === false && clearance.insideSamples === 0
    return {
      ...(attachment && {attachmentDistance: attachment.observed}),
      bounds,
      contact: clearance?.triangleContact ?? null,
      degenerateFaces: topology?.degenerate ?? null,
      // An unskinned part is compared under its own node transform, so scaling it would read as zero.
      maxEdgeLengthChange: typeof skin === 'object' && skin !== null ? maxEdgeLengthChange : null,
      sampledDepth: clearance?.deepest?.distance ?? (apart ? 0 : null)
    }
  },
  /** @type {(source: Source, animation?: Instant) => {components: object[], findings: unknown, omitted: number}} */
  moment = ({bytes, components, inspect}, animation) => {
    const reports = components.map(part => inspect(bytes, {...part, animation, audit: true})),
      {components: parts, findings, omitted} = componentFindings(reports.map(report => ({report})))
    return {
      components: parts.map((part, at) => {
        const named = Object.assign({id: components.at(at)?.id}, part)
        return Object.assign(named, !('unavailable' in part) && measured(reports.at(at)))
      }),
      findings,
      omitted
    }
  },
  /** @type {(source: Source, animation: Readonly<{clip: number, times: readonly number[]}>) => object[]} */
  sweep = (source, {clip, times}) => {
    const frames = z.array(z.looseObject({})).parse([])
    for (const time of times) {
      try {
        frames.push({time, ...moment(source, {clip, time})})
      } catch {
        // The same bytes and components already gave the static report, so the sample is at fault.
        return [...frames, {time, unavailable: 'Invalid or unsupported clip, time or channel.'}]
      }
    }
    return frames
  },
  /** @type {(bytes: Bytes, components: readonly Component[]) => (string | null)[]} */
  roles = (bytes, components) => {
    const {meshes, nodes} = tree.parse(glbScene(bytes).raw)
    return components.map(({id}) => {
      const node = nodes.at(Number(/^node:(\d+)\/primitive:\d+$/u.exec(id)?.at(1) ?? nodes.length)),
        mesh = meshes.at(node?.mesh ?? meshes.length)
      return label(node?.extras?.role ?? mesh?.extras?.role)
    })
  },
  /** @type {(source: Source, animation?: Readonly<{clip: number, times: readonly number[]}>) => object} */
  inspectComponents = (source, animation) => {
    const authoredRoles = roles(source.bytes, source.components),
      still = moment(source)
    return {
      ...still,
      components: still.components.map((part, at) =>
        Object.assign(part, !('unavailable' in part) && {role: authoredRoles.at(at)})
      ),
      ...(animation && {clip: animation.clip, frames: sweep(source, animation)}),
      source: 'glb',
      units: 'm',
      version: 1
    }
  },
  /** @type {(bytes: Bytes, input: unknown, inspect: Inspect) => unknown} */
  inspectSelection = (bytes, input, inspect) => {
    const query = z.looseObject({}).parse(input)
    if (!('components' in query)) {
      return inspect(bytes, query)
    }
    const {animation, components} = requestSchema.parse(query)
    return inspectComponents({bytes, components, inspect}, animation)
  }

export {inspectSelection}
