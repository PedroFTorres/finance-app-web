(function () {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const money = value => value == null ? 'A apurar' : Number(value).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  const date = value => value ? String(value).slice(0,10).split('-').reverse().join('/') : 'Não informada';
  const $ = id => document.getElementById(id);
  const label = {aporte:'Aporte',resgate:'Resgate',contribuicao:'Contribuição',premio:'Prêmio'};
  let model, actions, filters, lastFocus;
  let productKind = '', productStatus = 'active';
  const stat = (title, value, help, tone = '') => `<div class="portfolio-stat ${tone}"><span>${title}</span><strong>${money(value)}</strong><small>${help}</small></div>`;
  const options = (rows, selected) => rows.map(([value,text]) => `<option value="${escape(value)}" ${value === selected ? 'selected' : ''}>${escape(text)}</option>`).join('');

  function renderProducts() {
    const products = model.products.filter(product => (!productKind || product.kind === productKind) && (productStatus !== 'active' || product.active));
    $('lista-investimentos').innerHTML = products.length ? `<div class="portfolio-table-wrap"><table class="portfolio-table"><caption>Produtos da carteira · valores atuais, independentes do período do extrato</caption><thead><tr><th>Produto</th><th>Capital ainda aplicado</th><th>Valor estimado / referência</th><th>Resultado realizado</th><th><span class="sr-only">Ações do produto</span></th></tr></thead><tbody>${products.map(product => `<tr>
      <td data-label="Produto"><strong>${escape(product.name)}</strong><small>${escape(product.institution)} · ${escape(product.type)}${!product.active ? ' · Encerrado / sem saldo' : ''}</small></td>
      <td data-label="Capital ainda aplicado">${product.source === 'capitalizacao' ? '<span class="portfolio-unavailable">Não se aplica</span>' : money(product.principal)}</td>
      <td data-label="Valor estimado / referência">${money(product.value)}<small>${product.source === 'capitalizacao' ? (product.quoteDate ? `Consulta do banco em ${date(product.quoteDate)} · não somada ao saldo` : 'Consulte o resgate no banco') : (product.netKnown ? 'Após IOF e IR estimados' : 'Valor por cotas · sem provisão de impostos')}</small></td>
      <td data-label="Resultado realizado">${product.source === 'capitalizacao' ? '<span class="portfolio-unavailable">Veja prêmios e resgates</span>' : money(product.realized)}${product.source === 'investimento' ? '<small>Líquido registrado nos resgates</small>' : ''}</td>
      <td class="portfolio-row-actions"><button type="button" class="btn-secondary" data-product-details="${escape(product.id)}" aria-label="Detalhes de ${escape(product.name)}">Detalhes</button><button type="button" class="portfolio-text-button" data-product-statement="${escape(product.id)}" aria-label="Extrato de ${escape(product.name)}">Extrato →</button></td>
    </tr>`).join('')}</tbody></table></div>` : '<div class="portfolio-empty"><h3>Nenhum produto neste filtro</h3><p>Selecione “Todos os produtos” para ver também os investimentos já resgatados.</p></div>';
  }

  function renderOverview() {
    const s = model.summary;
    $('portfolio-summary').innerHTML = stat('Capital ainda aplicado',s.principal,'Aportes menos o principal já resgatado. Apenas CDBs e fundos.') +
      stat('Saldo bruto estimado',s.grossValue,'Capital e rendimento antes de impostos. Veja a posição líquida nos detalhes de cada produto.','portfolio-stat-featured') +
      stat('Resultado líquido realizado',s.realized,'Ganho ou perda registrado nos resgates de CDBs e fundos.') +
      stat('Resultado líquido em aberto',s.openNet,s.openNet == null ? 'Há fundos sem impostos informados. O líquido ainda não pode ser apurado.' : 'Ganho ou perda estimado do que permanece aplicado.');
    $('portfolio-cap-summary').innerHTML = model.capitalStatus !== 'ready' ? '<div class="portfolio-notice" role="status">Capitalização indisponível nesta atualização. O extrato está incompleto; atualize e tente novamente. Os valores abaixo incluem somente investimentos.</div>' :
      `<div class="portfolio-cap-strip"><div><span class="portfolio-eyebrow">CAPITALIZAÇÃO · ACOMPANHAMENTO SEPARADO</span><p>Parcelas pagas não são saldo resgatável nem lucro.</p></div><div><span>Contribuições pagas</span><strong>${money(s.contributions)}</strong></div><div><span>Resgates recebidos</span><strong>${money(s.capRedemptions)}</strong></div><div><span>Prêmios recebidos</span><strong>${money(s.capPrizes)}</strong></div><a href="../capitalizacao/index.html" class="portfolio-text-button">Gerenciar títulos →</a></div>`;
    $('portfolio-product-filters').innerHTML = `<label>Tipo de produto<select id="portfolio-kind">${options([['','Todos os tipos'],['fundo','Fundos'],['cdb','CDBs'],['capitalizacao','Capitalização']],productKind)}</select></label><label>Exibir<select id="portfolio-status">${options([['active','Com saldo / títulos ativos'],['all','Todos os produtos']],productStatus)}</select></label>`;
    $('portfolio-kind').onchange = event => { productKind = event.target.value; renderProducts(); };
    $('portfolio-status').onchange = event => { productStatus = event.target.value; renderProducts(); };
    renderProducts();
  }

  function renderStatementResults() {
    const range = actions.range(filters.mode,filters);
    document.querySelectorAll('#portfolio-statement-filters [data-period]').forEach(field => { field.hidden = field.dataset.period !== filters.mode; });
    if (!range) { $('portfolio-statement-results').innerHTML = '<p class="portfolio-notice" role="alert">Informe datas válidas, com a data inicial anterior ou igual à final.</p>'; return; }
    const result = window.ArolixPortfolioModel.statement(model.entries,{...filters,...range});
    filters.page = result.page;
    const pageRows = result.rows.map(row => `<tr><td data-label="Data">${date(row.date)}</td><td data-label="Produto"><strong>${escape(row.name)}</strong><small>${row.kind === 'capitalizacao' ? 'Capitalização' : row.kind === 'fundo' ? 'Fundo de investimento' : 'CDB'}</small></td><td data-label="Movimento"><span class="portfolio-event ${row.direction}">${label[row.type]}</span><small>${escape(row.note)}</small></td><td data-label="Valor">${row.amount == null ? 'Não informado' : `${row.direction === 'out' ? '−' : '+'} ${money(row.amount)}`}</td><td data-label="Resultado líquido realizado">${row.result == null ? '—' : money(row.result)}</td></tr>`).join('');
    $('portfolio-statement-results').innerHTML = `${model.undated ? `<p class="portfolio-notice">Há ${model.undated} movimentação(ões) de capitalização confirmada(s) sem data de baixa no cadastro. Consulte “Todo o histórico” para vê-las; não atribuímos uma data de pagamento presumida.</p>` : ''}<div class="portfolio-period-line"><strong>${range.start ? `${date(range.start)} a ${date(range.end)}` : 'Todo o histórico'}</strong><span>${result.count} registro(s) encontrados${model.capitalStatus !== 'ready' ? ' · capitalização indisponível' : ''}</span></div>
      <div class="portfolio-flow-totals">${stat('Aportes em investimentos',result.aportes,'Saídas para CDBs e fundos no filtro.')}${stat('Contribuições de capitalização',result.contributions,'Parcelas nominais confirmadas no filtro.')}${stat('Resgates recebidos',result.redemptions,'Valores líquidos registrados no filtro.')}${stat('Resultado líquido realizado',result.realized,'Somente resgates de CDBs e fundos no filtro.')}${result.prizes ? stat('Prêmios de capitalização',result.prizes,'Receitas vinculadas e baixadas no filtro.') : ''}</div>
      ${result.count ? `<div class="portfolio-table-wrap" tabindex="0" role="region" aria-label="Movimentações do extrato consolidado"><table class="portfolio-table portfolio-statement-table"><caption>Movimentações · mais recentes primeiro</caption><thead><tr><th>Data</th><th>Produto</th><th>Movimento</th><th>Valor</th><th>Resultado líquido realizado</th></tr></thead><tbody>${pageRows}</tbody></table></div>` : '<div class="portfolio-empty"><h3>Nenhuma movimentação neste período</h3><p>Experimente outro mês, selecione o ano ou consulte todo o histórico.</p></div>'}
      <div class="portfolio-pagination"><span>${result.count ? (result.page-1)*10+1 : 0}–${Math.min(result.page*10,result.count)} de ${result.count}</span><button type="button" class="btn-secondary" data-statement-page="prev" ${result.page === 1 ? 'disabled' : ''}>Anterior</button><span>Página ${result.page} de ${result.pages}</span><button type="button" class="btn-secondary" data-statement-page="next" ${result.page === result.pages ? 'disabled' : ''}>Próxima</button></div>
      <p class="portfolio-disclaimer">O filtro altera as movimentações, não recalcula o saldo histórico da carteira. Um resgate pode ter mais de uma linha quando utiliza diferentes aportes. Resultado realizado = líquido registrado menos principal resgatado. Capitalização não entra nesse resultado.</p>`;
  }

  function renderStatement() {
    if (filters.product && !model.products.some(product => product.id === filters.product)) filters.product = '';
    $('portfolio-statement-filters').innerHTML = `
      <label>Período<select data-statement-filter="mode">${options([['month','Mês'],['year','Ano'],['custom','Personalizado'],['all','Todo o histórico']],filters.mode)}</select></label>
      <label data-period="month">Mês<input type="month" data-statement-filter="month" value="${escape(filters.month)}"></label>
      <label data-period="year" hidden>Ano<input type="number" min="1900" max="9999" data-statement-filter="year" value="${escape(filters.year)}"></label>
      <label data-period="custom" hidden>De<input type="date" data-statement-filter="start" value="${escape(filters.start)}"></label>
      <label data-period="custom" hidden>Até<input type="date" data-statement-filter="end" value="${escape(filters.end)}"></label>
      <label>Produto<select data-statement-filter="product">${options([['','Todos os produtos'],...model.products.map(product => [product.id,`${product.name} · ${product.type}`])],filters.product)}</select></label>
      <label>Movimento<select data-statement-filter="type">${options([['','Todos'],['aporte','Aportes'],['resgate','Resgates'],['contribuicao','Contribuições de capitalização'],['premio','Prêmios']],filters.type)}</select></label>
      <button type="button" class="portfolio-text-button" data-clear-statement>Limpar filtros</button>`;
    $('portfolio-statement-filters').onchange = event => {
      const field = event.target.dataset.statementFilter;
      if (!field) return;
      filters[field] = event.target.value; filters.page = 1; renderStatementResults();
    };
    $('portfolio-statement-filters').onclick = event => { if (event.target.closest('[data-clear-statement]')) { filters.product=''; filters.type='';filters.mode='month';filters.page=1;renderStatement(); } };
    $('portfolio-statement-results').onclick = event => {
      const button = event.target.closest('[data-statement-page]');
      if (!button || button.disabled) return;
      filters.page += button.dataset.statementPage === 'next' ? 1 : -1;
      renderStatementResults();
      $('portfolio-statement-results').querySelector(`[data-statement-page="${button.dataset.statementPage}"]`).focus();
    };
    renderStatementResults();
  }

  function showStatement(productId = '') {
    filters.product=productId;filters.type='';filters.page=1;renderStatement();actions.statement();
    $('portfolio-statement-heading').focus();
  }
  function closeDetails() { $('portfolio-product-dialog').close(); }
  function showDetails(productId) {
    const p = model.products.find(product => product.id === productId);
    if (!p) return;
    lastFocus = document.activeElement;
    $('portfolio-detail-heading').textContent = p.name;
    const item = p.raw;
    $('portfolio-detail-content').innerHTML = `<p class="portfolio-detail-type">${escape(p.type)} · ${escape(p.institution)}</p>${p.source === 'investimento' ? `
      <div class="portfolio-detail-metrics">${stat('Capital ainda aplicado',p.principal,'Já desconta o principal resgatado.')}${stat(p.netKnown ? 'Saldo líquido estimado' : 'Valor atual por cotas',p.value,p.netKnown ? 'Após IOF e IR estimados.' : 'Sem provisão de impostos. Não é líquido confirmado.')}</div>
      <dl class="portfolio-data"><div><dt>Aportes históricos</dt><dd>${money(p.historical)}</dd></div><div><dt>Principal já resgatado</dt><dd>${money(p.withdrawnPrincipal)}</dd></div><div><dt>Resultado realizado</dt><dd>${money(p.realized)}</dd></div><div><dt>Rendimento bruto em aberto</dt><dd>${money(p.group.rendimento)}</dd></div><div><dt>IOF / IR em aberto</dt><dd>${p.netKnown ? `${money(p.group.iof)} / ${money(p.group.ir)}` : 'Não apurados para este fundo'}</dd></div><div><dt>CNPJ</dt><dd>${escape(item.cnpj_emissor || 'Não informado')}</dd></div><div><dt>Vencimento</dt><dd>${date(item.data_vencimento)}</dd></div><div><dt>Liquidez</dt><dd>${escape(({diaria:'Diária',vencimento:'No vencimento',carencia:'Com carência'})[item.liquidez] || 'Não informada')}</dd></div></dl>
      <p class="portfolio-disclaimer">Aportes históricos (${money(p.historical)}) − principal resgatado (${money(p.withdrawnPrincipal)}) = capital ainda aplicado (${money(p.principal)}). Aportes e resgates não são lucro.</p>
      ${!p.netKnown ? `<button type="button" class="btn-secondary btn-atualizar-cotas-cvm" data-produto-id="${escape(p.groupId)}">Atualizar cotas pela CVM</button><p class="portfolio-disclaimer">Atualização de cotas não informa impostos. Confira os valores e a data da posição no banco.</p>` : ''}
      <div class="portfolio-detail-actions"><button type="button" class="btn-primary" data-detail-action="aporte">Novo aporte</button><button type="button" class="btn-secondary" data-detail-action="resgate" ${!p.active ? 'disabled' : ''}>Registrar resgate</button></div>` : `
      <div class="portfolio-detail-metrics">${stat('Contribuições pagas',p.info.totalPago,'Parcelas nominais confirmadas, não saldo disponível.')}${stat('Consulta de resgate no banco',p.value,p.quoteDate ? `Informada em ${date(p.quoteDate)}; pode ter mudado.` : 'Sem consulta válida. Não estimamos o saldo a partir das parcelas.')}</div>
      <dl class="portfolio-data"><div><dt>Resgates recebidos</dt><dd>${money(p.info.resgatado)}</dd></div><div><dt>Prêmios recebidos</dt><dd>${money(p.info.premios)}</dd></div><div><dt>Parcelas confirmadas</dt><dd>${p.info.pagas} de ${Number(item.prazo_meses)}</dd></div><div><dt>Fim previsto</dt><dd>${date(item.fim_vigencia)}</dd></div></dl>
      <p class="portfolio-disclaimer">Capitalização é acompanhada separadamente dos investimentos. O total contribuído não indica quanto pode ser resgatado. Prêmios não são rendimento de CDB ou de fundo.</p><a href="../capitalizacao/index.html" class="btn-secondary">Gerenciar título e vínculos</a>`}
      ${item.observacoes ? `<section class="portfolio-detail-notes"><h3>Observações cadastradas</h3><p>${escape(item.observacoes)}</p></section>` : ''}
      <button type="button" class="portfolio-text-button" data-detail-action="extrato">Ver movimentações deste produto →</button>`;
    $('portfolio-detail-content').onclick = event => {
      const button = event.target.closest('[data-detail-action]');
      if (!button) return;
      closeDetails();
      if (button.dataset.detailAction === 'extrato') showStatement(p.id);
      else actions.transaction(button.dataset.detailAction,p.groupId);
    };
    $('portfolio-product-dialog').showModal();
  }
  function render(nextModel, nextActions) {
    model=nextModel;actions=nextActions;
    const today=actions.today;
    filters ||= {mode:'month',month:today.slice(0,7),year:today.slice(0,4),start:`${today.slice(0,7)}-01`,end:today,product:'',type:'',page:1};
    renderOverview(); renderStatement();
    $('lista-investimentos').onclick = event => {
      const details = event.target.closest('[data-product-details]'), statement = event.target.closest('[data-product-statement]');
      if (details) showDetails(details.dataset.productDetails);
      if (statement) showStatement(statement.dataset.productStatement);
    };
    $('portfolio-dialog-close').onclick=closeDetails;
    $('portfolio-product-dialog').onclose=()=>lastFocus?.isConnected && lastFocus.focus();
    if ($('portfolio-product-dialog').open) {
      // Cotas podem ter sido atualizadas enquanto o detalhe estava aberto.
      closeDetails();
    }
  }
  window.ArolixPortfolioView={render};
})();
