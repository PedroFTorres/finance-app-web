const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('oferta de planos mostra somente teste grátis e Pro sem anunciar o beta VIP', () => {
  const html = read('upgrade.html');
  assert.equal((html.match(/<section class="plan /g)||[]).length,2);
  assert.doesNotMatch(html,/Plano VIP|CONVITE|Liberação por convite|class="plan vip"/i);
  assert.match(html,/id="btn-assinar-pro"/);
  assert.match(html,/JSON.stringify\(\{ plan: "pro" \}\)/);
  assert.match(html,/R\$ 19,90 \/ 30 dias/);
  assert.match(read('styles.css'),/\.plans\s*\{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
});

function setup() {
  const nodes = Array.from({length:4}, () => ({
    hidden:true, attrs:{}, classList:{toggle(){}},
    setAttribute(name,value){this.attrs[name]=value;}, removeAttribute(name){delete this.attrs[name];}
  }));
  const window = {addEventListener(){}};
  vm.runInNewContext(read('premium-access-client.js'), {
    window, document:{querySelectorAll:()=>nodes}, Date, setTimeout, console
  });
  return {nodes, access:window.ArolixAccess};
}

test('menus privados ficam ocultos para Free, trial, Pro e VIP inválido', () => {
  const {nodes,access} = setup();
  const vip = {plano:'vip', subscription_status:'active'};
  for (const profile of [null, {}, {plano:'free',created_at:new Date().toISOString()},
    {plano:'pro',subscription_status:'active'}, {...vip,subscription_status:'inactive'},
    {...vip,subscription_ends_at:'2020-01-01'}, {...vip,plano_expira_em:'2020-01-01'}]) {
    access.syncVipNavigation(vip);
    assert(nodes.every(node=>!node.hidden));
    access.syncVipNavigation(profile);
    assert(nodes.every(node=>node.hidden), JSON.stringify(profile));
  }
});

test('VIP ativo vê ambos os módulos mesmo se o menu for criado depois do perfil', () => {
  const {nodes,access} = setup();
  access.syncVipNavigation({plano:'vip',subscription_status:'active',subscription_ends_at:'2099-01-01'});
  assert(nodes.every(node=>!node.hidden));
  nodes.forEach(node=>{node.hidden=true;});
  access.syncVipNavigation();
  assert(nodes.every(node=>!node.hidden));
  access.syncVipNavigation(null);
  assert(nodes.every(node=>node.hidden));
});

test('shell inicia privado oculto e reaplica a decisão central de acesso', () => {
  const source = read('interface.js');
  assert.match(source,/\['investimentos', 'capitalizacao'\]\.includes\(name\)[\s\S]*?data-requires-investment[\s\S]*?node.hidden = true/);
  assert.match(source,/document.body.prepend\(sidebar\);\s+window.ArolixAccess\?\.syncVipNavigation\?\.\(\);/);
  assert.match(read('interface.css'),/\[data-requires-investment\]\[hidden\]\s*\{\s*display:none!important/);
});

test('capitalização verifica VIP antes de carregar, ao atualizar e antes de gravar', () => {
  const source = read('capitalizacao/capitalizacao.js');
  assert.equal((source.match(/hasInvestmentAccess\(state.profile\)/g)||[]).length,3);
  assert.doesNotMatch(source,/hasFinancialAccess/);
  assert.match(source,/hasInvestmentAccess\(state.profile\)[\s\S]*?await refresh\(\);/);
});

test('guardas VIP do banco são restritivas e não removem propriedade ou MFA', () => {
  const source = read('supabase/migrations/202611300001_private_beta_vip.sql');
  for(const table of ['investimentos','capitalizacao_titulos','capitalizacao_pagamentos','capitalizacao_recebimentos']) assert(source.includes(`'${table}'`));
  assert.match(source,/as restrictive for all to authenticated/);
  assert.equal((source.match(/arolix_has_investment_access\(auth.uid\(\)\)/g)||[]).length,2);
  assert.doesNotMatch(source,/drop policy|delete from|update public|disable row level security/i);
});
