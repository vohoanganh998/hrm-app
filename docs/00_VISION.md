# AI Coding IDE - V1 Vision

> Version: 1.0
> Status: Locked
> Last Updated: 2026-07-26

---

# 1. Vision

AI Coding IDE là một ứng dụng Desktop giúp lập trình viên làm việc với source code thông qua AI.

Người dùng chỉ cần mô tả yêu cầu bằng ngôn ngữ tự nhiên.

Hệ thống sẽ:

- Hiểu project
- Xây dựng context phù hợp
- Giao việc cho AI
- Sinh code
- Cho phép người dùng review
- Apply code vào project

V1 chỉ tập trung giải quyết bài toán Coding.

---

# 2. Goal

Hoàn thành một AI Coding IDE có thể hỗ trợ lập trình viên chỉnh sửa source code một cách chính xác, nhanh và có kiểm soát.

---

# 3. Scope

## Bao gồm

- Open Project
- Project Management
- Scan Project
- Search File
- Build Context
- AI Coding
- Code Review
- Apply Patch
- Task History
- Settings

---

## Không bao gồm

- Dynamic Export
- Dynamic Report
- Aggregate Builder
- Mongo workspace / Mongo query tools
- Workflow Builder
- Formula Builder
- Validation Builder
- Config Builder
- Insert Database
- Low-code / No-code
- Automation Platform

Các ý tưởng trên sẽ được lưu trong:

docs/future/

(ví dụ: `docs/future/aggregate-dynamic-report.md`, `docs/future/mongo-workspace.md`)

và không thuộc phạm vi của V1.

---

# 4. Core Philosophy

Node là trung tâm của hệ thống.

AI chỉ là người thực hiện công việc.

AI không điều phối workflow.

AI không quyết định kiến trúc.

AI không tự ý thực hiện hành động.

Mọi workflow đều do Node điều phối.

---

# 5. Output

V1 chỉ có một Output duy nhất.

Code Patch.

Không có bất kỳ loại Output nào khác.

---

# 6. Human In The Loop

Mọi thay đổi source code đều phải được người dùng xem trước.

Không Auto Apply.

Không Auto Commit.

Không Auto Push.

---

# 7. Success Criteria

V1 được coi là hoàn thành khi người dùng có thể:

1. Mở Project

2. Nhập Task

3. Hệ thống tự tìm Context

4. AI sinh Code

5. Người dùng Review

6. Apply Patch

Nếu hoàn thành toàn bộ quy trình trên thì V1 hoàn thành.

Không bổ sung thêm tính năng ngoài Scope.

---

# 8. Project Principles

Principle 1

Node là bộ não.

---

Principle 2

AI chỉ Coding.

---

Principle 3

Mỗi module chỉ có một trách nhiệm.

---

Principle 4

Không để AI điều phối Workflow.

---

Principle 5

Không để UI giao tiếp trực tiếp với AI.

---

Principle 6

Ưu tiên kiến trúc đơn giản hơn kiến trúc thông minh.

---

Principle 7

Hoàn thành V1 quan trọng hơn thêm tính năng mới.

---

# 9. Scope Protection

Mọi ý tưởng mới phát sinh trong quá trình phát triển phải trả lời câu hỏi:

"Có giúp AI Coding IDE tốt hơn không?"

Nếu câu trả lời là KHÔNG.

=> Không đưa vào V1.

=> Ghi vào docs/future/ideas.md

---

# 10. Final Promise

V1 chỉ có một nhiệm vụ:

Build a great AI Coding IDE.

Nothing else.