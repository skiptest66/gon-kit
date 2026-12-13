# gon-kit 0.3.0

> **Mới ở 0.3:** các cơ chế chính (trừ statusline và plan-gate, vốn chỉ chạy khi tương tác) đã được kiểm chứng trên binary Claude Code thật (2.1.345), chạy với một API giả ở localhost nên không tốn quota. Bạn tự chạy lại được trên máy mình bằng `gon selftest` (~5 giây). Chi tiết thí nghiệm nằm ở `docs/research-notes.md`.

Bộ cài cho Claude Code trên máy local, giờ có **hai mode** để bạn tự kiểm chứng một câu hỏi: harness (prompt dài, workflow, luật dừng, cổng kiểm plan…) giúp model hay trói model?

- **structured**: v0.1 như cũ. Plan có tag model, plan-gate, nhắc dừng ở 300k/350k token, implementer bị giới hạn ở sonnet.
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
| Không có hook chặn | ✓ Ở free, model chính không qua plan-gate. Vẫn giữ quy tắc *hỏi trước* khi xoá volume/prune/force-push, vì đó là ranh giới an toàn của bạn, không phải chiến lược |

**Giữ nguyên ở cả hai mode** (vì là sở thích/yêu cầu của bạn, không phải cách làm): trả lời tiếng Việt, các luật code shape, dữ liệu phải aggregate trong engine, subagent built-in mặc định chạy Sonnet khi model không chỉ định. Subagent (implementer, reviewer, data-prober) vẫn giữ prompt có cấu trúc, đúng với kết quả của FreeHand: model rẻ hơn thì cần khung.

## Hai mode

| | structured | free |
|---|---|---|
| Mở bằng | `claude` hoặc `gon run structured` | `gon run free` |
| System prompt | Của Claude Code + profile structured (SessionStart) | ~240 từ mô tả runtime (`profiles/free-system.md`) |
| Tool | Đầy đủ | `free.tools` trong config |
| Context | Nhắc khi qua 300k (làm xong việc đang dở), 300k–350k (phải `/wrap`) | Meter: chỉ báo số, model tự quyết |
| Plan | Plan-gate checklist 6 điểm trước khi trình | Model tự quyết |
| File dữ liệu lớn | Claude Code tự chặn (xem dưới). Hook chặn của gon tắt mặc định; nếu bật thì áp dụng cho structured | Như structured; nếu bật thì chỉ áp dụng cho subagent |
| Subagent | Mặc định sonnet; implementer bị giới hạn ở sonnet trừ khi có `#opus` | Mặc định sonnet khi bỏ trống; chọn tường minh thì giữ nguyên |
| Bộ nhớ | `.agents/progress.md` + task kế tiếp được nạp đầu phiên | Như structured |

### Subagent (Sonnet/Haiku) trong free mode
- **System prompt không đổi.** Subagent luôn chạy prompt riêng của nó (định nghĩa agent + thông tin môi trường), không dùng system prompt của phiên chính, nên việc thay prompt ở free không chạm tới chúng. Ngoại lệ là *fork*: fork thừa hưởng prompt và model của phiên chính (Opus), nên không bao giờ chạy Sonnet/Haiku.
- **Hook:** hook của tool cũng chạy bên trong subagent. Meter chỉ gửi cho model chính (đã kiểm chứng: request của subagent không có dòng `[meter]`).
- **Tool:** subagent nào không khai `tools` (implementer, general-purpose) thừa hưởng bộ tool của phiên chính, tức là bị thu gọn theo `free.tools` (đã kiểm chứng: ở free, subagent nhận đúng 9 tool như phiên chính). Với implementer, data-prober và reviewer thì không mất gì đáng kể (chúng chỉ cần Bash/Read/Edit/Write). Từ 0.2.2, `free.tools` mặc định có sẵn `WebFetch,WebSearch`, nên subagent general-purpose có cùng bộ tool hữu ích ở cả hai mode; đổi lại, model chính cũng có hai tool đó. Bỏ hai tool này khỏi `free.tools` nếu muốn sát FreeHand hơn.

