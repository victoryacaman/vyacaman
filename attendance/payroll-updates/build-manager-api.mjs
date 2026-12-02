import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
export function patchManager(source,support) {
 if(!source.includes("sb.from('manager_access')")||source.includes('async function readPayrollReport'))throw Error('Unexpected manager-api baseline');
 const qStart=source.indexOf("  if(action==='quincena_report'){");
 const qEnd=source.indexOf("  if(action==='set_quincena_exclusion'){",qStart);
 if(qStart<0||qEnd<0)throw Error('Missing quincena block');
 const block=source.slice(qStart,qEnd);
 const queryStart=block.indexOf('    const [{data:employees');
 const retStart=block.indexOf('    return json({ok:true,startDate,endDate,employees');
 const retEnd=block.lastIndexOf(');');
 if(queryStart<0||retStart<0||retEnd<retStart)throw Error('Unexpected report shape');
 let raw=block.slice(queryStart,retStart)+'    return '+block.slice(retStart+'    return json('.length,retEnd)+';\n';
 const employeeQuery="sb.from('employees').select('id,employee_code,name,schedule_start,schedule_end,active,hire_date').eq('active',true).order('name')";
 if(!raw.includes(employeeQuery)||!raw.includes('for(const emp of employees||[])'))throw Error('Historical report baseline changed');
 raw=raw.replace(employeeQuery,employeeQuery.replace(".eq('active',true)",''));
 const eligibility=`    const activeEmployees=(employees||[]).filter((e:any)=>e.active);\n    const periodEmployeeIds=new Set([...(attendance||[]),...(additions||[])].map((row:any)=>row.employee_id));\n    const historicalReview=(employees||[]).filter((e:any)=>!e.active&&periodEmployeeIds.has(e.id)).map((e:any)=>({id:e.id,name:e.name,employee_code:e.employee_code}));\n`;
 raw=raw.replace('    const holidaySet=',eligibility+'    const holidaySet=');
 raw=raw.replace('for(const emp of employees||[])','for(const emp of activeEmployees)');
 raw=raw.replace('endDate,employees,attendance:','endDate,employees:activeEmployees,historicalReview,attendance:');
 const loader='\nasync function buildRawQuincenaReport(sb:any,startDate:string,endDate:string){\n'+raw+'}\n';
 const reportBranch=block.slice(0,queryStart)+'    return json(await readPayrollReport(sb,startDate,endDate));\n  }\n\n';
 source=source.slice(0,qStart)+reportBranch+source.slice(qEnd);
 const cStart=source.indexOf("  if(action==='confirm_quincena'){");
 const cEnd=source.indexOf("  if(action==='get_audit_log'){",cStart);
 if(cStart<0||cEnd<0)throw Error('Missing confirmation block');
 const confirm=`  if(action==='confirm_quincena'){\n    const startDate=String(body.startDate||''), endDate=String(body.endDate||'');\n    if(!validDate(startDate)||!validDate(endDate)||startDate>endDate) return json({error:'Rango de fechas inválido'},400);\n    const span=daysInclusive(startDate,endDate);\n    if(span<1||span>16)return json({error:'El reporte debe cubrir entre 1 y 16 días.'},400);\n    return json(await confirmPayrollReport(sb,startDate,endDate,body.expectedFingerprint));\n  }\n\n`;
 source=source.slice(0,cStart)+confirm+source.slice(cEnd);
 const catchOld="}catch(e){console.error(e);return json({error:'Error del servidor'},500)}";
 if(!source.includes(catchOld))throw Error('Missing error boundary');
 source=source.replace(catchOld,"}catch(e){console.error(e);if((e as any)?.code==='P0001')return json({error:(e as any).message},409);return json({error:'Error del servidor'},500)}");
 return source.replace('Deno.serve(',support+loader+'\nDeno.serve(');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const input=process.argv[2],output=process.argv[3];
 if(!input||!output)throw Error('Usage: node build-manager-api.mjs ORIGINAL_INDEX_TS OUTPUT_INDEX_TS');
 if(resolve(input)===resolve(output))throw Error('Keep the deployed original as a recovery copy.');
 const support=readFileSync(resolve(dirname(fileURLToPath(import.meta.url)),'payroll-support.js'),'utf8');
 writeFileSync(output,patchManager(readFileSync(input,'utf8'),support));
 console.log('Generated '+output+'; inspect the diff and run backend checks before deploying.');
}
