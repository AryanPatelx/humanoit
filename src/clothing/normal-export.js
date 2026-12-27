/**
 * @typedef {{readonly dispose: () => void}} Resource
 * @typedef {{readonly values: () => Iterable<Resource>, readonly add:(value:Resource)=>unknown}} Owned
 * @typedef {{readonly cache: Pick<Owned,'values'>, readonly fitted: Owned, readonly maps: Owned}} Owners
 * @typedef {{readonly value: number}} Scalar
 * @typedef {{readonly value: boolean}} Flag
 * @typedef {{readonly width:number, readonly height:number, readonly data?:unknown}} ImageSize
 * @typedef {{readonly value:{readonly image?:ImageSize}|null}} MapInput
 * @typedef {{readonly g_twill?:{readonly value:object|null},readonly g_builtinWeave: Flag, readonly g_normalMapSet: Flag, readonly g_weaveNormalMapSet: Flag, readonly g_normalStrength:Scalar, readonly g_weaveNormalStrength:Scalar, readonly g_mapScale:Scalar, readonly g_weaveTiling:Scalar, readonly g_rotation:Scalar, readonly g_normalMap:MapInput, readonly g_weaveNormalMap:MapInput}} Controls
 * @typedef {{readonly count:number, readonly getX:(i:number)=>number, readonly getY:(i:number)=>number}} UV
 * @typedef {{readonly attributes:{readonly uv:UV}}} Cut
 * @typedef {{readonly width:number, readonly height:number, readonly data:ArrayLike<number>, readonly offset:(x:number,y:number)=>number}} Pixels
 * @typedef {{readonly minX:number,readonly minY:number,readonly spanX:number,readonly spanY:number}} Bounds
 * @typedef {{readonly data: Uint8Array,readonly width:number,readonly height:number}} Bake
 * @typedef {{readonly set:(x:number,y:number)=>void}} Pair
 * @typedef {Resource & {name:string, minFilter:number,magFilter:number,generateMipmaps:boolean,needsUpdate:boolean,readonly repeat:Pair,readonly offset:Pair}} Texture
 * @typedef {{readonly DataTexture:new (bytes:Uint8Array,width:number,height:number)=>Texture,readonly LinearFilter:number,readonly LinearMipmapLinearFilter:number}} Library
 * @typedef {Resource & {normalMap:Texture,readonly normalScale:{setScalar:(n:number)=>void}}} Material
 * @typedef {{readonly clone:()=>Material}} Base
 * @typedef {{readonly garmentUniforms:(src:unknown)=>Controls | undefined, readonly texturePixels:(src:unknown)=>Pixels | null, readonly portable:(src:unknown, geometry:unknown)=>{readonly clone:()=>Material}, readonly knit:(src:unknown, geometry:unknown, options:unknown)=>unknown}} Tools
 */
