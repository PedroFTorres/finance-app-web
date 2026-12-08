const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const portfolioModel = require('../investimentos/carteira-model.js');
const capRules = require('../capitalizacao/regras.js');
const emptyCap = {status:'ready',data:{titulos:[]}};
function group(patch={}) {
  return {id:'g',base:{nome:'Reserva',tipo:'cdb'},aportes:[{id:'a',data_aplicacao:'2026-01-01',valor_aplicado:1000}],
    principalAplicado:1000,principalDisponivel:600,liquido:615,rendimento:18,iof:0,ir:3,...patch};
}
function redemption(patch={}) {
  return {id:'r',investimento_id:'a',data_resgate:'2026-11-01',valor_principal_resgatado:400,valor_liquido:410,...patch};
}
test('carteira não confunde aportes históricos, principal e resultado',()=>{
  const original=group(), copy=structuredClone(original);
  const result=portfolioModel.build([original],[redemption()],emptyCap,'2026-12-07',capRules);
  assert.equal(result.products[0].historical,1000);
  assert.equal(result.summary.principal,600);
  assert.equal(result.summary.grossValue,618);
  assert.equal(result.summary.realized,10);
  assert.equal(result.summary.openNet,15);
  assert.deepEqual(original,copy);
  assert.deepEqual(result.entries.map(row=>row.date),['2026-11-01','2026-01-01']);
});
test('fundo sem impostos não anuncia lucro líquido estimado conhecido',()=>{
  const result=portfolioModel.build([group({isFund:true,base:{tipo:'cdb',nome:'Fundo legado'}})],[redemption()],emptyCap,'2026-12-07',capRules);
  assert.equal(result.summary.openNet,null);
  assert.equal(result.summary.unpriced,true);
  assert.equal(result.products[0].kind,'fundo');
});
test('resgate em perda e líquido ausente nunca se transformam em lucro zero',()=>{
  const loss=portfolioModel.build([group()],[redemption({valor_liquido:390})],emptyCap,'2026-12-07',capRules);
  assert.equal(loss.summary.realized,-10);
  const missing=portfolioModel.build([group()],[redemption({valor_liquido:null})],emptyCap,'2026-12-07',capRules);
  assert.equal(missing.summary.realized,null);
  assert.equal(portfolioModel.statement(missing.entries,{}).redemptions,null);
});
test('capitalização integra extrato sem virar saldo, renda fixa ou lucro',()=>{
  const title={id:'t',nome:'Título',instituicao:'Banco',status:'ativo',prazo_meses:48,valor_parcela:100,fim_vigencia:'2030-01-01',
    valor_resgate_banco:50,data_consulta_resgate:'2026-10-31'};
  const data={titulos:[title],pagamentos:[{id:'p',titulo_id:'t',despesa_id:'d'},{id:'p2',titulo_id:'t',despesa_id:'d'},{id:'p3',titulo_id:'t',despesa_id:'unpaid'}],
    despesas:[{id:'d',valor:100,baixado:true,data:'2026-10-01',data_baixa:'2026-10-02'},{id:'unpaid',valor:100,baixado:false,data:'2026-11-01'}],
    compras:[],faturas:[],recebimentos:[{titulo_id:'t',receita_id:'income',tipo:'premio'}],
    receitas:[{id:'income',valor:30,baixado:true,data_baixa:'2026-11-05'}],movimentacoes:[{lancamento_id:'income',tipo:'credito',valor:25}]};
  const result=portfolioModel.build([group()],[redemption()],{status:'ready',data},'2026-12-07',capRules);
  assert.equal(result.summary.principal,600);
  assert.equal(result.summary.grossValue,618,'não soma consulta de resgate da capitalização');
  assert.equal(result.summary.contributions,100,'não duplica parcelas ou inclui pendências');
  assert.equal(result.summary.capPrizes,25);
  assert.equal(result.products[1].value,50);
  assert.equal(result.products[1].realized,null);
  assert.equal(result.entries.filter(row=>row.type==='contribuicao').length,1);
  assert.equal(result.entries.find(row=>row.type==='contribuicao').date,'2026-10-02');
});
test('consulta anterior a resgate ou título encerrado não é saldo atual',()=>{
  const data={titulos:[{id:'t',nome:'Título',status:'ativo',valor_resgate_banco:100,data_consulta_resgate:'2026-10-01'}],
    pagamentos:[],despesas:[],compras:[],faturas:[],recebimentos:[{titulo_id:'t',receita_id:'r',tipo:'resgate'}],
    receitas:[{id:'r',valor:50,baixado:true,data_baixa:'2026-10-02'}],movimentacoes:[]};
  assert.equal(portfolioModel.build([],[],{status:'ready',data},'2026-12-07',capRules).products[0].value,null);
  data.titulos[0].status='encerrado';data.recebimentos=[];
  assert.equal(portfolioModel.build([],[],{status:'ready',data},'2026-12-07',capRules).products[0].value,null);
});
test('indisponibilidade de capitalização permanece explícita, sem simular carteira completa',()=>{
  const result=portfolioModel.build([group()],[],{status:'error',data:null},'2026-12-07',capRules);
  assert.equal(result.capitalStatus,'error');
  assert.equal(result.products.length,1);
});
test('pagamento confirmado sem data não usa a compra como data do caixa',()=>{
  const data={titulos:[{id:'t',nome:'Título',status:'ativo',prazo_meses:48}],
    pagamentos:[{id:'p',titulo_id:'t',cartao_lancamento_id:'c'}],
    compras:[{id:'c',valor:100,tipo:'compra',data_compra:'2026-08-01',data_fatura:'2026-09-01',cartao_id:'card'}],
    faturas:[{id:'f',cartao_id:'card',mes:9,ano:2026,pago:true}],despesas:[],recebimentos:[],receitas:[],movimentacoes:[]};
  const result=portfolioModel.build([],[],{status:'ready',data},'2026-12-07',capRules);
  assert.equal(result.undated,1);
  assert.equal(result.entries[0].date,null);
  assert.equal(portfolioModel.statement(result.entries,{start:'2026-08-01',end:'2026-08-31'}).count,0);
  assert.equal(portfolioModel.statement(result.entries,{}).count,1);
});
test('filtros inclusivos e paginação calculam os totais sobre o filtro inteiro',()=>{
  const entries=Array.from({length:26},(_,i)=>({id:i,date:'2026-11-01',type:'aporte',amount:10,productId:'p',source:'investimento'}));
  const result=portfolioModel.statement(entries,{start:'2026-11-01',end:'2026-11-01',page:2});
  assert.equal(result.count,26);assert.equal(result.rows.length,10);assert.equal(result.aportes,260);assert.equal(result.pages,3);
  assert.equal(portfolioModel.statement(entries,{product:'other'}).count,0);
  assert.equal(portfolioModel.statement(entries,{type:'resgate',page:9}).page,1);
});
test('períodos completos incluem ano bissexto e rejeitam datas inválidas',()=>{
  const context=vm.createContext({document:{addEventListener(){}},window:{},Date,console});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../investimentos/investimentos.js'),'utf8'),context);
  const run=expression=>JSON.parse(JSON.stringify(vm.runInContext(expression,context)));
  assert.deepEqual(run("investmentStatementRange('month',{month:'2024-02'})"),{start:'2024-02-01',end:'2024-02-29'});
  assert.deepEqual(run("investmentStatementRange('year',{year:'2026'})"),{start:'2026-01-01',end:'2026-12-31'});
  assert.equal(run("investmentStatementRange('custom',{start:'2026-02-30',end:'2026-03-10'})"),null);
  assert.equal(run("investmentStatementRange('custom',{start:'2026-12-01',end:'2026-11-01'})"),null);
});
test('integração consolidada só lê dados de capitalização e respeita propriedade',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../investimentos/investimentos.js'),'utf8');
  const load=source.slice(source.indexOf('async function loadCapitalizacaoCarteira'),source.indexOf('function renderProdutoOptions'));
  assert.match(load,/requireInvestmentAccess\(\)/);
  assert.match(load,/\.eq\("user_id", state.user.id\)/);
  assert.doesNotMatch(load,/\.insert\(|\.update\(|\.delete\(|\.upsert\(/);
  assert.match(load,/status:"error"/);
});
