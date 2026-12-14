# gon-kit 0.3.0

Bộ cài cho Claude Code trên máy local. Từ 0.3, gon-kit đi theo một nguyên tắc:

> **Cho model thứ nó không tự có, không bảo nó cách làm việc.**

Model frontier giỏi lên nhanh hơn mọi quy trình viết tay. Một luật như "plan phải có tag model", "dừng ở 300k", "implementer chỉ được chạy Sonnet" chỉ đúng với model của thời điểm viết ra nó. Đến thế hệ sau, nó thành trần nhà. Vì vậy gon chỉ thêm những thứ mà model càng giỏi thì dùng càng tốt:

| gon thêm | Vì sao model không tự có |
|---|---|
| **Sở thích và bối cảnh của bạn** (`~/.agents/AGENTS.md`): ngôn ngữ (mặc định tiếng Anh), code shape, dữ liệu 1e7–1e8 dòng, ngân sách độ dài phiên, ranh giới an toàn | Đó là chuyện của bạn, không suy ra được từ code |
| **Thông tin về runtime**: subagent built-in chạy Sonnet, agent nào chạy model nào | Model không thấy biến môi trường hay frontmatter của agent |
| **Meter**: context so với ngưỡng/trần của bạn, chi phí, subagent đã xong theo model, thời gian | Claude Code không cho model thấy các con số này |
| **Bộ nhớ giữa các phiên**: `.agents/progress.md` và plan đang dở, nạp đầu phiên | Mỗi phiên mới bắt đầu trắng |
| **Công cụ để model tự chọn dùng**: `reviewer` (Opus, mắt mới), `implementer` (Sonnet, rẻ), `data-prober`, skill `big-data` | Có thì model mới dùng được; dùng hay không là việc của model |
| **Đo đạc**: `gon bench`, `gon report`, `gon selftest` | Để chính bạn kiểm chứng những gì ở trên, thay vì tin |

Những gì gon **không** làm nữa: chèn quy trình làm việc, chặn hay viết lại lời gọi tool, giới hạn model của subagent, bắt plan qua cổng kiểm.

**Giới hạn độ dài phiên** vẫn giữ, vì đó là ngân sách của bạn chứ không phải cách làm việc: ngưỡng **350k** token context (xong phần việc đang làm thì ghi progress và đề nghị phiên mới), trần **400k** (không bắt đầu việc mới). Ngân sách nằm trong AGENTS.md cùng với các sở thích khác; meter chỉ báo con số.

## Thay đổi từ 0.2
| 0.2 | 0.3 | Lý do |
|---|---|---|
| Mode `structured` mặc định: profile quy trình, plan-gate, nhắc dừng ở 300k/350k | Bỏ. Mặc định là **`native`**: Claude Code nguyên bản + sở thích + meter + bộ nhớ | Prompt hệ thống của Claude Code là harness mà model được huấn luyện cùng. Quy trình viết tay của gon thì không |
| `route-subagent`: hạ implementer xuống Sonnet trừ khi có `#opus`, ép effort | Bỏ hook. Chỉ giữ mặc định Sonnet/high cho subagent built-in khi model không chọn (env), và **nói cho model biết** điều đó | Mặc định để tiết kiệm thì tốt; còn khi model đã cố ý chọn Opus thì đừng chặn |
| Hook chặn đọc file lớn | Bỏ | Claude Code tự chặn: `Read` từ chối file > 256 KB và file nhị phân; output Bash quá dài được lưu ra file |
| Hook nhắc context tự ra lệnh ở 300k/350k, chỉ ở structured | Ngưỡng 350k / trần 400k là ngân sách của bạn trong AGENTS.md. Meter ở mọi mode báo context so với hai mốc này; lúc vượt mốc thì báo ngay, và bạn nhận một dòng thông báo | Tách *luật* (của bạn, nằm một chỗ, sửa được) khỏi *số liệu* (của hook). Model biết vì sao phải dừng, nên dừng ở chỗ hợp lý thay vì dừng máy móc |
| `/slice` có khuôn cứng (≤5 file, tag model, ≤6 task/phiên) + `/run-plan` | `/slice` chỉ giữ thứ giúp việc nối được qua các phiên (checkbox, mỗi bước tự hiểu được). Bỏ `/run-plan` | Cách chia và giao việc là của model |
| `reviewer` "dùng sau mỗi task" | `reviewer` là lựa chọn, review được cả **plan trước khi code** | Ý tưởng từ elephant-goldfish-model: review trong cùng context không phải là mắt mới |
| AGENTS.md: "Reply in Vietnamese" | Mặc định làm và trả lời bằng **tiếng Anh**, kể cả khi bạn viết tiếng Việt. Muốn ngôn ngữ khác thì yêu cầu. Code, commit, comment luôn bằng tiếng Anh | Kit không gắn với một ngôn ngữ. Báo cáo giữa các agent (reviewer → model chính) không bị viết lại sang tiếng Việt, vốn tốn token hơn mà không ai đọc |
| Output của `gon`, installer, selftest chỉ có tiếng Việt | Hai ngôn ngữ **en / vi**, chọn theo chuẩn CLI: `GON_LANG` → `lang` trong config → locale hệ thống (`LANGUAGE`, `LC_ALL`, `LC_MESSAGES`, `LANG`) → tiếng Anh. `gon lang vi` để đặt | Không áp đặt ngôn ngữ. Kiểu gettext: chuỗi tiếng Anh nằm trong code, bản dịch ở `runtime/locales/vi.json`; test bắt bản dịch thiếu hoặc thừa |
| `gon report` không tách chi phí theo model | Có dòng **Chi phí theo model** (gồm cả subagent) | Trả lời thẳng câu "đẩy việc sang Sonnet có rẻ hơn không" |
| 8 hook; ở mode mặc định, hook chặn file lớn chạy node ở mỗi lần Read/Bash | 5 hook; meter chạy node ở **mọi** lời gọi tool (~50 ms mỗi lần, mới ở mode mặc định) | Đổi 50 ms lấy việc model thấy số liệu ở mọi mode |

