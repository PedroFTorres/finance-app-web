/* app.js — Versão consolidada completa
   - Compatível com seu HTML atual (dashboard, contas, lançamentos, modal, extrato)
   - Filtragem por conta e período
   - Modal profissional para adicionar/editar lançamentos (parcelamento suportado)
   - Baixa / cancelar baixa (gera e remove movimentacoes)
   - Gráficos Chart.js (receitas por categoria, despesas por categoria, resumo)
   - Popula selects de contas e categorias em todas as telas
   - Realtime via Supabase channels
   - Robusto: checagens, mensagens de console e handlers
*/

(() => {
  'use strict';
 
   let IS_SAVING_LANCAMENTO = false;
   let IS_CREATING_CONTA = false;
   let IS_BAIXANDO = false;
   let IS_TRANSFERINDO = false;
   const COMPROVANTES_BUCKET = "comprovantes";
   const MAX_COMPROVANTE_BYTES = 10 * 1024 * 1024;

  /* ============================ CONFIG & ESTADO GLOBAL ============================ */
   
  const STATE = {
    user: null,
    contas: [],
    categorias: [],
    receitas: [],
    despesas: [],
    cartaoPrevistos: [],
    movimentacoes: [],
    dashboardDados: null,
    charts: { recCat: null, desCat: null, resumo: null, investimentos: null },
    subs: [] // para armazenar channels se quiser unsub later
  };

  function accessRules() {
    return window.ArolixAccess || {};
  }

  function showDataError(error) {
    console.error('Falha ao atualizar dados', error);
    let message = document.getElementById('data-load-error');
    if (!message) {
      message = document.createElement('p');
      message.id = 'data-load-error';
      message.className = 'dashboard-carry-alert';
      message.setAttribute('role', 'alert');
      document.querySelector('main')?.prepend(message);
    }
    message.textContent = 'Não foi possível atualizar todos os dados. Os valores na tela podem estar desatualizados. Reabra a página para tentar novamente.';
  }


  function hasFinancialAccess() {
    return !!accessRules().hasFinancialAccess?.(STATE.profile);
  }

  function hasInvestmentAccess() {
    return !!accessRules().hasInvestmentAccess?.(STATE.profile);
  }
   function friendlySaveError(error, fallback = "Erro ao salvar lançamento.") {
  const raw = String(error?.message || error?.details || error?.hint || "");

  if (/periodo gratuito terminou|periodo de teste terminou|período gratuito terminou|periodo gratuito/i.test(raw)) {
    return accessRules().financialBlockedMessage?.() || "Seu período gratuito terminou. Assine o plano Pro para continuar usando o Arolix.";
  }

  if (/Investimentos.*VIP|CVM.*VIP|plano VIP/i.test(raw)) {
    return accessRules().investmentBlockedMessage?.() || "Investimentos e CVM estão disponíveis apenas para usuários VIP.";
  }

  return raw || fallback;
}
  let BAIXA_ATUAL = null;
let mesDashboardAtual = new Date();
let dashboardRequest = 0;
let lancamentosRequest = 0;
   function renderMesDashboard() {
  const el = document.getElementById("dash-mes-label");
  const auditEl = document.getElementById("audit-mes-label");

  const meses = [
    "Janeiro","Fevereiro","Março","Abril","Maio","Junho",
    "Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"
  ];

  const label = `${meses[mesDashboardAtual.getMonth()]} ${mesDashboardAtual.getFullYear()}`;
  if (el) el.textContent = label;
  if (auditEl) auditEl.textContent = label;
}

async function atualizarDashboardPorMes() {
  try {
  const request = ++dashboardRequest;
  const ano = mesDashboardAtual.getFullYear();
  const mes = mesDashboardAtual.getMonth();

  const inicio = window.ArolixRuntime.localISODate(new Date(ano, mes, 1));
  const fim = window.ArolixRuntime.localISODate(new Date(ano, mes + 1, 0));

  const dadosDashboard = await carregarDadosDashboard(inicio, fim);
  if (request !== dashboardRequest) return;
  STATE.dashboardDados = dadosDashboard;

  drawResumo(dadosDashboard);
  window.ArolixOverview?.render(dadosDashboard, {
    today: window.ArolixRuntime.localISODate(new Date()),
    categoryName: categoriaNome,
    onOpen: () => {
      modoPeriodoLanc = 'mes';
      mesLancAtual = new Date(mesDashboardAtual.getFullYear(), mesDashboardAtual.getMonth(), 1);
      LANC_INIT = true;
      FILTRO_LANCAMENTOS = 'pendencias';
      const accountFilter = $(IDS.selectContas);
      if (accountFilter) accountFilter.value = 'all';
      document.getElementById('periodo-custom-box')?.classList.add('hidden');
      document.querySelectorAll('[data-lanc-tab]').forEach(button => button.classList.toggle('active', button.dataset.lancTab === 'pendencias'));
      App.showScreen('lanc');
    }
  });
  drawReceitasPorCategoria(dadosDashboard);
  drawDespesasPorCategoria(dadosDashboard);
  drawInvestimentosDashboard(dadosDashboard);

  renderMesDashboard();
  } catch (error) { showDataError(error); }
}
   
function atualizarValorFinalBaixa() {
  if (!BAIXA_ATUAL) return;

  const valor = parseMoneyValue(BAIXA_ATUAL.lancamento.valor);
  const valorPagoInput = document.getElementById("valor-pago-baixa");
  let valorPago = parseMoneyValue(valorPagoInput?.value);
  const juros = parseMoneyValue(document.getElementById("juros-baixa").value);
  const desconto = parseMoneyValue(document.getElementById("desconto-baixa").value);

  const final = Number((valor + juros - desconto).toFixed(2));
  const finalAnterior = Number(valorPagoInput?.dataset.valorFinalAnterior || valor);
  const deveAjustarValorPago = valorPagoInput
    && final > 0
    && Math.abs(final - finalAnterior) > 0.009
    && (Math.abs(valorPago - finalAnterior) < 0.009 || Math.abs(valorPago - valor) < 0.009 || valorPago > final + 0.009);

  if (deveAjustarValorPago) {
    valorPago = final;
    valorPagoInput.value = final.toFixed(2);
  }

  if (valorPagoInput) valorPagoInput.dataset.valorFinalAnterior = String(final);
  const restante = Math.max(final - valorPago, 0);

  document.getElementById("valor-final-baixa").textContent =
    final.toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL"
    });

  const saldoRestante = document.getElementById("saldo-restante-baixa");
  if (saldoRestante) {
    saldoRestante.textContent = restante.toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL"
    });
  }
}

function getComprovanteInput() {
  return document.getElementById("comprovante-baixa");
}

function getComprovanteFiles() {
  const input = getComprovanteInput();
  return Array.from(input?.files || []);
}

function resetComprovanteInput() {
  const input = getComprovanteInput();
  if (input) input.value = "";
}

function sanitizeFileName(name = "comprovante.pdf") {
  const cleaned = String(name)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();

  return cleaned.endsWith(".pdf") ? cleaned : `${cleaned || "comprovante"}.pdf`;
}

function validateComprovanteFile(file) {
  if (!file) return;

  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
  if (!isPdf) {
    throw new Error("O comprovante precisa ser um arquivo PDF.");
  }

  if (file.size > MAX_COMPROVANTE_BYTES) {
    throw new Error("O comprovante deve ter no máximo 10 MB.");
  }
}