### Đã kiểm chứng trên Claude Code 2.1.345 (binary thật, API giả)
| Cơ chế | Kết quả |
|---|---|
| `--system-prompt` của `gon run free` | Thay hẳn prompt: 7.2k → 1.7k ký tự. CLAUDE.md, skill, agent vẫn được nạp |
| Prefix của call đầu (system + tool + hướng dẫn) | structured 55k ký tự · free 32k (−42%) · bare 18k (−67%); khoảng 14k / 8k / 4,5k token |
| Subagent built-in không ghi model | Chạy sonnet, effort high (cả hai mode) |
| implementer gọi kèm `model: "opus"` | structured: hạ xuống sonnet · free: giữ opus |
| Meter | Tới model chính sau tool call; không lọt vào subagent |
| Profile structured, progress.md | Nạp lúc bắt đầu, sau compact và khi resume, không bị nhân đôi |
| Nhắc ở 300k / 350k | Đúng ngưỡng; sau `/compact` không nhắc nhầm theo số cũ |
| Chi phí trong `gon report` / `bench` | Lấy từ chính Claude Code (gồm cả subagent), không cần tự nhập bảng giá |

Claude Code **tự** chặn đọc dữ liệu lớn: `Read` từ chối file > 256 KB và file nhị phân (xlsx, parquet…); output Bash quá dài được lưu ra file, model chỉ nhận ~2 KB xem trước. Vì vậy từ 0.3, hook chặn file lớn của gon **tắt mặc định**, đỡ phải chạy thêm một tiến trình node cho mỗi lần Read/Bash. Muốn lời khuyên "dùng duckdb" khi agent đụng file dữ liệu thì đặt `bigFile.enabled: true` rồi chạy lại `./install.sh`.

Ngưỡng **300k / 350k** nằm ngay dưới điểm Claude Code tự compact trên model 1M (khoảng 367K), nên phiên được bàn giao gọn trước khi bị nén.

## Cài / nâng cấp
```bash
unzip gon-kit-0.3.0.zip && cd gon-kit
./install.sh --dry-run
./install.sh          # nâng cấp tại chỗ từ 0.1/0.2: giữ config của bạn
gon doctor
gon selftest          # Claude Code thật + API giả: kiểm tra mọi cơ chế, không tốn quota
```
Nếu bạn chưa sửa `~/.agents/AGENTS.md`, nó được thay bằng bản 0.2 (chỉ còn sở thích; luật chiến lược chuyển sang profile structured). Nếu bạn đã sửa thì giữ nguyên, bản mới nằm ở `AGENTS.gon-new.md`.

Yêu cầu: Node ≥ 18 trong PATH của shell không tương tác, Claude Code ≥ 2.1.292, git (cho bench). Khuyến nghị duckdb và python3.

## Dùng hằng ngày
```bash
gon run free                      # phiên free trong thư mục hiện tại
gon run free "sửa rollup quý"      # kèm prompt; mọi tham số khác được chuyển thẳng cho claude
gon run bare                      # free nhưng chỉ có Bash,Agent (sát FreeHand nhất; mất diff/rewind của Edit)
gon run                           # theo mode mặc định (gon mode free | gon mode structured)
alias cf='gon run free'           # nếu thích
```
Statusline hiện mode (`free`/`struct`), model, effort và `ctx 182k/350k`.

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
5. Muốn tách tác động của *prompt ngắn* khỏi tác động của *ít tool*: `--modes structured,free,bare`. Ablation của FreeHand gộp hai yếu tố này làm một.

`-p` không hỏi quyền được, nên lệnh nào agent cần chạy phải nằm trong `--allow` (hoặc trong allow rule của bạn). `--yolo` bỏ qua mọi hỏi quyền: chỉ dùng trong container/VM, và **không chạy được dưới root** (Claude Code từ chối), nên container phải dùng user thường. Ở `-p`, ExitPlanMode bị tắt, nên bench không đo được bước duyệt plan.

