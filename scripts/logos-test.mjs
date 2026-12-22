import assert from 'node:assert';
import { logoUrl, monogramOf, logoChip, logoNeedsDarkChip } from '../public/js/logos.js';
assert.equal(logoUrl('NVDA'), 'https://images.financialmodelingprep.com/symbol/NVDA.png');
assert.equal(logoUrl('brk.b'), 'https://images.financialmodelingprep.com/symbol/BRK.B.png');
assert.equal(logoUrl(''), null);
assert.equal(logoUrl('<script>'), null);
assert.equal(monogramOf('BRK.B'), 'BR');
assert.ok(logoChip('MU').includes('<img'));
assert.ok(logoChip('MU').includes('onerror'));
assert.ok(!logoChip('').includes('<img'));
// White artwork on transparency (ARQQ/IONQ) needs a dark chip; dark art stays white.
const px = (r, g, b, a) => [r, g, b, a];
const rep = (arr, n) => new Uint8ClampedArray(Array.from({ length: n }, () => arr).flat());
assert.equal(logoNeedsDarkChip(rep([...px(255,255,255,255), ...px(0,0,0,0)], 64)), true);
assert.equal(logoNeedsDarkChip(rep([...px(10,10,10,255), ...px(0,0,0,0)], 64)), false);
assert.equal(logoNeedsDarkChip(rep(px(255,255,255,255), 64)), false); // opaque white bg
console.log('logos tests: 11 passed, 0 failed');
