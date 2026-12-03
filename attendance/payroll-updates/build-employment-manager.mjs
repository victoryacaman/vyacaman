import{readFileSync,writeFileSync}from'node:fs';
import{resolve,dirname}from'node:path';
import{fileURLToPath}from'node:url';
export function patchEmploymentManager(source,policy,support){
 if(source.includes("const EMPLOYMENT_VERSION="))throw Error('Employment update already present');
 source=source.replace("  await sb.from('auth_attempts').insert({function_name:fn,ip,success});","  const {error}=await sb.from('auth_attempts').insert({function_name:fn,ip,success});\n  if(error)throw error;");
 const start=source.indexOf("// Copied from the current manager page"),end=source.indexOf("async function buildRawQuincenaReport");
 if(start<0||end<start)throw Error('Unexpected payroll source');
 source=source.slice(0,start)+policy+"\n"+support+"\n"+source.slice(end);
 source=source.replaceAll("id,employee_code,name,schedule_start,schedule_end,active,hire_date","id,employee_code,name,schedule_start,schedule_end,active,hire_date,employment_end_date");
 const oldSelection="    const activeEmployees=(employees||[]).filter((e:any)=>e.active);\n    const periodEmployeeIds=new Set([...(attendance||[]),...(additions||[])].map((row:any)=>row.employee_id));\n    const historicalReview=(employees||[]).filter((e:any)=>!e.active&&periodEmployeeIds.has(e.id)).map((e:any)=>({id:e.id,name:e.name,employee_code:e.employee_code}));";
 if(!source.includes(oldSelection))throw Error('Unexpected eligibility source');
 source=source.replace(oldSelection,"    const selected=selectEmploymentPeriod(employees,startDate,endDate);\n    const activeEmployees=selected.employees,historicalReview=selected.historicalReview;\n    const employmentIssues=employmentIssuesFor(employees,attendance,additions,exclusions);\n    const byId=new Map((employees||[]).map((e:any)=>[e.id,e]));");
 source=source.replace("ds<=today&&emp.hire_date&&emp.hire_date<=ds","ds<=today&&emp.hire_date&&withinEmployment(emp,ds)");
 source=source.replace("({...a,excluded:excludeKeys.has(a.employee_id+'|'+a.work_date),otExcluded:","({...a,employmentExcluded:byId.has(a.employee_id)?!withinEmployment(byId.get(a.employee_id),a.work_date):false,excluded:excludeKeys.has(a.employee_id+'|'+a.work_date),otExcluded:");
 source=source.replace("employees:activeEmployees,historicalReview,attendance:","employees:activeEmployees,historicalReview,employmentIssues,employmentVersion:EMPLOYMENT_VERSION,attendance:");
 source=source.replace("sb.from('employees').select('id,employee_code,name,schedule_start,schedule_end,active,hire_date,employment_end_date').eq('active',true).order('name')","sb.from('employees').select('id,employee_code,name,schedule_start,schedule_end,active,hire_date,employment_end_date').order('name')");
 source=source.replace("return json({ok:true,date,employees,attendance,extras,overtimeRates,loans});","return json({ok:true,date,employees:(employees||[]).filter((e:any)=>e.active&&withinEmployment(e,date)),personnel:employees||[],attendance,extras,overtimeRates,loans});");
 const oldDeactivate="  if(action==='delete_employee'){\n    const employeeId=String(body.employeeId||'');\n    if(!employeeId)return json({error:'Empleado requerido.'},400);\n    return json(await applyManagerChange(sb,action,{employeeId}));\n  }";
 if(!source.includes(oldDeactivate))throw Error('Unexpected deactivation source');
 return source.replace(oldDeactivate,"  if(action==='delete_employee'){\n    const employeeId=String(body.employeeId||''),endDate=String(body.endDate||'');\n    if(!employeeId||!validDate(endDate))return json({error:'Registra el último día oficial antes de desactivar. Actualiza la página si no ves el campo.'},400);\n    return json(await applyManagerChange(sb,action,{employeeId,endDate}));\n  }\n\n  if(action==='set_employment_end_date'){\n    const employeeId=String(body.employeeId||''),endDate=body.endDate?String(body.endDate):null;\n    if(!employeeId||(endDate!==null&&!validDate(endDate)))return json({error:'Empleado y fecha de salida válidos son requeridos.'},400);\n    return json(await applyManagerChange(sb,action,{employeeId,endDate}));\n  }");
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const[input,output]=process.argv.slice(2);if(!input||!output||resolve(input)===resolve(output))throw Error('Pass separate input and output paths.');
 const root=dirname(fileURLToPath(import.meta.url)),policy=readFileSync(resolve(root,'employment-policy.js'),'utf8').replace(/export \{[^}]+\};?\s*$/,'');
 writeFileSync(output,patchEmploymentManager(readFileSync(input,'utf8'),policy,readFileSync(resolve(root,'payroll-support.js'),'utf8')));
}
