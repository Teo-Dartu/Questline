/**
 * Deterministic delegator fixtures.
 * Scenario A: Alice rupture. Scenario B: Bob nominal. Scenario C: Charlie skills match.
 */

import { DelegatorInputContext } from '../../src/types/delegator.js';

const roster = [
  { userId: 'usr_alice', name: 'Alice', skills: ['PostgreSQL', 'Node.js'], availableHours: 0 },
  { userId: 'usr_bob', name: 'Bob', skills: ['Node.js', 'Express', 'Docker'], availableHours: 12 },
  { userId: 'usr_charlie', name: 'Charlie', skills: ['React', 'CSS', 'Docker'], availableHours: 8 }
];

export const SCENARIO_ALICE_RUPTURE: DelegatorInputContext = {
  message: {
    messageId: 'msg-001',
    senderId: 'usr_alice',
    senderName: 'Alice',
    timestamp: '2026-11-28T00:00:00.000Z',
    rawText: "Hey team, bad news—I woke up with a high fever and the flu. I finished the database setup, but I'm completely out of commission and won't be able to touch the API before Friday.",
    chunks: [
      {
        id: 'chunk-1',
        type: 'claim',
        category: 'progress',
        text: 'I finished the database setup',
        extractedFact: 'Database setup completed'
      },
      {
        id: 'chunk-2',
        type: 'claim',
        category: 'schedule',
        subType: 'availability',
        text: "caught the flu and won't have time to work on the API before Friday",
        extractedFact: 'Zero bandwidth until Friday due to illness'
      }
    ]
  },
  schedule: {
    memberId: 'usr_alice',
    freeHoursToday: 0,
    freeHoursThisWeek: 2,
    upcomingHardDeadlines: [{ taskId: 'task_backend_api', deadline: 'Friday' }],
    activeConstraints: ['Out sick until Friday']
  },
  skills: {
    memberId: 'usr_alice',
    proficiencies: ['PostgreSQL', 'Node.js', 'Express'],
    reportedFriction: ['API development time constraints'],
    pairingPreferences: []
  },
  progress: {
    milestoneId: 'milestone-backend-v1',
    completedTasks: ['task_database_setup'],
    blockedTasks: [{ taskId: 'task_backend_api', blockedBy: 'usr_alice', reason: 'illness' }],
    criticalPathStatus: 'at_risk',
    hoursUntilDeadline: 48
  },
  teamRoster: roster
};

export const SCENARIO_BOB_NOMINAL: DelegatorInputContext = {
  message: {
    messageId: 'msg-002',
    senderId: 'usr_bob',
    senderName: 'Bob',
    timestamp: '2026-11-28T00:00:00.000Z',
    rawText: 'Just pushed the API docs update. Feeling pretty good about it — milestone is on track.',
    chunks: [
      {
        id: 'chunk-3',
        type: 'claim',
        category: 'progress',
        text: 'Pushed the API docs update. Milestone is on track.',
        extractedFact: 'API docs update completed and milestone is on track'
      }
    ]
  },
  schedule: {
    memberId: 'usr_bob',
    freeHoursToday: 4,
    freeHoursThisWeek: 14,
    upcomingHardDeadlines: [],
    activeConstraints: []
  },
  skills: {
    memberId: 'usr_bob',
    proficiencies: ['Node.js', 'TypeScript'],
    reportedFriction: [],
    pairingPreferences: []
  },
  progress: {
    milestoneId: 'milestone-backend-v1',
    completedTasks: ['task_api_docs'],
    blockedTasks: [],
    criticalPathStatus: 'on_track',
    hoursUntilDeadline: 72
  },
  teamRoster: roster
};

export const SCENARIO_CHARLIE_SKILLS_MATCH: DelegatorInputContext = {
  message: {
    messageId: 'msg-003',
    senderId: 'usr_charlie',
    senderName: 'Charlie',
    timestamp: '2026-11-28T00:00:00.000Z',
    rawText: 'Hey, does anyone know how to deploy Docker to Render? I can write the steps up if someone pairs with me.',
    chunks: [
      {
        id: 'chunk-4',
        type: 'question',
        category: 'skills',
        text: 'Does anyone know how to deploy Docker to Render?',
        extractedFact: 'Seeking Docker on Render deployment expertise'
      }
    ]
  },
  schedule: {
    memberId: 'usr_charlie',
    freeHoursToday: 5,
    freeHoursThisWeek: 16,
    upcomingHardDeadlines: [],
    activeConstraints: []
  },
  skills: {
    memberId: 'usr_charlie',
    proficiencies: ['React', 'CSS'],
    reportedFriction: ['Docker deployment'],
    pairingPreferences: ['Docker']
  },
  progress: {
    milestoneId: 'milestone-frontend-v1',
    completedTasks: [],
    blockedTasks: [],
    criticalPathStatus: 'on_track',
    hoursUntilDeadline: 96
  },
  teamRoster: roster
};
