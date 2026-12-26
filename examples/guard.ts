import assert from 'node:assert/strict';
import { createTextGuard } from 'swearproof-discord';

const guard = createTextGuard({ blockedWords: ['example'] });

assert.equal(guard.check('hello').actionable, false);
assert.equal(guard.check('an example').actionable, true);
assert.equal(guard.censor('an example', '[removed]'), 'an [removed]');
console.log(guard.censor('an example', '[removed]'));
