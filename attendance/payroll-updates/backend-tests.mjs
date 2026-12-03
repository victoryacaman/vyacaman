import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';

const sourcePath=process.argv[2];
if(!sourcePath)throw Error('Pass the generated manager-api TypeScript path.');
let source=stripTypeScriptTypes(readFileSync(sourcePath,'utf8'),{mode:'strip'}).replace(/^import .*;\n/,'');
const fixed=Date.parse('2026-12-01T18:00:00Z');
class TestDate extends Date{constructor(...args){super(...(args.length?args:[fixed]))}static now(){return fixed}}
const salt=Buffer.alloc(16,7).toString('base64');
const key=await webcrypto.subtle.importKey('raw',new TextEncoder().encode('synthetic-manager'),'PBKDF2',false,['deriveBits']);
const hash=Buffer.from(await webcrypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:Buffer.from(salt,'base64'),iterations:200000},key,256)).toString('base64');
const employee={id:'00000000-0000-0000-0000-000000000001',employee_code:'TEST',name:'Synthetic employee',schedule_start:'06:00:00',schedule_end:'12:00:00',hire_date:'2026-01-01',active:true};
const tables={
 manager_access:[{id:1,passcode_salt:salt,passcode_hash:hash}],auth_attempts:[],employees:[employee],
 attendance_sessions:[{id:'synthetic-row',employee_id:employee.id,work_date:'2026-11-24',check_in:'2026-11-24T12:00:00Z',check_out:'2026-11-24T23:45:00Z'}],extra_sessions:[],
 employee_daily_salary_rates:[{employee_id:employee.id,daily_salary:400,effective_from:'2026-01-01'}],
 employee_overtime_rates:[{employee_id:employee.id,overtime_rate:300,effective_from:'2026-01-01'}],
 employee_loans:[{employee_id:employee.id,loan_amount:100,effective_from:'2026-01-01'}],
 honduras_holidays:[],quincena_exclusions:[],quincena_additions:[],quincena_ot_exclusions:[],payroll_periods:[],audit_log:[]
};
const copy=x=>JSON.parse(JSON.stringify(x));
let rpcCalls=0,handler;
class Query{
 constructor(table){this.table=table;this.filters=[];this.columns='*';this.singleRow=false;this.mode='select'}
 select(columns='*',options={}){this.columns=columns;this.head=options.head;return this}
 eq(k,v){this.filters.push(x=>x[k]===v);return this}
 gte(k,v){this.filters.push(x=>x[k]>=v);return this}
 lte(k,v){this.filters.push(x=>x[k]<=v);return this}
 lt(k,v){this.filters.push(x=>x[k]<v);return this}
 order(){return this}
 limit(){return this}
 not(){return this}
 insert(rows){this.mode='insert';this.rows=Array.isArray(rows)?rows:[rows];return this}
 delete(){this.mode='delete';return this}
 single(){this.singleRow=true;return this}
 maybeSingle(){this.singleRow=true;return this}
 then(resolve,reject){return Promise.resolve().then(()=>{
  if(!tables[this.table])throw Error('Unexpected table '+this.table);
  if(this.mode==='insert'){tables[this.table].push(...copy(this.rows));return{data:null,error:null}}
  if(this.mode==='delete')return{data:null,error:null};
  let rows=tables[this.table].filter(x=>this.filters.every(f=>f(x)));
  if(this.columns!=='*')rows=rows.map(x=>Object.fromEntries(this.columns.split(',').map(k=>[k,x[k]])));
  return{data:this.head?null:this.singleRow?(copy(rows[0]||null)):copy(rows),count:rows.length,error:null};
 }).then(resolve,reject)}
}
const sb={from:t=>new Query(t),async rpc(name,args){
 if(name==='payroll_source_fingerprint')return{data:'stable',error:null};
 assert.equal(name,'confirm_payroll_snapshot');rpcCalls++;
 const row={id:'saved-synthetic',start_date:args.p_start,end_date:args.p_end,confirmed_at:'2026-12-01T18:00:00Z',report:copy(args.p_report)};
 tables.payroll_periods.push(row);return{data:{ok:true,id:row.id,confirmedAt:row.confirmed_at,report:row.report},error:null};
}};
const context=vm.createContext({createClient:()=>sb,Deno:{env:{get:()=>''},serve:fn=>handler=fn},crypto:webcrypto,TextEncoder,Uint8Array,atob,btoa,Request,Response,Date:TestDate,console:{error(){}}});
new vm.Script(source).runInContext(context);
async function request(action,extra={},passcode='synthetic-manager'){
 const response=await handler(new Request('https://synthetic.invalid/manager-api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,passcode,...extra})}));
 return{status:response.status,body:await response.json()};
}
assert.equal((await request('dashboard',{},'wrong')).status,401);
assert.equal((await request('unknown')).status,400);
const range={startDate:'2026-11-16',endDate:'2026-11-30'};
const report=await request('quincena_report',range);assert.equal(report.status,200);assert.equal(report.body.summary.totalDays,5);assert.equal(report.body.summary.totalPay,2200);
// Attendance from inactive staff must remain visible as an approval blocker.
const former={...employee,id:'00000000-0000-0000-0000-000000000002',employee_code:'TEST-OLD',name:'Synthetic former employee',active:false};
tables.employees.push(former);tables.attendance_sessions.push({id:'former-row',employee_id:former.id,work_date:'2026-11-24',check_in:'2026-11-24T12:00:00Z',check_out:'2026-11-24T18:00:00Z'});
const historicalReview=await request('quincena_report',range);assert.equal(historicalReview.body.employees.length,1);assert.equal(historicalReview.body.summary.totalPay,2200);assert.equal(historicalReview.body.historicalReview[0].id,former.id);assert.ok(historicalReview.body.issues.some(x=>x.code==='INACTIVE_ATTENDANCE_REVIEW'));assert.equal((await request('confirm_quincena',{...range,expectedFingerprint:'stable'})).status,409);assert.equal(rpcCalls,0);
// Verified former-staff dates include only the overlapping employment window.
former.employment_end_date='2026-11-24';
tables.employee_daily_salary_rates.push({employee_id:former.id,daily_salary:200,effective_from:'2026-01-01'});
tables.employee_loans.push({employee_id:former.id,loan_amount:100,effective_from:'2026-01-01'});
const datedFormer=await request('quincena_report',range);
assert.equal(datedFormer.body.employmentVersion,'employment-dates-v1');
assert.equal(datedFormer.body.employees.length,2);
const formerTotal=datedFormer.body.employeeTotals.find(e=>e.employee_id===former.id);
assert.deepEqual([formerTotal.days,formerTotal.base,formerTotal.loan,formerTotal.total],[3,600,100,500]);
assert.equal(datedFormer.body.summary.totalPay,2700);
assert.ok(!datedFormer.body.issues.some(i=>i.code==='INACTIVE_ATTENDANCE_REVIEW'));
former.employment_end_date=null;tables.attendance_sessions[tables.attendance_sessions.length-1].work_date='2026-10-01';
const noPeriodPunch=await request('quincena_report',range);assert.ok(noPeriodPunch.body.issues.some(i=>i.code==='INACTIVE_ATTENDANCE_REVIEW'));
tables.employee_daily_salary_rates.pop();tables.employee_loans.pop();
tables.employees.pop();tables.attendance_sessions.pop();
// Exercise the original raw-report loader together with manual-resolution validation.
const missingRow={id:'synthetic-missing',employee_id:employee.id,work_date:'2026-11-25',check_in:'2026-11-25T12:00:00Z',check_out:null};
tables.attendance_sessions.push(missingRow);
let pending=await request('quincena_report',range);assert.ok(pending.body.issues.some(x=>x.code==='INCOMPLETE_ATTENDANCE'));
assert.equal((await request('confirm_quincena',{...range,expectedFingerprint:'stable'})).status,409);assert.equal(rpcCalls,0);
tables.quincena_additions.push({employee_id:employee.id,work_date:'2026-11-25',reason:'Synthetic approved paid day'});
let resolved=await request('quincena_report',range);assert.equal(resolved.status,200);assert.equal(resolved.body.employeeTotals[0].inc,0);assert.equal(resolved.body.employeeTotals[0].resolvedInc,1);assert.equal(resolved.body.summary.totalDays,6);assert.equal(resolved.body.summary.totalPay,2600);assert.ok(!resolved.body.issues.some(x=>x.code==='INCOMPLETE_ATTENDANCE'));
assert.equal(resolved.body.attendance.find(x=>x.id==='synthetic-missing').check_out,null);assert.equal(missingRow.check_out,null);
missingRow.check_out='2026-11-25T18:00:00Z';
let completed=await request('quincena_report',range);assert.equal(completed.body.summary.totalPay,2600);assert.equal(completed.body.attendance.filter(x=>x.work_date==='2026-11-25').length,1);
tables.attendance_sessions.pop();tables.quincena_additions.pop();
assert.equal((await request('confirm_quincena',range)).status,409);
assert.equal((await request('confirm_quincena',{...range,expectedFingerprint:'stale'})).status,409);assert.equal(rpcCalls,0);
const saved=await request('confirm_quincena',{...range,expectedFingerprint:'stable',totalPay:0,totalDays:999,employeeCount:999});
assert.equal(saved.status,200);assert.equal(saved.body.report.summary.totalPay,2200);assert.equal(rpcCalls,1);
const repeated=await request('confirm_quincena',{...range,expectedFingerprint:'stable'});assert.equal(repeated.body.alreadyConfirmed,true);assert.equal(rpcCalls,1);
employee.active=false;
const history=await request('quincena_report',range);assert.equal(history.body.period.status,'confirmed');assert.equal(history.body.employees.length,1);assert.equal(history.body.summary.totalPay,2200);
const noPost=await handler(new Request('https://synthetic.invalid/manager-api'));assert.equal(noPost.status,405);
console.log('PASS generated backend: authentication, reporting, current weekend/HE/loan rules, missing/stale report rejection, tampered-total rejection, repeat confirmation, saved history after deactivation, and method checks.');
