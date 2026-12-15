import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';

export const money = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
export const label = (s) => String(s || '').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
export const empName = (e) => (e ? `${e.firstName || ''} ${e.lastName || ''}`.trim() || e.employeeNo : '');

/** People who have left: never offered on payroll screens. */
export const EXITED_STATUSES = ['RESIGNED', 'TERMINATED', 'RETIRED', 'DECEASED'];

async function listHrEmployees() {
  const limit = 200;
  const employees = [];
  let page = 1;
  while (true) {
    const { data } = await api.get('/hr/employees', { params: { page, limit }, _silent: true });
    const rows = data?.data || [];
    employees.push(...rows);
    if (rows.length < limit || !(page * limit < data?.meta?.total)) return employees;
    page += 1;
  }
}

/**
 * Employees to pick from on payroll screens. HR's list when the user can read
 * it; otherwise the employees that already have a payroll profile. Everyone
 * still with the company is offered, including people being onboarded or in
 * draft: pay is usually set up before their first day.
 */
export function useEmployeeOptions() {
  const [options, setOptions] = useState([]);
  useEffect(() => {
    let alive = true;
    listHrEmployees()
      .then((employees) => employees.filter((e) => !EXITED_STATUSES.includes(e.status)))
      .catch(() => api.get('/payroll/profiles', { _silent: true }).then((r) => (r.data?.data || []).map((p) => ({ id: p.employeeId, ...p.employee }))).catch(() => []))
      .then((list) => { if (alive) setOptions(list.map((e) => ({ id: e.id, employeeNo: e.employeeNo, firstName: e.firstName, lastName: e.lastName, status: e.status || null, departmentId: e.departmentId || e.department?.id || null }))); });
    return () => { alive = false; };
  }, []);
  return options;
}

export function useDepartments() {
  const [list, setList] = useState([]);
  useEffect(() => {
    let alive = true;
    api.get('/departments', { _silent: true }).then((r) => { if (alive) setList(r.data?.data || []); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  return list;
}
