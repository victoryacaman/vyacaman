import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext, Script} from 'node:vm';

const html=readFileSync(new URL('../gerente/index.html',import.meta.url),'utf8');
const source=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const employee={id:'synthetic-employee',employee_code:'TEST',name:'Empleado sintético',active:true,hire_date:'2026-01-01',schedule_start:'06:00',schedule_end:'12:00'};
const dashboard={ok:true,date:'2026-12-02',employees:[employee],attendance:[],overtimeRates:[],loans:[]};
function report(startDate='2026-11-16',endDate='2026-11-30'){
 return {ok:true,startDate,endDate,employees:[employee],attendance:[],salaryRates:[],overtimeRates:[],loans:[],employeeTotals:[{employee_id:employee.id,days:0,base:0,he:0,loan:0,total:0,hh:0,inc:0,current:400}],issues:[],sourceFingerprint:'synthetic',period:{status:'draft'}};
}
function fixture(){
 const nodes=new Map(),calls=[],timers=new Map(),intervals=[],listeners=new Map();let nextTimer=1;
 const document={visibilityState:'visible',getElementById:id=>nodes.get(id)||null,createElement:tag=>node('synthetic-element-'+nodes.size,tag.toUpperCase()),addEventListener:(name,fn)=>listeners.set(name,fn),querySelectorAll:selector=>selector==='#emp button'?[]:[],body:{appendChild(element){nodes.set(element.id,element)}}};
 function node(id,tagName='DIV',classes=''){
  let content='';const cls=new Set(classes.split(' '));
  const element={id,tagName,value:'',disabled:false,textContent:'',classList:{add:c=>cls.add(c),remove:c=>cls.delete(c),contains:c=>cls.has(c),toggle(c,force){const yes=force??!cls.has(c);yes?cls.add(c):cls.delete(c)}},style:{},addEventListener:(name,fn)=>element[name]=fn,querySelectorAll:()=>[],hasAttribute:()=>false,remove:()=>nodes.delete(id)};
  Object.defineProperty(element,'innerHTML',{get:()=>content,set:value=>{content=value;for(const match of value.matchAll(/<(input|button)[^>]*\bid="([^"]+)"[^>]*>/g)){const child=node(match[2],match[1].toUpperCase());child.value=match[0].match(/\bvalue="([^"]*)"/)?.[1]||'';}}});
  nodes.set(id,element);return element;
 }
 for(const match of html.matchAll(/<([a-z]+)[^>]*\bid="([^"]+)"[^>]*>/g))node(match[2],match[1].toUpperCase(),match[0].match(/\bclass="([^"]*)"/)?.[1]||'');
 nodes.get('month').value='2026-11';nodes.get('period').value='2';
 const context=createContext({console,document,Intl,Date,Number,Map,Set,AbortController,Response,window:{confirm:()=>true},setTimeout:(fn,ms)=>{const id=nextTimer++;timers.set(id,{fn,ms});return id},clearTimeout:id=>timers.delete(id),setInterval:(fn,ms)=>{intervals.push({fn,ms})},requestAnimationFrame:fn=>fn(),fetch:(_url,options)=>new Promise((resolve,reject)=>calls.push({body:JSON.parse(options.body),signal:options.signal,resolve:(data,status=200)=>resolve(new Response(JSON.stringify(data),{status})),reject})),...Object.fromEntries(nodes)});
 new Script(source+`;globalThis.ui={load,logout,quincena,req,addEmp,render,renderPersonnel,saveEndDate,del,refresh,csv,planilla,confirmQuincena,invalidateReport,updateControls,tab,state:()=>({R,pass,HIST,reportVersion,dashboardInFlight,changes:changes.size,PERSONNEL}),seedPersonnel(p){PERSONNEL=p;renderPersonnel()},seed(r){pass='synthetic-manager';sessionReady=true;R=r;drawQ()},setPass(){pass='synthetic-manager'},setHistory(h){HIST=h},setTab(t){cur=t}};`).runInContext(context);
 return {ui:context.ui,nodes,calls,timers,intervals,listeners,document};
}
async function check(name,test){await test();console.log('PASS '+name)}

