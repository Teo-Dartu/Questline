# AI Governance & Development Tracking Framework

> **Project:** AIGroupManager for Microsoft Teams  
> **Course:** BUAN 6V99 — Agentic AI & Process Automation  
> **Purpose:** Standardized operational governance, automated incident post-mortems, audit logging, and Git synchronization for multi-agent development.

---

## 1. Executive Orientation & Operational Purpose

In multi-agent systems operating within live enterprise channels such as Microsoft Teams, AI decision-making must never exist as an unconstrained black box. The AIGroupManager architecture delegates tasks, synthesizes schedules, monitors member progress, and dynamically reallocates workloads. While autonomous reasoning is necessary to handle human ambiguity and schedule volatility, systemic guardrails are required to ensure data integrity, privacy, operational safety, and accountability.

This framework establishes the operational protocols governing the four system sub-agents (Schedule Agent, Skills Analyst, Progress Tracker, and Delegation Orchestrator). Every team member working across remote development environments (Cursor, VS Code, JetBrains) must adhere to these standards to ensure project reproducibility, robust grading evaluation, and compliance with course governance principles.

---

## 2. Core AI Governance Architecture

AI Governance answers three fundamental engineering questions: what the system is authorized to touch, how its reasoning is observed, and who bears responsibility when failures occur.

```
+---------------------------------------------------------------------------------------+
|                                CORE GOVERNANCE TRIAD                                  |
+---------------------------------------------------------------------------------------+
| 1. Boundary & Authorization  --> Strictly defined Read vs. Write blast radii           |
| 2. Traceability & Trajectory --> Structured event logs recording facts vs. judgments  |
| 3. Accountability & Rollback --> Named human ownership and one-click manual overrides |
+---------------------------------------------------------------------------------------+
```

### Pillar 1: Scope of Authority & Blast Radius (What It Is Allowed to Touch)

The blast radius defines the maximum potential damage an autonomous system can cause if an agent hallucinates, enters an infinite loop, or misinterprets user intent. The AIGroupManager enforces strict separation between read-only discovery tools and gated write operations.

```
+----------------------------------------------------------------------------------------------------+
| DOMAIN               | PERMITTED ACTIONS (READ / SENSE)        | FORBIDDEN ACTIONS (RESTRICTED WRITE)      |
+----------------------------------------------------------------------------------------------------+
| Microsoft Teams Chat | - Read incoming chat messages via RSC   | - Delete existing user messages           |
|                      | - Parse @mention triggers and commands  | - Ban or remove channel participants      |
|                      | - Post Adaptive Cards into thread       | - Edit past messages without audit tag    |
+----------------------------------------------------------------------------------------------------+
| Microsoft Calendars  | - Query Free/Busy schedule blocks       | - Delete existing calendar events         |
| (Graph API)          | - Read availability window limits       | - Auto-book meetings without approval    |
|                      | - Inspect working hour boundaries       | - Access private meeting descriptions     |
+----------------------------------------------------------------------------------------------------+
| Project Backlog      | - Read milestone statuses and tasks     | - Permanently purge backlog items         |
|                      | - Flag bottleneck warnings              | - Overwrite completed work records        |
|                      | - Stage recommended reassignments       | - Reassign tasks without confirmation     |
+----------------------------------------------------------------------------------------------------+
```

#### Least Privilege Permission Enforcement
* **Resource-Specific Consent (RSC):** The Teams application manifest declares `ChatMessage.Read.Chat` strictly scoped to the installed channel. The bot cannot read messages in other organization channels or access tenant-wide communications.
* **Graph API Delegated Scopes:** The Schedule Agent queries availability using `Calendars.Read` (or `/getSchedule`), retrieving aggregated free/busy intervals rather than full calendar event titles, meeting notes, or attendee attachments.
* **Write Gating:** Destructive or high-impact actions (e.g., reallocating primary project deliverables or rescheduling critical deadlines) are never executed autonomously. The system stages an action as a proposal and presents an interactive Adaptive Card requiring explicit human confirmation.

---

### Pillar 2: Traceability & Observability (How We Know What It Did)

A defensible agentic system must record the rationale behind its decisions. A simple final output (e.g., *"Task 3 reassigned to Member A"*) is insufficient for academic evaluation or system debugging; the application must preserve the entire decision trajectory.

