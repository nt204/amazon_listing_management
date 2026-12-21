// Chạy replay & đánh giá các lượt agent bị đánh giá 👎 (hoặc lỗi) trong bảng agent_runs.
// Cách dùng:
//   npm run agents:eval -- --dry-run
//   npm run agents:eval -- --agent accounting-reconciliation --limit 5
//   npm run agents:eval -- --include-errors --promote-notes
import { randomUUID } from "node:crypto";
import { createModelClient, resolveModelConfig } from "@/lib/agent-core/model-gateway";
import { saveAgentMemory } from "@/lib/agent-core/memory";
import { extractMemoryScopeKeys } from "@/lib/agent-core/memory-format";
import type { AgentStepLog } from "@/lib/agent-core/types";
import { getAgentModule } from "@/lib/agents/registry";
import { executeAgentTurn } from "@/lib/agents/run";
import type { RequestActor } from "@/lib/auth";
import { getDatabaseClient } from "@/lib/db";

interface EvalRunRow {
  id: string;
  agent: string;
  session_id: string;
  team_id: string;
  actor_id: string;
  channel: string;
  user_message: string | null;
  input: string;
  context: unknown;
  answer: string | null;
  status: string;
  error: string | null;
  steps: AgentStepLog[] | null;
  feedback: number | null;
  feedback_note: string | null;
  created_at: Date;
}

function parseArgs(argv: string[]) {
  const args = {
    agent: undefined as string | undefined,
    limit: 10,
    includeErrors: false,
    dryRun: false,
    noJudge: false,
    promoteNotes: false,
    model: undefined as string | undefined,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--agent" && argv[i + 1]) args.agent = argv[++i];
    else if (a === "--limit" && argv[i + 1]) args.limit = Math.max(1, Number(argv[++i]) || 10);
    else if (a === "--model" && argv[i + 1]) args.model = argv[++i];
    else if (a === "--include-errors") args.includeErrors = true;
    else if (a === "--dry-run") args.dryRun = true;
    else if (a === "--no-judge") args.noJudge = true;
    else if (a === "--promote-notes") args.promoteNotes = true;
  }
  return args;
}

function cleanUserQuestion(row: EvalRunRow): string {
  if (row.user_message?.trim()) return row.user_message.trim();
  return row.input.replace(/^\[BỐI CẢNH[^\]]*\][\s\S]*?\[\/BỐI CẢNH\]\s*/m, "").trim();
}

