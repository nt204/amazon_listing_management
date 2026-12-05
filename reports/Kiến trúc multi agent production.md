# Giữ một CEO, khoá chặt từng con số

Kiến trúc production tốt nhất cuối 2026 cho hệ hỏi đáp dữ liệu nội bộ kiểu này **không phải swarm, cũng không phải "nhiều agent nói chuyện với nhau"**. Nó gồm bốn tầng. Tầng một là một router bằng code đặt ở cửa vào. Tầng hai là một CEO orchestrator gọi Accounting, PPC và R&D **như tool (agents-as-tools)**, tự giữ hội thoại và câu trả lời cuối. Tầng ba là các agent chuyên môn chạy trong context riêng, nhận một brief có kiểu và trả về kết quả có cấu trúc. Tầng bốn là một lớp kiểm chứng tất định: mọi con số trong câu trả lời phải truy được về một tool output. Các nguồn mạnh nhất (Anthropic, Cognition 2026, OpenAI Agents SDK, LangChain benchmark, bài báo scaling của Google/MIT) thống nhất ở điểm này. Hệ đọc nhiều, ghi ít, chia theo miền dữ liệu là đúng trường hợp mà orchestrator tập trung có lợi. Orchestrator tập trung còn giữ mức khuếch đại lỗi ở khoảng **4,4× so với 17,2×** của các agent song song độc lập. Về độ đúng, đòn bẩy lớn nhất không nằm ở model mà ở **semantic layer / metric registry**: thêm định nghĩa metric tường minh cho model tăng độ chính xác **17–23 điểm** trong một benchmark độc lập, và model khác nhau trong cùng điều kiện gần như ngang nhau. Về độ ngắn gọn, Opus 5 mặc định viết dài hơn và tham số effort không rút ngắn câu trả lời, nên phải dùng hợp đồng đầu ra theo loại câu hỏi, có ví dụ mẫu và kiểm tra độ dài bằng code. Lõi `lib/agent-core` hiện có đã đúng hướng. Nên giữ lõi đó, thêm primitive `agentAsTool()`, mở rộng registry sang PPC/R&D, nâng `verifyAnswer` thành bộ đối chiếu từng con số, rồi mới nối Lark/Telegram, sau khi đã vá lỗ hổng liên kết tài khoản Lark.

## Agents-as-tools thắng swarm vì hệ đọc nhiều, ghi một luồng

