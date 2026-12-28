import {
  Camera,
  HalfFloatType,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardMaterial,
  NearestFilter,
  NoBlending,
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
  normalView,
  positionWorld,
  Fn as shader,
  step,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4
} from 'three/tsl'
import type Node from 'three/src/nodes/core/Node.js'
import {SurfaceFilter} from './surface-filter.ts'
import {WebGPUPathTracer} from 'three-gpu-pathtracer/webgpu'

const zero = 0
const one = 1
const half = 0.5
const minimum = 0.0001
const epsilon = 0.00001
const squaredTolerance = 0.000009
const planePenalty = -170_000
const pixelPenalty = 0.2
const edgePenalty = 9
const blue = 0.0722
const green = 0.7152
const red = 0.2126
const angle = 0.16
const metalTag = 2
const historyMix = 0.75
const guidePenalty = -1.4
const limitScale = 0.94
const limitFloor = 0.09

function contrast(source: unknown): Node<'float'> {
  if (!(source instanceof MeshStandardMaterial)) {
    throw new TypeError('Expected PBR material')
  }
  let albedo: Node<'vec3'> = uniform(source.color.clone()).rgb
  let metallic: Node<'float'> = uniform(source.metalness)
  if (source.map) {
    albedo = texture(source.map).rgb.mul(albedo)
  }
  if (source.metalnessMap) {
    metallic = texture(source.metalnessMap).b.mul(metallic)
  }
  return dot(albedo.max(zero), vec3(red, green, blue))
    .sqrt()
    .add(step(half, metallic).mul(metalTag))
}
function guide(material: unknown): MeshBasicNodeMaterial {
  const pass = new MeshBasicNodeMaterial({blending: NoBlending})
  let value: Node<'float'> = float(one)
  if (material instanceof MeshStandardMaterial) {
    pass.side = material.side
    value = contrast(material)
  }
  pass.fragmentNode = vec4(positionWorld, value.add(abs(normalView.z).mul(angle)))
  return pass
}

function isMesh(value: unknown): value is Mesh {
  return value instanceof Mesh
}
function isScene(value: unknown): value is Scene {
  return value instanceof Scene
}

function color(): RenderTarget {
  return new RenderTarget(one, one, {depthBuffer: false, type: HalfFloatType})
}
function points(): RenderTarget {
  return new RenderTarget(one, one, {magFilter: NearestFilter, minFilter: NearestFilter, type: HalfFloatType})
}

interface Pass {
  readonly world: RenderTarget
  readonly history: RenderTarget
  readonly blend: MeshBasicNodeMaterial
  readonly display: MeshBasicNodeMaterial
  readonly compose: QuadMesh
  readonly present: QuadMesh
}
function makePass(): Pass {
  const blend = new MeshBasicNodeMaterial()
  const display = new MeshBasicNodeMaterial()
  return {
    blend,
    compose: new QuadMesh(blend),
    display,
    history: color(),
    present: new QuadMesh(display),
    world: points()
  }
}

interface Snapshot {
  readonly scene: unknown
  readonly camera: unknown
}

function kernel(visit: (column: number, row: number) => void): void {
  for (let row = -one; row <= one; row += one) {
    for (let column = -one; column <= one; column += one) {
      visit(column, row)
    }
  }
}

export class PreviewFilter {
  readonly #raw = color()
  readonly #first = makePass()
  readonly #second = makePass()
  readonly #guides = new Map<Mesh, {source: Mesh['material']; replacement: MeshBasicNodeMaterial}>()
  readonly #scene: Scene
  readonly #camera: Camera
  readonly #renderer: WebGPURenderer
  readonly #previous = uniform(new Matrix4())
  readonly #valid = uniform(zero)
  readonly #spacing = uniform(one)
  #current = this.#first

  public constructor(subject: Snapshot, renderer: unknown) {
    const {scene, camera} = subject
    if (!(renderer instanceof WebGPURenderer) || !isScene(scene) || !(camera instanceof Camera)) {
      throw new TypeError('Expected WebGPU and a posed scene and camera')
    }
    this.#renderer = renderer
    this.#scene = scene
    this.#camera = camera
    scene.traverseVisible((mesh: unknown) => {
      if (isMesh(mesh)) {
        this.#guides.set(mesh, {replacement: guide(mesh.material), source: mesh.material})
      }
    })
    this.#connect(true)
    this.#connect(false)
  }