// Bound readback to 4 megapixels per source and retained RGBA8 bakes to 32 MiB per export.
// Additional cuts keep the original surface fallback. High-frequency detail may soften at the edge cap.
const limit = {
    bakes: 8,
    byte: 255,
    center: 0.5,
    channels: 4,
    degrees: 180,
    edge: 1024,
    green: 1,
    halfByte: 127.5,
    one: 1,
    red: 0,
    samples: 2,
    source: 4_194_304
  },
  normals = {
    /** @type {(inputs:Controls)=>boolean} */
    active(inputs) {
      const scales = [
        inputs.g_mapScale.value,
        inputs.g_weaveTiling.value,
        inputs.g_weaveNormalStrength.value,
        inputs.g_normalStrength.value
      ]
      return (
        scales.every(value => Number.isFinite(value) && value > limit.red) &&
        Number.isFinite(inputs.g_rotation.value) &&
        inputs.g_normalMapSet.value &&
        inputs.g_weaveNormalMapSet.value &&
        !inputs.g_builtinWeave.value &&
        (!inputs.g_twill || inputs.g_twill.value === null)
      )
    },
    /** @type {(inputs:Controls, area:Bounds, maps:Readonly<{surface:Pixels,weave:Pixels}>)=>Bake} */
    bake(inputs, area, maps) {
      // Approximate the shader at texel centers. Surface strength scales both signed slopes.
      const {surface, weave} = maps,
        angle = (inputs.g_rotation.value * Math.PI) / limit.degrees,
        cos = Math.cos(angle),
        detail = inputs.g_weaveNormalStrength.value,
        rate =
          limit.samples *
          Math.max(
            Math.max(surface.width, surface.height) * inputs.g_mapScale.value,
            Math.max(weave.width, weave.height) * inputs.g_weaveTiling.value
          ),
        ridges = normals.sampler(surface, inputs.g_mapScale.value),
        rows = Math.min(limit.edge, Math.ceil(area.spanY * rate)),
        scale = inputs.g_normalStrength.value,
        sin = Math.sin(angle),
        threads = normals.sampler(weave, inputs.g_weaveTiling.value),
        width = Math.min(limit.edge, Math.ceil(area.spanX * rate)),
        written = new Uint8Array(width * rows * limit.channels)
      for (let row = limit.red; row < rows; row += limit.one) {
        const vv = area.minY + ((row + limit.center) * area.spanY) / rows
        for (let column = limit.red; column < width; column += limit.one) {
          const coord = area.minX + ((column + limit.center) * area.spanX) / width,
            grainX = cos * coord - sin * vv,
            grainY = sin * coord + cos * vv,
            nx = scale * (ridges(grainX, grainY, limit.red) + threads(grainX, grainY, limit.red) * detail),
            ny =
              scale * (ridges(grainX, grainY, limit.green) + threads(grainX, grainY, limit.green) * detail),
            weight = limit.halfByte / Math.hypot(nx, ny, limit.one)
          // Rotate slopes back into exported tangents. Mirroring stays in tangent.w.
          written.set(
            [
              Math.round(limit.halfByte + weight * (cos * nx + sin * ny)),
              Math.round(limit.halfByte + weight * (cos * ny - sin * nx)),
              Math.round(limit.halfByte + weight),
              limit.byte
            ],
            (row * width + column) * limit.channels
          )
        }
      }
      return {data: written, height: rows, width}
    },
    /** @type {(uv:UV)=>Bounds} */
    bounds(uv) {
      let maxX = -Infinity,
        maxY = -Infinity,
        minX = Infinity,
        minY = Infinity
      for (let index = limit.red; index < uv.count; index += limit.one) {
        const coordX = uv.getX(index),
          coordY = uv.getY(index)
        minX = Math.min(minX, coordX)
        minY = Math.min(minY, coordY)
        maxX = Math.max(maxX, coordX)
        maxY = Math.max(maxY, coordY)
      }
      return {minX, minY, spanX: maxX - minX, spanY: maxY - minY}
    },
    /** @type {(base:Base, fitted:Owned, texture:Readonly<Texture> | false)=>Material | Base} */
    clone(base, fitted, texture) {
      if (texture === false) {
        return base
      }
      const material = base.clone()
      fitted.add(material)
      material.normalMap = texture
      material.normalScale.setScalar(limit.one)
      return material
    },
    /** @type {(source:Readonly<{base: Base, inputs:Controls, uv:UV}>, context:Readonly<{three: Library, tools:Tools, owners: Owners}>)=>Material | Base} */
    combine(source, context) {
      const {base, inputs, uv} = source,
        {owners, three, tools} = context,
        area = normals.bounds(uv)
      if (
        !Number.isFinite(area.spanX + area.spanY) ||
        Math.min(area.spanX, area.spanY) <= limit.red ||
        !normals.readable(inputs.g_normalMap) ||
        !normals.readable(inputs.g_weaveNormalMap)
      ) {
        return base
      }
      return normals.clone(base, owners.fitted, normals.texture({area, inputs, tools}, three, owners.maps))
    },
    /** @type {(mesh:unknown)=>mesh is Cut} */
    cut(mesh) {
      if (typeof mesh !== 'object' || mesh === null || !('attributes' in mesh)) {
        return false
      }
      const {attributes} = mesh
      if (typeof attributes !== 'object' || attributes === null || !('uv' in attributes)) {
        return false
      }
      if (typeof attributes.uv !== 'object' || attributes.uv === null) {
        return false
      }
      return (
        'count' in attributes.uv &&
        Number.isSafeInteger(attributes.uv.count) &&
        typeof attributes.uv.count === 'number' &&
        'getX' in attributes.uv &&
        typeof attributes.uv.getX === 'function' &&
        'getY' in attributes.uv &&
        typeof attributes.uv.getY === 'function'
      )
    },
    /** @type {(value:unknown)=>value is Library} */
    library(value) {
      return (
        typeof value === 'object' &&
        value !== null &&
        'DataTexture' in value &&
        typeof value.DataTexture === 'function' &&
        'LinearFilter' in value &&
        typeof value.LinearFilter === 'number' &&
        'LinearMipmapLinearFilter' in value &&
        typeof value.LinearMipmapLinearFilter === 'number'
      )
    },
    /** @type {(input:MapInput)=>boolean} */
    readable(input) {
      if (!input.value) {
        return false
      }
      if (!input.value.image) {
        return false
      }
      const {data, height, width} = input.value.image,
        size = height * width
      return (
        Number.isSafeInteger(width) &&
        Number.isSafeInteger(height) &&
        width > limit.red &&
        height > limit.red &&
        size <= limit.source &&
        (!('data' in input.value.image) ||
          ((data instanceof Uint8Array || data instanceof Uint8ClampedArray) &&
            data.length === size * limit.channels))
      )
    },
    /** @type {(image:Pixels, repeat:number)=>(u:number,v:number,channel:number)=>number} */
    sampler(image, repeat) {
      // Sample bilinearly. The exporter offset handles repeat wrapping and flipY.
      const {data, height, offset, width} = image
      return (uu, vv, channel) => {
        const coordX = uu * repeat * width - limit.center,
          coordY = vv * repeat * height - limit.center,
          floorX = Math.floor(coordX),
          floorY = Math.floor(coordY),
          left = (floorX + limit.center) / width,
          low = (floorY + limit.center) / height,
          right = left + limit.one / width,
          top = low + limit.one / height,
          valueA = data[offset(left, low) + channel] ?? limit.red,
          valueB = data[offset(right, low) + channel] ?? limit.red,
          valueC = data[offset(left, top) + channel] ?? limit.red,
          valueD = data[offset(right, top) + channel] ?? limit.red,
          weightX = coordX - floorX,
          weightY = coordY - floorY
        return (
          ((valueA + (valueB - valueA) * weightX) * (limit.one - weightY) +
            (valueC + (valueD - valueC) * weightX) * weightY) /
            limit.halfByte -
          limit.one
        )
      }
    },
    /** @type {(context:Readonly<{inputs:Controls,area:Bounds,tools:Tools}>, three:Library, maps:Owned)=>Texture | false} */
    texture(context, three, maps) {
      const {area, inputs, tools} = context,
        surface = tools.texturePixels(inputs.g_normalMap.value),
        weave = tools.texturePixels(inputs.g_weaveNormalMap.value)
      if (surface && weave) {
        const {data, height, width} = normals.bake(inputs, area, {surface, weave}),
          texture = new three.DataTexture(data, width, height)
        maps.add(texture)
        Object.assign(texture, {
          generateMipmaps: true,
          magFilter: three.LinearFilter,
          minFilter: three.LinearMipmapLinearFilter,
          name: 'Surface and weave',
          needsUpdate: true
        })
        texture.repeat.set(limit.one / area.spanX, limit.one / area.spanY)
        texture.offset.set(-area.minX / area.spanX, -area.minY / area.spanY)
        return texture
      }
      return false
    }
  }
