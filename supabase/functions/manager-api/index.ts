import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Access-Control-Allow-Methods':'POST,OPTIONS'};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,'Content-Type':'application/json'}});
const b64=(s:string)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const toB64=(a:ArrayBuffer)=>btoa(String.fromCharCode(...new Uint8Array(a)));
async function pbkdf(value:string,salt:string){const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(value),'PBKDF2',false,['deriveBits']);const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:b64(salt),iterations:200000},key,256);return toB64(bits)}
async function pinAlreadyUsed(sb:any,pin:string,excludeId?:string){
 const {data:rows,error}=await sb.from('employees').select('id,pin_salt,pin_hash').eq('active',true); if(error) throw error;
 for(const row of rows||[]){ if(excludeId&&row.id===excludeId) continue; if((await pbkdf(pin,row.pin_salt))===row.pin_hash) return true; }
 return false;
}
function dateHN(){return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Tegucigalpa',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())}
function validDate(s:string){return /^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s+'T00:00:00Z'))}
function daysInclusive(a:string,b:string){return Math.floor((Date.parse(b+'T00:00:00Z')-Date.parse(a+'T00:00:00Z'))/86400000)+1}

// --- Brute-force throttle on manager passcode guesses (auth_attempts table, service_role only) ---
function clientIp(req:Request):string{
  const fwd=req.headers.get('x-forwarded-for');
  if(fwd) return fwd.split(',')[0].trim();
  return req.headers.get('x-real-ip')||'unknown';
}
const RATE_WINDOW_MIN=15;
const RATE_MAX_FAILURES=5; // this passcode gates salary/loan/employee data -- tighter than the PIN kiosk
async function isRateLimited(sb:any,fn:string,ip:string,max:number):Promise<boolean>{
  const since=new Date(Date.now()-RATE_WINDOW_MIN*60000).toISOString();
  const {count,error}=await sb.from('auth_attempts').select('id',{count:'exact',head:true})
    .eq('function_name',fn).eq('ip',ip).eq('success',false).gte('created_at',since);
  if(error) throw error;
  return (count||0)>=max;
}
async function logAttempt(sb:any,fn:string,ip:string,success:boolean){
  await sb.from('auth_attempts').insert({function_name:fn,ip,success});
  if(Math.random()<0.05){
    await sb.from('auth_attempts').delete().lt('created_at',new Date(Date.now()-24*3600000).toISOString());
  }
}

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
function calc(e){let A=(R.attendance||[]).filter(a=>a.employee_id===e.id),pA=A.filter(a=>!a.excluded),done=pA.filter(a=>a.check_out),days=new Set(done.map(a=>a.work_date)).size,base=done.reduce((s,a)=>s+salary(e.id,a.work_date),0),hh=done.reduce((s,a)=>s+otHoursFor(e,a),0),he=done.reduce((s,a)=>s+otPayFor(e,a,otHoursFor(e,a)),0),incomplete=pA.filter(a=>!a.check_out),manualKeys=new Set((R.additions||[]).filter(a=>a.employee_id===e.id).map(a=>a.work_date)),manualDays=new Set(done.filter(a=>a.manual||manualKeys.has(a.work_date)).map(a=>a.work_date)),resolvedInc=incomplete.filter(a=>manualDays.has(a.work_date)).length,inc=incomplete.length-resolvedInc,ln=loan(e.id,R.endDate);return{days,base,he,loan:ln,total:Math.max(0,base+he-ln),hh,inc,resolvedInc,current:salary(e.id,R.endDate)}}
 const employeeTotals=(R.employees||[]).map(e=>({...calc(e),employee_id:e.id}));
 const issues=(R.historicalReview||[]).map(e=>({code:'INACTIVE_ATTENDANCE_REVIEW',employeeId:e.id,employeeName:e.name,message:'Hay asistencia de una persona inactiva en este período. El total aún no incluye su pago; revisa su fecha de salida antes de confirmar.'}));
 for(const e of R.employees||[]) {
  const p=employeeTotals.find(x=>x.employee_id===e.id);
  if(!e.hire_date) issues.push({code:'MISSING_HIRE_DATE',employeeId:e.id,message:'Falta fecha de ingreso.'});
  if(p.inc) issues.push({code:'INCOMPLETE_ATTENDANCE',employeeId:e.id,count:p.inc,message:'Hay asistencia sin salida.'});
  if(p.loan>p.base+p.he) issues.push({code:'LOAN_EXCEEDS_GROSS',employeeId:e.id,message:'La deducción de préstamo supera el pago bruto.'});
  for(const row of (R.attendance||[]).filter(a=>a.employee_id===e.id&&!a.excluded&&a.check_out)) {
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

async function buildRawQuincenaReport(sb:any,startDate:string,endDate:string){
    const [{data:employees,error:e1},{data:attendance,error:e2},{data:extras,error:e3},{data:salaryRates,error:e4},{data:overtimeRates,error:e5},{data:loans,error:e6},{data:holidays,error:e7},{data:exclusions,error:e8},{data:additions,error:e9},{data:otExclusions,error:e10}]=await Promise.all([
      sb.from('employees').select('id,employee_code,name,schedule_start,schedule_end,active,hire_date').order('name'),
      sb.from('attendance_sessions').select('*').gte('work_date',startDate).lte('work_date',endDate).order('work_date'),
      sb.from('extra_sessions').select('*').gte('work_date',startDate).lte('work_date',endDate).order('work_date'),
      sb.from('employee_daily_salary_rates').select('employee_id,daily_salary,effective_from').lte('effective_from',endDate).order('effective_from'),
      sb.from('employee_overtime_rates').select('employee_id,overtime_rate,effective_from').lte('effective_from',endDate).order('effective_from'),
      sb.from('employee_loans').select('employee_id,loan_amount,effective_from').lte('effective_from',endDate).order('effective_from'),
      sb.from('honduras_holidays').select('date').gte('date',startDate).lte('date',endDate),
      sb.from('quincena_exclusions').select('employee_id,work_date,reason').gte('work_date',startDate).lte('work_date',endDate),
      sb.from('quincena_additions').select('employee_id,work_date,reason').gte('work_date',startDate).lte('work_date',endDate),
      sb.from('quincena_ot_exclusions').select('employee_id,work_date,reason').gte('work_date',startDate).lte('work_date',endDate)
    ]); if(e1||e2||e3||e4||e5||e6||e7||e8||e9||e10) throw (e1||e2||e3||e4||e5||e6||e7||e8||e9||e10);
    const activeEmployees=(employees||[]).filter((e:any)=>e.active);
    const periodEmployeeIds=new Set([...(attendance||[]),...(additions||[])].map((row:any)=>row.employee_id));
    const historicalReview=(employees||[]).filter((e:any)=>!e.active&&periodEmployeeIds.has(e.id)).map((e:any)=>({id:e.id,name:e.name,employee_code:e.employee_code}));
    const holidaySet=new Set((holidays||[]).map((h:any)=>h.date));
    const excludeKeys=new Set((exclusions||[]).map((x:any)=>x.employee_id+'|'+x.work_date));
    const additionKeys=new Set((additions||[]).map((x:any)=>x.employee_id+'|'+x.work_date));
    const otExcludeKeys=new Set((otExclusions||[]).map((x:any)=>x.employee_id+'|'+x.work_date));
    const today=dateHN();
    const realKeys=new Set((attendance||[]).filter((a:any)=>a.check_out).map((a:any)=>a.employee_id+'|'+a.work_date));
    const synthetic:any[]=[];
    for(const emp of activeEmployees){
      let d=new Date(startDate+'T00:00:00Z'); const end=new Date(endDate+'T00:00:00Z');
      while(d<=end){
        const ds=d.toISOString().slice(0,10); const dow=d.getUTCDay();
        const isWeekend=dow===0||dow===6; const isHoliday=holidaySet.has(ds);
        const key=emp.id+'|'+ds;
        if(!realKeys.has(key)&&ds<=today&&emp.hire_date&&emp.hire_date<=ds){
          if(isWeekend||isHoliday){
            synthetic.push({id:'auto-'+key,employee_id:emp.id,work_date:ds,check_in:ds+'T12:00:00Z',check_out:ds+'T18:00:00Z',synthetic:true,excluded:excludeKeys.has(key),otExcluded:otExcludeKeys.has(key)});
          }else if(additionKeys.has(key)){
            synthetic.push({id:'manual-'+key,employee_id:emp.id,work_date:ds,check_in:ds+'T12:00:00Z',check_out:ds+'T18:00:00Z',manual:true,excluded:excludeKeys.has(key),otExcluded:otExcludeKeys.has(key)});
          }
        }
        d.setUTCDate(d.getUTCDate()+1);
      }
    }
    const attendanceOut=(attendance||[]).map((a:any)=>({...a,excluded:excludeKeys.has(a.employee_id+'|'+a.work_date),otExcluded:otExcludeKeys.has(a.employee_id+'|'+a.work_date)}));
    const extrasOut=(extras||[]).map((x:any)=>({...x,excluded:excludeKeys.has(x.employee_id+'|'+x.work_date)}));
    return {ok:true,startDate,endDate,employees:activeEmployees,historicalReview,attendance:[...attendanceOut,...synthetic],extras:extrasOut,salaryRates,overtimeRates,loans,exclusions:exclusions||[],additions:additions||[],otExclusions:otExclusions||[]};
}

Deno.serve(async req=>{
 if(req.method==='OPTIONS') return new Response('ok',{headers:cors});
 if(req.method!=='POST') return json({error:'Método no permitido'},405);
 try{
  const body=await req.json(); const passcode=String(body.passcode||''); const action=String(body.action||'dashboard');
  const sb=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const ip=clientIp(req);
  if(await isRateLimited(sb,'manager-api',ip,RATE_MAX_FAILURES)){
    return json({error:'Demasiados intentos. Intenta de nuevo en unos minutos.'},429);
  }
  const {data:access,error:aErr}=await sb.from('manager_access').select('*').eq('id',1).single(); if(aErr) throw aErr;
  if((await pbkdf(passcode,access.passcode_salt))!==access.passcode_hash){
    await logAttempt(sb,'manager-api',ip,false);
    return json({error:'Código de gerente incorrecto'},401);
  }
  await logAttempt(sb,'manager-api',ip,true);

  if(action==='dashboard'){
    const date=dateHN();
    const [{data:employees,error:e1},{data:attendance,error:e2},{data:extras,error:e3},{data:overtimeRates,error:e4},{data:loans,error:e5}]=await Promise.all([
      sb.from('employees').select('id,employee_code,name,schedule_start,schedule_end,active,hire_date').eq('active',true).order('name'),
      sb.from('attendance_sessions').select('*').eq('work_date',date),
      sb.from('extra_sessions').select('*').eq('work_date',date),
      sb.from('employee_overtime_rates').select('employee_id,overtime_rate,effective_from').order('effective_from'),
      sb.from('employee_loans').select('employee_id,loan_amount,effective_from').order('effective_from')
    ]); if(e1||e2||e3||e4||e5) throw (e1||e2||e3||e4||e5);
    return json({ok:true,date,employees,attendance,extras,overtimeRates,loans});
  }

  if(action==='quincena_report'){
    const startDate=String(body.startDate||''), endDate=String(body.endDate||'');
    if(!validDate(startDate)||!validDate(endDate)||startDate>endDate) return json({error:'Rango de fechas inválido'},400);
    const span=daysInclusive(startDate,endDate);
    if(span<1||span>16) return json({error:'El reporte de quincena debe cubrir entre 1 y 16 días.'},400);
    return json(await readPayrollReport(sb,startDate,endDate));
  }

  if(action==='set_quincena_exclusion'){
    const employeeId=String(body.employeeId||''), workDate=String(body.workDate||''), reason=body.reason?String(body.reason).slice(0,500):null;
    if(!employeeId||!validDate(workDate)) return json({error:'Empleado y fecha válida son requeridos.'},400);
    const {data:employee,error:eErr}=await sb.from('employees').select('id,name,employee_code').eq('id',employeeId).single();
    if(eErr) throw eErr;
    const {data,error}=await sb.from('quincena_exclusions')
      .upsert({employee_id:employeeId,work_date:workDate,reason,created_by:'manager'},{onConflict:'employee_id,work_date'})
      .select('employee_id,work_date,reason').single();
    if(error) throw error;
    await sb.from('audit_log').insert({employee_id:employeeId,action:'ASISTENCIA_EXCLUIDA',actor:'manager',metadata:{work_date:workDate,reason}});
    return json({ok:true,employee,exclusion:data});
  }

  if(action==='clear_quincena_exclusion'){
    const employeeId=String(body.employeeId||''), workDate=String(body.workDate||'');
    if(!employeeId||!validDate(workDate)) return json({error:'Empleado y fecha válida son requeridos.'},400);
    const {error}=await sb.from('quincena_exclusions').delete().eq('employee_id',employeeId).eq('work_date',workDate);
    if(error) throw error;
    await sb.from('audit_log').insert({employee_id:employeeId,action:'ASISTENCIA_EXCLUSION_REVERTIDA',actor:'manager',metadata:{work_date:workDate}});
    return json({ok:true});
  }

  if(action==='set_quincena_addition'){
    const employeeId=String(body.employeeId||''), workDate=String(body.workDate||''), reason=body.reason?String(body.reason).slice(0,500):null;
    if(!employeeId||!validDate(workDate)) return json({error:'Empleado y fecha válida son requeridos.'},400);
    const today=dateHN();
    if(workDate>today) return json({error:'No se puede agregar un día futuro.'},400);
    const {data:employee,error:eErr}=await sb.from('employees').select('id,name,employee_code,hire_date').eq('id',employeeId).single();
    if(eErr) throw eErr;
    if(!employee.hire_date||employee.hire_date>workDate){
      return json({error:'Este empleado no tiene fecha de ingreso registrada, o la fecha es anterior a su ingreso.'},400);
    }
    const {data:realRows,error:rErr}=await sb.from('attendance_sessions').select('id').eq('employee_id',employeeId).eq('work_date',workDate).not('check_out','is',null);
    if(rErr) throw rErr;
    if(realRows&&realRows.length) return json({error:'Ya existe un registro real para esta fecha.'},400);
    const {data,error}=await sb.from('quincena_additions')
      .upsert({employee_id:employeeId,work_date:workDate,reason,created_by:'manager'},{onConflict:'employee_id,work_date'})
      .select('employee_id,work_date,reason').single();
    if(error) throw error;
    await sb.from('audit_log').insert({employee_id:employeeId,action:'ASISTENCIA_AGREGADA',actor:'manager',metadata:{work_date:workDate,reason}});
    return json({ok:true,employee,addition:data});
  }

  if(action==='set_ot_exclusion'){
    const employeeId=String(body.employeeId||''), workDate=String(body.workDate||''), reason=body.reason?String(body.reason).slice(0,500):null;
    if(!employeeId||!validDate(workDate)) return json({error:'Empleado y fecha válida son requeridos.'},400);
    const {data:employee,error:eErr}=await sb.from('employees').select('id,name,employee_code').eq('id',employeeId).single();
    if(eErr) throw eErr;
    const {data,error}=await sb.from('quincena_ot_exclusions')
      .upsert({employee_id:employeeId,work_date:workDate,reason,created_by:'manager'},{onConflict:'employee_id,work_date'})
      .select('employee_id,work_date,reason').single();
    if(error) throw error;
    await sb.from('audit_log').insert({employee_id:employeeId,action:'HORA_EXTRA_EXCLUIDA',actor:'manager',metadata:{work_date:workDate,reason}});
    return json({ok:true,employee,otExclusion:data});
  }

  if(action==='clear_ot_exclusion'){
    const employeeId=String(body.employeeId||''), workDate=String(body.workDate||'');
    if(!employeeId||!validDate(workDate)) return json({error:'Empleado y fecha válida son requeridos.'},400);
    const {error}=await sb.from('quincena_ot_exclusions').delete().eq('employee_id',employeeId).eq('work_date',workDate);
    if(error) throw error;
    await sb.from('audit_log').insert({employee_id:employeeId,action:'HORA_EXTRA_EXCLUSION_REVERTIDA',actor:'manager',metadata:{work_date:workDate}});
    return json({ok:true});
  }

  if(action==='confirm_quincena'){
    const startDate=String(body.startDate||''), endDate=String(body.endDate||'');
    if(!validDate(startDate)||!validDate(endDate)||startDate>endDate) return json({error:'Rango de fechas inválido'},400);
    const span=daysInclusive(startDate,endDate);
    if(span<1||span>16)return json({error:'El reporte debe cubrir entre 1 y 16 días.'},400);
    return json(await confirmPayrollReport(sb,startDate,endDate,body.expectedFingerprint));
  }

  if(action==='get_audit_log'){
    const {data:entries,error}=await sb.from('audit_log')
      .select('action,occurred_at,actor,metadata,employees(name,employee_code)')
      .not('action','in','(ENTRADA,SALIDA)')
      .order('occurred_at',{ascending:false})
      .limit(200);
    if(error) throw error;
    return json({ok:true,entries});
  }

  if(action==='set_daily_salary'){
    const employeeId=String(body.employeeId||''), effectiveFrom=String(body.effectiveFrom||'');
    const dailySalary=Number(body.dailySalary);
    if(!employeeId||!validDate(effectiveFrom)||!Number.isFinite(dailySalary)||dailySalary<=0||dailySalary>1000000){
      return json({error:'Empleado, salario diario mayor que cero y fecha efectiva son requeridos.'},400);
    }
    const {data:employee,error:eErr}=await sb.from('employees').select('id,name,employee_code').eq('id',employeeId).single();
    if(eErr) throw eErr;
    const {data,error}=await sb.from('employee_daily_salary_rates')
      .upsert({employee_id:employeeId,daily_salary:dailySalary,effective_from:effectiveFrom,created_by:'manager'},{onConflict:'employee_id,effective_from'})
      .select('employee_id,daily_salary,effective_from').single();
    if(error) throw error;
    await sb.from('audit_log').insert({employee_id:employeeId,action:'SALARIO_DIARIO_ACTUALIZADO',actor:'manager',metadata:{daily_salary:dailySalary,effective_from:effectiveFrom}});
    return json({ok:true,employee,salaryRate:data});
  }

  if(action==='set_overtime_rate'){
    const employeeId=String(body.employeeId||''), effectiveFrom=String(body.effectiveFrom||'');
    const overtimeRate=Number(body.overtimeRate);
    if(!employeeId||!validDate(effectiveFrom)||!Number.isFinite(overtimeRate)||overtimeRate<=0||overtimeRate>1000000){
      return json({error:'Empleado, valor de hora extra mayor que cero y fecha efectiva son requeridos.'},400);
    }
    const {data:employee,error:eErr}=await sb.from('employees').select('id,name,employee_code').eq('id',employeeId).single();
    if(eErr) throw eErr;
    const {data,error}=await sb.from('employee_overtime_rates')
      .upsert({employee_id:employeeId,overtime_rate:overtimeRate,effective_from:effectiveFrom,created_by:'manager'},{onConflict:'employee_id,effective_from'})
      .select('employee_id,overtime_rate,effective_from').single();
    if(error) throw error;
    await sb.from('audit_log').insert({employee_id:employeeId,action:'VALOR_HORA_EXTRA_ACTUALIZADO',actor:'manager',metadata:{overtime_rate:overtimeRate,effective_from:effectiveFrom}});
    return json({ok:true,employee,overtimeRate:data});
  }

  if(action==='set_loan_amount'){
    const employeeId=String(body.employeeId||''), effectiveFrom=String(body.effectiveFrom||'');
    const loanAmount=Number(body.loanAmount);
    if(!employeeId||!validDate(effectiveFrom)||!Number.isFinite(loanAmount)||loanAmount<0||loanAmount>1000000){
      return json({error:'Empleado, monto de préstamo válido (0 o mayor) y fecha efectiva son requeridos.'},400);
    }
    const {data:employee,error:eErr}=await sb.from('employees').select('id,name,employee_code').eq('id',employeeId).single();
    if(eErr) throw eErr;
    const {data,error}=await sb.from('employee_loans')
      .upsert({employee_id:employeeId,loan_amount:loanAmount,effective_from:effectiveFrom,created_by:'manager'},{onConflict:'employee_id,effective_from'})
      .select('employee_id,loan_amount,effective_from').single();
    if(error) throw error;
    await sb.from('audit_log').insert({employee_id:employeeId,action:'PRESTAMO_ACTUALIZADO',actor:'manager',metadata:{loan_amount:loanAmount,effective_from:effectiveFrom}});
    return json({ok:true,employee,loan:data});
  }

  if(action==='set_hire_date'){
    const employeeId=String(body.employeeId||''), hireDate=String(body.hireDate||'');
    if(!employeeId||!validDate(hireDate)){
      return json({error:'Empleado y fecha de ingreso válida son requeridos.'},400);
    }
    const {data:employee,error}=await sb.from('employees').update({hire_date:hireDate}).eq('id',employeeId)
      .select('id,name,employee_code,hire_date').single();
    if(error) throw error;
    await sb.from('audit_log').insert({employee_id:employeeId,action:'FECHA_INGRESO_ACTUALIZADA',actor:'manager',metadata:{hire_date:hireDate}});
    return json({ok:true,employee,hireDate:employee.hire_date});
  }

  if(action==='delete_employee'){
    const employeeId=String(body.employeeId||'');
    const {data,error}=await sb.from('employees').update({active:false}).eq('id',employeeId).select('id,name').single(); if(error) throw error;
    await sb.from('audit_log').insert({employee_id:data.id,action:'EMPLEADO_DESACTIVADO',actor:'manager'});
    return json({ok:true,employee:data});
  }

  if(action==='add_employee'){
    const name=String(body.name||'').trim(), pin=String(body.pin||''), start=String(body.start||'08:00'), end=String(body.end||'17:00');
    if(!name||!/^\d{4,6}$/.test(pin)) return json({error:'Nombre y PIN de 4–6 dígitos requeridos'},400);
    if(await pinAlreadyUsed(sb,pin)) return json({error:'Ese PIN ya está asignado a otro empleado.'},409);
    const saltBytes=crypto.getRandomValues(new Uint8Array(16)); const salt=btoa(String.fromCharCode(...saltBytes)); const hash=await pbkdf(pin,salt);
    const {data:codes,error:cErr}=await sb.from('employees').select('employee_code'); if(cErr) throw cErr;
    let maxCode=0; for(const r of codes||[]){const n=Number(String(r.employee_code||'').replace(/\D/g,'')); if(Number.isFinite(n)) maxCode=Math.max(maxCode,n)}
    const code='E'+String(maxCode+1).padStart(3,'0');
    const {data,error}=await sb.from('employees').insert({employee_code:code,name,pin_salt:salt,pin_hash:hash,schedule_start:start,schedule_end:end}).select('id,employee_code,name,schedule_start,schedule_end').single(); if(error) throw error;
    await sb.from('audit_log').insert({employee_id:data.id,action:'EMPLEADO_CREADO',actor:'manager',metadata:{pin_assigned:true}});
    return json({ok:true,employee:data,pinAssigned:pin});
  }

  if(action==='change_pin'){
    const employeeId=String(body.employeeId||''), pin=String(body.pin||'');
    if(!employeeId||!/^\d{4,6}$/.test(pin)) return json({error:'Selecciona un empleado e ingresa un PIN de 4–6 dígitos.'},400);
    const {data:employee,error:eErr}=await sb.from('employees').select('id,name').eq('id',employeeId).eq('active',true).single(); if(eErr) throw eErr;
    if(await pinAlreadyUsed(sb,pin,employeeId)) return json({error:'Ese PIN ya está asignado a otro empleado.'},409);
    const saltBytes=crypto.getRandomValues(new Uint8Array(16)); const salt=btoa(String.fromCharCode(...saltBytes)); const hash=await pbkdf(pin,salt);
    const {error}=await sb.from('employees').update({pin_salt:salt,pin_hash:hash}).eq('id',employeeId); if(error) throw error;
    await sb.from('audit_log').insert({employee_id:employeeId,action:'PIN_ACTUALIZADO',actor:'manager'});
    return json({ok:true,employee:{id:employee.id,name:employee.name},pinAssigned:pin});
  }

  return json({error:'Acción inválida'},400);
 }catch(e){console.error(e);if((e as any)?.code==='P0001')return json({error:(e as any).message},409);return json({error:'Error del servidor'},500)}
});
