const SETTINGS_ROLES = ['SUPER_ADMIN', 'FINANCE_MANAGER', 'GCFO'];

export const canEditAccountingSetup = (user) => SETTINGS_ROLES.includes(user?.role);
