const EMPLOYMENT_VERSION='employment-dates-v1';
function withinEmployment(employee,day){
 return(!employee.hire_date||day>=employee.hire_date)&&(!employee.employment_end_date||day<=employee.employment_end_date);
}
function selectEmploymentPeriod(employees,startDate,endDate){
 const eligible=[],review=[];
 for(const employee of employees||[]){
  if(employee.hire_date&&employee.hire_date>endDate)continue;
  if(employee.employment_end_date&&employee.employment_end_date<startDate)continue;
  if(!employee.active&&!employee.employment_end_date){review.push({id:employee.id,name:employee.name,employee_code:employee.employee_code,hire_date:employee.hire_date});continue}
  eligible.push(employee);
 }
 return{employees:eligible,historicalReview:review};
}
function employmentIssuesFor(employees,attendance,additions,exclusions){
 const byId=new Map((employees||[]).map(e=>[e.id,e])),excluded=new Set((exclusions||[]).map(r=>r.employee_id+'|'+r.work_date)),seen=new Set(),issues=[];
 for(const row of [...attendance||[],...additions||[]]){
  const employee=byId.get(row.employee_id),key=row.employee_id+'|'+row.work_date;
  if(!employee||excluded.has(key)||withinEmployment(employee,row.work_date)||seen.has(key))continue;
  seen.add(key);issues.push({code:'OUTSIDE_EMPLOYMENT_DATES',employeeId:employee.id,employeeName:employee.name,workDate:row.work_date,message:'Hay un registro fuera de las fechas oficiales de empleo. Revisa las fechas o excluye el día antes de confirmar.'});
 }
 return issues;
}

export {EMPLOYMENT_VERSION,withinEmployment,selectEmploymentPeriod,employmentIssuesFor};
