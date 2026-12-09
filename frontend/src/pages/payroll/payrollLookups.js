import { useEffect, useState } from 'react';
import { api } from '../../api/client.js';

export const money = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
export const label = (s) => String(s || '').replaceAll('_', ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
export const empName = (e) => (e ? `${e.firstName || ''} ${e.lastName || ''}`.trim() || e.employeeNo : '');

/**
 * Employees to pick from on payroll screens. HR's list when the user can read
 * it; otherwise the employees that already have a payroll profile.
 */
export function useEmployeeOptions() {
  const [options, setOptions] = useState([]);
  useEffect(() => {
    let alive = true;
    api.get('/hr/employees', { params: { limit: 500, status: 'ACTIVE' }, _silent: true })
      .then((r) => r.data?.data || [])
      .catch(() => api.get('/payroll/profiles', { _silent: true }).then((r) => (r.data?.data || []).map((p) => ({ id: p.employeeId, ...p.employee }))).catch(() => []))
      .then((list) => { if (alive) setOptions(list.map((e) => ({ id: e.id, employeeNo: e.employeeNo, firstName: e.firstName, lastName: e.lastName, departmentId: e.departmentId || e.department?.id || null }))); });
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
