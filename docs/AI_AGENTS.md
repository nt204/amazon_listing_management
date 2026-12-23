# Hệ thống AI Agent

Agent đầu tiên: **AI đối soát kế toán** (`accounting-reconciliation`), giải thích mọi con số trên Dashboard kế toán:
số từ đâu ra, vì sao tăng/giảm, store/SKU nào gây ra, dữ liệu có thiếu không.
Mở bằng nút **Hỏi AI** hoặc nút **?** cạnh mỗi thẻ KPI.

## Kiến trúc

```
Giao diện   components/agents/agent-chat-panel.tsx   khung chat dùng chung (stream, 👍/👎)
API         app/api/agents/[agent]/route.ts          POST hỏi (NDJSON) · PATCH đánh giá
Đăng ký     lib/agents/registry.ts                   danh sách agent
Chạy 1 lượt lib/agents/run.ts                        phân quyền → lịch sử → runner → ghi agent_runs
Agent       lib/agents/<tên>/agent.ts + tools.ts     prompt + tool của từng agent
Lõi         lib/agent-core/                          runner · cổng model · nhật ký · DB chỉ đọc
Chỉ số      lib/metrics/                             danh mục chỉ số + bộ máy bóc tách (không AI)
```

Nguyên tắc:

1. **Code tính số, AI chỉ diễn giải.** Phần bóc tách trong `lib/metrics/engine.ts` là hàm thuần, cộng đúng về tổng.
   Số liệu lấy qua đúng các hàm Dashboard đang dùng (`getAccountingDashboard`), nên luôn khớp với web.
2. **Quyền ép ở lớp tool, không dựa vào prompt.** Phạm vi store dựng lại mỗi lượt từ phân quyền kế toán.
   Runner chặn tool vượt mức quyền (`read` / `propose` / `execute`) agent được khai báo.
3. **Truy vấn tự viết phải đi qua `withAgentReadOnly`.** Chạy trong transaction READ ONLY với `statement_timeout`,
   luôn lọc theo store + khoảng ngày và có `LIMIT` (theo quy định DB production trong AGENTS.md).
4. **Lịch sử chat lưu trên server, riêng theo từng tài khoản** (mọi truy vấn lọc `team_id` + `actor_id`).
   Mở khung chat sẽ thấy cuộc chat gần nhất. Nút "Lịch sử" liệt kê và mở lại các cuộc chat cũ, nút "Mới" bắt đầu cuộc
   chat mới. Đóng khung khi AI đang trả lời thì server vẫn trả lời xong, mở lại sẽ thấy. Xóa một cuộc chat chỉ đặt
   `cleared_at` (ẩn khỏi lịch sử và ngữ cảnh model), dòng vẫn giữ để chấm điểm.
   API: `GET ?list=1` (danh sách) · `GET ?sessionId=` (một cuộc chat) · `DELETE ?sessionId=` (xóa một cuộc chat).
5. **Lịch sử đưa cho model** (`lib/agent-core/history.ts`, hàm thuần, có test):
   - Tối đa 12 lượt, luôn gồm câu hỏi đầu tiên. 3 lượt gần nhất giữ nguyên văn, lượt cũ hơn chỉ giữ phần **Kết luận**.
   - Khối bối cảnh màn hình chỉ giữ khi khác lượt trước. Có ngân sách ký tự.
   - Thông tin "các lượt trước đã tra gì" (tool + phạm vi) là **một khối ghi chú riêng đặt trước câu hỏi mới**,
     chỉ gửi model, không lưu. **Không chèn ghi chú vào câu trả lời cũ.** Khi thử thật, model đã bắt chước định dạng
     đó, tự viết "đã tra" giả và bịa số mà không gọi tool.
   - Chống bịa số: `verifyAnswer` trong định nghĩa agent. Câu trả lời có số mà lượt đó chưa gọi tool nào thì runner
     bắt model tra lại (1 lần).
6. **Mọi lượt đều được ghi vào bảng `agent_runs`.** Ghi câu hỏi, bối cảnh, tool đã gọi, model, token, độ trễ, 👍/👎.
   Đây là dữ liệu để chấm điểm khi đổi prompt hoặc model.

