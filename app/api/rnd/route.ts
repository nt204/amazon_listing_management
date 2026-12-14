// API cho AI R&D V3.1:
// GET -> danh sách Concept, Experiments, Learning stats, Event Calendar và Research Queue jobs.
// POST { action: "run" } -> chạy Discovery + AI Concept Decomposer + Concept Validation.
// POST { action: "mission", prompt } -> nghiên cứu theo yêu cầu người dùng.
// POST { action: "verify-concept", conceptId } -> chạy lại kiểm chứng trực tiếp cho 1 concept.
// POST { action: "run-job", jobId } -> thực thi 1 job trong Research Queue.
// POST { action: "approve", id } -> duyệt concept (chỉ cho phép khi đạt gate).
// POST { action: "reject", id, reason } -> bỏ qua concept kèm lý do.
// POST { action: "update-experiment", id, ... } -> cập nhật kết quả thử nghiệm D7-D90.
import { ApiError, dataScope, readJsonBody, routeErrorResponse } from "@/lib/api-guard";
import { authorizeNicheResearch } from "@/lib/niche-research/api-auth";
import {
  listAgentMemory,
  listMissions,
  runAutonomousMission,
  runRndBacktest,
} from "@/lib/rnd/agent";
import { assignOpportunityToStore, listPortfolioConflicts } from "@/lib/rnd/coordinator";
import {
  approveResearchForNewProduct,
  approveRndOpportunity,
  createOnDemandMission,
  generateConceptImageForId,
  getLatestDiscoveryReport,
  getRndLearningStats,
  listResearchJobs,
  listRndExperiments,
  listRndOpportunities,
  rejectRndOpportunity,
  runResearchJob,
  runRndAnalysis,
  updateRndExperiment,
  verifyConceptById,
} from "@/lib/rnd/store";
import { listStoreProfiles, refreshStoreDna, updateStoreStrategicDna } from "@/lib/rnd/store-dna";
import { listRegisteredTools } from "@/lib/rnd/tools";
import type { RndExperimentOutcomeStatus, RndPortfolioWeights, RndStoreStrategicDna } from "@/lib/rnd/types";

export const runtime = "nodejs";
export const maxDuration = 120;

const UUID_RE = /^[0-9a-f-]{36}$/i;

export async function GET(request: Request) {
  try {
    const scope = dataScope(await authorizeNicheResearch(request, "read"));
    const url = new URL(request.url);
    const rawStoreId = url.searchParams.get("storeId");
    const storeId = rawStoreId && UUID_RE.test(rawStoreId) ? rawStoreId : null;

    const [
      opportunities,
      experiments,
      learningData,
      researchJobs,
      discoveryReport,
      missions,
      agentMemory,
      backtest,
      storeProfiles,
      portfolioConflicts,
    ] = await Promise.all([
      listRndOpportunities(scope.teamId, { storeId }),
      listRndExperiments(scope.teamId, storeId),
      getRndLearningStats(scope.teamId, storeId),
      listResearchJobs(scope.teamId),
      getLatestDiscoveryReport(scope.teamId, storeId),
      listMissions(scope.teamId, storeId),
      listAgentMemory(scope.teamId, storeId),
      runRndBacktest(scope.teamId, storeId),
      listStoreProfiles(scope.teamId, true),
      listPortfolioConflicts(scope.teamId),
    ]);
    return Response.json({
      activeStoreId: storeId,
      storeProfiles,
      portfolioConflicts,
      opportunities,
      experiments,
      learning: learningData.learning,
      events: learningData.events,
      researchJobs,
      discoveryReport,
      tools: listRegisteredTools(),
      missions,
      agentMemory,
      backtest,
    });
  } catch (err) {
    return routeErrorResponse(err, "Lỗi tải dữ liệu AI R&D");
  }
}

