# AI Coding IDE - V1 Architecture

> Version: 1.0
> Status: Locked
> Last Updated: 2026-07-26

---

# 1. Purpose

Tài liệu này mô tả kiến trúc của AI Coding IDE V1.

Mục tiêu của tài liệu là định nghĩa:

- Hệ thống gồm những Module nào.
- Trách nhiệm của từng Module.
- Mối quan hệ giữa các Module.
- Những nguyên tắc kiến trúc không được phá vỡ.

Tài liệu này KHÔNG mô tả:

- Chi tiết implementation.
- Framework.
- Thư viện.
- Database schema.
- Folder structure.

---

# 2. Architecture Overview

AI Coding IDE được thiết kế theo kiến trúc phân tầng (Layered Architecture).

Hệ thống được chia thành 5 tầng:

Presentation

↓

Orchestration

↓

Domain

↓

Infrastructure

↓

External Services

Mỗi tầng chỉ được giao tiếp với tầng bên dưới.

Không được gọi ngược.

---

# 3. Layers

## 3.1 Presentation

Đại diện cho giao diện người dùng.

Bao gồm:

- Window
- Views
- Components
- User Interaction

Chịu trách nhiệm:

- Hiển thị dữ liệu.
- Nhận thao tác người dùng.
- Hiển thị trạng thái.

Không chịu trách nhiệm:

- Business Logic.
- AI.
- Scan Project.
- Build Context.

---

## 3.2 Orchestration

Đây là trung tâm của toàn bộ hệ thống.

Bao gồm:

- Orchestrator

Chịu trách nhiệm:

- Điều phối workflow.
- Quản lý Task.
- Điều khiển các Module.
- Theo dõi trạng thái.

Không chịu trách nhiệm:

- Đọc file.
- Giao tiếp AI.
- Scan source code.
- Build Context.

---

## 3.3 Domain

Đây là nơi chứa toàn bộ nghiệp vụ.

Bao gồm:

- Workspace Manager
- Target Project Manager
- Scanner
- Context Builder
- Patch Manager
- Task Manager

Đây là trái tim của sản phẩm.

Không chứa:

- UI
- SQLite
- Cursor SDK

---

## 3.4 Infrastructure

Đây là tầng làm việc với tài nguyên hệ thống.

Bao gồm:

- File System
- SQLite
- Logger
- Git
- Cache

Nhiệm vụ:

- Đọc/Ghi dữ liệu.
- Lưu lịch sử.
- Truy cập file.
- Quản lý cache.

Không chứa Business Logic.

---

## 3.5 External Services

Đây là tầng giao tiếp với các dịch vụ bên ngoài.

Ví dụ:

- Cursor SDK

Trong tương lai có thể mở rộng:

- Claude Code
- Gemini
- OpenAI

Tầng này chỉ cung cấp khả năng giao tiếp.

Không chứa nghiệp vụ.

---

# 4. Modules

## Presentation

### UI

Responsibility

- Hiển thị giao diện.
- Nhận thao tác.

Input

- User Action

Output

- Command

---

## Orchestrator

Responsibility

- Điều phối toàn bộ hệ thống.

Input

- Command

Output

- Workflow

---

## Workspace Manager

Responsibility

- Quản lý Workspace của AI Coding IDE.

Ví dụ:

- Recent Workspace
- Settings
- Session

---

## Target Project Manager

Responsibility

- Mở Project.
- Đóng Project.
- Theo dõi Project hiện tại.

Không scan.

Không AI.

---

## Scanner

Responsibility

- Scan Target Project.
- Index Source Code.
- Cập nhật Metadata.

Không gọi AI.

---

## Context Builder

Responsibility

- Thu thập dữ liệu cần thiết.
- Chuẩn bị Context cho AI.

Không điều phối.

Không scan.

---

## Worker

Responsibility

- Giao tiếp Cursor SDK.
- Gửi Prompt.
- Nhận kết quả.

Output:

- Patch

---

## Patch Manager

Responsibility

- Quản lý Patch.
- So sánh thay đổi.
- Chuẩn bị Review.

Không Apply.

---

## Persistence

Responsibility

- Lưu Task.
- Lưu History.
- Lưu Metadata.
- Lưu Settings.

---

# 5. Dependency Rules

Presentation

↓

Orchestrator

↓

Domain

↓

Infrastructure

↓

External Services

Nguyên tắc:

- Chỉ được gọi xuống.
- Không được gọi ngược.
- Không được bỏ qua tầng.

Ví dụ:

UI

→ Orchestrator

✔ Đúng

Worker

→ UI

✘ Sai

SQLite

→ Orchestrator

✘ Sai

Scanner

→ Cursor SDK

✘ Sai

---

# 6. Communication Rules

Module chỉ giao tiếp thông qua Public Interface.

Không được truy cập trực tiếp vào dữ liệu nội bộ của Module khác.

Mỗi Module phải có trách nhiệm rõ ràng.

---

# 7. Architecture Principles

Principle 1

Node là trung tâm của hệ thống.

---

Principle 2

AI chỉ thực hiện công việc được giao.

---

Principle 3

Không Module nào được có nhiều hơn một trách nhiệm chính.

---

Principle 4

Business Logic không nằm trong UI.

---

Principle 5

Business Logic không nằm trong Infrastructure.

---

Principle 6

Worker không điều phối Workflow.

---

Principle 7

Scanner không giao tiếp AI.

---

Principle 8

Context Builder không Scan Project.

---

Principle 9

Patch Manager không Apply Patch.

---

Principle 10

Mọi Workflow đều bắt đầu từ Orchestrator.

---

# 8. Extensibility

Kiến trúc phải cho phép:

- Thay Cursor SDK bằng AI Provider khác.
- Thay SQLite bằng Database khác.
- Thay UI Framework.

Không làm thay đổi Business Logic.

---

# 9. Out of Scope

Các nội dung sau không thuộc tài liệu này:

- Electron.
- Vue.
- Naive UI.
- Folder Structure.
- IPC.
- Pinia.
- SQLite Schema.
- Prompt Design.
- AI Strategy.
- Flow xử lý.
- Technical Implementation.

Các nội dung trên sẽ được mô tả trong các tài liệu khác.

---

# 10. Final Promise

Mọi dòng code của V1 đều phải tuân theo kiến trúc này.

Nếu implementation mâu thuẫn với Architecture.

Architecture là nguồn sự thật.

Implementation phải thay đổi.