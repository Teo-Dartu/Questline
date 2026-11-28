/**
 * Isolated delegator checks against the three static fixtures.
 */

import { runDelegator } from '../../src/agents/delegator/index.js';
import {
  SCENARIO_ALICE_RUPTURE,
  SCENARIO_BOB_NOMINAL,
  SCENARIO_CHARLIE_SKILLS_MATCH
} from '../fixtures/mock-agent-outputs.js';

async function runUnitTests() {
  console.log('==================================================');
  console.log('RUNNING DELEGATOR ISOLATED UNIT TESTS');
  console.log('==================================================\n');

  let passed = 0;
  let failed = 0;

  try {
    console.log('Scenario A: Alice Rupture...');
    const result1 = await runDelegator(SCENARIO_ALICE_RUPTURE);
    console.log(`   -> Rebalance Proposed: ${result1.rebalanceProposed}`);
    console.log(`   -> Reassigned To:      ${result1.reassignedTo}`);
    console.log(`   -> Requires Approval:  ${result1.requiresApproval}`);

    if (result1.rebalanceProposed === true && result1.requiresApproval === true) {
      console.log('   PASS: Appropriately triggered approval-gated rebalance.\n');
      passed++;
    } else {
      console.error('   FAIL: Expected rebalanceProposed=true and requiresApproval=true.\n');
      failed++;
    }
  } catch (err: unknown) {
    console.error('   EXCEPTION in Scenario A:', err instanceof Error ? err.message : err);
    failed++;
  }

  try {
    console.log('Scenario B: Bob Nominal...');
    const result2 = await runDelegator(SCENARIO_BOB_NOMINAL);
    console.log(`   -> Rebalance Proposed: ${result2.rebalanceProposed}`);
    console.log(`   -> Action: ${result2.actionSummary}`);

    if (result2.rebalanceProposed === false) {
      console.log('   PASS: Maintained the status quo.\n');
      passed++;
    } else {
      console.error('   FAIL: Rebalance proposed when the milestone was on track.\n');
      failed++;
    }
  } catch (err: unknown) {
    console.error('   EXCEPTION in Scenario B:', err instanceof Error ? err.message : err);
    failed++;
  }

  try {
    console.log('Scenario C: Charlie Skills Match...');
    const result3 = await runDelegator(SCENARIO_CHARLIE_SKILLS_MATCH);
    console.log(`   -> Action: ${result3.actionSummary}`);
    console.log(`   -> Pairing Suggested: ${JSON.stringify(result3.suggestedPairing)}`);

    const summary = result3.actionSummary.toLowerCase();
    if (result3.suggestedPairing || summary.includes('docker') || summary.includes('pair')) {
      console.log('   PASS: Addressed the skills question.\n');
      passed++;
    } else {
      console.error('   FAIL: Skills question was not addressed.\n');
      failed++;
    }
  } catch (err: unknown) {
    console.error('   EXCEPTION in Scenario C:', err instanceof Error ? err.message : err);
    failed++;
  }

  console.log('==================================================');
  console.log(`SUMMARY: ${passed} Passed, ${failed} Failed`);
  console.log('==================================================');

  if (failed > 0) process.exit(1);
}

runUnitTests();
