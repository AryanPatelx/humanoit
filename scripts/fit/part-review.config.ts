// Local server of the part preview: npx vite scripts/fit --config scripts/fit/part-review.config.ts
import {inspectGLB} from '../inspect-glb.mjs'
import {z} from 'zod'

type Request = Readonly<AsyncIterable<unknown> & {headers: unknown}>
type Response = Readonly<{
  end: (text: string) => unknown
  writeHead: (status: number, headers: Readonly<Record<string, string>>) => unknown
}>

const accepted = z.object({'content-type': z.literal('model/gltf-binary')}),
  bytesLimit = 134_217_728,
  page = z.object({
    fingerprint: z.string(),
    next: z.number().nullable(),
    rows: z.array(z.looseObject({id: z.string()}))
  }),
  /**
   * The inspector stays the only source of IDs, so the browser never recomputes them.
   * @param {Uint8Array} source - Complete GLB, held in memory only.
   * @returns {string} JSON with every inventory row and the source fingerprint.
   */
  // ponytail: reparses the file once per eight rows, add an unpaged inspector mode if large files feel slow.
  inventory = (source: unknown): string => {
    const rows = []
    let fingerprint = '',
      offset: number | null = 0
    while (offset !== null) {
      const part: z.infer<typeof page> = page.parse(inspectGLB(source, {offset}))
      rows.push(...part.rows)
      ;({fingerprint, next: offset} = part)
    }
    return JSON.stringify({fingerprint, rows})
  },
  receive = async (request: Request): Promise<string> => {
    accepted.parse(request.headers)
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let size = 0
    for await (const chunk of request) {
      const bytes = new Uint8Array(z.instanceof(Uint8Array).parse(chunk))
      size += bytes.length
      if (size > bytesLimit) {
        throw new Error('Use a GLB up to 128 MiB.')
      }
      chunks.push(bytes)
    }
    return inventory(new Uint8Array(await new globalThis.Blob(chunks).arrayBuffer()))
  },
  answer = async (request: Request, response: Response): Promise<void> => {
    let status = 200,
      text = JSON.stringify({error: 'Unsupported GLB. Use embedded binary data up to 128 MiB.'})
    try {
      text = await receive(request)
    } catch {
      status = 400
    }
    response.writeHead(status, {'Content-Type': 'application/json'})
    response.end(text)
  }

export {answer}

export default {
  plugins: [
    {
      configureServer: ({
        middlewares
      }: Readonly<{
        middlewares: Readonly<{
          use: (path: string, handler: (request: Request, response: Response) => void) => unknown
        }>
      }>): void => {
        middlewares.use('/inventory', (request, response) => {
          answer(request, response).catch(() => {
            response.end('{}')
          })
        })
      },
      name: 'part-inventory'
    }
  ],
  publicDir: false,
  server: {
    fs: {allow: ['.', '../../src/conform', '../../node_modules']},
    hmr: false,
    host: '127.0.0.1',
    port: 5851,
    strictPort: true
  }
}