function getComprovantesItem(item) {
  if (typeof item?.comprovantes === "string") {
    try {
      const parsed = JSON.parse(item.comprovantes);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch (_) {
      // Ignore malformed legacy values and fall back to the old single-file fields.
    }
  }

  if (Array.isArray(item?.comprovantes) && item.comprovantes.length > 0) {
    return item.comprovantes;
  }

  if (item?.comprovante_path) {
    return [{
      path: item.comprovante_path,
      nome: item.comprovante_nome || "Comprovante PDF",
      uploaded_at: item.comprovante_uploaded_at || null
    }];
  }

  return [];
}

async function uploadComprovanteBaixa(file, tipo, lancamentoId) {
  if (!file) return null;

  validateComprovanteFile(file);

  const safeName = sanitizeFileName(file.name);
  const path = `${STATE.user.id}/${tipo}/${lancamentoId}/${uid()}-${safeName}`;

  const { error } = await supabase.storage
    .from(COMPROVANTES_BUCKET)
    .upload(path, file, {
      cacheControl: "3600",
      contentType: "application/pdf",
      upsert: false
    });

  if (error) throw error;

  return {
    path,
    nome: file.name || safeName,
    uploaded_at: new Date().toISOString()
  };
}

async function uploadComprovantesBaixa(files, tipo, lancamentoId) {
  const enviados = [];
  files.forEach(validateComprovanteFile);
  try {
    for (const file of files) {
      const comprovante = await uploadComprovanteBaixa(file, tipo, lancamentoId);
      if (comprovante) enviados.push(comprovante);
    }
    return enviados;
  } catch (error) {
    await removeComprovantes(enviados.map(arquivo => arquivo.path));
    throw error;
  }
}

async function removeComprovantes(paths) {
  const validPaths = (paths || []).filter(Boolean);
  if (validPaths.length === 0) return true;
  try {
    const { error } = await supabase.storage.from(COMPROVANTES_BUCKET).remove(validPaths);
    if (error) throw error;
    return true;
  } catch (error) {
    console.warn("Não foi possível remover comprovantes:", error);
    return false;
  }
}

function comprovantesPatch(comprovantes, parcial) {
  if (parcial) return { comprovantes };
  return {
    comprovantes,
    comprovante_path: comprovantes[0]?.path || null,
    comprovante_nome: comprovantes[0]?.nome || null,
    comprovante_uploaded_at: comprovantes[0]?.uploaded_at || null
  };
}

// Operações de anexos não passam pela edição financeira ou pela recorrência.
async function comprovantesDaBaixa(tipo, id, parcial) {
  const userId = STATE.user?.id;
  if (!userId || !hasFinancialAccess()) throw new Error("Acesso não autorizado.");
  if (!["receita", "despesa"].includes(tipo) || !id) throw new Error("Lançamento inválido.");
  const tabela = parcial ? "movimentacoes" : (tipo === "receita" ? "receitas" : "despesas");
  const alvo = query => {
    query = query.eq("id", id).eq("user_id", userId);
    return parcial
      ? query.eq("tipo", tipo === "receita" ? "credito" : "debito")
        .is("lancamento_id", null).ilike("descricao", "%(Baixa parcial,%")
      : query.eq("baixado", true);
  };
  const colunas = parcial ? "id, comprovantes"
    : "id, comprovantes, comprovante_path, comprovante_nome, comprovante_uploaded_at";
  const { data: original, error } = await alvo(supabase.from(tabela).select(colunas)).maybeSingle();
  if (error) throw error;
  if (!original) throw new Error("A baixa não foi encontrada ou foi cancelada. Atualize a lista.");
  const salvar = async comprovantes => {
    let query = alvo(supabase.from(tabela).update(comprovantesPatch(comprovantes, parcial)));
    // Preserva alterações de anexos feitas por outra aba durante a operação.
    query = original.comprovantes == null
      ? query.is("comprovantes", null)
      : query.eq("comprovantes", JSON.stringify(original.comprovantes));
    if (!parcial) {
      query = original.comprovante_path == null
        ? query.is("comprovante_path", null)
        : query.eq("comprovante_path", original.comprovante_path);
    }
    const { data: saved, error: saveError } = await query.select("id").maybeSingle();
    if (saveError) throw saveError;
    if (!saved) throw new Error("O lançamento foi atualizado em outra janela. Atualize a lista e tente de novo.");
  };
  return { atuais: getComprovantesItem(original), salvar, pasta: `${userId}/${parcial ? "baixa-parcial" : tipo}/${id}/` };
}

async function appendComprovantesLancamento(tipo, id, files, parcial = false) {
  if (!files.length) throw new Error("Selecione pelo menos um PDF.");
  files.forEach(validateComprovanteFile);
  const { atuais, salvar } = await comprovantesDaBaixa(tipo, id, parcial);
  const enviados = await uploadComprovantesBaixa(files, parcial ? "baixa-parcial" : tipo, id);
  try {
    const comprovantes = [...atuais, ...enviados];
    await salvar(comprovantes);
    return comprovantes;
  } catch (saveError) {
    await removeComprovantes(enviados.map(arquivo => arquivo.path));
    throw saveError;
  }
}

async function excluirComprovanteLancamento(tipo, id, path, parcial = false) {
  const { atuais, salvar, pasta } = await comprovantesDaBaixa(tipo, id, parcial);
  const indice = path ? atuais.findIndex(arquivo => arquivo.path === path) : -1;
  if (indice < 0) throw new Error("Este comprovante não está mais na baixa. Atualize a lista.");
  const comprovantes = atuais.filter((_, index) => index !== indice);
  // Primeiro confirma a remoção do vínculo, para nunca deixar um anexo
  // listado apontando para um arquivo apagado se a atualização falhar.
  await salvar(comprovantes);
  const compartilhado = comprovantes.some(arquivo => arquivo.path === path);
  const dentroDaPasta = path.startsWith(pasta) && !path.slice(pasta.length).includes("/");
  const limpezaPendente = !compartilhado && (!dentroDaPasta || !(await removeComprovantes([path])));
  return { comprovantes, limpezaPendente };
}

let IS_SAVING_COMPROVANTES = false;
function openComprovantesEditor(item, tipo) {
  const modal = document.getElementById("modal-comprovantes");
  const input = document.getElementById("comprovantes-edicao");
  const save = document.getElementById("salvar-comprovantes");
  const cancel = document.getElementById("cancelar-comprovantes");
  const status = document.getElementById("comprovantes-status");
  const list = document.getElementById("comprovantes-existentes");
  if (!modal || IS_SAVING_COMPROVANTES) return;
  const previousFocus = document.activeElement;
  const renderFiles = () => {
    list.replaceChildren();
    const arquivos = getComprovantesItem(item);
    if (!arquivos.length) list.appendChild(createTextElement("li", "Nenhum comprovante anexado."));
    arquivos.forEach((arquivo, index) => {
      const li = document.createElement("li");
      const button = createTextElement("button", arquivo.nome || "Comprovante PDF", "btn-secondary");
      button.type = "button";
      button.onclick = () => abrirComprovantePath(arquivo.path);
      const download = createTextElement("button", "Baixar PDF", "btn-secondary");
      download.type = "button";
      download.setAttribute("aria-label", `Baixar ${arquivo.nome || "comprovante PDF"}`);
      download.onclick = () => abrirComprovantePath(arquivo.path, true);
      const excluir = createTextElement("button", "Excluir", "btn-danger");
      excluir.type = "button";
      excluir.setAttribute("aria-label", `Excluir anexo ${index + 1}: ${arquivo.nome || "comprovante PDF"}`);
      excluir.onclick = () => {
        if (IS_SAVING_COMPROVANTES) return;
        if (!confirm(`Excluir o comprovante “${arquivo.nome || "PDF"}”? A baixa e os valores serão mantidos.`)) return;
        return alterarAnexos(true, arquivo.path);
      };
      li.append(button, document.createTextNode(" "), download, document.createTextNode(" "), excluir);
      list.appendChild(li);
    });
  };
  input.value = ""; status.textContent = "";
  document.getElementById("comprovantes-lancamento").textContent = [
    item.descricao || "Lançamento baixado",
    fmtDateBR(item.data_baixa || item.data),
    fmtMoney(item.valor)
  ].filter(Boolean).join(" · ");
  modal.classList.remove("hidden"); modal.setAttribute("aria-hidden", "false");
  const close = () => {
    if (IS_SAVING_COMPROVANTES) return;
    modal.classList.add("hidden"); modal.setAttribute("aria-hidden", "true");
    document.removeEventListener("keydown", onKey);
    previousFocus?.focus();
  };
  const onKey = event => {
    if (event.key === "Escape") { event.stopImmediatePropagation(); close(); }
    if (event.key === "Tab") {
      const controls = Array.from(modal.querySelectorAll("button:not(:disabled), input:not(:disabled)"));
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  };
  document.addEventListener("keydown", onKey);
  cancel.onclick = close;
  const alterarAnexos = async (excluir, path) => {
    if (IS_SAVING_COMPROVANTES) return;
    IS_SAVING_COMPROVANTES = true;
    const controles = modal.querySelectorAll("button, input");
    controles.forEach(controle => { controle.disabled = true; });
    status.textContent = excluir ? "Excluindo comprovante…" : "Enviando comprovantes…";
    try {
      const parcial = item.baixa_parcial === true;
      const { comprovantes, limpezaPendente } = excluir
        ? await excluirComprovanteLancamento(tipo, item.id, path, parcial)
        : { comprovantes: await appendComprovantesLancamento(tipo, item.id, Array.from(input.files || []), parcial) };
      Object.assign(item, comprovantesPatch(comprovantes, parcial));
      if (!excluir) input.value = "";
      const mensagem = excluir
        ? (limpezaPendente ? "Comprovante removido da baixa, mas não foi possível apagar o arquivo do armazenamento." : "Comprovante excluído. A baixa e os valores não foram alterados.")
        : "Comprovantes salvos. A baixa e os valores não foram alterados.";
      status.textContent = mensagem;
      cancel.textContent = "Concluir";
      try {
        await App.refreshLancamentos();
      } catch (refreshError) {
        console.error("Erro ao atualizar a lista de lançamentos", refreshError);
        status.textContent = `${mensagem} Atualize a página para atualizar a lista.`;
      }
    } catch (error) {
      console.error("Erro ao atualizar comprovantes", error);
      status.textContent = error.message || "Não foi possível atualizar os comprovantes. Tente novamente.";
    } finally {
      IS_SAVING_COMPROVANTES = false;
      controles.forEach(controle => { controle.disabled = false; });
      renderFiles();
      if (excluir) cancel.focus();
    }
  };
  save.onclick = () => alterarAnexos(false);
  renderFiles();
  cancel.textContent = "Fechar";
  input.focus();
}

async function abrirComprovantePath(path, download = false) {
  if (!path) {
    alert("Este lançamento ainda não tem comprovante.");
    return;
  }

  const { data, error } = await supabase.storage
    .from(COMPROVANTES_BUCKET)
    .createSignedUrl(path, 60 * 5, { download });

  if (error || !data?.signedUrl) {
    console.error("Erro ao abrir comprovante:", error);
    alert("Não foi possível abrir o comprovante.");
    return;
  }

  if (download) {
    const link = document.createElement("a");
    link.href = data.signedUrl;
    link.click();
  } else {
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }
}

// ================================ // CONTROLE DE PERÍODO — LANÇAMENTOS // ================================
let modoPeriodoLanc = "mes";   // "mes" | "custom"
let mesLancAtual = new Date();
let LANC_INIT = false;

// ================================ // CONTROLE DE PERÍODO — EXTRATO // ================================
let modoPeriodoExtrato = "mes"; // "mes" | "custom"
let mesExtratoAtual = new Date();

// ================================ // FILTRO DE LANÇAMENTOS // ================================
  let FILTRO_LANCAMENTOS = "pendencias";

  function parseMoneyValue(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : 0;
    const text = String(value || "").trim();
    if (!text) return 0;
    const normalized = text
      .replace(/[^\d,.-]/g, "")
      .replace(/\.(?=\d{3}(?:\D|$))/g, "")
      .replace(",", ".");
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  const IDS = {
    // header / auth
    userEmail: 'user-email',
    logoutBtn: 'btn-logout',
    menuBtns: '.menu-btn',
    screens: '[data-screen]',

    // dashboard
    chartRecCat: 'chart-receitas-categorias',
    chartDesCat: 'chart-despesas-categorias',
    chartResumo: 'chart-dashboard',
    chartInvestimentos: 'chart-investimentos-dashboard',
    dashPeriod: 'dash-period',
    dashReceber: 'dash-receber',
    dashPagar: 'dash-pagar',
    dashSaldoAtual: 'dash-saldo-atual',
    dashSaldoPrevisto: 'dash-saldo-previsto',
    dashInvestAplicado: 'dash-invest-aplicado',
    dashInvestResgatado: 'dash-invest-resgatado',
    dashInvestLiquido: 'dash-invest-liquido',
    dashPendenciasAlert: 'dashboard-pendencias-alert',
    dashAudit: 'dashboard-audit',

    // contas (tabs)
    selectContasLista: 'select-contas-lista',
    tabBtns: '.tab-btn',
    tabCadastro: 'tab-cadastro',
    tabExtrato: 'tab-extrato',

    // extrato
    selectExtrato: 'select-contas-extrato',
    periodoExtrato: 'periodo-extrato',
    dataInicioExtrato: 'data-inicio',
    dataFimExtrato: 'data-fim',
    btnFiltrarExtrato: 'btn-filtrar-extrato',
    tableExtrato: 'table-extrato',
    totalReceitasExtrato: 'total-receitas-extrato',
    totalDespesasExtrato: 'total-despesas-extrato',
    saldoPeriodoExtrato: 'saldo-periodo-extrato',
    saldoAtualContaExtrato: 'saldo-atual-conta-extrato',

    // lançamentos (tela principal)
    periodoLanc: 'periodo-lanc',
    dataInicioLanc: 'data-inicio-lanc',
    dataFimLanc: 'data-fim-lanc',
    selectContas: 'select-contas',
    btnOpenAdd: 'btn-open-add-lanc',
    listReceitas: 'list-receitas',
    listDespesas: 'list-despesas',
    totalReceitas: 'total-receitas',
    totalDespesas: 'total-despesas',
    saldoAtual: 'saldo-atual',

    // modal add / edit lançamento
    modalAdd: 'modal-add-lanc',
    modalClose: 'btn-close-add-lanc',
    modalTipo: 'modal-tipo',
    modalValor: 'modal-valor',
    modalDesc: 'modal-desc',
    modalData: 'modal-data',
    modalConta: 'modal-conta-select',
    modalCategoria: 'modal-categoria',
    modalRecorrencia: 'modal-recorrencia',
    modalParcelas: 'modal-parcelas',
    modalSave: 'modal-save-lanc',
    modalCancel: 'modal-cancel-lanc',

    // categorias tab
    categoriaNome: 'categoria-nome',
    btnAddCategoria: 'btn-add-categoria',
    listaCategorias: 'lista-categorias'
  };

  /* ============================ HELPERS  ============================ */
   
  const $ = id => document.getElementById(id);
  const $all = sel => Array.from(document.querySelectorAll(sel || ''));
  function safeText(el, txt) { if (!el) return; el.textContent = txt; }
  function createTextElement(tag, text, className = '') {
    const el = document.createElement(tag);
    if (className) el.className = className;
    el.textContent = String(text ?? '');
    return el;
  }
  function fmtMoney(v) { return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }
  function fmtDateBR(d) { if (!d) return ''; const x = new Date(d + 'T00:00:00'); return `${String(x.getDate()).padStart(2,'0')}/${String(x.getMonth()+1).padStart(2,'0')}/${x.getFullYear()}`; }

  const BANK_CATALOG = [
    { code: '', name: 'Selecione o banco', aliases: [], initials: '🏦', color: '#7c4dff', bg: '#f4f0ff' },
    { code: 'santander', name: 'Santander', aliases: ['santander'], initials: 'S', logo: 'assets/banks/santander.png?v=20260816-5', color: '#e1251b', bg: '#fff1f1' },
    { code: 'bb', name: 'Banco do Brasil', aliases: ['banco do brasil', 'bb'], initials: 'BB', logo: 'assets/banks/bb.png?v=20260816-5', color: '#f8d117', bg: '#fff8cc' },
    { code: 'caixa', name: 'Caixa Econômica Federal', aliases: ['caixa', 'cef', 'caixa economica'], initials: 'CX', logo: 'assets/banks/caixa.png?v=20260816-6', color: '#005ca9', bg: '#eaf5ff' },
    { code: 'itau', name: 'Itaú', aliases: ['itau', 'itaú'], initials: 'IT', logo: 'assets/banks/itau.png?v=20260816-4', color: '#ec7000', bg: '#fff2e8' },
    { code: 'bradesco', name: 'Bradesco', aliases: ['bradesco'], initials: 'BR', logo: 'assets/banks/bradesco.png?v=20260816-4', color: '#cc092f', bg: '#fff0f3' },
    { code: 'nubank', name: 'Nubank', aliases: ['nubank', 'nu bank', 'nu'], initials: 'NU', color: '#820ad1', bg: '#f7edff' },
    { code: 'inter', name: 'Inter', aliases: ['inter', 'banco inter'], initials: 'IN', logo: 'assets/banks/inter.png?v=20260816-4', color: '#ff7a00', bg: '#fff3e6' },
    { code: 'c6', name: 'C6 Bank', aliases: ['c6', 'c6 bank'], initials: 'C6', logo: 'assets/banks/c6.png?v=20260816-5', color: '#111827', bg: '#f3f4f6' },
    { code: 'btg', name: 'BTG Pactual', aliases: ['btg', 'btg pactual'], initials: 'BTG', logo: 'assets/banks/btg.svg?v=20260816-3', color: '#0b1f3a', bg: '#edf4ff' },
    { code: 'safra', name: 'Safra', aliases: ['safra', 'banco safra'], initials: 'SF', logo: 'assets/banks/safra.png?v=20260816-4', color: '#0f3b82', bg: '#edf3ff' },
    { code: 'sicredi', name: 'Sicredi', aliases: ['sicredi'], initials: 'SI', logo: 'assets/banks/sicredi.png?v=20260816-4', color: '#39a935', bg: '#effaf0' },
    { code: 'sicoob', name: 'Sicoob', aliases: ['sicoob'], initials: 'SC', logo: 'assets/banks/sicoob.png?v=20260816-4', color: '#00a091', bg: '#e9fbf8' },
    { code: 'mercadopago', name: 'Mercado Pago', aliases: ['mercado pago', 'mercadopago'], initials: 'MP', logo: 'assets/banks/mercadopago.png?v=20260816-4', color: '#00a7e1', bg: '#e9f8ff' },
    { code: 'picpay', name: 'PicPay', aliases: ['picpay', 'pic pay'], initials: 'PP', logo: 'assets/banks/picpay.svg?v=20260816-3', color: '#21c25e', bg: '#ecfff3' },
    { code: 'xp', name: 'XP Investimentos', aliases: ['xp', 'xp investimentos'], initials: 'XP', logo: 'assets/banks/xp.png?v=20260816-4', color: '#111827', bg: '#fff7d6' },
    { code: 'wallet', name: 'Carteira', aliases: ['carteira', 'dinheiro', 'cash'], initials: '💵', color: '#16a34a', bg: '#ecfdf3' },
    { code: 'other', name: 'Outro banco', aliases: [], initials: '🏦', color: '#7c4dff', bg: '#f4f0ff' }
  ];


  function findBankByCode(code) {
    return BANK_CATALOG.find(bank => bank.code === code) || BANK_CATALOG[BANK_CATALOG.length - 1];
  }

function detectBankFromName(name) {
  return window.ArolixRuntime.detectBank(name, BANK_CATALOG, findBankByCode('other'));
}

  function getBankFromConta(conta) {
    if (!conta) return findBankByCode('other');
    return detectBankFromName(conta.nome);
  }

function createBankLogo(bank) {
  return window.ArolixRuntime.createBankLogo(bank);
}

  function populateBankSelect(selectedCode = '') {
    const select = document.getElementById('modal-conta-banco');
    if (!select) return;
    select.innerHTML = '';
    BANK_CATALOG.forEach(bank => {
      const option = new Option(bank.name, bank.code);
      select.appendChild(option);
    });
    select.value = selectedCode;
  }

  function applyBankNameSuggestion() {
    const select = document.getElementById('modal-conta-banco');
    const input = document.getElementById('modal-conta-nome');
    if (!select || !input) return;
    const bank = findBankByCode(select.value);
    if (!bank.code || bank.code === 'other') return;
    const current = input.value.trim();
    const previous = input.dataset.bankSuggestion || '';
    if (!current || current === previous) {
      input.value = bank.name;
      input.dataset.bankSuggestion = bank.name;
    }
  }

  function buildContaNomeWithBank(nome, bankCode) {
    const bank = findBankByCode(bankCode);
    const cleanName = String(nome || '').trim();
    if (!bank.code || bank.code === 'other') return cleanName;
    if (!cleanName) return bank.name;
    if (detectBankFromName(cleanName).code === bank.code) return cleanName;
    return `${bank.name} - ${cleanName}`;
  }

  function contaLabel(conta) {
    if (!conta) return '';
    return window.ArolixRuntime.accountLabel(conta);
  }
  function isContaInvestimento(conta) {
    return String(conta?.tipo_conta || '').toLowerCase() === 'investimento';
  }
  function getContasPagamento() {
    return (STATE.contas || []).filter(conta => !isContaInvestimento(conta));
  }
  function createContaOptionContent(conta) {
    const banco = getBankFromConta(conta);
    const frag = document.createDocumentFragment();
    frag.appendChild(createBankLogo(banco));

    const text = document.createElement("span");
    text.className = "conta-logo-select-text";

    const nome = document.createElement("strong");
    nome.textContent = conta.nome;
    text.appendChild(nome);

    const detalhe = document.createElement("small");
    detalhe.textContent = contaLabel(conta).split(' · ').slice(1).join(' · ') || banco.name;
    text.appendChild(detalhe);

    frag.appendChild(text);
    return frag;
  }
  function renderContaLogoSelect({ selectId, containerId, contas, emptyText = "Nenhuma conta cadastrada.", onChange }) {
    const select = document.getElementById(selectId);
    const container = document.getElementById(containerId);
    if (!select || !container) return;

    container.innerHTML = "";
    container.classList.add("conta-logo-select");

    if (!contas || contas.length === 0) {
      container.innerHTML = `<p class="conta-logo-select-empty">${emptyText}</p>`;
      return;
    }

    if (!select.value || !contas.some(conta => conta.id === select.value)) {
      select.value = contas[0].id;
    }

    const selectedConta = contas.find(conta => conta.id === select.value) || contas[0];
    const button = document.createElement("button");
    button.type = "button";
    button.className = "conta-logo-select-button";
    const label = select.getAttribute('aria-label');
    if (label) button.setAttribute('aria-label', `${label}: ${contaLabel(selectedConta)}`);
    button.appendChild(createContaOptionContent(selectedConta));

    const arrow = document.createElement("span");
    arrow.className = "conta-logo-select-arrow";
    arrow.textContent = "▾";
    button.appendChild(arrow);

    const menu = document.createElement("div");
    menu.className = "conta-logo-select-menu hidden";

    contas.forEach(conta => {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "conta-logo-select-option";
      option.dataset.contaId = conta.id;
      if (conta.id === select.value) option.classList.add("selected");
      option.appendChild(createContaOptionContent(conta));
      option.addEventListener("click", () => {
        select.value = conta.id;
        menu.classList.add("hidden");
        renderContaLogoSelect({ selectId, containerId, contas, emptyText, onChange });
        if (typeof onChange === "function") onChange(conta);
      });
      menu.appendChild(option);
    });

    button.addEventListener("click", () => {
      document
        .querySelectorAll(".conta-logo-select-menu")
        .forEach(item => {
          if (item !== menu) item.classList.add("hidden");
        });
      menu.classList.toggle("hidden");
    });

    container.appendChild(button);
    container.appendChild(menu);
  }
  function renderExtratoContaPicker() {
    const select = document.getElementById("select-contas-extrato");
    if (!select) return;
    renderContaLogoSelect({
      selectId: "select-contas-extrato",
      containerId: "select-contas-extrato-list",
      contas: STATE.contas || [],
      onChange: () => {
        modoPeriodoExtrato = "mes";
        renderMesExtrato();
        App.renderExtrato();
      }
    });
  }
  function renderLancamentoContaPicker() {
    renderContaLogoSelect({
      selectId: IDS.modalConta,
      containerId: 'modal-conta-list',
      contas: STATE.contas || []
    });
  }
  function renderTransferContaPicker(selectId, listId) {
    renderContaLogoSelect({
      selectId,
      containerId: listId,
      contas: STATE.contas || []
    });
  }
  function getContaNome(id) {
    return STATE.contas.find(c => c.id === id)?.nome || '';
  }
  function getCategoriaNome(id) {
    return STATE.categorias.find(c => c.id === id)?.nome || 'Sem categoria';
  }
  function isFaturaCartaoLancamento(item) {
    const descricao = String(item?.descricao || "").toLowerCase();
    return Boolean(item?.provisorio_cartao) || descricao.startsWith("fatura ") || descricao.includes("fatura aberta");
  }
  function setTextById(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }
  function isoToday() { return window.ArolixRuntime.localISODate(new Date()); }
  const IOF_TABLE_INVESTIMENTOS = {
    0: 96, 1: 96, 2: 93, 3: 90, 4: 86, 5: 83, 6: 80, 7: 76, 8: 73, 9: 70,
    10: 66, 11: 63, 12: 60, 13: 56, 14: 53, 15: 50, 16: 46, 17: 43, 18: 40,
    19: 36, 20: 33, 21: 30, 22: 26, 23: 23, 24: 20, 25: 16, 26: 13, 27: 10,
    28: 6, 29: 3, 30: 0
  };
  function parseISODateSafe(iso) {
    if (!iso) return null;
    const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d);
  }
  function daysBetweenISO(startISO, endISO) {
    const start = parseISODateSafe(startISO);
    const end = parseISODateSafe(endISO);
    if (!start || !end) return 0;
    return Math.max(0, Math.floor((end - start) / 86400000));
  }
  function businessDaysBetweenISO(startISO, endISO = isoToday()) {
  return window.ArolixRuntime.businessDaysBetween(startISO, endISO);
}
  function irRateByDaysInvestimentos(days) {
    if (days <= 180) return 22.5;
    if (days <= 360) return 20;
    if (days <= 720) return 17.5;
    return 15;
  }
  function calcularCdbEstimadoDashboard(investimento, endDate = isoToday()) {
    const principal = Number(investimento.valor_aplicado || 0);
    const percentualCdi = Number(investimento.percentual_cdi || 0) / 100;
    const cdiAnnual = Number(investimento.cdi_anual_referencia || 0) / 100;
    const diasCorridos = daysBetweenISO(investimento.data_aplicacao, endDate);
    const diasUteis = businessDaysBetweenISO(investimento.data_aplicacao, endDate);
    const dailyCdi = Math.pow(1 + cdiAnnual, 1 / 252) - 1;
    const rendimentoBruto = principal * (Math.pow(1 + (dailyCdi * percentualCdi), diasUteis) - 1);
    const iofRate = diasCorridos <= 30 ? IOF_TABLE_INVESTIMENTOS[diasCorridos] || 0 : 0;
    const iof = Math.max(0, rendimentoBruto * (iofRate / 100));
    const baseIr = Math.max(0, rendimentoBruto - iof);
    const ir = baseIr * (irRateByDaysInvestimentos(diasCorridos) / 100);
    return {
      principal,
      rendimentoBruto,
      iof,
      ir,
      valorLiquido: principal + rendimentoBruto - iof - ir
    };
  }
 function uid() { if (typeof crypto !== "undefined" && crypto.randomUUID) {return crypto.randomUUID();}
  // fallback seguro (gera UUID válido)
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}
 function renderMesLanc() {
  const el = document.getElementById("lanc-mes-label");
  if (!el) return;

  const meses = [
    "Janeiro","Fevereiro","Março","Abril","Maio","Junho",
    "Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"
  ];

  el.textContent =
    `${meses[mesLancAtual.getMonth()]} ${mesLancAtual.getFullYear()}`;
}
   
function renderMesExtrato() {
  const el = document.getElementById("extrato-mes-label");
  if (!el) return;

  const meses = [
    "Janeiro","Fevereiro","Março","Abril","Maio","Junho",
    "Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"
  ];

  el.textContent =
    `${meses[mesExtratoAtual.getMonth()]} ${mesExtratoAtual.getFullYear()}`;
}

 // ============================ // SESSION / AUTH + PROFILE // ============================

async function loadUserProfile() {
  try {
    const { data, error } = await supabase
      .from("user_profiles")
      .select("*")
      .eq("id", STATE.user.id)
      .maybeSingle();

    if (error) {
      console.error("Erro ao carregar user_profiles", error);
      return null;
    }

    return data;
  } catch (e) {
    console.error("loadUserProfile error", e);
    return null;
  }
}

async function requireSessionOrRedirect() {
  try {
    if (!window.supabase) {
      console.error("Supabase client não encontrado");
      window.location.href = "login.html";
      return false;
    }

    const { data } = await supabase.auth.getSession();

    if (!data || !data.session) {
      window.location.href = "login.html";
      return false;
    }

    if (window.ArolixSecurity) {
      const securityOk =
        await window.ArolixSecurity.requireMfaForProtectedPage();

      if (!securityOk) {
        return false;
      }
    }

    // ✅ usuário autenticado
    STATE.user = data.session.user;

 STATE.profile = await loadUserProfile();

// 🔥 CONTROLE DO BOTÃO UPGRADE (AQUI É O LUGAR CERTO)
const btnUpgrade = document.querySelector('[onclick*="upgrade.html"]');

if (btnUpgrade && STATE.profile) {
  if (hasFinancialAccess()) {
    btnUpgrade.style.display = "none";
  } else {
    btnUpgrade.style.display = "inline-block";
  }
}
// 🔥 deixar STATE global para outros scripts
window.STATE = STATE;
     
     // =========================// UPGRADE FLOW (GLOBAL)// =========================

function goToUpgrade(msg) {
  const centralGoToUpgrade = accessRules().goToUpgrade;
  if (typeof centralGoToUpgrade === "function") {
    centralGoToUpgrade(msg);
    return;
  }

  alert(msg + "\n\nFaça upgrade para liberar.");
  setTimeout(() => {
    window.location.href = "upgrade.html";
  }, 500);
}

// deixa global (importante!)
window.goToUpgrade = goToUpgrade;

const btnInvestimentos = document.getElementById("btn-investimentos");
if (btnInvestimentos) {
  btnInvestimentos.onclick = (event) => {
    event.preventDefault();
    if (!hasInvestmentAccess()) {
      goToUpgrade("Investimentos e CVM estão disponíveis apenas para usuários VIP.");
      return;
    }
    window.location.href = "investimentos/index.html";
  };
}

document.querySelectorAll('[data-dashboard-tab="investimentos"], [data-dashboard-panel="investimentos"]').forEach((element) => {
  if (!hasInvestmentAccess()) {
    element.classList.add("hidden");
  }
});
     
     // ===================== AVATAR HEADER =====================

const headerAvatar = document.getElementById("header-avatar");

if (headerAvatar) {
  if (STATE.profile?.avatar_url) {
    headerAvatar.src = STATE.profile.avatar_url + "?t=" + Date.now();
  } else {
    headerAvatar.src = "https://cdn-icons-png.flaticon.com/512/149/149071.png";
  }

  // 🔥 só mostra depois que definir a imagem correta
  headerAvatar.style.display = "block";
}
     // Mostrar nome no header
if (STATE.profile?.nome) {
  const el = document.getElementById("user-email");
  if (el) el.textContent = STATE.profile.nome;
}

    // fallback de segurança
    if (!STATE.profile) {
      STATE.profile = {
        plano: "free",
        trial_started_at: STATE.user?.created_at || new Date().toISOString(),
        onboarding_completed: false
      };
    }

    // Mostrar nome se existir, senão email
const emailEl = document.getElementById(IDS.userEmail);

if (emailEl) {
  emailEl.textContent =
    STATE.profile?.nome || STATE.user.email;
}

    return true;
  } catch (e) {
    console.error("requireSessionOrRedirect error", e);
     window.location.href = "login.html";
    return false;
  }
}
  /* ============================ SERVIÇOS (Supabase) ============================ */

  const ContasService = {
    async load() {
      try {
        const { data, error } = await window.ArolixRuntime.selectAll(supabase.from('contas_bancarias').select('*').eq('user_id', STATE.user.id).order('nome'));
        if (error) throw error;
        STATE.contas = data || [];
        return STATE.contas;
      } catch (e) {
        console.error('ContasService.load', e);
        throw e;
      }
    },
    async applyComputedBalances() {
      try {
        if (!STATE.user?.id || !Array.isArray(STATE.contas) || STATE.contas.length === 0) return;

        const { data: movs, error } = await window.ArolixRuntime.selectAll(supabase
          .from('movimentacoes')
          .select('conta_id,tipo,valor,descricao,data')
          .eq('user_id', STATE.user.id));

        if (error) throw error;

        const movsByConta = new Map();
        (movs || []).forEach(m => {
          if (!m.conta_id) return;
          if (!movsByConta.has(m.conta_id)) movsByConta.set(m.conta_id, []);
          movsByConta.get(m.conta_id).push(m);
        });

        STATE.contas = STATE.contas.map(conta => {
          const computed = computeContaBalance(conta, movsByConta.get(conta.id) || []);
          return {
            ...conta,
            saldo_calculado: computed,
            saldo_atual: computed
          };
        });
      } catch (e) {
        console.error('ContasService.applyComputedBalances', e);
        throw e;
      }
    },
   async create({ nome, agencia, numero_conta, gerente, contato, saldo_inicial, data_saldo, tipo_conta }) {
  try {
    const item = {
      id: uid(),
      nome,
      agencia: agencia || null,
      numero_conta: numero_conta || null,
      gerente: gerente || null,
      contato: contato || null,
      tipo_conta: tipo_conta || 'corrente',
      saldo_inicial: Number(saldo_inicial||0),
      saldo_atual: Number(saldo_inicial||0),
      data_saldo,
      user_id: STATE.user.id
    };

    const { error } = await supabase
      .from('contas_bancarias')
      .insert([item]);

    if (error) throw error;

    // 🔹 cria lançamento do saldo inicial no extrato
    if (Number(saldo_inicial) !== 0) {
      const { error: initialError } = await supabase.from('movimentacoes').insert([{
        id: uid(),
        user_id: STATE.user.id,
        conta_id: item.id,
        tipo: 'credito',
        valor: Number(saldo_inicial),
        data: data_saldo,
        descricao: 'Saldo inicial'
      }]);
      if (initialError) {
        const { error: rollbackError } = await supabase.from('contas_bancarias').delete()
          .eq('id', item.id).eq('user_id', STATE.user.id);
        if (rollbackError) throw new Error('Conta criada, mas o saldo inicial não foi salvo. Confira a conta antes de tentar novamente.');
        throw initialError;
      }
    }

    return item;

  } catch (e) {
    console.error('ContasService.create', e);
    throw e;
  }
},

    // opcional: recalcula saldo a partir das movimentacoes da conta
    async recalc(conta_id) {
      try {
        if (!conta_id) return null;
         const { data: conta, error: contaError } = await supabase
          .from('contas_bancarias')
          .select('saldo_inicial,data_saldo')
          .eq('id', conta_id)
          .eq('user_id', STATE.user.id)
          .maybeSingle();
        if (contaError) throw contaError;
        if (!conta) throw new Error('Conta não encontrada para recalcular o saldo.');
        const { data: movs, error: movimentosError } = await window.ArolixRuntime.selectAll(supabase
          .from('movimentacoes')
          .select('tipo,valor,descricao,data')
          .eq('conta_id', conta_id)
          .eq('user_id', STATE.user.id));

        if (movimentosError) throw movimentosError;
        const saldo = computeContaBalance(conta, movs || []);

        const { error: updateError } = await supabase
          .from('contas_bancarias')
          .update({ saldo_atual: saldo })
          .eq('id', conta_id)
          .eq('user_id', STATE.user.id);
        if (updateError) throw updateError;
        // atualizar cache local se existir
        const idx = STATE.contas.findIndex(c => c.id === conta_id);
        if (idx >= 0) { STATE.contas[idx].saldo_atual = saldo; STATE.contas[idx].saldo_calculado = saldo; }
        return saldo;
      } catch (e) { console.error('ContasService.recalc', e); throw e; }
    }
  };

function computeContaBalance(conta, movs = []) {
  return window.ArolixRuntime.computeContaBalance(conta, movs);
}



const CategoriasService = {
  async load() {
    try {
      const { data, error } = await window.ArolixRuntime.selectAll(supabase
        .from('categorias')
        .select('*')
        .eq('user_id', STATE.user.id)
        .order('nome'));

      if (error) throw error;

      STATE.categorias = data || [];
      return STATE.categorias;

    } catch (e) {
      console.error('CategoriasService.load', e);
      throw e;
    }
  },

  async add(nome) {
    try {
      const item = {
        id: uid(),
        nome,
        user_id: STATE.user.id
      };

      const { error } = await supabase
        .from('categorias')   // ✅ TABELA CORRETA
        .insert([item]);

      if (error) throw error;

      await this.load();
      return item;

    } catch (e) {
      console.error('CategoriasService.add', e);
      throw e;
    }
  }
};

  function configurarEditorPagamento(item) {
    const paid = item?.baixado === true;
    [IDS.modalTipo,IDS.modalRecorrencia,IDS.modalParcelas].forEach(id => { $(id).disabled = paid; });
    if (paid) { $(IDS.modalRecorrencia).value='none'; $(IDS.modalParcelas).value=1; }
    document.getElementById('modal-valor-label').textContent = paid ? 'Valor efetivamente pago / recebido' : 'Valor';
    document.getElementById('modal-data-label').textContent = paid ? 'Data do pagamento / recebimento' : 'Data';
    const note=document.getElementById('payment-edit-note');
    note.classList.toggle('hidden',!paid);
    note.textContent = item?.baixa_parcial
      ? 'Pagamento parcial: alterar o valor ajusta o restante em aberto. A categoria e a descrição pertencem ao lançamento original. Para quitar o restante, use Baixar no lançamento pendente.'
      : 'Você está editando o pagamento realizado. A data de vencimento será preservada, e o extrato será atualizado junto com o lançamento.';
  }
  const LancService = {
    async fetch(tipo, conta_id='all', inicio, fim) {
      try {
        const tabela = tipo === 'receita' ? 'receitas' : 'despesas';
        let q = supabase.from(tabela).select('*').eq('user_id', STATE.user.id).gte('data', inicio).lte('data', fim).order('data', { ascending: true });
        if (conta_id && conta_id !== 'all') q = q.eq('conta_id', conta_id);
        const { data, error } = await window.ArolixRuntime.selectAll(q);
        if (error) throw error;
        return data || [];
      } catch (e) {
        console.error('LancService.fetch', e);
        throw e;
      }
    },
    async fetchTransportados(tipo, conta_id = 'all', inicio) {
      try {
        const tabela = tipo === 'receita' ? 'receitas' : 'despesas';
        let q = supabase
          .from(tabela)
          .select('*')
          .eq('user_id', STATE.user.id)
          .neq('baixado', true)
          .lt('data', inicio)
          .order('data', { ascending: true });

        if (conta_id && conta_id !== 'all') q = q.eq('conta_id', conta_id);

        const { data, error } = await window.ArolixRuntime.selectAll(q);
        if (error) throw error;

        return (data || []).map(item => ({
            ...item,
            transportado: true,
            data_original: item.data,
            data_competencia: inicio,
            categoria_nome: item.categoria_nome || categoriaNome(item.categoria_id)
          }));
      } catch (e) {
        console.error('LancService.fetchTransportados', e);
        throw e;
      }
    },
    async fetchBaixadosComValorReal(tipo, conta_id='all', inicio, fim) {
      try {
        const tabela = tipo === 'receita' ? 'receitas' : 'despesas';
        let q = supabase
          .from(tabela)
          .select('*')
          .eq('user_id', STATE.user.id)
          .eq('baixado', true)
          .gte('data_baixa', inicio)
          .lte('data_baixa', fim)
          .order('data_baixa', { ascending: true });

        if (conta_id && conta_id !== 'all') q = q.eq('conta_id', conta_id);

        const { data, error } = await window.ArolixRuntime.selectAll(q);
        if (error) throw error;

        const lancamentos = data || [];
        if (lancamentos.length === 0) return [];

        const ids = lancamentos.map(item => item.id).filter(Boolean);
        const { data: movs, error: errMovs } = await window.ArolixRuntime.selectIn(batch => supabase
          .from('movimentacoes')
          .select('lancamento_id, valor, descricao, data')
          .eq('user_id', STATE.user.id)
          .in('lancamento_id', batch), ids);

        if (errMovs) throw errMovs;

        const movPorLancamento = new Map((movs || []).map(m => [m.lancamento_id, m]));

        return lancamentos.map(item => {
          const mov = movPorLancamento.get(item.id);
          if (!mov) return item;

          const valorOriginal = Number(item.valor || 0);
          const valorReal = Number(mov.valor || valorOriginal);

          return {
            ...item,
            valor_original_lancamento: valorOriginal,
            valor: valorReal,
            descricao_baixa: mov.descricao,
            ajuste_baixa: Number((valorReal - valorOriginal).toFixed(2))
          };
        });
      } catch (e) {
        console.error('LancService.fetchBaixadosComValorReal', e);
        throw e;
      }
    },
    async fetchBaixasParciais(tipo, conta_id='all', inicio, fim) {
      try {
        let q = supabase
          .from('movimentacoes')
          .select('*')
          .eq('user_id', STATE.user.id)
          .eq('tipo', tipo === 'receita' ? 'credito' : 'debito')
          .is('lancamento_id', null)
          .gte('data', inicio)
          .lte('data', fim)
          .ilike('descricao', '%Baixa parcial%')
          .order('data', { ascending: true });

        if (conta_id && conta_id !== 'all') q = q.eq('conta_id', conta_id);

        const { data, error } = await window.ArolixRuntime.selectAll(q);
        if (error) throw error;

        return Promise.all((data || []).map(async item => {
          let original = null;
          try { original = (await window.ArolixPaymentActions.context(supabase,item.id))?.lancamento; }
          catch (error) { console.warn('Vinculo da baixa parcial indisponivel',error.message); }
          return {
          id: item.id,
          user_id: item.user_id,
          descricao: item.descricao,
          valor: Number(item.valor || 0),
          data: item.data,
          data_baixa: item.data,
          conta_id: item.conta_id,
          categoria_id: original?.categoria_id || null,
          descricao_original: original?.descricao || null,
          baixa_parcial_lancamento_id: original?.id || item.baixa_parcial_lancamento_id || null,
          categoria_nome: original ? categoriaNome(original.categoria_id) : (tipo === 'receita' ? 'Baixa parcial recebida' : 'Baixa parcial paga'),
          baixado: true,
          baixa_parcial: true,
          comprovantes: item.comprovantes
          };
        }));
      } catch (e) {
        console.error('LancService.fetchBaixasParciais', e);
        throw e;
      }
    },
    async insert(t) {
      try {
        const tabela = t.tipo === 'receita' ? 'receitas' : 'despesas';
        const item = {
  id: uid(),
  user_id: STATE.user.id,
  descricao: t.descricao,
  valor: Number(t.valor || 0),
  data: t.data,
  conta_id: t.conta_id || null,
  categoria_id: t.categoria_id || null,

  // 🔥 LINHA QUE FALTAVA
  recorrencia_id: t.recorrencia_id || null,

  baixado: false
};

        const { error } = await supabase.from(tabela).insert([item]);
        if (error) throw error;
        return item;
      } catch (e) { console.error('LancService.insert', e); throw e; }
    },
    async update(tipo, id, patch) {
      try {
        const tabela = tipo === 'receita' ? 'receitas' : 'despesas';
        const { error } = await supabase
          .from(tabela)
          .update(patch)
          .eq('id', id)
          .eq('user_id', STATE.user.id);
        if (error) throw error;
        return true;
      } catch (e) { console.error('LancService.update', e); throw e; }
    },
    async delete(tipo, id) {
      try {
        const tabela = tipo === 'receita' ? 'receitas' : 'despesas';
        const { error } = await supabase
          .from(tabela)
          .delete()
          .eq('id', id)
          .eq('user_id', STATE.user.id);
        if (error) throw error;
        return true;
      } catch (e) { console.error('LancService.delete', e); throw e; }
    },
    async fetchPrevisoesCartao(conta_id = 'all', inicio, fim) {
      try {
        // A fatura aberta ainda não pertence a uma conta bancária.
        // Por isso ela aparece só na visão "Todas as contas", evitando ruído
        // quando o usuário filtra uma conta específica.
        if (conta_id && conta_id !== 'all') return [];

        const { data: lancamentos, error: errLanc } = await window.ArolixRuntime.selectAll(supabase
          .from('cartao_lancamentos')
          .select('id, cartao_id, descricao, valor, data_compra, data_fatura, tipo')
          .eq('user_id', STATE.user.id)
          .gte('data_fatura', inicio)
          .lte('data_fatura', fim)
          .order('data_fatura', { ascending: true }));

        if (errLanc) throw errLanc;
        if (!lancamentos || lancamentos.length === 0) return [];

        const cartaoIds = [...new Set(lancamentos.map(l => l.cartao_id).filter(Boolean))];

        const [{ data: cartoes, error: errCartoes }, { data: faturas, error: errFaturas }] = await Promise.all([
          cartaoIds.length
            ? window.ArolixRuntime.selectIn(batch => supabase
                .from('cartoes_credito')
                .select('id, nome')
                .eq('user_id', STATE.user.id)
                .in('id', batch), cartaoIds)
            : Promise.resolve({ data: [], error: null }),
          window.ArolixRuntime.selectAll(supabase
            .from('cartao_faturas')
            .select('id, cartao_id, mes, ano, status, pago')
            .eq('user_id', STATE.user.id))
        ]);

        if (errCartoes) throw errCartoes;
        if (errFaturas) throw errFaturas;

        const cartoesPorId = new Map((cartoes || []).map(c => [c.id, c]));
        const faturasPorChave = new Map(
          (faturas || []).map(f => [`${f.cartao_id}:${f.ano}-${String(f.mes).padStart(2, '0')}`, f])
        );
        const grupos = new Map();

        lancamentos.forEach(lanc => {
          if (!lanc.cartao_id || !lanc.data_fatura) return;

          const data = new Date(`${lanc.data_fatura}T00:00:00`);
          const ano = data.getFullYear();
          const mes = data.getMonth() + 1;
          const chave = `${lanc.cartao_id}:${ano}-${String(mes).padStart(2, '0')}`;
          const fatura = faturasPorChave.get(chave);

          // Se já fechou ou pagou, a despesa real da fatura assume o lugar.
          if (fatura && (fatura.status === 'fechada' || fatura.pago === true)) return;

          const grupo = grupos.get(chave) || {
            id: `cartao-previsto-${chave}`,
            user_id: STATE.user.id,
            descricao: '',
            valor: 0,
            data: lanc.data_fatura,
            baixado: false,
            provisorio_cartao: true,
            cartao_id: lanc.cartao_id,
            movimentos: 0
          };

          grupo.valor += Number(lanc.valor || 0);
          grupo.movimentos += 1;
          grupo.nome_cartao = cartoesPorId.get(lanc.cartao_id)?.nome || 'Cartão';
          grupo.mes = mes;
          grupo.ano = ano;
          grupos.set(chave, grupo);
        });

        return [...grupos.values()]
          .filter(g => Math.abs(Number(g.valor || 0)) > 0.009)
          .map(g => ({
            ...g,
            valor: Number(Number(g.valor || 0).toFixed(2)),
            descricao: `Fatura aberta ${g.nome_cartao} — ${String(g.mes).padStart(2, '0')}/${g.ano}`
          }))
          .sort((a, b) => new Date(a.data) - new Date(b.data));
      } catch (e) {
        console.error('LancService.fetchPrevisoesCartao', e);
        throw e;
      }
    },
    async fetchCartoesTransportados() {
      // Faturas fechadas já são representadas como despesas em lançamentos.
      // Transportar direto de cartao_faturas é arriscado porque registros
      // antigos podem estar sem o campo pago sincronizado.
      return [];
    }
  };

  async function calcularResumoFinanceiroPeriodo({ conta_id = 'all', inicio, fim } = {}) {
    const [
      receitasPeriodo,
      despesasPeriodo,
      receitasTransportadas,
      despesasTransportadas,
      receitasRecebidas,
      despesasPagas,
      receitasParciais,
      despesasParciais,
      cartoesAbertos,
      cartoesTransportados
    ] = await Promise.all([
      LancService.fetch('receita', conta_id, inicio, fim),
      LancService.fetch('despesa', conta_id, inicio, fim),
      LancService.fetchTransportados('receita', conta_id, inicio),
      LancService.fetchTransportados('despesa', conta_id, inicio),
      LancService.fetchBaixadosComValorReal('receita', conta_id, inicio, fim),
      LancService.fetchBaixadosComValorReal('despesa', conta_id, inicio, fim),
      LancService.fetchBaixasParciais('receita', conta_id, inicio, fim),
      LancService.fetchBaixasParciais('despesa', conta_id, inicio, fim),
      LancService.fetchPrevisoesCartao(conta_id, inicio, fim),
      LancService.fetchCartoesTransportados(conta_id, inicio)
    ]);

    const investimentosPeriodo = await fetchResumoInvestimentosPeriodo(inicio, fim);
    const resumo = window.ArolixFinance.calcularResumoFinanceiroRegra({
      receitasPeriodo, despesasPeriodo, receitasTransportadas, despesasTransportadas,
      receitasRecebidas, despesasPagas, receitasParciais, despesasParciais,
      cartoesAbertos, cartoesTransportados, investimentosPeriodo
    });
    const cartoesPendentes = [...cartoesTransportados, ...cartoesAbertos];
    return {
      ...resumo, receitasPeriodo, despesasPeriodo, receitasParciais, despesasParciais,
      receitasTransportadas, despesasTransportadas, cartoesPendentes,
      despesasComPrevisao: [...despesasPeriodo, ...despesasTransportadas, ...cartoesPendentes]
    };
  }

  async function fetchResumoInvestimentosPeriodo(inicio, fim) {
    const empty = {
      aplicacoes: [],
      resgates: [],
      totalAplicado: 0,
      totalResgatado: 0,
      rendimentoBruto: 0,
      iof: 0,
      ir: 0,
      netInvestido: 0,
      carteira: {
        aportes: [],
        totalInvestido: 0,
        saldoAtualizado: 0,
        rendimentoBruto: 0,
        iof: 0,
        ir: 0
      }
    };

    try {
      const [
        { data: aplicacoes, error: errAplicacoes },
        { data: resgates, error: errResgates },
        { data: carteiraAportes, error: errCarteiraAportes },
        { data: carteiraResgates, error: errCarteiraResgates }
      ] = await Promise.all([
        window.ArolixRuntime.selectAll(supabase
          .from('investimentos')
          .select('id,nome,valor_aplicado,data_aplicacao,status')
          .eq('user_id', STATE.user.id)
          .neq('status', 'cancelado')
          .gte('data_aplicacao', inicio)
          .lte('data_aplicacao', fim)),
        window.ArolixRuntime.selectAll(supabase
          .from('investimento_resgates')
          .select('id,valor_liquido,rendimento_bruto,iof,ir,data_resgate')
          .eq('user_id', STATE.user.id)
          .gte('data_resgate', inicio)
          .lte('data_resgate', fim)),
        window.ArolixRuntime.selectAll(supabase
          .from('investimentos')
          .select('id,nome,valor_aplicado,data_aplicacao,percentual_cdi,cdi_anual_referencia,status')
          .eq('user_id', STATE.user.id)
          .neq('status', 'cancelado')
          .lte('data_aplicacao', isoToday())),
        window.ArolixRuntime.selectAll(supabase
          .from('investimento_resgates')
          .select('investimento_id,valor_principal_resgatado,valor_liquido,rendimento_bruto,iof,ir,data_resgate')
          .eq('user_id', STATE.user.id)
          .lte('data_resgate', isoToday()))
      ]);

      if (errAplicacoes || errResgates || errCarteiraAportes || errCarteiraResgates) {
        throw (errAplicacoes || errResgates || errCarteiraAportes || errCarteiraResgates);
      }

      const aplicacoesLista = aplicacoes || [];
      const resgatesLista = resgates || [];
      const totalAplicado = aplicacoesLista.reduce((s, item) => s + Number(item.valor_aplicado || 0), 0);
      const totalResgatado = resgatesLista.reduce((s, item) => s + Number(item.valor_liquido || 0), 0);
      const rendimentoBruto = resgatesLista.reduce((s, item) => s + Number(item.rendimento_bruto || 0), 0);
      const iof = resgatesLista.reduce((s, item) => s + Number(item.iof || 0), 0);
      const ir = resgatesLista.reduce((s, item) => s + Number(item.ir || 0), 0);
      const resgatadoPorAporte = (carteiraResgates || []).reduce((acc, item) => {
        const id = item.investimento_id;
        if (!id) return acc;
        acc[id] = (acc[id] || 0) + Number(item.valor_principal_resgatado || 0);
        return acc;
      }, {});

      const carteira = (carteiraAportes || []).reduce((acc, aporte) => {
        const principalDisponivel = Math.max(0, Number(aporte.valor_aplicado || 0) - Number(resgatadoPorAporte[aporte.id] || 0));
        if (principalDisponivel <= 0.009) return acc;

        const calculo = calcularCdbEstimadoDashboard({ ...aporte, valor_aplicado: principalDisponivel }, isoToday());
        acc.aportes.push({ ...aporte, principalDisponivel, saldoAtualizado: calculo.valorLiquido });
        acc.totalInvestido += principalDisponivel;
        acc.saldoAtualizado += calculo.valorLiquido;
        acc.rendimentoBruto += calculo.rendimentoBruto;
        acc.iof += calculo.iof;
        acc.ir += calculo.ir;
        return acc;
      }, {
        aportes: [],
        totalInvestido: 0,
        saldoAtualizado: 0,
        rendimentoBruto: 0,
        iof: 0,
        ir: 0
      });

      return {
        aplicacoes: aplicacoesLista,
        resgates: resgatesLista,
        totalAplicado,
        totalResgatado,
        rendimentoBruto,
        iof,
        ir,
        netInvestido: totalAplicado - totalResgatado,
        carteira
      };
    } catch (e) {
      console.warn('fetchResumoInvestimentosPeriodo', e);
      return empty;
    }
  }

  function roundCurrency(value) {
    return Number(Number(value || 0).toFixed(2));
  }

  function auditCheck({ label, esperado, calculado, formula, detalhes = [] }) {
    const esperadoRounded = roundCurrency(esperado);
    const calculadoRounded = roundCurrency(calculado);
    const diferenca = roundCurrency(calculadoRounded - esperadoRounded);
    return {
      label,
      esperado: esperadoRounded,
      calculado: calculadoRounded,
      diferenca,
      ok: Math.abs(diferenca) <= 0.01,
      formula,
      detalhes
    };
  }

  async function fetchAuditoriaSaldosContas() {
    try {
      const [{ data: contas, error: errContas }, { data: movs, error: errMovs }] = await Promise.all([
        window.ArolixRuntime.selectAll(supabase
          .from('contas_bancarias')
          .select('id,nome,saldo_atual,saldo_inicial,data_saldo,tipo_conta')
          .eq('user_id', STATE.user.id)),
        window.ArolixRuntime.selectAll(supabase
          .from('movimentacoes')
          .select('id,conta_id,tipo,valor,descricao,data')
          .eq('user_id', STATE.user.id))
      ]);

      if (errContas || errMovs) throw (errContas || errMovs);
      const contaIds = new Set((contas || []).map(conta => conta.id));
      const movsLista = movs || [];

      const movsPorConta = movsLista.reduce((acc, mov) => {
        if (!mov.conta_id) return acc;
        if (!acc[mov.conta_id]) acc[mov.conta_id] = [];
        acc[mov.conta_id].push(mov);
        return acc;
      }, {});
      const movimentosSemContaValida = movsLista.filter(mov => !mov.conta_id || !contaIds.has(mov.conta_id));

      const contasAuditadas = (contas || []).map(conta => {
        const movimentosConta = movsPorConta[conta.id] || [];
        const saldoSistema = roundCurrency(conta.saldo_atual ?? conta.saldo_inicial ?? 0);
        const saldoCalculado = roundCurrency(computeContaBalance(conta, movimentosConta));
        const diferenca = roundCurrency(saldoSistema - saldoCalculado);
        return {
          id: conta.id,
          nome: conta.nome || 'Conta',
          tipo_conta: conta.tipo_conta || 'corrente',
          saldoSistema,
          saldoCalculado,
          diferenca,
          movimentos: movimentosConta.length,
          semMovimentosComSaldo: movimentosConta.length === 0 && Math.abs(saldoSistema) > 0.01,
          ok: Math.abs(diferenca) <= 0.01
        };
      });

      return {
        contas: contasAuditadas,
        divergencias: contasAuditadas.filter(item => !item.ok),
        movimentos: movsLista.length,
        movimentosSemContaValida: movimentosSemContaValida.length
      };
    } catch (e) {
      console.warn('fetchAuditoriaSaldosContas', e);
      return { contas: [], divergencias: [], erro: true };
    }
  }

  async function fetchAuditoriaCartoesPeriodo(inicio, fim) {
    try {
      const inicioDate = new Date(`${inicio}T00:00:00`);
      const ano = inicioDate.getFullYear();
      const mes = inicioDate.getMonth() + 1;

      const [
        { data: faturas, error: errFaturas },
        { data: lancamentos, error: errLancamentos },
        { data: despesas, error: errDespesas }
      ] = await Promise.all([
        window.ArolixRuntime.selectAll(supabase
          .from('cartao_faturas')
          .select('id,cartao_id,mes,ano,status,pago,valor_total,data_vencimento,cartoes_credito(nome)')
          .eq('user_id', STATE.user.id)
          .eq('ano', ano)
          .eq('mes', mes)),
        window.ArolixRuntime.selectAll(supabase
          .from('cartao_lancamentos')
          .select('id,cartao_id,descricao,valor,data_compra,data_fatura,tipo,despesa_id,categoria_id')
          .eq('user_id', STATE.user.id)
          .gte('data_fatura', inicio)
          .lte('data_fatura', fim)),
        window.ArolixRuntime.selectAll(supabase
          .from('despesas')
          .select('id,descricao,valor,data,data_baixa,baixado,cartao_fatura_id,cartao_pagamento_parcial,categoria_id,conta_id')
          .eq('user_id', STATE.user.id))
      ]);

      if (errFaturas || errLancamentos || errDespesas) throw (errFaturas || errLancamentos || errDespesas);

      const faturasLista = faturas || [];
      const lancamentosLista = lancamentos || [];
      const despesasLista = despesas || [];
      const divergencias = [];
      const alertas = [];
      const isDateInPeriodo = value => {
        if (!value) return false;
        const date = String(value).slice(0, 10);
        return date >= inicio && date <= fim;
      };
      const pagamentosParciaisCartao = lancamentosLista.filter(item =>
        String(item.tipo || '').toLowerCase() === 'pagamento' ||
        String(item.descricao || '').toLowerCase().includes('pagamento parcial da fatura')
      );
      const despesasParciais = despesasLista.filter(item => item.cartao_pagamento_parcial === true);
      const despesasParciaisPeriodo = despesasParciais.filter(item => isDateInPeriodo(item.data_baixa || item.data));

      const lancamentosPorFatura = lancamentosLista.reduce((acc, item) => {
        if (!item.cartao_id || !item.data_fatura) return acc;
        const dataFatura = new Date(`${item.data_fatura}T00:00:00`);
        const chave = `${item.cartao_id}:${dataFatura.getFullYear()}-${String(dataFatura.getMonth() + 1).padStart(2, '0')}`;
        if (!acc[chave]) acc[chave] = [];
        acc[chave].push(item);
        return acc;
      }, {});

      const despesasPorFatura = despesasLista.reduce((acc, item) => {
        if (!item.cartao_fatura_id) return acc;
        if (!acc[item.cartao_fatura_id]) acc[item.cartao_fatura_id] = [];
        acc[item.cartao_fatura_id].push(item);
        return acc;
      }, {});

      const faturasDuplicadas = Object.values(faturasLista.reduce((acc, fatura) => {
        const chave = `${fatura.cartao_id}:${fatura.ano}-${String(fatura.mes).padStart(2, '0')}`;
        if (!acc[chave]) acc[chave] = [];
        acc[chave].push(fatura);
        return acc;
      }, {})).filter(lista => lista.length > 1);

      faturasDuplicadas.forEach(lista => {
        const fatura = lista[0] || {};
        const nomeCartao = fatura.cartoes_credito?.nome || 'Cartão';
        divergencias.push(`${nomeCartao} ${String(fatura.mes).padStart(2, '0')}/${fatura.ano}: ${lista.length} faturas cadastradas para o mesmo mês.`);
      });

      const partialKey = item => [
        item.cartao_id || item.conta_id || '',
        item.data_fatura || item.data_baixa || item.data || '',
        item.data_compra || item.data_baixa || item.data || '',
        roundCurrency(Math.abs(Number(item.valor || 0)))
      ].join('|');

      const pagamentosDuplicados = Object.values(pagamentosParciaisCartao.reduce((acc, item) => {
        const key = partialKey(item);
        if (!acc[key]) acc[key] = [];
        acc[key].push(item);
        return acc;
      }, {})).filter(lista => lista.length > 1);

      pagamentosDuplicados.forEach(lista => {
        divergencias.push(`Pagamento parcial duplicado no cartão: ${lista.length} registros de ${fmtMoney(Math.abs(Number(lista[0].valor || 0)))} em ${fmtDateBR(lista[0].data_compra || lista[0].data_fatura)}.`);
      });

      const despesasParciaisDuplicadas = Object.values(despesasParciaisPeriodo.reduce((acc, item) => {
        const key = partialKey(item);
        if (!acc[key]) acc[key] = [];
        acc[key].push(item);
        return acc;
      }, {})).filter(lista => lista.length > 1);

      despesasParciaisDuplicadas.forEach(lista => {
        divergencias.push(`Pagamento parcial duplicado em lançamentos: ${lista.length} despesas de ${fmtMoney(lista[0].valor)} em ${fmtDateBR(lista[0].data_baixa || lista[0].data)}.`);
      });

      pagamentosParciaisCartao.forEach(item => {
        if (item.despesa_id) return;
        alertas.push(`Pagamento parcial no cartão sem despesa vinculada: ${fmtMoney(Math.abs(Number(item.valor || 0)))} em ${fmtDateBR(item.data_compra || item.data_fatura)}.`);
      });

      const comprasSemCategoria = lancamentosLista.filter(item => isCompraCartaoGerencial(item) && !item.categoria_id);
      if (comprasSemCategoria.length) {
        alertas.push(`${comprasSemCategoria.length} compra(s) do cartão sem categoria no período.`);
      }

      const despesasParciaisSemCategoria = despesasParciaisPeriodo.filter(item => !item.categoria_id);
      if (despesasParciaisSemCategoria.length) {
        alertas.push(`${despesasParciaisSemCategoria.length} pagamento(s) parcial(is) sem categoria nos lançamentos.`);
      }

      faturasLista.forEach(fatura => {
        const nomeCartao = fatura.cartoes_credito?.nome || 'Cartão';
        const chave = `${fatura.cartao_id}:${fatura.ano}-${String(fatura.mes).padStart(2, '0')}`;
        const movimentosFatura = lancamentosPorFatura[chave] || [];
        const totalLiquido = roundCurrency(movimentosFatura.reduce((s, item) => s + Number(item.valor || 0), 0));
        const valorFatura = roundCurrency(fatura.valor_total || 0);
        const despesasFatura = despesasPorFatura[fatura.id] || [];
        const faturaLabel = `${nomeCartao} ${String(fatura.mes).padStart(2, '0')}/${fatura.ano}`;

        if (Math.abs(valorFatura - totalLiquido) > 0.01) {
          divergencias.push(`${faturaLabel}: valor da fatura ${fmtMoney(valorFatura)} diferente do líquido das compras ${fmtMoney(totalLiquido)}.`);
        }

        if ((fatura.status === 'fechada' || fatura.pago === true) && despesasFatura.length === 0) {
          divergencias.push(`${faturaLabel}: fatura fechada/paga sem despesa vinculada.`);
        }

        if (despesasFatura.length > 1) {
          divergencias.push(`${faturaLabel}: ${despesasFatura.length} despesas vinculadas para a mesma fatura.`);
        }

        if (fatura.pago === true && despesasFatura.some(item => item.baixado !== true)) {
          divergencias.push(`${faturaLabel}: fatura marcada como paga, mas a despesa vinculada não está baixada.`);
        }
      });

      return {
        faturas: faturasLista.length,
        compras: lancamentosLista.filter(isCompraCartaoGerencial).length,
        pagamentosParciais: pagamentosParciaisCartao.length,
        despesasParciais: despesasParciaisPeriodo.length,
        divergencias,
        alertas,
        ok: divergencias.length === 0 && alertas.length === 0
      };
    } catch (e) {
      console.warn('fetchAuditoriaCartoesPeriodo', e);
      return { faturas: 0, compras: 0, pagamentosParciais: 0, despesasParciais: 0, divergencias: [], alertas: [], erro: true, ok: false };
    }
  }

  function origemCategoriaItem(item, tipoBase) {
    if (item?.origem_categoria === 'cartao_lancamento') return 'compra do cartão';
    if (item?.transportado) return `${tipoBase} transportada`;
    if (item?.baixa_parcial) return 'baixa parcial';
    if (item?.cartao_fatura_id) return 'fatura do cartão';
    if (item?.provisorio_cartao) return 'fatura aberta';
    return tipoBase;
  }

  function resumirItensCategoria(itens, tipoBase, limite = 3) {
    return (itens || []).slice(0, limite).map(item =>
      `${item.descricao || 'Sem descrição'} (${origemCategoriaItem(item, tipoBase)}): ${fmtMoney(item.valor)}`
    );
  }

  function gerarAuditoriaCategorias({ resumo, comprasCartaoCategorias, despesasCategoriasGerenciais }) {
    try {
      const receitasBase = resumo.receitasPeriodo || [];
      const despesasPeriodo = resumo.despesasComPrevisao || [];
      const comprasCartao = comprasCartaoCategorias || [];
      const despesasGerenciais = despesasCategoriasGerenciais || [];
      const alertas = [];
      const divergencias = [];

      const receitasSemCategoria = receitasBase.filter(item => !item.categoria_id && !item.categoria_nome);
      const despesasSemCategoria = despesasGerenciais.filter(item =>
        item.origem_categoria !== 'cartao_lancamento' &&
        !item.categoria_id &&
        !item.categoria_nome
      );
      const comprasCartaoSemCategoria = comprasCartao.filter(item => !item.categoria_id && !item.categoria_nome);
      const despesasTecnicasNoGrafico = despesasGerenciais.filter(isDespesaTecnicaCartao);
      const totalDespesasGerenciais = roundCurrency(despesasGerenciais.reduce((s, item) => s + Number(item.valor || 0), 0));
      const totalDespesasEsperado = roundCurrency([
        ...despesasPeriodo.filter(item => !isDespesaTecnicaCartao(item)),
        ...comprasCartao
      ].reduce((s, item) => s + Number(item.valor || 0), 0));
      const gruposReceitas = agruparPorCategoria(receitasBase);
      const gruposDespesas = agruparPorCategoria(despesasGerenciais);
      const valorReceitasSemCategoria = roundCurrency(gruposReceitas['Sem categoria'] || 0);
      const valorDespesasSemCategoria = roundCurrency(gruposDespesas['Sem categoria'] || 0);

      if (Math.abs(totalDespesasGerenciais - totalDespesasEsperado) > 0.01) {
        divergencias.push(`Gráfico de despesas ${fmtMoney(totalDespesasGerenciais)} diferente da base gerencial ${fmtMoney(totalDespesasEsperado)}.`);
      }

      if (despesasTecnicasNoGrafico.length) {
        divergencias.push(`${despesasTecnicasNoGrafico.length} item(ns) técnico(s) do cartão entrou(aram) no gráfico de categorias.`);
      }

      if (receitasSemCategoria.length) {
        alertas.push(`${receitasSemCategoria.length} receita(s) sem categoria: ${resumirItensCategoria(receitasSemCategoria, 'receita').join('; ')}.`);
      }

      if (despesasSemCategoria.length) {
        alertas.push(`${despesasSemCategoria.length} despesa(s) sem categoria: ${resumirItensCategoria(despesasSemCategoria, 'despesa').join('; ')}.`);
      }

      if (comprasCartaoSemCategoria.length) {
        alertas.push(`${comprasCartaoSemCategoria.length} compra(s) do cartão sem categoria: ${resumirItensCategoria(comprasCartaoSemCategoria, 'compra do cartão').join('; ')}.`);
      }

      return {
        receitasCategorias: Object.keys(gruposReceitas).filter(nome => Math.abs(Number(gruposReceitas[nome] || 0)) > 0.009).length,
        despesasCategorias: Object.keys(gruposDespesas).filter(nome => Math.abs(Number(gruposDespesas[nome] || 0)) > 0.009).length,
        receitasSemCategoria: receitasSemCategoria.length,
        despesasSemCategoria: despesasSemCategoria.length,
        comprasCartaoSemCategoria: comprasCartaoSemCategoria.length,
        valorReceitasSemCategoria,
        valorDespesasSemCategoria,
        divergencias,
        alertas,
        ok: divergencias.length === 0 && alertas.length === 0
      };
    } catch (e) {
      console.warn('gerarAuditoriaCategorias', e);
      return { divergencias: [], alertas: [], erro: true, ok: false };
    }
  }

  function hasDuplicadosPorId(lista) {
    const vistos = new Set();
    return (lista || []).filter(item => {
      if (!item.id) return false;
      if (vistos.has(item.id)) return true;
      vistos.add(item.id);
      return false;
    });
  }

  function isFaturaAnteriorPeriodo(fatura, inicio) {
    const ano = Number(fatura?.ano || 0);
    const mes = Number(fatura?.mes || 0);
    if (!ano || !mes) return false;
    const inicioDate = new Date(`${inicio}T00:00:00`);
    const faturaDate = new Date(ano, mes - 1, 1);
    const inicioMesDate = new Date(inicioDate.getFullYear(), inicioDate.getMonth(), 1);
    return faturaDate < inicioMesDate;
  }

  async function fetchAuditoriaTransportadasPeriodo(resumo, inicio) {
    try {
      const receitasTransportadas = resumo.receitasTransportadas || [];
      const despesasTransportadas = resumo.despesasTransportadas || [];
      const cartoesTransportados = resumo.cartoesTransportados || [];
      const divergencias = [];
      const alertas = [];
      const totalReceitasTransportadas = roundCurrency(receitasTransportadas.reduce((s, item) => s + Number(item.valor || 0), 0));
      const totalDespesasTransportadas = roundCurrency(despesasTransportadas.reduce((s, item) => s + Number(item.valor || 0), 0));
      const totalCartoesTransportados = roundCurrency(cartoesTransportados.reduce((s, item) => s + Number(item.valor || 0), 0));

      const validarLista = (lista, tipo) => {
        (lista || []).forEach(item => {
          const dataOriginal = item.data_original || item.data;
          if (item.baixado === true) {
            divergencias.push(`${tipo} transportada já está baixada: ${item.descricao || 'Sem descrição'}.`);
          }
          if (!dataOriginal || String(dataOriginal).slice(0, 10) >= inicio) {
            divergencias.push(`${tipo} transportada fora da regra de mês anterior: ${item.descricao || 'Sem descrição'}.`);
          }
          if (item.transportado !== true) {
            divergencias.push(`${tipo} antiga sem marcação de transportada: ${item.descricao || 'Sem descrição'}.`);
          }
        });

        hasDuplicadosPorId(lista).forEach(item => {
          divergencias.push(`${tipo} transportada duplicada: ${item.descricao || item.id}.`);
        });
      };

      validarLista(receitasTransportadas, 'Receita');
      validarLista(despesasTransportadas, 'Despesa');
      validarLista(cartoesTransportados, 'Fatura de cartão');

      if (Math.abs(totalReceitasTransportadas - Number(resumo.totalTransportadoReceber || 0)) > 0.01) {
        divergencias.push(`Total transportado a receber ${fmtMoney(resumo.totalTransportadoReceber)} diferente da soma ${fmtMoney(totalReceitasTransportadas)}.`);
      }

      if (Math.abs(totalDespesasTransportadas + totalCartoesTransportados - Number(resumo.totalTransportadoPagar || 0)) > 0.01) {
        divergencias.push(`Total transportado a pagar ${fmtMoney(resumo.totalTransportadoPagar)} diferente da soma ${fmtMoney(totalDespesasTransportadas + totalCartoesTransportados)}.`);
      }

      const { data: faturas, error: errFaturas } = await window.ArolixRuntime.selectAll(supabase
        .from('cartao_faturas')
        .select('id,cartao_id,mes,ano,status,pago,valor_total,cartoes_credito(nome)')
        .eq('user_id', STATE.user.id));

      if (errFaturas) throw errFaturas;

      const faturasAnteriores = (faturas || []).filter(fatura => isFaturaAnteriorPeriodo(fatura, inicio));

      faturasAnteriores.forEach(fatura => {
        const nome = fatura.cartoes_credito?.nome || 'Cartão';
        const label = `${nome} ${String(fatura.mes).padStart(2, '0')}/${fatura.ano}`;

        if (fatura.pago === true && cartoesTransportados.some(item => item.cartao_fatura_id === fatura.id)) {
          divergencias.push(`${label}: fatura paga apareceu como transportada.`);
        }

        if (fatura.status === 'paga' && fatura.pago !== true) {
          divergencias.push(`${label}: status está paga, mas o campo pago não está sincronizado.`);
        }
      });

      return {
        receitas: receitasTransportadas.length,
        despesas: despesasTransportadas.length,
        cartoes: cartoesTransportados.length,
        totalReceber: totalReceitasTransportadas,
        totalPagar: roundCurrency(totalDespesasTransportadas + totalCartoesTransportados),
        faturasAnteriores: faturasAnteriores.length,
        divergencias,
        alertas,
        ok: divergencias.length === 0 && alertas.length === 0
      };
    } catch (e) {
      console.warn('fetchAuditoriaTransportadasPeriodo', e);
      return { receitas: 0, despesas: 0, cartoes: 0, divergencias: [], alertas: [], erro: true, ok: false };
    }
  }

  function gerarAuditoriaResumo(resumo, auditoriaContas, auditoriaCartoes, auditoriaCategorias, auditoriaTransportadas) {
    const investimentoLiquido = Number(resumo.investimentosPeriodo?.netInvestido || 0);
    const saldoPendenciasCalculado = Number(resumo.totalAReceber || 0) - Number(resumo.totalAPagar || 0);
    const sum = (lista) => (lista || []).reduce((total, item) => total + Number(item.valor || 0), 0);

    const checks = [
      auditCheck({
        label: 'A receber',
        esperado: resumo.totalAReceber,
        calculado: sum(resumo.pendentesReceita),
        formula: 'Receitas pendentes do período + transportadas',
        detalhes: [
          `Pendentes: ${resumo.pendentesReceita?.length || 0}`,
          `Transportadas: ${resumo.receitasTransportadas?.length || 0}`
        ]
      }),
      auditCheck({
        label: 'Realizado',
        esperado: resumo.saldoRealizado,
        calculado: Number(resumo.totalRecebido || 0) - Number(resumo.totalPago || 0),
        formula: 'Recebido - Pago',
        detalhes: [
          `Recebido: ${fmtMoney(resumo.totalRecebido)}`,
          `Pago: ${fmtMoney(resumo.totalPago)}`
        ]
      }),
      auditCheck({
        label: 'A pagar',
        esperado: resumo.totalAPagar,
        calculado: Number(resumo.totalDespesasPendentes || 0) + Number(resumo.totalCartoesAbertos || 0) + Number(resumo.totalCartoesTransportados || 0),
        formula: 'Despesas abertas + faturas abertas + transportadas',
        detalhes: [
          `Despesas abertas: ${fmtMoney(resumo.totalDespesasPendentes)}`,
          `Faturas abertas: ${fmtMoney(resumo.totalCartoesAbertos)}`,
          `Transportadas: ${fmtMoney(resumo.totalCartoesTransportados)}`
        ]
      }),
      auditCheck({
        label: 'Saldo previsto',
        esperado: resumo.saldoPrevisto,
        calculado: saldoPendenciasCalculado,
        formula: 'A receber - A pagar',
        detalhes: [
          `A receber: ${fmtMoney(resumo.totalAReceber)}`,
          `A pagar: ${fmtMoney(resumo.totalAPagar)}`,
          `Realizado fica separado: ${fmtMoney(resumo.saldoRealizado)}`,
          `Investimento líquido fica separado: ${fmtMoney(investimentoLiquido)}`
        ]
      })
    ];

    return {
      checks,
      contas: auditoriaContas || { contas: [], divergencias: [] },
      cartoes: auditoriaCartoes || { divergencias: [], alertas: [], erro: true, ok: false },
      categorias: auditoriaCategorias || { divergencias: [], alertas: [], erro: true, ok: false },
      transportadas: auditoriaTransportadas || { divergencias: [], alertas: [], erro: true, ok: false },
      ok: checks.every(item => item.ok) &&
        !(auditoriaContas?.divergencias || []).length &&
        !Number(auditoriaContas?.movimentosSemContaValida || 0) &&
        Boolean(auditoriaCartoes?.ok) &&
        Boolean(auditoriaCategorias?.ok) &&
        Boolean(auditoriaTransportadas?.ok)
    };
  }

  async function sincronizarSaldosContasAuditadas(divergencias) {
    const contasParaCorrigir = (divergencias || []).filter(conta => conta.id && !conta.ok);
    if (!contasParaCorrigir.length) {
      alert('Nenhuma divergência de saldo para corrigir.');
      return;
    }

    const mensagem = [
      `Sincronizar ${contasParaCorrigir.length} saldo(s) de conta pelo extrato?`,
      '',
      'Isso atualiza apenas o saldo atual salvo da conta.',
      'Não altera saldo inicial, lançamentos, movimentações, cartão ou investimentos.'
    ].join('\n');

    if (!confirm(mensagem)) return;

    try {
      await Promise.all(contasParaCorrigir.map(conta =>
        supabase
          .from('contas_bancarias')
          .update({ saldo_atual: roundCurrency(conta.saldoCalculado) })
          .eq('id', conta.id)
          .eq('user_id', STATE.user.id)
      ));

      await ContasService.load();
      UI.renderContasCards();
      await atualizarDashboardPorMes();
      await App.renderExtrato();
      alert('Saldos sincronizados pelo extrato.');
    } catch (e) {
      console.error('sincronizarSaldosContasAuditadas', e);
      alert('Não foi possível sincronizar os saldos agora.');
    }
  }



/* ============================ UI FUNCTIONS ============================ */
const UI = {

  attachHandlers() {

  // ================================// MENU SUPERIOR// ================================
  $all(IDS.menuBtns).forEach(b => {
    b.addEventListener('click', () => {
      const t = b.dataset.target;
      if (t) App.showScreen(t);
    });
  });

  document.querySelectorAll("[data-dashboard-tab]").forEach(btn => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.dashboardTab;
      document.querySelectorAll("[data-dashboard-tab]").forEach(item => item.classList.remove("active"));
      document.querySelectorAll("[data-dashboard-panel]").forEach(panel => panel.classList.add("hidden"));
      btn.classList.add("active");
      document.querySelector(`[data-dashboard-panel="${tab}"]`)?.classList.remove("hidden");
      setTimeout(() => {
        Object.values(STATE.charts || {}).forEach(chart => {
          try { chart?.resize?.(); } catch (e) {}
        });
      }, 80);
    });
  });

  document.querySelectorAll("[data-dashboard-detail]").forEach(btn => {
    btn.addEventListener("click", () => openDashboardDetail(btn.dataset.dashboardDetail));
  });

  document.querySelectorAll("[data-dashboard-detail-close]").forEach(btn => {
    btn.addEventListener("click", closeDashboardDetail);
  });

  document.getElementById("dashboard-detail-modal")?.addEventListener("click", event => {
    if (event.target?.id === "dashboard-detail-modal") closeDashboardDetail();
  });

  document.addEventListener("keydown", event => {
    if (event.key === "Escape") closeDashboardDetail();
  });

  // ================================// LANÇAMENTOS — MENU LATERAL// ================================
  document.querySelectorAll("[data-lanc-tab]").forEach(btn => {
    btn.addEventListener("click", () => {

      document
        .querySelectorAll("[data-lanc-tab]")
        .forEach(b => b.classList.remove("active"));

      btn.classList.add("active");

      FILTRO_LANCAMENTOS = btn.dataset.lancTab;

      App.refreshLancamentos();
    });
  });

    // ===================== MODAL CONTA =====================

    populateBankSelect();
    document.getElementById("modal-conta-banco")?.addEventListener("change", applyBankNameSuggestion);

    const btnSave = document.getElementById("btn-salvar-conta");

   document.addEventListener("click", function (e) {

  if (e.target.closest("#btn-open-modal-conta")) {

    e.stopPropagation();

    const modal = document.getElementById("modal-conta");

    // 🔓 MODO CRIAÇÃO — libera todos os campos
    populateBankSelect("");
    document.getElementById("modal-conta-banco").disabled = false;
    document.getElementById("modal-conta-banco").value = "";
    document.getElementById("modal-conta-nome").value = "";
    document.getElementById("modal-conta-agencia").value = "";
    document.getElementById("modal-conta-numero").value = "";
    document.getElementById("modal-conta-gerente").value = "";
    document.getElementById("modal-conta-contato").value = "";
    document.getElementById("modal-conta-saldo").value = "";
    document.getElementById("modal-conta-data").value = isoToday();
    delete document.getElementById("modal-conta-nome").dataset.bankSuggestion;
    document.getElementById("modal-conta-nome").disabled = false;
    document.getElementById("modal-conta-agencia").disabled = false;
    document.getElementById("modal-conta-numero").disabled = false;
    document.getElementById("modal-conta-gerente").disabled = false;
    document.getElementById("modal-conta-contato").disabled = false;
    document.getElementById("modal-conta-saldo").disabled = false;
    document.getElementById("modal-conta-data").disabled = false;

    // remove modo edição
    delete document.getElementById("btn-salvar-conta").dataset.editId;

    document.querySelector("#modal-conta h3").textContent = "Cadastrar conta";

    modal.classList.remove("hidden");
    modal.style.display = "flex";
    modal.style.zIndex = "999999";
  }

});


  document.addEventListener("click", function (e) {

  if (e.target.closest("#btn-cancelar-conta")) {
    const modal = document.getElementById("modal-conta");
    if (modal) {
      modal.classList.add("hidden");
      modal.style.removeProperty("display"); // 🔥 remove display inline
    }
  }
});

   if (btnSave) {
  btnSave.addEventListener("click", async function () {
    if (IS_CREATING_CONTA) return;
    IS_CREATING_CONTA = true;
    btnSave.disabled = true;
    let accountSaved = false;
    try {
    const editId = btnSave.dataset.editId;
     // Bloqueio central de acesso financeiro.
if (!hasFinancialAccess()) {
  window.goToUpgrade("Seu período gratuito terminou. Assine o plano Pro para continuar usando o Arolix.");
  return;
}
    const bankCode = document.getElementById("modal-conta-banco")?.value || "";

    const conta = {
      nome: buildContaNomeWithBank(document.getElementById("modal-conta-nome").value, bankCode),
      agencia: document.getElementById("modal-conta-agencia").value,
      numero_conta: document.getElementById("modal-conta-numero").value,
      gerente: document.getElementById("modal-conta-gerente").value,
      contato: document.getElementById("modal-conta-contato").value,
      saldo_inicial: Number(document.getElementById("modal-conta-saldo").value || 0),
      data_saldo: document.getElementById("modal-conta-data").value
    };

    if (!conta.nome || (!editId && !conta.data_saldo) || !Number.isFinite(conta.saldo_inicial)) {
      alert("Informe o nome, o saldo e a data da conta.");
      return;
    }

    if (editId) {

     const { error: updateError } = await supabase
  .from("contas_bancarias")
  .update({
    nome: conta.nome,
    agencia: conta.agencia,
    numero_conta: conta.numero_conta,
    gerente: conta.gerente,
    contato: conta.contato
  })
  .eq("id", editId)
  .eq("user_id", STATE.user.id);
      if (updateError) throw updateError;

      accountSaved = true;
      await ContasService.recalc(editId);

      delete btnSave.dataset.editId;

    } else {

      // 🔥 MODO CRIAÇÃO
      await ContasService.create(conta);
      accountSaved = true;
    }

    document.getElementById("modal-conta").classList.add("hidden");

    await App.reloadAll();
    } catch (error) {
      alert(accountSaved ? 'Conta salva. Reabra a página para atualizar os saldos.' : friendlySaveError(error, 'Não foi possível salvar a conta.'));
    } finally {
      IS_CREATING_CONTA = false;
      btnSave.disabled = false;
    }
  });
}

      // logout
      const btnLogout = $(IDS.logoutBtn);
      if (btnLogout) btnLogout.addEventListener('click', async () => {
        await supabase.auth.signOut();
        window.location.href = 'login.html';
      });

      // tabs conts
      $all(IDS.tabBtns).forEach(b => {
        b.addEventListener('click', () => {
          $all(IDS.tabBtns).forEach(x => x.classList.remove('active'));
          b.classList.add('active');
          const tab = b.dataset.tab;
          ['tab-cadastro','tab-extrato'].forEach(id=>{ const el = document.getElementById(id); if(el) el.classList.add('hidden'); });
          const show = document.getElementById('tab-' + tab);
          if (show) show.classList.remove('hidden');
          if (tab === 'extrato') App.renderExtrato();
        });
      });

      // periodo lanc change
      const pL = $(IDS.periodoLanc);
      if (pL) pL.addEventListener('change', () => {
        const custom = pL.value === 'personalizado';
        $(IDS.dataInicioLanc).classList.toggle('hidden', !custom);
        $(IDS.dataFimLanc).classList.toggle('hidden', !custom);
        App.refreshLancamentos();
      });

      const contaLanc = $(IDS.selectContas);
      if (contaLanc) contaLanc.addEventListener('change', () => {
        App.refreshLancamentos();
      });

     
      // open modal add lanc
      const openBtn = $(IDS.btnOpenAdd);
      if (openBtn) openBtn.addEventListener('click', UI.openAddModal);

      // modal close / cancel
      const modalClose = $(IDS.modalClose);
      if (modalClose) modalClose.addEventListener('click', UI.closeAddModal);
      const modalCancel = $(IDS.modalCancel);
      if (modalCancel) modalCancel.addEventListener('click', UI.closeAddModal);

      // modal save
      const modalSave = $(IDS.modalSave);
      if (modalSave) modalSave.addEventListener('click', UI.handleSaveModal);

      // filtrar extrato
      const btnFE = $(IDS.btnFiltrarExtrato);
      if (btnFE) btnFE.addEventListener('click', (e) => { e.preventDefault(); App.renderExtrato(); });

      const btnAddCat = $(IDS.btnAddCategoria);
      if (btnAddCat) btnAddCat.addEventListener('click', async () => {
        const nome = $(IDS.categoriaNome).value?.trim();
        if (!nome) return alert('Informe o nome da categoria.');
        await CategoriasService.add(nome);
        $(IDS.categoriaNome).value = '';
        await App.reloadAll();
      });
     // 🔥 BLOQUEIO DO CARTÃO
const btnCartao = document.getElementById("btn-cartao");

if (btnCartao) {
  btnCartao.addEventListener("click", () => {

    if (!hasFinancialAccess()) {
      window.goToUpgrade("Seu período gratuito terminou. Assine o plano Pro para continuar usando o Arolix.");
      return;
    }

    window.location.href = "cartao.html";
  });
}
},
  
   populateSelects() {
  const selFilter = $(IDS.selectContas);
  const selModalConta = $(IDS.modalConta);
  const selModalCat = $(IDS.modalCategoria);
  const selExtr = $(IDS.selectExtrato);
  const selLista = $(IDS.selectContasLista);
  const previousSelections = new Map([selFilter, selModalConta, selModalCat, selExtr, selLista]
    .filter(Boolean).map(select => [select, select.value]));

  // Limpar selects
  [selFilter, selModalConta, selModalCat, selExtr, selLista].forEach(el => {
    if (el) el.innerHTML = '';
  });

  const addAllOpt = el => {
    if (!el) return;
    el.appendChild(new Option('Todas as Contas', 'all'));
  };

  // ✔ Só Filtros recebem "Todas as Contas"
  addAllOpt(selFilter);
  addAllOpt(selLista);

  // ✔ Modal NÃO recebe "Todas as Contas", apenas contas reais
  if (selModalConta) {
    selModalConta.innerHTML = '';
    (STATE.contas || []).forEach(c => {
      selModalConta.appendChild(new Option(contaLabel(c), c.id));
    });
  }

  // ✔ Popular contas nos filtros normalmente
  (STATE.contas || []).forEach(c => {
   const label = contaLabel(c);
    if (selFilter) selFilter.appendChild(new Option(label, c.id));
    if (selExtr) {
      const opt = new Option(label, c.id);
      opt.dataset.nome = c.nome || "";
      opt.dataset.banco = getBankFromConta(c).name || "";
      opt.dataset.agencia = c.agencia || "";
      opt.dataset.conta = c.numero_conta || "";
      opt.dataset.tipoConta = c.tipo_conta || "";
      opt.dataset.saldoInicial = fmtMoney(c.saldo_inicial || 0);
      opt.dataset.dataSaldo = c.data_saldo || "";
      opt.dataset.saldoAtual = fmtMoney(c.saldo_calculado ?? c.saldo_atual ?? c.saldo_inicial ?? 0);
      selExtr.appendChild(opt);
    }
    if (selLista) selLista.appendChild(new Option(label, c.id));
  });

  // ✔ Categorias no modal
  if (selModalCat) {
    selModalCat.innerHTML = '';
    selModalCat.appendChild(new Option('Sem categoria', ''));
    (STATE.categorias || []).forEach(cat => {
      selModalCat.appendChild(new Option(cat.nome, cat.id));
    });
  }

  // Defaults
  if (selFilter && (!selFilter.value || selFilter.value.trim() === ''))
    selFilter.value = 'all';

  if (selExtr && (!selExtr.value || selExtr.value.trim() === ''))
    selExtr.value = 'all';

  for (const [select, value] of previousSelections) {
    if (Array.from(select.options).some(option => option.value === value)) select.value = value;
  }
  renderExtratoContaPicker();
  renderLancamentoContaPicker();
},
    renderCategorias() {
      const container = $(IDS.listaCategorias);
      if (!container) return;
      container.innerHTML = '';

      const categorias = [...(STATE.categorias || [])].sort((a, b) =>
        String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR', { sensitivity: 'base' })
      );

      const totalEl = document.getElementById('categorias-total');
      if (totalEl) {
        totalEl.textContent = `${categorias.length} cadastrada${categorias.length === 1 ? '' : 's'}`;
      }

      if (!categorias.length) {
        const empty = document.createElement('div');
        empty.className = 'category-empty';
        empty.innerHTML = `
          <strong>Nenhuma categoria cadastrada</strong>
          <span>Crie a primeira categoria para classificar seus lançamentos.</span>
        `;
        container.appendChild(empty);
        return;
      }

      categorias.forEach(cat => {
        const card = document.createElement('article');
        card.className = 'category-card';

        const avatar = document.createElement('span');
        avatar.className = 'category-avatar';
        avatar.textContent = String(cat.nome || '?').trim().slice(0, 1).toUpperCase() || '?';

        const info = document.createElement('div');
        info.className = 'category-info';
        const title = document.createElement('strong');
        title.textContent = cat.nome;
        const meta = document.createElement('small');
        meta.textContent = 'Categoria personalizada';
        info.append(title, meta);

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'category-delete-btn';
        btn.textContent = 'Excluir';
        btn.addEventListener('click', async () => {
          if (!confirm('Deseja excluir esta categoria?')) return;
          await supabase
            .from('categorias')
            .delete()
            .eq('id', cat.id)
            .eq('user_id', STATE.user.id);
          // remove referencia em receitas/despesas
          await supabase
            .from('receitas')
            .update({ categoria_id: null })
            .eq('categoria_id', cat.id)
            .eq('user_id', STATE.user.id);
          await supabase
            .from('despesas')
            .update({ categoria_id: null })
            .eq('categoria_id', cat.id)
            .eq('user_id', STATE.user.id);
          await App.reloadAll();
        });
        card.append(avatar, info, btn);
        container.appendChild(card);
      });
    },
   
