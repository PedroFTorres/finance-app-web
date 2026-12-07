const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup() {
  const context = vm.createContext({document: {addEventListener() {}}, window: {}, Date, console});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../investimentos/investimentos.js'), 'utf8'), context);
  return expression => JSON.parse(JSON.stringify(vm.runInContext(expression, context)));
}

test('extrato separa aporte e resgate na data efetiva sem misturar produtos', () => {
  const run = setup();
  const entries = run(`investmentStatementEntries({aportes:[{id:'a',data_aplicacao:'2026-01-03',valor_aplicado:100}]},[
    {id:'r',investimento_id:'a',data_resgate:'2026-11-10',valor_principal_resgatado:40,valor_liquido:43,rendimento_bruto:5,iof:0,ir:2},
    {id:'outro',investimento_id:'b',data_resgate:'2026-11-11',valor_principal_resgatado:90}
  ])`);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].data, '2026-11-10');
  assert.equal(entries[0].liquido, 43);
  assert.equal(entries[0].principal, 40);
  assert.equal(entries[0].impostos, 2);
  assert.equal(entries[1].data, '2026-01-03');
  assert.equal(entries[1].rendimento, null);
});

test('intervalos incluem ano e mês completos, bissexto e validam datas', () => {
  const run = setup();
  assert.deepEqual(run(`investmentStatementRange('month',{month:'2024-02'})`), {start:'2024-02-01',end:'2024-02-29'});
  assert.deepEqual(run(`investmentStatementRange('year',{year:'2026'})`), {start:'2026-01-01',end:'2026-12-31'});
  assert.equal(run(`investmentStatementRange('custom',{start:'2026-02-30',end:'2026-03-10'})`), null);
  assert.equal(run(`investmentStatementRange('custom',{start:'2026-12-01',end:'2026-11-01'})`), null);
  assert.equal(run(`investmentStatementRange('month',{month:''})`), null);
});

test('filtro inclusivo calcula totais de todo o período e pagina no máximo dez registros', () => {
  const run = setup();
  const result = run(`investmentStatementPage(Array.from({length:26},(_,i)=>({id:i,data:'2026-11-01',tipo:i%2?'resgate':'aporte',principal:10})),{start:'2026-11-01',end:'2026-11-01'},'all',2)`);
  assert.equal(result.count, 26);
  assert.equal(result.rows.length, 10);
  assert.equal(result.aportes, 130);
  assert.equal(result.resgates, 130);
  assert.equal(result.pages, 3);
  assert.equal(result.page, 2);
  const empty = run(`investmentStatementPage([{data:'2026-10-31',tipo:'aporte',principal:10}],{start:'2026-11-01',end:'2026-11-30'},'all',9)`);
  assert.equal(empty.count, 0);
  assert.equal(empty.page, 1);
});

test('tipos, valores negativos e principal não se confundem com líquido', () => {
  const run = setup();
  const result = run(`investmentStatementPage(investmentStatementEntries({aportes:[{id:'a',data_aplicacao:'2026-01-01',valor_aplicado:100}]},[{id:'r',investimento_id:'a',data_resgate:'2026-02-01',valor_principal_resgatado:100,valor_liquido:90,rendimento_bruto:-10}]),{start:'',end:''},'resgate')`);
  assert.equal(result.count, 1);
  assert.equal(result.resgates, 100);
  assert.equal(result.aportes, 0);
  assert.equal(result.rows[0].rendimento, -10);
  assert.equal(result.rows[0].liquido, 90);
});