## Giao diện (Dashboard kế toán)

> **Đang bật.** Muốn ẩn nút "Hỏi AI", nút "?" và panel chat: đặt `NEXT_PUBLIC_AI_RECONCILIATION=0` trong `.env` rồi build lại.

- **Panel ghim bên phải, không che màn hình.** Trên màn rộng, Dashboard tự chừa chỗ cho panel.
  Bấm **?** ở thẻ số nào cũng hỏi tiếp trong cuộc chat đang mở. Nếu AI đang bận, câu hỏi xếp hàng chờ.
- **Dải "Cảnh báo dữ liệu"** ở đầu panel: chạy các kiểm tra bằng code, không gọi AI
  (`GET /api/accounting/data-checks`), mỗi cảnh báo có nút "Hỏi AI". Câu trả lời của AI chỉ nhắc cảnh báo làm sai
  chính số đang hỏi, không lặp lại cảnh báo đã nói.
- Mỗi câu hỏi có **nhãn bối cảnh** ("Profit · 01/11–18/11 · Tất cả store"). Cuộc chat trong Lịch sử dùng nhãn này làm tên.
- Dưới câu trả lời cuối có **nút hỏi tiếp** (so với kỳ trước, tách theo store/SKU, xem dòng gốc), bỏ những hướng AI
  vừa làm. Agent khai báo qua `describeContext` và `followUps` trong `AgentModule`.
- Khi thêm chế độ mới (vd hỏi dữ liệu kinh doanh, gợi ý), mỗi chế độ là một agent riêng trong registry, dùng chung panel.

## Kiểm tra dữ liệu (`lib/metrics/accounting/checks.ts`)

Kế toán không tự biết số sai ở đâu, nên agent tự rà. Có 13 kiểm tra, chạy bằng code, chỉ đọc DB, có timeout. Chia 2 nhóm:

- **Đối chiếu nội bộ: thiếu hoặc không khớp quy tắc.** Gồm: dữ liệu chậm, thiếu giá vốn, thiếu phí trong Bảng mã,
  tiền tệ lạ, ngày có đơn mà không có ADS, ADS không vào kênh nào, ADS mà không có doanh thu, refund Deferred,
  SKU FBM ngoài Bảng mã.
- **Đối chiếu nguồn độc lập hoặc lịch sử: bắt được dữ liệu "nhập sai mà không để trống".**
  - `fee_vs_actual`: Amazon Fee ước tính theo Bảng mã so với phí thật trong báo cáo giao dịch (bảng tổng kết tháng
    do `ingest_monthly_from_raw.py` tạo). Kết quả chỉ ra SKU có phí Bảng mã đã cũ. Tháng chưa chốt thì ước lượng
    theo phí thật/unit của tháng gần nhất, tính lệch ròng cả hai chiều.
  - `costs_not_in_dashboard`: lưu kho, placement, lưu kho dài hạn, AWD, removal… có trong báo cáo tháng nhưng P&L
    Dashboard không trừ. Đây là khác biệt theo thiết kế, giải thích vì sao Profit Dashboard cao hơn KQKD.
  - `basecost_outlier`: giá vốn tháng lệch hơn 50% so với trung bình 3 tháng trước.
  - `daily_anomaly`: số đơn hoặc tiền ADS của một ngày tụt mạnh (dấu hiệu thiếu file) hoặc tăng vọt, so với trung vị
    14 ngày trước đó.
- Đã cân nhắc nhưng **không** làm kiểm tra dòng trùng theo `order_item_id`: trường này hay để trống ở đơn nhiều SKU,
  nên toàn báo động giả.

## Thêm chỉ số mới cho AI đối soát

Khai báo trong `lib/metrics/accounting/definitions.ts`: id, alias tiếng Việt, công thức (`terms` / `numerator` /
`denominator`), quy tắc FBA/FBM đúng như code, nguồn, các kiểm tra liên quan. Không cần thêm tool.
Thêm nút **?** ở màn hình khác: gán `metricId` rồi mở `AgentChatPanel` với `context` (store, kỳ, giá trị đang hiển thị).