## Cài / nâng cấp
```bash
git clone https://github.com/skiptest66/gon-kit && cd gon-kit
./install.sh --dry-run
./install.sh          # nâng cấp tại chỗ từ 0.1/0.2: giữ config, dọn hook/skill/khoá config cũ
gon doctor
gon selftest          # Claude Code thật + API giả: kiểm tra mọi cơ chế, ~5 giây, không tốn quota
```
Nếu bạn chưa sửa `~/.agents/AGENTS.md`, installer thay nó bằng bản mới. Nếu bạn đã sửa thì giữ nguyên, bản mới nằm ở `AGENTS.gon-new.md`.

Yêu cầu: Node ≥ 18 trong PATH của shell không tương tác, git (cho bench). Khuyến nghị duckdb và python3.

## Dùng hằng ngày
Cứ gõ `claude` như bình thường: đó là mode `native`. Statusline hiện `native Opus xhigh │ ctx 182k/350k │ $3.20 │ 5h 23% │ branch │ gon 0.3.0` (vàng khi qua ngưỡng, đỏ khi qua trần).

```bash
gon run free "sửa rollup quý"     # thí nghiệm: prompt ~200 từ thay prompt của Claude Code, tool gọn
gon run bare                      # như free nhưng chỉ Bash,Agent (sát FreeHand nhất)
gon mode free                     # đổi mode mặc định của `gon run`
gon lang vi                       # output của gon bằng tiếng Việt (en | vi | auto = theo locale)
```
Với việc kéo dài nhiều phiên: `/slice <mục tiêu>` viết plan vào `.agents/plans/`, `/wrap` ghi `.agents/progress.md` trước khi `/clear`. Phiên sau tự đọc cả hai.

