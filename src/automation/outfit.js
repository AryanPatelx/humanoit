import {adjust, remove, setPattern, setVisibility, wear} from './outfit-edit.ts'
import {editRegion, packWardrobe, patternPhysicalRanges} from '../clothing/wardrobe.js'
import {meshComparison,sameComparison} from '../clothing/mesh-snapshot.js'
import {surfaceFamily,templates,underLayer} from '../clothing/definitions.js'
import {garmentPresets} from '../clothing/atelier.js'
import {inspectSewing} from './sewing.js'
import {materialControls} from '../clothing/shader-settings.js'
import {CommandError} from './errors.js'
import {readPattern} from './pattern.js'
import {studioTint} from '../studio/base-layer.js'

const presets=garmentPresets.map(({id,type,name})=>({id,type,name}))
/** @type {WeakMap<object, {version: string, snapshot: ReturnType<typeof meshComparison>}>} */
const versions=new WeakMap()

// Keep only the latest comparison in the editor. Never return a serialized
// wardrobe to a client: it can include private maps, patterns and baked data.
export function versionOf(ctx){
  const {wardrobe,look:{clothing,shade,skirt,stockings}}=ctx.s
  const snapshot=meshComparison({wardrobe:packWardrobe(wardrobe),clothing,shade,skirt,stockings})
  const prev=versions.get(ctx.s)
  if(prev&&sameComparison(prev.snapshot,snapshot))return prev.version
  const version=crypto.randomUUID()
  versions.set(ctx.s,{snapshot,version})
  return version
}

export function outfit(ctx){
  const items=ctx.s.wardrobe?.items??[]
  const look=underLayer(ctx.s.look,items)
  const visible=studioTint.opacity>0
  return {version:versionOf(ctx),clothing:ctx.s.look.clothing!==false,
    studioBase:{top:visible&&!look.meshTop,bottom:visible&&!look.meshShorts},
    layers:items.map(item=>({
      id:item.id,type:item.type,visible:item.visible,color:item.regions.whole.material.color,
      ...((item.pattern||item.type==='projectGarment')&&{baseCoverage:item.baseCoverage??'none'}),
      regions:Object.keys(item.regions),preset:item.preset,fitStatus:ctx.clothing?.restStatus?.(item.id)
    }))}
}

// Match the cut-specific limits of the Fit inspector. Only fields already
// present on the selected region are editable.
function fitRanges(item,region){
  const {type}=item
  if(surfaceFamily(item)==='jewelry')return {
    height:[0,100],scale:[40,150],thickness:[.5,4,'mm'],roundness:[0,100],
    clearance:[0,5,'mm'],bandShadow:[0,100],inclination:[-15,15,'°'],turn:[-180,180,'°']
  }
  if(templates[type].slot)return {
    ease:type==='cargo'?[-8,36]:[-5,16],height:[0,100],length:type==='cargo'?[62,108]:[85,115],
    scale:[85,115],tilt:[-18,18,'°'],clearance:[0,5,'mm'],offset:[0,type==='lockChain'?50:14,'mm'],
    thickness:[.5,4,'mm'],roundness:[0,100],turn:[-180,180,'°'],stretch:[80,120],fine:true
  }
  if(type==='sandTop'||type==='sandShorts')return {
    whole:{ease:[-4,18],offset:[3,14,'mm'],length:type==='sandTop'?[80,115]:[92,130]},
    sleeves:{ease:[-5,25],length:[75,103]},cuffs:{length:[50,150]},waistband:{height:[0,100]}
  }[region]
  if(type==='jacket'||type==='sweater')return {
    whole:{ease:[-5,30],offset:[1,22,'mm'],length:[80,115]},sleeves:{ease:[-5,30],length:[70,110]},
    cuffs:{length:[50,150]},neckline:{tilt:[-2,18,'°'],height:[55,100]},collar:{height:[30,100]},
    bow:{scale:[40,155]},backTie:{scale:[40,155]}
  }[region]
  if(item.pattern&&region==='whole')return {autoSize:true,ease:[-50,100],length:[25,250],offset:[0,50,'mm']}
  if(type==='ribbon'||type==='stocking')return {
    whole:{offset:[.25,5,'mm'],stretch:[25,200]},
    band:type==='ribbon'?{height:[0,100],tilt:[-18,18,'°']}:{highTop:true,height:[0,140],tilt:[-18,18,'°']},
    bow:{scale:[20,220],turn:[-180,180,'°'],fan:true}
  }[region]
}

