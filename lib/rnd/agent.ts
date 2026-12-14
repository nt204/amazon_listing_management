import { createModelClient, resolveModelConfig } from "@/lib/agent-core/model-gateway";
import { loadInternalLaunchCohorts, query } from "./engine";
import { createOnDemandMission, runRndAnalysis } from "./store";
import { listStoreProfiles } from "./store-dna";
import { executeRndTool, listRegisteredTools } from "./tools";
import type {
  RndAgentMemoryItem,
  RndBacktestReport,
  RndMission,
  RndMissionStep,
  RndOpportunity,
  RndPortfolioWeights,
  RndScope,
  RndStoreProfile,
} from "./types";

function parseJson<T>(v: unknown, fallback: T): T {
  if (v == null) return fallback;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }
  return v as T;
}

export interface StartMissionInput {
  mode: "autonomous" | "mission";
  scope?: RndScope;
  storeId?: string | null;
  goalPrompt: string;
  marketplace?: string;
  depth?: "quick" | "standard" | "deep";
  horizonDays?: number;
  portfolioWeights?: RndPortfolioWeights;
  allowedTools?: string[];
  budgetToolCalls?: number;
  createdByName?: string;
}

async function buildResearchPlan(
  input: StartMissionInput,
  storeProfile?: RndStoreProfile | null
): Promise<{
  objective: string;
  selectedTools: string[];
  hypotheses: string[];
}> {
  const registered = listRegisteredTools();
  const defaultTools = registered.map((t) => t.name);
  const allowed = input.allowedTools?.length ? input.allowedTools : defaultTools;
  const budget = Math.max(3, Math.min(20, input.budgetToolCalls ?? 12));
  const selectedTools = allowed.slice(0, budget);

  try {
    const cfg = resolveModelConfig("NICHE_RESEARCH", {
      model: "gemini-3.5-flash-lite",
      fallbackModel: "gemini-3.1-flash-lite",
    });
    const client = createModelClient(cfg);
    const res = await client.complete({
      messages: [
        {
          role: "user",
          content: `Bạn là Master R&D Planner tại NCE GLOBAL.
Mục tiêu Mission: "${input.goalPrompt}" (Mode: ${input.mode}, Phạm vi: ${storeProfile ? `Store ${storeProfile.storeName} (${storeProfile.strategicDna.positioning})` : "Toàn công ty NCE"}, Marketplace: ${input.marketplace ?? "Amazon US"}, Tầm nhìn: ${input.horizonDays ?? 120} ngày).
Hãy trả JSON thuần (không markdown) gồm 1 câu objective ngắn (tiếng Việt) và 3 giả thuyết cần kiểm chứng (array string):
{"objective":"...","hypotheses":["...","...","..."]}`,
        },
      ],
      temperature: 0.25,
    });
    const raw = (res.content ?? "").trim().replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    const parsed = JSON.parse(raw);
    return {
      objective: typeof parsed.objective === "string" ? parsed.objective : input.goalPrompt,
      selectedTools,
      hypotheses: Array.isArray(parsed.hypotheses) ? parsed.hypotheses.slice(0, 4) : [input.goalPrompt],
    };
  } catch {
    return {
      objective: input.goalPrompt,
      selectedTools,
      hypotheses: [
        "Kiểm tra nhu cầu Evergreen và sự kiện trong tầm nhìn đã giao",
        "Đánh giá lợi thế nội bộ qua Accounting, Launch Cohorts và PPC Search Terms",
        "Khám phá phôi mở rộng / phôi mới (Horizon 2 & 3) ngoài danh mục hiện tại",
      ],
    };
  }
}