export async function POST(request: Request) {
  try {
    const auth = await authorizeNicheResearch(request, "write");
    const scope = dataScope(auth);
    const body = (await readJsonBody(request)) as Record<string, unknown>;
    const action = typeof body.action === "string" ? body.action : "";

    if (action === "start-mission") {
      const mode = body.mode === "mission" ? "mission" : "autonomous";
      const rawStoreId = typeof body.storeId === "string" && UUID_RE.test(body.storeId) ? body.storeId : null;
      const missionScope = rawStoreId ? "store" : "company";
      const goalPrompt =
        typeof body.goalPrompt === "string" && body.goalPrompt.trim().length >= 3
          ? body.goalPrompt.trim()
          : "Tìm các sản phẩm Evergreen, sự kiện trong 120 ngày tới và phôi mới tiềm năng ngoài danh mục NCE";
      const pw = body.portfolioWeights as Partial<RndPortfolioWeights> | undefined;
      const weights: RndPortfolioWeights = {
        h1: typeof pw?.h1 === "number" ? pw.h1 : 60,
        h2: typeof pw?.h2 === "number" ? pw.h2 : 25,
        h3: typeof pw?.h3 === "number" ? pw.h3 : 15,
      };
      const allowedTools = Array.isArray(body.allowedTools)
        ? body.allowedTools.filter((x): x is string => typeof x === "string")
        : undefined;
      const result = await runAutonomousMission(scope.teamId, {
        mode,
        scope: missionScope,
        storeId: rawStoreId,
        goalPrompt,
        horizonDays: typeof body.horizonDays === "number" ? body.horizonDays : 120,
        budgetToolCalls: typeof body.budgetToolCalls === "number" ? body.budgetToolCalls : 12,
        portfolioWeights: weights,
        allowedTools,
        createdByName: auth.email ?? "R&D Manager",
      });
      return Response.json(result);
    }

    if (action === "run") {
      const rawStoreId = typeof body.storeId === "string" && UUID_RE.test(body.storeId) ? body.storeId : null;
      const storeProfile = rawStoreId
        ? (await listStoreProfiles(scope.teamId, false)).find((p) => p.storeId === rawStoreId) ?? null
        : null;
      const pw = body.portfolioWeights as Partial<RndPortfolioWeights> | undefined;
      const weights: RndPortfolioWeights = {
        h1: typeof pw?.h1 === "number" ? pw.h1 : 60,
        h2: typeof pw?.h2 === "number" ? pw.h2 : 25,
        h3: typeof pw?.h3 === "number" ? pw.h3 : 15,
      };
      const result = await runRndAnalysis(scope.teamId, weights, storeProfile);
      const [learningData, researchJobs] = await Promise.all([
        getRndLearningStats(scope.teamId, rawStoreId),
        listResearchJobs(scope.teamId),
      ]);
      return Response.json({
        created: result.created,
        expiredSkipped: result.expiredSkipped,
        queuedJobs: result.queuedJobs,
        autoResearched: result.autoResearched,
        discoveryReport: result.discoveryReport,
        opportunities: result.opportunities,
        learning: learningData.learning,
        events: learningData.events,
        researchJobs,
      });
    }

    if (action === "refresh-store-dna") {
      const storeId = typeof body.storeId === "string" ? body.storeId : "";
      if (!UUID_RE.test(storeId)) throw new ApiError("storeId không hợp lệ", 400);
      const profile = await refreshStoreDna(scope.teamId, storeId);
      return Response.json({ profile });
    }

    if (action === "update-store-dna") {
      const storeId = typeof body.storeId === "string" ? body.storeId : "";
      if (!UUID_RE.test(storeId)) throw new ApiError("storeId không hợp lệ", 400);
      const patch = (body.strategicDna ?? {}) as Partial<RndStoreStrategicDna>;
      const profile = await updateStoreStrategicDna(scope.teamId, storeId, patch);
      return Response.json({ profile });
    }

    if (action === "assign-store") {
      const opportunityId = typeof body.opportunityId === "string" ? body.opportunityId : "";
      const storeId = typeof body.storeId === "string" ? body.storeId : "";
      if (!UUID_RE.test(opportunityId) || !UUID_RE.test(storeId)) {
        throw new ApiError("opportunityId hoặc storeId không hợp lệ", 400);
      }
      const strategyAngle = typeof body.strategyAngle === "string" ? body.strategyAngle.trim() : undefined;
      await assignOpportunityToStore(scope.teamId, opportunityId, storeId, auth.email ?? "Manager", strategyAngle);
      return Response.json({ ok: true });
    }

    if (action === "generate-image") {
      const id = typeof body.id === "string" ? body.id : "";
      if (!UUID_RE.test(id)) throw new ApiError("id không hợp lệ", 400);
      const concept = await generateConceptImageForId(scope.teamId, id);
      return Response.json({ concept });
    }

    if (action === "mission") {
      const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
      if (prompt.length < 3) throw new ApiError("Vui lòng nhập yêu cầu nghiên cứu (>= 3 ký tự)", 400);
      const rawStoreId = typeof body.storeId === "string" && UUID_RE.test(body.storeId) ? body.storeId : null;
      const storeProfile = rawStoreId
        ? (await listStoreProfiles(scope.teamId, false)).find((p) => p.storeId === rawStoreId) ?? null
        : null;
      const { concept, job } = await createOnDemandMission(scope.teamId, prompt, storeProfile);
      return Response.json({ concept, job });
    }

    if (action === "verify-concept") {
      const conceptId = typeof body.conceptId === "string" ? body.conceptId : "";
      if (!UUID_RE.test(conceptId)) throw new ApiError("conceptId không hợp lệ", 400);
      const res = await verifyConceptById(scope.teamId, conceptId);
      return Response.json(res);
    }

    if (action === "run-job") {
      const jobId = typeof body.jobId === "string" ? body.jobId : "";
      if (!UUID_RE.test(jobId)) throw new ApiError("jobId không hợp lệ", 400);
      const res = await runResearchJob(scope.teamId, jobId);
      return Response.json(res);
    }

    if (action === "approve-research") {
      const id = typeof body.id === "string" ? body.id : "";
      if (!UUID_RE.test(id)) throw new ApiError("id không hợp lệ", 400);
      try {
        const experiment = await approveResearchForNewProduct(
          scope.teamId,
          id,
          auth.email ?? "User",
          auth.userId
        );
        return Response.json({ experiment });
      } catch (e: any) {
        throw new ApiError(e?.message ?? "Không thể duyệt nghiên cứu phôi mới", 400);
      }
    }

    if (action === "approve") {
      const id = typeof body.id === "string" ? body.id : "";
      if (!UUID_RE.test(id)) throw new ApiError("id không hợp lệ", 400);
      try {
        const experiment = await approveRndOpportunity(
          scope.teamId,
          id,
          auth.email ?? "User",
          auth.userId
        );
        return Response.json({ experiment });
      } catch (e: any) {
        throw new ApiError(e?.message ?? "Không thể duyệt concept này", 400);
      }
    }

    if (action === "reject") {
      const id = typeof body.id === "string" ? body.id : "";
      if (!UUID_RE.test(id)) throw new ApiError("id không hợp lệ", 400);
      const reason = typeof body.reason === "string" ? body.reason.trim() : "Không phù hợp";
      await rejectRndOpportunity(scope.teamId, id, auth.email ?? "User", reason, auth.userId);
      return Response.json({ ok: true });
    }

    if (action === "update-experiment") {
      const id = typeof body.id === "string" ? body.id : "";
      if (!UUID_RE.test(id)) throw new ApiError("id không hợp lệ", 400);
      const experiment = await updateRndExperiment(scope.teamId, id, {
        sku: typeof body.sku === "string" ? body.sku : undefined,
        asin: typeof body.asin === "string" ? body.asin : undefined,
        outcomeStatus: typeof body.outcomeStatus === "string" ? (body.outcomeStatus as RndExperimentOutcomeStatus) : undefined,
        outcomeReason: typeof body.outcomeReason === "string" ? body.outcomeReason : undefined,
        actualOrders: typeof body.actualOrders === "number" ? body.actualOrders : undefined,
        actualRevenue: typeof body.actualRevenue === "number" ? body.actualRevenue : undefined,
        actualProfit: typeof body.actualProfit === "number" ? body.actualProfit : undefined,
        actualMargin: typeof body.actualMargin === "number" ? body.actualMargin : undefined,
        actualRefundRate: typeof body.actualRefundRate === "number" ? body.actualRefundRate : undefined,
        launchedAt: typeof body.launchedAt === "string" ? body.launchedAt : undefined,
      });
      return Response.json({ experiment });
    }

    throw new ApiError("action không hợp lệ", 400);
  } catch (err) {
    return routeErrorResponse(err, "Lỗi xử lý AI R&D");
  }
}
