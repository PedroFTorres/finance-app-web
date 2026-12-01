const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const runtime = require('../runtime-utils');
const source = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../app.html'), 'utf8');

function setup(contas, selected = '') {
  const makeElement = () => {
    const classes = new Set();
    return {
      children: [], attrs: {}, dataset: {}, events: {},
      get innerHTML() { return this.content || ''; },
      set innerHTML(value) { this.content = value; this.children = []; },
      classList: { add: value => classes.add(value), contains: value => classes.has(value),
        toggle(value) { if (classes.has(value)) classes.delete(value); else classes.add(value); } },
      setAttribute(key, value) { this.attrs[key] = value; },
      getAttribute(key) { return this.attrs[key]; },
      appendChild(child) { this.children.push(child); },
      addEventListener(type, handler) { this.events[type] = handler; }
    };
  };
  const select = makeElement(), container = makeElement();
  select.value = selected;
  select.setAttribute('aria-label', 'Conta');
  const context = vm.createContext({
    document: {
      getElementById: id => id === 'modal-conta-select' ? select : container,
      createElement: makeElement, createDocumentFragment: makeElement,
      querySelectorAll: () => []
    },
    IDS: {modalConta: 'modal-conta-select'}, STATE: {contas},
    contaLabel: runtime.accountLabel,
    getBankFromConta: conta => ({name: conta.nome, logo: 'bank.png'}),
    createBankLogo: bank => ({bank})
  });
  const start = source.indexOf('  function createContaOptionContent(');
  const end = source.indexOf('  function renderExtratoContaPicker(', start);
  const pickerStart = source.indexOf('  function renderLancamentoContaPicker(');
  const pickerEnd = source.indexOf('  function renderTransferContaPicker(', pickerStart);
  vm.runInContext(source.slice(start, end) + source.slice(pickerStart, pickerEnd), context);
  return {select, container, render: () => context.renderLancamentoContaPicker()};
}

const contas = [
  {id:'bb-invest', nome:'Banco do Brasil', tipo_conta:'investimento'},
  {id:'bb-current', nome:'Banco do Brasil', tipo_conta:'corrente', numero_conta:'123456'},
  {id:'wallet', nome:'Carteira', tipo_conta:'carteira'}
];

test('novo lançamento usa seletor com logos e mantém o select usado pelo salvamento', () => {
  assert.match(html, /<select id="modal-conta-select" class="hidden" aria-label="Conta"><\/select>/);
  assert.match(html, /id="modal-conta-list"/);
  const {select, container, render} = setup(contas);
  render();
  assert.equal(select.value, 'bb-invest');
  assert.equal(container.children[0].attrs['aria-label'], 'Conta: Banco do Brasil · Investimento');
  const options = container.children[1].children;
  assert.equal(options.length, 3, 'inclui contas correntes, investimentos e carteira');
  assert.equal(options[1].children[0].children[0].bank.logo, 'bank.png');
  assert.equal(options[1].children[0].children[1].children[1].textContent, 'Conta corrente · final 3456');
  options[1].events.click();
  assert.equal(select.value, 'bb-current', 'salvamento recebe o ID da conta selecionada');
  assert.match(container.children[0].attrs['aria-label'], /final 3456/);
});

test('edição e atualização do seletor preservam a conta existente', () => {
  const {select, container, render} = setup(contas, 'wallet');
  render();
  render();
  assert.equal(select.value, 'wallet');
  assert.match(container.children[0].attrs['aria-label'], /Carteira/);
  assert.match(source, /if \(item\.conta_id\) \$\(IDS\.modalConta\)\.value = item\.conta_id;\s+renderLancamentoContaPicker\(\);/);
  assert.match(source, /renderExtratoContaPicker\(\);\s+renderLancamentoContaPicker\(\);/);
});

test('sem contas mostra aviso sem inventar uma conta para salvar', () => {
  const {select, container, render} = setup([]);
  render();
  assert.equal(select.value, '');
  assert.match(container.innerHTML, /Nenhuma conta cadastrada/);
  assert.equal(container.children.length, 0);
});
