// Builds a local, synthetic-only UI fixture. It never calls Supabase.
import {readFileSync,writeFileSync} from 'node:fs';
const html=readFileSync(new URL('../gerente/index.html',import.meta.url),'utf8');
const support=readFileSync(new URL('./payroll-support.js',import.meta.url),'utf8');
const output=process.argv[2];if(!output)throw Error('Pass the fixture HTML output path.');
const script=`<script>${support}
const fixtureEmployee={id:'00000000-0000-0000-0000-000000000001',employee_code:'TEST',name:'Empleado de prueba',schedule_start:'06:00',schedule_end:'12:00',hire_date:'2026-01-01',active:true};
let fixtureRevision=1,fixtureSalary=400,fixtureSaved=null;
function fixtureReport(startDate,endDate){
 const attendance=[{id:'test-real',employee_id:fixtureEmployee.id,work_date:'2026-11-24',check_in:'2026-11-24T12:00:00Z',check_out:'2026-11-24T23:45:00Z'}];
 for(const day of ['21','22','28','29'])attendance.push({id:'test-auto-'+day,employee_id:fixtureEmployee.id,work_date:'2026-11-'+day,check_in:'2026-11-'+day+'T12:00:00Z',check_out:'2026-11-'+day+'T18:00:00Z',synthetic:true});
 const r={ok:true,startDate,endDate,employees:fixtureEmployee.active?[{...fixtureEmployee}]:[],attendance,extras:[],salaryRates:[{employee_id:fixtureEmployee.id,daily_salary:fixtureSalary,effective_from:'2026-01-01'}],overtimeRates:[{employee_id:fixtureEmployee.id,overtime_rate:300,effective_from:'2026-01-01'}],loans:[{employee_id:fixtureEmployee.id,loan_amount:100,effective_from:'2026-01-01'}]};
 return {...r,...calculatePayroll(r),sourceFingerprint:'revision-'+fixtureRevision,period:{status:'draft'}};
}
const fixtureNativeFetch=window.fetch.bind(window);
window.confirm=()=>true;
window.fetch=async(_url,options)=>{
 if(!String(_url).endsWith('/manager-api'))return fixtureNativeFetch(_url,options);
 const b=JSON.parse(options.body);let result,status=200;
 if(b.passcode!=='synthetic-manager'){result={error:'Código incorrecto de prueba'};status=401}
 else if(b.action==='dashboard')result={ok:true,date:'2026-12-01',employees:fixtureEmployee.active?[{...fixtureEmployee}]:[],attendance:[],extras:[],overtimeRates:[{employee_id:fixtureEmployee.id,overtime_rate:300,effective_from:'2026-01-01'}],loans:[{employee_id:fixtureEmployee.id,loan_amount:100,effective_from:'2026-01-01'}]};
 else if(b.action==='quincena_report')result=fixtureSaved?{...fixtureSaved.report,period:{status:'confirmed',id:fixtureSaved.id,confirmedAt:fixtureSaved.confirmedAt}}:fixtureReport(b.startDate,b.endDate);
 else if(b.action==='set_daily_salary'){fixtureSalary=b.dailySalary;fixtureRevision++;result={ok:true,salaryRate:{employee_id:fixtureEmployee.id,daily_salary:fixtureSalary,effective_from:b.effectiveFrom}}}
 else if(b.action==='confirm_quincena'){
  if(b.expectedFingerprint!=='revision-'+fixtureRevision){result={error:'Los datos cambiaron.'};status=409}
  else{fixtureSaved={ok:true,id:'synthetic-period',confirmedAt:'2026-12-01T18:00:00Z',report:fixtureReport(b.startDate,b.endDate)};result=fixtureSaved}
 }else if(b.action==='get_audit_log')result={ok:true,entries:[]};
 else{result={error:'Acción no simulada'};status=400}
 return new Response(JSON.stringify(result),{status,headers:{'Content-Type':'application/json'}});
};
const fixtureCreateURL=URL.createObjectURL.bind(URL);
URL.createObjectURL=blob=>{blob.text().then(text=>document.getElementById('fixture-csv').textContent=text);return fixtureCreateURL(blob)};
const fixtureAnchorClick=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(!this.download.startsWith('emprenza-quincena-'))return fixtureAnchorClick.call(this)};
window.open=()=>({document:{write(text){document.getElementById('fixture-planilla').textContent=text},close(){}},focus(){},print(){}});
window.addEventListener('DOMContentLoaded',()=>{
 const box=document.createElement('section');box.style.cssText='padding:20px;border:2px dashed orange';
 box.innerHTML='<b>SOLO PRUEBA LOCAL — DATOS SINTÉTICOS</b><button id="fixture-deactivate">Simular baja (solo prueba)</button><pre id="fixture-csv"></pre><pre id="fixture-planilla"></pre>';
 document.body.appendChild(box);document.getElementById('fixture-deactivate').onclick=()=>fixtureEmployee.active=false;
});
</script>`;
writeFileSync(output,html.replace('</head>',script+'</head>'));
console.log(output);
