// Read the binary string from atob before allocating a bitmap. A header cannot prove the pixels decode.
type Dimensions = readonly [width: number, height: number] | string
type MapUse = 'embedded' | 'replacement' | 'standalone'
interface HeaderReader {
  readonly big: (data: string, offset: number) => number
  readonly dimensions: (data: string) => Dimensions
  readonly jpeg: (data: string) => Dimensions
  readonly little: (data: string, offset: number) => number
  readonly triple: (data: string, offset: number) => number
  readonly webp: (data: string) => Dimensions
}

const imageSize: HeaderReader = {
  big: (data, offset) => {
    const byte = 256,
      next = 1
    return Number(data.codePointAt(offset)) * byte + Number(data.codePointAt(offset + next))
  },
  dimensions: data => {
    const height = 20,
      low = 2,
      width = 16,
      word = 65_536
    if (data.startsWith('RIFF')) {
      return imageSize.webp(data)
    }
    if (data.startsWith('\u00FF\u00D8')) {
      return imageSize.jpeg(data)
    }
    if (!data.startsWith('\u0089PNG\r\n\u001A\n')) {
      return 'Invalid garment image format.'
    }
    return [
      imageSize.big(data, width) * word + imageSize.big(data, width + low),
      imageSize.big(data, height) * word + imageSize.big(data, height + low)
    ]
  },
  jpeg: data => {
    /*
     * Skip segments and fill bytes up to the JPEG frame header. TEM and RST0 to RST7 have no length
     * field, so reading one as a segment would land on bytes the decoder never uses. FF 00 is
     * escaped data, not a marker, and ends the walk.
     */
    const firstFrame = 192,
      firstRestart = 208,
      frameBytes = 9,
      height = 5,
      lastFrame = 195,
      lastRestart = 215,
      markerBytes = 2,
      next = 1,
      none = 0,
      prefix = 255,
      temporary = 1,
      width = 7
    let offset = markerBytes
    while (
      offset + frameBytes <= data.length &&
      data.codePointAt(offset) === prefix &&
      data.codePointAt(offset + next) !== none
    ) {
      const marker = Number(data.codePointAt(offset + next)),
        standalone = marker === temporary || (marker >= firstRestart && marker <= lastRestart)
      if (marker === prefix) {
        offset += next
      } else if (marker >= firstFrame && marker <= lastFrame) {
        return [imageSize.big(data, offset + width), imageSize.big(data, offset + height)]
      } else if (standalone) {
        offset += markerBytes
      } else {
        offset += markerBytes + imageSize.big(data, offset + markerBytes)
      }
    }
    return 'Could not read garment JPEG dimensions.'
  },
  little: (data, offset) => {
    const byte = 256,
      next = 1
    return Number(data.codePointAt(offset)) + Number(data.codePointAt(offset + next)) * byte
  },
  triple: (data, offset) => {
    const high = 2,
      word = 65_536
    return imageSize.little(data, offset) + Number(data.codePointAt(offset + high)) * word
  },
  webp: data => {
    // Extended and lossless store dimensions minus one. Lossy uses 14-bit fields.
    const chunk = 12,
      chunkEnd = 16,
      extendedHeight = 27,
      extendedWidth = 24,
      field = 16_384,
      high = 23,
      kind = data.slice(chunk, chunkEnd),
      low = 21,
      one = 1,
      simpleHeight = 28,
      simpleWidth = 26,
      word = 65_536
    if (kind === 'VP8X') {
      return [imageSize.triple(data, extendedWidth) + one, imageSize.triple(data, extendedHeight) + one]
    }
    if (kind === 'VP8L') {
      const bits = imageSize.little(data, low) + imageSize.little(data, high) * word
      return [(bits % field) + one, (Math.floor(bits / field) % field) + one]
    }
    if (kind === 'VP8 ') {
      return [imageSize.little(data, simpleWidth) % field, imageSize.little(data, simpleHeight) % field]
    }
    return 'Could not read garment WebP dimensions.'
  }
}

// The renderer tests each side, independently of the existing aggregate import budget.
const mapSizeProblem = (
  width: number,
  height: number,
  use: MapUse,
  usedPixels: number
): string | undefined => {
  const limit = 32_000_000
  const maxSide = 4096
  const renderSide = 512
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || Math.min(width, height) <= 0) {
    return 'Could not read garment image dimensions.'
  }
  if (use === 'replacement' && Math.max(width, height) > renderSide) {
    return 'Resize each replacement map to 512 px per side or smaller before replacing the mesh.'
  }
  if (width * height + usedPixels > limit || Math.max(width, height) > maxSide) {
    return 'Use garment maps up to 4096 px and 32 megapixels total.'
  }
  if (use === 'standalone' && Math.max(width, height) > renderSide) {
    return 'Use a map up to 512 px per side and 1.5 million encoded characters.'
  }
  return undefined
}

const mapHeaderProblem = (data: string, use: MapUse, usedPixels: number): string | undefined => {
  const size = imageSize.dimensions(data)
  return typeof size === 'string' ? size : mapSizeProblem(size[0], size[1], use, usedPixels)
}

export {mapHeaderProblem, mapSizeProblem}
