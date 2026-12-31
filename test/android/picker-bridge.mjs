// Exercise the generated JS in a throwaway DOM with a fake native bridge.
// The only mock module is the synthetic account source. No phone or network.
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {createContext,SourceTextModule} from 'node:vm'
import assert from 'node:assert/strict'

const folder=process.argv[2]
const binding='keytomo-app://org.example.synthetic/sha256/'+'ab'.repeat(32)
const seed='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
const record={name:'Synthetic',type:1,login:{username:'test',password:crypto.randomUUID(),totp:seed,uris:[{uri:binding,match:1}]}}
async function start(code) {
  const controls=new Map(), messages=[]
  const bridge={postMessage:data=>messages.push(JSON.parse(data))}
  const window={keytomoChoice:bridge}
  const form={
    addEventListener:(event,fn)=>{ if (event==='submit') form.submit=fn },
    remove(){this.isConnected=false},reset(){},isConnected:true,
  }
  const accounts={children:[],append(n){this.children.push(n)},replaceChildren(){
    for(const node of this.children) node.isConnected=false
    this.children=[]
  }}
  controls.set('accounts',accounts)
  const document={
    documentElement:{},querySelector:()=>form,hidden:false,hasFocus:()=>true,
    getElementById(id){
      if (!controls.has(id)) controls.set(id,{value:id==='server'?'https://vault.example.invalid':'fixture'})
      return controls.get(id)
    },
    createElement:()=>({isConnected:true}),
  }
  const context=createContext({
    window,top:window,document,navigator:{language:'en'},isSecureContext:true,
    location:{hash:(code?'#otp:':'#')+encodeURIComponent(binding),origin:'https://appassets.androidplatform.net'},
    Date:class extends Date {static now(){return 58000}},URL,crypto,records:[record],
  })
  const load=file=>new SourceTextModule(file==='client.js'? `
    export const endpoint=v=>v
    export class Vault {async unlock(){} async list(){return records} async lock(){}}
  `:readFileSync(join(folder,file),'utf8'),{context,identifier:file})
  const picker=load('picker.js')
  await picker.link(spec=>load(spec.slice(2)))
  await picker.evaluate()
  await form.submit({isTrusted:true,preventDefault(){}})
  const [button]=accounts.children
  assert.ok(button)
  button.onclick({isTrusted:false})
  assert.equal(messages.length,0)
  button.onclick({isTrusted:true})
  assert.equal(messages.length,1)
  return {bridge,messages,document}
}
const login=await start(false)
assert.ok(login.messages[0].password===record.login.password && !('code' in login.messages[0]))
assert.ok(!JSON.stringify(login.messages).includes(seed))
const otp=await start(true)
assert.deepEqual(otp.messages,[{binding,user:'test'}])
const challenge=crypto.randomUUID()
await otp.bridge.onmessage({data:challenge})
assert.equal(otp.bridge.onmessage,null)
assert.deepEqual(otp.messages[1],{binding,challenge,code:'287082',generated:58000,expires:60000})
assert.ok(!JSON.stringify(otp.messages).includes(seed) && !JSON.stringify(otp.messages).includes(record.login.password))
const canceled=await start(true)
canceled.document.hidden=true
await canceled.bridge.onmessage({data:crypto.randomUUID()})
assert.equal(canceled.messages.length,1)
console.log('Isolated picker credentials and one-time code approval verified')
