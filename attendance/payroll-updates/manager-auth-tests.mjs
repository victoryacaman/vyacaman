import assert from'node:assert/strict';
import{readFileSync}from'node:fs';
import{stripTypeScriptTypes}from'node:module';
import{Script,createContext}from'node:vm';
import{webcrypto}from'node:crypto';
const source=stripTypeScriptTypes(readFileSync(new URL('../../supabase/functions/manager-api/index.ts',import.meta.url),'utf8'),{mode:'strip'}).replace(/^import .*;\n/,'');
const secret='synthetic-manager',salt=Buffer.alloc(16,6).toString('base64'),key=await webcrypto.subtle.importKey('raw',new TextEncoder().encode(secret),'PBKDF2',false,['deriveBits']),hash=Buffer.from(await webcrypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:Buffer.from(salt,'base64'),iterations:200000},key,256)).toString('base64');
let handler,authWriteError=false,throttleReadError=false,touched=[],rpcCalls=[],attempts=[];
class Query{
 constructor(table){this.table=table;this.mode='select'}
 select(){return this}eq(){return this}gte(){return this}lt(){return this}lte(){return this}order(){return this}single(){this.singleRow=true;return this}maybeSingle(){this.singleRow=true;return this}
 insert(row){assert.equal(this.table,'auth_attempts');this.mode='insert';this.row=row;return this}
 delete(){assert.equal(this.table,'auth_attempts');this.mode='delete';return this}
 then(resolve,reject){return Promise.resolve().then(()=>{
  touched.push(this.table);
  if(this.table==='auth_attempts'){
   if(this.mode==='insert'){if(authWriteError)return{error:Error('Synthetic authentication log unavailable')};attempts.push(this.row);return{data:null,error:null}}
   return{data:[],count:0,error:throttleReadError&&this.mode==='select'?Error('Synthetic throttle unavailable'):null};
  }
  if(this.table==='manager_access')return{data:{id:1,passcode_salt:salt,passcode_hash:hash},error:null};
  assert.ok(['employees','attendance_sessions','extra_sessions','employee_overtime_rates','employee_loans'].includes(this.table));return{data:[],error:null};
 }).then(resolve,reject)}
}
const sb={from:table=>new Query(table),async rpc(name,args){rpcCalls.push({name,args});throw Error('Unexpected transaction request')}};
new Script(source).runInContext(createContext({createClient:()=>sb,Deno:{env:{get:()=>''},serve:fn=>handler=fn},crypto:webcrypto,TextEncoder,Uint8Array,atob,btoa,Request,Response,console:{error(){}}}));
async function request(action,passcode=secret){
 touched=[];rpcCalls=[];const r=await handler(new Request('https://synthetic.invalid/manager-api',{method:'POST',headers:{'Content-Type':'application/json','x-forwarded-for':'198.51.100.10, 203.0.113.20'},body:JSON.stringify({action,passcode,startDate:'2026-11-16',endDate:'2026-11-30',employeeId:'00000000-0000-0000-0000-000000000001',loanAmount:0,effectiveFrom:'2026-12-01'})}));return{status:r.status,body:await r.json()};
}
authWriteError=true;
for(const action of ['dashboard','quincena_report','set_loan_amount']){
 const r=await request(action);assert.equal(r.status,500);assert.equal(r.body.error,'Error del servidor');assert.ok(!touched.includes('employees'));assert.equal(rpcCalls.length,0);console.log('PASS failed manager auth log blocks '+action);
}
let r=await request('dashboard','synthetic-wrong');assert.equal(r.status,500);assert.equal(r.body.error,'Error del servidor');assert.ok(!touched.includes('employees'));
authWriteError=false;r=await request('dashboard');assert.equal(r.status,200);assert.equal(r.body.ok,true);assert.equal(attempts.at(-1).function_name,'manager-api');assert.equal(attempts.at(-1).ip,'198.51.100.10');assert.equal(attempts.at(-1).success,true);
r=await request('dashboard','synthetic-wrong');assert.equal(r.status,401);assert.equal(attempts.at(-1).success,false);assert.ok(!touched.includes('employees'));assert.ok(!JSON.stringify(attempts).includes(secret));
throttleReadError=true;r=await request('dashboard');assert.equal(r.status,500);assert.ok(!touched.includes('manager_access'));assert.equal(rpcCalls.length,0);
console.log('PASS manager auth logging, generic errors, successful recovery, shared bucket and throttle fail-closed checks.');