renderContasCards() {
  const container = document.getElementById("lista-contas");
  if (!container) return;

  container.innerHTML = "";

  if (!STATE.contas || STATE.contas.length === 0) {
    container.innerHTML = "<p>Nenhuma conta cadastrada.</p>";
    return;
  }

  STATE.contas.forEach(conta => {
    const div = document.createElement("div");
    div.className = "conta-card";

    const info = document.createElement("div");
    info.className = "conta-info";

    const bank = getBankFromConta(conta);
    const header = document.createElement("div");
    header.className = "conta-card-head";
    header.appendChild(createBankLogo(bank));

    const titleBlock = document.createElement("div");
    titleBlock.className = "conta-title-block";
    const title = document.createElement("div");
    title.className = "conta-title-line";
    title.appendChild(createTextElement("strong", conta.nome));
    if (conta.tipo_conta === "investimento") {
      title.appendChild(createTextElement("span", "Investimento", "conta-tipo-badge"));
      div.classList.add("conta-card-investimento");
    }
    titleBlock.appendChild(title);
    titleBlock.appendChild(createTextElement("small", bank.name, "conta-bank-name"));
    header.appendChild(titleBlock);

    const balance = document.createElement("div");
    balance.className = "conta-balance";
    balance.appendChild(createTextElement("small", "Saldo atual"));
    balance.appendChild(createTextElement("strong", fmtMoney(conta.saldo_calculado ?? conta.saldo_atual ?? conta.saldo_inicial)));
    header.appendChild(balance);
    info.appendChild(header);

    const meta = document.createElement("div");
    meta.className = "conta-meta-grid";
    [
      ["Agência", conta.agencia || "-"],
      ["Conta", conta.numero_conta || "-"],
      ["Gerente", conta.gerente || "-"],
      ["Contato", conta.contato || "-"]
    ].forEach(([label, value]) => {
      const pill = document.createElement("span");
      pill.className = "conta-meta-pill";
      pill.appendChild(createTextElement("small", label));
      pill.appendChild(createTextElement("strong", value));
      meta.appendChild(pill);
    });
    info.appendChild(meta);

    const actions = document.createElement("div");
    actions.className = "conta-actions";
    const editButton = createTextElement("button", "Editar", "btn-secondary btn-edit-conta");
    editButton.type = "button";
    actions.appendChild(editButton);
    info.appendChild(actions);
    div.appendChild(info);

    // 🔥 ATIVA O BOTÃO EDITAR
    editButton.addEventListener("click", () => {
      abrirModalEditarConta(conta);
    });

    container.appendChild(div);
  });
},

    // renders the lists of receipts and expenses in the lanc screen
    renderLancamentos({ receitas, despesas, totais }) {
      const ulR = $(IDS.listReceitas);
      const ulD = $(IDS.listDespesas);
      const ulP = document.getElementById("list-pendencias");
      const usaAgendaPendencias = FILTRO_LANCAMENTOS === "pendencias" || FILTRO_LANCAMENTOS === "transportadas";
      if (ulR) ulR.innerHTML = '';
      if (ulD) ulD.innerHTML = '';
      if (ulP) ulP.innerHTML = '';

      let totalR = 0, totalD = 0;

      (receitas || []).forEach(r => {
        totalR += Number(r.valor || 0);
        if (ulR && !usaAgendaPendencias) ulR.appendChild(UI._createLancItem(r, 'receita'));
      });

      (despesas || []).forEach(d => {
        totalD += Number(d.valor || 0);
        if (ulD && !usaAgendaPendencias) ulD.appendChild(UI._createLancItem(d, 'despesa'));
      });

      if (ulP && usaAgendaPendencias) {
        const pendencias = [
          ...(receitas || []).map(item => ({ ...item, __tipo_lancamento: "receita" })),
          ...(despesas || []).map(item => ({ ...item, __tipo_lancamento: "despesa" }))
        ].sort((a, b) => new Date(a.data_baixa || a.data) - new Date(b.data_baixa || b.data));

        pendencias.forEach(item => {
          ulP.appendChild(UI._createLancItem(item, item.__tipo_lancamento));
        });
        if (pendencias.length === 0) {
          const mensagem = FILTRO_LANCAMENTOS === "transportadas"
            ? 'Nenhuma pendência transportada para este período.'
            : 'Nenhuma pendência neste período.';
          ulP.appendChild(UI._createEmptyLancItem(mensagem));
        }
      }

      if (ulR && !usaAgendaPendencias && (!receitas || receitas.length === 0)) {
        ulR.appendChild(UI._createEmptyLancItem('Nenhuma receita neste filtro.'));
      }

      if (ulD && !usaAgendaPendencias && (!despesas || despesas.length === 0)) {
        ulD.appendChild(UI._createEmptyLancItem('Nenhuma despesa neste filtro.'));
      }

      if (totais) {
        totalR = Number(totais.receitas || 0);
        totalD = Number(totais.despesas || 0);
      }

      const tr = $(IDS.totalReceitas); const td = $(IDS.totalDespesas);
      if (tr) tr.textContent = fmtMoney(totalR);
      if (td) td.textContent = fmtMoney(totalD);

      safeText($(IDS.saldoAtual), fmtMoney(totalR - totalD));
    },

   _createEmptyLancItem(text) {
    const li = document.createElement("li");
    li.className = "lanc-empty";
    li.textContent = text;
    return li;
   },

   _createLancItem(item, tipo) {
  const li = document.createElement("li");
  li.className = `lanc-item lanc-${tipo}`;

  // =========================// TEXTO DO LANÇAMENTO// =========================
      
 const left = document.createElement("div");
 left.className = "lanc-item-main";

if (item.provisorio_cartao) {
  li.classList.add("lanc-provisorio-cartao");
  if (item.transportado) li.classList.add("lanc-transportado");
  li.title = item.transportado
    ? "Fatura não paga em mês anterior e transportada para este período."
    : "Previsão da fatura aberta. O lançamento real será criado quando a fatura for fechada.";

  left.appendChild(createTextElement("span", fmtDateBR(item.data), "lanc-date"));

  const body = document.createElement("div");
  body.className = "lanc-body";
  body.appendChild(createTextElement("strong", item.descricao, "lanc-title"));
  body.appendChild(createTextElement("small", `${item.movimentos || 0} movimento(s) do cartão`, "lanc-subtitle"));
  left.appendChild(body);

  const valueEl = createTextElement("strong", fmtMoney(item.valor), "lanc-value lanc-value-card");

  const badge = document.createElement("span");
  badge.className = "lanc-badge-provisorio";
  badge.textContent = item.transportado ? "Transportada" : "Fatura aberta";

  const right = document.createElement("div");
  right.className = "lanc-provisorio-info";
  right.appendChild(badge);

  li.append(left, valueEl, right);
  return li;
}

const dataReferencia = item.data_baixa || item.data;
const statusLabel = item.baixado
  ? (tipo === "receita" ? "Recebido" : "Pago")
  : (tipo === "receita" ? "A receber" : "A pagar");
const statusClass = item.baixado ? "lanc-status-done" : "lanc-status-open";
const valueClass = tipo === "receita" ? "lanc-value-income" : "lanc-value-expense";
const ajuste = item.ajuste_baixa
  ? `Ajuste na baixa ${item.ajuste_baixa > 0 ? "+" : ""}${fmtMoney(item.ajuste_baixa)}`
  : "";

left.appendChild(createTextElement("span", fmtDateBR(dataReferencia), "lanc-date"));

const body = document.createElement("div");
body.className = "lanc-body";
body.appendChild(createTextElement("strong", item.descricao, "lanc-title"));

const meta = document.createElement("div");
meta.className = "lanc-meta";
meta.appendChild(createTextElement("span", getCategoriaNome(item.categoria_id), "lanc-chip"));
const contaNome = getContaNome(item.conta_id);
if (contaNome) meta.appendChild(createTextElement("span", contaNome, "lanc-chip lanc-chip-muted"));
meta.appendChild(createTextElement("span", statusLabel, `lanc-chip ${statusClass}`));
if (item.transportado) {
  meta.appendChild(createTextElement(
    "span",
    `Transportado desde ${fmtDateBR(item.data_original || item.data)}`,
    "lanc-chip lanc-chip-transportado"
  ));
}
if (ajuste) meta.appendChild(createTextElement("span", ajuste, "lanc-chip lanc-chip-adjust"));
body.appendChild(meta);
left.appendChild(body);

const valueEl = createTextElement("strong", fmtMoney(item.valor), `lanc-value ${valueClass}`);
const bloqueiaEdicaoCartao = isFaturaCartaoLancamento(item);
      
// ================================// TRANSFERÊNCIA — AÇÃO ESPECIAL// ================================
if (item.transferencia_id) {

  const right = document.createElement("div");
  right.className = "lanc-actions";

  const btnExcluir = document.createElement("button");
  btnExcluir.textContent = "Excluir transferência";
  btnExcluir.classList.add("btn-danger");

  btnExcluir.addEventListener("click", () => {
    excluirTransferencia(item.transferencia_id);
  });

  li.append(left, valueEl);
  right.appendChild(btnExcluir);
  li.appendChild(right);

  // 🔴 IMPORTANTE: NÃO executa Editar / Baixar
  return li;
}

  // ========================= // AÇÕES (SEM EXCLUIR)// =========================
  const right = document.createElement("div");
  right.className = "lanc-actions";

  // ✏️ EDITAR
  if (!bloqueiaEdicaoCartao) {
    const btnEdit = document.createElement("button");
    btnEdit.textContent = "Editar";
    btnEdit.classList.add("edit");
    btnEdit.addEventListener("click", () => {
      UI.openModalEdit(item, tipo);
    });
    right.appendChild(btnEdit);
  } else {
    meta.appendChild(createTextElement("span", "Editar no cartão", "lanc-chip lanc-chip-card-lock"));
  }

  // =========================// BAIXAR / CANCELAR BAIXA// =========================
  if (!item.baixado) {
    const btnBaixar = document.createElement("button");
    btnBaixar.textContent = "Baixar";
    btnBaixar.classList.add("download");
    btnBaixar.addEventListener("click", () => {
      UI.abrirModalBaixa(tipo, item);
    });
    right.appendChild(btnBaixar);
  } else {
    const comprovantes = getComprovantesItem(item);
    const btnComprovante = createTextElement("button",
      comprovantes.length ? `Comprovantes (${comprovantes.length})` : "Anexar PDF", "receipt");
    btnComprovante.type = "button";
    btnComprovante.addEventListener("click", () => openComprovantesEditor(item, tipo));
    right.appendChild(btnComprovante);

    const btnCancelar = document.createElement("button");
    btnCancelar.textContent = "Cancelar Baixa";
    btnCancelar.addEventListener("click", async () => {
      if (!confirm(comprovantes.length ? "Cancelar esta baixa e remover os PDFs anexados a ela? Baixe uma cópia antes, se precisar guardá-los." : "Cancelar baixa?")) return;
      if (btnCancelar.disabled) return;
      btnCancelar.disabled = true;
      let persisted = false;
      try {
        await window.ArolixPaymentActions.change(supabase,{tipo,item,action:'cancelar'});
        persisted = true;
        await removeComprovantes(comprovantes.map(arquivo => arquivo.path));
        await ContasService.load();
        await App.refreshLancamentos();
        await App.renderExtrato();
      } catch (error) {
        console.error('Cancelar baixa',error);
        alert(persisted ? 'Baixa cancelada. Reabra a pagina para atualizar a tela; nao repita a operacao.' : friendlySaveError(error));
      } finally { btnCancelar.disabled = false; }
    });
    right.appendChild(btnCancelar);
  }

  li.append(left, valueEl, right);
  return li;
},
    // open add modal (clean)
   openAddModal() {
  configurarEditorPagamento(null);
  document.getElementById("editar-comprovantes-box")?.classList.add("hidden");
  const modal = $(IDS.modalAdd);
  if (!modal) return;
  modal.querySelector("h3").textContent = "Adicionar lançamento";

  // clear fields
  $(IDS.modalTipo).value = 'despesa';
  $(IDS.modalValor).value = '';
  $(IDS.modalDesc).value = '';
  $(IDS.modalData).value = isoToday();
  $(IDS.modalRecorrencia).value = 'none';
  $(IDS.modalParcelas).value = 1;

  // remove edit metadata
  const saveBtn = $(IDS.modalSave);
  if (saveBtn) {
    delete saveBtn.dataset.edit;
    delete saveBtn.dataset.editId;
    delete saveBtn.dataset.editTipo;
    delete saveBtn.dataset.baixado;
    delete saveBtn.dataset.baixaParcial;
    delete saveBtn.dataset.editScope;
    delete saveBtn.dataset.recorrenciaId;
    delete saveBtn.dataset.dataBase;
    saveBtn.textContent = 'Salvar';
  }

  // 🔴 AQUI — ESCONDER BOTÃO EXCLUIR AO CRIAR
  const btnExcluir = document.getElementById("btn-excluir-lancamento");
  if (btnExcluir) btnExcluir.classList.add("hidden");

  // ensure selects are populated
  UI.populateSelects();

  modal.classList.remove('hidden');
  modal.setAttribute('aria-hidden','false');
},

