---
inclusion: fileMatch
fileMatchPattern: ["frontend/middleware.ts", "frontend/lib/supabase/**", "frontend/app/(auth)/**", "backend/app/auth.py"]
---
# Frank — Authentication

## Approach

Frank uses Supabase Auth with email and password. That is the only authentication method. Email verification is disabled (the person can use the app immediately after signing up).

## Implementation

- Supabase Auth handles the session, JWT, and token refresh via `@supabase/ssr`
- Next.js middleware (`frontend/middleware.ts`) protects all routes except `PUBLIC_PATHS = ["/", "/login", "/signup"]`. There is no `/studio` path segment; the studio lives at `/(studio)/[projectId]/...`
- After login, the user is redirected to their destination or to `/songs`
- The backend validates the Supabase JWT on every request via `backend/app/auth.py#get_current_user_id` (validates against `{SUPABASE_URL}/auth/v1/user`, cached 60 s, uses the service role key)
- Project ownership is enforced via `require_project_access`, mounted once on every `/projects/{id}/...` router so a new route cannot forget it. A missing or foreign project returns 404 (not 403) so IDs are not confirmed

## Token Refresh

The Supabase browser client refreshes the access token automatically. The middleware also refreshes on every navigation (the `setAll` cookie handler in `lib/supabase/middleware.ts`). If a session expires and the refresh token is valid, the next action transparently gets a new token. If refresh fails, the user is sent to `/login?next=<where-they-were>`.

## A development bypass

`AUTH_REQUIRED=false` in the backend environment disables token validation, but only when `ENVIRONMENT=development`. This flag is ignored in any other environment. It is for local development only and must not reach production.

## Row Level Security

All 13+ Supabase tables have RLS enabled with no policies, so the anon key reads nothing. All backend data access uses the service role, which bypasses RLS. See migration 002.
