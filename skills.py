"""
Questline - team skills and task delegation (Python version)
=============================================================

One file with everything the delegator needs to pick the right person for a task:

  1. SKILL CATALOG   - 23 skills in 6 categories, with keywords that signal a task needs them
  2. TEAM ROSTER     - Alice (project lead), Bob, Charlie
  3. MATCHER         - finds who qualifies, who has time, and who fits best
  4. LLM STEP        - builds the Groq prompt and checks the model's answer
  5. DEMO AND TESTS  - run this file directly

Rules
-----
A member is ELIGIBLE for a task only if:
  * they meet every required skill at its minimum level,
  * they have confirmed their available hours, and
  * their hours cover the task's estimated hours.
Eligible members are ranked by skill score (proficiency points / maximum possible x 100),
then by hours left. If nobody is eligible, the task goes to MANUAL REVIEW and the project
lead decides. The matcher never recommends someone who isn't qualified. Every recommendation
still needs the project lead's approval before it is assigned in Teams.

Run
---
  python skills.py           # demo: six sample tasks
  python skills.py --test    # run the built-in tests

No extra libraries needed (Python 3.9+).
NOTE: the skills, levels and hours in TEAM were RANDOMLY ASSIGNED for testing.
Replace them with each person's real skills before using Questline for real work.
"""

from __future__ import annotations

import copy
import json
import re
import sys
from dataclasses import dataclass, field
from typing import Optional, Union

# ════════════════════════════════════════════════════════════════════════
# 1. SKILL CATALOG
# ════════════════════════════════════════════════════════════════════════

PROFICIENCY_LABELS = {
    1: "beginner",
    2: "basic",
    3: "intermediate",
    4: "advanced",
    5: "expert",
}

DEFAULT_MIN_LEVEL = 2   # minimum level for a skill that doesn't state one (basic)
DEFAULT_TASK_HOURS = 2  # hours assumed when a task has no estimate


@dataclass(frozen=True)
class Skill:
    id: str
    name: str
    category: str
    description: str
    keywords: tuple[str, ...]