abrirModalEscopo(item, tipo) {
  const modal = document.getElementById("modal-escopo-recorrencia");
  if (!modal) {
    alert("Modal de escopo não encontrado no HTML");
    return;
  }

  modal.classList.remove("hidden");

  const btnCancelar = document.getElementById("btn-cancelar-escopo");
  const btnConfirmar = document.getElementById("btn-confirmar-escopo");

  btnCancelar.onclick = () => {
    modal.classList.add("hidden");
  };

  btnConfirmar.onclick = () => {
    const escopo =
      document.querySelector('input[name="escopo-rec"]:checked')?.value || "one";

    modal.classList.add("hidden");

    // salvar escolha no botão Salvar
    const saveBtn = document.getElementById(IDS.modalSave);
    saveBtn.dataset.editScope = escopo;
    saveBtn.dataset.recorrenciaId = item.recorrencia_id;
    saveBtn.dataset.dataBase = item.data;

    // abrir modal normal (SEM escopo)
    UI.openModalEditSemEscopo(item, tipo);
  };
},
abrirModalExcluirRecorrencia(item, tipo) {
  const modal = document.getElementById("modal-excluir-recorrencia");
  if (!modal) return;

  modal.classList.remove("hidden");

  // resetar seleção
  const radios = modal.querySelectorAll('input[name="escopo-del"]');
  radios.forEach(r => r.checked = r.value === 'one');

  const btnCancelar = document.getElementById("btn-cancelar-del");
  const btnConfirmar = document.getElementById("btn-confirmar-del");

  btnCancelar.onclick = () => modal.classList.add("hidden");

  btnConfirmar.onclick = async () => {

    if (item.baixado) {
      alert('Este lançamento já foi baixado e não pode ser excluído.');
      return;
    }

    const escopo =
      document.querySelector('input[name="escopo-del"]:checked')?.value || "one";

    modal.classList.add("hidden");

    const tabela = tipo === "receita" ? "receitas" : "despesas";

    if (escopo === "one") {
      await LancService.delete(tipo, item.id);
    } 
    else if (escopo === "next") {
      await supabase
        .from(tabela)
        .delete()
        .eq("recorrencia_id", item.recorrencia_id)
        .eq("user_id", STATE.user.id)
        .gte("data", item.data);
    } 
    else if (escopo === "all") {
      await supabase
        .from(tabela)
        .delete()
        .eq("recorrencia_id", item.recorrencia_id)
        .eq("user_id", STATE.user.id);
    }

    await App.refreshLancamentos();
  };
},

  // open modal to edit (CORRIGIDO)
