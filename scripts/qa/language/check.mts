import {execFileSync} from 'node:child_process'
import {existsSync,lstatSync} from 'node:fs'
import {resolve} from 'node:path'
import {ESLint} from 'eslint'
import {defineConfig} from 'eslint/config'
import js from '@eslint/js'
import globals from 'globals'
import ts from 'typescript'
import tseslint from 'typescript-eslint'

type Finding = {file:string, line:number, rule:string, message:string, source:string}

async function inspect(root:string, files:string[]):Promise<Finding[]> {
  if(!files.length)return []
  for(const file of files){
    if(!lstatSync(resolve(root,file)).isFile())throw Error('Expected a regular file '+file)
  }
  const program=ts.createProgram(files.map(file=>resolve(root,file)),{
    strict:true, noEmit:true, checkJs:true, allowJs:true, skipLibCheck:true,
    target:ts.ScriptTarget.ES2023, module:ts.ModuleKind.ESNext, moduleResolution:ts.ModuleResolutionKind.Bundler,
    jsx:ts.JsxEmit.ReactJSX, allowImportingTsExtensions:true, noUncheckedIndexedAccess:true,
    noImplicitReturns:true, noFallthroughCasesInSwitch:true, noImplicitOverride:true,
    types:['node'], typeRoots:[resolve(import.meta.dirname,'node_modules/@types')]
  })
  const lint=new ESLint({
    cwd:root, overrideConfigFile:true, allowInlineConfig:false,
    overrideConfig:defineConfig({
      files:['**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}'],
      extends:[js.configs.recommended],
      languageOptions:{
        globals:{...globals.browser,...globals.node},
        parserOptions:{ecmaFeatures:{jsx:true}}
      },
      plugins:{'@typescript-eslint':tseslint.plugin},
      rules:{
        '@typescript-eslint/ban-ts-comment':'error',
        'no-nested-ternary':'error', 'no-sequences':'error', 'eqeqeq':['error','always',{null:'ignore'}],
        'no-shadow':'error', 'no-implicit-coercion':'error'
      }
    },{
      files:['**/*.{ts,mts,cts,tsx}'],
      extends:[tseslint.configs.strictTypeChecked],
      languageOptions:{parserOptions:{programs:[program]}},
      rules:{'no-shadow':'off','@typescript-eslint/no-shadow':'error'}
    })
  })
  const findings:Finding[]=[]
  for(const file of files){
    const path=resolve(root,file)
    const source=program.getSourceFile(path)
    if(!source)throw Error('Missing input '+file)
    const lines=source.text.split(/\r?\n/)
    function report(line:number,rule:string,message:string){
      const detail=message.replaceAll(root.replaceAll('\\','/'),'<root>')
      findings.push({file,line,rule,message:detail,source:lines[line-1]??''})
    }
    const [result]=await lint.lintText(source.text,{filePath:path,warnIgnored:true})
    if(!result)throw Error('ESLint skipped '+file)
    for(const issue of result.messages)report(issue.line,issue.ruleId??'eslint',issue.message)
    for(const issue of [...program.getSyntacticDiagnostics(source),...program.getSemanticDiagnostics(source)]){
      const line=source.getLineAndCharacterOfPosition(issue.start??0).line+1
      report(line,`TS${String(issue.code)}`,ts.flattenDiagnosticMessageText(issue.messageText,' '))
    }
  }
  return findings
}

// Match unchanged diagnostics across line shifts. Each old occurrence covers only one finding.
export async function check(base:string, root:string, files:string[]):Promise<Finding[]> {
  const key=({file,rule,message,source}:Finding)=>JSON.stringify([file,rule,message,source])
  const counts=new Map<string,number>()
  for(const issue of await inspect(base,files.filter(file=>existsSync(resolve(base,file))))){
    const id=key(issue)
    counts.set(id,(counts.get(id)??0)+1)
  }
  return (await inspect(root,files)).filter(issue=>{
    const id=key(issue)
    const remaining=counts.get(id)??0
    if(!remaining)return true
    counts.set(id,remaining-1)
    return false
  })
}

if(import.meta.main){
  const base=resolve(process.argv[2]??'')
  const git=(...args:string[])=>execFileSync('git',args,{encoding:'utf8'})
  if(base===process.cwd()||git('-C',base,'status','--porcelain','--untracked-files=no'))throw Error('Provide the separate clean PR base worktree')
  const target=git('-C',base,'rev-parse','HEAD').trim()
  const paths=git('diff','--name-only','--no-renames','--diff-filter=AMT','-z',target,'--')
  const files=paths.split('\0').filter(file=>/\.(?:[cm]?[jt]s|[jt]sx)$/.test(file))
  const issues=await check(base,process.cwd(),files)
  for(const {file,line,rule,message} of issues)console.error(`${file}:${String(line)}`,rule,message)
  console.log(files.length,'changed files,',issues.length,'new diagnostics')
  if(issues.length)process.exitCode=1
}
