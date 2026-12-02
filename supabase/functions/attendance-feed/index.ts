import { createClient } from 'npm:@supabase/supabase-js@2.57.4';

// Read-only employee events. Manager authentication precedes all attendance reads.
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
const b64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function hashPasscode(value: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(value), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: b64(salt), iterations: 200000 }, key, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  if (req.method !== 'POST') return json({ ok: false, error: 'Método no permitido.' }, 405);
  let body: any;
  try { body = await req.json(); } catch { return json({ ok: false, error: 'Solicitud inválida.' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ ok: false, error: 'Solicitud inválida.' }, 400);
  if (typeof body.passcode !== 'string' || !body.passcode || body.passcode.length > 256) {
    return json({ ok: false, error: 'Se requiere código de gerente.' }, 401);
  }
  try {
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const now = new Date();
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || req.headers.get('x-real-ip') || 'unknown';
    // Share the existing manager-api failure bucket: this must not become another guess allowance.
    const { count, error: limitError } = await sb.from('auth_attempts').select('id', { count: 'exact', head: true })
      .eq('function_name', 'manager-api').eq('ip', ip).eq('success', false)
      .gte('created_at', new Date(now.getTime() - 15 * 60000).toISOString());
    if (limitError) throw limitError;
    if ((count || 0) >= 5) return json({ ok: false, error: 'Demasiados intentos. Intenta más tarde.' }, 429);
    const { data: access, error: accessError } = await sb.from('manager_access').select('passcode_salt,passcode_hash').eq('id', 1).single();
    if (accessError || !access) throw accessError || new Error('Missing manager configuration');
    const valid = (await hashPasscode(body.passcode, access.passcode_salt)) === access.passcode_hash;
    const { error: attemptError } = await sb.from('auth_attempts').insert({ function_name: 'manager-api', ip, success: valid });
    if (attemptError) throw attemptError;
    if (!valid) return json({ ok: false, error: 'Código de gerente incorrecto.' }, 401);

    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Tegucigalpa', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    const dayStart = day + 'T06:00:00.000Z';
    let since = dayStart;
    if (body.since != null) {
      if (typeof body.since !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(body.since)) return json({ ok: false, error: 'Fecha inválida.' }, 400);
      const timestamp = Date.parse(body.since);
      if (!Number.isFinite(timestamp) || timestamp > now.getTime()) return json({ ok: false, error: 'Fecha inválida.' }, 400);
      // Normalize before building a PostgREST filter and never return previous-day attendance.
      since = new Date(Math.max(timestamp, Date.parse(dayStart))).toISOString();
    }
    const [{ data: regular, error: regularError }, { data: extra, error: extraError }] = await Promise.all([
      sb.from('attendance_sessions').select('check_in,check_out,employees(name)')
        .or(`check_in.gt.${since},check_out.gt.${since}`).eq('work_date', day).limit(200),
      sb.from('extra_sessions').select('check_in,check_out,employees(name)')
        .or(`check_in.gt.${since},check_out.gt.${since}`).eq('work_date', day).limit(200),
    ]);
    if (regularError || extraError) throw regularError || extraError;
    const events: { name: string; action: string; time: string }[] = [];
    function append(rows: any[] | null, inAction: string, outAction: string) {
      for (const row of rows || []) {
        const name = row.employees?.name || 'Empleado';
        if (row.check_in && Date.parse(row.check_in) > Date.parse(since) && Date.parse(row.check_in) <= now.getTime()) events.push({ name, action: inAction, time: row.check_in });
        if (row.check_out && Date.parse(row.check_out) > Date.parse(since) && Date.parse(row.check_out) <= now.getTime()) events.push({ name, action: outAction, time: row.check_out });
      }
    }
    append(regular, 'clock_in', 'clock_out');
    append(extra, 'extra_in', 'extra_out');
    events.sort((a, b) => a.time.localeCompare(b.time));
    return json({ ok: true, since: now.toISOString(), events });
  } catch {
    return json({ ok: false, error: 'No se pudo consultar la asistencia.' }, 500);
  }
});
