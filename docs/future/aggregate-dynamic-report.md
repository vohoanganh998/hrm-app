# Planned feature: Aggregate / Dynamic Report

> Status: Out of V1 · Moved from HR Orbit runtime · 2026-07-26

## Summary

Sinh MongoDB aggregate pipeline cho báo cáo động (Dynamic Report), không ghi file — user copy pipeline vào setup report.

## Đã từng có trong app

- Checkbox **Dynamic Report** trên Agent Chat
- Analyze mode `aggregateMode`: chỉ quét Staff + User Controllers
- Flow READY → **Thực hiện Task** → `generateAggregatePipeline`
- AI gợi ý `suggestAggregate` khi task giống báo cáo động
- Constants `AGGREGATE_CONTROLLER_DIR_GROUPS`

## Vì sao cắt khỏi V1

AI Coding IDE V1 chỉ output **Code Patch**. Aggregate Builder / Dynamic Report nằm ngoài scope (`docs/00_VISION.md`).

## Khi nào xem lại

Khi V1 coding flow ổn định và product chủ động mở rộng sang report tooling.