function details(item,region){
  if(!Object.hasOwn(item.regions,region))throw new CommandError('Choose a region from humanoit_list_outfit.')
  const {fit,material,physical}=item.regions[region]
  const controls=[]
  for(const [key,range] of Object.entries(fitRanges(item,region)??{})){
    if(!Object.hasOwn(fit,key))continue
    const control={group:'fit',key,value:fit[key]}
    if(range!==true){
      const [min,max,unit='%']=range
      Object.assign(control,{min,max,unit})
    }
    controls.push(control)
  }
  if(item.pattern){
    for(const [key,[min,max]] of Object.entries(patternPhysicalRanges)){
      controls.push({group:'physical',key,value:physical[key],min,max,unit:key==='weight'?'g/m²':'%'})
    }
  }
  for(const {fields} of materialControls(material.shader,material.knitVersion)){
    for(const {key,type,min,max,unit} of fields){
      if(type==='texture'||!Object.hasOwn(material,key))continue
      if(surfaceFamily(item)==='jewelry'&&!['color','roughness','metalness'].includes(key))continue
      controls.push({group:'material',key,value:material[key],min,max,unit})
    }
  }
  return {id:item.id,region,shader:surfaceFamily(item)==='jewelry'?undefined:material.shader,controls}
}

function validate(item,{region,shader,changes,index,visible,baseCoverage},count){
  if(!shader&&!baseCoverage&&index===undefined&&visible===undefined&&!changes.length)
    throw new CommandError('Specify changes, base coverage, visibility or a layer index.')
  if(baseCoverage&&(!item.pattern&&item.type!=='projectGarment'||region!=='whole'))throw new CommandError('Set base coverage on a whole sewn garment or projectGarment.')
  if(index>=count)throw new CommandError('Choose an existing layer index.')
  if(shader){
    if(surfaceFamily(item)==='jewelry')throw new CommandError('This accessory uses a fixed metal finish.')
    if(!Object.hasOwn(item.regions,region))throw new CommandError('Choose a region from humanoit_list_outfit.')
    // Validate a combined edit against the new shader before touching the worn layer.
    const target={...item.regions[region]}
    item={...item,regions:{[region]:target}}
    editRegion(item,region,'material','shader',shader)
  }
  const available=details(item,region).controls
  const seen=new Set()
  for(const {group,key,value} of changes){
    const field=available.find(c=>c.group===group&&c.key===key)
    if(!field||seen.has(field)||typeof field.value!==typeof value||value<field.min||value>field.max)
      throw new CommandError('Use unique controls, types and ranges from humanoit_list_outfit.')
    seen.add(field)
  }
}

/**
 * @typedef {import('./outfit-edit.ts').Editor} Editor
 * @typedef {import('./outfit-edit.ts').Request} Request
 * @typedef {Readonly<import('./outfit-edit.ts').Layer>} Layer
 * @typedef {import('./outfit-edit.ts').Session} Session
 */

/**
 * @param {Session} ctx - Native session.
 * @param {Request[1]} args - Optional instance ID from the command.
 * @returns {Layer | undefined} Requested instance, never a fallback selection.
 */
const resolveLayer = (ctx, args) => {
  const id = 'id' in args && args.id
  if (ctx.s.engine !== 'epic') {
    throw new CommandError('Choose a MetaHuman character to edit the outfit.')
  }
  const item = ctx.s.wardrobe?.items.find(layer => layer.id === id)
  if (!item && typeof id !== 'string' && 'region' in args && typeof args.region === 'string') {
    throw new CommandError('Choose a worn layer id to inspect a region.')
  }
  if (!item && typeof id === 'string') {
    throw new CommandError('Unknown worn layer. Read humanoit_list_outfit again.')
  }
  return item
}

