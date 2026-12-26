import assert from 'node:assert/strict';
import { cleanDiscordText } from 'swearproof-discord';

const emoji = 'exam<:dot:123456789012345678>ple';
const link = '[ex](https://example.org)ample';

assert.equal(cleanDiscordText(emoji).text, 'example');
assert.equal(cleanDiscordText(link).text, 'example');
console.log(cleanDiscordText(emoji).text);
