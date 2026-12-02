import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { createAttendanceFeed } from '../feed-client.js';

const fixed = Date.parse('2026-12-02T03:00:00Z'); // December 1, 21:00 in Honduras.
class TestDate extends Date { constructor(...args) { super(...(args.length ? args : [fixed])); } static now() { return fixed; } }
const salt = Buffer.alloc(16, 8).toString('base64');
const key = await webcrypto.subtle.importKey('raw', new TextEncoder().encode('synthetic-manager'), 'PBKDF2', false, ['deriveBits']);
const hash = Buffer.from(await webcrypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(salt, 'base64'), iterations: 200000 }, key, 256)).toString('base64');
const source = stripTypeScriptTypes(readFileSync(new URL('../../supabase/functions/attendance-feed/index.ts', import.meta.url), 'utf8'), { mode: 'strip' }).replace(/^import .*;\n/, '');
const sourceRoot = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
new vm.Script(sourceRoot.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^import .*;\n/gm, ''));
let cases = 0;
async function check(name, action) { await action(); cases++; console.log('PASS ' + name); }
function backend() {
  let handler, reads = [], writes = [], filters = [], failure = null;
  const tables = {
    auth_attempts: [], manager_access: [{ id: 1, passcode_salt: salt, passcode_hash: hash }],
    attendance_sessions: [{ work_date: '2026-12-01', check_in: '2026-12-01T12:00:00+00:00', check_out: '2026-12-01T18:00:00+00:00', employees: { name: 'Synthetic employee' } },
      { work_date: '2026-11-30', check_in: '2026-11-30T12:00:00Z', employees: { name: 'Previous day' } }],
    extra_sessions: [{ work_date: '2026-12-01', check_in: '2026-12-01T22:00:00Z', check_out: '2026-12-01T23:00:00Z', employees: { name: 'Synthetic employee' } }]
  };
  class Query {
    constructor(table) { this.table = table; this.predicates = []; this.mode = 'select'; }
    select() { return this; }
    eq(k, v) { this.predicates.push(row => row[k] === v); filters.push([this.table, k, v]); return this; }
    gte(k, v) { this.predicates.push(row => row[k] >= v); return this; }
    or(value) { filters.push([this.table, 'or', value]); return this; }
    limit() { return this; }
    single() { this.one = true; return this; }
    insert(row) { assert.equal(this.table, 'auth_attempts', 'No business writes allowed'); this.mode = 'insert'; this.row = row; return this; }
    then(resolve, reject) { return Promise.resolve().then(() => {
      if (failure === this.table + ':' + this.mode) return { data: null, error: { message: 'Private diagnostic that must never be returned' } };
      if (this.mode === 'insert') { writes.push([this.table, this.row]); tables[this.table].push({ ...this.row, created_at: new Date(fixed).toISOString() }); return { error: null }; }
      reads.push(this.table); const rows = tables[this.table].filter(row => this.predicates.every(p => p(row)));
      return { data: this.one ? rows[0] : rows, count: rows.length, error: null };
    }).then(resolve, reject); }
  }
  const sb = { from: table => new Query(table) };
  new vm.Script(source).runInContext(vm.createContext({ createClient: () => sb, Deno: { env: { get: () => '' }, serve: fn => handler = fn }, Date: TestDate, crypto: webcrypto, TextEncoder, Uint8Array, atob, btoa, Request, Response, URL }));
  async function request(body, { method = 'POST', query = '', raw } = {}) {
    const response = await handler(new Request('https://synthetic.invalid/attendance-feed' + query, { method, headers: { 'Content-Type': 'application/json', 'x-forwarded-for': 'synthetic-ip' }, ...(method === 'POST' ? { body: raw ?? JSON.stringify(body) } : {}) }));
    return { status: response.status, text: await response.text(), cache: response.headers.get('Cache-Control') };
  }
  return { tables, reads, writes, filters, request, fail(value) { failure = value; } };
}
await check('GET rejects even query-string credentials without database access', async () => { const b = backend(), r = await b.request(null, { method: 'GET', query: '?passcode=synthetic-manager' }); assert.equal(r.status, 405); assert.equal(b.reads.length, 0); });
await check('CORS preflight returns no data and performs no reads', async () => { const b = backend(); assert.equal((await b.request(null, { method: 'OPTIONS' })).status, 200); assert.equal(b.reads.length, 0); });
await check('missing credential returns 401 before attendance queries', async () => { const b = backend(); assert.equal((await b.request({})).status, 401); assert.equal(b.reads.length, 0); });
await check('invalid request JSON is rejected', async () => { const b = backend(); assert.equal((await b.request(null, { raw: '{' })).status, 400); assert.equal((await b.request(null)).status, 400); });
await check('wrong credential is logged to shared manager bucket without employee reads', async () => { const b = backend(); assert.equal((await b.request({ passcode: 'wrong' })).status, 401); assert.equal(b.writes[0][1].function_name, 'manager-api'); assert.equal(b.writes[0][1].success, false); assert.ok(!b.reads.includes('attendance_sessions')); });
await check('existing manager failures throttle the feed', async () => { const b = backend(); b.tables.auth_attempts = Array.from({ length: 5 }, () => ({ function_name: 'manager-api', ip: 'synthetic-ip', success: false, created_at: new Date(fixed).toISOString() })); assert.equal((await b.request({ passcode: 'synthetic-manager' })).status, 429); assert.ok(!b.reads.includes('manager_access')); });
await check('a feed failure consumes the existing manager attempt allowance', async () => { const b = backend(); b.tables.auth_attempts = Array.from({ length: 4 }, () => ({ function_name: 'manager-api', ip: 'synthetic-ip', success: false, created_at: new Date(fixed).toISOString() })); assert.equal((await b.request({ passcode: 'wrong' })).status, 401); assert.equal((await b.request({ passcode: 'synthetic-manager' })).status, 429); });
await check('authorized feed returns minimal sorted events for the Honduras date', async () => { const b = backend(), r = await b.request({ passcode: 'synthetic-manager' }), data = JSON.parse(r.text); assert.equal(r.status, 200); assert.equal(r.cache, 'no-store'); assert.equal(data.events.length, 4); assert.deepEqual(data.events.map(e => e.action), ['clock_in', 'clock_out', 'extra_in', 'extra_out']); assert.deepEqual(Object.keys(data.events[0]).sort(), ['action', 'name', 'time']); assert.ok(b.filters.some(f => f[0] === 'attendance_sessions' && f[1] === 'work_date' && f[2] === '2026-12-01')); assert.equal(b.writes.length, 1); });
await check('cursor is normalized and clamped to local midnight', async () => { const b = backend(); assert.equal((await b.request({ passcode: 'synthetic-manager', since: '2000-01-01T00:00:00Z' })).status, 200); assert.ok(b.filters.some(f => f[1] === 'or' && f[2].includes('2026-12-01T06:00:00.000Z'))); });
await check('malicious and future cursors never reach attendance filters', async () => { for (const since of ['x),id.gt.0', '2099-01-01T00:00:00Z']) { const b = backend(); assert.equal((await b.request({ passcode: 'synthetic-manager', since })).status, 400); assert.ok(!b.reads.includes('attendance_sessions')); } });
await check('cursor filters old events with numeric timestamp comparisons', async () => { const b = backend(), r = await b.request({ passcode: 'synthetic-manager', since: '2026-12-01T18:00:00Z' }); assert.deepEqual(JSON.parse(r.text).events.map(e => e.action), ['extra_in', 'extra_out']); });
await check('database/auth-log errors fail closed without private diagnostics', async () => { for (const failure of ['auth_attempts:select', 'manager_access:select', 'auth_attempts:insert']) { const b = backend(); b.fail(failure); const r = await b.request({ passcode: 'synthetic-manager' }); assert.equal(r.status, 500); assert.ok(!r.text.includes('Private diagnostic')); assert.ok(!b.reads.includes('attendance_sessions')); } });