## Thêm agent mới (PPC, tồn kho, listing…)

1. Tạo `lib/agents/<tên>/tools.ts`: mỗi tool gồm schema zod, `permission`, `label` tiếng Việt và `run`.
2. Tạo `lib/agents/<tên>/agent.ts`: export một `AgentModule` (definition, feature, `createScope` theo phân quyền,
   `contextSchema` nếu có).
3. Đăng ký trong `lib/agents/registry.ts`. Agent có ngay API `/api/agents/<tên>` và dùng được khung chat chung.
4. Tool đổi dữ liệu thì để mức `propose` (tạo đề xuất chờ duyệt). Chỉ mở `execute` sau khi đã chấm kết quả đủ tốt.

## Cấu hình model (.env)

Thứ tự ưu tiên: `<PREFIX>_*` → `AGENT_*` → key CheapKey sẵn có. Prefix của AI đối soát là `AGENT_ACCOUNTING`.

| Biến | Mặc định |
|---|---|
| `AGENT_ACCOUNTING_MODEL` / `AGENT_MODEL` | `claude-sonnet-4-6` |
| `AGENT_ACCOUNTING_FALLBACK_MODEL` / `AGENT_FALLBACK_MODEL` | `gpt-5.4-mini` |
| `AGENT_ACCOUNTING_API_KEY` / `AGENT_API_KEY` | `CHEAPKEYAI_TEXT_API_KEY` → `CHEAPKEYAI_API_KEY` |
| `AGENT_ACCOUNTING_BASE_URL` / `AGENT_BASE_URL` | `CHEAPKEYAI_BASE_URL` → `https://cheapkeyai.shop/v1` |
| `AGENT_ACCOUNTING_TIMEOUT_MS` | `90000` |

Cổng model luôn gọi dạng **stream**: phản hồi non-stream của cheapkeyai làm mất ký tự xuống dòng.

## Agent Hướng dẫn — `guide` (1 agent, mỗi màn 1 gói kiến thức)

Từ 05/12/2026 tám trợ lý hướng dẫn cũ (`ppc-autobid-guide`, …, `acc-dashboard-guide`) gộp thành MỘT agent `guide` (`lib/agents/guide/agent.ts`).
Mỗi màn là một gói `lib/agents/guide/screens/<màn>.ts` (prompt, tour, kiểm câu trả lời) + `knowledge/<màn>.ts`; agent nạp gói theo
`context.screen` (web: `<GuideAssistant screen=…>`; Lark: bộ phân loại đoán màn, không rõ màn thì hỏi lại). Quyền theo màn (`featureFor`),
lịch sử chat tách theo màn (`historyKey: "screen"`, web gửi `?screen=`). Migration 201 đổi lượt cũ sang `guide`.

### Màn Auto Bid — `screen: "ppc-autobid"`

Nút chat tròn góc dưới phải tab PPC **Đề xuất & Auto Bid**. Hỏi cách dùng → AI trả lời và gắn kịch bản
`[[tour:<id>]]` → nút **Xem mình làm** chạy hướng dẫn ngay trên màn hình (làm sáng phần tử + con trỏ giả tự bấm).

- Kịch bản: `lib/guide/ppc-autobid-tours.ts`. Mỗi bước trỏ tới phần tử có `data-tour="<key>"` (đừng xoá các thuộc tính này khi sửa giao diện).
  AI chỉ CHỌN id kịch bản, không tự đoán nút. Thêm kịch bản = thêm vào danh mục, AI tự thấy.
- Chạy kịch bản: `components/guide/guide-tour-runner.ts` (driver.js MIT; cách bấm học theo alibaba/page-agent).
  Con trỏ giả chỉ mở / đóng / lọc; nút có chữ Duyệt, Lưu, Xoá, Xác nhận… bị chặn bấm. Kết thúc / đóng giữa chừng thì `cleanup` trả màn hình về như cũ.
