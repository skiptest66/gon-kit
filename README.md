# gon-kit

Bộ cài cho Claude Code trên máy local, giúp agent làm việc **gọn**: subagent chạy đúng model, phiên không kéo dài vô hạn, plan chia nhỏ có điểm dừng, và dữ liệu lớn không bị đổ vào context. Bộ cài chỉ dùng file thường, hook bằng Node và các chuẩn mở (CLAUDE.md/AGENTS.md, Agent Skills, subagents), không có agent nào chạy nền.

## Vấn đề của bạn → cơ chế trong kit

| Vấn đề | Cơ chế | Ở đâu |
|---|---|---|
| Plan bằng Opus xhigh, rồi subagent code cũng chạy Opus xhigh | Hook `route-subagent` đặt `sonnet`/`high` khi Claude không chỉ định model. Agent `implementer` bị giới hạn ở sonnet trừ khi prompt có `#opus`. Opus gọi tường minh (vd. review cuối của superpowers) được giữ nguyên nhưng hạ xuống effort `medium`. Biến env `CLAUDE_CODE_SUBAGENT_MODEL=sonnet` làm lớp dự phòng. | `hooks/route-subagent.mjs`, `agents/gon/implementer.md` |
| Một phiên chạy rất dài, không biết khi nào dừng | Statusline hiện số token context. Vượt 100k thì Claude được nhắc chỉ làm xong việc hiện tại; vượt 150k thì phải `/wrap` ngay. Bạn chỉ thấy thông báo một lần cho mỗi mức. `/run-plan` luôn dừng ở ranh giới session của plan. | `hooks/context-nudge.mjs`, `statusline.mjs`, `/run-plan` |
| Plan và chia task chưa kỹ | Lần đầu Claude gọi ExitPlanMode, hook trả về một checklist 6 điểm (tag model, file, Done when, Verify, Stop after, chia session) để Claude tự soát và sửa plan rồi mới trình bạn. `/slice` viết plan theo mẫu có chia session. | `hooks/plan-gate.mjs`, `/slice` |
| Code vòng vèo: 3–4 hop mới tới logic, hàm dùng 1 chỗ vẫn tách, const tràn lan | Các luật "code shape" ngắn, luôn nạp, dành cho đúng những lỗi bạn kể. Ponytail lo phần *ít code*, kit lo phần *hình dạng code*. `reviewer` (context mới) chấm theo đúng các luật đó. | `~/.agents/AGENTS.md`, `agents/gon/reviewer.md` |
| Dữ liệu chục–trăm triệu dòng, dashboard, Excel → web, API tự tạo báo cáo | Agent `data-prober` (DuckDB) chỉ trả bản tóm tắt. Hook chặn việc `Read`/`cat` file dữ liệu lớn. Skill `big-data` có 3 tài liệu tham khảo (rollup/aggregation, query API mở, Excel → web) và script `xlsx_inventory.py` liệt kê sheet, table, pivot, chart, công thức và giá trị golden. | `agents/gon/data-prober.md`, `skills/big-data/` |
| Phiên mới phải đọc lại cả repo | Hook SessionStart nạp `.agents/progress.md` và task kế tiếp của plan. `/wrap` viết file đó trước khi đóng phiên. | `hooks/session-start.mjs`, `/wrap` |

## Yêu cầu
- Node.js ≥ 18 trong PATH của shell không tương tác, vì hook chạy bằng `node` (dùng nvm/Nix thì kiểm tra `bash -c 'command -v node'`)
- Claude Code ≥ 2.1.292 (để hook đặt được `effort` cho subagent; `gon doctor` sẽ kiểm tra)
- Khuyến nghị: `duckdb` CLI (cho data-prober), `python3` (cho xlsx_inventory.py)

## Cài
```bash
unzip gon-kit.zip && cd gon-kit
./install.sh --dry-run     # xem trước sẽ đổi gì
./install.sh               # cài (tự backup vào ~/.agents/gon/backups/)
gon doctor                 # kiểm tra + ước lượng token luôn nạp mỗi phiên
```
Sau đó khởi động lại Claude Code. Nếu `gon` chưa có trong PATH, thêm `export PATH="$HOME/.local/bin:$PATH"`.

Trình cài **không ghi đè** đồ của bạn. Nếu bạn đã có statusline, skill trùng tên, agent trùng tên hay `~/.agents/AGENTS.md`, nó giữ bản của bạn và in cảnh báo. Với `settings.json`, nó chỉ thêm hook, env và quy tắc `ask` của mình rồi ghi lại đã thêm gì. Chạy lại `./install.sh` để cập nhật. Gỡ: `./uninstall.sh` (thêm `--purge` để xoá cả metrics, backup và config).

