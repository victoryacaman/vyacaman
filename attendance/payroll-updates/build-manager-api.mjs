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
 const raw=block.slice(queryStart,retStart)+'    return '+block.slice(retStart+'    return json('.length,retEnd)+';\n';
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
