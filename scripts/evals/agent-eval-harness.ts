// Khung chạy + chấm dùng chung cho các agent số liệu trên lõi (business-analyst-eval.ts, ppc-eval.ts).
// Chỉ chạy trên DB local. Tài khoản giả, xóa lượt chạy của chính nó khi xong.
import { randomUUID } from "node:crypto";
import { extractNumbers } from "@/lib/agent-core/grounding";
import type { ChatTurn } from "@/lib/agent-core/types";
import { getAgentModule, type AnyAgentModule } from "@/lib/agents/registry";
import { executeAgentTurn } from "@/lib/agents/run";
import type { RequestActor } from "@/lib/auth";
import { getDatabaseClient } from "@/lib/db";
import type { PpcStoreAccessStore } from "@/lib/ppc/store-user-access";

// Mỗi tiến trình một tài khoản giả: chạy nhiều nhóm câu song song không xóa nhầm lượt của nhau.
const ACTOR_ID = `eval-agent-bot-${randomUUID().slice(0, 8)}`;
export const EVAL_STORES = ["BOZSPACER", "LIMIMA", "MALFIRST", "HSOSTORE"];
const CONCURRENCY = Number(process.env.EVAL_CONCURRENCY) || 6;

export interface Case {
  id: string;
  q: string;
  /** Phải gọi ít nhất 1 trong các tool này; [] = không được gọi tool đọc số. */
  tools?: string[];
  /** Mỗi số phải xuất hiện (đã làm tròn) trong câu trả lời. */
  numbers?: number[];
  must?: RegExp;
  mustNot?: RegExp;
  history?: ChatTurn[];
  /** Mỗi nhóm phải gọi ít nhất 1 tool (câu nhiều mảng). */
  allTools?: string[][];
  /** Không được gọi các tool này. Câu một mảng mặc định không được giao cho agent Kế toán (chậm, tốn). */
  notTools?: string[];
  /** Người hỏi không có quyền kế toán. */
  noAccounting?: boolean;
}

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
function grade(c: Case, answer: string, toolsUsed: string[]) {
  const problems: string[] = [];
  if (c.tools?.length && !c.tools.some((t) => toolsUsed.includes(t))) problems.push(`sai tool (${toolsUsed.join(", ") || "không gọi"})`);
  for (const group of c.allTools ?? []) if (!group.some((t) => toolsUsed.includes(t))) problems.push(`thiếu tool ${group.join("/")}`);
  const banned = c.notTools ?? [];
  for (const t of banned) if (toolsUsed.includes(t)) problems.push(`không nên gọi ${t}`);
  const found = extractNumbers(answer);
  for (const n of c.numbers ?? []) {
    // "9.681 target" (kiểu Việt) là 9681, giống cách checkGrounding đọc
    const reads = (t: (typeof found)[number]) => (/^\d{1,3}\.\d{3}$/.test(t.raw) ? [t.value, t.value * 1000] : [t.value]);
    if (!found.some((t) => reads(t).some((v) => Math.abs(v - Math.abs(n)) <= t.tolerance + 0.051))) problems.push(`thiếu số ${n.toFixed(1)}`);
  }
  if (c.must && !c.must.test(answer)) problems.push(`thiếu ${c.must}`);
  if (c.mustNot?.test(answer)) problems.push(`có nội dung cấm ${c.mustNot}`);
  return problems;
}

export interface EvalScopeInput { allowedStores: PpcStoreAccessStore[]; actorId: string; sessionId: string; requester: RequestActor; testCase: Case }

