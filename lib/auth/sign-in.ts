import {
  DEVICE_COOKIE,
  SESSION_COOKIE,
  createUserDeviceToken,
  createUserSessionToken,
  deviceCookieOptions,
  sessionCookieOptions,
  type DeviceCookieOptions,
  type SessionCookieOptions,
} from "./session";

type CookieJar = {
  set(name: string, value: string, options: SessionCookieOptions | DeviceCookieOptions): unknown;
};

/** Signs a user in on this browser; `deviceId` keeps the browser's known-device id. */
export async function signInUser(
  jar: CookieJar,
  user: { id: number; sessionVersion: number },
  https: boolean,
  deviceId?: string
): Promise<void> {
  const session = await createUserSessionToken({ userId: user.id, version: user.sessionVersion });
  const device = await createUserDeviceToken({ userId: user.id, id: deviceId });
  jar.set(SESSION_COOKIE, session, sessionCookieOptions(https));
  jar.set(DEVICE_COOKIE, device, deviceCookieOptions(https));
}