- Kiến thức: `lib/agents/guide/knowledge/ppc-autobid.ts` (viết theo code). Ngưỡng luật lấy LIVE từ `ppc_rule_versions` qua tool `get_bid_rules`.
- Chống bịa (`verifyAnswer`): mọi câu trả lời phải kết thúc bằng `[[tour:<id>]]` hoặc `[[tour:none]]`; id phải có trong danh mục;
  nêu ngưỡng ACoS / click thì phải đã gọi `get_bid_rules`.
- Trí nhớ theo tài khoản: lịch sử chat lưu `agent_runs` như mọi agent; prompt kèm các câu người đó từng hỏi + hướng dẫn đã gợi ý.
- Model: dùng lại key Gemini của chat Lark kế toán (`LARK_AGENT_KEY`, `LARK_AGENT_BASE_URL`, `LARK_AGENT_MODEL`, mặc định
  `gemini-3.5-flash-lite`, dự phòng `gemini-3.1-flash-lite`). Muốn tách riêng: đặt `AGENT_PPC_GUIDE_API_KEY` / `_MODEL` / `_BASE_URL`.
- Chấm thử: `node --conditions=react-server --env-file-if-exists=.env --import tsx scripts/evals/ppc-autobid-guide-eval.ts [model] [lọc câu hỏi]`
  (chạy bằng tài khoản giả `eval-guide-bot`, tự ẩn lượt chạy sau khi chấm).

## Agent Điều phối — `business-analyst` gọi agent khác

Agent nhận câu hỏi trên Lark, tự dùng tool của mình cho số đơn lẻ, và hỏi agent Kế toán qua tool `ask_accounting` khi cần nguyên nhân
hoặc đối soát, rồi viết một câu trả lời chung. Câu hướng dẫn và câu thuần kế toán vẫn đi thẳng agent đó (`lib/agents/router.ts`);
câu vừa "vì sao" vừa có PPC / nhập hàng / nên làm gì thì vào agent điều phối.

- **Các chốt trong code** (`lib/agents/delegate.ts`): agent con không giao việc tiếp; tối đa 3 lần mỗi lượt; mỗi lần 70 giây; chỉ tool đọc;
  luôn đối chiếu số ở mức `enforce`. Agent con lỗi thì agent điều phối vẫn trả lời phần đã có.
- **Quyền**: dựng lại từ tài khoản người hỏi, giao với store được tích "Hỏi đáp". Không có quyền kế toán thì không thấy tool.
- **Nhật ký**: lượt con là một dòng `agent_runs` riêng, `channel = 'delegate'`, có `parent_run_id` và `root_agent` (migration 260). Không hiện trong
  lịch sử chat của người dùng; token tính vào trần của agent điều phối.
- **Tắt khẩn cấp**: `AGENT_BUSINESS_DELEGATION=off`. Tắt agent Kế toán trên Lark (Cài đặt → AI Agent) cũng ngừng giao việc.
- **Thêm agent chuyên môn**: khai báo thêm một `delegateTool` trong `business-analyst/agent.ts` kèm `narrowScope`, thêm câu chấm `dp-`.

**Model treo**: `AGENT_FIRST_CHUNK_TIMEOUT_MS` (mặc định 30000). Lần gọi đầu không có phản hồi trong khoảng này, hoặc trả rỗng, thì gọi lại một lần
(model dự phòng nếu có, không thì cùng model).

## Agent PPC — `ppc`

- **Hai chế độ** (`lib/agents/ppc/agent.ts`): `lark` có đủ tool và tạo được yêu cầu chờ; `read` (web, và khi Điều phối hỏi qua `ask_ppc`) không có tool tạo yêu cầu, không lưu danh sách đánh số.
- **Tool** dùng lại của bot Lark qua `lib/agents/lark-tools.ts`; `PPC_ONLY_TOOLS` là các tool Điều phối không có. `getPpcPriorities` (`lib/ppc/agent-priorities.ts`) xếp việc theo số tiền.
- **Store của lệnh theo số thứ tự** lấy từ danh sách đang lưu trong phiên (`listedStore`), không theo tên model điền; vẫn kiểm quyền trên store đó.
- **Trần**: bid 20% mỗi lần; Sale KW $20/ngày mỗi camp, bid $2 (`lib/ppc/bid-limit.ts`), kiểm lúc tạo và lúc chạy.
- **Web**: `GuideAssistant` nhận `dataAgent`, hiện nút chuyển Cách dùng / Số liệu PPC.
- **Chấm điểm 30 câu**: `npm run agents:eval-ppc`.

