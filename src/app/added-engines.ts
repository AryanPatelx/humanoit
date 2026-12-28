// Body engines beyond the built-in two, keyed by saved engine ID. To add one, add an entry:
//   myEngine: {name: 'My engine', load: async onProgress => (await import('./my-engine.ts')).load(onProgress)}
// `load` must use a dynamic import, so that listing engines loads nothing, and the body it
// returns must report `engine` equal to its ID. To remove an engine, delete its entry.
type Progress = (fraction: number) => void
type Body = Readonly<{engine: string}>
type AddedEngine = Readonly<{name: string; load: (onProgress?: Progress) => Promise<Body>}>

const addedEngines: Readonly<Partial<Record<string, AddedEngine>>> = {}

// The built-in names win over an added engine with the same ID.
function listEngines(builtIn: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  const names = {...builtIn}
  for (const [id, added] of Object.entries(addedEngines)) {
    if (added !== undefined && !Object.hasOwn(builtIn, id)) {
      names[id] = added.name
    }
  }
  return names
}

function isProgress(value: unknown): value is Progress {
  return typeof value === 'function'
}

// Epic is loaded before this is asked. Momentum is built in too, so an entry never replaces it.
async function loadAdded(id: unknown, onProgress: unknown): Promise<Body | undefined> {
  if (typeof id !== 'string' || id === 'momentum' || !Object.hasOwn(addedEngines, id)) {
    return undefined
  }
  const body = await addedEngines[id]?.load(isProgress(onProgress) ? onProgress : undefined)
  return body
}

export {addedEngines, listEngines, loadAdded}