const event = { name: 'Synthetic employee', action: 'clock_in', time: '2026-12-01T12:00:00Z' };
const response = (status = 200, events = [event]) => ({ status, ok: status === 200, json: async () => ({ ok: status === 200, events, since: '2026-12-02T03:00:00Z' }) });
function client(fetcher) { const states = [], events = [], calls = []; let tick, locks = 0, stopped = 0; const c = createAttendanceFeed({ url: 'https://synthetic.invalid/attendance-feed', fetcher: (...args) => { calls.push(args); return fetcher(...args); }, onState: s => states.push(s), onEvents: e => events.push(...e), onLock: () => locks++, setIntervalFn: fn => { tick = fn; return 1; }, clearIntervalFn: () => stopped++ }); return { c, states, events, calls, tick: () => tick(), locks: () => locks, stopped: () => stopped }; }
await check('locked client makes no requests', async () => { const x = client(async () => response()); assert.equal(x.calls.length, 0); });
await check('authorized client sends credential only in POST body and deduplicates polling', async () => { const x = client(async () => response()); assert.ok(await x.c.connect('synthetic-manager')); await x.tick(); assert.equal(x.calls.length, 2); assert.equal(x.calls[0][0], 'https://synthetic.invalid/attendance-feed'); assert.equal(x.calls[0][1].method, 'POST'); assert.equal(x.calls[0][1].cache, 'no-store'); assert.equal(JSON.parse(x.calls[1][1].body).since, '2026-12-02T03:00:00Z'); assert.equal(x.events.length, 1); x.c.disconnect(); assert.equal(x.states.at(-1).status, 'locked'); assert.equal(x.stopped(), 1); });
await check('unauthorized client stays locked and emits no names', async () => { const x = client(async () => response(401)); assert.equal(await x.c.connect('wrong'), false); assert.equal(x.states.at(-1).status, 'locked'); assert.equal(x.events.length, 0); });
await check('revoked access stops polling and clears private activity', async () => { let status = 200; const x = client(async () => response(status)); await x.c.connect('synthetic-manager'); status = 429; await x.tick(); assert.equal(x.states.at(-1).status, 'locked'); assert.equal(x.stopped(), 1); assert.equal(x.locks(), 2); });
await check('late response after disconnect cannot expose events', async () => { let finish; const x = client(() => new Promise(resolve => finish = resolve)); const pending = x.c.connect('synthetic-manager'); x.c.disconnect(); finish(response()); await pending; assert.equal(x.events.length, 0); assert.equal(x.calls[0][1].signal.aborted, true); });
await check('polling does not overlap and disposal aborts in-flight reads', async () => { let finish, first = true; const x = client(() => first ? (first = false, Promise.resolve(response())) : new Promise(resolve => finish = resolve)); await x.c.connect('synthetic-manager'); const pending = x.tick(); await x.tick(); assert.equal(x.calls.length, 2); x.c.dispose(); assert.equal(x.calls[1][1].signal.aborted, true); finish(response()); await pending; assert.equal(x.events.length, 1); });
await check('network interruption reports reconnecting and recovers', async () => { let offline = false; const x = client(async () => { if (offline) throw Error('offline'); return response(); }); await x.c.connect('synthetic-manager'); offline = true; await x.tick(); assert.equal(x.states.at(-1).status, 'reconnecting'); offline = false; await x.tick(); assert.equal(x.states.at(-1).status, 'connected'); x.c.dispose(); });
console.log(cases + ' feed security/client checks and dashboard syntax passed.');
