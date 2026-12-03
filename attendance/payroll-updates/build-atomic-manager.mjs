import {patchEmploymentManager} from './build-employment-manager.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export function patchAtomicManager(source) {
  if (source.includes('manager_apply_change') || !source.includes('async function readPayrollReport')) throw Error('Unexpected pre-atomic manager source');
  const replacements = {};
  for (const action of ['set_quincena_exclusion','clear_quincena_exclusion','set_quincena_addition','set_ot_exclusion','clear_ot_exclusion']) {
    replacements[action] = `  if(action==='${action}'){
    const employeeId=String(body.employeeId||''),workDate=String(body.workDate||''),reason=body.reason?String(body.reason).slice(0,500):null;
    if(!employeeId||!validDate(workDate))return json({error:'Empleado y fecha válida son requeridos.'},400);
    return json(await applyManagerChange(sb,action,{employeeId,workDate,reason}));
  }
`;
  }
  for (const [action, field, zeroAllowed] of [['set_daily_salary','dailySalary',false],['set_overtime_rate','overtimeRate',false],['set_loan_amount','loanAmount',true]]) {
    replacements[action] = `  if(action==='${action}'){
    const employeeId=String(body.employeeId||''),effectiveFrom=String(body.effectiveFrom||''),amount=Number(body.${field});
    if(!employeeId||!validDate(effectiveFrom)||!Number.isFinite(amount)||amount${zeroAllowed ? '<0' : '<=0'}||amount>1000000)return json({error:'Empleado, monto y fecha efectiva válidos son requeridos.'},400);
    return json(await applyManagerChange(sb,action,{employeeId,effectiveFrom,amount}));
  }
`;
  }
  replacements.set_hire_date = `  if(action==='set_hire_date'){
    const employeeId=String(body.employeeId||''),hireDate=String(body.hireDate||'');
    if(!employeeId||!validDate(hireDate))return json({error:'Empleado y fecha de ingreso válida son requeridos.'},400);
    return json(await applyManagerChange(sb,action,{employeeId,hireDate}));
  }
`;
  replacements.delete_employee = `  if(action==='delete_employee'){
    const employeeId=String(body.employeeId||'');
    if(!employeeId)return json({error:'Empleado requerido.'},400);
    return json(await applyManagerChange(sb,action,{employeeId}));
  }
`;
  replacements.add_employee = "  if(action==='add_employee'){\n    const name=String(body.name||'').trim(),pin=String(body.pin||''),start=String(body.start||''),end=String(body.end||''),hireDate=String(body.hireDate||'');\n    if(!name||name.length>150||!/^\\d{4,6}$/.test(pin))return json({error:'Nombre de hasta 150 caracteres y PIN de 4\u20136 d\u00edgitos requeridos'},400);\n    if(!validDate(hireDate))return json({error:'Selecciona la fecha oficial de ingreso. Si no ves el campo, actualiza la p\u00e1gina.'},400);\n    if(!/^(?:[01]\\d|2[0-3]):[0-5]\\d$/.test(start)||!/^(?:[01]\\d|2[0-3]):[0-5]\\d$/.test(end)||start===end)return json({error:'Ingresa horas de entrada y salida v\u00e1lidas y diferentes.'},400);\n    const state=await pinAssignmentState(sb,pin);\n    if(state.used)return json({error:'Ese PIN ya est\u00e1 asignado a otro empleado.'},409);\n    const salt=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))),hash=await pbkdf(pin,salt);\n    const data=await applyManagerChange(sb,action,{name,start,end,hireDate,pin_salt:salt,pin_hash:hash,pinSnapshot:state.snapshot});\n    return json({...data,pinAssigned:pin});\n  }\n";
  replacements.change_pin = `  if(action==='change_pin'){
    const employeeId=String(body.employeeId||''),pin=String(body.pin||'');
    if(!employeeId||!/^\\d{4,6}$/.test(pin))return json({error:'Selecciona un empleado e ingresa un PIN de 4–6 dígitos.'},400);
    const state=await pinAssignmentState(sb,pin,employeeId);
    if(state.used)return json({error:'Ese PIN ya está asignado a otro empleado.'},409);
    const salt=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))),hash=await pbkdf(pin,salt);
    const data=await applyManagerChange(sb,action,{employeeId,pin_salt:salt,pin_hash:hash,pinSnapshot:state.snapshot});
    return json({...data,pinAssigned:pin});
  }
`;
  source = source.replace(/function validDate\(s:string\).*\n/, "function validDate(s:string){if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(s))return false;const d=new Date(s+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s}\n");
  const matches = [...source.matchAll(/\n  if\(action==='([^']+)'\)\{/g)];
  const last = source.indexOf("\n  return json({error:'Acción inválida'},400);");
  if (last < 0) throw Error('Missing final action boundary');
  const found = new Set();
  for (let i = matches.length - 1; i >= 0; i--) {
    const action = matches[i][1];
    if (!replacements[action]) continue;
    found.add(action);
    source = source.slice(0, matches[i].index) + '\n' + replacements[action] + source.slice(i + 1 < matches.length ? matches[i + 1].index : last);
  }
  if (found.size !== Object.keys(replacements).length) throw Error('Missing manager mutation route');
  const pinStart = source.indexOf('async function pinAlreadyUsed('), pinEnd = source.indexOf('\nfunction dateHN()', pinStart);
  if (pinStart < 0 || pinEnd < pinStart) throw Error('Missing PIN validation helper');
  source = source.slice(0, pinStart) + `async function pinAssignmentState(sb:any,pin:string,excludeId?:string){
 const {data:rows,error}=await sb.from('employees').select('id,pin_salt,pin_hash').eq('active',true);if(error)throw error;
 const snapshot=(rows||[]).map((r:any)=>({id:r.id,pin_salt:r.pin_salt,pin_hash:r.pin_hash})).sort((a:any,b:any)=>a.id.localeCompare(b.id));
 for(const row of snapshot){if(excludeId&&row.id===excludeId)continue;if((await pbkdf(pin,row.pin_salt))===row.pin_hash)return{used:true,snapshot};}
 return{used:false,snapshot};
}
` + source.slice(pinEnd);
  const helper = `async function applyManagerChange(sb:any,action:string,payload:any){
 const {data,error}=await sb.rpc('manager_apply_change',{p_action:action,p_data:payload});
 if(error)throw error;
 if(!data?.ok)throw Error('Invalid manager mutation response');
 return data;
}
`;
  const root=new URL('.',import.meta.url),policy=readFileSync(new URL('employment-policy.js',root),'utf8').replace(/export \{[^}]+\};?\s*$/,'');
  return patchEmploymentManager(source.replace('Deno.serve(',helper+'\nDeno.serve('),policy,readFileSync(new URL('payroll-support.js',root),'utf8'));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output || resolve(input) === resolve(output)) throw Error('Pass separate pre-atomic input and candidate output paths.');
  writeFileSync(output, patchAtomicManager(readFileSync(input, 'utf8')));
  console.log('Generated atomic manager backend; validate SQL and request-handler checks before deploying.');
}