SKILLS: list[Skill] = [
    # ── Programming and scripting ──
    Skill("python", "Python", "Programming",
          "pandas, NumPy, scikit-learn, matplotlib/seaborn, Jupyter notebooks",
          ("python", "pandas", "numpy", "scikit-learn", "sklearn", "matplotlib", "seaborn",
           "jupyter", "notebook", ".py")),
    Skill("sql", "SQL", "Programming",
          "joins, aggregations, window functions, CTEs, query optimization",
          ("sql", "query", "queries", "join", "joins", "aggregation", "window function", "cte",
           "group by", "query optimization")),
    Skill("r", "R", "Programming",
          "statistics-heavy work with tidyverse and ggplot2",
          ("r script", "in r", "using r", "tidyverse", "ggplot", "ggplot2", "dplyr",
           "rmarkdown", "r markdown")),
    Skill("scripting", "Basic scripting", "Programming",
          "automating repetitive tasks, working with APIs and JSON",
          ("script", "scripting", "automate", "automation script", "json", "bash",
           "powershell", "cron")),
    Skill("typescript", "TypeScript / Node.js", "Programming",
          "TypeScript, Node.js, Express servers, npm and tsx (the Questline codebase)",
          ("typescript", "node.js", "nodejs", "express", "npm", "tsx", "tsc", "type error",
           "server.ts")),

    # ── Data analysis and modeling ──
    Skill("data-cleaning", "Data cleaning and preparation", "Analysis",
          "missing values, outliers, feature engineering",
          ("clean", "cleaning", "missing values", "outlier", "outliers", "feature engineering",
           "data prep", "preprocessing", "impute", "dedupe")),
    Skill("statistics", "Statistics", "Analysis",
          "hypothesis testing, regression, A/B testing, confidence intervals",
          ("statistic", "statistics", "statistical", "hypothesis", "regression", "a/b test",
           "ab test", "t-test", "confidence interval", "p-value", "anova")),
    Skill("machine-learning", "Machine learning", "Analysis",
          "classification, clustering, model evaluation (AUC, precision/recall), cross-validation",
          ("machine learning", "ml", "ml model", "train a model", "model training",
           "classification", "classifier", "clustering", "k-means", "auc", "roc curve",
           "precision", "recall", "cross-validation", "xgboost", "random forest")),
    Skill("predictive-analytics", "Predictive and prescriptive analytics", "Analysis",
          "forecasting, optimization, scenario analysis",
          ("forecast", "forecasting", "predict", "prediction", "optimization", "optimize",
           "scenario", "what-if", "prescriptive", "time series")),

    # ── Data visualization and BI ──
    Skill("bi-tools", "Tableau / Power BI", "Visualization and BI",
          "dashboards, calculated fields, DAX in Power BI",
          ("tableau", "power bi", "powerbi", "dax", "calculated field", "dashboard",
           "dashboards")),
    Skill("excel", "Excel (advanced)", "Visualization and BI",
          "pivot tables, XLOOKUP, Power Query, Solver, macros/VBA",
          ("excel", "spreadsheet", "pivot", "pivot table", "xlookup", "vlookup", "power query",
           "solver", "macro", "macros", "vba", "xlsx")),
    Skill("data-storytelling", "Storytelling with data", "Visualization and BI",
          "picking the right chart and designing clear dashboards and slides",
          ("storytelling", "chart", "charts", "visualization", "visualize", "presentation",
           "slides", "deck", "infographic")),

    # ── Databases and data engineering ──
    Skill("relational-db", "Relational databases", "Data engineering",
          "MySQL, PostgreSQL, SQL Server",
          ("database", "mysql", "postgres", "postgresql", "sql server", "schema",
           "table design", "erd")),
    Skill("cloud-data-platforms", "Cloud data platforms", "Data engineering",
          "Snowflake, BigQuery, Databricks",
          ("snowflake", "bigquery", "databricks", "data warehouse", "lakehouse", "spark")),
    Skill("etl", "ETL/ELT pipelines", "Data engineering",
          "moving and transforming data between systems",
          ("etl", "elt", "pipeline", "pipelines", "ingest", "ingestion", "data load",
           "transform data", "dbt", "airflow")),
    Skill("cloud", "Cloud basics", "Data engineering",
          "AWS, Azure or GCP: storage, compute, managed services",
          ("aws", "azure", "gcp", "google cloud", "s3", "ec2", "lambda", "cloud", "deploy",
           "deployment", "hosting")),

    # ── AI and automation ──
    Skill("llm-agents", "LLMs and AI agents", "AI and automation",
          "prompt engineering, tool use, workflow design",
          ("llm", "agent", "agents", "prompt", "prompts", "prompt engineering", "groq",
           "openai", "gpt", "claude", "tool use", "rag", "embedding")),
    Skill("api-integrations", "APIs and integrations", "AI and automation",
          "connecting Shopify, email, CRM or Teams to an agent",
          ("api", "apis", "integration", "integrate", "webhook", "shopify", "crm",
           "email integration", "rest api", "endpoint", "oauth", "teams bot")),
    Skill("no-code-automation", "No-code/low-code automation", "AI and automation",
          "Zapier, Make, Power Automate",
          ("zapier", "make.com", "power automate", "no-code", "low-code",
           "workflow automation")),
    Skill("microsoft-graph", "Microsoft Graph / Teams development", "AI and automation",
          "Microsoft Graph API, Teams apps and bots, Outlook calendar access, Azure app registration",
          ("microsoft graph", "graph api", "outlook calendar", "calendar api", "teams app",
           "adaptive card", "app registration", "entra")),

    # ── Software and collaboration tools ──
    Skill("git", "Git/GitHub", "Tools",
          "version control and collaborative coding",
          ("git", "github", "repo", "repository", "pull request", "merge conflict",
           "version control")),
    Skill("ide", "IDEs", "Tools",
          "VS Code, Jupyter, RStudio",
          ("vs code", "vscode", "rstudio", "ide", "dev environment", "setup environment")),
    Skill("project-tools", "Project tools", "Tools",
          "Jira, Trello, Asana, Notion, MS Teams",
          ("jira", "trello", "asana", "notion", "ms teams", "microsoft teams", "planner",
           "project timeline", "meeting notes", "standup")),
]

SKILL_BY_ID: dict[str, Skill] = {s.id: s for s in SKILLS}


def is_skill_id(value: str) -> bool:
    return value in SKILL_BY_ID


