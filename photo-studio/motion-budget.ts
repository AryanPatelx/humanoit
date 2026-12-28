interface CompletionQueue {
  readonly onSubmittedWorkDone: () => Promise<void>
}

function isQueue(value: unknown): value is CompletionQueue {
  return (
    value instanceof Object &&
    'onSubmittedWorkDone' in value &&
    typeof value.onSubmittedWorkDone === 'function'
  )
}

const warmup = 4
const sampleCount = 20
const headroom = 0.85
const overload = 1.15
const recovery = 8
const requiredWindows = 2
const fineThreshold = 160
const fineStep = 16
const standardStep = 32
const floor = 80
const compactHold = 128
const sustainedWindows = 3
const maxIncrease = 1.5
const maxDecrease = 0.7
const thirty = 28
const sixty = 14
const zero = 0
const one = 1
const stallTime = 200
const stallFrames = 5
const slowNote =
  'Warning: this device is too slow for smooth ray tracing. Turn off Advanced RT for the lighter Classic preview.'
const otherNote =
  "Warning: this device can't keep up with the selected motion target. Try 30 FPS, or turn off Advanced RT for the lighter Classic preview."

function stepSize(side: number): number {
  if (side <= fineThreshold) {
    return fineStep
  }
  return standardStep
}

function frameTime(mode: string): number {
  if (mode === '60') {
    return sixty
  }
  if (mode === 'max') {
    return zero
  }
  return thirty
}
const desktopLimit = 640
const compactLimit = 256
const standardSize = 512
const largeSize = 1024
const compactStart = 128
const minimumWork = 6
const maximumWork = 8

function initialSide(mode: string, compact: boolean, cap: number): number {
  if (mode === 'max') {
    return cap
  }
  if (compact) {
    return compactStart
  }
  return compactLimit
}

// Validate the DOM values before allocating any render targets.
export class MotionBudget {
  readonly #cap: number
  readonly #target: number
  #count = zero
  #highest = zero
  #second = zero
  #skip = warmup
  #fast = zero
  #cooldown = zero
  #missed = zero
  #stalled = zero
  #slowRun = zero
  readonly #hold: number = floor
  #side: number
  #units: number = minimumWork

  public constructor(mode: string, size: number, compact: boolean) {
    if (!['30', '60', 'max'].includes(mode) || ![standardSize, largeSize].includes(size)) {
      throw new RangeError('Invalid preview mode or size')
    }
    this.#target = frameTime(mode)
    this.#cap = Math.min(size, desktopLimit)
    if (compact) {
      this.#cap = compactLimit
    }
    if (compact && this.#target === thirty) {
      this.#hold = compactHold
    }
    this.#side = initialSide(mode, compact, this.#cap)
    if (mode === 'max') {
      this.#units = maximumWork
    }
  }

  // A frame measurement includes pending work on the same WebGPU submission queue.
  public static queue(backend: unknown): CompletionQueue {
    if (
      backend instanceof Object &&
      'device' in backend &&
      backend.device instanceof Object &&
      'queue' in backend.device &&
      isQueue(backend.device.queue)
    ) {
      return backend.device.queue
    }
    throw new TypeError('Expected a GPU queue')
  }

  public get side(): number {
    return this.#side
  }

  public get units(): number {
    return this.#units
  }

  // Set by stalled frames, or by slow windows at the smallest preview. #evaluate clears each.
  public get warning(): string {
    if (this.#stalled < stallFrames && this.#missed < requiredWindows) {
      return ''
    }
    if (this.#target === thirty) {
      return slowNote
    }
    return otherNote
  }

  #reset(): void {
    this.#skip = warmup
    this.#fast = zero
    this.#clear()
  }

  #clear(): void {
    this.#count = zero
    this.#highest = zero
    this.#second = zero
  }

  // Pixel work grows with area. Bound steps to avoid oscillating after a slow frame.
  #resize(p95: number, slow: boolean): number {
    const side = this.#side
    const grid = stepSize(side)
    const scale = Math.max(maxDecrease, Math.min(maxIncrease, Math.sqrt(this.#target / p95)))
    const next = Math.round((side * scale) / grid) * grid
    if (slow) {
      // Short spikes must not take compact 30 FPS below 128 px. Sustained load still can.
      let bottom = floor
      if (this.#slowRun < sustainedWindows) {
        bottom = Math.min(side, this.#hold)
      }
      return Math.max(bottom, Math.min(side - grid, next))
    }
    return Math.min(this.#cap, Math.max(side + grid, next))
  }

  #adjust(p95: number, slow: boolean): void {
    const side = this.#side
    const units = this.#units
    // Reduce path work first because resizing invalidates temporal history.
    if (slow && units > minimumWork) {
      this.#units -= one
    } else if (!slow && side === this.#cap) {
      this.#units = Math.min(maximumWork, units + one)
    } else {
      this.#side = this.#resize(p95, slow)
    }
    if (side !== this.#side || units !== this.#units) {
      this.#reset()
      if (slow) {
        this.#cooldown = recovery
      }
    }
  }

  #evaluate(p95: number): void {
    if (p95 < this.#target * headroom) {
      this.#fast += one
    } else {
      this.#fast = zero
    }
    if (this.#cooldown > zero) {
      this.#cooldown -= one
    }
    const slow = p95 > this.#target * overload
    if (slow) {
      this.#slowRun += one
    } else {
      this.#slowRun = zero
    }
    if (slow && this.#side === floor) {
      this.#missed += one
    } else if (p95 <= this.#target) {
      this.#missed = zero
    }
    // A recovered window ends a stall; the floor rule above decides whether a warning is still due.
    if (p95 <= stallTime) {
      this.#stalled = zero
    }
    if (slow || (this.#fast >= requiredWindows && this.#cooldown === zero)) {
      this.#adjust(p95, slow)
    }
  }

  // For 20 observations the nearest-rank 95th percentile is the second largest.
  #record(ms: number): void {
    this.#second = Math.max(this.#second, Math.min(ms, this.#highest))
    this.#highest = Math.max(ms, this.#highest)
    this.#count += one
    if (this.#count === sampleCount) {
      this.#evaluate(this.#second)
      this.#clear()
    }
  }

  // Very slow devices must not wait for whole windows. In Maximum this is the only warning.
  #watch(ms: number): void {
    if (ms > stallTime) {
      this.#stalled += one
    } else if (this.#stalled < stallFrames) {
      this.#stalled = zero
    }
  }

  // Wall time includes filtering and queue completion. Ignore hidden tabs and warm-up.
  public observe(ms: number, visible: boolean): void {
    if (!visible || !Number.isFinite(ms) || ms <= zero) {
      this.#reset()
      return
    }
    if (this.#skip > zero) {
      this.#skip -= one
      return
    }
    this.#watch(ms)
    if (this.#target !== zero) {
      this.#record(ms)
    }
  }
}
