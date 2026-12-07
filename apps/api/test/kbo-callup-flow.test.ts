import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewKboCallup, type KboCareer } from '@playball/engine';
import { futures } from '../../../packages/engine/test/kbo-callup-fixture.js';
import { careerFlowScreen } from '../src/career-flow-screen.js';
import { applyEngineCommand } from '../src/engine-command.js';

test('KBO Flow resolves an owned E09 call-up or keeps the player in Futures', () => {
  const source = futures(20, 1_000_000);
  assert.equal(source.phaseContext.phase, 'SEASON_PROGRESS');
  const offered = reviewKboCallup(source, 50, source.phaseContext);
  assert.ok(offered);
  const save = { schemaVersion: 1, career: offered };
  const commands = careerFlowScreen(save).commands;
  assert.deepEqual(commands.map(row => row.id), ['accept_callup', 'defer_callup']);
  const event = offered.events.at(-1)!;
  assert.equal(event.definitionId, 'E09');
  for (const command of commands) {
    assert.equal(command.type, 'CAREER_KBO_PLAY_CALLUP');
    assert.equal(command.payload.eventKey, event.eventKey);
    assert.equal(command.payload.eventVersion, event.version);
    const request = { commandId: command.id, expectedRevision: 0, type: command.type, payload: command.payload };
    assert.throws(() => applyEngineCommand(save, { ...request, payload: { ...request.payload, eventVersion: event.version + 1 } }), /EVENT_VERSION/);
    assert.throws(() => applyEngineCommand(save, { ...request, payload: { ...request.payload, command: 'ACK_EVENT' } }), /INVALID_PAYLOAD/);
    const next = applyEngineCommand(save, request).nextState.career as KboCareer;
    const promoted = command.id === 'accept_callup';
    const club = next.world.clubs.find(row => row.id === next.protagonistClubId)!;
    assert.equal(club.firstTeam.includes(next.protagonistKey), promoted);
    assert.equal(next.registration.competitionKey, promoted ? 'KBO' : 'FUTURES');
    assert.equal(next.phaseContext.phase, 'SEASON_PROGRESS');
    assert.equal(next.events.at(-1)?.status, 'RESOLVED');
  }
  assert.equal(offered.events.at(-1)?.status, 'OPEN');
  assert.equal(offered.registration.competitionKey, 'FUTURES');
});
