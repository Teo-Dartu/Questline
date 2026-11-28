import { parseChatMessage } from '../../src/tools/messageParser.js';

async function test() {
  console.log("=== Testing Message Parser with Compound Statements ===\n");

  const sampleMessages = [
    {
      sender: "Alice",
      text: "I finished the database setup, but I caught the flu and won't have time to work on the API before Friday. Does anyone know how to deploy Docker to Render?"
    },
    {
      sender: "Bob",
      text: "haha sounds good, thanks everyone!"
    },
    {
      sender: "Charlie",
      text: "Can we push the team sync to 4 PM tomorrow instead?"
    }
  ];

  for (const msg of sampleMessages) {
    console.log(`\n--- Input from ${msg.sender}: "${msg.text}" ---`);
    const envelope = await parseChatMessage(msg.text, 'usr_1', msg.sender);
    
    console.log(`Extracted chunks: ${envelope.chunks.length}`);
    envelope.chunks.forEach((c) => {
      console.log(`  - [${c.type.toUpperCase()}] [${c.category.toUpperCase()}${c.subType ? `:${c.subType}` : ''}] -> "${c.text}"`);
    });
  }
}

test();