/**
 * @param {Owners} owners - Resources local to one export.
 * @param {Tools} tools - Existing material exporters.
 * @param {unknown} three - Texture library.
 * @returns {{portable:(source:unknown,geometry?:unknown,textures?:boolean)=>unknown, knit:Tools['knit'], dispose:()=>void}} Export and cleanup operations.
 */
export default function portableGarmentMaterialsWithNormals(owners, tools, three) {
  /** @type {{readonly geometry:Cut,readonly src:unknown,readonly material:Base|Resource}[]} */
  const cuts = []
  return {
    dispose() {
      for (const group of [owners.cache, owners.fitted, owners.maps]) {
        for (const resource of group.values()) {
          resource.dispose()
        }
      }
    },
    knit: tools.knit,
    /** @param {unknown} src - Original material or array.
     * @param {unknown} [geometry] - UV cut.
     * @param {boolean} [textures] - Include textures.
     * @returns {unknown} Cloned portable material or fallback.
     */
    portable: function portable(src, geometry, textures = true) {
      if (Array.isArray(src)) {
        return src.map(item => portable(item, geometry, textures))
      }
      const base = tools.portable(src, geometry),
        found = cuts.find(entry => textures && entry.geometry === geometry && entry.src === src),
        inputs = tools.garmentUniforms(src),
        {material: cached = base} = found ?? {}
      if (
        textures &&
        !found &&
        inputs &&
        cuts.length < limit.bakes &&
        normals.active(inputs) &&
        normals.cut(geometry) &&
        normals.library(three)
      ) {
        const material = normals.combine({base, inputs, uv: geometry.attributes.uv}, {owners, three, tools})
        if (material !== base) {
          cuts.push({geometry, material, src})
        }
        return material
      }
      return cached
    }
  }
}
