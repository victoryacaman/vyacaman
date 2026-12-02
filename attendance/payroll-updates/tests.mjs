import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Script} from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import {patchManager} from './build-manager-api.mjs';
const support=readFileSync(new URL('./payroll-support.js',import.meta.url),'utf8');
const frontend=readFileSync(new URL('../gerente/index.html',import.meta.url),'utf8');
const source=frontend.match(/<script>([\s\S]*?)<\/script>/)[1];
new Script(source);
const calc=new Function('report',support+'\nreturn calculatePayroll(report);');
const make=()=>({startDate:'2026-11-16',endDate:'2026-11-30',
 employees:[{id:'e1',name:'Synthetic',hire_date:'2026-01-01',schedule_start:'06:00',schedule_end:'12:00'}],
 attendance:[{employee_id:'e1',work_date:'2026-11-24',check_in:'2026-11-24T12:00:00Z',check_out:'2026-11-24T23:45:00Z'}],
 salaryRates:[{employee_id:'e1',effective_from:'2026-01-01',daily_salary:400}],
 overtimeRates:[{employee_id:'e1',effective_from:'2026-01-01',overtime_rate:300}],
 loans:[{employee_id:'e1',effective_from:'2026-01-01',loan_amount:100}]});
let count=0;
function check(name,fn){fn();count++;console.log('PASS '+name);}
check('base + flat overtime - recurring deduction',()=>assert.equal(calc(make()).summary.totalPay,600));
check('exact 4h cutoff excludes overtime',()=>{let r=make();r.attendance[0].check_out='2026-11-24T22:00:00Z';assert.equal(calc(r).employeeTotals[0].hh,0)});
check('cutoff + one minute awards one flat hour',()=>{let r=make();r.attendance[0].check_out='2026-11-24T22:01:00Z';assert.equal(calc(r).employeeTotals[0].hh,1)});
check('HE-only exclusion preserves regular pay',()=>{let r=make();r.attendance[0].otExcluded=true;let p=calc(r).employeeTotals[0];assert.deepEqual([p.base,p.he,p.total],[400,0,300])});
check('whole-day exclusion removes payable day',()=>{let r=make();r.attendance[0].excluded=true;assert.equal(calc(r).employeeTotals[0].days,0)});
check('incomplete attendance is flagged',()=>{let r=make();r.attendance[0].check_out=null;assert.ok(calc(r).issues.some(x=>x.code==='INCOMPLETE_ATTENDANCE'))});
check('manual paid day resolves only the matching incomplete date',()=>{let r=make();r.attendance[0].check_out=null;r.attendance.push({employee_id:'e1',work_date:'2026-11-24',check_in:'2026-11-24T12:00:00Z',check_out:'2026-11-24T18:00:00Z',manual:true});let before=JSON.stringify(r),p=calc(r);assert.equal(p.employeeTotals[0].inc,0);assert.equal(p.employeeTotals[0].resolvedInc,1);assert.equal(p.summary.totalDays,1);assert.equal(p.summary.totalPay,300);assert.ok(!p.issues.some(x=>x.code==='INCOMPLETE_ATTENDANCE'));assert.equal(JSON.stringify(r),before)});
check('manual day for another employee does not resolve a missing checkout',()=>{let r=make();r.attendance[0].check_out=null;r.attendance.push({employee_id:'e2',work_date:'2026-11-24',check_out:'2026-11-24T18:00:00Z',manual:true});assert.equal(calc(r).employeeTotals[0].inc,1)});
check('manual day for another date does not resolve a missing checkout',()=>{let r=make();r.attendance[0].check_out=null;r.attendance.push({employee_id:'e1',work_date:'2026-11-25',check_out:'2026-11-25T18:00:00Z',manual:true});assert.equal(calc(r).employeeTotals[0].inc,1)});
check('excluded manual day does not resolve a missing checkout',()=>{let r=make();r.attendance[0].check_out=null;r.attendance.push({employee_id:'e1',work_date:'2026-11-24',check_out:'2026-11-24T18:00:00Z',manual:true,excluded:true});assert.equal(calc(r).employeeTotals[0].inc,1)});
check('incomplete manual day does not resolve a missing checkout',()=>{let r=make();r.attendance[0].check_out=null;r.attendance.push({employee_id:'e1',work_date:'2026-11-24',check_out:null,manual:true});assert.equal(calc(r).employeeTotals[0].inc,2)});
check('automatic paid day alone does not resolve a missing checkout',()=>{let r=make();r.attendance[0].check_out=null;r.attendance.push({employee_id:'e1',work_date:'2026-11-24',check_out:'2026-11-24T18:00:00Z',synthetic:true});assert.equal(calc(r).employeeTotals[0].inc,1)});
check('explicit addition resolves an automatically generated payable date',()=>{let r=make();r.attendance[0].check_out=null;r.additions=[{employee_id:'e1',work_date:'2026-11-24'}];r.attendance.push({employee_id:'e1',work_date:'2026-11-24',check_out:'2026-11-24T18:00:00Z',synthetic:true});assert.equal(calc(r).employeeTotals[0].inc,0)});
check('manual resolution keeps other dates blocked and existing totals unchanged',()=>{let r=make();r.attendance[0].check_out=null;r.attendance.push({employee_id:'e1',work_date:'2026-11-25',check_out:null},{employee_id:'e1',work_date:'2026-11-24',check_out:'2026-11-24T18:00:00Z',manual:true});let p=calc(r);assert.equal(p.employeeTotals[0].inc,1);assert.equal(p.issues.find(x=>x.code==='INCOMPLETE_ATTENDANCE').count,1);assert.equal(p.summary.totalPay,300)});
check('manual resolution still requires salary and hire date',()=>{let r=make();r.attendance[0].check_out=null;r.employees[0].hire_date=null;r.salaryRates=[];r.attendance.push({employee_id:'e1',work_date:'2026-11-24',check_out:'2026-11-24T18:00:00Z',manual:true});let p=calc(r);assert.ok(p.issues.some(x=>x.code==='MISSING_HIRE_DATE'));assert.ok(p.issues.some(x=>x.code==='MISSING_SALARY'))});
check('missing salary is flagged',()=>{let r=make();r.salaryRates=[];assert.ok(calc(r).issues.some(x=>x.code==='MISSING_SALARY'))});
check('missing hire date is flagged',()=>{let r=make();r.employees[0].hire_date=null;assert.ok(calc(r).issues.some(x=>x.code==='MISSING_HIRE_DATE'))});
check('salary applies by work date',()=>{let r=make();r.salaryRates.push({employee_id:'e1',effective_from:'2026-11-24',daily_salary:450});assert.equal(calc(r).employeeTotals[0].base,450)});
check('legacy extras do not affect pay',()=>{let r=make();r.extras=[{employee_id:'e1',check_in:'2026-11-16T00:00:00Z',check_out:null}];assert.equal(calc(r).summary.totalPay,600)});
check('inactive attendance review blocks confirmation without changing active totals',()=>{let r=make();r.historicalReview=[{id:'inactive',name:'Synthetic former employee'}];let result=calc(r);assert.equal(result.summary.totalPay,600);assert.equal(result.issues[0].code,'INACTIVE_ATTENDANCE_REVIEW');assert.equal(result.issues[0].employeeName,'Synthetic former employee')});
check('input report is not mutated',()=>{let r=make(),s=JSON.stringify(r);calc(r);assert.equal(JSON.stringify(r),s)});
function mock({stored=null,fingerprints=['same','same']}={}){
 let calls=[],i=0,chain={select(){return this},eq(){return this},async maybeSingle(){return{data:stored,error:null}}};
 return{calls,from(){return chain},async rpc(name,args){calls.push({name,args});if(name==='payroll_source_fingerprint')return{data:fingerprints[Math.min(i++,fingerprints.length-1)],error:null};if(name==='confirm_payroll_snapshot')return{data:{ok:true,id:'synthetic',report:args.p_report},error:null};throw Error(name)}};
}
const api=new Function('buildRawQuincenaReport',support+'\nreturn {readPayrollReport,confirmPayrollReport};')(async()=>make());
let db=mock(),r=await api.readPayrollReport(db,'2026-11-16','2026-11-30');
assert.equal(r.summary.totalPay,600);assert.equal(r.sourceFingerprint,'same');count++;
db=mock({fingerprints:['before','after']});await assert.rejects(api.readPayrollReport(db,'2026-11-16','2026-11-30'),/cambiaron/);count++;
db=mock();await assert.rejects(api.confirmPayrollReport(db,'2026-11-16','2026-11-30','old'),/cambiaron/);assert.ok(!db.calls.some(x=>x.name==='confirm_payroll_snapshot'));count++;
db=mock();await assert.rejects(api.confirmPayrollReport(db,'2026-11-16','2026-11-30',null),/Actualiza/);count++;
db=mock();await api.confirmPayrollReport(db,'2026-11-16','2026-11-30','same');assert.equal(db.calls.find(x=>x.name==='confirm_payroll_snapshot').args.p_report.summary.totalPay,600);count++;
let stored={...r,employees:[{...r.employees[0],active:false}]};
db=mock({stored:{id:'closed',confirmed_at:'2026-12-01T00:00:00Z',report:stored}});
let old=await api.readPayrollReport(db,'2026-11-16','2026-11-30');assert.equal(old.period.status,'confirmed');assert.equal(old.employees[0].active,false);assert.equal(db.calls.length,0);count++;
db=mock({stored:{id:'closed',confirmed_at:'2026-12-01T00:00:00Z',report:stored}});
assert.ok((await api.confirmPayrollReport(db,'2026-11-16','2026-11-30','stale')).alreadyConfirmed);assert.equal(db.calls.length,0);count++;
assert.ok(frontend.includes("'Pago HE','Préstamo','Total'"));
assert.ok(frontend.includes('expectedFingerprint:R.sourceFingerprint'));
assert.ok(!frontend.includes('employeeCount:R.employees.length,totalDays,totalPay'));
const cellSource=source.slice(source.indexOf('function csvSafeCell('),source.indexOf('function csv(){'));
const safe=new Function(cellSource+';return csvSafeCell;')();
assert.equal(safe('=1+1'),"'=1+1");assert.equal(safe('  @x'),"'  @x");assert.equal(safe(100),'100');