openModalEdit(item, tipo) {
  if (item.baixa_parcial && !item.baixa_parcial_lancamento_id) {
    alert('Nao foi possivel identificar com seguranca o lancamento original deste pagamento parcial. Nenhum valor foi alterado.');
    return;
  }
  if (item.recorrencia_id && !item.baixado) {
    UI.abrirModalEscopo(item, tipo);
    return;
  }

  UI.openModalEditSemEscopo(item, tipo);
},

openModalEditSemEscopo(item, tipo) {
  const modal = $(IDS.modalAdd);
  if (!modal) return;
  modal.querySelector("h3").textContent = "Editar lançamento";
  configurarEditorPagamento(item);

  const anexosBox = document.getElementById("editar-comprovantes-box");
  if (anexosBox) {
    anexosBox.classList.toggle("hidden", !item.baixado);
    document.getElementById("editar-comprovantes").onclick = () => openComprovantesEditor(item, tipo);
  }

  // =========================// PREENCHER CAMPOS// =========================
  $(IDS.modalTipo).value = tipo;

  $(IDS.modalDesc).value =
    item.baixa_parcial ? (item.descricao_original || (item.descricao || '').split(' (Baixa parcial,')[0]) :
      item.baixado ? (item.descricao || '') : (item.descricao || '').replace(/\s*\(\d+\/\d+\)$/, '');

  $(IDS.modalValor).value = item.valor || '';
  $(IDS.modalData).value = (item.baixado ? item.data_baixa : item.data) || isoToday();

  UI.populateSelects();

  if (item.conta_id) $(IDS.modalConta).value = item.conta_id;
  renderLancamentoContaPicker();
  $(IDS.modalCategoria).value = item.categoria_id || '';

  // ========================= // BOTÃO SALVAR (EDIÇÃO)// =========================
  const saveBtn = $(IDS.modalSave);
  saveBtn.dataset.edit = 'true';
  saveBtn.dataset.editId = item.id;
  saveBtn.dataset.editTipo = tipo;
  saveBtn.dataset.baixado = item.baixado === true ? 'true' : 'false';
  saveBtn.dataset.baixaParcial = item.baixa_parcial === true ? 'true' : 'false';
  saveBtn.textContent = 'Salvar alteração';

  // =========================// BOTÃO EXCLUIR // =========================
  const btnExcluir = document.getElementById("btn-excluir-lancamento");

  if (btnExcluir) {
    btnExcluir.classList.toggle("hidden", item.baixado === true);

    btnExcluir.onclick = async () => {

      // 🔒 não permite excluir se já baixado
      if (item.baixado) {
        alert("Este lançamento já foi baixado e não pode ser excluído.");
        return;
      }

      // 🔁 recorrente → escolher escopo
      if (item.recorrencia_id) {
        UI.abrirModalExcluirRecorrencia(item, tipo);
        return;
      }

      // ❌ simples
      if (!confirm("Deseja excluir este lançamento?")) return;

      try {
        await LancService.delete(tipo, item.id);
        UI.closeAddModal();
        await App.refreshLancamentos();
        await App.renderExtrato();
      } catch (e) {
        console.error("Erro ao excluir lançamento", e);
        alert("Erro ao excluir lançamento.");
      }
    };
  }

  // =========================// ABRIR MODAL// =========================
   
  modal.classList.remove('hidden');
  modal.setAttribute('aria-hidden', 'false');
},

    closeAddModal() {
      configurarEditorPagamento(null);
      const modal = $(IDS.modalAdd); if (!modal) return;
      modal.classList.add('hidden'); modal.setAttribute('aria-hidden','true');
      const saveBtn = $(IDS.modalSave); if (saveBtn) {
        delete saveBtn.dataset.edit;
        delete saveBtn.dataset.editId;
        delete saveBtn.dataset.editTipo;
        delete saveBtn.dataset.baixado;
        delete saveBtn.dataset.baixaParcial;
        delete saveBtn.dataset.editScope;
        delete saveBtn.dataset.recorrenciaId;
        delete saveBtn.dataset.dataBase;
        saveBtn.textContent = 'Salvar';
      }
    },
     abrirModalBaixa(tipo, lancamento) {
  BAIXA_ATUAL = { tipo, lancamento };
  resetComprovanteInput();

  document.getElementById("data-baixa").value =
    lancamento.data || window.ArolixRuntime.localISODate(new Date());

  document.getElementById("juros-baixa").value = "";
  document.getElementById("desconto-baixa").value = "";
  const valorPagoInput = document.getElementById("valor-pago-baixa");
  if (valorPagoInput) {
    valorPagoInput.value = Number(lancamento.valor || 0).toFixed(2);
    valorPagoInput.dataset.valorFinalAnterior = Number(lancamento.valor || 0).toFixed(2);
  }

 document.getElementById("valor-original-baixa").textContent =
  Number(lancamento.valor).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL"
  });
 atualizarValorFinalBaixa();

  const selectConta = document.getElementById("conta-baixa-select");
  const listaContaBaixa = document.getElementById("conta-baixa-list");
selectConta.innerHTML = "";
if (listaContaBaixa) listaContaBaixa.innerHTML = "";

  const contasPagamento = getContasPagamento();

// popular contas
contasPagamento.forEach(c => {
  selectConta.appendChild(new Option(contaLabel(c), c.id));
});

// ✅ selecionar automaticamente a conta do lançamento
if (lancamento.conta_id && contasPagamento.some(c => c.id === lancamento.conta_id)) {
  selectConta.value = lancamento.conta_id;
} else if (contasPagamento.length > 0) {
  selectConta.value = contasPagamento[0].id;
}

if (listaContaBaixa) {
  renderContaLogoSelect({
    selectId: "conta-baixa-select",
    containerId: "conta-baixa-list",
    contas: contasPagamento,
    emptyText: "Nenhuma conta de pagamento cadastrada."
  });
}

  const modal = document.getElementById("modal-baixa");
if (!modal) {
  alert("Modal de baixa não encontrado no HTML.");
  return;
}

modal.classList.remove("hidden");
modal.style.display = "flex";
modal.style.position = "fixed";
modal.style.inset = "0";
modal.style.zIndex = "1200";
modal.setAttribute("aria-hidden", "false");

},
     async handleSaveModal() {

  // 🔒 trava contra clique duplo
  if (IS_SAVING_LANCAMENTO) return;
  IS_SAVING_LANCAMENTO = true;

  const saveBtn = document.getElementById(IDS.modalSave); 
  const modalLoading = document.getElementById("modal-loading");

  try {
    // 🔒 UI bloqueada + loading
    if (saveBtn) saveBtn.disabled = true;
    if (modalLoading) modalLoading.classList.remove("hidden");

    const tipo = $(IDS.modalTipo).value;
    const descricao = $(IDS.modalDesc).value.trim();
    const valor = Number($(IDS.modalValor).value || 0);
     // Bloqueio central de acesso financeiro.
if (!hasFinancialAccess()) {
  window.goToUpgrade("Seu período gratuito terminou. Assine o plano Pro para continuar usando o Arolix.");
  return;
}
    const data = $(IDS.modalData).value || isoToday();
    const conta_id = $(IDS.modalConta).value || null;
    const categoria_id = $(IDS.modalCategoria).value || null;
    const recorrencia = $(IDS.modalRecorrencia).value;
    const parcelas = Number($(IDS.modalParcelas).value || 1);

    if (!descricao || !valor || !data) {
      alert('Preencha descrição, valor e data.');
      return;
    }
    if (saveBtn?.dataset.edit === 'true' && saveBtn.dataset.baixado === 'true') {
      if (valor <= 0) { alert('Informe um valor positivo.'); return; }
      await window.ArolixPaymentActions.change(supabase,{
        tipo:saveBtn.dataset.editTipo,
        item:{id:saveBtn.dataset.editId,baixa_parcial:saveBtn.dataset.baixaParcial === 'true'},
        action:'editar',patch:{descricao,valor,data,conta_id,categoria_id}
      });
      UI.closeAddModal();
      try { await ContasService.load(); await App.refreshLancamentos(); await App.renderExtrato(); }
      catch (error) { console.error(error); alert('Pagamento atualizado. Reabra a pagina para atualizar os saldos; nao repita a alteracao.'); }
      return;
    }

     // ========================= // UX — aviso se lançamento já foi baixado // =========================
     
let avisoBaixado = false;

if (saveBtn && saveBtn.dataset.edit === 'true' && saveBtn.dataset.editId) {
  const tabelaLanc = tipo === 'receita' ? 'receitas' : 'despesas';

  const { data: lancCheck } = await supabase
    .from(tabelaLanc)
    .select('baixado')
    .eq('id', saveBtn.dataset.editId)
    .eq('user_id', STATE.user.id)
    .maybeSingle();

  avisoBaixado = lancCheck?.baixado === true;
}
// 🔔 UX — mostrar / esconder aviso visual no modal
const avisoBox = document.getElementById("aviso-baixado");

if (avisoBox) {
  if (avisoBaixado) {
    avisoBox.classList.remove("hidden");
  } else {
    avisoBox.classList.add("hidden");
  }
}
   
// ========================= // EDIÇÃO DE LANÇAMENTO // =========================
if (saveBtn && saveBtn.dataset.edit === 'true' && saveBtn.dataset.editId) {

  const editId = saveBtn.dataset.editId;
  const escopo = saveBtn.dataset.editScope || 'one';
  const recorrenciaId = saveBtn.dataset.recorrenciaId;
  const dataBase = saveBtn.dataset.dataBase;

  const tabelaLanc = tipo === "receita" ? "receitas" : "despesas";

  const patchBase = {
    descricao,
    valor,
    conta_id: conta_id || null,
    categoria_id: categoria_id || null
  };

  // 1️⃣ Atualiza lançamento(s)
  if (escopo === 'one' || !recorrenciaId) {
    const { data: updatedLanc, error: errUpdateLanc } = await supabase
      .from(tabelaLanc)
      .update({ ...patchBase, data })
      .eq('id', editId)
      .eq('user_id', STATE.user.id)
      .select('id, baixado')
      .maybeSingle();

    if (errUpdateLanc) throw errUpdateLanc;
    if (!updatedLanc) {
      alert('Não encontrei o lançamento original para salvar a categoria.');
      return;
    }

  } else if (escopo === 'next') {
    const { error: errUpdateLanc } = await supabase
      .from(tabelaLanc)
      .update(patchBase)
      .eq('recorrencia_id', recorrenciaId)
      .eq('user_id', STATE.user.id)
      .gte('data', dataBase);
    if (errUpdateLanc) throw errUpdateLanc;

  } else if (escopo === 'all') {
    const { error: errUpdateLanc } = await supabase
      .from(tabelaLanc)
      .update(patchBase)
      .eq('recorrencia_id', recorrenciaId)
      .eq('user_id', STATE.user.id);
    if (errUpdateLanc) throw errUpdateLanc;
  }

  // ==================================================// 🔄 SINCRONIZA EXTRATO (SOMENTE SE FOR "ONE")// ==================================================
  if (escopo === 'one') {

    const { data: lancAtual } = await supabase
      .from(tabelaLanc)
      .select('baixado')
      .eq('id', editId)
      .eq('user_id', STATE.user.id)
      .maybeSingle();

    if (lancAtual?.baixado === true) {
      const { data: mov } = await supabase
        .from('movimentacoes')
        .select('*')
        .eq('lancamento_id', editId)
        .eq('user_id', STATE.user.id)
        .maybeSingle();

     if (mov) {
  const { error: errUpdateMov } = await supabase
    .from('movimentacoes')
    .update({
      descricao,
      valor,
      data,
      conta_id: conta_id || null   // 🔥 ESSA LINHA RESOLVE
    })
    .eq('id', mov.id)
    .eq('user_id', STATE.user.id);
  if (errUpdateMov) throw errUpdateMov;
}
    }
  }

  UI.closeAddModal();
  await App.refreshLancamentos();
  await App.renderExtrato();
  return;
}

    // ========================= // RECORRÊNCIA// =========================
     
    if (recorrencia !== 'none' && parcelas > 1) {

      const recorrenciaId =uid();
      const base = new Date (data + 'T00:00:00');

      for (let i = 1; i <= parcelas; i++) {
        const dt = new Date(base);

        if (i > 1) {
          if (recorrencia === 'monthly') dt.setTime(new Date(window.ArolixRuntime.addMonthsClamped(data, i - 1) + 'T00:00:00').getTime());
          else if (recorrencia === 'weekly') dt.setDate(dt.getDate() + 7 * (i - 1));
          else if (recorrencia === 'fortnight') dt.setDate(dt.getDate() + 15 * (i - 1));
          else if (recorrencia === 'annual') dt.setTime(new Date(window.ArolixRuntime.addMonthsClamped(data, 12 * (i - 1)) + 'T00:00:00').getTime());
        }

        const dISO = window.ArolixRuntime.localISODate(dt);

        await LancService.insert({
          tipo,
          descricao: `${descricao} (${i}/${parcelas})`,
          valor: Number(valor),
          data: dISO,
          conta_id: conta_id || null,
          categoria_id: categoria_id || null,
          recorrencia_id: recorrenciaId
        });
      }

      UI.closeAddModal();
      await App.refreshLancamentos();
      return;
    }

    // ========================= // LANÇAMENTO SIMPLES // =========================
     
    await LancService.insert({
      tipo,
      descricao,
      valor,
      data,
      conta_id: conta_id || null,
      categoria_id: categoria_id || null
    });

    UI.closeAddModal();
    await App.refreshLancamentos();

  } catch (e) {
    console.error('handleSaveModal', e);
    alert(friendlySaveError(e));

  } finally {
    // 🔓 sempre libera (mesmo com erro ou return)
    IS_SAVING_LANCAMENTO = false;
    if (saveBtn) saveBtn.disabled = false;
    if (modalLoading) modalLoading.classList.add("hidden");
   const avisoBox = document.getElementById("aviso-baixado");
if (avisoBox) avisoBox.classList.add("hidden");

  }
},
  };
