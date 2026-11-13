import * as fs from 'fs';
import * as path from 'path';

export type AgentFolderName = 'scheduleAgent' | 'skillsAgent' | 'progressAgent' | 'delegator';

interface ReadmeStatusUpdate {
  agentFolder: AgentFolderName;
  status: 'Ready' | 'In Development' | 'Testing' | 'Blocked';
  lastActionSummary: string;
}

interface IncidentReport {
  agentFolder: AgentFolderName;
  title: string;
  rupture: string;   // What broke or what unexpected data came in
  response: string;  // What the agent did to handle it / fallback
  result: string;    // The current outcome
}

/**
 * 1. Automatically updates the agent's local README.md status section without manual editing.
 */
export function updateAgentReadme({ agentFolder, status, lastActionSummary }: ReadmeStatusUpdate) {
  const folderPath = path.join(process.cwd(), 'src', 'agents', agentFolder);
  const readmePath = path.join(folderPath, 'README.md');
  const now = new Date().toLocaleString();

  // If README doesn't exist yet in that folder, initialize it with a header
  if (!fs.existsSync(readmePath)) {
    const initialContent = `# ${agentFolder}\n\n## Automated Live Status\n*(Updated automatically by agent runs)*\n`;
    fs.writeFileSync(readmePath, initialContent, 'utf8');
  }

  const statusBlock = `
## Automated Live Status
- **Last Active:** ${now}
- **Current Status:** \`${status}\`
- **Latest Operation:** ${lastActionSummary}
`;

  let currentContent = fs.readFileSync(readmePath, 'utf8');

  // Replace existing status block or append if not present
  if (currentContent.includes('## Automated Live Status')) {
    currentContent = currentContent.replace(/## Automated Live Status[\s\S]*?(?=\n## |$)/, statusBlock.trim() + '\n\n');
  } else {
    currentContent += '\n' + statusBlock;
  }

  fs.writeFileSync(readmePath, currentContent, 'utf8');
}

/**
 * 2. Automatically appends a structured incident to the agent's local INCIDENT_LOG.md.
 */
export function logAgentIncident({ agentFolder, title, rupture, response, result }: IncidentReport) {
  const folderPath = path.join(process.cwd(), 'src', 'agents', agentFolder);
  const incidentPath = path.join(folderPath, 'INCIDENT_LOG.md');
  const timestamp = new Date().toISOString();

  // If INCIDENT_LOG doesn't exist yet, add title header
  if (!fs.existsSync(incidentPath)) {
    fs.writeFileSync(incidentPath, `# ${agentFolder} - Incident & Debugging Log\n\n`, 'utf8');
  }

  const incidentBlock = `
### [${timestamp}] ${title}
- **Rupture (What happened):** ${rupture}
- **Response (How system reacted):** ${response}
- **Result (Current outcome):** ${result}

---
`;

  // Appends cleanly to the bottom of the agent's specific file
  fs.appendFileSync(incidentPath, incidentBlock, 'utf8');
}