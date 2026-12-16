# gon-kit 0.3.2

Bộ cài cho Claude Code trên máy local, giờ có **ba mode** để bạn tự kiểm chứng một câu hỏi: harness (prompt dài, workflow, luật dừng, cổng kiểm plan…) giúp model hay trói model?

- **structured**: v0.1 như cũ. Plan có tag model, plan-gate, nhắc dừng ở 300k/350k token, chặn đọc file dữ liệu lớn, implementer bị giới hạn ở sonnet.
- **native**: Claude Code nguyên bản (system prompt và tool đầy đủ) + meter. Không profile, không plan-gate, không nhắc dừng, không giới hạn subagent: như mode mặc định của 0.3.0.
- **free**: học theo [microsoft/FreeHand](https://github.com/microsoft/FreeHand). System prompt của Claude Code được thay bằng một bản mô tả runtime khoảng 240 từ, bộ tool thu gọn, và model thấy một **meter** (context, chi phí, subagent, thời gian). Mọi quyết định còn lại là của model: không plan-gate, không luật dừng, không chặn.

Và `gon bench` để so hai mode trên **việc thật trong repo của bạn**, thay vì tin benchmark của người khác.

## Học gì từ FreeHand, và cái gì không chép được

FreeHand giữ phía model cực nhỏ: khoảng 200 từ mô tả, một tool `bash`, model tự đặt timeout, tự sửa transcript của chính nó, và mỗi lượt thấy một dòng meter. Phía con người thì vẫn đầy đủ. Tác giả cũng nói rõ là với model yếu, harness truyền thống vẫn tốt hơn.

| Ý của FreeHand | Trong gon free |
|---|---|
| Prompt mô tả, không có luật | ✓ `--system-prompt` thay toàn bộ system prompt của Claude Code bằng `profiles/free-system.md` (điền cwd, ngày, tool, budget) |
| Ít tool | Gần giống: `Bash,Read,Edit,Write,Agent,Skill,ExitPlanMode,WebFetch,WebSearch`. Giữ Edit/Write để bạn vẫn xem được diff và `/rewind` được (sửa bằng bash thì checkpoint không ghi lại). Giữ WebFetch/WebSearch để subagent có cùng bộ tool ở cả hai mode. Muốn giống hẳn FreeHand thì sửa `free.tools` |
| Model tự đặt timeout | ✓ Có sẵn trong Bash tool của Claude Code (timeout, chạy nền) |
| Meter sau mỗi lượt | ✓ Hook PostToolUse in dòng `[meter]` khi context tăng ≥10k hoặc mỗi 5 phút; thêm một dòng mỗi lần bạn gửi prompt |
| Model tự sửa context của nó | ✗ Claude Code không cho model sửa transcript. Model chỉ kiểm soát được thứ đi *vào* context (cắt output, giao subagent, ghi `.agents/progress.md`). Claude Code vẫn tự compact gần 367K trên model 1M |
| Không có hook chặn | ✓ Ở free, model chính không bị chặn file lớn và không qua plan-gate. Vẫn giữ quy tắc *hỏi trước* khi xoá volume/prune/force-push, vì đó là ranh giới an toàn của bạn, không phải chiến lược |

**Giữ nguyên ở cả hai mode** (vì là sở thích/yêu cầu của bạn, không phải cách làm): model làm việc bằng tiếng Anh theo mặc định (trả lời bằng ngôn ngữ khác khi bạn yêu cầu, hoặc khi mở phiên bằng `gon run --lang vi`), các luật code shape, dữ liệu phải aggregate trong engine, subagent built-in mặc định chạy Sonnet khi model không chỉ định. Subagent (implementer, reviewer, data-prober) vẫn giữ prompt có cấu trúc, đúng với kết quả của FreeHand: model rẻ hơn thì cần khung.

## Ba mode

| | structured | native | free |
|---|---|---|---|
| Mở bằng | `claude` hoặc `gon run structured` | `gon run native` | `gon run free` |
| System prompt | Của Claude Code + profile structured (SessionStart) | Của Claude Code | ~240 từ mô tả runtime (`profiles/free-system.md`) |
| Tool | Đầy đủ | Đầy đủ | `free.tools` trong config |
| Context | Nhắc khi qua 300k (làm xong việc đang dở), 300k–350k (phải `/wrap`) | Meter: chỉ báo số, model tự quyết | Meter: chỉ báo số, model tự quyết |
| Plan | Plan-gate checklist 6 điểm trước khi trình | Model tự quyết | Model tự quyết |
| File dữ liệu lớn | Chặn `Read`/`cat` file >5 MB | Như free | Không chặn model chính; subagent vẫn bị chặn |
| Subagent | Mặc định sonnet; implementer bị giới hạn ở sonnet trừ khi có `#opus` | Như free | Mặc định sonnet khi bỏ trống; chọn tường minh thì giữ nguyên |
| Bộ nhớ | `.agents/progress.md` + task kế tiếp được nạp đầu phiên | Như structured | Như structured |

### Subagent (Sonnet/Haiku) trong free mode
- **System prompt không đổi.** Subagent luôn chạy prompt riêng của nó (định nghĩa agent + thông tin môi trường), không dùng system prompt của phiên chính, nên việc thay prompt ở free không chạm tới chúng. Ngoại lệ là *fork*: fork thừa hưởng prompt và model của phiên chính (Opus), nên không bao giờ chạy Sonnet/Haiku.
- **Hook:** hook của tool cũng chạy bên trong subagent. Meter chỉ gửi cho model chính, và chặn đọc file lớn vẫn áp dụng cho subagent ở cả hai mode (model rẻ hơn thì giữ khung).
- **Tool:** subagent nào không khai `tools` (implementer, general-purpose) sẽ thừa hưởng bộ tool của phiên chính, tức là bị thu gọn theo `free.tools`. Với implementer, data-prober và reviewer thì không mất gì đáng kể (chúng chỉ cần Bash/Read/Edit/Write). Từ 0.2.2, `free.tools` mặc định có sẵn `WebFetch,WebSearch`, nên subagent general-purpose có cùng bộ tool hữu ích ở cả hai mode; đổi lại, model chính cũng có hai tool đó. Bỏ hai tool này khỏi `free.tools` nếu muốn sát FreeHand hơn.

Ngưỡng **300k / 350k** nằm ngay dưới điểm Claude Code tự compact trên model 1M (khoảng 367K), nên phiên được bàn giao gọn trước khi bị nén.

## Cài / nâng cấp
```bash
unzip gon-kit-0.2.0.zip && cd gon-kit
./install.sh --dry-run
./install.sh          # nâng cấp từ 0.1 tại chỗ: giữ config của bạn, nâng 100k/150k → 300k/350k
gon doctor
```
Nếu bạn chưa sửa `~/.agents/AGENTS.md`, nó được thay bằng bản 0.2 (chỉ còn sở thích; luật chiến lược chuyển sang profile structured). Nếu bạn đã sửa thì giữ nguyên, bản mới nằm ở `AGENTS.gon-new.md`.

Yêu cầu: Node ≥ 18 trong PATH của shell không tương tác, Claude Code ≥ 2.1.292, git (cho bench). Khuyến nghị duckdb và python3.

## Dùng hằng ngày
```bash
gon run native                    # Claude Code nguyên bản + meter
gon run free                      # phiên free trong thư mục hiện tại
gon run free "sửa rollup quý"      # kèm prompt; mọi tham số khác được chuyển thẳng cho claude
gon run                           # theo mode mặc định (gon mode free | native | structured)
gon run --lang vi                 # model trả lời tiếng Việt trong phiên này (code, commit, comment vẫn tiếng Anh)
gon lang [auto|en|vi]             # xem / đổi ngôn ngữ đầu ra của gon (en, vi hoặc theo locale)
alias cf='gon run free'           # nếu thích
```
Statusline hiện mode (`struct`/`native`/`free`), model, effort, `ctx 182k/350k`, nhánh git và bản gon-kit (`gon 0.3.1`).

## Thử nghiệm A/B: `gon bench`
Chạy cùng một việc ở từng mode, mỗi lần trên một git worktree sạch từ HEAD, dùng cùng model và effort, thứ tự xen kẽ để bớt thiên lệch:
```bash
gon bench docs/tasks/quarter-rollup.md --runs 3 --model opus --effort xhigh \
  --allow "Bash(cargo *),Bash(pnpm *),Bash(docker compose exec *)" \
  --setup "pnpm install --frozen-lockfile" --budget 8
```
Mỗi lần chạy ghi lại: verify đúng/sai (`scripts/verify` hoặc `--verify`), $, phút, số turn, context đỉnh, **prefix** (context của call đầu = system prompt + tool + hướng dẫn), +/- dòng code, số file, subagent theo model. Kết quả nằm trong `~/.agents/gon/bench/*.jsonl`.

Quy trình gợi ý để có kết luận đáng tin:
1. Chọn 3–5 việc tiêu biểu, mỗi việc có tiêu chí đúng/sai chạy được (test, verify, golden number). Ví dụ: một rollup quý trên dữ liệu mẫu, một endpoint query DSL, một màn Excel → web, một lần refactor bỏ lớp pass-through.
2. `--runs 3` trở lên cho mỗi việc. Kết quả của một lần chạy thì nhiễu nhiều hơn chênh lệch giữa hai mode.
3. So theo thứ tự: verify pass trước, rồi $ và phút, rồi +/- dòng. Số dòng thêm ít hơn mà verify vẫn qua đúng là "code gọn" mà bạn muốn.
4. Mở `--keep` vài lần để tự đọc diff: số liệu không nói được code nào dễ đọc hơn.

`-p` không hỏi quyền được, nên lệnh nào agent cần chạy phải nằm trong `--allow` (hoặc trong allow rule của bạn). `--yolo` bỏ qua mọi hỏi quyền: chỉ dùng trong container/VM.

## Đánh giá dài hạn: `gon report`
`gon report --days 14` giờ tách cột **Trước khi cài · Sau · structured · Sau · free** (phiên bench không tính). Có thêm dòng "Call đầu tiên (prefix)", cho thấy mỗi mode tốn bao nhiêu token trước khi model đọc việc.

## Vấn đề ban đầu → cơ chế (cả hai mode trừ khi ghi khác)
| Vấn đề | Cơ chế |
|---|---|
| Subagent code chạy Opus xhigh | Built-in subagent không chỉ định model → sonnet (hook + `CLAUDE_CODE_SUBAGENT_MODEL`). structured: implementer bị giới hạn ở sonnet; meter của free cho model thấy subagent đang chạy model nào |
| Phiên dài không biết dừng | structured: nhắc ở 300k/350k + `/run-plan` dừng ở ranh giới session. free: meter + budget 350k, model tự quyết |
| Plan chưa kỹ | structured: plan-gate + `/slice`. free: không can thiệp (để kiểm chứng xem có cần không) |
| Code vòng vèo | Luật code shape trong `~/.agents/AGENTS.md` (cả hai mode) + reviewer |
| Dữ liệu lớn | `data-prober`, skill `big-data`, `xlsx_inventory.py` (cả hai); chặn đọc file lớn chỉ ở structured |

## Cài xong có gì
```
~/.agents/AGENTS.md                 sở thích chung (cả hai mode), import từ ~/.claude/CLAUDE.md
~/.agents/gon/profiles/             structured.md (nạp ở structured) · free-system.md (system prompt của free)
~/.agents/gon/                      hooks, statusline, CLI gon, config.json, metrics.jsonl, bench/
~/.claude/agents/gon/               implementer (sonnet/high) · reviewer (opus/medium) · data-prober (sonnet/medium)
~/.claude/skills/                   /slice · /run-plan · /wrap (bạn gọi) · big-data (model tự gọi)
~/.claude/rules/gon-*.md            luật Rust / TS / React-Solid / SQL theo đuôi file
~/.claude/settings.json             8 hook (meter: chỉ model chính ở free; plan-gate: chỉ structured; chặn file lớn: structured + subagent của free), statusline, env, hỏi trước thao tác phá dữ liệu
```

## Tinh chỉnh (`~/.agents/gon/config.json`)
- `defaultMode`: mode của `gon run` khi không ghi rõ
- `lang`: ngôn ngữ đầu ra của gon (`auto` | `en` | `vi`; `GON_LANG` ghi đè). Chỉ là chữ gon hiển thị cho bạn: model luôn nhận tiếng Anh
- `context.softTokens` / `hardTokens`: 300000 / 350000 (budget trong meter của free = hardTokens)
- `meter.everyTokens` / `everyMinutes`: tần suất dòng meter ở free (mặc định 10k / 5 phút)
- `free.tools`: bộ tool của free. Thử `"Bash,Agent"` nếu muốn sát FreeHand nhất
- `routing.*`, `bigFile.*`, `planGate.*`: như 0.1 (chỉ áp dụng ở structured, trừ `fillMissing`)

## Giới hạn cần biết
- Các con số của FreeHand là do tác giả tự báo cáo, đo trên benchmark tác vụ terminal, không phải phiên làm việc có người cùng tham gia trong repo của bạn. `gon bench` có mặt vì lý do đó.
- Free mode trong Claude Code chỉ là bản *gần đúng* của FreeHand: model không tự sửa được context, và mô tả các tool của Claude Code (nằm ngoài system prompt) vẫn còn.
- Hook và launcher được kiểm thử bằng input giả và một `claude` giả (`node --test test/*.test.mjs`), chưa qua phiên thật. Lần đầu dùng `gon run free`, hãy hỏi model "system prompt của bạn nói gì về tool?" để chắc prompt đã được thay, và xem `~/.agents/gon/metrics.jsonl` có ghi `"mode":"free"`.
- Free tắt chặn đọc file lớn. Với dữ liệu thật, dùng free trong repo có dữ liệu mẫu nhỏ trước.
