/**
 * Factory for `jest.mock("@/db", …)` where lib/auth/accounts.ts is the only
 * reader: a users table with the rows a test puts in `accountRows`.
 */
export const accountRows: { list: Record<string, unknown>[]; error: Error | null } = { list: [], error: null };

export function accountsDbMock() {
  const answer = async () => {
    if (accountRows.error) throw accountRows.error;
    return accountRows.list;
  };
  return { db: { select: () => ({ from: () => ({ limit: answer, where: () => ({ limit: answer }) }) }) } };
}