## Thử nghiệm A/B: `gon bench`
`free` và `bare` có mặt để trả lời bằng số liệu một câu hỏi còn mở: prompt và bộ tool của Claude Code giúp hay cản model **trên việc của bạn**? (Ý tưởng từ [microsoft/FreeHand](https://github.com/microsoft/FreeHand); số liệu của họ do tác giả tự báo cáo, đo trên benchmark tác vụ terminal.)

```bash
gon bench docs/tasks/quarter-rollup.md --modes native,free,bare --runs 3 --model opus --effort xhigh \
  --allow "Bash(cargo *),Bash(pnpm *),Bash(docker compose exec *)" \
  --setup "pnpm install --frozen-lockfile" --budget 8
```
Mỗi lần chạy dùng một git worktree sạch từ HEAD, cùng model và effort, thứ tự xen kẽ. Bench ghi lại: verify đúng/sai (`scripts/verify` hoặc `--verify`), chi phí (tách theo model), phút, số turn, context đỉnh, prefix (context của call đầu), +/- dòng, số file, subagent theo model. Kết quả nằm trong `~/.agents/gon/bench/*.jsonl`.

Để có kết luận đáng tin:
1. Chọn 3–5 việc tiêu biểu, mỗi việc có tiêu chí đúng/sai chạy được.
2. Chạy `--runs 3` trở lên: kết quả của một lần chạy nhiễu hơn chênh lệch giữa các mode.
3. So theo thứ tự: verify pass, rồi $ và phút, rồi +/- dòng.
4. Thỉnh thoảng dùng `--keep` để tự đọc diff: số liệu không nói được code nào dễ đọc hơn.
5. `native` với `free` khác nhau ở prompt; `free` với `bare` khác nhau ở số tool. Chạy cả ba để tách hai tác động này.

`-p` không hỏi quyền được, nên lệnh nào agent cần chạy phải nằm trong `--allow`. `--yolo` bỏ qua mọi hỏi quyền: chỉ dùng trong container/VM, và không chạy được dưới root (Claude Code từ chối).

## Đánh giá dài hạn: `gon report`
`gon report --days 14` tách cột **Trước khi cài** và **Sau** theo từng mode đã dùng (gồm cả `structured` của 0.1/0.2 trong lịch sử). Báo cáo có context đỉnh, prefix, chi phí thật (tổng, trung vị mỗi phiên, theo model, đọc từ mục `cost-state` mà Claude Code ghi trong transcript) và số dòng +/− qua Edit/Write. Phiên bench không được tính.

## Cài xong có gì
```
~/.agents/AGENTS.md                 sở thích + bối cảnh + thông tin runtime + ngân sách phiên (nạp mọi phiên, ~0,7k token)
~/.agents/gon/                      hooks, statusline, CLI, templates, selftest, config.json, metrics.jsonl
~/.claude/agents/gon/               implementer (sonnet/high) · reviewer (opus/medium, chỉ đọc) · data-prober (sonnet/medium)
~/.claude/skills/                   /slice · /wrap (bạn gọi) · big-data (model tự gọi)
~/.claude/rules/gon-*.md            sở thích Rust / TS / React-Solid / SQL, chỉ nạp khi đụng file đuôi tương ứng
~/.claude/settings.json             5 hook (SessionStart, meter ×2, SubagentStop, SessionEnd), statusline,
                                    env subagent mặc định Sonnet/high, hỏi trước khi xoá volume/prune/force-push
```

## Tinh chỉnh (`~/.agents/gon/config.json`)
- `defaultMode`: mode của `gon run` khi không ghi rõ (`native` | `free` | `bare`)
- `lang`: ngôn ngữ của gon khi nói với *bạn* (`auto` | `en` | `vi`; mặc định `auto` = theo locale, không nhận ra thì tiếng Anh). `GON_LANG=vi` đè lên cho một lệnh. Model luôn nhận tiếng Anh; ngôn ngữ model trả lời bạn nằm trong AGENTS.md
- `context.softTokens` / `hardTokens`: ngưỡng và trần độ dài phiên (mặc định 350000 / 400000). Nâng cấp từ 0.1/0.2: giá trị bằng mặc định cũ được thay bằng mặc định mới, giá trị bạn tự đặt thì giữ
- `meter.everyTokens` / `everyMinutes`: sau tool call, meter chỉ in khi context tăng ≥ 20k hoặc sau 10 phút. Lúc bạn gửi prompt thì luôn in
- `free.tools` / `free.bareTools`: bộ tool của free / bare

## Giới hạn cần biết
- `gon selftest` kiểm *đường ống* (prompt, hook, meter, model của subagent) trên binary thật, nhưng model trong đó chạy theo kịch bản giả. Câu hỏi "mode nào làm việc tốt hơn" chỉ trả lời được bằng `gon bench` với model thật.
- Mỗi lần nâng cấp Claude Code, chạy lại `gon selftest`. Nếu định dạng hook thay đổi, bạn biết ngay chỗ nào hỏng.
- Statusline chỉ chạy ở phiên tương tác. Không có statusline thì meter đọc context từ transcript và không biết kích thước cửa sổ.
- Free mode chỉ là bản *gần đúng* của FreeHand: model không tự sửa được context, và mô tả tool của Claude Code vẫn còn.
- Thí nghiệm và số liệu chi tiết nằm ở `docs/research-notes.md`.
