---
paths:
  - "**/*.rs"
  - "**/Cargo.toml"
---
# Rust (gon-kit)
- Errors: `thiserror` in libraries, `anyhow` in binaries. Add `.context()` at IO boundaries, not on every `?`.
- No `.unwrap()` / `.expect()` outside tests, except for proven invariants with a one-line comment saying why.
- Concrete types and plain functions first. A trait or generic parameter needs ≥2 real implementations or a test fake at an IO boundary.
- Async: never hold a lock across `.await`. Run DuckDB calls and CPU-heavy aggregation in `tokio::task::spawn_blocking`.
- Stream large results (row streams, Arrow `RecordBatch`). Never collect 1e7 rows into a `Vec`.
- Verify default: `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test` unless the project's `scripts/verify` says otherwise.