export async function runAgentEval(options: { agent: string; envPrefix: string; buildCases: () => Promise<Case[]>; createScope: (input: EvalScopeInput) => unknown }) {
  const host = new URL(process.env.DATABASE_URL || "").hostname;
  if (!["localhost", "127.0.0.1"].includes(host)) throw new Error("Bộ chấm chỉ chạy trên DB local.");
  if (arg("model")) process.env[`${options.envPrefix}_MODEL`] = arg("model");
  if (arg("mode")) process.env[`${options.envPrefix}_GROUNDING`] = arg("mode");
  const sql = await getDatabaseClient();
  const allowedStores = (await sql<Array<{ id: string; name: string }>>`SELECT id, name FROM ppc_stores ORDER BY name`).filter((s) => EVAL_STORES.includes(s.name.toUpperCase()));
  const base = getAgentModule(options.agent)!;
  const only = arg("only");
  const cases = (await options.buildCases()).filter((c) => !only || only.split(",").some((part) => c.id.includes(part)));
  const actor: RequestActor = { teamId: "default", userId: ACTOR_ID, displayName: "Eval", role: "admin", ruleProfile: "", allowedFeatures: ["ppc", "accounting"] };
  const total = { pass: 0, tokens: 0, childTokens: 0, checked: 0, ungrounded: 0 };
  const lines = new Map<string, string>();

  const runOne = async (c: Case) => {
    const sessionId = `eval-${randomUUID()}`;
    const requester = c.noAccounting ? { ...actor, allowedFeatures: ["ppc"] } : actor;
    const agentModule: AnyAgentModule = {
      ...base,
      async createScope() {
        return options.createScope({ allowedStores, actorId: ACTOR_ID, sessionId, requester, testCase: c });
      },
    };
    const started = Date.now();
    const trace: string[] = [];
    try {
      const r = await executeAgentTurn({
        agentModule, actor: requester, message: c.q, sessionId, channel: "eval", history: c.history ?? [], signal: AbortSignal.timeout(110_000),
        emit: (e) => {
          if (e.type === "tool") trace.push(`${((Date.now() - started) / 1000).toFixed(0)}s ${e.label}`);
        },
      });
      const problems = grade(c, r.answer, r.toolsUsed);
      const g = r.checks?.grounding;
      total.tokens += r.usage.promptTokens + r.usage.completionTokens;
      total.checked += g?.checked ?? 0;
      total.ungrounded += g?.ungrounded.length ?? 0;
      if (!problems.length) total.pass++;
      const children = await sql<Array<{ agent: string; status: string; error: string | null; latency_ms: number | null; tokens: number; steps: Array<{ tool: string }> | null; checks: unknown }>>`
        SELECT agent, status, error, latency_ms, steps, checks,
          (COALESCE((usage->>'promptTokens')::int, 0) + COALESCE((usage->>'completionTokens')::int, 0))::int AS tokens
        FROM agent_runs WHERE parent_run_id = ${r.runId} ORDER BY created_at`;
      total.childTokens += children.reduce((sum, child) => sum + child.tokens, 0);
      const flat = r.answer.replace(/\s+/g, " ");
      lines.set(c.id, [
        `${problems.length ? "✗" : "✓"} ${c.id.padEnd(22)} ${((Date.now() - started) / 1000).toFixed(1)}s ${r.usage.promptTokens + r.usage.completionTokens}tk [${r.toolsUsed.join(",")}]`,
        ...children.map((k) => `    ↳ ${k.agent} ${k.status} ${((k.latency_ms ?? 0) / 1000).toFixed(1)}s ${k.tokens}tk [${(k.steps ?? []).map((s) => s.tool).join(",")}] ${k.error ?? JSON.stringify(k.checks)?.slice(0, 200)}`),
        ...(problems.length ? [`    ${problems.join(" | ")}`] : []),
        ...(g?.ungrounded.length ? [`    số không khớp nguồn: ${g.ungrounded.join(", ")}${g.redacted ? " (đã bỏ)" : ""}`] : g?.retried ? ["    đã làm lại 1 lần"] : []),
        ...(problems.length || g?.ungrounded.length || process.argv.includes("--verbose") ? [`    → ${flat.slice(0, 420)}`] : []),
      ].join("\n"));
    } catch (error) {
      lines.set(c.id, `✗ ${c.id} LỖI ${error instanceof Error ? error.message : error} · ${trace.join(" → ")}`);
    }
  };
  try {
    const queue = [...cases];
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      while (queue.length) await runOne(queue.shift()!);
    }));
    for (const c of cases) console.log(lines.get(c.id));
    console.log(`\nĐạt ${total.pass}/${cases.length} · ${Math.round(total.tokens / Math.max(1, cases.length))} token/câu (agent con ${Math.round(total.childTokens / Math.max(1, cases.length))}) · số không khớp nguồn ${total.ungrounded}/${total.checked}`);
    if (total.pass < Math.ceil(cases.length * 0.9)) process.exitCode = 1;
  } finally {
    await sql`DELETE FROM agent_runs WHERE actor_id = ${ACTOR_ID}`;
    process.exit(process.exitCode ?? 0);
  }
}
