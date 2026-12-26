import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {check} from './check.mts'

await test('line shifts preserve old findings while new JS and TS errors fail',async t=>{
  const scratch=()=>mkdtempSync(join(tmpdir(),'language-'))
  const base=scratch()
  const root=scratch()
  t.after(()=>{
    for(const dir of [base,root])rmSync(dir,{recursive:true,force:true})
  })
  const line='export function old(value){return value}\n'
  writeFileSync(join(base,'old.js'),line)
  writeFileSync(join(root,'old.js'),'\n'+line+'export function added(x){return x?1:x===0?0:-1}\n')
  writeFileSync(join(root,'valid.js'),'/** @param {number} n */\nexport function twice(n){return n*2}')
  writeFileSync(join(root,'new.ts'),'export const n:number=null\nexport function unsafe(x:any){return x}')
  const issues=await check(base,root,['old.js','valid.js','new.ts'])
  assert.ok(!issues.some(issue=>issue.file==='valid.js'||(issue.file==='old.js'&&issue.line===2)))
  const rules=issues.map(issue=>issue.rule)
  for(const rule of ['TS7006','TS2322','no-nested-ternary','@typescript-eslint/no-explicit-any']){
    assert.ok(rules.includes(rule),rule)
  }
})