def skill_name(skill_id: str) -> str:
    return SKILL_BY_ID[skill_id].name


# ════════════════════════════════════════════════════════════════════════
# 2. TEAM ROSTER
# ════════════════════════════════════════════════════════════════════════
# Skill levels: 1 beginner, 2 basic, 3 intermediate, 4 advanced, 5 expert.
# Leave a skill out if the person doesn't have it.
# available_hours = hours the person has confirmed they can give the project;
#                   None = not confirmed yet (they get nothing until they confirm).
#
# THE SKILLS, LEVELS AND HOURS BELOW WERE RANDOMLY ASSIGNED FOR TESTING AND DEMOS.
# Replace them with each person's real skills before using Questline for real work.

@dataclass
class TeamMember:
    id: str
    name: str
    skills: dict[str, int]
    available_hours: Optional[float]
    email: str = ""
    role: str = ""
    is_lead: bool = False  # the lead approves recommendations and decides manual-review tasks


TEAM: list[TeamMember] = [
    TeamMember(
        id="usr_alice",
        name="Alice",
        role="Project lead",
        is_lead=True,
        skills={
            "statistics": 5,
            "no-code-automation": 3,
            "data-cleaning": 3,
            "data-storytelling": 3,
            "cloud": 3,
            "etl": 3,
            "r": 2,
            "bi-tools": 2,
        },
        available_hours=6,
    ),
    TeamMember(
        id="usr_bob",
        name="Bob",
        skills={
            "project-tools": 5,
            "predictive-analytics": 5,
            "api-integrations": 5,
            "typescript": 5,
            "relational-db": 4,
            "cloud-data-platforms": 3,
            "machine-learning": 3,
            "microsoft-graph": 2,
        },
        available_hours=5,
    ),
    TeamMember(
        id="usr_charlie",
        name="Charlie",
        skills={
            "ide": 4,
            "scripting": 4,
            "excel": 4,
            "llm-agents": 4,
            "sql": 4,
            "python": 3,
            "git": 3,
        },
        available_hours=10,
    ),
]


def validate_team(team: list[TeamMember]) -> list[str]:
    """Returns a list of problems with the roster; an empty list means it's valid."""
    errors: list[str] = []
    seen: set[str] = set()
    for m in team:
        if not m.id:
            errors.append(f"A member is missing an id (name: {m.name or '?'}).")
        if m.id in seen:
            errors.append(f'Duplicate member id "{m.id}".')
        seen.add(m.id)
        for skill, level in m.skills.items():
            if not is_skill_id(skill):
                errors.append(f'{m.name}: unknown skill "{skill}".')
            if not isinstance(level, int) or not 1 <= level <= 5:
                errors.append(f'{m.name}: skill "{skill}" has level {level}; use 1-5.')
        if m.available_hours is not None and m.available_hours < 0:
            errors.append(f"{m.name}: available_hours must be 0 or more, or None if not confirmed.")
    leads = [m.name for m in team if m.is_lead]
    if len(leads) > 1:
        errors.append(f"Only one project lead allowed; found {', '.join(leads)}.")
    return errors


def get_project_lead(team: list[TeamMember]) -> Optional[TeamMember]:
    return next((m for m in team if m.is_lead), None)


def apply_approval(team: list[TeamMember], member_id: str, hours: float) -> list[TeamMember]:
    """Call after the lead approves an assignment. Returns a NEW roster with the hours subtracted."""
    member = next((m for m in team if m.id == member_id), None)
    if member is None:
        raise ValueError(f'No team member with id "{member_id}".')
    if member.available_hours is None:
        raise ValueError(f"{member.name} has not confirmed their hours.")
    updated = copy.deepcopy(team)
    for m in updated:
        if m.id == member_id:
            m.available_hours = max(0, m.available_hours - hours)
    return updated


# ════════════════════════════════════════════════════════════════════════
# 3. MATCHER
# ════════════════════════════════════════════════════════════════════════

@dataclass
class SkillRequirement:
    skill: str
    min_level: int
    source: str  # "stated" (from the parser/user) or "detected" (found in the task text)


# A required skill can be a bare id ("python") or {"skill": "python", "min_level": 3}
SkillSpec = Union[str, dict]