async function recordStep(
  missionId: string,
  step: {
    stepOrder: number;
    phase: string;
    toolName: string;
    toolStatus: RndMissionStep["toolStatus"];
    inputSummary?: string;
    outputSummary?: string;
    evidenceCount?: number;
    contradictionFound?: string | null;
    durationMs?: number;
    error?: string | null;
  }
) {
  await query(
    `INSERT INTO rnd_mission_steps (
       mission_id, step_order, phase, tool_name, tool_status,
       input_summary, output_summary, evidence_count, contradiction_found, duration_ms, error
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      missionId,
      step.stepOrder,
      step.phase,
      step.toolName,
      step.toolStatus,
      step.inputSummary ?? null,
      step.outputSummary ?? null,
      step.evidenceCount ?? 0,
      step.contradictionFound ?? null,
      step.durationMs ?? 0,
      step.error ?? null,
    ]
  );
}

async function upsertAgentMemory(
  teamId: string,
  item: {
    storeId?: string | null;
    memoryType: RndAgentMemoryItem["memoryType"];
    entityKey: string;
    summary: string;
    evidenceIds?: string[];
    confidence?: number;
    source: string;
  }
) {
  await query(
    `INSERT INTO rnd_agent_memory (team_id, store_id, memory_type, entity_key, summary, evidence_ids, confidence, source)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (team_id, COALESCE(store_id::text, 'company'), memory_type, entity_key)
     DO UPDATE SET
       summary = EXCLUDED.summary,
       evidence_ids = EXCLUDED.evidence_ids,
       confidence = EXCLUDED.confidence,
       source = EXCLUDED.source,
       updated_at = now()`,
    [
      teamId,
      item.storeId ?? null,
      item.memoryType,
      item.entityKey.slice(0, 120),
      item.summary,
      JSON.stringify(item.evidenceIds ?? []),
      item.confidence ?? 0.75,
      item.source,
    ]
  );
}

export async function runAutonomousMission(
  teamId: string,
  input: StartMissionInput
): Promise<{
  mission: RndMission;
  opportunities: RndOpportunity[];
}> {
  const weights: RndPortfolioWeights = input.portfolioWeights ?? { h1: 60, h2: 25, h3: 15 };
  const budget = Math.max(3, Math.min(20, input.budgetToolCalls ?? 12));
  const horizonDays = input.horizonDays ?? 120;
  let storeProfile: RndStoreProfile | null = null;
  if (input.storeId) {
    const profiles = await listStoreProfiles(teamId, true);
    storeProfile = profiles.find((p) => p.storeId === input.storeId) ?? null;
  }
  const scope: RndScope = storeProfile ? "store" : "company";
  const plan = await buildResearchPlan(input, storeProfile);

  const { rows: mRows } = await query<any>(
    `INSERT INTO rnd_missions (
       team_id, scope, store_id, store_name, mode, goal_prompt, marketplace, depth, horizon_days,
       portfolio_weights, allowed_tools, budget_tool_calls, status, research_plan, created_by_name
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'running',$13,$14)
     RETURNING *`,
    [
      teamId,
      scope,
      storeProfile?.storeId ?? null,
      storeProfile?.storeName ?? null,
      input.mode,
      input.goalPrompt,
      storeProfile?.marketplace ?? input.marketplace ?? "Amazon US",
      input.depth ?? "deep",
      horizonDays,
      JSON.stringify(weights),
      JSON.stringify(plan.selectedTools),
      budget,
      JSON.stringify(plan),
      input.createdByName ?? "R&D Manager",
    ]
  );
  const missionId: string = mRows[0].id;
  let stepOrder = 0;
  let toolCallsUsed = 0;

  try {
    // Phase 1: Planning log
    stepOrder += 1;
    await recordStep(missionId, {
      stepOrder,
      phase: "1. Planning",
      toolName: "research_planner",
      toolStatus: "ok",
      inputSummary: input.goalPrompt,
      outputSummary: `Lập kế hoạch ${plan.selectedTools.length} công cụ, ${plan.hypotheses.length} giả thuyết (ngân sách ${budget} tool calls).`,
      evidenceCount: plan.hypotheses.length,
    });

    // Phase 2: Execute selected tools within budget
    const toolsToExecute = plan.selectedTools.filter((t) =>
      [
        "accounting_intelligence",
        "ppc_search_terms",
        "niche_research_xray",
        "new_releases_pulse",
        "store_research",
        "event_calendar",
        "h10_cerebro_magnet",
        "h10_black_box",
        "sourcing_api",
      ].includes(t)
    );

    let sourcesRead = 0;
    for (const toolName of toolsToExecute) {
      if (toolCallsUsed >= budget) break;
      toolCallsUsed += 1;
      const tRes = await executeRndTool(toolName, teamId, {
        keyword: input.goalPrompt,
        horizonDays,
      });
      if (tRes.status === "ok") sourcesRead += 1;
      stepOrder += 1;
      await recordStep(missionId, {
        stepOrder,
        phase: "2. Tool Execution",
        toolName,
        toolStatus: tRes.status,
        inputSummary: input.mode === "mission" ? input.goalPrompt : "Full NCE HUB scan",
        outputSummary: tRes.summary,
        evidenceCount: tRes.evidenceCount,
        durationMs: tRes.durationMs,
        error: tRes.error ?? null,
      });
    }

    // Phase 3: Discovery, Concept Generation, Validation & Auto-Research
    const tDiscoveryStart = Date.now();
    const analysis = await runRndAnalysis(teamId, weights, storeProfile);
    const allOpps = [...analysis.opportunities];

    if (input.mode === "mission" && input.goalPrompt.trim().length >= 5) {
      const missionSpecific = await createOnDemandMission(teamId, input.goalPrompt, storeProfile);
      allOpps.unshift(missionSpecific.concept);
    }

    stepOrder += 1;
    await recordStep(missionId, {
      stepOrder,
      phase: "3. Discovery & Validation",
      toolName: "concept_decomposer_validator",
      toolStatus: "ok",
      inputSummary: `H1 ${weights.h1}% / H2 ${weights.h2}% / H3 ${weights.h3}%`,
      outputSummary: analysis.discoveryReport.summary,
      evidenceCount: allOpps.length,
      durationMs: Date.now() - tDiscoveryStart,
    });

    // Phase 4: Contradiction Resolver & Challenge
    let contradictionsResolved = 0;
    const contradictionNotes: string[] = [];
    for (const o of allOpps) {
      if (o.evidenceAudit?.ppcEvidenceKind === "generic_indirect") {
        contradictionsResolved += 1;
        contradictionNotes.push(`${o.title}: PPC keyword chung không đủ chứng minh phôi đích.`);
      }
      if (o.riskChecks.timing.status === "blocked") {
        contradictionsResolved += 1;
        contradictionNotes.push(`${o.title}: ${o.riskChecks.timing.detail}`);
      }
      const highCannibal = o.evidenceAudit?.similarSkus.find((s) => s.cannibalizationRisk === "high");
      if (highCannibal) {
        contradictionsResolved += 1;
        contradictionNotes.push(`${o.title}: Cảnh báo trùng tệp SKU ${highCannibal.sku} đang tăng trưởng.`);
      }
    }

    stepOrder += 1;
    await recordStep(missionId, {
      stepOrder,
      phase: "4. Contradiction & Challenge",
      toolName: "contradiction_resolver",
      toolStatus: "ok",
      inputSummary: `Kiểm tra ${allOpps.length} cơ hội`,
      outputSummary:
        contradictionsResolved > 0
          ? `Phát hiện & xử lý ${contradictionsResolved} mâu thuẫn dữ liệu (PPC chung, quá hạn launch, rủi ro tự cạnh tranh).`
          : "Không phát hiện mâu thuẫn nghiêm trọng.",
      evidenceCount: contradictionsResolved,
      contradictionFound: contradictionNotes.slice(0, 3).join(" | ") || null,
    });

    // Update Agent Memory with real findings
    if (contradictionNotes.length > 0) {
      await upsertAgentMemory(teamId, {
        storeId: storeProfile?.storeId ?? null,
        memoryType: "contradiction_lesson",
        entityKey: `mission_${new Date().toISOString().slice(0, 10)}`,
        summary: contradictionNotes.slice(0, 3).join(" · "),
        evidenceIds: allOpps.slice(0, 3).map((o) => o.id),
        confidence: 0.85,
        source: storeProfile ? `Contradiction Resolver (${storeProfile.storeName})` : "Contradiction Resolver",
      });
    }

    const readyCount = allOpps.filter((o) => o.decisionStatus === "ready").length;
    const newProductCount = allOpps.filter((o) => o.cardKind === "new_product").length;
    const upcomingCount = allOpps.filter((o) => o.decisionStatus === "upcoming").length;
    const rejectedOrBlockedCount =
      analysis.expiredSkipped.length + allOpps.filter((o) => o.decisionStatus === "blocked").length;

    const executiveBrief =
      `Mission "${input.goalPrompt}" đã đọc ${sourcesRead}/${toolsToExecute.length} công cụ khả dụng, ` +
      `loại trùng ${analysis.discoveryReport.dedupedParentsCount} biến thể Child ASIN và loại ${analysis.expiredSkipped.length} cụm quá hạn launch. ` +
      `Kết quả: ${readyCount} concept Ready to Design, ${newProductCount} cơ hội phôi mới (H2/H3), ${upcomingCount} cơ hội mùa vụ, ` +
      `và xử lý ${contradictionsResolved} mâu thuẫn dữ liệu.`;

    const stats = {
      sourcesRead,
      totalSources: toolsToExecute.length,
      opportunitiesDetected: allOpps.length + analysis.expiredSkipped.length,
      conceptsValidated: allOpps.length,
      readyCount,
      newProductCount,
      upcomingCount,
      rejectedOrBlockedCount,
      contradictionsResolved,
    };

    const { rows: doneRows } = await query<any>(
      `UPDATE rnd_missions SET
         status = 'completed',
         tool_calls_used = $1,
         executive_brief = $2,
         stats = $3,
         completed_at = now()
       WHERE id = $4
       RETURNING *`,
      [toolCallsUsed, executiveBrief, JSON.stringify(stats), missionId]
    );

    const steps = await listMissionSteps(missionId);
    return {
      mission: mapMissionRow(doneRows[0], steps),
      opportunities: allOpps,
    };
  } catch (err: any) {
    await query(
      `UPDATE rnd_missions SET status = 'failed', error = $1, completed_at = now() WHERE id = $2`,
      [err?.message ?? "Mission failed", missionId]
    );
    throw err;
  }
}

function mapMissionRow(r: any, steps?: RndMissionStep[]): RndMission {
  return {
    id: r.id,
    teamId: r.team_id,
    scope: (r.scope as RndScope) ?? (r.store_id ? "store" : "company"),
    storeId: r.store_id ?? null,
    storeName: r.store_name ?? null,
    mode: r.mode,
    goalPrompt: r.goal_prompt,
    marketplace: r.marketplace,
    depth: r.depth,
    horizonDays: Number(r.horizon_days) || 120,
    portfolioWeights: parseJson(r.portfolio_weights, { h1: 60, h2: 25, h3: 15 }),
    allowedTools: parseJson(r.allowed_tools, []),
    budgetToolCalls: Number(r.budget_tool_calls) || 12,
    toolCallsUsed: Number(r.tool_calls_used) || 0,
    status: r.status,
    researchPlan: parseJson(r.research_plan, null),
    executiveBrief: r.executive_brief ?? null,
    stats: parseJson(r.stats, null),
    error: r.error ?? null,
    createdByName: r.created_by_name ?? null,
    createdAt: r.created_at,
    completedAt: r.completed_at ?? null,
    steps,
  };
}

async function listMissionSteps(missionId: string): Promise<RndMissionStep[]> {
  const { rows } = await query<any>(
    `SELECT * FROM rnd_mission_steps WHERE mission_id = $1 ORDER BY step_order ASC`,
    [missionId]
  );
  return rows.map((r) => ({
    id: r.id,
    missionId: r.mission_id,
    stepOrder: Number(r.step_order),
    phase: r.phase,
    toolName: r.tool_name,
    toolStatus: r.tool_status,
    inputSummary: r.input_summary ?? null,
    outputSummary: r.output_summary ?? null,
    evidenceCount: Number(r.evidence_count) || 0,
    contradictionFound: r.contradiction_found ?? null,
    durationMs: Number(r.duration_ms) || 0,
    error: r.error ?? null,
    createdAt: r.created_at,
  }));
}

export async function listMissions(teamId: string, storeId?: string | null): Promise<RndMission[]> {
  const { rows } = await query<any>(
    storeId
      ? `SELECT * FROM rnd_missions WHERE team_id = $1 AND store_id = $2 ORDER BY created_at DESC LIMIT 15`
      : `SELECT * FROM rnd_missions WHERE team_id = $1 ORDER BY created_at DESC LIMIT 15`,
    storeId ? [teamId, storeId] : [teamId]
  );
  const out: RndMission[] = [];
  for (const r of rows) {
    const steps = await listMissionSteps(r.id);
    out.push(mapMissionRow(r, steps));
  }
  return out;
}

export async function listAgentMemory(teamId: string, storeId?: string | null): Promise<RndAgentMemoryItem[]> {
  const { rows } = await query<any>(
    storeId
      ? `SELECT * FROM rnd_agent_memory WHERE team_id = $1 AND (store_id = $2 OR store_id IS NULL) ORDER BY updated_at DESC LIMIT 30`
      : `SELECT * FROM rnd_agent_memory WHERE team_id = $1 ORDER BY updated_at DESC LIMIT 30`,
    storeId ? [teamId, storeId] : [teamId]
  );
  return rows.map((r) => ({
    id: r.id,
    teamId: r.team_id,
    storeId: r.store_id ?? null,
    memoryType: r.memory_type,
    entityKey: r.entity_key,
    summary: r.summary,
    evidenceIds: parseJson(r.evidence_ids, []),
    confidence: Number(r.confidence) || 0.7,
    source: r.source,
    updatedAt: r.updated_at,
  }));
}

export async function runRndBacktest(teamId: string, storeId?: string | null): Promise<RndBacktestReport> {
  const cohorts = await loadInternalLaunchCohorts(teamId, storeId);
  const byProductType = Array.from(cohorts.values())
    .map((c) => ({
      productType: c.productType,
      totalSkus: c.totalLaunched,
      zeroOrderRatePct: c.zeroOrderRatePct,
      breakEvenRatePct: c.breakEvenRatePct,
      win500RatePct: c.profit500RatePct,
      median90dUnits: c.medianFirst90dUnits,
    }))
    .sort((a, b) => b.totalSkus - a.totalSkus);

  const totalHistoricalSkus = byProductType.reduce((s, x) => s + x.totalSkus, 0);
  const totalBreakEven = Array.from(cohorts.values()).reduce((s, c) => s + c.breakEvenCount, 0);
  const totalWin500 = Array.from(cohorts.values()).reduce((s, c) => s + c.profit500Count, 0);

  return {
    totalHistoricalSkus,
    validCohortSkus: totalHistoricalSkus,
    overallBreakEvenRatePct: totalHistoricalSkus > 0 ? Math.round((totalBreakEven / totalHistoricalSkus) * 100) : 0,
    overallWin500RatePct: totalHistoricalSkus > 0 ? Math.round((totalWin500 / totalHistoricalSkus) * 100) : 0,
    byProductType: byProductType.slice(0, 12),
    modelNote:
      totalHistoricalSkus > 0
        ? `Kiểm định trên ${totalHistoricalSkus} SKU lịch sử trong Accounting (gồm cả SKU 0 đơn) để đo tỷ lệ hòa vốn $150 và thắng >$500 trong 90 ngày đầu.`
        : "Chưa đủ dữ liệu SKU lịch sử để backtest.",
  };
}
