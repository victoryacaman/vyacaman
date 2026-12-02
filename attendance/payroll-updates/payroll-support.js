// Copied from the current manager page to preserve its established payroll policy.
function calculatePayroll(report) {
 const R=report;
 function min(t){let[a,b]=String(t).slice(0,5).split(':').map(Number);return a*60+b}
function salary(id,date){let r=(R?.salaryRates||[]).filter(x=>x.employee_id===id&&x.effective_from<=date).sort((a,b)=>a.effective_from.localeCompare(b.effective_from));return r.length?+r[r.length-1].daily_salary:0}
function loan(id,date){let r=(R?.loans||[]).filter(x=>x.employee_id===id&&x.effective_from<=date).sort((a,b)=>a.effective_from.localeCompare(b.effective_from));return r.length?+r[r.length-1].loan_amount:0}
function overtimeRate(id,date){let r=(R?.overtimeRates||[]).filter(x=>x.employee_id===id&&x.effective_from<=date).sort((a,b)=>a.effective_from.localeCompare(b.effective_from));return r.length?+r[r.length-1].overtime_rate:0}
function sched(e){let s=min(e.schedule_start),n=min(e.schedule_end);if(n<=s)n+=1440;return Math.max(.25,(n-s)/60)}const OT_TRIGGER_MIN=240,OT_FLAT_HOURS=1;
function otTriggers(e,a){if(!a.check_out)return false;let trigger=min(e.schedule_end)+OT_TRIGGER_MIN,p=new Intl.DateTimeFormat('en-US',{timeZone:'America/Tegucigalpa',hour:'2-digit',minute:'2-digit',hour12:false}).formatToParts(new Date(a.check_out)),outMin=+p.find(x=>x.type==='hour').value*60+ +p.find(x=>x.type==='minute').value,outDate=new Date(a.check_out).toLocaleDateString('en-CA',{timeZone:'America/Tegucigalpa'});if(outDate!==a.work_date)outMin+=1440;return outMin>trigger}
function otHoursFor(e,a){return (!a.otExcluded&&otTriggers(e,a))?OT_FLAT_HOURS:0}
function otPayFor(e,a,hours){if(hours<=0)return 0;let ot=overtimeRate(e.id,a.work_date);if(ot>0)return ot*hours;let sal=salary(e.id,a.work_date);return sal/sched(e)*hours*1.25}
function calc(e){let A=(R.attendance||[]).filter(a=>a.employee_id===e.id),pA=A.filter(a=>!a.excluded&&!a.employmentExcluded&&(!e.hire_date||a.work_date>=e.hire_date)&&(!e.employment_end_date||a.work_date<=e.employment_end_date)),done=pA.filter(a=>a.check_out),days=new Set(done.map(a=>a.work_date)).size,base=done.reduce((s,a)=>s+salary(e.id,a.work_date),0),hh=done.reduce((s,a)=>s+otHoursFor(e,a),0),he=done.reduce((s,a)=>s+otPayFor(e,a,otHoursFor(e,a)),0),incomplete=pA.filter(a=>!a.check_out),manualKeys=new Set((R.additions||[]).filter(a=>a.employee_id===e.id).map(a=>a.work_date)),manualDays=new Set(done.filter(a=>a.manual||manualKeys.has(a.work_date)).map(a=>a.work_date)),resolvedInc=incomplete.filter(a=>manualDays.has(a.work_date)).length,inc=incomplete.length-resolvedInc,ln=loan(e.id,R.endDate);return{days,base,he,loan:ln,total:Math.max(0,base+he-ln),hh,inc,resolvedInc,current:salary(e.id,R.endDate)}}
 const employeeTotals=(R.employees||[]).map(e=>({...calc(e),employee_id:e.id}));
 const issues=(R.historicalReview||[]).map(e=>({code:'INACTIVE_ATTENDANCE_REVIEW',employeeId:e.id,employeeName:e.name,message:'Falta la fecha oficial de salida de una persona inactiva que podría pertenecer a este período. Su pago aún no está incluido; revisa sus fechas antes de confirmar.'}));
 issues.push(...(R.employmentIssues||[]));
 for(const e of R.employees||[]) {
  const p=employeeTotals.find(x=>x.employee_id===e.id);
  if(!e.hire_date) issues.push({code:'MISSING_HIRE_DATE',employeeId:e.id,message:'Falta fecha de ingreso.'});
  if(p.inc) issues.push({code:'INCOMPLETE_ATTENDANCE',employeeId:e.id,count:p.inc,message:'Hay asistencia sin salida.'});
  if(p.loan>p.base+p.he) issues.push({code:'LOAN_EXCEEDS_GROSS',employeeId:e.id,message:'La deducción de préstamo supera el pago bruto.'});
  for(const row of (R.attendance||[]).filter(a=>a.employee_id===e.id&&!a.excluded&&!a.employmentExcluded&&a.check_out)) {
   if(!(salary(e.id,row.work_date)>0)) issues.push({code:'MISSING_SALARY',employeeId:e.id,workDate:row.work_date,message:'Falta salario vigente para un día pagable.'});
  }
 }
 const summary=employeeTotals.reduce((s,p)=>({employeeCount:s.employeeCount+1,totalDays:s.totalDays+p.days,totalBase:s.totalBase+p.base,totalOvertime:s.totalOvertime+p.he,totalLoans:s.totalLoans+p.loan,totalPay:s.totalPay+p.total}),{employeeCount:0,totalDays:0,totalBase:0,totalOvertime:0,totalLoans:0,totalPay:0});
 for(const k of ['totalBase','totalOvertime','totalLoans','totalPay'])summary[k]=Math.round((summary[k]+Number.EPSILON)*100)/100;
 return {employeeTotals,summary,issues,payrollVersion:'comersa-v1-preserved'};
}

