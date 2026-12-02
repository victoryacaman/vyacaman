import { readFileSync, writeFileSync } from 'node:fs';
const schema='comersa_mutation_test_20261202';
const read=name=>readFileSync(new URL('./'+name,import.meta.url),'utf8');
const strip=sql=>sql.replace(/^(BEGIN|COMMIT|ROLLBACK);\s*$/gm,'').replace(/^CREATE ROLE .*;\s*$/gm,'');
const supplement=`
ALTER TABLE public.employees ADD COLUMN pin_salt text,ADD COLUMN pin_hash text,ADD UNIQUE(employee_code);
ALTER TABLE public.employee_daily_salary_rates ADD UNIQUE(employee_id,effective_from);
ALTER TABLE public.employee_overtime_rates ADD UNIQUE(employee_id,effective_from);
ALTER TABLE public.employee_loans ADD UNIQUE(employee_id,effective_from);
ALTER TABLE public.quincena_exclusions ADD UNIQUE(employee_id,work_date);
ALTER TABLE public.quincena_additions ADD UNIQUE(employee_id,work_date);
ALTER TABLE public.quincena_ot_exclusions ADD UNIQUE(employee_id,work_date);
`;
const sql=[read('schema-fixture.sql'),supplement,read('schema.sql'),read('employment-dates.sql'),read('manager-mutations.sql'),read('atomic-db-tests.sql'),read('attendance-mutations.sql'),read('employment-db-tests.sql'),read('attendance-db-tests.sql')].map(strip).join('\n')
 .replace(/public\./g,schema+'.').replace(/SCHEMA public/g,'SCHEMA '+schema).replace(/search_path=pg_catalog,public/g,'search_path=pg_catalog,'+schema);
if(/public\.|CREATE ROLE/.test(sql))throw Error('Rehearsal must not reference production schemas or create roles.');
const output=process.argv[2];if(!output)throw Error('Pass the rehearsal output path.');
writeFileSync(output,"BEGIN;\nSET LOCAL statement_timeout='50s';\nCREATE SCHEMA "+schema+';\n'+sql+'\nROLLBACK;\n');
console.log('Created isolated rollback-only manager-mutation rehearsal.');