## Chặn bịa số, giới hạn truy vấn, trần token

- **Đối chiếu số** (`lib/agent-core/grounding.ts`): mỗi con số trong câu trả lời phải khớp kết quả tool của lượt đó, hoặc tính được
  từ các số có nguồn trong cùng câu trả lời. Agent bật bằng `grounding()`. Đang bật ở Điều phối, PPC và Kế toán:
  `AGENT_BUSINESS_GROUNDING` / `AGENT_PPC_GROUNDING` / `AGENT_ACCOUNTING_GROUNDING` = `enforce` (mặc định: bắt làm lại 1 lần, vẫn sai thì bỏ số đó) ·
  `log` (chỉ ghi vào `agent_runs.checks`) · `off`. Đọc được cả số kiểu Việt (`$30.227,98`, `49,8%`).
- **Đối chiếu kỳ** (`lib/agent-core/period-check.ts`): khoảng ngày trong câu trả lời phải khớp kỳ tool trả về. `enforce`: bắt làm lại 1 lần,
  vẫn sai thì gắn dòng cảnh báo ghi kỳ thật.
- **Tool đọc chạy qua `runWithAgentReadOnlyDatabase`** (`lib/db.ts`): kết nối riêng, chỉ đọc, tối đa 3 kết nối,
  cắt sau `AGENT_DB_TIMEOUT_MS` (mặc định 20000). Tool mới có ghi DB phải thêm vào `NOT_READ_ONLY`.
- **Trần token mỗi ngày, giờ VN** (`lib/agent-core/budget.ts`): mọi agent đều có (mỗi người / cả công ty): Điều phối, PPC, Kế toán 2 triệu / 10 triệu;
  Hướng dẫn 0,5 / 5 triệu; Vận hành 0,5 / 2 triệu. Mặc định ở `dailyTokens` của từng agent, đổi bằng `<PREFIX>_DAILY_TOKENS_PER_USER` / `_TOTAL`;
  `0` = không giới hạn. Hết trần thì báo thẳng.
- **Không còn vòng AI cũ**: Điều phối đang tắt, lỗi hoặc hết hạn mức thì bot báo thẳng, không chạy AI nào ngoài lõi.
- **Thao tác PPC trên Lark** (bid, phủ định, Sale KW): tạo và xác nhận đều qua `checkPpcActionAccess` (`lib/ppc/agent-action-access.ts`), cùng luật với web:
  quyền sửa + tính năng PPC + phụ trách store. Lệnh ghi đúng tài khoản người xác nhận; `audit_events` có `ppc.lark_action.confirmed` rồi `done` / `failed`.
  Bid đổi tối đa 20% mỗi lần (`lib/ppc/bid-limit.ts`), kiểm lúc tạo và lúc chạy. Muốn đổi hơn thì làm trên web.
- **Số câu mỗi phút**: Lark 12 câu / người, chung cho mọi agent (`LARK_QUESTIONS_PER_MINUTE`); web theo `rateLimitPerMinute` từng agent, tính theo người.
- **Admin chỉnh ở Cài đặt → AI Agent** (`agent_settings`, `lib/agents/settings.ts`): trần token và chế độ đối chiếu số từng agent, ưu tiên hơn `.env`.
  Lượt chấm điểm và lượt được agent khác giao không theo phần chỉnh này.
- **Chấm điểm 40 câu** (30 câu một mảng, 10 câu điều phối `dp-`; đáp án tính lại từ DB local): `npm run agents:eval-business -- --mode enforce [--only dp-,cai-]`. Chạy lại mỗi khi đổi prompt, tool, model.

## Kiểm tra

- `tests/metrics-accounting.test.ts`: danh mục chỉ số nhất quán; các phép bóc tách cộng đúng về tổng.
- `tests/agent-core-runner.test.ts`: runner dùng model giả, kiểm tra chặn quyền, tham số sai, vòng lặp tối đa.