async function judgeAnswer(options: {
  question: string;
  oldAnswer: string | null;
  feedbackNote: string;
  newAnswer: string;
}): Promise<{ pass: boolean; reason: string }> {
  const cfg = resolveModelConfig("AGENT_EVAL", {
    model: "gemini-3.5-flash-lite",
    fallbackModel: "gpt-5.4-mini",
  });
  const client = createModelClient(cfg);
  const res = await client.complete({
    temperature: 0,
    messages: [
      {
        role: "system",
        content:
          "Bạn là bộ chấm điểm tự động cho AI Agent. Hãy kiểm tra xem câu trả lời MỚI đã khắc phục được vấn đề nêu trong phản hồi của người dùng hay chưa. Trả về đúng 1 dòng JSON: {\"pass\": true/false, \"reason\": \"lý do ngắn gọn <= 25 từ\"}.",
      },
      {
        role: "user",
        content: `Câu hỏi: ${options.question}\n\nCâu trả lời CŨ (bị chê): ${options.oldAnswer ?? "(trống)"}\n\nPhản hồi của người dùng (feedback_note): ${options.feedbackNote}\n\nCâu trả lời MỚI: ${options.newAnswer}`,
      },
    ],
  });
  try {
    const match = res.content.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(match ? match[0] : res.content) as { pass?: unknown; reason?: unknown };
    return { pass: Boolean(parsed.pass), reason: String(parsed.reason ?? "") };
  } catch {
    return { pass: false, reason: `Không parse được kết quả chấm: ${res.content.slice(0, 80)}` };
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const sql = await getDatabaseClient();
  const evalSessions: string[] = [];

  try {
    const rows = await sql<EvalRunRow[]>`
      SELECT id, agent, session_id, team_id, actor_id, channel, user_message, input, context, answer, status, error, steps, feedback, feedback_note, created_at
      FROM agent_runs
      WHERE (${opts.includeErrors} = TRUE AND (feedback = -1 OR status = 'error') OR (${opts.includeErrors} = FALSE AND feedback = -1))
        AND channel <> 'eval'
        ${opts.agent ? sql`AND agent = ${opts.agent}` : sql``}
      ORDER BY created_at DESC
      LIMIT ${opts.limit}
    `;

    if (!rows.length) {
      const [counts] = await sql<{ total: number; neg: number; err: number }[]>`
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE feedback = -1)::int AS neg,
          COUNT(*) FILTER (WHERE status = 'error')::int AS err
        FROM agent_runs
        WHERE channel <> 'eval'
      `;
      console.log(
        `Không có ca nào cần eval (${opts.agent ? `agent=${opts.agent}, ` : ""}tổng runs=${counts?.total ?? 0}, feedback=-1=${counts?.neg ?? 0}, error=${counts?.err ?? 0}).`,
      );
      return;
    }

    console.log(`Tìm thấy ${rows.length} ca cần kiểm tra${opts.dryRun ? " (dry-run)" : ""}:\n`);

    if (opts.promoteNotes) {
      let promoted = 0;
      for (const row of rows) {
        const note = row.feedback_note?.trim();
        if (row.feedback !== -1 || !note) continue;
        const scopeKeys = extractMemoryScopeKeys({ userId: row.actor_id }, row.context);
        const preferredScope = scopeKeys.find((k) => k.startsWith("screen:") || k.startsWith("store:")) ?? "";
        await saveAgentMemory({
          teamId: row.team_id,
          agent: row.agent,
          scopeKey: preferredScope,
          content: note,
          sourceRunId: row.id,
          createdBy: "agents-eval",
        });
        promoted += 1;
      }
      console.log(`Đã lưu ${promoted} feedback_note vào agent_memories.\n`);
    }

    let passed = 0;
    let failed = 0;
    let skipped = 0;

    for (const [idx, row] of rows.entries()) {
      const question = cleanUserQuestion(row);
      const oldTools = [...new Set((row.steps ?? []).map((s) => s.tool))];
      console.log(
        `[${idx + 1}/${rows.length}] ${row.agent} | run=${row.id} | ${row.created_at.toISOString().slice(0, 10)} | status=${row.status}${row.feedback === -1 ? " | 👎" : ""}`,
      );
      console.log(`  Hỏi: ${question.slice(0, 180)}`);
      if (row.feedback_note) console.log(`  Góp ý: ${row.feedback_note}`);
      if (row.error) console.log(`  Lỗi cũ: ${row.error.slice(0, 160)}`);
      console.log(`  Tool cũ: ${oldTools.join(", ") || "(không)"}`);

      if (opts.dryRun) {
        console.log("");
        continue;
      }

      const agentModule = getAgentModule(row.agent);
      if (!agentModule) {
        console.log(`  SKIP: Chưa đăng ký agent "${row.agent}" trong registry.\n`);
        skipped += 1;
        continue;
      }

      if (opts.model) {
        process.env[`${agentModule.definition.envPrefix}_MODEL`] = opts.model;
      }

      const actor: RequestActor = {
        teamId: row.team_id,
        userId: row.actor_id,
        displayName: "Eval Replay",
        role: "admin",
        ruleProfile: "",
        allowedFeatures: ["listing", "mockups", "sellersprite", "niche", "ppc", "accounting"],
      };

      const sessionId = `eval-${randomUUID()}`;
      evalSessions.push(sessionId);
      const started = Date.now();

      try {
        const res = await executeAgentTurn({
          agentModule,
          actor,
          message: question,
          sessionId,
          context: row.context ?? undefined,
          channel: "eval",
          emit: () => undefined,
        });
        const ms = Date.now() - started;
        console.log(`  Tool mới (${ms}ms): ${res.toolsUsed.join(", ") || "(không)"}`);
        console.log(`  Trả lời mới: ${res.answer.replace(/\s+/g, " ").slice(0, 220)}`);

        let ok = Boolean(res.answer.trim());
        let reason = "";
        if (ok && row.feedback_note && !opts.noJudge) {
          const verdict = await judgeAnswer({
            question,
            oldAnswer: row.answer,
            feedbackNote: row.feedback_note,
            newAnswer: res.answer,
          });
          ok = verdict.pass;
          reason = verdict.reason;
        }
        if (ok) {
          passed += 1;
          console.log(`  -> PASS${reason ? `: ${reason}` : ""}\n`);
        } else {
          failed += 1;
          console.log(`  -> FAIL${reason ? `: ${reason}` : ""}\n`);
        }
      } catch (err) {
        failed += 1;
        console.log(`  -> FAIL (exception): ${err instanceof Error ? err.message : String(err)}\n`);
      }
    }

    if (!opts.dryRun) {
      console.log(`Tổng kết: ${passed} PASS, ${failed} FAIL, ${skipped} SKIP`);
      if (failed > 0) process.exitCode = 1;
    }
  } finally {
    if (evalSessions.length) {
      await sql`DELETE FROM agent_runs WHERE session_id = ANY(${evalSessions})`.catch(() => undefined);
    }
    await sql.end();
    process.exit(process.exitCode ?? 0);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