const patchFixture="sb.from('manager_access');\nDeno.serve(async req=>{\nconst body={};const action='';const sb={};\n  if(action==='quincena_report'){\n    const startDate=String(body.startDate||''),endDate=String(body.endDate||'');\n    const [{data:employees,error:e1}]=await Promise.all([sb.from('employees').select('id,employee_code,name,schedule_start,schedule_end,active,hire_date').eq('active',true).order('name')]);\n    const holidaySet=new Set();\n    for(const emp of employees||[]){}\n    return json({ok:true,startDate,endDate,employees,attendance:[],salaryRates:[],overtimeRates:[],loans:[]});\n  }\n  if(action==='set_quincena_exclusion'){}\n  if(action==='confirm_quincena'){\n    const employeeCount=Number(body.employeeCount)||0;\n    return json({ok:true});\n  }\n  if(action==='get_audit_log'){}\ntry{}catch(e){console.error(e);return json({error:'Error del servidor'},500)}\n});";
const candidate=patchManager(patchFixture,support);
assert.ok(candidate.includes('body.expectedFingerprint'));
assert.ok(!candidate.includes('const employeeCount=Number(body.employeeCount)'));
new Script(stripTypeScriptTypes(candidate,{mode:'strip'}));
console.log(count+' payroll cases + frontend syntax/export checks passed. Database and browser integration checks are separate.');

