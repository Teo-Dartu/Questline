export type ChunkType = 'claim' | 'question' | 'noise' | 'project_definition' | 'availability' | 'task_volunteer' | 'new_task';
export type ChunkCategory = 'schedule' | 'progress' | 'skills' | 'other';
export type ScheduleSubType = 'deadline' | 'availability';
export type IntakeTag = 'skill_profile' | 'availability_intake';

export interface ParsedChunk {
  id: string;
  type: ChunkType;
  category: ChunkCategory;
  subType?: ScheduleSubType;
  intake?: IntakeTag;
  text: string;
  extractedFact?: string;
  availableDays?: string[];
  estimatedHours?: number | null;
}

export interface RecentChatMessage {
  senderName: string;
  text: string;
}

export interface ParsedMessageEnvelope {
  messageId: string;
  senderId: string;
  senderName: string;
  timestamp: string;
  rawText: string;
  resolvedText?: string;
  chunks: ParsedChunk[];
}