async function payrollSourceFingerprint(sb,startDate,endDate) {
 const {data,error}=await sb.rpc('payroll_source_fingerprint',{p_start:startDate,p_end:endDate});
 if(error)throw error;
 return data;
}
function payrollConflict(message){return Object.assign(new Error(message),{code:'P0001'});}
async function storedPayrollReport(sb,startDate,endDate) {
 const {data,error}=await sb.from('payroll_periods').select('id,confirmed_at,report').eq('start_date',startDate).eq('end_date',endDate).maybeSingle();
 if(error)throw error;
 return data?{...data.report,period:{status:'confirmed',id:data.id,confirmedAt:data.confirmed_at}}:null;
}
async function readPayrollReport(sb,startDate,endDate) {
 const saved=await storedPayrollReport(sb,startDate,endDate);
 if(saved)return saved;
 const fingerprint=await payrollSourceFingerprint(sb,startDate,endDate);
 const raw=await buildRawQuincenaReport(sb,startDate,endDate);
 const after=await payrollSourceFingerprint(sb,startDate,endDate);
 if(fingerprint!==after)throw payrollConflict('Los datos cambiaron mientras se generaba el reporte. Intenta nuevamente.');
 return {...raw,...calculatePayroll(raw),sourceFingerprint:fingerprint,period:{status:'draft'}};
}
async function confirmPayrollReport(sb,startDate,endDate,expectedFingerprint) {
 const saved=await storedPayrollReport(sb,startDate,endDate);
 if(saved)return {ok:true,alreadyConfirmed:true,id:saved.period.id,confirmedAt:saved.period.confirmedAt,report:saved};
 if(typeof expectedFingerprint!=='string'||!expectedFingerprint)throw payrollConflict('Actualiza la página y genera el reporte antes de confirmar.');
 const report=await readPayrollReport(sb,startDate,endDate);
 if(report.sourceFingerprint!==expectedFingerprint)throw payrollConflict('Los datos cambiaron. Genera y revisa el reporte nuevamente.');
 if(report.issues.length)throw payrollConflict('Revisa los avisos del reporte antes de confirmar la quincena.');
 const {data,error}=await sb.rpc('confirm_payroll_snapshot',{p_start:startDate,p_end:endDate,p_report:report});
 if(error)throw error;
 return data;
}
