# AI Coding IDE - System Design

> Version: V1
> Status: Active
> Principle: Architecture First

---

# Vision

AI Coding IDE is **NOT** a chatbot.

AI Coding IDE is **NOT** Cursor clone.

AI Coding IDE is a development platform where:

- Node.js is the Brain.
- AI is only a Worker.

Every feature must respect this principle.

---

# Core Philosophy

The system is composed of two parts.

Node.js
    - Think
    - Decide
    - Plan
    - Coordinate
    - Validate

AI
    - Execute
    - Generate
    - Answer
    - Modify

Never let AI become the system controller.

---

# High Level Architecture

                   UI
                    │
                    ▼
             Orchestrator
                    │
     ┌──────────────┼──────────────┐
     ▼              ▼              ▼
 Scanner     Context Builder    Reviewer
                    │
                    ▼
                 Worker
                    │
                    ▼
               Cursor SDK
                    │
                    ▼
             Target Project

---

# Module Responsibilities

## UI

Responsibilities

- Display information
- Receive user actions
- Show progress
- Show result

UI never contains business logic.

---

## Orchestrator

The brain of the application.

Responsibilities

- Receive Task
- Decide execution flow
- Call modules
- Collect results
- Return final output

Orchestrator NEVER writes code.

Orchestrator NEVER scans project.

Orchestrator NEVER calls AI directly.

It only coordinates.

---

## Scanner

Responsibilities

- Scan project
- Read folders
- Read files
- Read metadata
- Build project structure

Scanner NEVER calls AI.

Scanner only understands the project.

---

## Context Builder

Responsibilities

- Receive Task
- Receive Scan Result
- Select required files
- Build AI Context

The goal is minimizing context.

Never send unnecessary files to AI.

---

## Worker

Responsibilities

- Receive Prompt
- Receive Context
- Call Cursor SDK
- Return Result

Worker does NOT know:

- Project
- Git
- Scanner
- Architecture

Worker only executes.

Think of Worker as an employee.

---

## Reviewer

Responsibilities

Review AI result.

Examples:

- Scope validation
- Architecture validation
- Coding style
- Missing implementation
- Dangerous modifications

Reviewer can ask Human to review.

Reviewer never modifies source code directly.

---

# Execution Flow

Task

↓

Orchestrator

↓

Scanner

↓

Context Builder

↓

Worker

↓

Reviewer

↓

Result

---

# Task

Everything starts with a Task.

Example

- Refactor Login
- Create API
- Add Vue Component
- Fix Bug

A Task is NOT a conversation.

A Task is an objective.

---

# Design Rules

## Rule 1

Node controls everything.

AI controls nothing.

---

## Rule 2

Every module has only ONE responsibility.

---

## Rule 3

Modules communicate through Orchestrator.

Scanner never calls Worker.

Worker never calls Scanner.

Reviewer never calls Context Builder.

Everything goes through Orchestrator.

---

## Rule 4

Never send the whole project to AI.

Always build context.

---

## Rule 5

AI never decides architecture.

Architecture belongs to Node.

---

## Rule 6

Never put business logic inside UI.

---

## Rule 7

Every new feature must answer:

1. Which module owns this feature?
2. Why can't an existing module handle it?

If these questions cannot be answered,
DO NOT create a new module.

---

# Future Modules (Not V1)

Possible future modules

- Memory
- Planner
- Git
- Terminal
- Export
- Database
- Multi Worker

These modules are intentionally excluded from V1.

---

# Current V1 Scope

Included

- UI
- Orchestrator (**implemented on Node**: `server/orchestrator` — `/api/orchestrator/*`)
- Scanner (project tree / file outline — Node FS tools)
- Context Builder (prompt helpers in Orchestrator)
- Worker (Cursor SDK via `cursorSession`)
- Reviewer (human-in-the-loop plan Accept on UI)

Excluded

- AI Planning as system controller (AI must not own workflow)
- Multi Agent
- Auto Commit
- Git
- Database / Mongo
- Memory
- Export / Aggregate
- Plugin System

**Implementation note (2026-07-26):** Browser `aiAgentService` is a thin HTTP client. Multi-turn tool loops run inside `server/orchestrator/workflows/*`. Node decides workflow; Cursor SDK only executes Worker turns.

**Brain rule (updated):** For Analyze / Propose / Implement, **Node Context Builder** chọn file + đọc code + soạn brief **trước**, rồi mới gọi Worker một (hoặc vài) lượt generate. Worker **không** được tự `GET_OUTLINE` / `READ_*` để điều phối. Chat freeform: Node điều phối, Worker trả lời nội dung.

---

# Definition of Success

A successful V1 can:

- Open a project
- Scan project
- Build context
- Send task to Cursor
- Review result
- Return response

Nothing more.

Everything else belongs to future versions.
