const absent = -1,
  checkHeader = (view: Readonly<Pick<DataView, 'getUint32'>>): void => {
    const chunk = 0x49_48_44_52,
      chunkOffset = 12,
      first = 0,
      heightOffset = 20,
      ihdrLength = 13,
      lengthOffset = 8,
      limit = 512,
      minimum = 32,
      png = 2_303_741_511,
      second = 4,
      tail = 218_765_834,
      widthOffset = 16
    if (
      view.getUint32(first) !== png ||
      view.getUint32(second) !== tail ||
      view.getUint32(lengthOffset) !== ihdrLength ||
      view.getUint32(chunkOffset) !== chunk
    ) {
      throw new Error('Invalid marking PNG.')
    }
    if (
      view.getUint32(widthOffset) < minimum ||
      view.getUint32(widthOffset) > limit ||
      view.getUint32(widthOffset) !== view.getUint32(heightOffset)
    ) {
      throw new Error('Choose a square PNG marking from 32 to 512 pixels.')
    }
  },
  checkMark = (bytes: unknown): void => {
    const budget = 2_097_152,
      header = 33
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > budget || bytes.byteLength < header) {
      throw new Error('Choose a PNG up to 2 MiB for the body marking.')
    }
    checkHeader(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  },
  collarChannels = 2,
  origin = 0,
  slotName = 'mapBodyMark',
  tools = {
    absent,
    alphaSlot(layers: readonly string[], attachments: unknown): string | undefined {
      return layers.find(
        key => key === slotName || (key.startsWith('mapChest') && tools.hasCollar(attachments, key))
      )
    },
    append(
      ctx: unknown,
      tile: string,
      input: {
        readonly rows: readonly unknown[]
        readonly field: (ctx: unknown, tile: string, key: string) => unknown
      }
    ): void {
      if (
        tile === 'Body' &&
        ctx instanceof Object &&
        's' in ctx &&
        'runtime' in ctx &&
        tools.supported(ctx.s, ctx.runtime) &&
        Array.isArray(input.rows)
      ) {
        const row = input.field(ctx, tile, 'Mark')
        if (row instanceof globalThis.HTMLElement) {
          const name = row.querySelector('span')
          if (name) {
            name.textContent = 'Forearm marking'
          }
          input.rows.push(row)
        }
      }
    },
    backdrop(ctx: unknown, key: unknown, mask: unknown): void {
      if (
        (typeof mask !== 'string' || mask === slotName) &&
        key !== slotName &&
        ctx instanceof globalThis.CanvasRenderingContext2D
      ) {
        ctx.fillRect(origin, origin, ctx.canvas.width, ctx.canvas.height)
      }
    },
    bindChannels(
      uniforms: Readonly<
        Record<
          'customChest' | 'customKnit' | 'customCollar',
          {readonly value: {readonly fromArray: (values: readonly number[], offset: number) => unknown}}
        >
      >,
      ids: readonly number[]
    ): void {
      const stride = 3
      uniforms.customChest.value.fromArray(ids, origin)
      uniforms.customKnit.value.fromArray(ids, stride)
      uniforms.customCollar.value.fromArray(ids, stride * collarChannels)
    },
    bytes(slot: unknown, bytes: unknown): Uint8Array {
      if (bytes === false) {
        throw new Error('Superseded texture request.')
      }
      if (bytes instanceof ArrayBuffer) {
        return tools.bytes(slot, new Uint8Array(bytes))
      }
      if (slot === slotName) {
        checkMark(bytes)
      }
      if (!(bytes instanceof Uint8Array)) {
        throw new TypeError('Invalid texture bytes.')
      }
      return bytes
    },
    collarChannels,
    collarIndex(atlas: unknown): number {
      if (
        atlas instanceof Object &&
        'mask' in atlas &&
        typeof atlas.mask === 'number' &&
        atlas.mask !== tools.index(atlas)
      ) {
        return atlas.mask
      }
      return absent
    },
    file(slot: unknown, input: unknown): File {
      const budget = 2_097_152
      if (!(input instanceof globalThis.File) || (slot === slotName && input.size > budget)) {
        throw new Error('Choose a PNG up to 2 MiB for the body marking.')
      }
      return input
    },
    hasCollar(attachments: unknown, key: string): boolean {
      if (!(attachments instanceof Object)) {
        return false
      }
      const item: unknown = Reflect.get(attachments, key)
      return item instanceof Object && 'collar' in item && item.collar === true
    },
    index(atlas: unknown): number {
      if (
        atlas instanceof Object &&
        'indices' in atlas &&
        atlas.indices instanceof Object &&
        'mapBodyMark' in atlas.indices &&
        typeof atlas.indices.mapBodyMark === 'number'
      ) {
        return atlas.indices.mapBodyMark
      }
      return absent
    },
    layers(keys: readonly string[], items: unknown): string[] {
      return keys.filter(key => items instanceof Object && Boolean(Reflect.get(items, key)))
    },
    metadata(ctx: unknown, slot: unknown, dimensions: unknown): void {
      if (!(dimensions instanceof Object)) {
        throw new TypeError('Missing texture dimensions.')
      }
      if (slot === slotName) {
        Object.assign(dimensions, {chart: 'body-1002'})
      } else if (ctx instanceof Object && 'runtime' in ctx && tools.native(ctx.runtime)) {
        Object.assign(dimensions, {chart: 'petite-v1'})
      }
    },
    native(runtime: unknown): boolean {
      return (
        runtime instanceof Object &&
        'root' in runtime &&
        runtime.root instanceof Object &&
        'nativeOnly' in runtime.root &&
        runtime.root.nativeOnly === true
      )
    },
    nativeProject(state: unknown, runtime: unknown): boolean {
      if (!(state instanceof Object && 'attachments' in state && state.attachments instanceof Object)) {
        return false
      }
      if ('mapBodyMark' in state.attachments) {
        const mark = state.attachments.mapBodyMark
        if (
          !tools.supported(state, runtime) ||
          !(mark instanceof Object && 'chart' in mark && mark.chart === 'body-1002')
        ) {
          throw new Error('Forearm marking requires the original Body 1002 layout.')
        }
      }
      return tools.native(runtime) && Object.keys(state.attachments).some(key => key.startsWith('map'))
    },
    origin,
    size(layers: readonly string[], items: unknown): number {
      const field = 2048,
        single = 1
      if ((layers.length === single && layers.includes(slotName)) || layers.length === origin) {
        return field
      }
      return Math.max(
        ...layers.map((key): number => {
          if (!(items instanceof Object)) {
            throw new TypeError('Missing layers.')
          }
          const item: unknown = Reflect.get(items, key)
          if (
            item instanceof Object &&
            'width' in item &&
            'height' in item &&
            typeof item.width === 'number' &&
            typeof item.height === 'number'
          ) {
            return Math.max(item.width, item.height)
          }
          throw new Error('Invalid layer dimensions.')
        })
      )
    },
    slot: slotName,
    supported(state: unknown, runtime: unknown): boolean {
      return (
        state instanceof Object &&
        'engine' in state &&
        state.engine === 'epic' &&
        runtime instanceof Object &&
        'root' in runtime &&
        runtime.root instanceof Object &&
        !tools.native(runtime)
      )
    },
    surface(
      ctx: unknown,
      tile: string,
      field: (ctx: unknown, tile: string, key: string) => unknown
    ): (key: string) => unknown {
      return (key: string): unknown => field(ctx, tile, key)
    }
  }
export default tools