await check('changing period clears old rows, totals and exports immediately',async()=>{
 const f=fixture();f.ui.seed(report());f.nodes.get('period').value='1';f.nodes.get('period').change();
 assert.equal(f.ui.state().R,null);assert.equal(f.nodes.get('qbody').innerHTML,'');assert.equal(f.nodes.get('qTotal').textContent,'L 0');
 for(const id of ['confirmPayroll','csvButton','printButton'])assert.equal(f.nodes.get(id).disabled,true);
 f.ui.csv();f.ui.planilla();await f.ui.confirmQuincena();assert.equal(f.calls.length,0);
});
await check('late report cannot overwrite a newer selected period',async()=>{
 const f=fixture();f.ui.setPass();const old=f.ui.quincena();f.nodes.get('period').value='1';f.nodes.get('period').change();const current=f.ui.quincena();
 assert.equal(f.calls[0].signal.aborted,true);f.calls[1].resolve(report('2026-11-01','2026-11-15'));await current;
 f.calls[0].resolve(report());await old;assert.equal(f.ui.state().R.startDate,'2026-11-01');assert.match(f.nodes.get('range').textContent,/2026-11-01/);
});
await check('logout prevents an in-flight login from reopening the panel',async()=>{
 const f=fixture();f.nodes.get('managerCode').value='synthetic-manager';const loading=f.ui.load();f.ui.logout();f.calls[0].resolve(dashboard);await loading;
 assert.equal(f.ui.state().pass,'');assert.equal(f.nodes.get('app').classList.contains('hidden'),true);assert.equal(f.nodes.get('att').innerHTML,'');
});
await check('logout clears history, personnel, payroll and PIN fields',async()=>{
 const f=fixture();f.ui.seed(report());f.ui.setHistory([{metadata:{synthetic:true}}]);
 for(const id of ['att','ebody','histbody'])f.nodes.get(id).innerHTML='synthetic private rows';f.nodes.get('newPin').value='1234';f.ui.logout();
 assert.equal(f.ui.state().HIST,null);assert.equal(f.nodes.get('newPin').value,'');assert.equal(f.ui.state().R,null);
 for(const id of ['att','ebody','histbody','qbody'])assert.equal(f.nodes.get(id).innerHTML,'');
});
await check('late history response stays out of a new session',async()=>{
 const f=fixture();f.ui.setPass();f.ui.setTab('hist');const loading=f.ui.refresh();f.ui.logout();f.calls[0].resolve({ok:true,entries:[{occurred_at:'2026-01-01',action:'SYNTHETIC'}]});await loading;
 assert.equal(f.ui.state().HIST,null);assert.equal(f.nodes.get('histbody').innerHTML,'');
});
await check('dashboard refreshes never overlap and hide password after login',async()=>{
 const f=fixture();f.nodes.get('managerCode').value='synthetic-manager';const first=f.ui.load();await f.ui.load();assert.equal(f.calls.length,1);f.calls[0].resolve(dashboard);await first;
 assert.equal(f.nodes.get('managerCode').value,'');assert.equal(f.nodes.get('app').classList.contains('hidden'),false);
});
await check('hidden page and other sections do not poll; visible daily control resumes',async()=>{
 const f=fixture();f.ui.seed(report());assert.equal(f.intervals[0].ms,20000);f.document.visibilityState='hidden';f.intervals[0].fn();assert.equal(f.calls.length,0);
 f.document.visibilityState='visible';f.ui.setTab('emp');f.intervals[0].fn();assert.equal(f.calls.length,0);
 f.ui.setTab('hoy');f.listeners.get('visibilitychange')();assert.equal(f.calls.length,1);f.calls[0].resolve(dashboard);await new Promise(r=>setImmediate(r));
});
await check('mutations invalidate pending reports and serialize repeat clicks',async()=>{
 const f=fixture();f.ui.setPass();const loading=f.ui.quincena();const first=f.ui.req({action:'set_loan_amount',employeeId:employee.id,loanAmount:0,effectiveFrom:'2026-12-02'});
 await assert.rejects(f.ui.req({action:'set_loan_amount',employeeId:employee.id,loanAmount:0,effectiveFrom:'2026-12-02'}),/Espera/);assert.equal(f.calls.length,2);assert.equal(f.calls[0].signal.aborted,true);
 assert.equal(f.nodes.get('month').disabled,true);f.calls[1].resolve({ok:true});await first;f.calls[0].resolve(report());await loading;assert.equal(f.ui.state().R,null);assert.equal(f.nodes.get('month').disabled,false);
});
await check('network failure keeps the authenticated session and reports stale daily data',async()=>{
 const f=fixture();f.ui.seed(report());const load=f.ui.load({background:true});f.calls[0].reject(new TypeError('offline'));await load;
 assert.equal(f.ui.state().pass,'synthetic-manager');assert.match(f.nodes.get('connectionMsg').textContent,/última consulta exitosa/);assert.equal(f.nodes.get('refreshButton').disabled,false);
});
await check('timeout aborts request and warns against blindly repeating an uncertain save',async()=>{
 const f=fixture();f.ui.setPass();const saving=f.ui.req({action:'set_loan_amount'});const timer=[...f.timers.values()].find(t=>t.ms===30000);timer.fn();assert.equal(f.calls[0].signal.aborted,true);f.calls[0].reject(Object.assign(Error('aborted'),{name:'AbortError'}));
 await assert.rejects(saving,/verifica el resultado/);assert.equal(f.ui.state().changes,0);
});
await check('invalid credentials clear session and return to login',async()=>{
 const f=fixture();f.nodes.get('managerCode').value='synthetic-wrong';const loading=f.ui.load();f.calls[0].resolve({error:'Código incorrecto'},401);await loading;
 assert.equal(f.ui.state().pass,'');assert.match(f.nodes.get('managerErr').innerHTML,/Código incorrecto/);assert.equal(f.nodes.get('app').classList.contains('hidden'),true);
});
await check('failed initial connection allows correcting the login field before retry',async()=>{
 const f=fixture();f.nodes.get('managerCode').value='synthetic-first';const first=f.ui.load();f.calls[0].reject(new TypeError('offline'));await first;
 f.nodes.get('managerCode').value='synthetic-corrected';const retry=f.ui.load();assert.equal(f.calls[1].body.passcode,'synthetic-corrected');f.calls[1].resolve(dashboard);await retry;
});
await check('confirmation locks selectors and displays the returned immutable report',async()=>{
 const f=fixture();f.ui.seed(report());const closing=f.ui.confirmQuincena();assert.equal(f.calls[0].body.expectedFingerprint,'synthetic');assert.equal(f.nodes.get('period').disabled,true);
 f.calls[0].resolve({ok:true,id:'synthetic-closed',confirmedAt:'2026-12-01T12:00:00Z',report:report()});
 await closing;assert.equal(f.ui.state().R.period.status,'confirmed');assert.equal(f.nodes.get('confirmPayroll').disabled,true);assert.equal(f.nodes.get('csvButton').disabled,false);
});
await check('late write response cannot alter or unlock a new session request',async()=>{
 const f=fixture();f.ui.setPass();const first=f.ui.req({action:'set_loan_amount'});f.ui.logout();f.ui.setPass();const current=f.ui.req({action:'dashboard'});
 f.calls[0].resolve({ok:true});await assert.rejects(first,{name:'AbortError'});assert.equal(f.calls[1].signal.aborted,false);f.calls[1].resolve(dashboard);await current;
 assert.equal(f.ui.state().pass,'synthetic-manager');assert.equal(f.ui.state().R,null);
});
await check('new employee requires explicit hire date and different valid schedule times',async()=>{
 const f=fixture();f.ui.setPass();f.nodes.get('newName').value='Synthetic new employee';f.nodes.get('newPin').value='2222';f.nodes.get('newStart').value='06:00';f.nodes.get('newEnd').value='12:00';
 await f.ui.addEmp();assert.equal(f.calls.length,0);assert.match(f.nodes.get('employeeMsg').innerHTML,/fecha oficial de ingreso/);
 f.nodes.get('newHireDate').value='2026-12-03';f.nodes.get('newEnd').value='06:00';await f.ui.addEmp();assert.equal(f.calls.length,0);assert.match(f.nodes.get('employeeMsg').innerHTML,/diferentes/);
});
await check('new employee sends the selected hire date in the creation request',async()=>{
 const f=fixture();f.ui.setPass();for(const [id,value]of Object.entries({newName:'Synthetic new employee',newPin:'2222',newHireDate:'2026-12-03',newStart:'06:00',newEnd:'12:00'}))f.nodes.get(id).value=value;
 const creating=f.ui.addEmp();assert.equal(f.calls.length,1);assert.equal(f.calls[0].body.hireDate,'2026-12-03');assert.equal(f.calls[0].body.start,'06:00');f.calls[0].resolve({ok:true});await creating;
 assert.equal(f.nodes.get('newHireDate').value,'');assert.match(f.nodes.get('employeeMsg').innerHTML,/Configura su salario diario/);if(f.calls[1]){f.calls[1].resolve(dashboard);await new Promise(r=>setImmediate(r))}
});
await check('personnel filter exposes former staff without adding them to daily totals',async()=>{
 const f=fixture();f.ui.seedPersonnel([{...employee,active:true},{...employee,id:'synthetic-former',employee_code:'OLD',name:'Synthetic former',active:false}]);f.nodes.get('personnelFilter').value='inactive';f.ui.renderPersonnel();assert.match(f.nodes.get('ebody').innerHTML,/Synthetic former/);assert.ok(!f.nodes.get('ebody').innerHTML.includes('Empleado sintético'));assert.match(f.nodes.get('ebody').innerHTML,/Salida pendiente de revisión/);
});
await check('deactivation cannot guess an official last day',async()=>{
 const f=fixture();f.ui.setPass();f.ui.seedPersonnel([{...employee,active:true}]);await f.ui.del(employee.id);assert.equal(f.calls.length,0);assert.match(f.nodes.get('employeeMsg').innerHTML,/último día oficial/);
});
await check('review disclosure groups repeated explanations and keeps employee identities and dated issues',async()=>{
 const f=fixture(),r=report();
 r.historicalReview=[{id:'former-1',employee_code:'OLD1',name:'Mismo nombre'},{id:'former-2',employee_code:'OLD2',name:'Mismo nombre'}];
 r.issues=[
  {code:'INACTIVE_ATTENDANCE_REVIEW',employeeId:'former-1',message:'Fecha oficial pendiente.'},
  {code:'INACTIVE_ATTENDANCE_REVIEW',employeeId:'former-2',message:'Fecha oficial pendiente.'},
  {code:'LOAN_EXCEEDS_GROSS',employeeId:employee.id,message:'Deducción mayor al pago bruto.'},
  {code:'MISSING_SALARY',employeeId:'unlisted',employeeName:'<img src=x>',workDate:'2026-11-24',message:'<script>synthetic</script>'}
 ];
 f.ui.seed(r);const html=f.nodes.get('reportMsg').innerHTML;
 assert.match(html,/<details id="payrollReviews" class="payroll-reviews"><summary>/);
 assert.match(html,/Revisiones pendientes/);assert.match(html,/review-count">4</);
 assert.equal(html.split('Fecha oficial pendiente.').length-1,1);
 for(const text of ['OLD1','OLD2','Fechas de salida pendientes','Deducciones mayores al pago bruto','24/11/2026'])assert.ok(html.includes(text));
 assert.equal(html.split('Mismo nombre').length-1,2);
 assert.ok(!html.includes('<script>'));assert.ok(!html.includes('<img src=x>'));assert.match(html,/&lt;script&gt;/);assert.match(html,/&lt;img src=x&gt;/);
});
await check('collapsed reviews still block confirmation and clear when the selected report changes',async()=>{
 const f=fixture(),r=report();r.issues=[{code:'MISSING_HIRE_DATE',employeeId:employee.id,message:'Fecha pendiente.'}];f.ui.seed(r);
 assert.equal(f.nodes.get('confirmPayroll').disabled,true);await f.ui.confirmQuincena();assert.equal(f.calls.length,0);
 assert.match(f.nodes.get('reportMsg').innerHTML,/Revisiones pendientes/);
 f.ui.invalidateReport();assert.ok(!f.nodes.get('reportMsg').innerHTML.includes('payrollReviews'));
 f.ui.seed(report());assert.equal(f.nodes.get('reportMsg').innerHTML,'');assert.equal(f.nodes.get('confirmPayroll').disabled,false);
});
console.log('20 manager UI request/session regression cases passed; all data and requests are synthetic.');
