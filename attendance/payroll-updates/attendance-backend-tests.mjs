import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {Script,createContext} from 'node:vm';
import {webcrypto} from 'node:crypto';
const source=stripTypeScriptTypes(readFileSync(new URL('../../supabase/functions/attendance-action/index.ts',import.meta.url),'utf8'),{mode:'strip'}).replace(/^import .*;\n/,'');
const salt=Buffer.alloc(16,5).toString('base64'),key=await webcrypto.subtle.importKey('raw',new TextEncoder().encode('1234'),'PBKDF2',false,['deriveBits']),hash=Buffer.from(await webcrypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:Buffer.from(salt,'base64'),iterations:200000},key,256)).toString('base64');
const employee={id:'00000000-0000-0000-0000-000000000001',name:'Synthetic employee',pin_salt:salt,pin_hash:hash};
let handler,calls=[],authError=false,readError=false,limited=false,rpcError=null;
class Query{
 constructor(table){this.table=table;this.mode='select'}select(){return this}eq(){return this}gte(){return this}lt(){return this}is(){return this}maybeSingle(){return this}
 insert(){assert.equal(this.table,'auth_attempts','Attendance writes must use the transaction RPC');this.mode='insert';return this}
 delete(){assert.equal(this.table,'auth_attempts');return this}
 then(resolve,reject){return Promise.resolve().then(()=>{
  if(this.table==='auth_attempts')return{count:limited?8:0,data:null,error:authError&&this.mode==='insert'?Error('Synthetic auth-log error'):null};
  if(this.table==='employees')return{data:[employee],error:null};
  assert.ok(['attendance_sessions','extra_sessions'].includes(this.table));return{data:this.table==='attendance_sessions'?{check_in:'2026-12-02T12:00:00Z',check_out:null}:null,error:readError?Error('Synthetic status read failure'):null};
 }).then(resolve,reject)}
}
const sb={from:table=>new Query(table),async rpc(name,args){assert.equal(name,'attendance_apply_action');calls.push(args);return{data:{ok:true,name:employee.name,action:args.p_action==='clock_in'?'ENTRADA':'SALIDA',time:'2026-12-02T12:00:00Z',alreadyRegistered:true},error:rpcError}}};
new Script(source).runInContext(createContext({createClient:()=>sb,Deno:{env:{get:()=>''},serve:fn=>handler=fn},crypto:webcrypto,TextEncoder,Uint8Array,atob,btoa,Request,Response,console:{error(){}}}));
async function req(action,pin='1234'){const r=await handler(new Request('https://synthetic.invalid/attendance-action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pin,action})}));return{status:r.status,body:await r.json(),headers:r.headers}}
for(const action of ['clock_in','clock_out','extra_in','extra_out']){calls=[];const r=await req(action);assert.equal(r.status,200);assert.equal(calls.length,1);assert.equal(calls[0].p_employee_id,employee.id);assert.equal(calls[0].p_action,action);assert.equal(r.body.alreadyRegistered,true);assert.equal(r.headers.get('Cache-Control'),'no-store');assert.ok(!JSON.stringify(r.body).includes('pin_hash'));console.log('PASS attendance transaction route '+action)}
calls=[];let r=await req('status');assert.equal(r.status,200);assert.equal(r.body.checkIn,'2026-12-02T12:00:00Z');assert.equal(calls.length,0);
readError=true;r=await req('status');assert.equal(r.status,500);assert.equal(r.body.checkIn,undefined);readError=false;
authError=true;assert.equal((await req('clock_in')).status,500);assert.equal(calls.length,0);authError=false;
assert.equal((await req('clock_in','9999')).status,401);assert.equal(calls.length,0);
limited=true;assert.equal((await req('clock_in')).status,429);assert.equal(calls.length,0);limited=false;
rpcError={code:'P0001',message:'Synthetic transaction rejected'};assert.equal((await req('clock_out')).status,409);
assert.equal((await handler(new Request('https://synthetic.invalid/attendance-action'))).status,405);
assert.equal((await handler(new Request('https://synthetic.invalid/attendance-action',{method:'POST',body:'{'}))).status,400);
console.log('PASS attendance authentication, throttle, logging failure, status-read failure and RPC error handling.');