## Cài xong có gì
```
~/.agents/AGENTS.md              luật chung (~45 dòng), import từ ~/.claude/CLAUDE.md
~/.agents/gon/                   hooks, statusline, CLI `gon`, config.json, metrics.jsonl
~/.claude/agents/gon/            implementer (sonnet/high) · reviewer (opus/medium, read-only) · data-prober (sonnet/medium)
~/.claude/skills/                /slice · /run-plan · /wrap  (chỉ bạn gọi, mô tả không nằm trong context) · big-data (Claude tự gọi)
~/.claude/rules/gon-*.md         luật Rust / TS / React-Solid / SQL, chỉ nạp khi Claude đụng file đuôi tương ứng
~/.claude/settings.json          + 7 hook, statusline, env subagent, hỏi trước khi xoá volume/prune/force-push
```

## Dùng cho một repo
```bash
cd ~/code/your-repo && gon init
```
Lệnh này tạo `AGENTS.md` (điền sẵn lệnh dev/test phát hiện được), `scripts/verify` (Rust: fmt + clippy + test; JS: lint + typecheck + test theo package manager trong lockfile; dừng ở bước lỗi đầu tiên và chỉ in 60 dòng cuối), `.agents/progress.md`, `.agents/plans/` và `.agents/decisions/`. Bạn sửa mục "What this is" và "Map" trong AGENTS.md (5 phút). Nếu test phải chạy trong container: `RUN="docker compose exec -T app" scripts/verify`.

## Hai cách làm việc (dùng thử cả hai)

**A. Giữ flow superpowers như cũ.** Brainstorm → writing-plans → subagent-driven-development vẫn chạy bình thường. Hook đứng giữa sẽ tự đặt model cho các subagent mà superpowers dispatch, nhắc khi context dài và chặn đọc file lớn.

**B. Flow gọn của kit**
```
/slice docs/spec-dashboard-doanh-thu.md   → plan trong .agents/plans/, mỗi task có [model], Verify, chia session
/run-plan                                 → chạy session 1 bằng implementer, reviewer chấm, rồi DỪNG
/wrap  rồi /clear                         → ghi progress.md, mở phiên mới
/run-plan                                 → session 2…
```
Lập plan bằng Opus xhigh là hợp lý. Khi `/run-plan`, phần code đi qua implementer (sonnet), còn phiên chính chỉ điều phối nên context tăng chậm.

## Đánh giá sau 1–2 tuần
```bash
gon report --days 14
```
Lệnh này đọc trực tiếp transcript trong `~/.claude/projects/`, nên có số liệu **trước khi cài** để so luôn mà không phải chờ. Các chỉ số in ra: số phiên, context đỉnh (trung vị/p90), % phiên vượt 100k, lượt gọi và output token theo model ở main và ở subagent, % lượt subagent chạy trên Opus. Phần "sau khi cài" có thêm số lần hook sửa model, số lần nhắc context, số lần plan-gate chạy và số lần chặn đọc file lớn.

Nên nhìn vào:
- **% lượt subagent trên opus**: mục tiêu gần 0, trừ review cuối.
- **Context đỉnh p90 và % phiên vượt 100k**: phải giảm rõ.
- **Chất lượng**: số lần bạn phải sửa tay sau `/run-plan`, và reviewer có bắt được lỗi thật không. Phần này `gon report` không đo được, bạn ghi lại vài dòng.

Muốn thấy USD thì thêm giá (USD/1M token) vào `~/.agents/gon/config.json`:
```json
"prices": { "opus": { "input": 0, "cacheRead": 0, "cacheWrite": 0, "output": 0 }, "sonnet": { ... } }
```

## Tinh chỉnh (`~/.agents/gon/config.json`)
- `context.softTokens` / `hardTokens`: ngưỡng nhắc (mặc định 100k / 150k)
- `routing.fillMissing`: model/effort mặc định cho từng loại subagent built-in (`general-purpose`, `claude`, `Explore`)
- `routing.cap`: trần model theo agent (`implementer: sonnet`). Thêm `"general-purpose": "sonnet"` nếu muốn cấm hẳn Opus cho subagent.
- `routing.effortByModel`: effort khi subagent chạy khác model với phiên chính
- `bigFile.maxMB`: ngưỡng chặn đọc file dữ liệu (mặc định 5 MB)
- `planGate.enabled`: tắt checklist plan nếu thấy phiền

Luật trong `~/.agents/AGENTS.md` là của bạn, cứ sửa thẳng (mặc định trả lời bằng tiếng Việt, code và commit bằng tiếng Anh). Trình cài sẽ không ghi đè bản bạn đã sửa.

## Giới hạn cần biết
- Hook được kiểm thử bằng input giả theo đúng schema trong tài liệu Claude Code (`node --test test/*.test.mjs`), chưa qua phiên thật trên máy bạn. Lần đầu dùng, hãy xem `~/.agents/gon/metrics.jsonl` để chắc hook có chạy.
- Định dạng transcript không phải API công khai, nên số trong `gon report` là ước lượng. So trước và sau thì vẫn đáng tin hơn là đọc từng con số tuyệt đối.
- Plan-gate tốn thêm một lượt mỗi plan (trong vòng 30 phút chỉ chạy một lần).
- Hook đọc/ghi trong `~/.agents/gon/`, không gửi gì ra mạng.