  #pass(first: boolean): Pass {
    if (first) {
      return this.#first
    }
    return this.#second
  }
  #connect(first: boolean): void {
    const current = this.#pass(first)
    current.blend.fragmentNode = shader((): Node<'vec4'> => this.#combine(first))()
    current.display.colorNode = shader((): Node<'vec3'> =>
      SurfaceFilter.motion(() => ({history: current.history, spacing: this.#spacing, world: current.world}))
    )()
  }

  #spatial(first: boolean): Node<'vec3'> {
    const current = this.#pass(first)
    const point = texture(current.world.texture, uv()).toVar()
    const sum = vec3(zero).toVar()
    const total = float(zero).toVar()
    kernel((column, row) => {
      const at = uv().add(vec2(column, row).mul(this.#spacing))
      const other = texture(current.world.texture, at).toVar()
      const delta = other.xyz.sub(point.xyz)
      const distance = column * column + row * row
      const edge = abs(other.a.sub(point.a)).mul(edgePenalty)
      const weight = exp(
        dot(delta, delta)
          .mul(planePenalty)
          .sub(distance * pixelPenalty)
          .sub(edge)
      ).toVar()
      sum.addAssign(texture(this.#raw.texture, at).rgb.max(zero).mul(weight))
      total.addAssign(weight)
    })
    return sum.div(total.max(minimum)).toVar()
  }

  // Reproject immutable snapshot positions. Reject disocclusions and stale background.
  #reproject(first: boolean): {blend: Node<'float'>; prior: Node<'vec3'>} {
    const point = texture(this.#pass(first).world.texture, uv()).toVar()
    const clip = this.#previous.mul(vec4(point.xyz, one)).toVar()
    const coord = clip.xy.div(clip.w.max(minimum)).mul(vec2(half, -half)).add(half).toVar()
    const old = texture(this.#pass(!first).world.texture, coord).toVar()
    const delta = old.xyz.sub(point.xyz)
    const inside = step(zero, coord.x)
      .mul(step(coord.x, one))
      .mul(step(zero, coord.y))
      .mul(step(coord.y, one))
      .mul(step(minimum, clip.w))
    const keep = this.#valid
      .mul(inside)
      .mul(step(epsilon, dot(point.xyz, point.xyz)))
      .mul(step(epsilon, dot(old.xyz, old.xyz)))
      .mul(step(dot(delta, delta), squaredTolerance))
    const edge = abs(old.a.sub(point.a)).mul(guidePenalty)
    const blend = keep.mul(historyMix).mul(exp(edge))
    return {blend, prior: texture(this.#pass(!first).history.texture, coord).rgb}
  }

  #combine(first: boolean): Node<'vec4'> {
    const {blend, prior} = this.#reproject(first)
    const now = this.#spatial(first)
    const radius = now.mul(limitScale).add(limitFloor)
    const safe = clamp(prior, now.sub(radius), now.add(radius))
    return vec4(mix(now, safe, blend), one)
  }

  // True while the next composed frame may blend with the previous one.
  public get valid(): boolean {
    return this.#valid.value !== zero
  }

  public reset(): void {
    this.#valid.value = zero
  }
  #resize(side: number): void {
    if (this.#raw.width !== side) {
      this.reset()
      this.#spacing.value = one / side
      for (const target of [
        this.#raw,
        this.#first.world,
        this.#second.world,
        this.#first.history,
        this.#second.history
      ]) {
        target.setSize(side, side)
      }
    }
  }
  #guide(key: 'source' | 'replacement'): void {
    for (const [mesh, materials] of this.#guides) {
      mesh.material = materials[key]
    }
  }

  #draw(): void {
    const previous = this.#renderer.getRenderTarget()
    try {
      this.#renderer.setRenderTarget(this.#current.world)
      this.#guide('replacement')
      this.#renderer.render(this.#scene, this.#camera)
      this.#renderer.setRenderTarget(this.#current.history)
      this.#current.compose.render(this.#renderer)
    } finally {
      this.#guide('source')
      this.#renderer.setRenderTarget(previous)
    }
    this.#current.present.render(this.#renderer)
  }

  public draw(side: number, tracer: unknown): void {
    if (!(tracer instanceof WebGPUPathTracer)) {
      throw new TypeError('Expected a path tracer')
    }
    this.#resize(side)
    tracer.renderTo(this.#raw, {output: 'accumulated', resize: false})
    this.#draw()
    this.#previous.value.multiplyMatrices(this.#camera.projectionMatrix, this.#camera.matrixWorldInverse)
    this.#valid.value = one
    this.#current = this.#pass(this.#current !== this.#first)
  }

  public dispose(): void {
    for (const stage of [this.#first, this.#second]) {
      stage.world.dispose()
      stage.history.dispose()
      stage.blend.dispose()
      stage.display.dispose()
    }
    this.#raw.dispose()
    for (const {replacement} of this.#guides.values()) {
      replacement.dispose()
    }
  }
}