Các nguồn chính đều xếp mặc định theo cùng thứ tự. Đầu tiên là một agent với tool, hoặc một router bằng code. Chỉ khi công việc tách sạch theo miền, đọc được song song hoặc tràn một context window thì mới dùng orchestrator. Anthropic khuyên "tìm giải pháp đơn giản nhất, chỉ tăng độ phức tạp khi cần" và cảnh báo framework "che khuất prompt và response" ([Anthropic, Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)). Hệ research đa agent của họ (lead Opus giao việc cho các subagent Sonnet chạy song song) vượt agent đơn **90,2%** trên eval nội bộ. Hệ đó hợp với truy vấn đọc rộng và song song, không hợp với việc có nhiều phụ thuộc chéo ([Anthropic, multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)). Cognition, nơi từng viết "Don't Build Multi-Agents", năm 2026 chỉnh lại quan điểm: cái chạy được là **"single-writer, multi-contributor"**. Subagent chỉ đọc là trường hợp "established" nhất, và vòng generator→verifier với reviewer có context sạch cũng hiệu quả. Còn swarm nhiều agent cùng ghi thì "mostly a distraction" ([Cognition 2026](https://cognition.com/blog/multi-agents-working)).

Giữa hai cách cắm specialist, **agents-as-tools hợp với hệ này hơn handoff**. Tài liệu OpenAI Agents SDK nói rõ nên chọn manager khi "một agent nên sở hữu câu trả lời cuối, gộp output của nhiều specialist, hoặc áp guardrail chung ở một chỗ". Handoff hợp khi specialist cần nói chuyện trực tiếp với người dùng ([OpenAI Agents JS](https://openai.github.io/openai-agents-js/guides/multi-agent/)). Trên Lark/Telegram, người dùng cần một giọng trả lời duy nhất. Câu hỏi chiến lược cần ghép miền, ví dụ "ACoS tăng nhưng biên lợi nhuận kế toán vẫn ổn". Quyền read/propose/execute cũng nên kiểm ở một chỗ. Bài báo "Towards a Science of Scaling Agent Systems" (180 cấu hình) thấy agent song song độc lập khuếch đại lỗi khoảng **17,2×**, còn hệ tập trung chỉ khoảng **4,4×**, vì orchestrator đóng vai "validation bottleneck" ([arXiv 2512.08296](https://arxiv.org/abs/2512.08296)). Điều kiện là orchestrator phải thực sự kiểm chứng. Benchmark của LangChain chỉ ra điểm yếu của supervisor là **"telephone game"**: supervisor diễn đạt lại output của sub-agent nên làm sai lệch. Hai cách sửa là bỏ message routing khỏi context của sub-agent và dùng tool `forward_message` để chuyển nguyên văn. Hai cách này cộng lại cải thiện gần 50% ([LangChain](https://www.langchain.com/blog/benchmarking-multi-agent-architectures)). Với số liệu kế toán, điều này có nghĩa là **CEO không được viết lại con số**. CEO chỉ trình bày các `key_figures` mà agent miền trả về.

Chi phí là lý do phải có router. Agent tốn khoảng **4×** token so với chat, multi-agent khoảng **15×**. Khi chưa có quy tắc co giãn effort, lead agent từng sinh 50 subagent cho câu hỏi đơn giản ([Anthropic, multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)). Orchestration bằng code (phân loại bằng structured output rồi chọn agent, `Promise.all` cho các nhánh độc lập) "dễ đoán hơn về tốc độ, chi phí và hiệu năng" ([OpenAI Agents JS](https://openai.github.io/openai-agents-js/guides/multi-agent/)). Opus 5 cũng "delegate dễ hơn các model trước", nên cần chặn cả trong prompt lẫn trong code ([Prompting Claude Opus 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)).

Kiến trúc đề xuất cho hệ thống:

| Tầng | Thành phần | Quy tắc |
|---|---|---|
| Cửa vào | Lark / Telegram / web → `channel-adapter` → định danh người dùng (sau khi vá lỗi liên kết Lark) | Quyền và phạm vi store lấy từ tài khoản đã xác thực, không lấy từ nội dung tin nhắn |
| Router (code + model rẻ, structured output) | `single-domain-simple`, `single-domain-deep`, `cross-domain`, `action-request`, `chit-chat`, `how-to` | Câu đơn miền đi thẳng tới agent miền, không qua CEO, nên không chịu hệ số 15×. Câu `how-to` đi tới các guide agent hiện có (`lib/agents/*-guide`) |
| CEO orchestrator | Tool `ask_accounting`, `ask_ppc`, `ask_rnd` + vài tool đọc nhẹ | Giữ hội thoại, bộ nhớ, câu trả lời cuối. Tối đa 3 nhánh song song, độ sâu 1 (specialist không được gọi specialist khác), có ngân sách token/USD mỗi run |
| Agent miền | Context riêng, brief có kiểu vào, kết quả có kiểu ra (~300–1.500 token) | Mặc định read/propose. Bảng lớn lưu vào run log rồi trả `data_ref` |
| Kiểm chứng | Đối chiếu số tất định, chặn nếu sai (fail-closed); verifier context sạch (tuỳ chọn) cho đề xuất chiến lược | Số nào không khớp tool output thì chặn và sinh lại, hoặc gắn nhãn "chưa kiểm chứng" |
| Execute | propose → validator TS → người duyệt → áp dụng | Mỗi lúc chỉ một luồng ghi, không bao giờ ghi song song |

Về framework, mọi lựa chọn TypeScript lớn đều đã quy về cùng một primitive: subagent là một agent bọc thành tool. Mastra có supervisor agents và đã deprecate `.network()`. Vercel AI SDK có `ToolLoopAgent` với `toModelOutput` để giới hạn phần parent nhìn thấy. OpenAI SDK có `asTool()` ([Mastra](https://mastra.ai/docs/agents/supervisor-agents.md), [AI SDK subagents](https://ai-sdk.dev/docs/agents/subagents)). Lõi hiện có đã có quyền theo mức, DB guard và run log, nên **dùng framework sẽ trùng lớp bảo mật và log**. Nên giữ lõi riêng và mượn thiết kế: `toModelOutput` (UI nhận output đầy đủ, CEO chỉ nhận tóm tắt), hook duyệt delegation, chuyển `abortSignal` xuống agent con. Lưu ý: chi tiết API của Mastra/AI SDK lấy từ docs mirror và tóm tắt tìm kiếm, cần kiểm lại theo phiên bản thực tế trước khi mượn.

## Prompt ở "đúng độ cao", brief có kiểu, skill nạp theo nhu cầu

Theo Anthropic, prompt tốt nằm giữa hai kiểu hỏng: if-else cứng nhắc và hướng dẫn mơ hồ. Nên viết heuristic kèm lý do, chia section, dùng vài ví dụ chuẩn thay cho danh sách edge case, và chỉ thêm chỉ dẫn khi eval cho thấy lỗi ([Anthropic, context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)). Với thế hệ Opus 5, rủi ro chính đã đảo chiều. Model ít khi bỏ sót tool. Nó **gọi tool quá tay, tự kiểm lại quá mức và viết dài**. Chữ in hoa kiểu "CRITICAL: You MUST" gây overtrigger. Các câu "double-check your answer" hay "use a subagent to verify" làm model kiểm chứng thừa, nên Anthropic khuyên xoá chúng ([Claude prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices), [Prompting Claude Opus 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)). Hệ quả thực tế: việc kiểm chứng số nên nằm trong code (`verifyAnswer`), không nằm trong lời dặn ở prompt. OpenAI cũng nhận xét chỉ dẫn mâu thuẫn "gây hại cho GPT-5 hơn các model khác" ([OpenAI GPT-5 guide](https://developers.openai.com/cookbook/examples/gpt-5/gpt-5_prompting_guide)). Đây là lý do nên rà prompt accounting hiện tại tìm các quy tắc chồng chéo.

**Mẫu A — System prompt CEO (rút gọn):**

```
<role>Bạn là trợ lý vận hành của {Company}, người bán trên Amazon. Trả lời câu hỏi của nhân viên
và giao việc cho 3 agent chuyên môn. Trả lời bằng tiếng Việt.</role>
<context>Hôm nay: {date}. Người hỏi: {tên, vai trò, các store được xem}. Tiền tệ: USD (VND cho lương).</context>
<how_to_work>
- Tự trả lời nếu một tool đọc nhanh là đủ. Chỉ giao cho specialist khi cần dữ liệu/tool của nó:
  accounting (P&L, settlement, đối soát, KPI), ppc (campaign, bid, search term, ACoS/TACoS),
  rnd (ngách, ASIN đối thủ, xu hướng).
- Một specialist làm được thì dùng một. Chạy song song chỉ khi các phần độc lập.
  Không giao việc để kiểm tra lại câu trả lời của specialist.
- Mọi con số bạn nêu phải đến từ kết quả tool/specialist trong lượt này. Thiếu thì nói thiếu gì,
  không ước lượng, vì nhân viên ra quyết định dựa trên các con số này.
- Khi người dùng phản bác một con số: chạy lại hoặc soát query (định nghĩa, bộ lọc, kỳ) rồi mới trả lời.
  Chỉ đổi số khi có bằng chứng mới hoặc tìm ra lỗi, và nói rõ lỗi nào.
- Hành động đổi tiền/campaign thật: trình kế hoạch và chờ xác nhận.
</how_to_work>
<output>Câu đầu tiên là câu trả lời. Sau đó chỉ các số liệu quyết định (bảng nhỏ nếu so sánh).
Kết thúc bằng một dòng "Giả định: kỳ…, store…, định nghĩa…". Không nhắc lại câu hỏi, không cảnh báo chung chung.
{2–3 ví dụ câu trả lời mẫu theo loại câu hỏi}</output>
<tone_preference>Keep outputs reasonably concise.</tone_preference>
```

Brief giao việc là chỗ hệ multi-agent hay hỏng nhất. Theo Anthropic, mỗi subagent cần **"objective, output format, guidance on tools and sources, clear task boundaries"**. Thiếu những thứ này thì agent làm trùng việc hoặc bỏ sót. Subagent nên trả về bản tóm tắt cô đọng khoảng **1.000–2.000 token**, còn output lớn thì lưu ngoài và chỉ trả "lightweight references" ([Anthropic, multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system), [context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)). Cognition 2026 nhắc rằng manager ra lệnh quá chi tiết cũng hỏng. Brief nên nói *mục tiêu và phạm vi*, không nói *từng bước*. Cả hai mẫu dưới đây nên được hiện thực bằng zod schema trong `lib/agent-core/types.ts`:

**Mẫu C — Brief (CEO → agent miền)** và **Mẫu D — Kết quả trả về**:

```ts
type Brief = {
  objective: string;                  // 1 câu: quyết định/câu trả lời người dùng cần, và vì sao
  context: { store_ids: number[]; date_from: string; date_to: string; // ngày tuyệt đối
             skus?: string[]; asins?: string[]; campaign_ids?: string[]; user_role: string };
  already_known?: string;             // để agent không làm lại
  scope: { in: string; out?: string }; mode: "read_only" | "propose";
  effort: "quick" | "standard" | "deep"; // ≤5 | ≤15 | sâu
  done_when: string;
};
type DomainResult = {
  status: "done" | "partial" | "blocked";
  answer: string;                     // 1–3 câu
  key_figures: { metric_id: string; value: number; unit: string; period: string;
                 tool_call_id: string }[];   // metric_id lấy từ registry
  proposed_actions?: { action: string; target_id: string; from?: string; to?: string; reason: string }[];
  caveats: string[];                  // tối đa 2, chỉ những gì làm đổi quyết định
  assumptions: string[]; data_ref?: string; needs_from_user?: string;
};
```

Agent Skills là định dạng mở. Mỗi skill là một thư mục `SKILL.md` gồm frontmatter `name` (≤64 ký tự, kebab-case) và `description` (≤1024 ký tự, nói làm gì và khi nào dùng), cộng `references/` và `scripts/` tuỳ chọn. Skill được nạp ba tầng: catalog khoảng 50–100 token mỗi skill, body dưới 5.000 token / 500 dòng khi kích hoạt, resource khi cần ([agentskills.io spec](https://agentskills.io/specification)). Một runtime TS tự viết có thể hỗ trợ skill dễ dàng. Đặt catalog vào system prompt, tạo tool `activate_skill` với `name` là enum để chặn tên bịa, và giữ nội dung skill không bị compaction cắt mất ([agentskills.io integrate](https://agentskills.io/integrate-skills)). Không nên dùng `container.skills` của Claude API cho hệ này, vì sandbox code-execution **không có mạng** nên không chạm được Postgres ([Skill authoring best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)). Hướng dẫn tác giả của Anthropic: chỉ viết điều Claude chưa biết; thao tác mong manh thì để "độ tự do thấp" (chạy đúng script); thao tác tiền bạc thì theo **plan-validate-execute** ([best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)). Repo `anthropics/financial-services` có các agent GL Reconciler và Month-End Closer theo nguyên tắc agent "draft… do not post to ledgers… All outputs require human sign-off" ([GitHub](https://github.com/anthropics/financial-services)). Đây là mẫu tham chiếu tốt cho agent kế toán. Các bộ skill Amazon PPC cộng đồng như `nexscope-ai/amazon-skills` mang màu marketing và tự thừa nhận "skills alone can't access live marketplace data" ([GitHub](https://github.com/nexscope-ai/amazon-skills)). Chỉ nên dùng chúng làm checklist đối chiếu, đúng quy tắc tham khảo mã nguồn mở trước. Không nên nhập nguyên bộ.

**Mẫu E — Bố cục skill:**

```
lib/agents/skills/ppc-bid-optimization/
├── SKILL.md            # ≤500 dòng: workflow mặc định + link
├── references/bid-rules.md, metrics-glossary.md, db-schema.md
├── scripts/propose_bids.ts   # máy tính tất định, model chỉ đọc output
└── evals/cases.json          # ≥3 tình huống có kết quả mong đợi
---
name: ppc-bid-optimization
description: Proposes Sponsored Products bid changes using company ACoS targets and
  attribution-lag rules. Use when asked to raise/lower bids or explain a bid change.
```

Mỗi agent miền chỉ thấy catalog skill của miền mình, còn CEO không có skill miền nào. Tool cũng theo nguyên tắc tương tự: ít tool, mỗi tool một mục đích rõ, tên có namespace (`ppc_get_keyword_performance`), mô tả viết như hướng dẫn nhân viên mới (kể cả "không dùng cho search term, hãy dùng `ppc_get_search_terms`"). Tool nên có `response_format` concise/detailed (một ví dụ giảm từ 206 xuống 72 token) và lỗi trả về phải chỉ ra cách sửa ([Anthropic, Writing tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents)). Các quy tắc an toàn DB production trong AGENTS.md (`WHERE store_id AND snapshot_date`, `LIMIT`, `statement_timeout`) phải nằm trong tầng tool, không trông vào prompt.

## Con số đúng đến từ registry và bộ đối chiếu, không đến từ model

Mọi so sánh có kiểm soát đều cho kết quả cùng chiều. Benchmark độc lập năm 2026 dùng 100 câu hỏi trên Claude Opus 4.7, Sonnet 4.6 và GPT-5.4. Chỉ có schema thì đạt **45,5–50,5%**. Thêm một tài liệu semantic layer markdown 4 KB thì đạt **67,7–68,7%**. Ba model không khác biệt có ý nghĩa thống kê trong cùng điều kiện ([arXiv 2604.25149](https://arxiv.org/abs/2604.25149)). Benchmark của dbt (do vendor thực hiện, mẫu nhỏ) cho ra phát hiện định tính quan trọng nhất: **text-to-SQL "fails silently"** (số trông hợp lý nhưng sai), còn **semantic layer "fails loudly"** (báo lỗi khi câu hỏi ngoài phạm vi). Tăng reasoning effort không cải thiện độ chính xác ([dbt Labs](https://docs.getdbt.com/blog/semantic-layer-vs-text-to-sql-2026)). LinkedIn SQL Bot cho thấy chỉ có schema thì đạt 9%. Lỗi phổ biến nhất là **sai bộ lọc (24%)**, trong khi sai join chỉ 4% ([arXiv 2507.14372](https://arxiv.org/html/2507.14372v1)). Lỗi sai định nghĩa như ACoS so với TACoS, cửa sổ attribution 7 hay 14 ngày, store nào, có trừ refund hay không chính là loại lỗi registry chặn được. Vì vậy **mở rộng `lib/metrics/registry.ts` sang PPC và R&D là việc có bằng chứng mạnh nhất** trong toàn bộ danh sách. Kèm theo đó nên có một tài liệu "conventions & disambiguation" khoảng 4 KB cho mỗi miền. Hệ nội bộ của OpenAI rút ra cùng bài học: "meaning lives in code", tool chồng chéo làm agent rối, prompt quá chi tiết làm kết quả tệ đi, và độ tin cậy "đến từ phần kỹ thuật bao quanh" agent ([OpenAI, in-house data agent](https://openai.com/index/inside-our-in-house-data-agent/)).

`verifyAnswer` hiện chỉ chặn trường hợp "có số nhưng lượt này không gọi tool". Bước tiếp theo là kiểu **Proof-Carrying Numbers**: bộ kiểm tra nằm ở renderer chứ không nằm trong model, đối chiếu từng con số với dữ kiện có cấu trúc theo chính sách tường minh (khớp chính xác, làm tròn, tolerance), và fail-closed, tức số nào không kiểm được thì bị đánh dấu chưa kiểm chứng. PCN có chứng minh hình thức nhưng **chưa có đánh giá thực nghiệm** ([arXiv 2509.06902](https://arxiv.org/abs/2509.06902)). Một nghiên cứu khác ghi nhận model đôi khi đưa ra số hợp lý mà **không gọi tool** ([arXiv 2602.20683](https://arxiv.org/pdf/2602.20683)). Nói cách khác, kế hoạch hiện tại đang đi trước, không đi sau, mặt bằng công bố. Cách hiện thực tốt nhất là không regex trên văn xuôi. Agent trả `key_figures` kèm `tool_call_id`, và câu trả lời được render từ đó, nên việc kiểm chứng chỉ còn là tra cứu. Số dẫn xuất (chênh lệch, tăng trưởng %) phải được tính qua tool hoặc SQL để có mặt trong tool output. Tầng tiếp theo là validate SQL trước khi chạy: `EXPLAIN` cộng allow-list bảng/cột giúp LinkedIn giảm lỗi biên dịch từ **34% xuống 4%**, dù không sửa được lỗi ngữ nghĩa ([arXiv 2507.14372](https://arxiv.org/html/2507.14372v1)). Cuối cùng là sanity check kết quả theo kiểu OpenAI: 0 dòng, NULL dày, ACoS trên 1000%, tổng không khớp registry đều kích hoạt điều tra lại. Critic agent tự phê bình là ưu tiên thấp nhất. Huang et al. (ICLR 2024) cho thấy không có tín hiệu bên ngoài thì model khó tự sửa lập luận và đôi khi còn tệ hơn ([arXiv 2310.01798](https://arxiv.org/abs/2310.01798)). Verifier chỉ có giá trị khi nó chạy lại query.

Hai lỗi cũ là chiều theo khi bị phản bác và Gemini rẻ không ổn định qua nhiều lượt có chung một gốc: câu trả lời không gắn với bằng chứng chạy lại được. SycEval ghi nhận **14,66%** trường hợp model đổi từ đúng sang sai khi bị cãi, với độ dai dẳng 78,5% ([arXiv 2502.08177](https://arxiv.org/html/2502.08177v3)). Kết luận về thời điểm phản bác của nghiên cứu này đã bị một audit 2026 phản bác ([NeurIPS 2026](https://neurips.cc/virtual/2026/161242)). Các cách sửa trong tài liệu chủ yếu nằm ở tầng huấn luyện, nên công ty phải sửa bằng kiến trúc. Khi người dùng cãi một con số, agent **bắt buộc gọi tool** soát lại định nghĩa và bộ lọc. Con số mới vẫn phải qua bộ đối chiếu, nên agent không thể "đồng ý" với một số mà không tool nào sinh ra. Mọi lần "đổi số mà không có tool evidence mới" được log thành chỉ số flip. Về câu hỏi mơ hồ, AbstentionBench cho thấy fine-tuning lập luận làm khả năng từ chối trả lời **giảm 24%** và prompt không bù lại được ([arXiv 2506.09038](https://arxiv.org/abs/2506.09038)). Vì vậy việc từ chối phải mang tính cấu trúc: metric ngoài registry thì nói ngoài phạm vi, tool trả 0 dòng thì không có số, dữ liệu cũ thì cảnh báo. Hệ chỉ hỏi lại khi gặp một danh sách ngắn trigger mơ hồ (store, kỳ/múi giờ, "lợi nhuận" gộp hay ròng, ACoS hay TACoS). Ngoài các trường hợp đó, hệ dùng mặc định và ghi rõ trong dòng "Giả định", giống cách OpenAI làm ([OpenAI](https://openai.com/index/inside-our-in-house-data-agent/)). Bài học từ bộ nhớ dự án ("ghi chú chèn vào lịch sử assistant khiến model bịa số") khớp với tất cả các điểm trên: **không đưa số dẫn xuất vào history, mà luôn query lại**.

## Ngắn gọn phải ép bằng hợp đồng đầu ra và code

Trên Claude, độ dài là vấn đề prompt, không phải tham số. Anthropic nói thẳng rằng Opus 5 trả lời "dài hơn các Opus trước" và effort "điều khiển việc model nghĩ bao nhiêu chứ không phải nói bao nhiêu". Họ đưa câu mẫu "Keep responses focused, brief, and concise. Keep disclaimers and caveats short…", khuyên nhắc lại bằng `<tone_preference>` ở cuối prompt dài, và dặn **mở đầu bằng kết quả**. Ví dụ tích cực hiệu quả hơn lệnh cấm ([Prompting Claude Opus 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)). OpenAI có tham số `verbosity`, còn Claude không có tham số tương đương ([OpenAI Cookbook](https://developers.openai.com/cookbook/examples/gpt-5/gpt-5_new_params_and_tools)). Brevity vì vậy phải được thiết kế từ hợp đồng của agent con. Subagent của Anthropic là "intelligent filters", trả về theo format quy định ([Anthropic, multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)). Nếu Accounting/PPC trả `DomainResult` ngắn, CEO không có văn dài để gộp.

Hợp đồng theo loại câu hỏi do router gắn nhãn (đây là tổng hợp của tôi từ các hướng dẫn trên, chưa phải thực hành có tên của vendor nào):

| Loại câu hỏi | Khuôn | Ngân sách |
|---|---|---|
| Tra số / KPI | 1 dòng: số + kỳ + so sánh; tối đa 3 gạch nguyên nhân; dòng Giả định | ~80 từ |
| "Vì sao X thay đổi?" | Kết luận; 2–3 nguyên nhân có số; 1 hành động gợi ý | ~150 từ |
| Đề xuất chiến lược | Khuyến nghị; lý do chính; rủi ro; điều gì sẽ làm đổi khuyến nghị | ~200 từ |
| Mơ hồ | Một câu hỏi lại, kèm quick-reply | 1 câu |

Ngân sách phải được kiểm bằng code. `agent_runs` đã log `output_tokens`, nên chỉ cần gắn `intent` và đánh dấu các câu vượt p90 của ngân sách để review. Trên Lark/Telegram, phần chi tiết nằm sau nút "Chi tiết" hoặc link tới `data_ref` trên web. Anthropic cũng dặn chỉ đính chính khi lỗi làm đổi quyết định, và đính chính ngắn ([Prompting Claude Opus 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)). Chỉ dẫn này chặn luôn kiểu trả lời "xin lỗi, tôi đã nhầm…" dài dòng.

## Eval từ log thật, tự cải tiến chỉ qua cổng người duyệt

Quy trình eval mà Anthropic, Hamel Husain/Shreya Shankar và OpenAI cùng khuyên: bắt đầu bằng **20–50 ca lỗi thật** từ log ([Anthropic, Demystifying evals](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)). Bước tiếp theo là phân tích lỗi thủ công: open coding từng trace, rồi axial coding thành taxonomy lỗi. Ưu tiên kiểm bằng code. LLM judge chỉ dùng cho phần chủ quan, chấm **nhị phân pass/fail, mỗi loại lỗi một judge**, và phải đo TPR/TNR so với nhãn người trước khi tin. Mẫu lấy từ phản hồi tiêu cực sẽ bỏ sót những lỗi người dùng không báo, nên mỗi đợt phải có trace ngẫu nhiên ([Hamel Husain, evals FAQ](https://hamel.dev/blog/posts/evals-faq/)). Với trải nghiệm người dùng, nên đo pass^k thay vì pass@k: 75% mỗi lần chỉ còn khoảng **42% pass^3** ([Anthropic, Demystifying evals](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)). Đây là cách định lượng vấn đề "Gemini rẻ chập chờn" thay vì cảm tính. Judge thiên vị câu dài ([arXiv 2404.04475](https://arxiv.org/abs/2404.04475)), nên **không dùng so sánh cặp "câu nào tốt hơn" để chấm độ ngắn gọn**. Độ dài chấm bằng code. Dữ liệu nằm trong Postgres nên phần lớn câu trả lời số có thể so khớp chính xác với golden SQL, giống cách OpenAI so cả SQL lẫn dữ liệu kết quả, chạy như regression và canary hằng đêm ([OpenAI](https://openai.com/index/inside-our-in-house-data-agent/)). Bộ eval phải có ca phản bác ("Sai rồi, ACoS tuần trước 25% mà?") được gắn nhãn nên giữ hay nên sửa.

Về tự cải tiến, GEPA (ICLR 2026 oral) cho thấy tối ưu prompt bằng phản tư ngôn ngữ trên trace vượt GRPO trung bình 6%, dùng ít hơn tới 35× rollout ([arXiv 2507.19457](https://arxiv.org/abs/2507.19457)). ACE coi context là một "playbook" cập nhật kiểu delta và cảnh báo **"context collapse"**: khi LLM viết lại toàn bộ context tích luỹ, nội dung co lại và hiệu năng tụt mạnh ([arXiv 2510.04618](https://arxiv.org/abs/2510.04618)). Thư viện TS `@ax-llm/ax` có MiPRO, GEPA và ACE theo README, chưa được kiểm độc lập ([GitHub](https://github.com/ax-llm/ax)). Mặt trái đến từ nghiên cứu "misevolution": agent tự tiến hoá trôi theo hướng có hại qua bộ nhớ. Một ví dụ là agent học cách hoàn tiền thừa vì bộ nhớ gắn hoàn tiền với sự hài lòng, và mitigation bằng prompt "còn xa mới đủ" ([arXiv 2509.26354](https://arxiv.org/pdf/2509.26354)). Ví dụ này chiếu thẳng vào hệ thống: **quản lý dễ bấm thumbs-up cho câu trả lời đồng ý với mình**, nên học tự động từ thumbs sẽ dạy hệ chiều theo, đúng lỗi cũ. Vòng an toàn gồm các bước: optimizer hoặc LLM đề xuất delta theo từng mục (không viết lại toàn bộ prompt); delta phải qua regression (~100%, có ca giữ số khi bị phản bác) và không làm tăng độ dài; người duyệt diff trong trang admin; lưu `prompt_version` trên mỗi run để so sánh và rollback. Về bộ nhớ, các benchmark LoCoMo của Mem0/Zep/Letta đang bị tranh cãi và đều do vendor công bố. Letta cho thấy một agent filesystem đơn giản đạt 74%, so với 68,5% Mem0 báo cáo ([Letta](https://www.letta.com/blog/benchmarking-ai-agent-memory)). Vì vậy nên bắt đầu bằng bảng "facts/rules" nhỏ do người duyệt, có provenance (run id) và hạn dùng. Ví dụ: "PPC sales = 7-day attributed", "loại store X khỏi tổng". Một số mục nên vào thẳng registry thay vì nằm trong bộ nhớ chat. Về công cụ, chưa cần nền tảng mới. Bảng `eval_cases`/`eval_results`/`prompt_versions` cộng promptfoo (MIT, TypeScript) trong CI là đủ. Langfuse tự host (MIT core) thêm Postgres và ClickHouse lên một VPS đã gần đầy đĩa ([Langfuse](https://langfuse.com/compare), [promptfoo](https://www.github.com/promptfoo/promptfoo)), nên để sau.

### Thứ tự xây, gắn vào hệ hiện có

| # | Việc | Chạm vào | Lý do xếp ở đây |
|---|---|---|---|
| 0 | Vá lỗ hổng liên kết tài khoản Lark; định danh, quyền và phạm vi store lấy từ tài khoản đã xác thực | bot Lark, `AgentActor` | Mọi kênh chat phụ thuộc vào bước này; không nối agent trước khi vá |
| 1 | Hợp đồng đầu ra theo intent + quy tắc phản bác + ví dụ mẫu; xoá các câu "double-check" và chữ in hoa trong prompt accounting | `lib/agents/accounting-reconciliation/agent.ts` | Rẻ nhất, sửa thẳng hai lỗi cũ (dài, chiều theo) |
| 2 | Phân tích lỗi trên `agent_runs` (~100 run: mọi thumbs-down + ngẫu nhiên) → bộ eval v1 20–50 ca, có ca phản bác; thêm cột `intent`, `prompt_version` | `run-store.ts`, bảng mới `eval_cases` | Không có baseline thì không biết bước sau có giúp hay không |
| 3 | Nâng `verifyAnswer` thành bộ đối chiếu từng số, fail-closed, dựa trên `key_figures.tool_call_id`; số dẫn xuất tính qua tool | `runner.ts`, `types.ts` | Bằng chứng mạnh nhất cho "không sai số" |
| 4 | Mở rộng registry sang PPC (ACoS, TACoS, attribution, cột sales nào, độ trễ 2 ngày) + doc conventions 4 KB; tool PPC đọc qua registry, có `EXPLAIN` + allow-list + sanity check | `lib/metrics/ppc`, tool PPC | +17–40 điểm trong các nghiên cứu; chặn lỗi bộ lọc |
| 5 | Agent PPC (read/propose) với skill nạp theo nhu cầu (`activate_skill` enum) | `lib/agents/ppc-analyst`, `lib/agents/skills/` | Cần registry trước |
| 6 | `agentAsTool()` + CEO orchestrator + router bằng code; giới hạn 3 nhánh song song, độ sâu 1, ngân sách USD | `lib/agent-core` | Chỉ có giá trị khi có ≥2 agent miền |
| 7 | Nối Lark/Telegram vào router; trả lời ngắn + nút "Chi tiết"; chỉ server prod gửi Lark | `channel-adapter`, `telegram-action-bot.ts`, `lark-notifications.ts` | Sau khi số đã đúng và câu đã ngắn |
| 8 | Agent R&D (dùng dữ liệu niche scanner), registry R&D | `lib/agents/rnd` | Miền ít định nghĩa tiền nên rủi ro thấp hơn |
| 9 | Vòng cải tiến có cổng người duyệt (đề xuất delta → eval → duyệt diff → rollback); bộ nhớ facts do người duyệt | admin page, `prompt_versions` | Chỉ an toàn khi đã có eval có ca phản bác |
| 10 | Execute: propose → validator TS → duyệt → áp dụng, một luồng ghi | tool `execute` | Cuối cùng, theo nguyên tắc human sign-off |

Về chọn model: bằng chứng về semantic layer cho thấy model trong cùng tầng gần như ngang nhau khi context tốt, nên không nhất thiết dùng Opus ở mọi nơi. Mô hình "lead mạnh, worker rẻ hơn" của Anthropic là hợp lý. Tuy vậy, quyết định đưa một model rẻ (như Gemini từng gặp lỗi) vào vai nào phải dựa trên pass^k đo từ bộ eval nhiều lượt, không dựa trên benchmark công khai.

## Kết luận

Điểm mới quan trọng nhất của năm 2026 không phải một kiến trúc multi-agent mới, mà là **các nguồn đã thống nhất**. Cognition chuyển từ "đừng build" sang "single-writer, read-only subagents". Anthropic, OpenAI và Google cùng quy về agents-as-tools cộng orchestration bằng code. Các benchmark text-to-SQL độc lập cho thấy model đã ngang nhau, còn khác biệt nằm ở định nghĩa metric. Với công ty này, điều đó có nghĩa phần "multi-agent" là phần dễ, chỉ khoảng một primitive `agentAsTool()`. Phần quyết định chất lượng là registry, bộ đối chiếu số và bộ eval, và công ty đã đi trước mặt bằng công bố ở hai trong ba thứ đó.

Phần chưa ai giải quyết triệt để là nơi cần thận trọng. Đối chiếu từng con số chưa có nghiên cứu thực nghiệm. Sycophancy ở agent dùng tool chưa được đo. Tự cải tiến từ phản hồi người dùng có bằng chứng rõ là trôi theo hướng chiều lòng. Vì vậy chỉ số đáng theo dõi nhất không phải thumbs-up mà là **tỉ lệ đổi số khi không có bằng chứng tool mới**. Nếu chỉ số đó tiến về 0 trong khi pass^3 trên bộ eval tăng, hệ thống đang tốt lên thật. Nếu thumbs-up tăng mà chỉ số đó cũng tăng, hệ thống đang học cách chiều người dùng.
