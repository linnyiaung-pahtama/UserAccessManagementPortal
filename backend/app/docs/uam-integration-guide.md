# Integrating an app with the Access Portal (UAM)

This guide is for the owner of a Pahtama Group internal app and for Claude Code working in that app's repository.
It explains how to make the app sign people in through the company Access Portal (UAM) instead of its own
user list and passwords. Everything here is checked against UAM's code (1 December 2026).

---

## Instructions for Claude Code

You are adding UAM sign-in to this repository. Follow these steps in order and stop to ask the owner where a
step needs a decision you can't make from the code.

1. **Read this whole file first.** Then read the app's code to find: how it signs people in today, where the user's
   identity is used, how it decides what a user may do, and whether it has a browser frontend, a backend API, or both.
2. **Pick the pattern** in [Choose your pattern](#choose-your-pattern) and tell the owner which one and why.
3. **Write down the roles and permissions** the app needs (see [Roles and permissions](#roles-and-permissions)) and
   show them to the owner: the UAM admin must create exactly these names.
4. **Implement** the pattern. Use a standard OpenID Connect / JWT library; no UAM-specific SDK exists or is needed.
   Put every UAM value in configuration (environment variables), never hard-coded: test and production differ.
5. **Replace** the app's own password sign-in for staff. Keep any existing user table only for app data, keyed by
   UAM's `sub` (see [Identity rules](#identity-rules)); do not store passwords.
6. **Add tests** that cover token validation (good token, wrong issuer, wrong audience, expired, bad signature,
   missing permission) without calling a real UAM: sign test tokens with a test RSA key.
7. **Run the [Acceptance checklist](#acceptance-checklist)** and report each item as passed or not.

Hard rules (do not break these):
- Verify every token's **signature (RS256), `iss`, `aud` and `exp`** before trusting anything in it.
- Identify people by **`sub`**, never by email: `email` and `employee_no` can be missing.
- Check a **permission** before each protected action, on the server, not only in the browser.
- Never put the client secret, tokens or UAM's settings in Git. Configuration goes in `.env` (git-ignored) or the
  server's environment.
- Don't build a sign-in page, password reset or user directory in the app: UAM does those.

---

## How it works (1 minute)

UAM is a standard **OpenID Connect** provider (OAuth 2.0 authorization code flow with PKCE).

1. A person opens the app with no session. The app sends the browser to UAM's `/oauth/authorize`.
2. UAM signs them in (or reuses their existing UAM session, so they don't see a page) and checks they hold **at least
   one role in this app**. With no role they see "Access denied" and the app gets no code.
3. UAM sends the browser back to the app's registered redirect address with a one-time **code** (valid 2 minutes).
4. The app exchanges the code at `/oauth/token` for an **ID token**, an **access token** (both signed JWTs, valid
   15 minutes) and a **refresh token** (valid 7 days, works once, a new one comes back each time).
5. The app verifies the token with UAM's public key and reads the person's **roles** and **permissions** from it.

People never type their password into your app. Disabling someone in UAM ends their access everywhere within
15 minutes (their refresh tokens are revoked).

---

## UAM values

| | Test | Production |
|---|---|---|
| Issuer (`iss`, base address) | `http://52.77.202.222:8110` | `https://uam.pahtama.com` |
| Discovery document | `<issuer>/.well-known/openid-configuration` | same path |
| Authorize | `<issuer>/oauth/authorize` | |
| Token | `<issuer>/oauth/token` (POST, form-encoded) | |
| User info | `<issuer>/oauth/userinfo` (GET or POST, `Authorization: Bearer <access token>`) | |
| Revoke (refresh token) | `<issuer>/oauth/revoke` (POST) | |
| Sign-out | `<issuer>/oauth/logout` (GET) | |
| Public keys | `<issuer>/oauth/jwks` (JWKS) or `<issuer>/oauth/public-key.pem` (PEM) | |

- Each environment has **its own signing key**: a test token never validates in production and the other way round.
  Load the key from the environment you run in.
- The issuer is compared **exactly**: no trailing slash.
- Supported: `response_type=code`; `code_challenge_method=S256` (the only one); grant types `authorization_code` and
  `refresh_token`; scopes `openid profile email roles offline_access` (unknown scopes are ignored); client
  authentication `client_secret_basic`, `client_secret_post`, or `none` (public clients with PKCE).

Settings your app should read from its environment (names are suggestions; keep the app's own style):

```
UAM_ISSUER=https://uam.pahtama.com
UAM_CLIENT_ID=<given by the UAM admin>
UAM_CLIENT_SECRET=<only for a confidential client; given once by the UAM admin>
UAM_REDIRECT_URI=https://<your-app>.pahtama.com/auth/callback
```

A browser frontend built with Vite needs the public values at build time (for example `VITE_UAM_ISSUER`,
`VITE_UAM_CLIENT_ID`) in a git-ignored `.env.production.local` on each server, because test and production differ.

---

## Choose your pattern

| Your app | Pattern | Client type in UAM |
|---|---|---|
| A browser app (React, Vue, ...) that calls its own API | **A: browser app + API** | Public (PKCE), with the app's web origin registered |
| Pages rendered by the server (Django, Express, ASP.NET, PHP, ...) | **B: server-side sign-in** | Confidential (client secret) |

### Pattern A: browser app + API

The browser does the sign-in with PKCE and sends the access token to the app's API, which verifies it.

**Frontend** (example with [`oidc-client-ts`](https://github.com/authts/oidc-client-ts)):

```ts
import { UserManager, WebStorageStateStore } from "oidc-client-ts";

export const auth = new UserManager({
  authority: import.meta.env.VITE_UAM_ISSUER,          // e.g. https://uam.pahtama.com
  client_id: import.meta.env.VITE_UAM_CLIENT_ID,
  redirect_uri: `${window.location.origin}/auth/callback`,
  post_logout_redirect_uri: `${window.location.origin}/`,
  response_type: "code",                               // PKCE is used automatically
  scope: "openid profile email roles offline_access",
  userStore: new WebStorageStateStore({ store: window.sessionStorage }),
  automaticSilentRenew: true,                          // uses the refresh token
});

// Start sign-in:            await auth.signinRedirect();
// On /auth/callback:        await auth.signinRedirectCallback(); then go to the page they wanted
// Call the API:             fetch("/api/...", { headers: { Authorization: `Bearer ${(await auth.getUser())?.access_token}` } })
// Sign out everywhere:      await auth.signoutRedirect();   // goes to UAM's /oauth/logout
```

- Register in UAM: redirect `https://<app>/auth/callback` (exact), web origin `https://<app>` (no path, no trailing slash).
- Keep tokens in memory or `sessionStorage`, not `localStorage`.
- Don't decide access in the browser alone: hiding a button is fine, but the API must check the permission too.

**API**: verify the bearer token on every request (see [Verifying a token](#verifying-a-token)), then check the
permission the endpoint needs. Answer `401` for a missing or invalid token, `403` for a valid token without the permission.

### Pattern B: server-side sign-in

The server does the code exchange with its client secret and keeps its own session cookie.

1. On a request without a session: create `state`, `nonce` and a PKCE `code_verifier` (recommended even for
   confidential clients), keep them in the server session, and redirect to
   `<issuer>/oauth/authorize?response_type=code&client_id=...&redirect_uri=...&scope=openid%20profile%20email%20roles&state=...&nonce=...&code_challenge=...&code_challenge_method=S256`.
2. On the callback: check `state`; if there is `error` in the query, show it (see [Errors](#errors)); otherwise POST to
   `<issuer>/oauth/token` with `grant_type=authorization_code`, `code`, `redirect_uri` (same as step 1),
   `code_verifier`, and the client credentials (HTTP Basic, or `client_id` + `client_secret` in the form).
3. Verify the **ID token** (signature, `iss`, `aud`, `exp`, and `nonce` equal to the one you sent), then start the
   app's own session with `sub`, `name`, `roles`, `permissions`. Keep the refresh token server-side if you need to
   refresh roles before the session ends.

Most frameworks have a ready OpenID Connect client (for example Authlib for Python, `openid-client` for Node,
Microsoft.AspNetCore.Authentication.OpenIdConnect): point it at the discovery document and it does steps 1 to 3.

---

## Verifying a token

Check all of these; reject the token if any fails:

| Check | Expected |
|---|---|
| Algorithm | `RS256` only (never accept `none` or HS256) |
| Signature | UAM's public key for this environment (JWKS by `kid`, or the PEM) |
| `iss` | exactly the configured issuer |
| `aud` | your client ID |
| `exp` | in the future (allow at most a minute of clock skew) |
| `nonce` (ID token, pattern B) | the value you sent |

**Python** (PyJWT):

```python
import jwt  # pip install "pyjwt[crypto]"

_jwks = jwt.PyJWKClient(f"{UAM_ISSUER}/oauth/jwks")  # caches keys

def verify(token: str) -> dict:
    key = _jwks.get_signing_key_from_jwt(token).key
    return jwt.decode(token, key, algorithms=["RS256"], issuer=UAM_ISSUER, audience=UAM_CLIENT_ID, leeway=60)
```

**Node / TypeScript** (`jose`):

```ts
import { createRemoteJWKSet, jwtVerify } from "jose";

const jwks = createRemoteJWKSet(new URL(`${process.env.UAM_ISSUER}/oauth/jwks`));

export async function verify(token: string) {
  const { payload } = await jwtVerify(token, jwks, {
    issuer: process.env.UAM_ISSUER, audience: process.env.UAM_CLIENT_ID, algorithms: ["RS256"], clockTolerance: 60,
  });
  return payload;
}
```

If the server can't reach UAM's JWKS address, download `<issuer>/oauth/public-key.pem` once per environment, keep it as
a git-ignored file on that server, and verify with it. Then the file must be replaced if UAM's key ever changes.

---

## What the tokens contain

ID token and access token (both signed, 15 minutes):

| Claim | Meaning |
|---|---|
| `iss` | UAM's issuer address |
| `sub` | the person's UAM account ID (string, never reused) **use this as the user's key** |
| `aud` | your client ID |
| `iat`, `exp` | issued at / expires (seconds) |
| `name` | full name |
| `preferred_username` | UAM username (can be changed by an admin, so don't use it as a key) |
| `email` | the person's email, **only when the account has one** (some staff have none; any domain is possible) |
| `employee_no` | 8-digit Employee No. from HR's staff list, **only when the account is linked to it** |
| `department` | the person's department, **only when the account has one** (from HR's staff list for a linked account; otherwise set by a UAM admin). Read it from the token instead of asking people or storing your own copy |
| `roles` | the person's role names in **your** app, e.g. `["approver"]` |
| `permissions` | the permission names those roles grant in **your** app, e.g. `["promotion.view", "promotion.approve"]` |
| `auth_time`, `nonce` | ID token only |
| `client_id`, `scope`, `jti` | access token only |

`/oauth/userinfo` returns the same identity fields, read fresh from UAM (useful after a role change).

### Identity rules

- Key app data by `sub`. Show `name`. Never require `email`, `employee_no` or `department`.
- Keep as little personal data as possible: don't copy UAM's user list into the app. If the app must remember people
  (for example who created a record), store `sub` and, if needed for display, the `name` from the token.

---

## Roles and permissions

UAM holds the roles and permissions for every app; the app only checks them.

- **Permissions** are what the code checks, e.g. `orders.view`, `orders.approve`. Name them `<thing>.<action>`, lower case.
- **Roles** group permissions for admins, e.g. `viewer`, `approver`, `admin`. The UAM admin assigns roles to people.
- The **names are a contract**: the names created in UAM must match exactly the names the code checks.
- Check **permissions** in code, not role names, so admins can change what a role may do without a code change.
- Rules that depend on the data ("only your own records") stay in the app's code.
- Role changes reach the app at the person's next sign-in or token refresh (within 15 minutes).

---

## Sign-in details and errors

**Silent check**: add `prompt=none` to the authorize request to ask "is this person already signed in at UAM?" without
showing any page. UAM then redirects back with either a code or one of these errors.

| `error` sent back | Meaning | What the app should do |
|---|---|---|
| `login_required` | Not signed in at UAM | Start a normal sign-in (without `prompt=none`) |
| `interaction_required` | Must choose a new password first | Start a normal sign-in |
| `access_denied` | Signed in, but no role in this app | Show "You don't have access to <app>. Ask your manager or IT." |
| `invalid_request` | e.g. PKCE missing for a public client | A bug in the app's request |

Without `prompt=none`, UAM shows its own sign-in, change-password or "Access denied" page instead.

Errors UAM shows on its own page and never sends back (to avoid redirecting to unverified addresses): unknown or
disabled `client_id`, and a `redirect_uri` that isn't registered exactly.

Token endpoint errors (JSON `{"error": ..., "error_description": ...}`): `invalid_client` (wrong secret),
`invalid_grant` (code expired or already used, `redirect_uri` differs, PKCE failed, refresh token used twice, or the
person has lost access), `unsupported_grant_type`.

## Signing out

Send the browser to:

```
<issuer>/oauth/logout?client_id=<client id>&post_logout_redirect_uri=<https://your-app/>&state=<optional>
```

This ends the person's UAM session and revokes all their refresh tokens (they are signed out of every app). The return
address must be one of the app's registered redirect addresses or its launch URL; otherwise UAM shows its own sign-in
page. The app must also clear its own session or stored tokens.

---

## What to send the UAM admin

To register the app (once per environment, test and production), send:

- **App name** and a one-line description (shown to staff on "My applications").
- **Launch URL**: where "Open" takes people, e.g. `https://<app>.pahtama.com/`.
- **Redirect URIs**: exact, one per line, e.g. `https://<app>.pahtama.com/auth/callback`.
- **Web origins** (pattern A only): e.g. `https://<app>.pahtama.com`.
- **Client type**: public (browser app, PKCE) or confidential (server, secret).
- **Roles** and the **permissions** each role grants.
- **Who gets which role** to start with.
- Whether people may **request access** to it from UAM's sign-in page.

You get back the **client ID**, and for a confidential client the **client secret** (shown once; keep it in the server's
environment, never in Git). The app's Integration tab in UAM also shows these values ready to copy.

---

## Acceptance checklist

- [ ] A person with a role signs in through UAM and lands in the app, signed in.
- [ ] Someone already signed in at UAM opens the app without seeing a sign-in page.
- [ ] A person with **no role** in the app gets "Access denied" and no access.
- [ ] The API rejects a request without a token (401), with an expired token (401), with a token for another app
      (wrong `aud`, 401), and with a token missing the needed permission (403).
- [ ] A person without an email (only an Employee No.) can use the app.
- [ ] Removing a role in UAM takes effect within 15 minutes; disabling the account ends access within 15 minutes.
- [ ] Signing out of the app ends the UAM session too.
- [ ] No secrets or UAM settings are committed; test and production use their own issuer, client ID and keys.
- [ ] The app no longer has its own staff passwords.

## Help

UAM owner: Lin Nyi Aung (IT). For a new app, a new role, or a changed address, ask the UAM admin to update the app's
entry in UAM's **Applications & Roles** page.
