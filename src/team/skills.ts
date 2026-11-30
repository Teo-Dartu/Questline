// Skill catalog used by the delegator to match tasks to team members.
// Each skill has keywords; if a task's text contains a keyword, the task needs that skill.
// Add keywords here when the delegator misses a task it should have recognized.

export type SkillCategory =
  | "programming"
  | "analysis"
  | "visualization"
  | "data-engineering"
  | "ai-automation"
  | "tools";

export interface SkillDefinition {
  id: string;
  name: string;
  category: SkillCategory;
  description: string;
  keywords: readonly string[];
}

export const SKILLS = [
  // ── Programming and scripting ─────────────────────────────────────────
  {
    id: "python",
    name: "Python",
    category: "programming",
    description: "pandas, NumPy, scikit-learn, matplotlib/seaborn, Jupyter notebooks",
    keywords: ["python", "pandas", "numpy", "scikit-learn", "sklearn", "matplotlib", "seaborn", "jupyter", "notebook", ".py"],
  },
  {
    id: "sql",
    name: "SQL",
    category: "programming",
    description: "joins, aggregations, window functions, CTEs, query optimization",
    keywords: ["sql", "query", "queries", "join", "joins", "aggregation", "window function", "cte", "group by", "query optimization"],
  },
  {
    id: "r",
    name: "R",
    category: "programming",
    description: "statistics-heavy work with tidyverse and ggplot2",
    keywords: ["r script", "in r", "using r", "tidyverse", "ggplot", "ggplot2", "dplyr", "rmarkdown", "r markdown"],
  },
  {
    id: "scripting",
    name: "Basic scripting",
    category: "programming",
    description: "automating repetitive tasks, working with APIs and JSON",
    keywords: ["script", "scripting", "automate", "automation script", "json", "bash", "powershell", "cron"],
  },
  {
    id: "typescript",
    name: "TypeScript / Node.js",
    category: "programming",
    description: "TypeScript, Node.js, Express servers, npm and tsx (the Questline codebase)",
    keywords: ["typescript", "node.js", "nodejs", "express", "npm", "tsx", "tsc", "type error", "server.ts"],
  },

  // ── Data analysis and modeling ────────────────────────────────────────
  {
    id: "data-cleaning",
    name: "Data cleaning and preparation",
    category: "analysis",
    description: "missing values, outliers, feature engineering",
    keywords: ["clean", "cleaning", "missing values", "outlier", "outliers", "feature engineering", "data prep", "preprocessing", "impute", "dedupe"],
  },
  {
    id: "statistics",
    name: "Statistics",
    category: "analysis",
    description: "hypothesis testing, regression, A/B testing, confidence intervals",
    keywords: ["statistic", "statistics", "statistical", "hypothesis", "regression", "a/b test", "ab test", "t-test", "confidence interval", "p-value", "anova"],
  },
  {
    id: "machine-learning",
    name: "Machine learning",
    category: "analysis",
    description: "classification, clustering, model evaluation (AUC, precision/recall), cross-validation",
    keywords: ["machine learning", "ml", "ml model", "train a model", "model training", "classification", "classifier", "clustering", "k-means", "auc", "roc curve", "precision", "recall", "cross-validation", "xgboost", "random forest"],
  },
  {
    id: "predictive-analytics",
    name: "Predictive and prescriptive analytics",
    category: "analysis",
    description: "forecasting, optimization, scenario analysis",
    keywords: ["forecast", "forecasting", "predict", "prediction", "optimization", "optimize", "scenario", "what-if", "prescriptive", "time series"],
  },

  // ── Data visualization and BI ─────────────────────────────────────────
  {
    id: "bi-tools",
    name: "Tableau / Power BI",
    category: "visualization",
    description: "dashboards, calculated fields, DAX in Power BI",
    keywords: ["tableau", "power bi", "powerbi", "dax", "calculated field", "dashboard", "dashboards"],
  },
  {
    id: "excel",
    name: "Excel (advanced)",
    category: "visualization",
    description: "pivot tables, XLOOKUP, Power Query, Solver, macros/VBA",
    keywords: ["excel", "spreadsheet", "pivot", "pivot table", "xlookup", "vlookup", "power query", "solver", "macro", "macros", "vba", "xlsx"],
  },
  {
    id: "data-storytelling",
    name: "Storytelling with data",
    category: "visualization",
    description: "picking the right chart and designing clear dashboards and slides",
    keywords: ["storytelling", "chart", "charts", "visualization", "visualize", "presentation", "slides", "deck", "infographic"],
  },

  // ── Databases and data engineering ────────────────────────────────────
  {
    id: "relational-db",
    name: "Relational databases",
    category: "data-engineering",
    description: "MySQL, PostgreSQL, SQL Server",
    keywords: ["database", "mysql", "postgres", "postgresql", "sql server", "schema", "table design", "erd"],
  },
  {
    id: "cloud-data-platforms",
    name: "Cloud data platforms",
    category: "data-engineering",
    description: "Snowflake, BigQuery, Databricks",
    keywords: ["snowflake", "bigquery", "databricks", "data warehouse", "lakehouse", "spark"],
  },
  {
    id: "etl",
    name: "ETL/ELT pipelines",
    category: "data-engineering",
    description: "moving and transforming data between systems",
    keywords: ["etl", "elt", "pipeline", "pipelines", "ingest", "ingestion", "data load", "transform data", "dbt", "airflow"],
  },
  {
    id: "cloud",
    name: "Cloud basics",
    category: "data-engineering",
    description: "AWS, Azure or GCP: storage, compute, managed services",
    keywords: ["aws", "azure", "gcp", "google cloud", "s3", "ec2", "lambda", "cloud", "deploy", "deployment", "hosting"],
  },

  // ── AI and automation ─────────────────────────────────────────────────
  {
    id: "llm-agents",
    name: "LLMs and AI agents",
    category: "ai-automation",
    description: "prompt engineering, tool use, workflow design",
    keywords: ["llm", "agent", "agents", "prompt", "prompts", "prompt engineering", "groq", "openai", "gpt", "claude", "tool use", "rag", "embedding"],
  },
  {
    id: "api-integrations",
    name: "APIs and integrations",
    category: "ai-automation",
    description: "connecting Shopify, email, CRM or Teams to an agent",
    keywords: ["api", "apis", "integration", "integrate", "webhook", "shopify", "crm", "email integration", "rest api", "endpoint", "oauth", "teams bot"],
  },
  {
    id: "no-code-automation",
    name: "No-code/low-code automation",
    category: "ai-automation",
    description: "Zapier, Make, Power Automate",
    keywords: ["zapier", "make.com", "power automate", "no-code", "low-code", "workflow automation"],
  },
  {
    id: "microsoft-graph",
    name: "Microsoft Graph / Teams development",
    category: "ai-automation",
    description: "Microsoft Graph API, Teams apps and bots, Outlook calendar access, Azure app registration",
    keywords: ["microsoft graph", "graph api", "outlook calendar", "calendar api", "teams app", "adaptive card", "app registration", "entra"],
  },

  // ── Software and collaboration tools ──────────────────────────────────
  {
    id: "git",
    name: "Git/GitHub",
    category: "tools",
    description: "version control and collaborative coding",
    keywords: ["git", "github", "repo", "repository", "pull request", "merge conflict", "version control"],
  },
  {
    id: "ide",
    name: "IDEs",
    category: "tools",
    description: "VS Code, Jupyter, RStudio",
    keywords: ["vs code", "vscode", "rstudio", "ide", "dev environment", "setup environment"],
  },
  {
    id: "project-tools",
    name: "Project tools",
    category: "tools",
    description: "Jira, Trello, Asana, Notion, MS Teams",
    keywords: ["jira", "trello", "asana", "notion", "ms teams", "microsoft teams", "planner", "project timeline", "meeting notes", "standup"],
  },
] as const satisfies readonly SkillDefinition[];

export type SkillId = (typeof SKILLS)[number]["id"];

export const SKILL_IDS: readonly SkillId[] = SKILLS.map((s) => s.id);

const SKILL_BY_ID = new Map<string, SkillDefinition>(SKILLS.map((s) => [s.id, s]));

export function isSkillId(value: string): value is SkillId {
  return SKILL_BY_ID.has(value);
}

export function getSkill(id: SkillId): SkillDefinition {
  return SKILL_BY_ID.get(id)!;
}

/** 1 = beginner, 2 = basic, 3 = intermediate, 4 = advanced, 5 = expert */
export type Proficiency = 1 | 2 | 3 | 4 | 5;

export const PROFICIENCY_LABELS: Record<Proficiency, string> = {
  1: "beginner",
  2: "basic",
  3: "intermediate",
  4: "advanced",
  5: "expert",
};
