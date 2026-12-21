import { authorize, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { getDatabaseClient } from "@/lib/db";

export interface AccountingTablePrefsPayload {
  availableBreakdownExpanded: boolean;
}

let ensureTablePromise: Promise<void> | null = null;

async function ensureTable() {
  if (!ensureTablePromise) {
    ensureTablePromise = (async () => {
      const sql = await getDatabaseClient();
      await sql`
        CREATE TABLE IF NOT EXISTS accounting_user_table_prefs (
          user_id TEXT PRIMARY KEY,
          config JSONB NOT NULL DEFAULT '{}'::jsonb,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
    })().catch((err) => {
      ensureTablePromise = null;
      throw err;
    });
  }
  await ensureTablePromise;
}

function sanitizeConfig(raw: unknown): AccountingTablePrefsPayload {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    availableBreakdownExpanded: obj.availableBreakdownExpanded === true,
  };
}

export async function GET(request: Request) {
  try {
    const actor = await authorize(request, "read", "accounting");
    await ensureTable();
    const sql = await getDatabaseClient();
    const [row] = await sql<{ config: unknown }[]>`
      SELECT config FROM accounting_user_table_prefs
      WHERE user_id = ${actor.userId}
    `;
    return Response.json(sanitizeConfig(row?.config));
  } catch (error) {
    return routeErrorResponse(error, "Failed to load table preferences.", 500);
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await authorize(request, "read", "accounting");
    const body = await readJsonBody(request, 20_000);
    const sanitized = sanitizeConfig(body);

    await ensureTable();
    const sql = await getDatabaseClient();
    await sql`
      INSERT INTO accounting_user_table_prefs (user_id, config, updated_at)
      VALUES (${actor.userId}, ${sql.json(sanitized as never)}, NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        config = accounting_user_table_prefs.config || EXCLUDED.config,
        updated_at = NOW()
    `;

    return Response.json(sanitized);
  } catch (error) {
    return routeErrorResponse(error, "Failed to save table preferences.", 500);
  }
}