@dataclass
class Task:
    title: str
    description: str = ""
    required_skills: list[SkillSpec] = field(default_factory=list)
    estimated_hours: Optional[float] = None
    id: str = ""


@dataclass
class SkillGap:
    skill: str
    has: int
    needs: int


@dataclass
class Candidate:
    member: TeamMember
    eligible: bool
    skill_score: int          # 0-100
    meets_skills: bool
    availability_confirmed: bool
    has_capacity: bool
    gaps: list[SkillGap]
    reason: str


@dataclass
class Recommendation:
    task: Task
    requirements: list[SkillRequirement]
    estimated_hours: float
    status: str               # "recommended" (still needs approval) or "manual-review"
    selected: Optional[TeamMember]
    closest_match: Optional[Candidate]
    candidates: list[Candidate]
    approver: Optional[TeamMember]
    reason: str

    def to_dict(self) -> dict:
        """Plain dict, handy for logging or sending as JSON to Teams."""
        return {
            "task": self.task.title,
            "status": self.status,
            "selected": self.selected.name if self.selected else None,
            "approver": self.approver.name if self.approver else None,
            "estimated_hours": self.estimated_hours,
            "requirements": [
                {"skill": skill_name(r.skill), "min_level": r.min_level, "source": r.source}
                for r in self.requirements
            ],
            "reason": self.reason,
        }


# Keywords match whole words only, so "r" never matches inside "report".
_KEYWORD_PATTERNS = [
    (s.id, kw, re.compile(rf"(?<![a-z0-9]){re.escape(kw.lower())}(?![a-z0-9])", re.IGNORECASE))
    for s in SKILLS
    for kw in s.keywords
]


def detect_skills(text: str) -> dict[str, list[str]]:
    """Returns {skill_id: [matched keywords]} for every skill the text mentions."""
    found: dict[str, list[str]] = {}
    for skill_id, kw, pattern in _KEYWORD_PATTERNS:
        if pattern.search(text):
            found.setdefault(skill_id, []).append(kw)
    return found


def requirements_for(task: Task, default_min_level: int = DEFAULT_MIN_LEVEL,
                     detect_from_text: bool = True) -> list[SkillRequirement]:
    """Combines the parser's stated skills with skills detected in the task text."""
    reqs: dict[str, SkillRequirement] = {}
    for spec in task.required_skills:
        if isinstance(spec, str):
            skill, min_level = spec, default_min_level
        else:
            skill, min_level = spec["skill"], spec.get("min_level", default_min_level)
        if not is_skill_id(skill):
            raise ValueError(f'Unknown skill "{skill}" in task "{task.title}".')
        if skill not in reqs or min_level > reqs[skill].min_level:
            reqs[skill] = SkillRequirement(skill, min_level, "stated")
    if detect_from_text:
        for skill in detect_skills(f"{task.title} {task.description}"):
            if skill not in reqs:
                reqs[skill] = SkillRequirement(skill, default_min_level, "detected")
    return list(reqs.values())


def _hours_for(task: Task) -> float:
    return task.estimated_hours if task.estimated_hours is not None else DEFAULT_TASK_HOURS


def _describe(member: TeamMember, reqs: list[SkillRequirement], gaps: list[SkillGap],
              confirmed: bool, has_capacity: bool, hours: float) -> str:
    parts = []
    gap_ids = {g.skill for g in gaps}
    met = [r for r in reqs if r.skill not in gap_ids]
    if met:
        parts.append("meets " + ", ".join(
            f"{skill_name(r.skill)} ({PROFICIENCY_LABELS[member.skills[r.skill]]}, needs {r.min_level})"
            for r in met))
    if gaps:
        parts.append("short on " + ", ".join(
            f"{skill_name(g.skill)} (has {g.has}, needs {g.needs})" for g in gaps))
    if not reqs:
        parts.append("no specific skills required")
    if not confirmed:
        parts.append("hours not confirmed")
    elif not has_capacity:
        parts.append(f"only {member.available_hours:g}h available, task needs {hours:g}h")
    else:
        parts.append(f"{member.available_hours:g}h available for a {hours:g}h task")
    return "; ".join(parts)


