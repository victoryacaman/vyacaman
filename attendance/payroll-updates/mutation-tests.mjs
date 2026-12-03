import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const file=process.argv[2];if(!file)throw Error('Pass the atomic manager backend.');
const source=stripTypeScriptTypes(readFileSync(file,'utf8'),{mode:'strip'}).replace(/^import .*;\n/,'');
const salt=Buffer.alloc(16,9).toString('base64');
async function pbkdf(value){const key=await webcrypto.subtle.importKey('raw',new TextEncoder().encode(value),'PBKDF2',false,['deriveBits']);return Buffer.from(await webcrypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:Buffer.from(salt,'base64'),iterations:200000},key,256)).toString('base64')}
const employee={id:'00000000-0000-0000-0000-000000000001',name:'Synthetic employee',employee_code:'E001',active:true,pin_salt:salt,pin_hash:await pbkdf('1111')};
const access={id:1,passcode_salt:salt,passcode_hash:await pbkdf('synthetic-manager')};
let handler,forcedError=null,calls=[];
class Query{
 constructor(table){this.table=table;this.filters=[]}
 select(){return this}eq(key,value){this.filters.push(row=>row[key]===value);return this}gte(){return this}lt(){return this}single(){this.singleRow=true;return this}
 insert(){assert.equal(this.table,'auth_attempts','Business writes must use the transaction RPC');return this}
 delete(){assert.equal(this.table,'auth_attempts','Business deletes must use the transaction RPC');return this}
 then(resolve,reject){return Promise.resolve().then(()=>{assert.ok(['auth_attempts','manager_access','employees'].includes(this.table),'Unexpected direct business read');let rows=this.table==='employees'?[employee]:this.table==='manager_access'?[access]:[];rows=rows.filter(r=>this.filters.every(f=>f(r)));return{data:this.singleRow?rows[0]:rows,count:0,error:null}}).then(resolve,reject)}
}
const sb={from:table=>new Query(table),async rpc(name,args){assert.equal(name,'manager_apply_change');calls.push(args);if(forcedError)return{data:null,error:forcedError};const payload=args.p_data;return{error:null,data:{ok:true,employee:{id:employee.id,name:employee.name,employee_code:employee.employee_code},salaryRate:{employee_id:employee.id,daily_salary:payload.amount,effective_from:payload.effectiveFrom},overtimeRate:{employee_id:employee.id,overtime_rate:payload.amount,effective_from:payload.effectiveFrom},loan:{employee_id:employee.id,loan_amount:payload.amount,effective_from:payload.effectiveFrom},hireDate:payload.hireDate}}}};
new vm.Script(source).runInContext(vm.createContext({createClient:()=>sb,Deno:{env:{get:()=>''},serve:fn=>handler=fn},crypto:webcrypto,TextEncoder,Uint8Array,atob,btoa,Request,Response,console:{error(){}}}));
async function request(action,fields={},passcode='synthetic-manager'){const result=await handler(new Request('https://synthetic.invalid/manager-api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,passcode,...fields})}));return{status:result.status,body:await result.json()}}
const common={employeeId:employee.id,workDate:'2000-01-04',reason:'Synthetic reason',effectiveFrom:'2000-01-01'};
for(const [action,fields]of[
 ['set_daily_salary',{dailySalary:400}],['set_overtime_rate',{overtimeRate:300}],['set_loan_amount',{loanAmount:0}],
 ['set_hire_date',{hireDate:'1999-01-01'}],['delete_employee',{endDate:'2000-01-01'}],['set_employment_end_date',{endDate:'2000-01-01'}],['set_quincena_exclusion',{}],['clear_quincena_exclusion',{}],
 ['set_quincena_addition',{}],['set_ot_exclusion',{}],['clear_ot_exclusion',{}],['add_employee',{name:'Synthetic new employee',pin:'2222',start:'06:00',end:'12:00',hireDate:'2000-01-01'}],['change_pin',{pin:'2222'}]
]){
 calls=[];const result=await request(action,{...common,...fields});assert.equal(result.status,200,action);assert.equal(calls.length,1,action+' uses one transaction RPC');assert.equal(calls[0].p_action,action);
 if(action==='add_employee'||action==='change_pin'){
  assert.equal(calls[0].p_data.pin_salt.length,24);assert.equal(calls[0].p_data.pin_hash.length,44);assert.equal(calls[0].p_data.pinSnapshot[0].id,employee.id);assert.ok(!('pin'in calls[0].p_data));assert.ok(!JSON.stringify(calls[0].p_data).includes('2222'));assert.equal(result.body.pinAssigned,'2222');
 }
 console.log('PASS atomic API route '+action);
}
calls=[];assert.equal((await request('add_employee',{name:'Synthetic duplicate',pin:'1111',start:'06:00',end:'12:00',hireDate:'2000-01-01'})).status,409);assert.equal(calls.length,0);
const validNew={name:'Synthetic new employee',pin:'2222',start:'06:00',end:'12:00',hireDate:'2000-01-01'};
for(const fields of [{hireDate:''},{hireDate:'2026-02-30'},{start:'25:00'},{end:'06:00'},{name:'x'.repeat(151)}]){
 assert.equal((await request('add_employee',{...validNew,...fields})).status,400);assert.equal(calls.length,0);
}
assert.equal((await request('delete_employee',common)).status,400);assert.equal(calls.length,0);
assert.equal((await request('set_employment_end_date',{...common,endDate:'2026-02-30'})).status,400);assert.equal(calls.length,0);
assert.equal((await request('set_hire_date',{...common,hireDate:'2026-02-30'})).status,400);assert.equal(calls.length,0);
assert.equal((await request('set_daily_salary',{...common,dailySalary:100,effectiveFrom:'2026-02-30'})).status,400);assert.equal(calls.length,0);
assert.equal((await request('set_daily_salary',{...common,dailySalary:0})).status,400);assert.equal(calls.length,0);
assert.equal((await request('set_loan_amount',{...common,loanAmount:-1})).status,400);assert.equal(calls.length,0);
assert.equal((await request('delete_employee',{...common,endDate:'2000-01-01'},'wrong')).status,401);assert.equal(calls.length,0);
forcedError={code:'P0001',message:'Synthetic transaction rejected'};
const rejected=await request('set_loan_amount',{...common,loanAmount:100});assert.equal(rejected.status,409);assert.equal(calls.length,1);assert.equal(rejected.body.error,forcedError.message);
console.log('PASS duplicate PIN, invalid inputs, authentication, and transaction rejection checks. PostgreSQL rollback tests are separate.');
