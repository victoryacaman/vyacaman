import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Access-Control-Allow-Methods':'POST,OPTIONS'};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,'Content-Type':'application/json','Cache-Control':'no-store'}});
const b64=(s:string)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const toB64=(a:ArrayBuffer)=>btoa(String.fromCharCode(...new Uint8Array(a)));
async function verifyPin(pin:string,salt:string,hash:string){
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);
 return toB64(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:b64(salt),iterations:200000},key,256))===hash;
}
function workDate(){return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Tegucigalpa',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())}
function clientIp(req:Request){return req.headers.get('x-forwarded-for')?.split(',')[0].trim()||req.headers.get('x-real-ip')||'unknown'}
async function isRateLimited(sb:any,ip:string){
 const since=new Date(Date.now()-15*60000).toISOString();
 const {count,error}=await sb.from('auth_attempts').select('id',{count:'exact',head:true}).eq('function_name','attendance-action').eq('ip',ip).eq('success',false).gte('created_at',since);
 if(error)throw error;return(count||0)>=8;
}
async function logAttempt(sb:any,ip:string,success:boolean){
 const {error}=await sb.from('auth_attempts').insert({function_name:'attendance-action',ip,success});if(error)throw error;
 if(Math.random()<0.05)await sb.from('auth_attempts').delete().lt('created_at',new Date(Date.now()-24*3600000).toISOString());
}
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
 if(req.method!=='POST')return json({error:'Método no permitido'},405);
 try{
  let body;try{body=await req.json()}catch{return json({error:'Solicitud inválida'},400)}
  const pin=String(body?.pin||''),action=body?.action;
  if(!/^\d{4,6}$/.test(pin))return json({error:'PIN inválido'},400);
  if(!['clock_in','clock_out','extra_in','extra_out','status'].includes(action))return json({error:'Acción inválida'},400);
  const sb=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!),ip=clientIp(req);
  if(await isRateLimited(sb,ip))return json({error:'Demasiados intentos. Intenta de nuevo en unos minutos.'},429);
  const {data:employees,error}=await sb.from('employees').select('id,name,pin_salt,pin_hash').eq('active',true);if(error)throw error;
  let employee=null;for(const e of employees||[]){if(await verifyPin(pin,e.pin_salt,e.pin_hash)){employee=e;break}}
  await logAttempt(sb,ip,!!employee);if(!employee)return json({error:'PIN no reconocido'},401);
  if(action==='status'){
   const date=workDate();
   const [{data:att,error:e1},{data:openExtra,error:e2}]=await Promise.all([
    sb.from('attendance_sessions').select('check_in,check_out').eq('employee_id',employee.id).eq('work_date',date).maybeSingle(),
    sb.from('extra_sessions').select('check_in').eq('employee_id',employee.id).is('check_out',null).maybeSingle()
   ]);if(e1||e2)throw(e1||e2);
   return json({ok:true,name:employee.name,workDate:date,checkIn:att?.check_in||null,checkOut:att?.check_out||null,extraOpen:!!openExtra});
  }
  const {data,error:rpcError}=await sb.rpc('attendance_apply_action',{p_employee_id:employee.id,p_action:action});if(rpcError)throw rpcError;
  if(!data?.ok)throw Error('Invalid attendance transaction response');return json(data);
 }catch(e){console.error(e);if((e as any)?.code==='P0001')return json({error:(e as any).message},409);return json({error:'Error del servidor'},500)}
});