function abrirModalEditarConta(conta) {

  const modal = document.getElementById("modal-conta");

  // Preenche campos
  const bank = getBankFromConta(conta);
  populateBankSelect(bank.code && bank.code !== 'investimento' ? bank.code : '');
  document.getElementById("modal-conta-banco").disabled = false;
  document.getElementById("modal-conta-nome").value = conta.nome || "";
  document.getElementById("modal-conta-agencia").value = conta.agencia || "";
  document.getElementById("modal-conta-numero").value = conta.numero_conta || "";
  document.getElementById("modal-conta-gerente").value = conta.gerente || "";
  document.getElementById("modal-conta-contato").value = conta.contato || "";
  document.getElementById("modal-conta-saldo").value = conta.saldo_inicial || 0;
  document.getElementById("modal-conta-data").value = conta.data_saldo || "";

  // saldo inicial é a base histórica da conta e não deve ser alterado na edição comum
  document.getElementById("modal-conta-saldo").disabled = true;
  document.getElementById("modal-conta-data").disabled = true;

  // 🔓 Libera os demais campos
  document.getElementById("modal-conta-nome").disabled = false;
  document.getElementById("modal-conta-agencia").disabled = false;
  document.getElementById("modal-conta-numero").disabled = false;
  document.getElementById("modal-conta-gerente").disabled = false;
  document.getElementById("modal-conta-contato").disabled = false;

  const btnSalvar = document.getElementById("btn-salvar-conta");
  btnSalvar.dataset.editId = conta.id;

  document.querySelector("#modal-conta h3").textContent = "Editar conta";

  modal.classList.remove("hidden");
}

  /* ============================ CHARTS ============================ */
   
  const DASH_COLORS = [
    '#7a4dff',
    '#22c55e',
    '#f97316',
    '#06b6d4',
    '#ec4899',
    '#f59e0b',
    '#14b8a6',
    '#6366f1',
    '#ef4444',
    '#84cc16'
  ];

  function categoriaNome(categoriaId) {
    return STATE.categorias.find(c => c.id === categoriaId)?.nome || 'Sem categoria';
  }

  function agruparPorCategoria(lista, fallback = 'Sem categoria') {
    const gruposDetalhados = agruparItensPorCategoria(lista, fallback);
    return Object.fromEntries(Object.entries(gruposDetalhados).map(([nome, grupo]) => [nome, grupo.total]));
  }

  function agruparItensPorCategoria(lista, fallback = 'Sem categoria') {
    const grupos = Object.create(null);
    (lista || []).forEach(item => {
      const nome = item.categoria_nome || categoriaNome(item.categoria_id) || fallback;
      if (!grupos[nome]) {
        grupos[nome] = { total: 0, items: [] };
      }
      grupos[nome].total = roundCurrency(grupos[nome].total + Number(item.valor || 0));
      grupos[nome].items.push(item);
    });
    return grupos;
  }

  function isDespesaTecnicaCartao(item) {
    return Boolean(item?.cartao_fatura_id || item?.provisorio_cartao || item?.cartao_pagamento_parcial);
  }

  function isCompraCartaoGerencial(item) {
    const valor = Number(item?.valor || 0);
    const tipo = String(item?.tipo || '').toLowerCase();
    const descricao = String(item?.descricao || '').toLowerCase();

    if (valor <= 0) return false;
    if (tipo === 'pagamento') return false;
    if (descricao.includes('pagamento parcial da fatura')) return false;
    if (descricao.startsWith('antecipação') || descricao.startsWith('antecipacao')) return false;

    return true;
  }

  async function fetchComprasCartaoPorCategoria(inicio, fim) {
    try {
      const { data, error } = await window.ArolixRuntime.selectAll(supabase
        .from('cartao_lancamentos')
        .select('id, descricao, valor, data_fatura, categoria_id, tipo, cartao_id')
        .eq('user_id', STATE.user.id)
        .gte('data_fatura', inicio)
        .lte('data_fatura', fim)
        .order('data_fatura', { ascending: true }));

      if (error) throw error;

      return (data || [])
        .filter(isCompraCartaoGerencial)
        .map(item => ({
          id: `cartao-categoria-${item.id}`,
          descricao: item.descricao || 'Compra no cartão',
          valor: Number(item.valor || 0),
          data: item.data_fatura,
          categoria_id: item.categoria_id || null,
          origem_categoria: 'cartao_lancamento',
          cartao_id: item.cartao_id
        }));
    } catch (e) {
      console.error('fetchComprasCartaoPorCategoria', e);
      return [];
    }
  }

  function prepararSerieGrafico(grupos) {
    const normalizar = ([label, grupo]) => {
      if (grupo && typeof grupo === 'object') {
        return {
          label,
          value: Number(grupo.total || grupo.valor || 0),
          items: grupo.items || []
        };
      }
      return {
        label,
        value: Number(grupo || 0),
        items: []
      };
    };

    const itens = Object.entries(grupos || {})
      .map(normalizar)
      .filter(item => Math.abs(Number(item.value || 0)) > 0.009)
      .sort((a, b) => Number(b.value) - Number(a.value));

    if (itens.length === 0) {
      return {
        labels: ['Sem dados'],
        values: [1],
        colors: ['#e5e7eb'],
        itemsByLabel: {},
        vazio: true
      };
    }

    return {
      labels: itens.map(item => item.label),
      values: itens.map(item => Number(Number(item.value || 0).toFixed(2))),
      colors: itens.map((_, i) => DASH_COLORS[i % DASH_COLORS.length]),
      itemsByLabel: Object.fromEntries(itens.map(item => [item.label, item.items])),
      vazio: false
    };
  }



  function renderCategoryChart(chartKey, canvasId, serie, options = {}) {
    const canvas = document.getElementById(canvasId);
    if (!canvas || !window.Chart) return;

    try { if (STATE.charts[chartKey]) STATE.charts[chartKey].destroy(); } catch (e) {}

    const labels = serie.vazio ? ['Sem dados'] : serie.labels;
    const values = serie.vazio ? [0] : serie.values;
    const colors = serie.vazio ? ['#e5e7eb'] : serie.colors;
    const maxValue = Math.max(...values.map(value => Math.abs(Number(value || 0))), 1);
    const chartHeight = Math.max(300, Math.min(620, labels.length * 46 + 76));
    const wrap = canvas.closest('.category-chart-wrap');
    if (wrap) wrap.style.height = `${chartHeight}px`;
    canvas.style.removeProperty('height');
    canvas.dataset.empty = serie.vazio ? 'true' : 'false';

    STATE.charts[chartKey] = new Chart(canvas, {
      type: 'bar',
      data: {
        labels,
        datasets: [{
          label: options.label || 'Categorias',
          data: values,
          backgroundColor: colors,
          borderRadius: 10,
          borderSkipped: false,
          maxBarThickness: 24
        }]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        onHover: (event, elements) => {
          canvas.style.cursor = !serie.vazio && elements.length ? 'pointer' : 'default';
        },
        onClick: (event, elements) => {
          if (serie.vazio || !elements.length || typeof options.onClick !== 'function') return;
          const index = elements[0].index;
          const categoria = labels[index];
          const items = serie.itemsByLabel?.[categoria] || [];
          if (!items.length) return;

          options.onClick({
            tipo: options.tipo || 'categoria',
            categoria,
            total: Number(values[index] || 0),
            items,
            color: colors[index] || '#7a4dff'
          });
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title: context => context[0]?.label || 'Categoria',
              label: context => serie.vazio ? 'Sem dados no período' : fmtMoney(Number(context.parsed.x || 0))
            }
          }
        },
        scales: {
          x: {
            beginAtZero: true,
            suggestedMax: maxValue * 1.08,
            ticks: {
              callback: value => fmtMoney(Number(value)).replace('R$', 'R$ ')
            },
            grid: { color: '#eef0f4' }
          },
          y: {
            ticks: {
              color: '#302650',
              font: { weight: 800 },
              callback: function(value) {
                const label = this.getLabelForValue(value);
                return label.length > 24 ? `${label.slice(0, 24)}...` : label;
              }
            },
            grid: { display: false }
          }
        }
      }
    });
  }

  async function carregarDadosDashboard(inicio, fim) {
    try {
      const [resumo, comprasCartaoCategorias, auditoriaContas, auditoriaCartoes] = await Promise.all([
        calcularResumoFinanceiroPeriodo({ conta_id: 'all', inicio, fim }),
        fetchComprasCartaoPorCategoria(inicio, fim),
        fetchAuditoriaSaldosContas(),
        fetchAuditoriaCartoesPeriodo(inicio, fim)
      ]);
      const despesasCategoriasGerenciais = [
        ...(resumo.despesasComPrevisao || []).filter(item => !isDespesaTecnicaCartao(item)),
        ...(comprasCartaoCategorias || [])
      ];
      const auditoriaCategorias = gerarAuditoriaCategorias({
        resumo,
        comprasCartaoCategorias,
        despesasCategoriasGerenciais
      });
      const auditoriaTransportadas = await fetchAuditoriaTransportadasPeriodo(resumo, inicio);
      const auditoria = gerarAuditoriaResumo(resumo, auditoriaContas, auditoriaCartoes, auditoriaCategorias, auditoriaTransportadas);

      return {
        inicio,
        fim,
        receitas: resumo.receitasPeriodo,
        despesas: resumo.despesasPeriodo,
        receitasBaixadas: resumo.receitasRecebidas,
        despesasBaixadas: resumo.despesasPagas,
        previsoesCartao: resumo.cartoesAbertos,
        cartoesTransportados: resumo.cartoesTransportados,
        despesasComPrevisao: resumo.despesasComPrevisao,
        pendentesReceita: resumo.pendentesReceita,
        pendentesDespesa: resumo.pendentesDespesa,
        receitasTransportadas: resumo.receitasTransportadas,
        despesasTransportadas: resumo.despesasTransportadas,
        comprasCartaoCategorias,
        despesasCategoriasGerenciais,
        totalReceitas: resumo.totalReceitas,
        totalDespesas: resumo.totalDespesas,
        totalRecebido: resumo.totalRecebido,
        totalPago: resumo.totalPago,
        totalAReceber: resumo.totalAReceber,
        totalAPagar: resumo.totalAPagar,
        saldoRealizado: resumo.saldoRealizado,
        saldoDisponivelRealizado: resumo.saldoDisponivelRealizado,
        investimentosPeriodo: resumo.investimentosPeriodo,
        saldoPrevisto: resumo.saldoPrevisto,
        totalTransportadoReceber: resumo.totalTransportadoReceber,
        totalTransportadoPagar: resumo.totalTransportadoPagar,
        auditoria
      };
    } catch (e) {
      console.error('carregarDadosDashboard', e);
      return {
        inicio,
        fim,
        receitas: [],
        despesas: [],
        previsoesCartao: [],
        cartoesTransportados: [],
        despesasComPrevisao: [],
        comprasCartaoCategorias: [],
        despesasCategoriasGerenciais: [],
        pendentesReceita: [],
        pendentesDespesa: [],
        receitasTransportadas: [],
        despesasTransportadas: [],
        totalReceitas: 0,
        totalDespesas: 0,
        totalRecebido: 0,
        totalPago: 0,
        totalAReceber: 0,
        totalAPagar: 0,
        saldoRealizado: 0,
        saldoDisponivelRealizado: 0,
        investimentosPeriodo: {
          aplicacoes: [],
          resgates: [],
          totalAplicado: 0,
          totalResgatado: 0,
          rendimentoBruto: 0,
          iof: 0,
          ir: 0,
          netInvestido: 0
        },
        saldoPrevisto: 0,
        totalTransportadoReceber: 0,
        totalTransportadoPagar: 0,
        auditoria: {
          checks: [],
          contas: { contas: [], divergencias: [], erro: true },
          cartoes: { divergencias: [], alertas: [], erro: true, ok: false },
          categorias: { divergencias: [], alertas: [], erro: true, ok: false },
          transportadas: { divergencias: [], alertas: [], erro: true, ok: false },
          ok: false
        }
      };
    }
  }

  function drawReceitasPorCategoria(dados) {
    try {
      const serie = prepararSerieGrafico(agruparItensPorCategoria(dados.receitas));
      renderCategoryChart('recCat', IDS.chartRecCat, serie, {
        tipo: 'receita',
        label: 'Receitas por categoria',
        onClick: openDashboardCategoryDetail
      });
    } catch (e) { console.error('drawReceitasPorCategoria', e); }
  }

  function drawDespesasPorCategoria(dados) {
    try {
      const baseCategorias = dados.despesasCategoriasGerenciais || dados.despesasComPrevisao;
      const serie = prepararSerieGrafico(agruparItensPorCategoria(baseCategorias));
      renderCategoryChart('desCat', IDS.chartDesCat, serie, {
        tipo: 'despesa',
        label: 'Despesas por categoria',
        onClick: openDashboardCategoryDetail
      });
    } catch (e) { console.error('drawDespesasPorCategoria', e); }
  }

  function montarRelatorioInconsistenciasAuditoria({ checks, contas, divergencias, contasComErro, cartoes, categorias, transportadas, movimentosSemContaValida }) {
    const itens = [];
    const pushItem = (origem, gravidade, mensagem, acao) => {
      itens.push({ origem, gravidade, mensagem, acao });
    };

    checks.filter(check => !check.ok).forEach(check => {
      pushItem(
        'Fórmulas',
        'critico',
        `${check.label}: sistema ${fmtMoney(check.esperado)}, recalculado ${fmtMoney(check.calculado)}.`,
        'Revisar os totais do período.'
      );
    });

    if (contasComErro) {
      pushItem('Contas', 'critico', 'Não foi possível conferir os saldos das contas.', 'Recarregar a página e tentar novamente.');
    }

    if (movimentosSemContaValida > 0) {
      pushItem('Contas', 'critico', `${movimentosSemContaValida} movimento(s) sem conta válida.`, 'Revisar movimentações sem conta vinculada.');
    }

    (divergencias || []).forEach(conta => {
      pushItem(
        'Contas',
        'revisar',
        `${conta.nome}: saldo salvo ${fmtMoney(conta.saldoSistema)}, extrato ${fmtMoney(conta.saldoCalculado)}.`,
        'Sincronizar saldo pelo extrato ou revisar movimentações.'
      );
    });

    (cartoes.divergencias || []).forEach(text => pushItem('Cartões', 'critico', text, 'Revisar fatura, pagamento parcial ou despesa vinculada.'));
    (cartoes.alertas || []).forEach(text => pushItem('Cartões', 'revisar', text, 'Completar vínculo, categoria ou conferência da fatura.'));
    (categorias.divergencias || []).forEach(text => pushItem('Categorias', 'critico', text, 'Revisar a base dos gráficos de categoria.'));
    (categorias.alertas || []).forEach(text => pushItem('Categorias', 'revisar', text, 'Classificar lançamentos ou compras sem categoria.'));
    (transportadas.divergencias || []).forEach(text => pushItem('Transportadas', 'critico', text, 'Revisar pendência transportada ou status de fatura.'));
    (transportadas.alertas || []).forEach(text => pushItem('Transportadas', 'revisar', text, 'Conferir item transportado antes do fechamento do mês.'));

    return itens;
  }

  function renderRelatorioInconsistenciasAuditoria(itens) {
    const card = document.createElement('div');
    const temProblemas = (itens || []).length > 0;
    card.className = `dashboard-audit-report ${temProblemas ? 'warn' : 'ok'}`;

    const header = document.createElement('div');
    header.className = 'dashboard-audit-report-header';
    header.appendChild(createTextElement('span', temProblemas ? 'Relatório de inconsistências' : 'Tudo certo', `dashboard-audit-status ${temProblemas ? 'warn' : 'ok'}`));
    header.appendChild(createTextElement('strong', temProblemas ? `${itens.length} ponto(s) para revisar` : 'Nenhuma inconsistência encontrada'));
    header.appendChild(createTextElement(
      'small',
      temProblemas
        ? 'Resumo prático do que precisa de atenção nos cálculos.'
        : 'Fórmulas, saldos, cartões, categorias e transportadas estão coerentes no período.'
    ));
    card.appendChild(header);

    if (temProblemas) {
      const lista = document.createElement('div');
      lista.className = 'dashboard-audit-report-list';
      itens.slice(0, 8).forEach(item => {
        const row = document.createElement('div');
        row.className = `dashboard-audit-report-item ${item.gravidade}`;
        row.appendChild(createTextElement('span', item.gravidade === 'critico' ? 'Crítico' : 'Revisar', 'dashboard-audit-report-severity'));

        const body = document.createElement('div');
        body.appendChild(createTextElement('strong', item.origem));
        body.appendChild(createTextElement('span', item.mensagem));
        if (item.acao) body.appendChild(createTextElement('small', item.acao));

        row.appendChild(body);
        lista.appendChild(row);
      });

      if (itens.length > 8) {
        lista.appendChild(createTextElement('small', `Mais ${itens.length - 8} ponto(s) aparecem nos cards detalhados abaixo.`, 'dashboard-audit-report-more'));
      }

      card.appendChild(lista);
    }

    return card;
  }

  function renderAuditoriaCalculos(auditoria) {
    const container = $(IDS.dashAudit);
    if (!container) return;

    const checks = auditoria?.checks || [];
    const contas = auditoria?.contas?.contas || [];
    const divergencias = auditoria?.contas?.divergencias || [];
    const contasComErro = Boolean(auditoria?.contas?.erro);
    const totalMovimentosAuditados = Number(auditoria?.contas?.movimentos || 0);
    const movimentosSemContaValida = Number(auditoria?.contas?.movimentosSemContaValida || 0);
    const cartoes = auditoria?.cartoes || { divergencias: [], alertas: [], ok: false };
    const cartoesComErro = Boolean(cartoes.erro);
    const divergenciasCartoes = cartoes.divergencias || [];
    const alertasCartoes = cartoes.alertas || [];
    const categorias = auditoria?.categorias || { divergencias: [], alertas: [], ok: false };
    const categoriasComErro = Boolean(categorias.erro);
    const divergenciasCategorias = categorias.divergencias || [];
    const alertasCategorias = categorias.alertas || [];
    const transportadas = auditoria?.transportadas || { divergencias: [], alertas: [], ok: false };
    const transportadasComErro = Boolean(transportadas.erro);
    const divergenciasTransportadas = transportadas.divergencias || [];
    const alertasTransportadas = transportadas.alertas || [];
    const ok = Boolean(auditoria?.ok);
    const relatorioInconsistencias = montarRelatorioInconsistenciasAuditoria({
      checks,
      contas,
      divergencias,
      contasComErro,
      cartoes,
      categorias,
      transportadas,
      movimentosSemContaValida
    });

    container.innerHTML = '';
    container.classList.toggle('dashboard-audit-ok', ok);
    container.classList.toggle('dashboard-audit-warn', !ok);
    container.classList.remove('dashboard-audit-collapsed');

    const header = document.createElement('div');
    header.className = 'dashboard-audit-header';
    header.setAttribute('role', 'button');
    header.setAttribute('tabindex', '0');

    const title = document.createElement('div');
    title.appendChild(createTextElement('span', ok ? 'Auditoria aprovada' : 'Auditoria com atenção', `dashboard-audit-status ${ok ? 'ok' : 'warn'}`));
    title.appendChild(createTextElement('strong', 'Auditoria dos cálculos'));
    title.appendChild(createTextElement('small', 'Conferência automática dos totais do período e saldos das contas.'));

    const resume = document.createElement('div');
    resume.className = 'dashboard-audit-resume';
    resume.appendChild(createTextElement('span', `${checks.filter(item => item.ok).length}/${checks.length} fórmulas ok`));
    resume.appendChild(createTextElement(
      'span',
      contasComErro
        ? 'Saldos das contas indisponíveis'
        : `${contas.length} contas conferidas${divergencias.length ? `, ${divergencias.length} divergência(s)` : ''}`
    ));
    resume.appendChild(createTextElement(
      'span',
      cartoesComErro
        ? 'Cartões indisponíveis'
        : `${Number(cartoes.faturas || 0)} fatura(s) conferida(s)${divergenciasCartoes.length || alertasCartoes.length ? `, ${divergenciasCartoes.length + alertasCartoes.length} alerta(s)` : ''}`
    ));
    resume.appendChild(createTextElement(
      'span',
      categoriasComErro
        ? 'Categorias indisponíveis'
        : `${Number(categorias.receitasCategorias || 0) + Number(categorias.despesasCategorias || 0)} categoria(s) auditada(s)${divergenciasCategorias.length || alertasCategorias.length ? `, ${divergenciasCategorias.length + alertasCategorias.length} alerta(s)` : ''}`
    ));
    resume.appendChild(createTextElement(
      'span',
      transportadasComErro
        ? 'Transportadas indisponíveis'
        : `${Number(transportadas.receitas || 0) + Number(transportadas.despesas || 0) + Number(transportadas.cartoes || 0)} transportada(s)${divergenciasTransportadas.length || alertasTransportadas.length ? `, ${divergenciasTransportadas.length + alertasTransportadas.length} alerta(s)` : ''}`
    ));
    const hint = createTextElement('span', 'Fechar detalhes', 'dashboard-audit-hint');
    resume.appendChild(hint);

    header.append(title, resume);
    container.appendChild(header);
    container.appendChild(renderRelatorioInconsistenciasAuditoria(relatorioInconsistencias));

    const grid = document.createElement('div');
    grid.className = 'dashboard-audit-grid';

    checks.forEach(check => {
      const card = document.createElement('div');
      card.className = `dashboard-audit-card ${check.ok ? 'ok' : 'warn'}`;
      card.appendChild(createTextElement('span', check.ok ? 'OK' : 'Revisar', 'dashboard-audit-pill'));
      card.appendChild(createTextElement('strong', check.label));
      card.appendChild(createTextElement('small', check.formula));

      const values = document.createElement('div');
      values.className = 'dashboard-audit-values';
      values.appendChild(createTextElement('span', `Sistema ${fmtMoney(check.esperado)}`));
      values.appendChild(createTextElement('span', `Recalculado ${fmtMoney(check.calculado)}`));
      if (!check.ok) values.appendChild(createTextElement('span', `Diferença ${fmtMoney(check.diferenca)}`, 'audit-diff'));
      card.appendChild(values);

      if (check.detalhes?.length) {
        const details = document.createElement('div');
        details.className = 'dashboard-audit-details';
        check.detalhes.forEach(text => details.appendChild(createTextElement('span', text)));
        card.appendChild(details);
      }

      grid.appendChild(card);
    });

    const contasCard = document.createElement('div');
    contasCard.className = `dashboard-audit-card ${divergencias.length || contasComErro ? 'warn' : 'ok'}`;
    contasCard.appendChild(createTextElement('span', divergencias.length || contasComErro ? 'Revisar' : 'OK', 'dashboard-audit-pill'));
    contasCard.appendChild(createTextElement('strong', 'Saldos das contas'));
    contasCard.appendChild(createTextElement('small', 'Saldo salvo comparado com movimentações do extrato.'));

    const contasResumo = document.createElement('div');
    contasResumo.className = 'dashboard-audit-values';
    contasResumo.appendChild(createTextElement('span', contasComErro ? 'Não foi possível conferir' : `${contas.length} conta(s) conferida(s)`));
    contasResumo.appendChild(createTextElement('span', `${totalMovimentosAuditados} movimento(s) auditado(s)`));
    contasResumo.appendChild(createTextElement('span', `${divergencias.length} divergência(s)`));
    if (movimentosSemContaValida > 0) {
      contasResumo.appendChild(createTextElement('span', `${movimentosSemContaValida} movimento(s) sem conta válida`, 'audit-diff'));
    }
    contasCard.appendChild(contasResumo);

    if (divergencias.length) {
      const details = document.createElement('div');
      details.className = 'dashboard-audit-details';
      divergencias.slice(0, 4).forEach(conta => {
        const origem = conta.semMovimentosComSaldo
          ? 'nenhum movimento encontrado para esta conta'
          : `${conta.movimentos} movimento(s) encontrado(s)`;
        details.appendChild(createTextElement(
          'span',
          `${conta.nome}: sistema ${fmtMoney(conta.saldoSistema)}, extrato ${fmtMoney(conta.saldoCalculado)}, diferença ${fmtMoney(conta.diferenca)} (${origem})`
        ));
      });
      if (divergencias.length > 4) {
        details.appendChild(createTextElement('span', `Mais ${divergencias.length - 4} conta(s) com diferença.`));
      }
      contasCard.appendChild(details);

      const actions = document.createElement('div');
      actions.className = 'dashboard-audit-actions';
      const syncButton = document.createElement('button');
      syncButton.type = 'button';
      syncButton.className = 'btn-secondary dashboard-audit-sync';
      syncButton.textContent = 'Sincronizar saldos pelo extrato';
      syncButton.addEventListener('click', () => sincronizarSaldosContasAuditadas(divergencias));
      actions.appendChild(syncButton);
      contasCard.appendChild(actions);
    }

    grid.appendChild(contasCard);

    const cartoesCard = document.createElement('div');
    const cartoesOk = !cartoesComErro && divergenciasCartoes.length === 0 && alertasCartoes.length === 0;
    cartoesCard.className = `dashboard-audit-card ${cartoesOk ? 'ok' : 'warn'}`;
    cartoesCard.appendChild(createTextElement('span', cartoesOk ? 'OK' : 'Revisar', 'dashboard-audit-pill'));
    cartoesCard.appendChild(createTextElement('strong', 'Cartões e faturas'));
    cartoesCard.appendChild(createTextElement('small', 'Conferência de faturas, compras e pagamentos parciais.'));

    const cartoesResumo = document.createElement('div');
    cartoesResumo.className = 'dashboard-audit-values';
    cartoesResumo.appendChild(createTextElement('span', cartoesComErro ? 'Não foi possível conferir' : `${Number(cartoes.faturas || 0)} fatura(s)`));
    cartoesResumo.appendChild(createTextElement('span', `${Number(cartoes.compras || 0)} compra(s)`));
    cartoesResumo.appendChild(createTextElement('span', `${Number(cartoes.pagamentosParciais || 0)} pagamento(s) parcial(is)`));
    if (divergenciasCartoes.length) {
      cartoesResumo.appendChild(createTextElement('span', `${divergenciasCartoes.length} divergência(s)`, 'audit-diff'));
    }
    cartoesCard.appendChild(cartoesResumo);

    if (divergenciasCartoes.length || alertasCartoes.length || cartoesComErro) {
      const details = document.createElement('div');
      details.className = 'dashboard-audit-details';
      if (cartoesComErro) {
        details.appendChild(createTextElement('span', 'Não foi possível carregar todos os dados dos cartões para auditoria.'));
      }
      const itensExibidos = [...divergenciasCartoes, ...alertasCartoes].slice(0, 4);
      itensExibidos.forEach(text => details.appendChild(createTextElement('span', text)));
      const restante = divergenciasCartoes.length + alertasCartoes.length - itensExibidos.length;
      if (restante > 0) {
        details.appendChild(createTextElement('span', `Mais ${restante} alerta(s) de cartão.`));
      }
      cartoesCard.appendChild(details);
    }

    grid.appendChild(cartoesCard);

    const categoriasCard = document.createElement('div');
    const categoriasOk = !categoriasComErro && divergenciasCategorias.length === 0 && alertasCategorias.length === 0;
    categoriasCard.className = `dashboard-audit-card ${categoriasOk ? 'ok' : 'warn'}`;
    categoriasCard.appendChild(createTextElement('span', categoriasOk ? 'OK' : 'Revisar', 'dashboard-audit-pill'));
    categoriasCard.appendChild(createTextElement('strong', 'Categorias'));
    categoriasCard.appendChild(createTextElement('small', 'Conferência da base dos gráficos e itens sem classificação.'));

    const categoriasResumo = document.createElement('div');
    categoriasResumo.className = 'dashboard-audit-values';
    categoriasResumo.appendChild(createTextElement('span', categoriasComErro ? 'Não foi possível conferir' : `${Number(categorias.receitasCategorias || 0)} categoria(s) de receita`));
    categoriasResumo.appendChild(createTextElement('span', `${Number(categorias.despesasCategorias || 0)} categoria(s) de despesa`));
    categoriasResumo.appendChild(createTextElement('span', `${Number(categorias.receitasSemCategoria || 0) + Number(categorias.despesasSemCategoria || 0) + Number(categorias.comprasCartaoSemCategoria || 0)} sem categoria`));
    if (divergenciasCategorias.length) {
      categoriasResumo.appendChild(createTextElement('span', `${divergenciasCategorias.length} divergência(s)`, 'audit-diff'));
    }
    categoriasCard.appendChild(categoriasResumo);

    if (divergenciasCategorias.length || alertasCategorias.length || categoriasComErro) {
      const details = document.createElement('div');
      details.className = 'dashboard-audit-details';
      if (categoriasComErro) {
        details.appendChild(createTextElement('span', 'Não foi possível carregar os dados de categorias para auditoria.'));
      }
      const itensExibidos = [...divergenciasCategorias, ...alertasCategorias].slice(0, 5);
      itensExibidos.forEach(text => details.appendChild(createTextElement('span', text)));
      const restante = divergenciasCategorias.length + alertasCategorias.length - itensExibidos.length;
      if (restante > 0) {
        details.appendChild(createTextElement('span', `Mais ${restante} alerta(s) de categoria.`));
      }
      categoriasCard.appendChild(details);
    }

    grid.appendChild(categoriasCard);

    const transportadasCard = document.createElement('div');
    const transportadasOk = !transportadasComErro && divergenciasTransportadas.length === 0 && alertasTransportadas.length === 0;
    transportadasCard.className = `dashboard-audit-card ${transportadasOk ? 'ok' : 'warn'}`;
    transportadasCard.appendChild(createTextElement('span', transportadasOk ? 'OK' : 'Revisar', 'dashboard-audit-pill'));
    transportadasCard.appendChild(createTextElement('strong', 'Transportadas'));
    transportadasCard.appendChild(createTextElement('small', 'Pendências de meses anteriores e faturas antigas.'));

    const transportadasResumo = document.createElement('div');
    transportadasResumo.className = 'dashboard-audit-values';
    transportadasResumo.appendChild(createTextElement('span', transportadasComErro ? 'Não foi possível conferir' : `${Number(transportadas.receitas || 0)} receita(s)`));
    transportadasResumo.appendChild(createTextElement('span', `${Number(transportadas.despesas || 0)} despesa(s)`));
    transportadasResumo.appendChild(createTextElement('span', `${Number(transportadas.cartoes || 0)} fatura(s)`));
    transportadasResumo.appendChild(createTextElement('span', `A receber ${fmtMoney(transportadas.totalReceber || 0)}`));
    transportadasResumo.appendChild(createTextElement('span', `A pagar ${fmtMoney(transportadas.totalPagar || 0)}`));
    if (divergenciasTransportadas.length) {
      transportadasResumo.appendChild(createTextElement('span', `${divergenciasTransportadas.length} divergência(s)`, 'audit-diff'));
    }
    transportadasCard.appendChild(transportadasResumo);

    if (divergenciasTransportadas.length || alertasTransportadas.length || transportadasComErro) {
      const details = document.createElement('div');
      details.className = 'dashboard-audit-details';
      if (transportadasComErro) {
        details.appendChild(createTextElement('span', 'Não foi possível carregar dados de transportadas para auditoria.'));
      }
      const itensExibidos = [...divergenciasTransportadas, ...alertasTransportadas].slice(0, 5);
      itensExibidos.forEach(text => details.appendChild(createTextElement('span', text)));
      const restante = divergenciasTransportadas.length + alertasTransportadas.length - itensExibidos.length;
      if (restante > 0) {
        details.appendChild(createTextElement('span', `Mais ${restante} alerta(s) de transportadas.`));
      }
      transportadasCard.appendChild(details);
    }

    grid.appendChild(transportadasCard);
    container.appendChild(grid);

    const toggleAudit = () => {
      container.classList.toggle('dashboard-audit-collapsed');
      hint.textContent = container.classList.contains('dashboard-audit-collapsed')
        ? (ok ? 'Ver detalhes' : 'Revisar detalhes')
        : 'Fechar detalhes';
    };
    header.addEventListener('click', toggleAudit);
    header.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggleAudit();
      }
    });
  }

  function getDashboardDetailModal() {
    return {
      modal: $('dashboard-detail-modal'),
      title: $('dashboard-detail-title'),
      subtitle: $('dashboard-detail-subtitle'),
      eyebrow: $('dashboard-detail-eyebrow'),
      content: $('dashboard-detail-content')
    };
  }

  function dashboardItemDate(item) {
    return item?.data_baixa || item?.data_resgate || item?.data_aplicacao || item?.data_competencia || item?.data || item?.data_fatura || item?.data_compra || item?.data_original || '';
  }

  function dashboardItemCategory(item, fallback = 'Sem categoria') {
    return item?.categoria_nome || categoriaNome(item?.categoria_id) || fallback;
  }

  function dashboardItemDescription(item) {
    return item?.descricao_baixa || item?.descricao || item?.nome || 'Sem descrição';
  }

  function detailGroup(title, items, options = {}) {
    const valueGetter = options.valueGetter || (item => Number(item?.valor || 0));
    const total = roundCurrency(options.total ?? (items || []).reduce((sum, item) => sum + valueGetter(item), 0));
    return {
      title,
      items: items || [],
      total,
      empty: options.empty || 'Nenhum item neste grupo.',
      meta: options.meta || (item => dashboardItemCategory(item)),
      valueGetter,
      tone: options.tone || '',
      limit: options.limit ?? 12
    };
  }

  function renderDashboardDetailSummary(items) {
    const summary = document.createElement('div');
    summary.className = 'dashboard-detail-summary';
    (items || []).forEach(item => {
      const box = document.createElement('div');
      const value = Number(item.value || 0);
      const tone = item.tone || (value < -0.009 ? 'negative' : value > 0.009 ? 'positive' : 'neutral');
      box.className = `dashboard-detail-summary-item ${tone}`;
      box.appendChild(createTextElement('span', item.label));
      box.appendChild(createTextElement('strong', item.valueText || fmtMoney(item.value)));
      if (item.help) {
        box.appendChild(createTextElement('small', item.help));
      }
      summary.appendChild(box);
    });
    return summary;
  }

  function renderDashboardDetailExplainer(detail) {
    const wrapper = document.createElement('section');
    wrapper.className = 'dashboard-detail-explainer';

    wrapper.appendChild(createTextElement('strong', 'Como ler este número'));
    wrapper.appendChild(createTextElement('p', detail.explanation || detail.subtitle || 'Este valor é formado pelos itens listados abaixo.'));

    if (detail.notes?.length) {
      const notes = document.createElement('div');
      notes.className = 'dashboard-detail-notes';
      detail.notes.forEach(note => notes.appendChild(createTextElement('span', note)));
      wrapper.appendChild(notes);
    }

    return wrapper;
  }

  function renderDashboardDetailFormula(detail) {
    const wrapper = document.createElement('section');
    wrapper.className = 'dashboard-detail-formula';
    wrapper.appendChild(createTextElement('strong', 'Fórmula'));
    wrapper.appendChild(createTextElement('span', detail.formula));

    if (detail.formulaParts?.length) {
      const parts = document.createElement('div');
      parts.className = 'dashboard-detail-formula-parts';
      detail.formulaParts.forEach(part => {
        const pill = document.createElement('span');
        pill.textContent = part;
        parts.appendChild(pill);
      });
      wrapper.appendChild(parts);
    }

    return wrapper;
  }

  function renderDashboardDetailGroup(group) {
    const wrapper = document.createElement('section');
    wrapper.className = `dashboard-detail-group ${group.tone || ''}`;

    const header = document.createElement('div');
    header.className = 'dashboard-detail-group-header';
    const title = document.createElement('div');
    title.appendChild(createTextElement('strong', group.title));
    title.appendChild(createTextElement('small', `${group.items.length} item(ns)`));
    header.appendChild(title);
    header.appendChild(createTextElement('span', fmtMoney(group.total)));
    wrapper.appendChild(header);

    const list = document.createElement('div');
    list.className = 'dashboard-detail-list';

    if (!group.items.length) {
      list.appendChild(createTextElement('div', group.empty, 'dashboard-detail-empty'));
      wrapper.appendChild(list);
      return wrapper;
    }

    const limit = Number(group.limit || 12);
    group.items.slice(0, limit).forEach(item => {
      const row = document.createElement('div');
      row.className = 'dashboard-detail-row';
      row.appendChild(createTextElement('span', fmtDateBR(dashboardItemDate(item)), 'dashboard-detail-date'));

      const desc = document.createElement('div');
      desc.className = 'dashboard-detail-desc';
      desc.appendChild(createTextElement('strong', dashboardItemDescription(item)));
      desc.appendChild(createTextElement('small', group.meta(item)));
      row.appendChild(desc);

      row.appendChild(createTextElement('strong', fmtMoney(group.valueGetter(item)), 'dashboard-detail-value'));
      list.appendChild(row);
    });

    if (group.items.length > limit) {
      list.appendChild(createTextElement('div', `Mais ${group.items.length - limit} item(ns) neste grupo.`, 'dashboard-detail-empty'));
    }

    wrapper.appendChild(list);
    return wrapper;
  }

  function buildDashboardDetail(type, dados) {
    const receitasPendentesMes = (dados.pendentesReceita || []).filter(item => !item.transportado);
    const despesasPendentesMes = (dados.pendentesDespesa || []).filter(item => !item.transportado);

    const configs = {
      receber: {
        eyebrow: 'A receber',
        title: fmtMoney(dados.totalAReceber),
        subtitle: 'Receitas pendentes do mês somadas às receitas transportadas de meses anteriores.',
        explanation: 'Mostra dinheiro que ainda deve entrar. Só entram receitas que ainda não foram baixadas; o que já foi recebido aparece em Realizado.',
        formula: 'A receber = receitas pendentes do período + receitas transportadas',
        formulaParts: ['Pendentes do mês', '+ Transportadas', '= Total a receber'],
        notes: [
          'Receitas já recebidas não ficam aqui.',
          'Valores de meses anteriores aparecem como transportadas.'
        ],
        summary: [
          { label: 'Pendentes do mês', value: receitasPendentesMes.reduce((s, item) => s + Number(item.valor || 0), 0), help: 'Receitas abertas no período.', tone: 'positive' },
          { label: 'Transportadas', value: dados.totalTransportadoReceber || 0, help: 'Receitas abertas de meses anteriores.', tone: 'positive' },
          { label: 'Total a receber', value: dados.totalAReceber || 0, help: 'Previsão de entrada ainda pendente.', tone: 'highlight' }
        ],
        groups: [
          detailGroup('Receitas pendentes do mês', receitasPendentesMes, { tone: 'positive' }),
          detailGroup('Receitas transportadas', dados.receitasTransportadas || [], { tone: 'positive' })
        ]
      },
      pagar: {
        eyebrow: 'A pagar',
        title: fmtMoney(dados.totalAPagar),
        subtitle: 'Despesas abertas, faturas abertas e pendências transportadas que ainda precisam ser pagas.',
        explanation: 'Mostra tudo que ainda pode sair do caixa. Inclui despesas abertas, faturas de cartão abertas e pendências antigas que foram transportadas.',
        formula: 'A pagar = despesas abertas + faturas abertas + faturas/despesas transportadas',
        formulaParts: ['Despesas abertas', '+ Faturas abertas', '+ Transportadas', '= Total a pagar'],
        notes: [
          'Despesas já pagas aparecem em Realizado.',
          'Faturas parcialmente pagas mostram somente o saldo restante.'
        ],
        summary: [
          { label: 'Despesas abertas', value: dados.totalDespesasPendentes || 0, help: 'Contas do período ainda não baixadas.', tone: 'negative' },
          { label: 'Faturas abertas', value: dados.totalCartoesAbertos || 0, help: 'Cartões ainda em aberto.', tone: 'negative' },
          { label: 'Transportadas', value: dados.totalTransportadoPagar || 0, help: 'Pendências antigas ainda abertas.', tone: 'negative' },
          { label: 'Total a pagar', value: dados.totalAPagar || 0, help: 'Saída prevista ainda pendente.', tone: 'highlight' }
        ],
        groups: [
          detailGroup('Despesas abertas', despesasPendentesMes, { tone: 'negative' }),
          detailGroup('Faturas abertas', dados.cartoesAbertos || [], { meta: item => `${item.movimentos || 0} movimento(s) do cartão`, tone: 'negative' }),
          detailGroup('Despesas transportadas', dados.despesasTransportadas || [], { tone: 'negative' }),
          detailGroup('Faturas transportadas', dados.cartoesTransportados || [], { meta: item => item.nome_cartao || 'Cartão de crédito', tone: 'negative' })
        ]
      },
      realizado: {
        eyebrow: 'Realizado',
        title: fmtMoney(dados.saldoRealizado),
        subtitle: 'Resultado do que de fato entrou e saiu no período, considerando baixas totais e parciais.',
        explanation: 'Mostra o que realmente aconteceu no caixa dentro do período: receitas recebidas menos despesas pagas.',
        formula: 'Realizado = recebido - pago',
        formulaParts: ['Recebido', '- Pago', '= Realizado'],
        notes: [
          'Não inclui contas que ainda estão em aberto.',
          'Baixas parciais entram somente pelo valor pago ou recebido.'
        ],
        summary: [
          { label: 'Recebido', value: dados.totalRecebido || 0, help: 'Dinheiro que entrou no período.', tone: 'positive' },
          { label: 'Pago', value: dados.totalPago || 0, help: 'Dinheiro que saiu no período.', tone: 'negative' },
          { label: 'Resultado', value: dados.saldoRealizado || 0, help: 'Recebido menos pago.', tone: 'highlight' }
        ],
        groups: [
          detailGroup('Receitas recebidas', dados.receitasBaixadas || [], { meta: item => item.baixa_parcial ? 'Baixa parcial recebida' : dashboardItemCategory(item), tone: 'positive' }),
          detailGroup('Despesas pagas', dados.despesasBaixadas || [], { meta: item => item.baixa_parcial ? 'Baixa parcial paga' : dashboardItemCategory(item), tone: 'negative' })
        ]
      },
      previsto: {
        eyebrow: 'Saldo previsto',
        title: fmtMoney(dados.saldoPrevisto),
        subtitle: 'Diferença entre o que ainda falta receber e o que ainda falta pagar no mês.',
        explanation: 'Mostra o saldo operacional previsto das pendências abertas. O que já entrou ou saiu fica separado em Realizado, para não misturar caixa realizado com contas ainda pendentes.',
        formula: 'Saldo previsto = a receber - a pagar',
        formulaParts: ['A receber', '- A pagar', '= Saldo previsto'],
        notes: [
          'Recebido e pago ficam no card Realizado.',
          'Investimentos ficam na aba Investimentos e não alteram este saldo operacional.'
        ],
        summary: [
          { label: 'A receber', value: dados.totalAReceber || 0, help: 'Entradas pendentes.', tone: 'positive' },
          { label: 'A pagar', value: -(dados.totalAPagar || 0), help: 'Saídas pendentes.', tone: 'negative' },
          { label: 'Saldo previsto', value: dados.saldoPrevisto || 0, help: 'A receber menos a pagar.', tone: 'highlight' }
        ],
        groups: [
          detailGroup('Receitas pendentes', dados.pendentesReceita || [], { tone: 'positive' }),
          detailGroup('Despesas pendentes', dados.pendentesDespesa || [], { tone: 'negative' }),
          detailGroup('Faturas abertas', dados.cartoesAbertos || [], { meta: item => `${item.movimentos || 0} movimento(s) do cartão`, tone: 'negative' })
        ]
      }
    };

    return configs[type] || null;
  }

  function categoriaItemMeta(tipo, item) {
    if (item?.origem_categoria === 'cartao_lancamento') return 'Compra no cartão';
    if (tipo === 'receita') return item?.baixado ? 'Receita recebida' : 'Receita aberta';
    if (item?.cartao_pagamento_parcial) return 'Pagamento parcial da fatura';
    if (item?.baixado) return 'Despesa paga';
    return 'Despesa aberta';
  }

  function openDashboardCategoryDetail(detail) {
    const modalParts = getDashboardDetailModal();
    if (!modalParts.modal || !modalParts.content) return;

    const tipo = detail?.tipo === 'receita' ? 'receita' : 'despesa';
    const items = [...(detail?.items || [])].sort((a, b) => {
      const dataA = dashboardItemDate(a) || '';
      const dataB = dashboardItemDate(b) || '';
      return dataA.localeCompare(dataB);
    });
    const total = roundCurrency(detail?.total ?? items.reduce((sum, item) => sum + Number(item.valor || 0), 0));
    const maiorItem = items.reduce((maior, item) => {
      const valor = Number(item.valor || 0);
      return valor > Number(maior?.valor || 0) ? item : maior;
    }, null);
    const tone = tipo === 'receita' ? 'positive' : 'negative';
    const tituloGrupo = tipo === 'receita' ? 'Receitas da categoria' : 'Lançamentos da categoria';

    safeText(modalParts.eyebrow, tipo === 'receita' ? 'Categoria de receita' : 'Categoria de despesa');
    safeText(modalParts.title, detail?.categoria || 'Categoria');
    safeText(modalParts.subtitle, `${fmtMoney(total)} em ${items.length} item(ns) no período.`);

    modalParts.content.innerHTML = '';
    modalParts.content.appendChild(renderDashboardDetailSummary([
      { label: 'Total da categoria', value: total, tone: 'highlight' },
      { label: 'Itens encontrados', value: items.length, valueText: String(items.length), help: 'Quantidade de lançamentos no período.', tone: 'neutral' },
      {
        label: 'Maior lançamento',
        value: Number(maiorItem?.valor || 0),
        help: maiorItem ? dashboardItemDescription(maiorItem) : 'Nenhum item encontrado.',
        tone
      }
    ]));
    modalParts.content.appendChild(renderDashboardDetailGroup(detailGroup(tituloGrupo, items, {
      total,
      tone,
      empty: 'Nenhum lançamento encontrado para esta categoria.',
      meta: item => categoriaItemMeta(tipo, item),
      limit: Infinity
    })));

    modalParts.modal.classList.add('dashboard-detail-category');
    modalParts.modal.classList.remove('hidden');
    modalParts.modal.setAttribute('aria-hidden', 'false');
  }

  function openDashboardDetail(type) {
    const dados = STATE.dashboardDados;
    const modalParts = getDashboardDetailModal();
    if (!dados || !modalParts.modal || !modalParts.content) return;

    const detail = buildDashboardDetail(type, dados);
    if (!detail) return;

    modalParts.modal.classList.remove('dashboard-detail-category');
    safeText(modalParts.eyebrow, detail.eyebrow);
    safeText(modalParts.title, detail.title);
    safeText(modalParts.subtitle, detail.subtitle);
    modalParts.content.innerHTML = '';
    modalParts.content.appendChild(renderDashboardDetailSummary(detail.summary));
    modalParts.content.appendChild(renderDashboardDetailExplainer(detail));
    modalParts.content.appendChild(renderDashboardDetailFormula(detail));
    detail.groups.forEach(group => modalParts.content.appendChild(renderDashboardDetailGroup(group)));

    modalParts.modal.classList.remove('hidden');
    modalParts.modal.setAttribute('aria-hidden', 'false');
  }

  function closeDashboardDetail() {
    const modal = $('dashboard-detail-modal');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.setAttribute('aria-hidden', 'true');
  }

  function drawResumo(dados) {
    try {
      safeText($(IDS.dashPeriod), `${fmtDateBR(dados.inicio)} a ${fmtDateBR(dados.fim)}`);
      safeText($(IDS.dashReceber), fmtMoney(dados.totalAReceber));
      safeText($(IDS.dashPagar), fmtMoney(dados.totalAPagar));
      safeText($(IDS.dashSaldoAtual), fmtMoney(dados.saldoRealizado));
      safeText($(IDS.dashSaldoPrevisto), fmtMoney(dados.saldoPrevisto));
      renderAuditoriaCalculos(dados.auditoria);

      const alert = $(IDS.dashPendenciasAlert);
      const totalTransportadoPagar = Number(dados.totalTransportadoPagar || 0);
      const totalTransportadoReceber = Number(dados.totalTransportadoReceber || 0);
      const totalTransportado = totalTransportadoPagar + totalTransportadoReceber;
      if (alert) {
        if (totalTransportado > 0.009) {
          alert.classList.remove('hidden');
          alert.innerHTML = `
            <strong>Pendências transportadas</strong>
            <span>${fmtMoney(totalTransportadoPagar)} a pagar e ${fmtMoney(totalTransportadoReceber)} a receber vieram de meses anteriores.</span>
          `;
        } else {
          alert.classList.add('hidden');
          alert.innerHTML = '';
        }
      }

      const ctx = document.getElementById(IDS.chartResumo);
      if (!ctx || !window.Chart) return;
      try { if (STATE.charts.resumo) STATE.charts.resumo.destroy(); } catch (e) {}
      STATE.charts.resumo = new Chart(ctx, {
        type: 'bar',
        data: {
          labels: ['Realizado', 'A receber', 'A pagar', 'Saldo previsto'],
          datasets: [{
            label: 'Resumo do período',
            data: [dados.saldoRealizado, dados.totalAReceber, dados.totalAPagar, dados.saldoPrevisto],
            backgroundColor: ['#6366f1', '#22c55e', '#ef4444', dados.saldoPrevisto >= 0 ? '#14b8a6' : '#f97316'],
            borderRadius: 10,
            borderSkipped: false
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: context => `${context.label}: ${fmtMoney(context.parsed.y || 0)}`
              }
            }
          },
          scales: {
            y: {
              ticks: {
                callback: value => fmtMoney(Number(value)).replace('R$', 'R$ ')
              },
              grid: { color: '#eef0f4' }
            },
            x: { grid: { display: false } }
          }
        }
      });
    } catch (e) { console.error('drawResumo', e); }
  }

  function drawInvestimentosDashboard(dados) {
    try {
      const inv = dados.investimentosPeriodo || {};
      const aplicadoPeriodo = Number(inv.totalAplicado || 0);
      const totalInvestido = Number(inv.carteira?.totalInvestido || 0);
      const saldoAtualizado = Number(inv.carteira?.saldoAtualizado || 0);

      safeText($(IDS.dashInvestAplicado), fmtMoney(aplicadoPeriodo));
      safeText($(IDS.dashInvestResgatado), fmtMoney(totalInvestido));
      safeText($(IDS.dashInvestLiquido), fmtMoney(saldoAtualizado));

      const ctx = document.getElementById(IDS.chartInvestimentos);
      if (!ctx || !window.Chart) return;
      try { if (STATE.charts.investimentos) STATE.charts.investimentos.destroy(); } catch (e) {}

      STATE.charts.investimentos = new Chart(ctx, {
        type: 'bar',
        data: {
          labels: ['Aplicado no período', 'Total investido', 'Saldo atualizado'],
          datasets: [{
            label: 'Investimentos',
            data: [aplicadoPeriodo, totalInvestido, saldoAtualizado],
            backgroundColor: ['#7c4dff', '#6366f1', saldoAtualizado >= totalInvestido ? '#14b8a6' : '#f97316'],
            borderRadius: 12,
            borderSkipped: false
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: context => `${context.label}: ${fmtMoney(context.parsed.y || 0)}` } }
          },
          scales: {
            y: {
              ticks: { callback: value => fmtMoney(Number(value)).replace('R$', 'R$ ') },
              grid: { color: '#eef0f4' }
            },
            x: { grid: { display: false } }
          }
        }
      });
    } catch (e) { console.error('drawInvestimentosDashboard', e); }
  }
