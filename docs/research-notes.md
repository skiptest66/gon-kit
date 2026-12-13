# Ghi chú nghiên cứu gon-kit 0.3 (11/12/2026)

## Cách thử
Claude Code lồng bên trong sandbox không đăng nhập được, nên không gọi được model thật. Thay vào đó, binary Claude Code thật (2.1.345) được trỏ `ANTHROPIC_BASE_URL` tới một API giả ở localhost (`runtime/selftest/mock-api.mjs`). API giả trả lời theo kịch bản (text hoặc tool_use) và ghi lại **toàn bộ request** Claude Code gửi đi. Nhờ vậy thấy được chính xác model nhận gì: system prompt, tool, hook context, model và effort của từng subagent. Mỗi lần chạy dùng một HOME tạm có cài kit, và không tốn quota.

`gon selftest` đóng gói đúng quy trình này để bạn chạy lại trên máy mình, nhất là sau mỗi lần nâng cấp Claude Code.

## Kết quả

### Đúng như thiết kế
- `--system-prompt` (trong `gon run free`) thay toàn bộ system prompt: 7.162 → 1.652 ký tự. CLAUDE.md, import `@~/.agents/AGENTS.md`, danh sách skill/agent và hook vẫn được nạp.
- Prefix của call đầu (system + tool + hướng dẫn + một prompt ngắn): structured ≈ 55k ký tự, free ≈ 32k (−42%), bare (`Bash,Agent`) ≈ 18k (−67%). Tool chiếm phần lớn: 12 tool / 31k ký tự ở structured, 9 tool / 17k ở free. Riêng mô tả tool Agent là 5,3k ký tự, Bash 4k.
- Subagent không dùng system prompt của phiên chính (prompt của subagent dài như nhau ở hai mode: 3.255 ký tự cho general-purpose, 2.927 cho implementer).
- `--tools` có áp vào subagent: ở free, subagent nhận đúng 9 tool như phiên chính; ở structured thì 8.
- Subagent có tool Agent (gọi lồng được, theo `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`).
- Routing: general-purpose không ghi model → `claude-sonnet-5-5`, `output_config.effort = high`. implementer gọi kèm `model: "opus"`: structured hạ xuống sonnet; free giữ opus và effort lấy từ frontmatter (high).
- PreToolUse `updatedInput` + `additionalContext` có tác dụng với tool Agent. Dòng `[gon] …` hiện trong request kế tiếp của model chính.
- PostToolUse `additionalContext` vào context dưới dạng một message system riêng, ngay sau tool result. Meter chỉ tới model chính; request của subagent không có dòng `[meter]`.
- SessionStart: profile structured và progress.md được nạp ở startup, compact và resume, không bị nhân đôi khi resume nhiều lần.
- Nhắc context: ở 334k → thông báo soft, ở 374k → hard. Sau `/compact`, không có nhắc nhầm theo số đo cũ.
- `gon bench` chạy đủ vòng với binary thật: worktree, `--allowedTools`, tìm transcript, verify, diff, dọn dẹp.

### Phát hiện dẫn tới thay đổi ở 0.3
1. **Claude Code tự bảo vệ context trước file lớn.** `Read` từ chối file > 256 KB ("exceeds maximum allowed size") và file nhị phân ("cannot read binary files… Use a skill for this file type"). `cat` một file 6 MB qua Bash trả về `<persisted-output>`: output được lưu ra file, model chỉ nhận ~2,2 KB xem trước. Vì vậy hook chặn file lớn của gon gần như thừa, và nó chạy thêm một tiến trình node cho mỗi lần Read/Bash. → Bản nháp tắt mặc định; bản 0.3 cuối cùng bỏ hẳn hook này (xem "Thiết kế lại 0.3" bên dưới).
2. **Transcript có entry `cost-state`** với `totalCostUSD` (gồm cả subagent), `modelUsage[model].costUSD`, `totalLinesAdded/Removed` (qua Edit/Write). → `gon report` hiển thị chi phí thật mà không cần bảng giá. `gon bench` lấy chi phí theo model từ `modelUsage` trong kết quả `-p`.
3. **`claude -p` chờ stdin 3 giây** nếu stdin không đóng. → bench đóng stdin, mỗi lần chạy đỡ 3 giây.
4. **`--permission-mode bypassPermissions` bị từ chối khi chạy dưới root**, đúng như tài liệu Claude Code. → `gon bench --yolo` báo lỗi sớm, kèm hướng dẫn.
5. **ExitPlanMode bị tắt hẳn trong `-p`** ("disabled for this session, in subagents as well as here"). → Bench không đo được bước duyệt plan; plan-gate chỉ có tác dụng ở phiên tương tác.
6. Chi phí nhỏ hiện `$0.00` → hiển thị 3 chữ số thập phân khi dưới $1.

### Không kiểm được ở đây
- Statusline (chỉ chạy ở phiên tương tác) và plan-gate (ExitPlanMode chỉ có khi tương tác).
- Free có làm việc *tốt hơn* không: cần model thật. Đó là việc của `gon bench` trên máy bạn.

