const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCents, splitBudget } = require('../regra-50-30-20');

test('interpreta valores em reais, incluindo agrupamento e centavos', () => {
  for (const value of ['3000', '3.000', '3.000,00', 'R$ 3.000,00']) assert.equal(parseCents(value), 300000);
  assert.equal(parseCents('0,01'), 1);
  assert.equal(parseCents('999.999.999,99'), 99999999999);
  for (const value of ['', '0', '-10', '3,000', '30.00,00', '3e5', '1000000000']) assert.equal(parseCents(value), null);
});

test('divide 50/30/20 e preserva a soma até o centavo', () => {
  assert.deepEqual(splitBudget(300000), [150000, 90000, 60000]);
  assert.deepEqual(splitBudget(1), [1, 0, 0]);
  assert.deepEqual(splitBudget(3), [1, 1, 1]);
  for (let cents = 1; cents <= 1000; cents++) {
    assert.equal(splitBudget(cents).reduce((a, b) => a + b, 0), cents);
  }
});
