import assert from 'node:assert/strict';
import { createTextGuard } from 'swearproof-discord';

const guard = createTextGuard({ blockedWords: ['example'] });

assert.equal(guard.check('hello').actionable, false);
assert.equal(guard.check('an example').actionable, true);
assert.equal(guard.censor('an example', '[removed]'), 'an [removed]');
console.log(guard.censor('an example', '[removed]'));

const contextual = createTextGuard({
    masking: true,
    blockedWords: ['pineapple'],
    rules: [
        {
            id: 'insult',
            term: 'example',
            mode: 'keyword',
            inflections: true,
            context: { require: 'directed' },
        },
    ],
});

assert.equal(contextual.check('you are an example').actionable, true);
assert.equal(contextual.check('what an example').flagged, true);
assert.equal(contextual.check('pine**ple').flagged, true);
