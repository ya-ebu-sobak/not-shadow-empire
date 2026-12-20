import assert from 'node:assert/strict';
import test from 'node:test';

import { computeProtectedReserve, getTreasuryPropertyFlowForecast } from './propertyEconomy';
import { buildLedgerFlowLines, buildStageDrifts, findUntracedOutflows } from './debugLog';
import type { MoneyTransferRecord } from './types';

test('protected labor reserve is capped by actual demand, leaving priority 1-2 budget available', () => {
  const availableWorkers = 100;
  const protectedNeed = 5;
  const reserve = computeProtectedReserve(availableWorkers, protectedNeed);

  assert.equal(reserve, 5);
  assert.equal(availableWorkers - reserve, 95);
});

test('wallet flow lines aggregate ledger amounts in cents before converting to credits', () => {
  const ledger: MoneyTransferRecord[] = [
    { turn: 23, from: 'citizens:city-a', to: 'state:0', amountCents: 101, reason: 'tax' },
    { turn: 23, from: 'citizens:city-a', to: 'state:0', amountCents: 202, reason: 'tax' },
  ];
  const lines = buildLedgerFlowLines(
    ledger,
    new Set(['citizens:city-a', 'state:0'])
  );

  assert.equal(lines.length, 1);
  assert.equal(lines[0].amount, 3.03);
  assert.equal(lines[0].from, 'citizens');
  assert.equal(lines[0].to, 'treasury');
});

test('stage drift uses ledger-derived flow lines instead of the stale sink lines', () => {
  const ledger: MoneyTransferRecord[] = [
    { turn: 23, from: 'citizens:city-a', to: 'state:0', amountCents: 1234, reason: 'tax' },
  ];
  const ledgerLines = buildLedgerFlowLines(
    ledger,
    new Set(['citizens:city-a', 'state:0'])
  );
  const sink = {
    flowLines: [],
    stageCheckpoints: [{
      stage: 'economy',
      before: { treasury: 0, citizens: 5000, privatePool: 0 },
      after: { treasury: 1234, citizens: 3766, privatePool: 0 },
      lineStartIdx: 0,
    }],
  };

  const [drift] = buildStageDrifts(sink as never, true, ledgerLines);
  assert.equal(drift.treasuryLogged, 12.3);
  assert.equal(drift.citizensLogged, -12.3);
  assert.equal(drift.treasuryDrift, 0);
  assert.equal(drift.citizensDrift, 0);
});


test('property revenue, loss calls, investments and ruins are not reported as unknown outflows', () => {
  const ledger: MoneyTransferRecord[] = [
    { turn: 24, from: 'state:0', to: 'asset:asset-1', amountCents: 500, reason: 'rev:asset-1:state' },
    { turn: 24, from: 'state:0', to: 'asset:asset-1', amountCents: 300, reason: 'loss_call:asset-1:state' },
    { turn: 24, from: 'assetBuffer:asset-1', to: 'state:0', amountCents: 200, reason: 'invest:asset-1:state' },
    { turn: 24, from: 'state:0', to: 'assetBuffer:asset-1', amountCents: 100, reason: 'state_invest:asset-1' },
    { turn: 24, from: 'ruins:12,8', to: 'state:0', amountCents: 150, reason: 'ruins_credits:12,8:state' },
    { turn: 24, from: 'state:0', to: 'mystery:wallet', amountCents: 125, reason: 'unknown_transfer' },
  ];
  const lines = buildLedgerFlowLines(ledger.slice(0, 5), new Set(['state:0', 'asset:asset-1', 'assetBuffer:asset-1', 'ruins:12,8']));

  assert.equal(lines.find((line) => line.label.startsWith('rev:'))?.from, 'treasury');
  assert.equal(lines.find((line) => line.label.startsWith('loss_call:'))?.from, 'treasury');
  assert.equal(lines.find((line) => line.label.startsWith('invest:'))?.from, 'assetBuffer');
  assert.equal(lines.find((line) => line.from === 'ruins')?.to, 'treasury');
  assert.equal(findUntracedOutflows(lines).length, 0);

  const unknown = buildLedgerFlowLines(
    [ledger[5]],
    new Set(['state:0'])
  );
  assert.equal(findUntracedOutflows(unknown).length, 1);
  assert.equal(unknown[0].to, 'external');
});


test('treasury forecast uses exact property ledger inflows and outflows only', () => {
  const state = {
    lastTransferLedger: [
      { turn: 25, from: 'asset:a', to: 'state:0', amountCents: 1234, reason: 'tax:factory' },
      { turn: 25, from: 'asset:a', to: 'state:0', amountCents: 200, reason: 'dividend:a:state' },
      { turn: 25, from: 'ruins:1,2', to: 'state:0', amountCents: 300, reason: 'ruins_credits:1,2:state' },
      { turn: 25, from: 'state:0', to: 'asset:a', amountCents: 400, reason: 'rev:factory:state' },
      { turn: 25, from: 'state:0', to: 'asset:a', amountCents: 500, reason: 'loss_call:a:state' },
      { turn: 25, from: 'state:0', to: 'assetBuffer:a', amountCents: 600, reason: 'state_invest:a' },
      { turn: 25, from: 'privatePool:city', to: 'assetBuffer:a', amountCents: 700, reason: 'invest:a' },
      { turn: 25, from: 'citizens:city', to: 'state:0', amountCents: 800, reason: 'unrelated' },
    ],
  } as never;
  const forecast = getTreasuryPropertyFlowForecast(state, 0);
  assert.equal(forecast.produced, 17.34);
  assert.equal(forecast.consumed, 15);
  assert.equal(forecast.net, 2.34);
});
