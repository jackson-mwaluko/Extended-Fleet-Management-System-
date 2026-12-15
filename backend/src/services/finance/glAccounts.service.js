export const GL_ACCOUNT_GROUPS = {
  ASSET: 'Other assets',
  LIABILITY: 'Other payables',
  EQUITY: 'Equity',
  INCOME: 'Other income',
  EXPENSE: 'Overheads',
};

export const customAccountKey = (id) => `CUSTOM:${id}`;

export function customAccountDetails(account) {
  return { type: account.type, group: GL_ACCOUNT_GROUPS[account.type], label: account.name };
}
