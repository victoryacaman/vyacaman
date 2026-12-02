// Builds a synthetic-only harness from the production hook and controls.
import { readFileSync, writeFileSync } from 'node:fs';
const root = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const pick = (start, end) => root.slice(root.indexOf(start), root.indexOf(end, root.indexOf(start)));
const imports = root.match(/<script type="module">([\s\S]*?)const html = htm.bind\(h\);/)[1].replace("'./attendance/feed-client.js'", "'/attendance/feed-client.js'");
const hooks = [pick('function useActivity()', '\nfunction useWeather('), pick('const ATTENDANCE_ACTION_LABELS', '\nfunction useCommFeed('), pick('function AttendanceConsole(', '\nconst ORACLE_STATUS_LABEL')].join('\n');
const output = process.argv[2];
if (!output) throw Error('Pass the output HTML path.');
writeFileSync(output, `<!doctype html><html><head><meta charset="utf-8"><title>Synthetic attendance feed test</title></head><body><div id="root"></div><pre id="fixture-network">0</pre>
<script>
const originalFetch=window.fetch.bind(window);let fixtureRequests=0;
window.fetch=async(url,options)=>{
 if(!String(url).endsWith('/attendance-feed'))return originalFetch(url,options);
 fixtureRequests++;document.getElementById('fixture-network').textContent=String(fixtureRequests);
 const body=JSON.parse(options.body),ok=body.passcode==='synthetic-manager';
 return new Response(JSON.stringify({ok,since:'2026-12-02T17:00:00Z',events:ok?[{name:'Synthetic employee',action:'clock_in',time:'2026-12-02T12:00:00Z'}]:[]}),{status:ok?200:401});
};
</script><script type="module">${imports}
const html=htm.bind(h),ATTENDANCE_FEED_URL='https://synthetic.invalid/attendance-feed';
function pad(n){return String(n).padStart(2,'0')}
${hooks}
function Fixture(){const {logs,push,clearAttendance}=useActivity();const speak=useCallback(()=>{},[]);const feed=useAttendanceFeed(push,speak,clearAttendance);return html\`<div style=\${{height:650}}><\${AttendanceConsole} url="about:blank" managerUrl="about:blank" feed=\${feed}/><div aria-label="Actividad de asistencia">\${logs.map(e=>html\`<p>\${e.msg}</p>\`)}</div></div>\`;}
createRoot(document.getElementById('root')).render(h(Fixture));
</script></body></html>`);
console.log('Created synthetic attendance feed fixture.');
