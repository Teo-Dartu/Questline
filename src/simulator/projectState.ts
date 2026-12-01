/**
 * Standing project context for the Teams simulator.
 * The sidebar and the simulate-chat roster both use this object.
 */

export interface SimulatorMember {
  userId: string;
  name: string;
  assignment: string;
  bandwidth: string;
  skills: string[];
  availableHours: number;
}

export const PROJECT_STATE = {
  name: 'AI Group Manager',
  milestone: 'Milestone 1: Due in 48h',
  tasks: [
    { name: 'Database Setup', status: 'Completed' },
    { name: 'Backend API', status: 'In Progress' },
    { name: 'Docker Deployment', status: 'Pending' }
  ],
  roster: [
    { userId: 'usr_alice', name: 'Alice', assignment: 'API', bandwidth: '0h/sick', skills: [], availableHours: 0 },
    { userId: 'usr_bob', name: 'Bob', assignment: 'DB', bandwidth: '4h open', skills: ['Docker', 'PostgreSQL'], availableHours: 4 },
    { userId: 'usr_charlie', name: 'Charlie', assignment: 'Docs', bandwidth: '6h open', skills: ['React', 'Python'], availableHours: 6 }
  ] satisfies SimulatorMember[]
};
