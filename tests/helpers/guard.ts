import type { Viewer } from "@/lib/auth/accounts";

/** Signed in without user accounts (or with sign-in off): nobody in particular, allowed everything. */
export const SHARED_VIEWER: Viewer = { user: null, isAdmin: true };

/** Factory for `jest.mock("@/lib/auth/guard", …)`. assertAdmin follows whatever assertAuthenticated is told to do. */
export function guardMock() {
  const assertAuthenticated = jest.fn(async (): Promise<Viewer> => SHARED_VIEWER);
  const is = (message: string) => (e: unknown) => e instanceof Error && e.message === message;
  return {
    assertAuthenticated,
    assertAdmin: jest.fn(() => assertAuthenticated()),
    isUnauthenticatedError: is("UNAUTHENTICATED"),
    isForbiddenError: is("FORBIDDEN"),
  };
}
