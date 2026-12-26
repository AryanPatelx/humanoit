// Optional local Vite entry. The normal editor, web build and Companion never start this service.
import {createServer} from 'vite'
import {readFile} from 'node:fs/promises'
import {photoRoutes} from './server.mjs'

const {dependencies}=JSON.parse(await readFile(new URL('package.json',import.meta.url)))
for(const [name,version] of Object.entries(dependencies)){
  const manifest=new URL('./node_modules/'+name+'/package.json',import.meta.url)
  const pkg=await readFile(manifest,'utf8').catch(()=>null)
  if(!pkg||JSON.parse(pkg).version!==version)throw Error('Install the pinned local viewer first with npm ci --ignore-scripts --prefix photo-studio')
}
const port=5952
process.argv.push('--port',String(port))
const routes=photoRoutes({host:'127.0.0.1:'+port,blender:process.env.HUMANOIT_PHOTO_BLENDER})
export const server=await createServer({
  mode:'petite',
  define:{__HUMANOIT_PHOTO__:'true'},
  server:{host:'127.0.0.1',port,strictPort:true,cors:false},
  plugins:[{name:'photo-studio',enforce:'pre',configureServer(vite){
    vite.middlewares.use((req,res,next)=>routes(req,res,next).catch(next))
  }}]
})
await server.listen()
console.log('Photo Studio · http://127.0.0.1:'+port+'/editor')
