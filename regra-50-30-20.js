/* global module */
(() => {
  'use strict';
  function parseCents(input) {
    const value = input.trim().replace(/^R\$\s*/, '');
    if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(value)) return null;
    const [integer, decimal = ''] = value.split(',');
    const cents = Number(integer.replaceAll('.', '')) * 100 + Number(decimal.padEnd(2, '0'));
    return Number.isSafeInteger(cents) && cents > 0 && cents <= 99999999999 ? cents : null;
  }
  function splitBudget(cents) {
    const percentages = [50, 30, 20];
    const shares = percentages.map(percent => Math.floor(cents * percent / 100));
    const order = percentages.map((percent, index) => ({ index, rest: cents * percent % 100 }))
      .sort((a, b) => b.rest - a.rest);
    const remaining = cents - shares.reduce((sum, share) => sum + share, 0);
    for (let i = 0; i < remaining; i++) shares[order[i].index]++;
    return shares;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { parseCents, splitBudget };
  if (typeof document === 'undefined') return;
  const form = document.getElementById('budget-calculator');
  if (!form) return;
  const input = document.getElementById('budget-income');
  const error = document.getElementById('budget-error');
  const result = document.getElementById('budget-result');
  const formatter = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  form.hidden = false;
  form.addEventListener('submit', event => {
    event.preventDefault();
    const cents = parseCents(input.value);
    if (cents === null) {
      result.hidden = true;
      error.hidden = false;
      error.textContent = 'Informe um valor positivo no formato 3000 ou 3.000,00, de até R$ 999.999.999,99.';
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    error.hidden = true;
    error.textContent = '';
    input.removeAttribute('aria-invalid');
    const ids = ['budget-needs', 'budget-wants', 'budget-goals'];
    splitBudget(cents).forEach((share, index) => {
      document.getElementById(ids[index]).textContent = formatter.format(share / 100);
    });
    result.hidden = false;
  });
  input.addEventListener('input', () => {
    result.hidden = true;
    error.hidden = true;
    error.textContent = '';
    input.removeAttribute('aria-invalid');
  });
})();
