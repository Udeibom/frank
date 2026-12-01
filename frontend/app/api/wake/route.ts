/**
 * GET /api/wake — keeps the Render backend warm (free tier spins down after
 * 15 min of inactivity) and, through the backend's /health, keeps the Supabase
 * project from pausing (free tier pauses a project after ~7 days of no database
 * activity — the judging window is 6 weeks long).
 *
 * Called by an external pinger (UptimeRobot / cron-job.org, every 14 min) and
 * fire-and-forget by the landing and songs pages on load. Vercel's free (Hobby)
 * cron can only run once per day, which is not frequent enough to keep the
 * backend awake, so an external pinger is the reliable path.
 */
import { NextResponse } from "next/server"
export const runtime = "edge"
export const dynamic = "force-dynamic"
const BACKEND = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000"
export async function GET() {
  try {
    const res = await fetch(`${BACKEND}/health`, {
      // Edge functions have a 10s wall-clock limit; don't hang longer than that.
      // A cold Render wake can take up to 60s — the pinger will retry in 14
      // minutes anyway, and the first request after the wake succeeds.
      signal: AbortSignal.timeout(8000),
    })
    const body = await res.json()
    return NextResponse.json({
      ok: res.ok,
      status: res.status,
      backend: body,
      // Surface the database state so a monitoring alert can catch a paused
      // Supabase project before a judge hits it.
      database: (body as { database?: string }).database ?? "unknown",
    })
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: String(err) },
      { status: 503 },
    )
  }
}
