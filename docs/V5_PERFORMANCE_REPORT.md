# RouteShield NER V5 — End-to-End Performance Report

## Measured Browser, Routing, Extraction & Model Latencies

| Measurement | Observed Value | Method / Scope |
|---|---:|---|
| PBF Essential Services Extraction (`11,267` facilities) | `~4.9 s` (`3.0–5.0 s` C++ KeyFilter) | `osmium.FileProcessor` over `north-eastern-zone` + `eastern-zone` PBFs -> SQLite FTS5/R*Tree + JSON |
| SQLite Offline Places DB Size (`data/v5/ner_places_v5.sqlite`) | `7,376,896` bytes (`7.04 MiB`) | Verified SHA-256 `91138064...` |
| Classifier Artifact Size (`routeshield-intent-clf-v5.json`) | `1,125,254` bytes (`1.125 MiB`) | Pure JS browser JSON weights, Workbox precached |
| Classifier Intent Inference (Python eval, `n=920`) | `0.103 ms` / query (`59.1 MB` peak RSS) | Balanced TF-IDF + LogisticRegression |
| Quantized Fused `Qwen2.5-0.5B-4bit` Inference (Apple M2) | `225.5 ms` / query (`790.7 MB` RSS, `1.09 s` cold load) | MLX Metal GPU vs `640.5 ms` on 1.5B |
| Vite Production Bundle (`vite build`) | `3.55 s` (`26` Workbox entries, `9701.67 KiB`) | Precaches fonts, UI, and local intent model |
| Chromium Initial Home Load (`1280x800`, Playwright) | `11,094 ms` | Includes first `/api/v1/roads` 14k-edge corridor render |
| Zero-Connectivity Offline Route (`Guwahati -> Imphal`, `467.7 km`) | `87.1 ms` Web Worker (`2,421 ms` Playwright end-to-end UI settle) | `ner-all` (`71,129` edges, 451 -> 125 consolidated steps) |
| Offline Assistant Queries (`search_along_route` / `find_reachable_hospital` + UI render) | `726.3–763.5 ms` total roundtrip | Includes road-verified A* detour evaluation over 11,267 places |
| Responsive Horizontal Overflow (Desktop `1280px` & Mobile `390px`) | `0 px` | Measured cleanly in Playwright (`desktopOverflowPx: 0`, `mobileOverflowPx: 0`) |