#### The Fact vs. Judgment Split
In accordance with course architectural rules, tools return objective facts, while the language model executes subjective judgment. Audit logs must capture both layers independently:

1. **Environmental Fact State:** The exact data returned by tools at execution time (e.g., calendar availability matrices, self-reported friction status, task completion percentages).
2. **Model Reasoning Trajectory:** The chain of evaluation the Delegation Orchestrator applied to those facts to arrive at a rebalancing plan.

#### Structured Audit Event Schema
All agent actions emit a structured JSON payload to `/logs/audit-events.jsonl`:

```json
{
  "timestamp": "2026-11-10T14:32:05Z",
  "eventId": "evt_rebal_849204",
  "trigger": {
    "source": "TeamsChat",
    "senderId": "user_member_b",
    "rawMessage": "I tested positive for flu and cannot work on the API docs until Friday."
  },
  "subAgentReports": {
    "schedule": {
      "memberB_status": "unavailable_72h",
      "availableBandwidth": { "memberA": 6.5, "memberC": 1.0, "memberD": 4.0 }
    },
    "skills": {
      "targetDomain": "Technical Documentation",
      "fitnessScores": { "memberA": 0.88, "memberC": 0.45, "memberD": 0.70 }
    },
    "progress": {
      "impactedTaskId": "task_api_docs",
      "hoursOverdueRisk": 36.0,
      "isCriticalPath": true
    }
  },
  "decisionTrajectory": {
    "chosenStrategy": "DIRECT_REASSIGNMENT",
    "rationale": "Member A holds the highest skill compatibility (88%) and has 6.5 hours of verified free bandwidth, eliminating critical path delay.",
    "rejectedAlternatives": [
      { "strategy": "PAIRING", "reason": "Member B is fully incapacitated by illness." },
      { "strategy": "SCOPE_REDUCTION", "reason": "Task is on the critical deliverable path for Milestone 2." }
    ]
  },
  "dispatchedAction": {
    "actionType": "STAGED_PROPOSAL",
    "cardId": "card_rebal_849204",
    "requiresHumanApproval": true
  }
}
```

---

### Pillar 3: Accountability & Rollback (Who Answers & How It Is Undone)

Autonomous systems cannot be held legally or academically accountable; human operators are always responsible for the outcomes of software they deploy.

#### 1. The Human Ownership Matrix
Each autonomous agent has a designated human engineer responsible for its behavior, safety bounds, prompt tuning, and runtime costs:

```
+--------------------------+-----------------------+------------------------------------------+
| COMPONENT                | HUMAN OWNER           | RESPONSIBILITIES                         |
+--------------------------+-----------------------+------------------------------------------+
| Schedule Agent           | Team Member 1         | Graph API integration, rate limits, PII  |
| Skills Analyst Agent     | Team Member 2         | Skill schema, privacy, bias mitigation   |
| Progress Tracker Agent   | Team Member 3         | Milestones, commit checks, false alarms  |
| Delegation Orchestrator  | Team Member 4 (Lead)  | Rebalancing logic, repair loops, cards   |
+--------------------------+-----------------------+------------------------------------------+
```

#### 2. Deterministic Rollback Mechanisms (The Veto & Undo)
Every autonomous delegation or schedule adjustment must be reversible with zero data loss. The system achieves reversibility through two concrete mechanisms:

* **Pre-Execution Veto (Human-in-the-Loop):** When a rebalance occurs, the agent posts an Adaptive Card containing **[Accept Plan]** and **[Reject / Modify]** action buttons. If a teammate rejects the proposal, the system halts and defaults to the previous allocation.
* **Post-Execution State Reversion:** If an approved plan proves ineffective, any team member can issue the command `@GroupManager rollback [eventId]`. The bot fetches the prior state snapshot from the local SQLite/state store and restores the original task assignments, emitting an audit log entry documenting the reversal.

---

## 3. Automated Progress & Incident Journaling

Software engineering evaluation requires transparent visibility into technical hurdles. When systems fail during development or live execution, teams must document the incident following a standardized **Triple-R** protocol: **Rupture, Response, and Result**.

### Incident Log Schema (`INCIDENT_LOG.md`)