async function transferirEntreContas({ contaOrigem, contaDestino, valor, data, descricao }) {
  await window.ArolixRuntime.transfer(supabase, {
    id: uid(), origem: contaOrigem, destino: contaDestino, valor, data, descricao
  });
  try {
    await App.reloadAll();
    await App.refreshLancamentos();
    await App.renderExtrato();
  } catch (error) {
    console.error('Transferência salva; atualização de tela falhou', error);
    alert('Transferência salva. Reabra a página para atualizar os saldos.');
  }
}
// ================================// EXCLUIR TRANSFERÊNCIA (NOVA) // ================================
async function excluirTransferencia(transferenciaId) {
  if (!confirm('Deseja excluir esta transferência?')) return;
  try {
    await window.ArolixRuntime.deleteTransfer(supabase, transferenciaId);
    await App.reloadAll();
    await App.refreshLancamentos();
    await App.renderExtrato();
    alert('Transferência excluída com sucesso.');
  } catch (error) {
    console.error(error);
    alert(error.message || 'Erro ao excluir transferência.');
  }
}

  /* ============================  APP CORE ============================ */
const App = {
   
  async reloadAll() {
  await Promise.all([ CategoriasService.load(), ContasService.load() ]);
  await ContasService.applyComputedBalances();
  UI.populateSelects();
  UI.renderCategorias();
  UI.renderContasCards(); 
},

async init() {
  await this.reloadAll();
  this.showScreen('dashboard');

  // 🔥 REALTIME
  this.subscribeRealtime();

  // 🔥 PRIMEIRO RENDER
  await this.refreshLancamentos();

  await atualizarDashboardPorMes();
},
  
showScreen(name, reportMode) {
  // Esconde todas as telas
  document.querySelectorAll(IDS.screens)
    .forEach(s => s.classList.add('hidden'));

  // Mostra a tela solicitada
  const target = document.querySelector(`[data-screen="${name}"]`);
  if (target) target.classList.remove('hidden');

  // Menu ativo
  $all(IDS.menuBtns).forEach(b =>
    b.classList.toggle('active', b.dataset.target === name)
  );
  window.dispatchEvent(new CustomEvent('arolix:screen-change', { detail: name }));

  // =========================/ LANÇAMENTOS — APENAS UI// =========================
  if (name === 'lanc') {
    if (!LANC_INIT) {
      modoPeriodoLanc = "mes";
      mesLancAtual = new Date();
      LANC_INIT = true;
    }

    renderMesLanc();
    this.refreshLancamentos();
  }

  // =========================// CONTAS// =========================
   
if (name === 'contas') {
  UI.populateSelects();

  const selectExtrato = document.getElementById("select-contas-extrato");

  if (selectExtrato && !selectExtrato.value) {
    if (STATE.contas.length > 0) {
      selectExtrato.value = STATE.contas[0].id;
    }
  }

  App.renderExtrato();
}

if (name === 'categorias') {
  UI.renderCategorias();
}
if (name === 'relatorios') {
  const context = reportMode === 'lancamentos' ? {
    start: modoPeriodoLanc === 'custom' ? document.getElementById('lanc-inicio').value : window.ArolixRuntime.localISODate(new Date(mesLancAtual.getFullYear(), mesLancAtual.getMonth(), 1)),
    end: modoPeriodoLanc === 'custom' ? document.getElementById('lanc-fim').value : window.ArolixRuntime.localISODate(new Date(mesLancAtual.getFullYear(), mesLancAtual.getMonth() + 1, 0)),
    lane: FILTRO_LANCAMENTOS, account: $(IDS.selectContas)?.value || 'all'
  } : null;
  window.ArolixReports.open(reportMode, context);
}

},

    subscribeRealtime() {
      if (STATE.subs.length) return;
      let timer;
      let running = false;
      let pending = false;
      const refresh = async () => {
        if (running) { pending = true; return; }
        running = true;
        try {
          await this.reloadCatsContas();
          await Promise.all([this.refreshLancamentos(), atualizarDashboardPorMes()]);
        } catch (error) { showDataError(error); }
        finally {
          running = false;
          if (pending) { pending = false; schedule(); }
        }
      };
      const schedule = () => {
        clearTimeout(timer);
        timer = setTimeout(refresh, 150);
      };
      for (const table of ['receitas', 'despesas', 'movimentacoes', 'cartao_lancamentos',
        'cartao_faturas', 'categorias', 'contas_bancarias', 'investimentos', 'investimento_resgates']) {
        const channel = supabase.channel('arolix_' + table)
          .on('postgres_changes', {event:'*', schema:'public', table,
            filter:'user_id=eq.' + STATE.user.id}, schedule).subscribe();
        STATE.subs.push(channel);
      }
    },

    async reloadCatsContas() {
      await Promise.all([ CategoriasService.load(), ContasService.load() ]);
      await ContasService.applyComputedBalances();
      UI.populateSelects();
      UI.renderContasCards();
    },

    async refreshLancamentos() {
      const request = ++lancamentosRequest;
      try {
        const conta_id = $(IDS.selectContas)?.value || 'all';
        let inicio, fim;
         
        if (modoPeriodoLanc === "custom") {
  inicio = document.getElementById("lanc-inicio")?.value;
  fim = document.getElementById("lanc-fim")?.value;

if (!inicio || !fim) {
  alert("Informe a data inicial e final.");
  return;
}
}
 else {
  const ano = mesLancAtual.getFullYear();
  const mes = mesLancAtual.getMonth();
  inicio = window.ArolixRuntime.localISODate(new Date(ano, mes, 1));
  fim = window.ArolixRuntime.localISODate(new Date(ano, mes + 1, 0));
}

        const resumoPeriodo = await calcularResumoFinanceiroPeriodo({ conta_id, inicio, fim });
        if (request !== lancamentosRequest) return;

        setTextById("lanc-resumo-recebido", fmtMoney(resumoPeriodo.totalRecebido));
        setTextById("lanc-resumo-pago", fmtMoney(resumoPeriodo.totalPago));
        setTextById("lanc-resumo-pendente", fmtMoney(resumoPeriodo.saldoPendencias));
        setTextById("lanc-resumo-cartao", fmtMoney(resumoPeriodo.totalCartoesAbertos));

        setTextById("count-receitas", String(resumoPeriodo.pendentesReceita.length));
        setTextById("count-despesas", String(resumoPeriodo.pendentesDespesa.length + resumoPeriodo.cartoesPendentes.length));
        setTextById("count-recebidos", String(resumoPeriodo.receitasRecebidas.length));
        setTextById("count-pagos", String(resumoPeriodo.despesasPagas.length));
        setTextById("count-transportadas", String(
          resumoPeriodo.receitasTransportadas.length + resumoPeriodo.despesasTransportadas.length + resumoPeriodo.cartoesTransportados.length
        ));
        setTextById("count-pendencias", String(
          resumoPeriodo.pendentesReceita.length + resumoPeriodo.pendentesDespesa.length + resumoPeriodo.cartoesPendentes.length
        ));

        let r, d;
        let previsoesCartao = [];

if (FILTRO_LANCAMENTOS === "pagos" || FILTRO_LANCAMENTOS === "recebidos") {

  // 🔥 FILTRA PELO PERÍODO DA BAIXA E USA O VALOR REAL DO EXTRATO
  const [receitasBaixadas, despesasBaixadas, receitasParciais, despesasParciais] = await Promise.all([
    LancService.fetchBaixadosComValorReal('receita', conta_id, inicio, fim),
    LancService.fetchBaixadosComValorReal('despesa', conta_id, inicio, fim),
    LancService.fetchBaixasParciais('receita', conta_id, inicio, fim),
    LancService.fetchBaixasParciais('despesa', conta_id, inicio, fim)
  ]);
  r = [...(receitasBaixadas || []), ...(receitasParciais || [])];
  d = [...(despesasBaixadas || []), ...(despesasParciais || [])];

} else {

  r = resumoPeriodo.pendentesReceita || [];
  d = resumoPeriodo.pendentesDespesa || [];
  previsoesCartao = resumoPeriodo.cartoesPendentes || [];
}


if (request !== lancamentosRequest) return;
STATE.receitas = r;
STATE.despesas = d;
STATE.cartaoPrevistos = previsoesCartao || [];

const despesasPeriodo = [
  ...(d || []),
  ...((FILTRO_LANCAMENTOS === "pagos" || FILTRO_LANCAMENTOS === "recebidos") ? [] : STATE.cartaoPrevistos)
];
         
// 🔥 ORDENAR DEPENDENDO DO FILTRO ATIVO

if (FILTRO_LANCAMENTOS === "pagos" || FILTRO_LANCAMENTOS === "recebidos") {

  r.sort((a, b) => new Date(a.data_baixa) - new Date(b.data_baixa));
  despesasPeriodo.sort((a, b) => new Date(a.data_baixa || a.data) - new Date(b.data_baixa || b.data));

} else {

  r.sort((a, b) => new Date(a.data) - new Date(b.data));
  despesasPeriodo.sort((a, b) => new Date(a.data) - new Date(b.data));

}

// ================================// LANÇAMENTOS — FILTRO POR MENU// ================================
         
const filtrar = (lista, tipo) => {
  return lista.filter(item => {
    switch (FILTRO_LANCAMENTOS) {

      case "receitas":
        return tipo === "receita" && !item.baixado;

      case "despesas":
        return tipo === "despesa" && !item.baixado;

      case "transportadas":
        return item.transportado === true;

      case "recebidos":
        return tipo === "receita" && item.baixado;

      case "pagos":
        return tipo === "despesa" && item.baixado;

      case "pendencias":
      default:
        return !item.baixado; // 🔥 CORREÇÃO AQUI
    }
  });
};

const receitasFiltradas = filtrar(r, "receita");
const despesasFiltradas = filtrar(despesasPeriodo, "despesa");

const totalReceitasPeriodo = (receitasFiltradas || [])
  .reduce((s, i) => s + Number(i.valor || 0), 0);

const totalDespesasPeriodo = (despesasFiltradas || [])
  .reduce((s, i) => s + Number(i.valor || 0), 0);

// ================================// RENDER FINAL// ================================
         
UI.renderLancamentos({
  receitas: receitasFiltradas,
  despesas: despesasFiltradas,
  totais: {
    receitas: totalReceitasPeriodo,
    despesas: totalDespesasPeriodo
  }
});
// ================================ VISIBILIDADE DOS BLOCOS (UX) // ================================

const boxReceitas = document.getElementById("box-receitas");
const boxDespesas = document.getElementById("box-despesas");
const boxPendencias = document.getElementById("box-pendencias");
const listas = document.querySelector(".listas");
const usaAgendaPendencias = FILTRO_LANCAMENTOS === "pendencias" || FILTRO_LANCAMENTOS === "transportadas";
const pendenciasTitulo = boxPendencias?.querySelector(".lanc-box-title h3");
const pendenciasTexto = boxPendencias?.querySelector(".lanc-box-title p");

if (pendenciasTitulo) {
  pendenciasTitulo.textContent = FILTRO_LANCAMENTOS === "transportadas"
    ? "Pendências transportadas"
    : "Agenda de pendências";
}
if (pendenciasTexto) {
  pendenciasTexto.textContent = FILTRO_LANCAMENTOS === "transportadas"
    ? "Valores vencidos em meses anteriores e considerados neste período."
    : "Receitas, despesas e faturas abertas em ordem de vencimento.";
}

if (boxReceitas && boxDespesas && listas) {
  if (boxPendencias) boxPendencias.style.display = "none";
  boxReceitas.style.display = "";
  boxDespesas.style.display = "";
  listas.classList.remove("single-column");

  if (usaAgendaPendencias) {
    if (boxPendencias) boxPendencias.style.display = "";
    boxReceitas.style.display = "none";
    boxDespesas.style.display = "none";
    listas.classList.add("single-column");
  } else if (FILTRO_LANCAMENTOS === "receitas" || FILTRO_LANCAMENTOS === "recebidos") {
    boxDespesas.style.display = "none";
    listas.classList.add("single-column");
  } else if (FILTRO_LANCAMENTOS === "despesas" || FILTRO_LANCAMENTOS === "pagos") {
    boxReceitas.style.display = "none";
    listas.classList.add("single-column");
  }
}

       } catch (e) {
        console.error('refreshLancamentos', e);
        showDataError(e);
      }
    },

async renderExtrato() {
  try {
   const selectExtrato = document.getElementById("select-contas-extrato");

if (!selectExtrato) return;

const conta_id = selectExtrato.value;

if (!conta_id || conta_id === "all") return;
const extratoTab = document.getElementById("tab-extrato");

    // =========================// EXTRATO — DEFINIÇÃO DE DATAS // =========================
let inicio, fim;

if (modoPeriodoExtrato === "custom") {
  inicio = document.getElementById("extrato-inicio")?.value;
  fim = document.getElementById("extrato-fim")?.value;

  if (!inicio || !fim) {
    alert("Informe a data inicial e final.");
    return;
  }
} else {
  const ano = mesExtratoAtual.getFullYear();
  const mes = mesExtratoAtual.getMonth();

  inicio = window.ArolixRuntime.localISODate(new Date(ano, mes, 1));
  fim = window.ArolixRuntime.localISODate(new Date(ano, mes + 1, 0));
}


    // =========================// SALDO ANTES DO PERÍODO // =========================
    let qAntes = supabase
      .from("movimentacoes")
      .select("tipo,valor")
      .eq("conta_id", conta_id)
      .eq("user_id", STATE.user.id);

    if (inicio) qAntes = qAntes.lt("data", inicio);

    const { data: movsAntes, error: erroAntes } = await window.ArolixRuntime.selectAll(qAntes);
    if (erroAntes) throw erroAntes;

    let saldo = 0;
    (movsAntes || []).forEach(m => {
      saldo += m.tipo === "credito"
        ? Number(m.valor)
        : -Number(m.valor);
    });
    const saldoAnterior = saldo;

    // =========================// MOVIMENTAÇÕES DO PERÍODO// =========================
     
    let qPeriodo = supabase
      .from("movimentacoes")
      .select("*")
      .eq("conta_id", conta_id)
      .eq("user_id", STATE.user.id)
      .order("data", { ascending: true });

    if (inicio) qPeriodo = qPeriodo.gte("data", inicio);
    if (fim) qPeriodo = qPeriodo.lte("data", fim);

    const { data: movsPeriodo, error } = await window.ArolixRuntime.selectAll(qPeriodo);
    if (error) {
      console.error("Erro extrato:", error);
      return;
    }

    // =========================// RENDER // =========================
     
    const tbody = document.querySelector("#table-extrato tbody");
    tbody.innerHTML = "";

    let totalCred = 0;
    let totalDeb = 0;

   (movsPeriodo || []).forEach(m => {
  if (m.tipo === "credito") {
    saldo += Number(m.valor);
    totalCred += Number(m.valor);
  } else {
    saldo -= Number(m.valor);
    totalDeb += Number(m.valor);
  }

  const tr = document.createElement("tr");
  tr.className = m.tipo === "credito" ? "extrato-row-credito" : "extrato-row-debito";

  const tdAcoes = document.createElement("td");
  tdAcoes.className = "extrato-actions-cell";

  // 🔥 AÇÃO EXCLUSIVA PARA TRANSFERÊNCIA
  if (m.transferencia_id) {
    const btnExcluir = document.createElement("button");
    btnExcluir.textContent = "Excluir";
    btnExcluir.classList.add("btn-danger");

    btnExcluir.onclick = () => {
      excluirTransferencia(m.transferencia_id);
    };

    tdAcoes.appendChild(btnExcluir);
  }

  const movementClass = m.tipo === "credito" ? "extrato-credito" : "extrato-debito";
  const tdData = createTextElement(
    "td",
    new Date(m.data + "T00:00:00").toLocaleDateString("pt-BR"),
    "extrato-date-cell"
  );
  const tdDescricao = createTextElement("td", m.descricao, "extrato-description-cell");
  const tdTipo = createTextElement(
    "td",
    m.tipo === "credito" ? "Crédito" : "Débito",
    `${movementClass} extrato-type-cell`
  );
  const tdValor = createTextElement(
    "td",
    Number(m.valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }),
    `${movementClass} extrato-money-cell`
  );
  const tdSaldo = createTextElement(
    "td",
    saldo.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }),
    `${saldo >= 0 ? "extrato-saldo-positivo" : "extrato-saldo-negativo"} extrato-money-cell`
  );

  tdData.dataset.label = "Data";
  tdDescricao.dataset.label = "Descrição";
  tdTipo.dataset.label = "Tipo";
  tdValor.dataset.label = "Valor";
  tdSaldo.dataset.label = "Saldo";

  tr.appendChild(tdData);
  tr.appendChild(tdDescricao);
  tr.appendChild(tdTipo);
  tr.appendChild(tdValor);
  tr.appendChild(tdSaldo);

  tr.appendChild(tdAcoes);
  tbody.appendChild(tr);
});

    document.getElementById("total-receitas-extrato").textContent =
      totalCred.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

    document.getElementById("total-despesas-extrato").textContent =
      totalDeb.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

    document.getElementById("saldo-periodo-extrato").textContent =
      (totalCred - totalDeb).toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL"
      });

    document.getElementById("saldo-atual-conta-extrato").textContent =
      saldo.toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL"
      });

    if (extratoTab) {
      extratoTab.dataset.inicio = inicio || "";
      extratoTab.dataset.fim = fim || "";
      extratoTab.dataset.saldoAnterior = saldoAnterior.toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL"
      });
      extratoTab.dataset.totalReceitas = totalCred.toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL"
      });
      extratoTab.dataset.totalDespesas = totalDeb.toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL"
      });
      extratoTab.dataset.saldoPeriodo = (totalCred - totalDeb).toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL"
      });
      extratoTab.dataset.saldoFinal = saldo.toLocaleString("pt-BR", {
        style: "currency",
        currency: "BRL"
      });
    }

  } catch (e) {
    console.error("renderExtrato", e);
  }
},

    async loadDashboard() {
      const now = new Date(); const ano = now.getFullYear(); const mes = now.getMonth() + 1;
      const inicio = `${ano}-${String(mes).padStart(2,'0')}-01`;
      const last = new Date(ano, mes, 0).getDate();
      const fim = `${ano}-${String(mes).padStart(2,'0')}-${last}`;
      await drawResumo(inicio, fim);
      await drawReceitasPorCategoria(inicio, fim);
      await drawDespesasPorCategoria(inicio, fim);
    }
  };
   // =========================// await supabase.from("movimentacoes").insert([{// =========================
   
