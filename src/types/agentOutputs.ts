// src/types/agentOutputs.ts

// What Member 1 (Schedule Agent) returns to the Delegator
export interface ScheduleSummary {
    memberId: string;
    freeHoursToday: number | null; // null means unknown; 0 means none
    freeHoursThisWeek: number | null;
    upcomingHardDeadlines: { taskId: string; deadline: string }[];
    activeConstraints: string[]; // e.g. ["Doctor appointment 2-4 PM", "Out sick"]
    availableDays?: string[];
    availableWindows?: string[];
    blockedDays?: string[];
    estimatedHours?: number | null;
    needsClarification?: boolean;
    sharedDays?: string[];
  }
  
  // What Member 2 (Skills Agent) returns to the Delegator
  export interface SkillsSummary {
    memberId: string;
    proficiencies: string[];     // e.g. ["React", "CSS", "Documentation"]
    reportedFriction: string[];  // e.g. ["Docker", "PostgreSQL"]
    pairingPreferences: string[];
  }
  
  // What Member 3 (Progress Agent) returns to the Delegator
  export interface ProgressSummary {
    milestoneId: string;
    completedTasks: string[];
    blockedTasks: { taskId: string; blockedBy: string; reason: string }[];
    criticalPathStatus: 'on_track' | 'at_risk' | 'delayed';
    hoursUntilDeadline: number;
  }