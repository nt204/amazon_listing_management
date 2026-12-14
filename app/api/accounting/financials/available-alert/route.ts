import { authorize, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { getDatabaseClient } from "@/lib/db";

interface AvailableAlertConfigPayload {
  globalThreshold: number | null;
  skuThresholds: Record<string, number>;
}

let ensureTablePromise: Promise<void> | null = null;

async function ensureTable() {
  if (!ensureTablePromise) {
    ensureTablePromise = (async () => {
      const sql = await getDatabaseClient();
      await sql`
        CREATE TABLE IF NOT EXISTS accounting_user_available_alerts (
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

function sanitizeConfig(raw: unknown): AvailableAlertConfigPayload {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const globalThreshold =
    typeof obj.globalThreshold === "number" && Number.isFinite(obj.globalThreshold) && obj.globalThreshold >= 0
      ? Math.floor(obj.globalThreshold)
      : null;

  const skuThresholds: Record<string, number> = {};
  if (obj.skuThresholds && typeof obj.skuThresholds === "object") {
    for (const [k, v] of Object.entries(obj.skuThresholds)) {
      if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
        skuThresholds[k] = Math.floor(v);
      }
    }
  }

  return { globalThreshold, skuThresholds };
}

export async function GET(request: Request) {
  try {
    const actor = await authorize(request, "read", "accounting");
    await ensureTable();
    const sql = await getDatabaseClient();
    const [row] = await sql<{ config: unknown }[]>`
      SELECT config FROM accounting_user_available_alerts
      WHERE user_id = ${actor.userId}
    `;
    return Response.json(sanitizeConfig(row?.config));
  } catch (error) {
    return routeErrorResponse(error, "Failed to load available alert config.", 500);
  }
}

export async function PUT(request: Request) {
  try {
    const actor = await authorize(request, "read", "accounting");
    const body = await readJsonBody(request, 200_000);
    const sanitized = sanitizeConfig(body);

    await ensureTable();
    const sql = await getDatabaseClient();
    await sql`
      INSERT INTO accounting_user_available_alerts (user_id, config, updated_at)
      VALUES (${actor.userId}, ${sql.json(sanitized as never)}, NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        config = EXCLUDED.config,
        updated_at = NOW()
    `;

    return Response.json(sanitized);
  } catch (error) {
    return routeErrorResponse(error, "Failed to save available alert config.", 500);
  }
}