## Đánh giá dài hạn: `gon report`
`gon report --days 14` tách cột **Trước khi cài · Sau · structured · Sau · free** (phiên bench không tính). Có dòng "Call đầu tiên (prefix)", **chi phí thật** (tổng và trung vị mỗi phiên, gồm cả subagent, đọc từ `cost-state` mà Claude Code ghi trong transcript) và số dòng +/− qua Edit/Write.

## Vấn đề ban đầu → cơ chế (cả hai mode trừ khi ghi khác)
| Vấn đề | Cơ chế |
|---|---|
| Subagent code chạy Opus xhigh | Built-in subagent không chỉ định model → sonnet (hook + `CLAUDE_CODE_SUBAGENT_MODEL`). structured: implementer bị giới hạn ở sonnet; meter của free cho model thấy subagent đang chạy model nào |
| Phiên dài không biết dừng | structured: nhắc ở 300k/350k + `/run-plan` dừng ở ranh giới session. free: meter + budget 350k, model tự quyết |
| Plan chưa kỹ | structured: plan-gate + `/slice`. free: không can thiệp (để kiểm chứng xem có cần không) |
| Code vòng vèo | Luật code shape trong `~/.agents/AGENTS.md` (cả hai mode) + reviewer |
| Dữ liệu lớn | `data-prober`, skill `big-data`, `xlsx_inventory.py` (cả hai); Claude Code tự chặn đọc file lớn/nhị phân |

## Cài xong có gì
```
~/.agents/AGENTS.md                 sở thích chung (cả hai mode), import từ ~/.claude/CLAUDE.md
~/.agents/gon/profiles/             structured.md (nạp ở structured) · free-system.md (system prompt của free)
~/.agents/gon/                      hooks, statusline, CLI gon, config.json, metrics.jsonl, bench/
~/.claude/agents/gon/               implementer (sonnet/high) · reviewer (opus/medium) · data-prober (sonnet/medium)
~/.claude/skills/                   /slice · /run-plan · /wrap (bạn gọi) · big-data (model tự gọi)
~/.claude/rules/gon-*.md            luật Rust / TS / React-Solid / SQL theo đuôi file
~/.claude/settings.json             7 hook (8 nếu bật chặn file lớn; meter: chỉ model chính ở free; plan-gate: chỉ structured), statusline, env, hỏi trước thao tác phá dữ liệu
```

## Tinh chỉnh (`~/.agents/gon/config.json`)
- `defaultMode`: mode của `gon run` khi không ghi rõ
- `context.softTokens` / `hardTokens`: 300000 / 350000 (budget trong meter của free = hardTokens)
- `meter.everyTokens` / `everyMinutes`: tần suất dòng meter ở free (mặc định 10k / 5 phút)
- `free.tools`: bộ tool của free · `free.bareTools`: bộ tool của bare (mặc định `Bash,Agent`)
- `bigFile.enabled`: bật hook chặn file lớn (mặc định tắt; chạy lại `./install.sh` sau khi đổi)
- `routing.*`, `planGate.*`: như 0.1 (chỉ áp dụng ở structured, trừ `fillMissing`)

## Giới hạn cần biết
- Các con số của FreeHand là do tác giả tự báo cáo, đo trên benchmark tác vụ terminal, không phải phiên làm việc có người cùng tham gia trong repo của bạn. `gon bench` có mặt vì lý do đó.
- Free mode trong Claude Code chỉ là bản *gần đúng* của FreeHand: model không tự sửa được context, và mô tả các tool của Claude Code (nằm ngoài system prompt) vẫn còn.
- `gon selftest` kiểm chứng *đường ống* (hook, prompt, routing, meter) trên binary thật, nhưng model trong đó là kịch bản giả. Câu hỏi "free có làm việc tốt hơn không" vẫn chỉ trả lời được bằng `gon bench` với model thật.
- Mỗi lần nâng cấp Claude Code, chạy lại `gon selftest`: nếu định dạng hook thay đổi, bạn biết ngay chỗ nào hỏng.
- Statusline và plan-gate chỉ chạy ở phiên tương tác, nên selftest (dùng `-p`) không kiểm được hai thứ này.
