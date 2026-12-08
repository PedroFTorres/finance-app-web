(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ArolixPortfolioModel = api;
})(globalThis, function () {
  'use strict';
  const sum = values => values.reduce((total, value) => total + Math.round(Number(value || 0) * 100), 0) / 100;
  const known = value => value != null && Number.isFinite(Number(value));

  function build(groups, redemptions, capital, today, capRules) {
    const entries = [], products = [];
    groups.forEach(group => {
      const id = `inv:${group.id}`, item = group.base;
      const ids = new Set(group.aportes.map(aporte => aporte.id));
      const withdrawals = redemptions.filter(row => ids.has(row.investimento_id));
      const fund = group.isFund || item.tipo === 'fundo_investimento' || item.tipo === 'fundo';
      const realizedKnown = withdrawals.every(row => known(row.valor_liquido) && known(row.valor_principal_resgatado));
      const realized = realizedKnown ? sum(withdrawals.map(row => Number(row.valor_liquido) - Number(row.valor_principal_resgatado))) : null;
      products.push({ id, groupId:group.id, source:'investimento', name:item.nome, institution:item.instituicao || 'Instituição não informada',
        type:fund ? 'Fundo de investimento' : 'CDB', kind:fund ? 'fundo' : 'cdb',
        principal:group.principalDisponivel, value:group.liquido, openResult:group.liquido - group.principalDisponivel,
        netKnown:!fund, realized, active:group.principalDisponivel > 0.005, raw:item, group,
        historical:group.principalAplicado, withdrawnPrincipal:sum(withdrawals.map(row => row.valor_principal_resgatado)) });
      group.aportes.forEach(row => entries.push({id:`aporte:${row.id}`,productId:id,name:item.nome,kind:fund ? 'fundo' : 'cdb',
        date:row.data_aplicacao,type:'aporte',direction:'out',amount:Number(row.valor_aplicado),principal:Number(row.valor_aplicado),result:null,
        note:'Aplicação registrada',source:'investimento'}));
      withdrawals.forEach(row => entries.push({id:`resgate:${row.id}`,productId:id,name:item.nome,kind:fund ? 'fundo' : 'cdb',
        date:row.data_resgate,type:'resgate',direction:'in',amount:known(row.valor_liquido) ? Number(row.valor_liquido) : null,
        principal:Number(row.valor_principal_resgatado || 0),result:known(row.valor_liquido) ? Number(row.valor_liquido) - Number(row.valor_principal_resgatado || 0) : null,
        note:'Líquido registrado no resgate · por aporte de origem',source:'investimento'}));
    });
    if (capital.status === 'ready') {
      capital.data.titulos.forEach(title => {
        const id = `cap:${title.id}`, data = capital.data, info = capRules.summary(title, data, today);
        const received = new Set();
        (data.recebimentos || []).filter(link => link.titulo_id === title.id).forEach(link => {
          if (received.has(link.receita_id)) return;
          received.add(link.receita_id);
          const receipt = data.receitas.find(row => row.id === link.receita_id);
          if (!receipt?.baixado || (receipt.data_baixa || receipt.data) > today) return;
          const movements = data.movimentacoes.filter(row => row.lancamento_id === receipt.id && row.tipo === 'credito');
          entries.push({id:`cap-receita:${receipt.id}`,productId:id,name:title.nome,kind:'capitalizacao',
            date:receipt.data_baixa || null,type:link.tipo === 'premio' ? 'premio' : 'resgate',direction:'in',
            amount:movements.length ? sum(movements.map(row => row.valor)) : Number(receipt.valor),principal:null,result:null,
            source:'capitalizacao',note:'Receita vinculada e baixada · capitalização'});
        });
        info.rows.filter(row => row.pago && row.dataPagamento <= today).forEach(row => {
          let paidDate = row.source.data_baixa || null;
          if (row.link.cartao_lancamento_id) {
            const [year,month] = String(row.source.data_fatura || '').split('-').map(Number);
            const invoice = data.faturas.find(f => f.id === row.source.fatura_id || (f.cartao_id === row.source.cartao_id && Number(f.ano) === year && Number(f.mes) === month));
            paidDate = data.despesas.find(d => d.id === row.source.despesa_id || (invoice && d.cartao_fatura_id === invoice.id))?.data_baixa || null;
          }
          entries.push({
          id:`cap-parcela:${row.link.id || row.source.id}`,productId:id,name:title.nome,kind:'capitalizacao',date:paidDate,
          type:'contribuicao',direction:'out',amount:row.valor,principal:null,result:null,source:'capitalizacao',
          note:!paidDate ? 'Pagamento confirmado sem data de baixa · aparece apenas no histórico completo' : 'Parcela nominal confirmada · não é saldo resgatável'
        }); });
        const afterQuote = entries.some(entry => entry.productId === id && entry.type === 'resgate' && entry.date >= title.data_consulta_resgate);
        const quoteKnown = title.status === 'ativo' && known(title.valor_resgate_banco) && !!title.data_consulta_resgate && title.data_consulta_resgate <= today && !afterQuote;
        products.push({id,source:'capitalizacao',name:title.nome,institution:title.instituicao || 'Instituição não informada',type:'Capitalização',kind:'capitalizacao',
          principal:null,value:quoteKnown ? Number(title.valor_resgate_banco) : null,quoteDate:quoteKnown ? title.data_consulta_resgate : null,
          active:title.status === 'ativo',realized:null,netKnown:false,raw:title,info});
      });
    }
    entries.sort((a,b) => String(b.date).localeCompare(String(a.date)) || a.id.localeCompare(b.id));
    const investments = products.filter(product => product.source === 'investimento');
    const unpriced = investments.some(product => product.active && !product.netKnown);
    const realizedKnown = investments.every(product => product.realized != null);
    return {products,entries,undated:entries.filter(entry => !entry.date).length,capitalStatus:capital.status,summary:{
      principal:sum(investments.map(product => product.principal)),grossValue:sum(investments.map(product => product.principal + product.group.rendimento)),
      realized:realizedKnown ? sum(investments.map(product => product.realized)) : null,
      openNet:unpriced ? null : sum(investments.map(product => product.openResult)),unpriced,
      contributions:sum(products.filter(product => product.source === 'capitalizacao').map(product => product.info.totalPago)),
      capPrizes:sum(products.filter(product => product.source === 'capitalizacao').map(product => product.info.premios)),
      capRedemptions:sum(products.filter(product => product.source === 'capitalizacao').map(product => product.info.resgatado))
    }};
  }

  function statement(entries, filters) {
    const rows = entries.filter(row => ((!filters.start && !filters.end) || (!!row.date && (!filters.start || row.date >= filters.start) && (!filters.end || row.date <= filters.end))) &&
      (!filters.product || row.productId === filters.product) && (!filters.kind || row.kind === filters.kind) && (!filters.type || row.type === filters.type));
    const pages = Math.max(1, Math.ceil(rows.length / 10)), page = Math.max(1, Math.min(filters.page || 1, pages));
    const selected = predicate => rows.filter(predicate);
    return {rows:rows.slice((page-1)*10,page*10),count:rows.length,pages,page,
      aportes:sum(selected(row => row.type === 'aporte').map(row => row.amount)),
      contributions:sum(selected(row => row.type === 'contribuicao').map(row => row.amount)),
      redemptions:rows.some(row => row.type === 'resgate' && row.amount == null) ? null : sum(selected(row => row.type === 'resgate').map(row => row.amount)),
      prizes:sum(selected(row => row.type === 'premio').map(row => row.amount)),
      realized:rows.some(row => row.type === 'resgate' && row.source === 'investimento' && row.result == null) ? null : sum(selected(row => row.type === 'resgate' && row.source === 'investimento').map(row => row.result))};
  }
  return {build,statement,sum};
});
