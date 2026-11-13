export type ChunkType = 'claim' | 'question' | 'noise';
export type ChunkCategory = 'schedule' | 'progress' | 'skills' | 'other';
export type ScheduleSubType = 'deadline' | 'availability';

export interface ParsedChunk {
  id: string;
  type: ChunkType;
  category: ChunkCategory;
  subType?: ScheduleSubType;
  text: string;
  extractedFact?: string;
}

export interface ParsedMessageEnvelope {
  messageId: string;
  senderId: string;
  senderName: string;
  timestamp: string;
  rawText: string;
  chunks: ParsedChunk[];
}