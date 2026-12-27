import {
  HalfFloatType,
  Material,
  Mesh,
  MeshBasicNodeMaterial,
  QuadMesh,
  RenderTarget,
  Scene,
  WebGPURenderer
} from 'three/webgpu'
import {
  abs,
  clamp,
  dot,
  exp,
  float,
  mix,
  Fn as shader,
  texture,
  step as threshold,
  uniform,
  uv,
  vec2,
  vec3
} from 'three/tsl'

import type Node from 'three/src/nodes/core/Node.js'
import {WebGPUPathTracer} from 'three-gpu-pathtracer/webgpu'

const centerTap = 0
const step = 1
const radius = 2
const kernelLimit = 5
const contrast = -52
const falloff = 0.32
const amount = 0.88

function eachTap(visit: (column: number, row: number, distance: number) => void): void {
  for (let row = -radius; row <= radius; row += step) {
    for (let column = -radius; column <= radius; column += step) {
      const distance = row * row + column * column
      if (distance > centerTap && distance <= kernelLimit) {
        visit(column, row, distance)
      }
    }
  }
}

const outer = 4
const positionWeight = -24_500
const colorWeight = 26
const materialWeight = 30
const minimumWeight = 0.0001
const minimumSupport = 1.3
const smoothing = 0.22
const maxSmooth = 0.86
const metalCutoff = 1.5

interface MotionPass {
  readonly world: RenderTarget
  readonly history: RenderTarget
  readonly spacing: Node<'float'>
}

function neighbors(visit: (column: number, row: number) => void): void {
  for (let row = -radius; row <= radius; row += radius) {
    for (let column = -radius; column <= radius; column += radius) {
      if (row !== centerTap || column !== centerTap) {
        visit(column, row)
      }
    }
  }
  visit(outer, centerTap)
  visit(-outer, centerTap)
  visit(centerTap, outer)
  visit(centerTap, -outer)
}

// Operate on accumulated radiance at presentation time only.
export class SurfaceFilter {
  readonly #buffer = new RenderTarget(step, step, {depthBuffer: false, type: HalfFloatType})
  readonly #material = new MeshBasicNodeMaterial()
  readonly #quad = new QuadMesh(this.#material)
  readonly #spacing = uniform(step)

  // An opaque guide cannot represent alpha coverage or multi-material meshes.
  public static canGuide(scene: unknown): boolean {
    if (!(scene instanceof Scene)) {
      return false
    }
    let supported = true
    scene.traverseVisible((mesh: unknown) => {
      if (mesh instanceof Mesh) {
        const material: unknown = mesh.material
        if (
          !(material instanceof Material) ||
          material.transparent ||
          material.alphaTest > centerTap ||
          material.alphaHash
        ) {
          supported = false
        }
      }
    })
    return supported
  }

  public static motion(read: () => MotionPass): Node<'vec3'> {
    const {history, world, spacing} = read()
    const base = texture(history.texture, uv()).rgb.max(centerTap).toVar()
    const point = texture(world.texture, uv()).toVar()
    const perceptual = base.sqrt().toVar()
    const sum = vec3(centerTap).toVar()
    const total = float(centerTap).toVar()
    neighbors((column, row) => {
      const at = uv().add(vec2(column, row).mul(spacing))
      const other = texture(world.texture, at).toVar()
      const pixel = texture(history.texture, at).rgb.max(centerTap).toVar()
      const delta = other.xyz.sub(point.xyz)
      const difference = pixel.sqrt().sub(perceptual)
      const edge = abs(other.a.sub(point.a)).mul(materialWeight)
      const weight = exp(
        dot(delta, delta).mul(positionWeight).sub(dot(difference, difference).mul(colorWeight)).sub(edge)
      ).toVar()
      sum.addAssign(pixel.mul(weight))
      total.addAssign(weight)
    })
    const support = clamp(total.sub(minimumSupport).mul(smoothing), centerTap, maxSmooth).mul(
      threshold(point.a, metalCutoff)
    )
    return mix(base, sum.div(total.max(minimumWeight)), support)
  }

  public constructor() {
    this.#material.colorNode = shader((): Node<'vec3'> => this.#filter())()
  }

  #filter(): Node<'vec3'> {
    const base = texture(this.#buffer.texture, uv()).rgb.max(centerTap).toVar()
    const center = base.sqrt().toVar()
    const sum = base.toVar()
    const weight = float(step).toVar()
    eachTap((column, row, distance) => {
      const at = uv().add(vec2(column, row).mul(this.#spacing))
      const pixel = texture(this.#buffer.texture, at).rgb.max(centerTap).toVar()
      const delta = pixel.sqrt().sub(center).toVar()
      const factor = exp(
        dot(delta, delta)
          .mul(contrast)
          .sub(distance * falloff)
      ).toVar()
      sum.addAssign(pixel.mul(factor))
      weight.addAssign(factor)
    })
    return mix(base, sum.div(weight), amount)
  }

  public draw(renderer: unknown, side: number, tracer: unknown): void {
    if (!(renderer instanceof WebGPURenderer) || !(tracer instanceof WebGPUPathTracer)) {
      throw new TypeError('WebGPU required')
    }
    const previous = renderer.getRenderTarget()
    try {
      this.#spacing.value = step / side
      this.#buffer.setSize(side, side)
      tracer.renderTo(this.#buffer, {output: 'accumulated', resize: false})
      this.#quad.render(renderer)
    } finally {
      renderer.setRenderTarget(previous)
    }
  }
  public dispose(): void {
    this.#buffer.dispose()
    this.#material.dispose()
  }
}
