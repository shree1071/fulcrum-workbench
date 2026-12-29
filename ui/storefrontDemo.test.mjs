import test from 'node:test';
import assert from 'node:assert/strict';
import { canSendDemoPR, demoCheck, isDemoCommand } from './src/storefrontDemo.ts';

const incident = {
  scenario_id: 'boutique-currency-demo',
  status: 'completed',
  verdict: 'action_required',
  diagnosis_review: { status: 'pending' },
  root_causes: [{ change_ref: 'podchaos/online-boutique-currency-pod-failure' }],
};

test('currency PR needs a reviewed cause or a positive model result', () => {
  assert.equal(canSendDemoPR(incident), true);
  assert.equal(canSendDemoPR({...incident, pull_request: {number: 1}}), false);
  assert.equal(canSendDemoPR({...incident, scenario_id: 'other'}), false);
  assert.equal(canSendDemoPR({...incident, diagnosis_review: {status: 'rejected'}}), false);
  const limited = {...incident, verdict: 'inconclusive'};
  assert.equal(canSendDemoPR(limited), false);
  assert.equal(demoCheck(limited), 'Needs review');
  assert.equal(canSendDemoPR({...limited, diagnosis_review: {status: 'confirmed'}}), true);
  assert.equal(canSendDemoPR({...limited, root_causes: [], diagnosis_review: {status: 'confirmed'}}), false);
});

test('only explicit PR commands omit prior chat context', () => {
  assert.equal(isDemoCommand(incident, 'Send PR'), true);
  assert.equal(isDemoCommand(incident, 'Why did you send a PR?'), false);
  assert.equal(isDemoCommand(null, 'send pr'), false);
});

test('cart review never enables the currency fix', () => {
  const cart = {...incident, scenario_id: 'boutique-cart-demo', namespace: 'boutique-cart-demo',
    workload: 'cartservice', root_causes: [{change_ref: 'podchaos/fulcrum-cart-pod-failure'}]};
  assert.equal(canSendDemoPR(cart), true);
  assert.equal(canSendDemoPR({...cart,root_causes:incident.root_causes}), false);
  assert.equal(canSendDemoPR({...cart,namespace:'boutique'}), false);
  assert.equal(isDemoCommand(cart, 'Send PR'), true);
  assert.equal(isDemoCommand(cart, 'Why was the cart unavailable?'), false);
});
