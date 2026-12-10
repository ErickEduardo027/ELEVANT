import { useCallback, useEffect, useRef, useState } from 'react';
import { createPrivateWebAccountChangeObserver } from '../../services/accountChangeObserver';
import { useOptionalOccShellChannel } from '../admin-occ/shell/occShellContext';
import {
  getDepartmentOptions,
  getDepartmentSummary,
  getPermissionCatalog,
  listAccessProfiles,
  listAccessRequests,
  listDepartmentUsers,
} from '../../services/departmentGovernanceService';
import { governanceMessage } from '../../services/humanResourcesEmployeesService';

const RESOURCES = ['department_users', 'access_requests'];

/**
 * Everything a department's user administration needs, re-read on focus and
 * whenever the account-change feed announces users or requests changed.
 */
export function useDepartmentGovernance(department, filters) {
  const [state, setState] = useState({ status: 'loading', error: '' });
  const [reference, setReference] = useState({ options: null, catalog: null });
  const version = useRef(0);
  const filterKey = JSON.stringify(filters ?? {});

  const refresh = useCallback(async () => {
    const current = ++version.current;
    try {
      const parsedFilters = JSON.parse(filterKey);
      const [summary, users, profiles, requests] = await Promise.all([
        getDepartmentSummary(department),
        listDepartmentUsers(department, parsedFilters),
        listAccessProfiles(department),
        listAccessRequests({ department, limit: 50 }),
      ]);
      if (current !== version.current) return;
      setState({ status: 'ready', error: '', summary, users, profiles, requests });
    } catch (error) {
      if (current !== version.current) return;
      setState(previous => ({ ...previous, status: previous.summary ? 'ready' : 'error', error: governanceMessage(error) }));
    }
  }, [department, filterKey]);

  // Stations, terminals and the permission catalog change rarely: read them once per department.
  useEffect(() => {
    let active = true;
    Promise.all([getDepartmentOptions(department), getPermissionCatalog()])
      .then(([options, catalog]) => {
        if (active) setReference({ options, catalog: catalog.find(item => item.department === department) ?? null });
      })
      .catch(() => { if (active) setReference({ options: { stations: [], terminals: [], supervisors: [] }, catalog: null }); });
    return () => { active = false; };
  }, [department]);

  useEffect(() => {
    void refresh();
    return () => { version.current += 1; };
  }, [refresh]);

  // Inside the OCC frame it hears the shell's single observer; only outside it does it open one of its own.
  const subscribe = useOptionalOccShellChannel()?.subscribe;
  useEffect(() => {
    if (process.env.NODE_ENV === 'test') return undefined;
    const onChange = () => { void refresh(); };
    const observer = subscribe ? null : createPrivateWebAccountChangeObserver(resources => {
      if (resources.some(resource => RESOURCES.includes(resource))) onChange();
    });
    const unsubscribe = subscribe ? subscribe(RESOURCES, onChange) : null;
    void observer?.start().catch(() => {});
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      unsubscribe?.();
      void observer?.stop();
    };
  }, [refresh, subscribe]);

  return { ...state, ...reference, refresh };
}

export function newRequestId() {
  return globalThis.crypto?.randomUUID?.() ??
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => {
      const random = Math.floor(Math.random() * 16);
      return (char === 'x' ? random : (random % 4) + 8).toString(16);
    });
}

// The API's password policy (passwordPolicy.js). The classes stay ASCII on purpose: Identity's PasswordValidator only
// takes A-Z, a-z and 0-9 for letters and digits, so ñ, Ñ and the accented letters are its symbols (10-dic). A Unicode
// class such as \p{L} would refuse in the browser passwords the API accepts, like «Mantequilla2026ñ». The length is not
// the pattern's: the browser compiles `pattern` with the v flag and counts code points, so an emoji would count once,
// while Identity counts UTF-16 code units, as `minLength` does. Every field with this pattern sets minLength 14.
export const PASSWORD_PATTERN = '(?=.*[a-z])(?=.*[A-Z])(?=.*\\d)(?=.*[^A-Za-z0-9]).*';
export const PASSWORD_HINT = 'Al menos 14 caracteres con mayúscula, minúscula, número y símbolo; la ñ y las letras con tilde cuentan como símbolo.';

export const REQUEST_STATUS_TONES = {
  Pending: 'warning',
  Validated: 'success',
  Rejected: 'danger',
  Cancelled: 'neutral',
};
