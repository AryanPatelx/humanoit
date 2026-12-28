const garmentMapSide = 512

class GarmentImageError extends Error {
  /** @override */
  name = 'GarmentImageError'
}

// Read dimensions directly from the binary string returned by atob, before allocating a bitmap.
// The browser still validates and decodes the file.
const emptyBudget = 0,
  /** @type {{
   * big: (data: string, offset: number) => number,
   * check: (data: string, embedded: boolean, used: number) => void,
   * checkDecoded: (width: number, height: number, embedded: boolean, used: number) => void,
   * dimensions: (data: string) => readonly [number, number],
   * jpeg: (data: string) => readonly [number, number],
   * little: (data: string, offset: number) => number,
   * triple: (data: string, offset: number) => number,
   * webp: (data: string) => readonly [number, number]
   * }} */
  imageSize = {
    big: (data, offset) => {
      const byte = 256,
        next = 1
      return Number(data.codePointAt(offset)) * byte + Number(data.codePointAt(offset + next))
    },
    check: (data, embedded, used) => {
      const [width, height] = imageSize.dimensions(data)
      imageSize.checkDecoded(width, height, embedded, used)
    },
    checkDecoded: (width, height, embedded, used) => {
      const limit = 32_000_000,
        maxSide = 4096
      if (
        !Number.isSafeInteger(width) ||
        !Number.isSafeInteger(height) ||
        Math.min(width, height) <= emptyBudget
      ) {
        throw new GarmentImageError('Could not read garment image dimensions.')
      }
      if (width * height + used > limit || Math.max(width, height) > maxSide) {
        throw new GarmentImageError(
          'Garment map exceeds the 4096 px or 32 megapixels decoding budget. Resize maps to 512 px per side or smaller.'
        )
      }
      if (Math.max(width, height) > garmentMapSide) {
        throw new GarmentImageError(
          embedded
            ? 'Garment maps must be 512 px per side or smaller. Resize the map explicitly and import again.'
            : 'Use a map up to 512 px per side and 1.5 million encoded characters.'
        )
      }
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
        throw new GarmentImageError('Invalid garment image format.')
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
      throw new GarmentImageError('Could not read garment JPEG dimensions.')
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
      throw new GarmentImageError('Could not read garment WebP dimensions.')
    }
  }

export {GarmentImageError, garmentMapSide, imageSize}