def evaluate_candidates(task: Task, team: list[TeamMember], **options) -> list[Candidate]:
    """Scores every member. Sorted: eligible first, then skill score, then hours left."""
    reqs = requirements_for(task, **options)
    hours = _hours_for(task)
    candidates = []
    for m in team:
        gaps = [SkillGap(r.skill, m.skills.get(r.skill, 0), r.min_level)
                for r in reqs if m.skills.get(r.skill, 0) < r.min_level]
        points = sum(m.skills.get(r.skill, 0) for r in reqs)
        # Skill score = total proficiency points / maximum possible points x 100
        skill_score = round(points / (len(reqs) * 5) * 100) if reqs else 100
        confirmed = m.available_hours is not None
        has_capacity = confirmed and m.available_hours >= hours
        candidates.append(Candidate(
            member=m,
            eligible=not gaps and has_capacity,
            skill_score=skill_score,
            meets_skills=not gaps,
            availability_confirmed=confirmed,
            has_capacity=has_capacity,
            gaps=gaps,
            reason=_describe(m, reqs, gaps, confirmed, has_capacity, hours),
        ))
    candidates.sort(key=lambda c: (
        not c.eligible,
        not c.meets_skills,
        -c.skill_score,
        -(c.member.available_hours if c.member.available_hours is not None else -1),
        len(c.gaps),
    ))
    return candidates


def recommend_assignee(task: Task, team: list[TeamMember], top_n: int = 3,
                       **options) -> Recommendation:
    """Recommends one eligible member, or sends the task to manual review."""
    reqs = requirements_for(task, **options)
    hours = _hours_for(task)
    candidates = evaluate_candidates(task, team, **options)
    approver = get_project_lead(team)
    best = candidates[0] if candidates else None

    if best and best.eligible:
        return Recommendation(
            task, reqs, hours, "recommended", best.member, None, candidates[:top_n], approver,
            f"{best.member.name}: {best.reason}. Highest skill score ({best.skill_score}) "
            f"among eligible members.",
        )

    if best is None:
        why = "The team roster is empty."
    elif not any(c.meets_skills for c in candidates):
        why = "No one meets all the skill requirements."
    else:
        why = "Qualified members don't have enough confirmed hours."
    reason = f"{why} Closest match: {best.member.name} ({best.reason})." if best else why
    if approver:
        reason += f" {approver.name} (project lead) to decide."
    return Recommendation(task, reqs, hours, "manual-review", None, best, candidates[:top_n],
                          approver, reason)


def recommend_batch(tasks: list[Task], team: list[TeamMember], **options) -> list[Recommendation]:
    """
    Recommends tasks in order. Each recommendation tentatively takes hours from the person,
    so later tasks see what's left. Nothing is final until the lead approves each one and
    you call apply_approval(). The roster you pass in is not changed.
    """
    working = copy.deepcopy(team)
    originals = {m.id: m for m in team}
    results = []
    for task in tasks:
        rec = recommend_assignee(task, working, **options)
        if rec.status == "recommended" and rec.selected:
            for m in working:
                if m.id == rec.selected.id:
                    m.available_hours -= rec.estimated_hours
            rec.selected = originals[rec.selected.id]
        if rec.approver:
            rec.approver = originals[rec.approver.id]
        results.append(rec)
    return results


# ════════════════════════════════════════════════════════════════════════
# 4. LLM STEP (Groq openai/gpt-oss-20b)
# ════════════════════════════════════════════════════════════════════════

def build_team_context(team: list[TeamMember]) -> str:
    """Summary of the team's skills and hours, e.g. for the delegator's system prompt."""
    lines = []
    for m in team:
        skills = ", ".join(f"{skill_name(s)}={lvl}"
                           for s, lvl in sorted(m.skills.items(), key=lambda kv: -kv[1]))
        hours = ("hours not confirmed" if m.available_hours is None
                 else f"{m.available_hours:g}h available")
        role = f" ({m.role})" if m.role else ""
        lines.append(f"- id: {m.id} | {m.name}{role} | {hours} | skills: {skills}")
    return "\n".join(lines)