document.getElementById("confirmar-baixa")?.addEventListener("click", async () => {
  // 🔒 trava clique duplo
  if (IS_BAIXANDO) return;
  IS_BAIXANDO = true;
  let movimentacaoCriadaId = null;
  let lancamentoOriginal = null;
  let contaBaixaId = null;
  let comprovantesEnviadosPaths = [];
  let baixaPersistida = false;

  try {
    if (!BAIXA_ATUAL) {
      alert("Nenhum lançamento selecionado para baixa.");
      return;
    }

    const { tipo, lancamento } = BAIXA_ATUAL;

    const dataBaixa = document.getElementById("data-baixa").value;
    let valorPago = parseMoneyValue(document.getElementById("valor-pago-baixa")?.value);
    const juros = parseMoneyValue(document.getElementById("juros-baixa").value);
    const desconto = parseMoneyValue(document.getElementById("desconto-baixa").value);
    const contaId = document.getElementById("conta-baixa-select").value;
    const comprovanteFiles = getComprovanteFiles();
    contaBaixaId = contaId;

    if (!dataBaixa || !contaId) {
      alert("Informe a data e a conta.");
      return;
    }

    if (isContaInvestimento(STATE.contas.find(conta => conta.id === contaId))) {
      alert("Conta de investimento não pode ser usada para baixar lançamentos.");
      return;
    }

    const valorOriginal = parseMoneyValue(lancamento.valor);
    const valorFinal = valorOriginal + juros - desconto;
    if (valorFinal > 0 && Math.abs(valorPago - valorOriginal) < 0.009 && Math.abs(valorFinal - valorOriginal) > 0.009) {
      valorPago = Number(valorFinal.toFixed(2));
    }
    const restante = Number((valorFinal - valorPago).toFixed(2));
    const baixaParcial = restante > 0.009;

    comprovanteFiles.forEach(validateComprovanteFile);

    if (valorFinal <= 0) {
      alert("O valor final da baixa precisa ser maior que zero.");
      return;
    }

    if (valorPago <= 0) {
      alert("Informe o valor pago agora.");
      return;
    }

    if (valorPago > valorFinal + 0.009) {
      alert("O valor pago não pode ser maior que o valor final.");
      return;
    }

    const valorMovimentacao = Number(valorPago.toFixed(2));
    const tabelaLancamento = tipo === "receita" ? "receitas" : "despesas";
    const { data: lancamentoBanco, error: erroLancamentoBanco } = await supabase
      .from(tabelaLancamento)
      .select("*")
      .eq("id", lancamento.id)
      .eq("user_id", STATE.user.id)
      .maybeSingle();

    if (erroLancamentoBanco) throw erroLancamentoBanco;
    if (!lancamentoBanco) {
      alert("Lançamento não encontrado.");
      return;
    }
    lancamentoOriginal = { ...lancamentoBanco };

    // 🔒 bloqueia baixa duplicada no banco
    if (!baixaParcial) {
      const { data: jaBaixado } = await supabase
        .from("movimentacoes")
        .select("id")
        .eq("lancamento_id", lancamento.id)
        .eq("user_id", STATE.user.id)
        .limit(1);

      if (jaBaixado && jaBaixado.length > 0) {
        alert("Este lançamento já foi baixado.");
        return;
      }
    }

    // 🔹 cria movimentação (extrato)
    const novaMovimentacaoId = uid();
    const comprovantes = await uploadComprovantesBaixa(
      comprovanteFiles,
      baixaParcial ? "baixa-parcial" : tipo,
      baixaParcial ? novaMovimentacaoId : lancamento.id
    );
    comprovantesEnviadosPaths = comprovantes.map(arquivo => arquivo.path);
    const { error: insertErr } = await supabase
      .from("movimentacoes")
      .insert([{
        id: novaMovimentacaoId,
        user_id: STATE.user.id,
        conta_id: contaId,
        tipo: tipo === "receita" ? "credito" : "debito",
        valor: valorMovimentacao,
        descricao:
          lancamento.descricao +
          (baixaParcial ? ` (Baixa parcial, restante ${fmtMoney(restante)})` : "") +
          (juros ? ` (+Juros ${fmtMoney(juros)})` : "") +
          (desconto ? ` (-Desc ${fmtMoney(desconto)})` : ""),
        data: dataBaixa,
        lancamento_id: baixaParcial ? null : lancamento.id,
        baixa_parcial_lancamento_id: baixaParcial ? lancamento.id : null,
        baixa_parcial_ajuste: baixaParcial ? Number((juros-desconto).toFixed(2)) : 0,
        ...(baixaParcial && comprovantes.length ? { comprovantes } : {})
      }]);

    // 🔒 trata erro de duplicidade do UNIQUE no banco
    if (insertErr) {
      if (!baixaParcial && insertErr.code === "23505") {
        throw new Error("Este lançamento já foi baixado.");
      }
      throw insertErr;
    }
    movimentacaoCriadaId = novaMovimentacaoId;

    if (baixaParcial) {
      // 🔹 mantém em aberto apenas o saldo restante
      const { error: updateParcialErr } = await supabase
        .from(tabelaLancamento)
        .update({
          valor: restante,
          baixado: false,
          data_baixa: null
        })
        .eq("id", lancamento.id)
        .eq("user_id", STATE.user.id);
      if (updateParcialErr) throw updateParcialErr;
    } else {
      const comprovantePrincipal = comprovantes[0] || null;

      // 🔹 marca lançamento como baixado
      const { error: updateBaixaErr } = await supabase
        .from(tabelaLancamento)
        .update({
          baixado: true,
          data_baixa: dataBaixa,
          comprovantes,
          comprovante_path: comprovantePrincipal?.path || null,
          comprovante_nome: comprovantePrincipal?.nome || null,
          comprovante_uploaded_at: comprovantePrincipal?.uploaded_at || null
        })
        .eq("id", lancamento.id)
        .eq("user_id", STATE.user.id);
      if (updateBaixaErr) throw updateBaixaErr;
    }

    baixaPersistida = true;
    await ContasService.recalc(contaId);

    // 🔹 fecha modal e limpa estado
    document.getElementById("modal-baixa").classList.add("hidden");
    resetComprovanteInput();
    BAIXA_ATUAL = null;

    // 🔹 atualiza telas
    await App.refreshLancamentos();
    await App.renderExtrato();

  } catch (err) {
    console.error("Erro ao confirmar baixa:", err);
    if (baixaPersistida) {
      document.getElementById('modal-baixa').classList.add('hidden');
      BAIXA_ATUAL = null;
      resetComprovanteInput();
      alert('Baixa salva. Reabra a página para atualizar os saldos; não repita o pagamento.');
      return;
    }
    await removeComprovantes(comprovantesEnviadosPaths);
    if (movimentacaoCriadaId) {
      await supabase
        .from("movimentacoes")
        .delete()
        .eq("id", movimentacaoCriadaId)
        .eq("user_id", STATE.user.id);
    }
    if (movimentacaoCriadaId && lancamentoOriginal?.id) {
      const tabelaLancamento = BAIXA_ATUAL?.tipo === "receita" ? "receitas" : "despesas";
      await supabase
        .from(tabelaLancamento)
        .update({
          valor: lancamentoOriginal.valor,
          conta_id: lancamentoOriginal.conta_id,
          categoria_id: lancamentoOriginal.categoria_id,
          baixado: lancamentoOriginal.baixado,
          data_baixa: lancamentoOriginal.data_baixa,
          comprovantes: lancamentoOriginal.comprovantes || [],
          comprovante_path: lancamentoOriginal.comprovante_path || null,
          comprovante_nome: lancamentoOriginal.comprovante_nome || null,
          comprovante_uploaded_at: lancamentoOriginal.comprovante_uploaded_at || null
        })
        .eq("id", lancamentoOriginal.id)
        .eq("user_id", STATE.user.id);
    }
    if (contaBaixaId) {
      try { await ContasService.recalc(contaBaixaId); } catch (error) { showDataError(error); }
    }
    alert(friendlySaveError(err, "Erro ao realizar a baixa."));
  } finally {
    // 🔓 libera trava SEMPRE
    IS_BAIXANDO = false;
  }
});
   
document.getElementById("juros-baixa")
  ?.addEventListener("input", atualizarValorFinalBaixa);

document.getElementById("desconto-baixa")
  ?.addEventListener("input", atualizarValorFinalBaixa);

document.getElementById("valor-pago-baixa")
  ?.addEventListener("input", atualizarValorFinalBaixa);

// ================================// LANÇAMENTOS — EVENTOS (DELEGAÇÃO)// ================================
   
document.addEventListener("click", (e) => {
  if (!e.target.closest(".conta-logo-select")) {
    document
      .querySelectorAll(".conta-logo-select-menu")
      .forEach(menu => menu.classList.add("hidden"));
  }

 if (e.target.closest("#lanc-prev")) {
  modoPeriodoLanc = "mes";

  const ano = mesLancAtual.getFullYear();
  const mes = mesLancAtual.getMonth() - 1;

  mesLancAtual = new Date(ano, mes, 1); // 🔥 dia SEMPRE 1

  renderMesLanc();
  App.refreshLancamentos();
  return;
}

if (e.target.closest("#lanc-next")) {
  modoPeriodoLanc = "mes";

  const ano = mesLancAtual.getFullYear();
  const mes = mesLancAtual.getMonth() + 1;

  mesLancAtual = new Date(ano, mes, 1); // 🔥 dia SEMPRE 1

  renderMesLanc();
  App.refreshLancamentos();
  return;
}

  if (e.target.closest("#btn-periodo-custom")) {
    document.getElementById("periodo-custom-box")?.classList.remove("hidden");
    return;
  }

  if (e.target.closest("#cancelar-periodo")) {
    document.getElementById("periodo-custom-box")?.classList.add("hidden");
    return;
  }

  if (e.target.closest("#aplicar-periodo")) {
    modoPeriodoLanc = "custom";
    document.getElementById("periodo-custom-box")?.classList.add("hidden");
    App.refreshLancamentos();
    return;
  }
   if (e.target.closest("#extrato-prev")) {
    modoPeriodoExtrato = "mes";
    mesExtratoAtual.setDate(1);
  mesExtratoAtual.setMonth(mesExtratoAtual.getMonth() - 1);
    renderMesExtrato();
    App.renderExtrato();
    return;
  }

  if (e.target.closest("#extrato-next")) {
    modoPeriodoExtrato = "mes";
    mesExtratoAtual.setDate(1);
  mesExtratoAtual.setMonth(mesExtratoAtual.getMonth() + 1);
    renderMesExtrato();
    App.renderExtrato();
    return;
  }

  if (e.target.closest("#btn-extrato-periodo-custom")) {
    document
      .getElementById("extrato-periodo-custom-box")
      ?.classList.remove("hidden");
    return;
  }

  if (e.target.closest("#extrato-cancelar-periodo")) {
    document
      .getElementById("extrato-periodo-custom-box")
      ?.classList.add("hidden");
    return;
  }

  if (e.target.closest("#extrato-aplicar-periodo")) {
    modoPeriodoExtrato = "custom";
    document
      .getElementById("extrato-periodo-custom-box")
      ?.classList.add("hidden");
    App.renderExtrato();
    return;
  }

});
// ================================// TRANSFERÊNCIA — abrir modal // ================================
     
const btnTransferir = document.getElementById("btn-transferir");

if (btnTransferir) {
  btnTransferir.onclick = () => {
    const modal = document.getElementById("modal-transferencia");
    if (!modal) return;

    modal.classList.remove("hidden");

    const selOrigem = document.getElementById("transf-origem");
    const selDestino = document.getElementById("transf-destino");

    selOrigem.innerHTML = "";
    selDestino.innerHTML = "";

    (STATE.contas || []).forEach(c => {
      selOrigem.appendChild(new Option(contaLabel(c), c.id));
      selDestino.appendChild(new Option(contaLabel(c), c.id));
    });

    if (STATE.contas?.length > 1 && selOrigem.value === selDestino.value) {
      selDestino.value = STATE.contas.find(c => c.id !== selOrigem.value)?.id || selDestino.value;
    }

    renderTransferContaPicker("transf-origem", "transf-origem-list");
    renderTransferContaPicker("transf-destino", "transf-destino-list");

    document.getElementById("transf-valor").value = "";
    document.getElementById("transf-desc").value = "";
    document.getElementById("transf-data").value =
      window.ArolixRuntime.localISODate(new Date());
  };
}

// ================================// TRANSFERÊNCIA — confirmar// ================================
     
const btnConfirmar = document.getElementById("btn-confirmar-transf");

if (btnConfirmar) {
  btnConfirmar.onclick = async () => {

    // 🔒 trava contra clique duplo / lag
    if (IS_TRANSFERINDO) return;
    IS_TRANSFERINDO = true;

    try {
      const contaOrigem = document.getElementById("transf-origem").value;
      const contaDestino = document.getElementById("transf-destino").value;
      const valor = Number(document.getElementById("transf-valor").value);
      const data = document.getElementById("transf-data").value;
      const descricao =
        document.getElementById("transf-desc").value ||
        "Transferência entre contas";

      if (!contaOrigem || !contaDestino) {
        alert("Selecione as contas de origem e destino.");
        return;
      }

      if (contaOrigem === contaDestino) {
        alert("Conta de origem e destino devem ser diferentes.");
        return;
      }

      if (!valor || valor <= 0) {
        alert("Informe um valor válido.");
        return;
      }

      await transferirEntreContas({
        contaOrigem,
        contaDestino,
        valor,
        data,
        descricao
      });

      document
        .getElementById("modal-transferencia")
        .classList.add("hidden");

      alert("Transferência realizada com sucesso!");

    } catch (err) {
      console.error("Erro ao confirmar transferência:", err);
      alert("Erro ao realizar a transferência. Veja o console.");
    } finally {
      // 🔓 libera a trava SEMPRE
      IS_TRANSFERINDO = false;
    }
  };
}
/* ============================ BOOTSTRAP / START ============================ */

(async function bootstrap() {
  try {

    const hasSession = await requireSessionOrRedirect();
    if (!hasSession) return;

    // 🔥 Anexa todos os eventos
    UI.attachHandlers();

    // 🔥 GARANTE que o modal começa escondido
    const modalConta = document.getElementById("modal-conta");
    if (modalConta) {
      modalConta.classList.add("hidden");
    }

    // 🔥 Inicializa aplicação
    window.App = App;
    await App.init();
    window.APP_READY = true;
    if (new URLSearchParams(window.location.search).get('relatorio') === 'cartao') {
      App.showScreen('relatorios', 'cartao');
    } else {
      const initialScreen = new URLSearchParams(window.location.search).get('tela');
      if (['dashboard', 'contas', 'categorias', 'lanc', 'relatorios'].includes(initialScreen)) App.showScreen(initialScreen);
    }

  } catch (e) {
    console.error('bootstrap error', e);
    showDataError(e);
  }
})();

// ================================ // EXTRATO — ATUALIZAR AO TROCAR CONTA // ================================
   
document.getElementById("select-contas-extrato")
  ?.addEventListener("change", () => {
    modoPeriodoExtrato = "mes";
    renderMesExtrato();
    App.renderExtrato();
  });
   
   document.getElementById("dash-prev")?.addEventListener("click", async () => {
  mesDashboardAtual.setDate(1);
  mesDashboardAtual.setMonth(mesDashboardAtual.getMonth() - 1);
  await atualizarDashboardPorMes();
});

document.getElementById("dash-next")?.addEventListener("click", async () => {
  mesDashboardAtual.setDate(1);
  mesDashboardAtual.setMonth(mesDashboardAtual.getMonth() + 1);
  await atualizarDashboardPorMes();
});

document.getElementById("audit-prev")?.addEventListener("click", async () => {
  mesDashboardAtual.setDate(1);
  mesDashboardAtual.setMonth(mesDashboardAtual.getMonth() - 1);
  await atualizarDashboardPorMes();
});

document.getElementById("audit-next")?.addEventListener("click", async () => {
  mesDashboardAtual.setDate(1);
  mesDashboardAtual.setMonth(mesDashboardAtual.getMonth() + 1);
  await atualizarDashboardPorMes();
});

})(); 