```
+----------------------------------------------------------------------------------------------------+
| FIELD            | DESCRIPTION                                                                     |
+----------------------------------------------------------------------------------------------------+
| Incident ID      | Sequential reference identifier (e.g., INC-004)                                 |
| Date & Reporter  | ISO timestamp and the team member documenting the issue                        |
| Component        | Sub-agent or external API where the fault surfaced                              |
| Rupture (What)   | Detailed description of the failure, error trace, or unexpected model output     |
| Response (How)   | Investigation steps, prompt refactoring, schema patches, or architectural fixes |
| Result (Outcome) | Verification proof, regression test outcome, and permanent preventive measures   |
+----------------------------------------------------------------------------------------------------+
```

#### Historical Reference Incidents (Model Post-Mortems)

##### Incident INC-001: Model Output Truncation via Strict Token Budgets
* **Component:** Delegation Orchestrator (`modelPlanner.ts`)
* **Rupture (What Happened):** The LLM abruptly ceased generation mid-JSON payload at character 2271, causing the JSON parser to throw an unhandled syntax error (`Expected ',' or ']' after array element`). The application discarded the response and triggered an unmonitored local catalog fallback.
* **Response (How We Responded):** Diagnosed that generating full multi-member rebalancing itineraries with detailed vetting notes exceeded the 750-token output cap. Refactored the output schema to enforce compact JSON objects and expanded the model token budget to 1,750 tokens.
* **Result (Outcome):** 100% of synthetic test rebalancing prompts completed with fully closed JSON brackets. Zero unhandled parser exceptions across 25 consecutive integration runs.

##### Incident INC-002: False Positive Geocoding Venue Rejections
* **Component:** Schedule & Venue Radius Guard (`radiusGuard.ts`)
* **Rupture (What Happened):** Valid local meeting venues were dropped by the geocoding service because the model returned colloquial venue titles that OpenStreetMap/Photon could not match, causing legitimate student study locations to be dropped.
* **Response (How We Responded):** Refactored the location lookup pipeline to sanitize strings and prioritize raw physical street addresses before attempting fuzzy venue title searches. Added coordinate centroid caching for university campuses.
* **Result (Outcome):** Geocoding pass rates increased from 64% to 98% on suburban and regional campus addresses.

---

## 4. Git Synchronization & Remote Workflow Protocol

To prevent merge conflicts and preserve accountability across distributed development environments (Cursor, VS Code, JetBrains), all code and documentation must follow a strict Git hygiene schedule.

### Branching Architecture
```
main (Production / Stable Cloud Deployments)
  ^
  |-- staging (Integration Testing & Merge Candidate)
        ^
        |-- feature/schedule-agent       (Owned by Member 1)
        |-- feature/skills-agent         (Owned by Member 2)
        |-- feature/progress-tracker     (Owned by Member 3)
        |-- feature/delegation-orchestrator (Owned by Member 4)
```

### Periodic Commit & Push Checklist
Every developer must execute this sequence before ending a work session:

1. **Secret Audit:** Confirm that `.env` and `.env.local` files remain uncommitted and match patterns in `.gitignore`. No API keys may ever appear in commit diffs.
2. **Schema Integrity:** Run `npm run build` or `npx tsc --noEmit` to verify zero TypeScript contract breaks against `src/types/index.ts`.
3. **Log Update:** If an unexpected error or model anomaly was resolved during the session, append an entry to `INCIDENT_LOG.md`.
4. **Semantic Commit:** Push using standardized semantic commit headers:
   * `feat(agent): [Description of new tool or agent logic]`
   * `fix(schema): [Description of error resolution]`
   * `docs(governance): [Update to incident log or audit record]`
   * `test(eval): [New evaluation benchmark or unit test]`

---

## 5. Course Rubric Verification & Professor Evaluation Guide

This framework directly demonstrates compliance with the core evaluation criteria set forth in course guidelines:

* **Direct LLM Interaction:** All agent reasoning calls are executed directly by team-authored codebase modules calling official LLM SDKs, rather than relying on black-box third-party platforms.
* **Dynamic Decision Pathways:** Execution trajectories vary dynamically based on runtime discoveries (schedules, skill friction, and deliverable state), rather than executing a pre-determined, hardcoded flowchart.
* **Separation of Facts and Judgment:** Tools retrieve unadorned objective facts (Graph API calendars, Git commit records), preserving subjective reasoning and delegation logic strictly within the language model.
* **Transparent Traceability:** Every automated task allocation is backed by a verifiable, timestamped audit log and bound by human override mechanisms.