def build_delegation_prompt(rec: Recommendation) -> Optional[str]:
    """
    Prompt asking the LLM to choose among ELIGIBLE members only.
    Returns None for manual-review tasks: there's nobody for the LLM to choose.
    """
    eligible = [c for c in rec.candidates if c.eligible]
    if rec.status != "recommended" or not eligible:
        return None
    needs = (", ".join(f"{skill_name(r.skill)} >= {r.min_level}" for r in rec.requirements)
             or "none stated")
    lines = [
        "You recommend which team member should own a group-project task. "
        "The project lead approves your choice afterwards.",
        "Skill levels: 1 beginner, 2 basic, 3 intermediate, 4 advanced, 5 expert.",
        "",
        f"Task: {rec.task.title}",
    ]
    if rec.task.description:
        lines.append(f"Details: {rec.task.description}")
    lines += [
        f"Skills needed: {needs}",
        f"Estimated hours: {rec.estimated_hours:g}",
        "",
        "Eligible members (all meet the skill and hour requirements), ranked by the matcher:",
    ]
    lines += [f"{i}. {c.member.id} ({c.member.name}) skill score {c.skill_score}: {c.reason}"
              for i, c in enumerate(eligible, 1)]
    lines += [
        "",
        'Reply with JSON only: {"assigneeId": "<member id from the list>", "reason": "<one sentence>"}.',
        "Choose only from the list. Prefer #1 unless the task details give a clear reason "
        "to choose someone else.",
    ]
    return "\n".join(lines)


def resolve_assignee(llm_reply: str, rec: Recommendation) -> dict:
    """
    Reads the LLM's reply and returns an eligible member. If the reply is malformed or names
    someone who isn't eligible, it falls back to the matcher's pick.
    Returns {"assignee": TeamMember | None, "reason": str, "source": "llm" | "matcher"}.
    """
    if rec.status != "recommended":
        return {"assignee": None, "reason": rec.reason, "source": "matcher"}
    match = re.search(r"\{.*\}", llm_reply, re.DOTALL)
    if match:
        try:
            parsed = json.loads(match.group(0))
            chosen = next((c for c in rec.candidates
                           if c.eligible and c.member.id == parsed.get("assigneeId")), None)
            if chosen:
                return {"assignee": chosen.member,
                        "reason": str(parsed.get("reason") or chosen.reason), "source": "llm"}
        except (json.JSONDecodeError, AttributeError):
            pass
    return {"assignee": rec.selected, "reason": f"Matcher's pick: {rec.reason}", "source": "matcher"}


# ════════════════════════════════════════════════════════════════════════
# 5. DEMO AND TESTS
# ════════════════════════════════════════════════════════════════════════

DEMO_TASKS = [
    Task("Clean the survey data and remove outliers", estimated_hours=3),
    Task("Connect the Teams webhook to the Express server in TypeScript", estimated_hours=3),
    Task("Write the Groq prompt for the parser agent", estimated_hours=2),
    Task("Write SQL queries for the task table", estimated_hours=2),
    Task("Build a Power BI dashboard", estimated_hours=3),
    Task("Train a classification model", estimated_hours=4),
]


def run_demo() -> None:
    print("Questline skill-based delegation demo")
    print(f"Project lead: {get_project_lead(TEAM).name}\n")
    for rec in recommend_batch(DEMO_TASKS, TEAM):
        who = rec.selected.name if rec.selected else "MANUAL REVIEW"
        print(f"{rec.task.title}\n  -> {who}\n     {rec.reason}\n")