## Gợi ý thí nghiệm tiếp theo (khi có quota)
1. `gon selftest` sau khi cài, để chắc mọi thứ chạy trên phiên bản Claude Code của bạn.
2. Ba việc tiêu biểu × `--runs 3` × hai mode, cùng `--model opus --effort xhigh`. So verify pass → $ → phút → +/- dòng.
3. `--modes structured,free,bare` để tách tác động của *prompt* khỏi tác động của *tool* (bare = prompt của free + chỉ `Bash,Agent`). FreeHand không tách riêng hai yếu tố này trong ablation.
4. Một tuần dùng thật rồi xem `gon report`: chi phí/phiên và % phiên vượt 300k của mỗi mode.

---

# Thiết kế lại 0.3 (13/12/2026)

## Nguyên tắc
Cho model thứ nó không tự có (sở thích của người dùng, thông tin về runtime, số liệu, bộ nhớ giữa các phiên, công cụ tuỳ chọn, cách đo), không bảo nó cách làm việc. Phép thử cho mỗi thành phần: *khi model mạnh hơn, thứ này hữu ích hơn hay trở thành trần nhà?* Thông tin thì hữu ích hơn. Còn luật quy trình, cap model hay lệnh dừng thì thành trần nhà.

## Quyết định
- **`native` thay `structured` làm mặc định.** System prompt của Claude Code được viết cùng thế hệ model đang chạy. Thay nó (free) là một giả thuyết cần `gon bench` chứng minh, không phải mặc định. Prefix của native lớn hơn (≈54k so với 33k ký tự), nhưng phần này được cache, nên chi phí mỗi lượt chỉ còn khoảng một phần mười. Chênh lệch thật nằm ở chất lượng, và chỉ bench mới đo được.
- **Bỏ `route-subagent`.** `CLAUDE_CODE_SUBAGENT_MODEL=sonnet` + `CLAUDE_CODE_SUBAGENT_EFFORT=high` đã làm phần mặc định (selftest xác nhận: built-in → sonnet/high). Cap implementer và việc ép effort bị bỏ. Thay vào đó, AGENTS.md nói cho model biết subagent chạy model nào: trước đây model không thấy được điều này nên đánh giá sai giá trị của việc giao việc.
- **Bỏ plan-gate, nhắc dừng, chặn file lớn.** Plan-gate là model tự soát lại plan trong cùng context, và không chạy được ở `-p` nên không đo được. Nhắc dừng ở ngưỡng cố định giới hạn phiên dài mà không biết phiên đó có đáng không. Còn file lớn thì Claude Code đã tự chặn (xem phần trên).
- **Meter ở mọi mode**, kể cả lúc gửi prompt, chỉ chứa số liệu. Meter đếm subagent *đã xong* theo model thật (đọc ở SubagentStop) thay vì model được yêu cầu.
- **Ngân sách độ dài phiên: ngưỡng 350k, trần 400k** (theo yêu cầu của người dùng). Mỗi phiên dài làm mọi lượt sau đắt hơn, vì cả context được đọc lại, kể cả khi đã cache. Đây là ngân sách của người dùng, nên nó nằm trong AGENTS.md cùng các sở thích khác, kèm lý do và việc cần làm. Meter chỉ báo vị trí so với hai mốc: báo ngay khi vượt mốc, không chờ throttle, và gửi người dùng một dòng thông báo cho mỗi mốc. Khác với 0.2: luật không nằm trong hook, nên model đọc nó như mong muốn của người dùng và tự chọn điểm dừng hợp lý; ngưỡng sửa được ở `context.*` mà không phải sửa code.
- **`reviewer` review được plan** (ý từ elephant-goldfish-model: review trong cùng context không phải là mắt mới). Đây là lựa chọn, không bắt buộc.
- **`/slice` gọn lại, bỏ `/run-plan`.** Chỉ giữ thứ giúp việc nối được qua các phiên.
- **Ngôn ngữ: model làm việc bằng tiếng Anh, gon nói với người bằng ngôn ngữ của họ.** AGENTS.md bảo model dùng tiếng Anh cho mọi thứ (trả lời, plan, ghi chú, báo cáo giữa các agent) trừ khi người dùng yêu cầu khác. Báo cáo subagent → model chính không ai đọc, viết tiếng Việt chỉ tốn token. Output của gon (CLI, installer, selftest, thông báo của meter) theo chuẩn CLI đa ngôn ngữ: `GON_LANG` → `lang` trong config → locale POSIX → tiếng Anh; catalog kiểu gettext (chuỗi tiếng Anh là khoá) ở `runtime/locales/`.

## Kiểm chứng (Claude Code 2.1.346, máy thật, API giả)
`gon selftest` qua 16/16: native giữ prompt gốc, progress.md và AGENTS.md được nạp, không có quy trình nào bị chèn; free/bare thay prompt và tool; prefix native 54k · free 33k · bare 19k ký tự; built-in → sonnet/high; implementer + opus → giữ opus; meter tới model chính, không lọt vào subagent, đếm đúng `subagents done 1 (sonnet 1)`; meter lúc gửi prompt trên phiên resume ở ~400k chỉ báo số liệu.

## Câu hỏi còn mở (cần model thật)
1. `native` so với `free` so với `bare` trên 3–5 việc thật: verify pass, $, phút.
2. Meter có làm model đổi hành vi không (giao việc nhiều hơn, cắt output)? So sánh được bằng cách tắt meter: xoá hai hook meter trong settings.json rồi bench lại.
3. Với chi phí theo model từ `gon report` sau 1–2 tuần: mặc định Sonnet cho subagent có thật sự tiết kiệm mà không phải làm lại việc không?