/**
 * @param {Session} ctx - Active editor.
 * @param {string} version - Outfit version the caller inspected.
 * @returns {void} Check before preparing edits, including pattern previews.
 */
const checkEdit = (ctx, version) => {
  if (version !== versionOf(ctx)) {
    throw new CommandError('Outfit changed. Read humanoit_list_outfit again.')
  }
  const {motion, clothing} = ctx
  if (
    (motion && (Boolean(motion.active) || Boolean(motion.dynamic) || Boolean(motion.baking))) ||
    (clothing && Boolean(clothing.pattern))
  ) {
    throw new CommandError('Stop motion and exit Pattern before editing the outfit.')
  }
}

/**
 * @param {Session} ctx - Active editor.
 * @param {Request} request - Validated layer command.
 * @param {Layer | undefined} item - Instance resolved before dispatch.
 * @returns {object} The edited region includes the available controls.
 */
const editLayer = (ctx, request, item) => {
  const [name, args] = request
  if (
    !item ||
    !ctx.s.wardrobe ||
    (name !== 'humanoit_remove_garment' && name !== 'humanoit_adjust_garment')
  ) {
    throw new CommandError('Unknown worn layer. Read humanoit_list_outfit again.')
  }
  if (name === 'humanoit_remove_garment') {
    remove(ctx, item.id)
    return outfit(ctx)
  }
  const {baseCoverage, changes, index, region, shader, visible} = args
  validate(item, {baseCoverage, changes, index, region, shader, visible}, ctx.s.wardrobe.items.length)
  adjust(ctx, item, args)
  return Object.assign(outfit(ctx), {details: details(item, region)})
}

/**
 * @param {Session} ctx - Active editor.
 * @param {string} preset - Included preset ID.
 * @returns {object} Outfit with the newly created instance ID.
 */
const wearPreset = (ctx, preset) => {
  if (!presets.some(entry => entry.id === preset)) {
    throw new CommandError('Choose a preset from humanoit_list_outfit.')
  }
  const added = wear(ctx, preset)
  return Object.assign(outfit(ctx), {added})
}

/**
 * @param {Session} ctx - Active editor.
 * @param {Request} request - Validated command with a version.
 * @param {Layer | undefined} item - Existing layer where applicable.
 * @returns {object} Command-specific receipt after validating the current version.
 */
const writeOutfit = (ctx, request, item) => {
  const [name, args] = request
  if (name === 'humanoit_set_pattern') {
    const result = setPattern(ctx, args, item)
    // Only a commit needs a fresh snapshot. Preview retains the validated version.
    return Object.assign(result, {version: result.version ?? versionOf(ctx)})
  }
  if (name === 'humanoit_wear_garment') {
    return wearPreset(ctx, args.preset)
  }
  if (name === 'humanoit_set_outfit_visibility') {
    setVisibility(ctx, args.layers)
    return outfit(ctx)
  }
  return editLayer(ctx, request, item)
}

/**
 * @param {Editor} ctx - Editor after access checks.
 * @param {Request} request - Registered name and validated arguments from editor.js.
 * @returns {object} The dispatcher validates the result before returning it to the client.
 */
export function run(ctx, ...request) {
  const [name, args] = request,
    item = resolveLayer(ctx, args)
  if (name === 'humanoit_inspect_sewing') {
    return inspectSewing(item, versionOf(ctx))
  }
  if (name === 'humanoit_read_pattern') {
    return readPattern(item, args, versionOf(ctx))
  }
  if (name === 'humanoit_list_outfit') {
    return Object.assign(outfit(ctx), {details: item && details(item, args.region ?? 'whole'), presets})
  }
  checkEdit(ctx, args.version)
  return writeOutfit(ctx, request, item)
}