def run_tests() -> None:
    # Fixed sample team so tests don't change when the real roster is edited.
    sample = [
        TeamMember("m1", "Member 1", {"typescript": 4, "llm-agents": 4, "api-integrations": 4,
                                      "microsoft-graph": 3, "python": 3}, 6),
        TeamMember("m2", "Member 2", {"python": 4, "sql": 4, "data-cleaning": 5, "excel": 4}, 8,
                   is_lead=True),
        TeamMember("m3", "Member 3", {"python": 5, "machine-learning": 5, "statistics": 4}, 5),
        TeamMember("m4", "Member 4", {"bi-tools": 5, "data-storytelling": 5, "sql": 2}, None),
    ]
    tests = []

    def test(fn):
        tests.append(fn)
        return fn

    @test
    def real_roster_is_valid():
        assert validate_team(TEAM) == [], validate_team(TEAM)
        assert [m.name for m in TEAM] == ["Alice", "Bob", "Charlie"]
        assert get_project_lead(TEAM).name == "Alice"

    @test
    def validate_catches_mistakes():
        bad = [TeamMember("x", "X", {"cooking": 3, "python": 9}, -1, is_lead=True),
               TeamMember("y", "Y", {}, 1, is_lead=True)]
        errors = " ".join(validate_team(bad))
        assert 'unknown skill "cooking"' in errors and "level 9" in errors
        assert "available_hours" in errors and "Only one project lead" in errors

    @test
    def detects_whole_words_only():
        assert "bi-tools" in detect_skills("Build a Power BI dashboard with DAX")
        assert "r" not in detect_skills("Write the final report")

    @test
    def stated_min_level_wins():
        reqs = requirements_for(Task("Clean data in Python",
                                     required_skills=[{"skill": "python", "min_level": 4}]))
        by_id = {r.skill: r for r in reqs}
        assert by_id["python"].min_level == 4 and by_id["data-cleaning"].source == "detected"

    @test
    def recommends_qualified_member():
        rec = recommend_assignee(Task("Clean customer dataset", estimated_hours=3,
                                      required_skills=[{"skill": "python", "min_level": 3},
                                                       {"skill": "data-cleaning", "min_level": 3}]),
                                 sample)
        assert rec.status == "recommended" and rec.selected.id == "m2"
        assert rec.approver.id == "m2"

    @test
    def rejects_not_enough_hours():
        rec = recommend_assignee(Task("Train a classification model", estimated_hours=6,
                                      required_skills=[{"skill": "machine-learning", "min_level": 4}]),
                                 sample)
        assert rec.status == "manual-review" and rec.closest_match.member.id == "m3"
        assert "enough confirmed hours" in rec.reason

    @test
    def rejects_unconfirmed_hours():
        rec = recommend_assignee(Task("Build a dashboard",
                                      required_skills=[{"skill": "bi-tools", "min_level": 4}]),
                                 sample)
        assert rec.status == "manual-review" and "hours not confirmed" in rec.closest_match.reason

    @test
    def nobody_qualified_goes_to_review():
        rec = recommend_assignee(Task("Configure AWS", required_skills=["cloud"]), sample)
        assert rec.status == "manual-review" and rec.selected is None
        assert "No one meets" in rec.reason

    @test
    def batch_uses_up_hours():
        tasks = [Task(f"Data cleaning part {i}", estimated_hours=5,
                      required_skills=[{"skill": "data-cleaning", "min_level": 4}]) for i in (1, 2)]
        first, second = recommend_batch(tasks, sample)
        assert first.selected.id == "m2" and second.status == "manual-review"
        assert sample[1].available_hours == 8  # original unchanged

    @test
    def approval_subtracts_hours():
        updated = apply_approval(sample, "m2", 3)
        assert next(m for m in updated if m.id == "m2").available_hours == 5
        try:
            apply_approval(sample, "m4", 1)
            raise AssertionError("expected an error")
        except ValueError as e:
            assert "not confirmed" in str(e)

    @test
    def prompt_lists_only_eligible():
        rec = recommend_assignee(Task("Write SQL joins for the orders table"), sample)
        prompt = build_delegation_prompt(rec)
        assert "m2" in prompt and "m4" not in prompt
        assert build_delegation_prompt(
            recommend_assignee(Task("Set up AWS", required_skills=["cloud"]), sample)) is None

    @test
    def resolve_checks_llm_answer():
        rec = recommend_assignee(Task("Write a Python function for the parser"), sample)
        eligible_id = next(c.member.id for c in rec.candidates if c.eligible)
        assert resolve_assignee(f'{{"assigneeId":"{eligible_id}"}}', rec)["source"] == "llm"
        bad = resolve_assignee('{"assigneeId":"m4"}', rec)
        assert bad["source"] == "matcher" and bad["assignee"].id == rec.selected.id

    @test
    def demo_matches_documentation():
        results = [r.selected.id if r.selected else None for r in recommend_batch(DEMO_TASKS, TEAM)]
        assert results == ["usr_alice", "usr_bob", "usr_charlie", "usr_charlie", "usr_alice", None], results

    for fn in tests:
        fn()
        print(f"PASS  {fn.__name__}")
    print(f"\n{len(tests)} tests passed")


if __name__ == "__main__":
    if "--test" in sys.argv:
        run_tests()
    else:
        run_demo()
