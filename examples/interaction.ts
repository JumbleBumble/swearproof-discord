import assert from 'node:assert/strict';
import { checkInteraction, createTextGuard } from 'swearproof-discord';

const guard = createTextGuard({ blockedWords: ['example'] });
const command = (value: string) => ({ options: { data: [{ value }] } });

assert.equal(checkInteraction(guard, command('hello')), true);
assert.equal(checkInteraction(guard, command('example')), false);
console.log('Interaction input checked.');
