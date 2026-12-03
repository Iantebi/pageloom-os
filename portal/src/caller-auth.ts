/** Verifies a Google-signed ID token: the audience must be this service and the caller must be exactly the one allowed account. */
export function googleCallerAuthorizer(o: { audience: string; allowedEmail: string; verify?: (token: string, audience: string) => Promise<{ email?: string; email_verified?: boolean } | undefined> }) {
  const verify = o.verify ?? (async (token: string, audience: string) => {
    const { OAuth2Client } = await import("google-auth-library");
    const ticket = await new OAuth2Client().verifyIdToken({ idToken: token, audience });
    return ticket.getPayload() ?? undefined;
  });
  return async (header: string | undefined): Promise<boolean> => {
    const m = /^Bearer ([A-Za-z0-9._~+/=-]{20,4096})$/.exec(header ?? "");
    if (!m) return false;
    try {
      const p = await verify(m[1]!, o.audience);
      return !!p && p.email === o.allowedEmail && p.email_verified === true;
    } catch { return false; }
  };
}
