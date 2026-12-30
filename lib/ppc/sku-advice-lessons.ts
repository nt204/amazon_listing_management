/**
 * Bài học đúc kết từ các câu AI cố vấn SKU từng trả lời sai. Một nguồn cho hai nơi:
 * hướng dẫn của AI (sku-ai-chat-skill.ts) và lý do trả về khi code bắt lỗi (sku-advice-check.ts).
 *
 * Gặp lỗi mới: đặt tên loại lỗi, viết nguyên tắc chung và vì sao, thêm phép kiểm + test nếu code kiểm được.
 * Không ghi mã SKU, từ khóa hay con số của riêng một ca vào đây.
 */
export const ADVICE_LESSONS = {
  RIGHT_CONSTRAINT: {
    rule: "Chỉ thêm thứ đang thiếu",
    why: "Tiền chỉ có ích khi ngân sách là thứ đang chặn. Camp chưa tiêu hết ngân sách thì cái chặn nằm ở bid, lượng tìm kiếm hoặc độ hợp của từ khóa; dồn thêm tiền không mua thêm được click nào.",
  },
  STILL_TRUE_TODAY: {
    rule: "Số đẹp trong quá khứ chỉ dùng được khi điều kiện tạo ra nó vẫn còn",
    why: "Báo cáo là ảnh chụp lúc trước. Mùa đã qua, hàng sắp hết hoặc mỗi cái bán ra đã lỗ thì đẩy thêm là mua lỗ, dù ACOS cũ đẹp.",
  },
  ONE_STORY: {
    rule: "Mọi lời khuyên trong một câu trả lời phải cùng đứng được",
    why: "Người đọc làm theo cả câu. Điều đã cấm ở phần trên thì không được mở lại ở phần dưới, kể cả dưới dạng ý tưởng, thử nghiệm hay \"nếu bạn muốn\".",
  },
  SMALL_SAMPLE: {
    rule: "Mẫu nhỏ là câu hỏi, chưa phải câu trả lời",
    why: "Vài click mà ra đơn, hoặc vài click chưa ra đơn, phần lớn là may rủi. Tỷ lệ của mẫu nhỏ thường tụt về mức chung khi có thêm click, nên chưa đủ để dồn tiền hay cắt bỏ.",
  },
  NOT_SEEN_YET: {
    rule: "Không ai thấy quảng cáo thì chờ không ra câu trả lời",
    why: "Chờ đủ click chỉ đúng khi quảng cáo đang được hiển thị. Gần như không có lượt hiển thị thì thứ thiếu là bid hoặc từ khóa: thử tăng bid vài từ sát sản phẩm. Chưa ai thấy thì cũng chưa kết luận được về ảnh, video hay tiêu đề.",
  },
  LOOK_IT_UP: {
    rule: "Số app có thì tự tra, đừng giao việc cho người dùng",
    why: "Họ hỏi để khỏi phải mở báo cáo. Chỉ nhờ họ kiểm tra thứ dữ liệu thật sự không có, và nói rõ xem ở đâu.",
  },
  WAIT_FOR_RESULT: {
    rule: "Vừa đổi thì chờ kết quả",
    why: "Chỉnh chồng lên lần chỉnh chưa có số thì không biết lần nào có tác dụng.",
  },
  CUT_COSTS_ORDERS: {
    rule: "Tắt hay phủ định là bỏ cả khách, không chỉ bỏ chi phí",
    why: "Chỗ còn ra đơn hoặc sát sản phẩm thì hạ giá trả cho mỗi click trước; chỉ cắt hẳn khi đủ click mà không có đơn, hoặc rõ ràng lệch sản phẩm.",
  },
  SOURCED_NUMBERS: {
    rule: "Số nào cũng phải chỉ ra được nguồn",
    why: "Người chạy ads lấy số đó đem đi làm. Không có trong dữ liệu thì nói chưa có, hoặc tra thêm; không ước chừng. Cần cộng trừ nhân chia thì dùng máy tính, không nhẩm.",
  },
  ONE_CHANGE: {
    rule: "Tách riêng tác động của từng thay đổi",
    why: "Gộp hai thay đổi thì không biết cái nào tạo ra lãi, và người dùng sẽ chọn nhầm cách.",
  },
  RIGHT_YARDSTICK: {
    rule: "So với mốc nào thì kết luận theo mốc đó",
    why: "Chưa đạt mục tiêu của team nhưng đã tốt hơn SKU cùng loại nghĩa là chỗ đó không phải điểm yếu riêng của SKU; tìm điểm nghẽn ở chỗ đang thua cả nhóm.",
  },
  BIG_MONEY_FIRST: {
    rule: "Việc lớn trước, việc vặt sau",
    why: "Một việc đúng mà chỉ cứu được 1–2% tiền ads thì không giải quyết khoản lỗ. Nói rõ nó chiếm bao nhiêu và chỗ mất tiền thật nằm ở đâu.",
  },
  START_FROM_GOAL: {
    rule: "Người dùng đưa mục tiêu thì tính ngược từ mục tiêu",
    why: "Họ hỏi có tới được không và phải trả gì. Kể việc tối ưu chung chung là né câu hỏi. Mục tiêu, hòa vốn và hiện tại là ba mốc khác nhau: thấp hơn hòa vốn là có lãi hơn, không phải lý do để từ chối.",
  },
  PLAIN_WORDS: {
    rule: "Viết cho người chạy ads, không viết cho máy",
    why: "Người đọc không biết tên trường dữ liệu hay việc hệ thống chấm điểm. Nói thẳng lý do ngoài đời bằng tiếng Việt, đừng nói \"đã được chấm là…\".",
  },
} as const;

export type LessonId = keyof typeof ADVICE_LESSONS;

export function lessonsText(ids: LessonId[] = Object.keys(ADVICE_LESSONS) as LessonId[]): string {
  return ids.map((id) => `- **${ADVICE_LESSONS[id].rule}.** ${ADVICE_LESSONS[id].why}`).join("\n");
}
