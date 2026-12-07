const IOF_TABLE = [
  0, 96, 93, 90, 86, 83, 80, 76, 73, 70, 66, 63, 60, 56, 53, 50,
  46, 43, 40, 36, 33, 30, 26, 23, 20, 16, 13, 10, 6, 3, 0
];

const state = {
  user: null,
  profile: null,
  contas: [],
  investimentos: [],
  resgates: [],
  formMode: "novo"
};

const FUNDOS_CONHECIDOS = {
  "54603259000156": {
    nome: "BB Renda Fixa Simples Reserva",
    instituicao: "Banco do Brasil",
    administrador: "Banco do Brasil",
    classe_fundo: "Renda Fixa Simples"
  }
};

const FUNDOS_CNPJ_CVM_ALIAS = {
  "54603259001556": "54603259000156"
};

const CVM_INF_DIARIO_BASE = "https://dados.cvm.gov.br/dados/FI/DOC/INF_DIARIO/DADOS";
const cvmFileCache = new Map();

const el = (id) => document.getElementById(id);

function uid() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    const v = c === "x" ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function money(value) {
  return Number(value || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL"
  });
}

function parseMoneyBR(value) {
  return window.ArolixRuntime.parseMoney(value);
}

function parsePercentBR(value, fallback = 0) {
  const parsed = parseMoneyBR(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function formatDecimalBR(value, digits = 8) {
  const number = Number(value || 0);
  if (!Number.isFinite(number) || number <= 0) return "";
  return number.toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: digits
  });
}

function parseDecimalBR(value) {
  if (typeof value === "number") return value;
  const raw = String(value || "").trim().replace(/\s/g, "");
  const hasComma = raw.includes(",");
  const hasDot = raw.includes(".");
  const normalized = hasComma
    ? raw.replace(/\./g, "").replace(",", ".")
    : (hasDot ? raw : raw.replace(",", "."));
  const number = Number(normalized);
  return Number.isFinite(number) ? number : 0;
}

function isoToday() {
  return window.ArolixRuntime.localISODate(new Date());
}

function parseISODate(value) {
  if (!value) return null;
  return new Date(`${value}T00:00:00`);
}

function addMonthsISO(iso, amount) {
  return window.ArolixRuntime.addMonthsClamped(iso, Number(amount || 0));
}

function yearMonthFromISO(iso) {
  const date = parseISODate(iso);
  if (!date) return isoToday().replace(/-/g, "").slice(0, 6);
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function daysBetween(startISO, endISO = isoToday()) {
  const start = parseISODate(startISO);
  const end = parseISODate(endISO);
  if (!start || !end) return 0;
  const diff = end.getTime() - start.getTime();
  return Math.max(0, Math.floor(diff / 86400000));
}

function businessDaysBetween(startISO, endISO = isoToday()) {
  return window.ArolixRuntime.businessDaysBetween(startISO, endISO);
}

function irRateByDays(days) {
  if (days <= 180) return 22.5;
  if (days <= 360) return 20;
  if (days <= 720) return 17.5;
  return 15;
}

function formatDateBR(iso) {
  if (!iso) return "-";
  const d = parseISODate(iso);
  if (!d) return "-";
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

function addDaysISO(startISO, days) {
  const start = parseISODate(startISO);
  const totalDays = Number(days || 0);
  if (!start || !Number.isFinite(totalDays) || totalDays <= 0) return null;
  start.setDate(start.getDate() + totalDays);
  return window.ArolixRuntime.localISODate(start);
}

function normalizeCnpj(value) {
  return String(value || "").replace(/\D/g, "").slice(0, 14);
}

function normalizeCnpjCvm(value) {
  const cnpj = normalizeCnpj(value);
  return FUNDOS_CNPJ_CVM_ALIAS[cnpj] || cnpj;
}

function formatCnpj(value) {
  const digits = normalizeCnpj(value);
  if (digits.length !== 14) return digits || "-";
  return digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
}

function maskCnpj(value) {
  const digits = normalizeCnpj(value);
  if (digits.length <= 2) return digits;
  if (digits.length <= 5) return `${digits.slice(0, 2)}.${digits.slice(2)}`;
  if (digits.length <= 8) return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5)}`;
  if (digits.length <= 12) return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8)}`;
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12, 14)}`;
}

function handleCnpjInput(event) {
  event.target.value = maskCnpj(event.target.value);
  preencherFundoPorCnpj();
}

function preencherFundoPorCnpj() {
  if (el("invest-tipo-produto")?.value !== "fundo_investimento") return;

  const cnpj = normalizeCnpjCvm(el("invest-cnpj")?.value || "");
  const fundo = FUNDOS_CONHECIDOS[cnpj];
  if (!fundo) return;

  if (!el("invest-nome").value.trim()) el("invest-nome").value = fundo.nome;
  if (!el("invest-classe-fundo").value.trim()) el("invest-classe-fundo").value = fundo.classe_fundo;
  if (!el("invest-administrador").value.trim()) el("invest-administrador").value = fundo.administrador;
  const observacoes = el("invest-observacoes");
  if (observacoes && !observacoes.value.trim()) {
    observacoes.value = `Instituição: ${fundo.instituicao}. Cadastro inicial identificado pelo CNPJ do fundo.`;
  }
}

function setCvmMessage(text, success = false) {
  const msg = el("cvm-msg");
  if (!msg) return;
  msg.textContent = text || "";
  msg.style.color = success ? "#16a34a" : "#dc2626";
}

function parseCvmCsv(text) {
  const lines = String(text || "").trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(";").map(header => header.trim());
  return lines.slice(1).map((line) => {
    const values = line.split(";");
    return headers.reduce((row, header, index) => {
      row[header] = values[index] ?? "";
      return row;
    }, {});
  });
}

async function fetchCvmZip(url) {
  if (!window.JSZip) {
    throw new Error("Leitor ZIP da CVM não carregado. Recarregue a página e tente novamente.");
  }

  const response = await fetch(url);
  if (!response.ok) throw new Error(`Arquivo CVM indisponível (${response.status}).`);
  const zip = await window.JSZip.loadAsync(await response.arrayBuffer());
  const csvFile = Object.values(zip.files).find(file => /\.csv$/i.test(file.name));
  if (!csvFile) throw new Error("Arquivo da CVM não contém CSV de cotas.");
  return csvFile.async("string");
}

async function fetchCvmRowsForMonth(yearMonth) {
  if (cvmFileCache.has(yearMonth)) return cvmFileCache.get(yearMonth);

  const promise = (async () => {
    const baseName = `inf_diario_fi_${yearMonth}`;
    const csvUrl = `${CVM_INF_DIARIO_BASE}/${baseName}.csv`;
    const zipUrl = `${CVM_INF_DIARIO_BASE}/${baseName}.zip`;

    try {
      const csvResponse = await fetch(csvUrl);
      if (csvResponse.ok) return parseCvmCsv(await csvResponse.text());
    } catch (_error) {
      // A CVM costuma publicar os meses recentes em ZIP; o CSV direto fica como primeira tentativa leve.
    }

    return parseCvmCsv(await fetchCvmZip(zipUrl));
  })();

  cvmFileCache.set(yearMonth, promise);
  return promise;
}

function getCvmRowCnpj(row) {
  return normalizeCnpj(row.CNPJ_FUNDO || row.CNPJ_FUNDO_CLASSE || row.CNPJ_FUNDO_COTA);
}

function getCvmRowDate(row) {
  return row.DT_COMPTC || row.DT_COMPT || row.DT_REFER || "";
}

function getCvmRowQuota(row) {
  return parseDecimalBR(row.VL_QUOTA || row.VL_COTA || "");
}

async function buscarCotaCvmViaSupabase(cnpj, dateISO, maxBackMonths) {
  if (!supabase?.functions?.invoke) {
    throw new Error("Funções Supabase indisponíveis neste navegador.");
  }

  const { data, error } = await supabase.functions.invoke("cvm-cotas", {
    body: {
      cnpj,
      date: dateISO,
      maxBackMonths
    }
  });

  if (error) throw error;
  if (data?.error) throw new Error(data.error);
  if (!data?.quota || !data?.date) throw new Error("A CVM não retornou cota para esse fundo.");

  return {
    cnpj: normalizeCnpj(data.cnpj || cnpj),
    date: data.date,
    quota: Number(data.quota),
    yearMonth: data.yearMonth,
    source: "supabase"
  };
}

async function buscarCotaCvm(cnpjValue, dateISO, options = {}) {
  const cnpj = normalizeCnpjCvm(cnpjValue);
  if (cnpj.length !== 14) throw new Error("Informe um CNPJ de fundo válido.");

  const maxBackMonths = Number(options.maxBackMonths ?? 15);
  let supabaseErrorMessage = "";
  let directFetchFailed = false;

  try {
    return await buscarCotaCvmViaSupabase(cnpj, dateISO, maxBackMonths);
  } catch (error) {
    supabaseErrorMessage = error?.message || "Consulta CVM via Supabase falhou.";
    console.warn("Consulta CVM via Supabase indisponível; tentando consulta direta.", error);
  }

  let cursor = dateISO || isoToday();

  for (let attempt = 0; attempt <= maxBackMonths; attempt += 1) {
    const yearMonth = yearMonthFromISO(cursor);
    let rows = [];
    try {
      rows = await fetchCvmRowsForMonth(yearMonth);
    } catch (error) {
      directFetchFailed = true;
      console.warn(`Arquivo CVM ${yearMonth} indisponível; tentando mês anterior.`, error);
      cursor = addMonthsISO(`${yearMonth.slice(0, 4)}-${yearMonth.slice(4, 6)}-01`, -1);
      continue;
    }
    const matches = rows
      .filter(row => getCvmRowCnpj(row) === cnpj)
      .map(row => ({
        date: getCvmRowDate(row),
        quota: getCvmRowQuota(row)
      }))
      .filter(row => row.date && row.quota > 0)
      .sort((a, b) => a.date.localeCompare(b.date));

    const selected = matches
      .filter(row => !dateISO || row.date <= dateISO)
      .at(-1);

    if (selected) {
      return {
        cnpj,
        date: selected.date,
        quota: selected.quota,
        yearMonth
      };
    }

    cursor = addMonthsISO(`${yearMonth.slice(0, 4)}-${yearMonth.slice(4, 6)}-01`, -1);
  }

  if (supabaseErrorMessage && directFetchFailed) {
    throw new Error(`Não consegui consultar a CVM agora. Detalhe técnico: ${supabaseErrorMessage}`);
  }

  throw new Error("Não encontrei cota desse fundo na CVM para a data informada ou datas anteriores próximas.");
}

async function buscarCotasFormulario() {
  if (el("invest-tipo-produto")?.value !== "fundo_investimento") return;

  const button = el("btn-buscar-cotas-cvm");
  const cnpj = normalizeCnpjCvm(el("invest-cnpj")?.value);
  const dataAplicacao = el("invest-data")?.value || isoToday();

  if (cnpj.length !== 14) {
    setCvmMessage("Informe o CNPJ do fundo para buscar na CVM.");
    el("invest-cnpj")?.focus();
    return;
  }

  button.disabled = true;
  setCvmMessage("Consultando cotas oficiais da CVM...");

  try {
    const [cotaAplicacao, cotaAtual] = await Promise.all([
      buscarCotaCvm(cnpj, dataAplicacao),
      buscarCotaCvm(cnpj, isoToday())
    ]);

    el("invest-cnpj").value = formatCnpj(cnpj);
    el("invest-cota-inicial").value = formatDecimalBR(cotaAplicacao.quota, 8);
    el("invest-cota-atual").value = formatDecimalBR(cotaAtual.quota, 8);
    setCvmMessage(
      `CVM: aplicação em ${formatDateBR(cotaAplicacao.date)} e cota atual de ${formatDateBR(cotaAtual.date)}.`,
      true
    );
  } catch (error) {
    console.error(error);
    setCvmMessage(error.message || "Não foi possível buscar as cotas na CVM.");
  } finally {
    button.disabled = false;
  }
}

function appendObservation(...parts) {
  return parts
    .map(part => String(part || "").trim())
    .filter(Boolean)
    .join("\n") || null;
}

function buildObservationWithFields(baseObservacao, fields) {
  const existing = String(baseObservacao || "")
    .split(/\n|\s+\|\s+/)
    .map(part => part.trim())
    .filter(Boolean)
    .filter(part => !fields.some(field => part.toLowerCase().startsWith(`${field.label.toLowerCase()}:`)));
  const details = fields
    .filter(field => String(field.value || "").trim())
    .map(field => `${field.label}: ${String(field.value).trim()}`);
  return appendObservation(existing.join(" | "), details.join(" | "));
}

function isSchemaCacheError(error) {
  const message = String(error?.message || "").toLowerCase();
  return error?.code === "PGRST204" || message.includes("schema cache");
}

function isConstraintError(error) {
  const message = String(error?.message || "").toLowerCase();
  return error?.code === "23514" || message.includes("violates check constraint");
}

function withFundDetailsInObservations(investimento) {
  const {
    classe_fundo,
    administrador,
    saldo_atual_informado,
    cota_inicial,
    cota_atual,
    ...compatInvestimento
  } = investimento;
  return {
    ...compatInvestimento,
    tipo: "cdb",
    indexador: "cdi",
    percentual_cdi: Number(compatInvestimento.percentual_cdi || 0),
    cdi_anual_referencia: Number(compatInvestimento.cdi_anual_referencia || 0),
    observacoes: buildObservationWithFields(compatInvestimento.observacoes, [
      { label: "Tipo informado", value: "Fundo de investimento" },
      { label: "Classe do fundo", value: classe_fundo },
      { label: "Administrador/gestor", value: administrador },
      { label: "Cota da aplicação", value: cota_inicial ? formatDecimalBR(cota_inicial, 8) : "" },
      { label: "Cota atual", value: cota_atual ? formatDecimalBR(cota_atual, 8) : "" },
      { label: "Saldo atual informado", value: saldo_atual_informado ? money(saldo_atual_informado) : "" }
    ])
  };
}

function compatibleFundInsertAttempts(investimento) {
  const fallback = withFundDetailsInObservations(investimento);
  const { indexador, ...withoutIndexador } = fallback;
  return [
    fallback,
    { ...fallback, indexador: "CDI" },
    withoutIndexador
  ];
}

async function insertInvestimento(investimento) {
  const { error } = await supabase.from("investimentos").insert([investimento]);
  if (!error) return;

  if ((isSchemaCacheError(error) || isConstraintError(error)) && isFundoInvestimento(investimento)) {
    let lastError = error;
    for (const fallback of compatibleFundInsertAttempts(investimento)) {
      const { error: retryError } = await supabase.from("investimentos").insert([fallback]);
      if (!retryError) return;
      lastError = retryError;
    }
    throw lastError;
  }

  throw error;
}

function calculateCdb(investimento, endDate = isoToday()) {
  const principal = Number(investimento.valor_aplicado || 0);
  const percentualCdi = Number(investimento.percentual_cdi || 0) / 100;
  const cdiAnnual = Number(investimento.cdi_anual_referencia || 0) / 100;
  const diasCorridos = daysBetween(investimento.data_aplicacao, endDate);
  const diasUteis = businessDaysBetween(investimento.data_aplicacao, endDate);
  const dailyCdi = Math.pow(1 + cdiAnnual, 1 / 252) - 1;
  const dailyProduct = dailyCdi * percentualCdi;
  const bruto = principal * (Math.pow(1 + dailyProduct, diasUteis) - 1);
  const iofRate = diasCorridos <= 30 ? IOF_TABLE[diasCorridos] || 0 : 0;
  const iof = Math.max(0, bruto * (iofRate / 100));
  const baseIr = Math.max(0, bruto - iof);
  const irRate = irRateByDays(diasCorridos);
  const ir = baseIr * (irRate / 100);
  const liquido = principal + bruto - iof - ir;

  return {
    principal,
    diasCorridos,
    diasUteis,
    rendimentoBruto: bruto,
    iofRate,
    iof,
    irRate,
    ir,
    valorLiquido: liquido
  };
}

function investmentTypeLabel(tipo, investimento = null) {
  if (isFundoInvestimento(investimento)) return "Fundo de investimento";
  const map = {
    cdb: "CDB",
    fundo_investimento: "Fundo de investimento"
  };
  return map[String(tipo || "cdb")] || "Investimento";
}

function isFundoInvestimento(investimento) {
  const tipo = String(investimento?.tipo || "").toLowerCase();
  const observacoes = String(investimento?.observacoes || "").toLowerCase();
  const cnpjCvm = normalizeCnpjCvm(investimento?.cnpj_emissor || "");
  const nome = String(investimento?.nome || "").toLowerCase();
  return tipo === "fundo_investimento"
    || observacoes.includes("tipo informado: fundo de investimento")
    || Boolean(FUNDOS_CONHECIDOS[cnpjCvm])
    || nome.includes("reserva cofrinho");
}

function getObservationField(investimento, label) {
  const observacoes = String(investimento?.observacoes || "");
  const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = observacoes.match(new RegExp(`${escapedLabel}:\\s*([^|\\n]+)`, "i"));
  return match ? match[1].trim() : "";
}

function getFundCotaInicial(investimento) {
  return parseDecimalBR(
    investimento?.cota_inicial ||
    getObservationField(investimento, "Cota da aplicação") ||
    getObservationField(investimento, "Cota inicial")
  );
}

function getFundCotaAtual(investimento) {
  return parseDecimalBR(
    investimento?.cota_atual ||
    getObservationField(investimento, "Cota atual")
  );
}

function calculateInvestimento(investimento, endDate = isoToday()) {
  if (!isFundoInvestimento(investimento)) return calculateCdb(investimento, endDate);

  const principal = Number(investimento.valor_aplicado || 0);
  const cotaInicial = getFundCotaInicial(investimento);
  const cotaAtual = getFundCotaAtual(investimento);
  const quantidadeCotas = cotaInicial > 0 ? principal / cotaInicial : 0;
  const valorLiquido = quantidadeCotas > 0 && cotaAtual > 0 ? quantidadeCotas * cotaAtual : principal;
  const rendimentoBruto = valorLiquido - principal;

  return {
    principal,
    diasCorridos: daysBetween(investimento.data_aplicacao, endDate),
    diasUteis: businessDaysBetween(investimento.data_aplicacao, endDate),
    rendimentoBruto,
    iofRate: 0,
    iof: 0,
    irRate: 0,
    ir: 0,
    valorLiquido,
    cotaInicial,
    cotaAtual,
    quantidadeCotas
  };
}

function groupId(item) {
  return item?.produto_grupo_id || item?.id || "";
}


function principalResgatado(investimentoId) {
  return (state.resgates || [])
    .filter(r => r.investimento_id === investimentoId)
    .reduce((sum, r) => sum + Number(r.valor_principal_resgatado || 0), 0);
}

function principalDisponivel(aporte) {
  return Math.max(0, Number(aporte.valor_aplicado || 0) - principalResgatado(aporte.id));
}

function canRedeemAporte(aporte, dataResgate = isoToday()) {
  if (dataResgate < aporte.data_aplicacao) return { ok: false, reason: 'A data do resgate é anterior à aplicação' };
  if (aporte.liquidez === "diaria") return { ok: true, reason: "" };
  if (aporte.liquidez === "carencia") {
    const dataCarencia = aporte.data_carencia || addDaysISO(aporte.data_aplicacao, aporte.dias_carencia);
    if (dataCarencia && dataResgate < dataCarencia) {
      return { ok: false, reason: `Carência até ${formatDateBR(dataCarencia)}` };
    }
  }
  if (aporte.liquidez === "vencimento" && aporte.data_vencimento && dataResgate < aporte.data_vencimento) {
    return { ok: false, reason: `Resgate apenas no vencimento em ${formatDateBR(aporte.data_vencimento)}` };
  }
  return { ok: true, reason: "" };
}

function buildProductGroups() {
  const map = new Map();

  (state.investimentos || []).forEach((item) => {
    const gid = groupId(item);
    if (!map.has(gid)) {
      map.set(gid, {
        id: gid,
        base: item,
        aportes: [],
        principalAplicado: 0,
        principalDisponivel: 0,
        rendimento: 0,
        iof: 0,
        ir: 0,
        liquido: 0
      });
    }

    const group = map.get(gid);
    group.aportes.push(item);
  });

  [...map.values()].forEach((group) => {
    group.aportes.sort((a, b) => String(a.data_aplicacao).localeCompare(String(b.data_aplicacao)));
    group.base = group.aportes[0] || group.base;

    group.aportes.forEach((aporte) => {
      const disponivel = principalDisponivel(aporte);
      const proportion = Number(aporte.valor_aplicado || 0) > 0 ? disponivel / Number(aporte.valor_aplicado || 0) : 0;
      const calc = calculateInvestimento({ ...aporte, valor_aplicado: disponivel });
      group.principalAplicado += Number(aporte.valor_aplicado || 0);
      group.principalDisponivel += disponivel;
      group.rendimento += calc.rendimentoBruto;
      group.iof += calc.iof;
      group.ir += calc.ir;
      group.liquido += calc.valorLiquido;
      aporte.__principalDisponivel = disponivel;
      aporte.__resgatado = Number(aporte.valor_aplicado || 0) - disponivel;
      aporte.__proporcaoDisponivel = proportion;
    });
  });

  return [...map.values()].sort((a, b) => String(a.base.nome).localeCompare(String(b.base.nome)));
}

function buildResgatePreview(produtoGrupoId, valorPrincipal, dataResgate = isoToday()) {
  const group = buildProductGroups().find(g => g.id === produtoGrupoId);
  if (!group) return { ok: false, message: "Selecione um produto válido.", slices: [] };
  if (!valorPrincipal || valorPrincipal <= 0) return { ok: false, message: "Informe o valor principal do resgate.", slices: [] };
  if (valorPrincipal > group.principalDisponivel + 0.000001) {
    return {
      ok: false,
      message: `Valor acima do disponível neste produto: ${money(group.principalDisponivel)}.`,
      slices: []
    };
  }

  let restante = valorPrincipal;
  const slices = [];

  for (const aporte of group.aportes) {
    if (restante <= 0) break;
    const disponivel = principalDisponivel(aporte);
    if (disponivel <= 0) continue;

    const redeemCheck = canRedeemAporte(aporte, dataResgate);
    if (!redeemCheck.ok) {
      return {
        ok: false,
        message: `Este produto ainda não permite resgate. ${redeemCheck.reason}.`,
        slices: []
      };
    }

    const principal = Math.min(disponivel, restante);
    const proporcao = principal / Number(aporte.valor_aplicado || 1);
    const calcTotal = calculateInvestimento(aporte, dataResgate);
    const rendimento = calcTotal.rendimentoBruto * proporcao;
    const iof = Math.max(0, calcTotal.iof * proporcao);
    const ir = Math.max(0, calcTotal.ir * proporcao);
    const liquido = principal + rendimento - iof - ir;

    slices.push({
      aporte,
      principal,
      rendimento,
      iof,
      ir,
      liquido,
      diasCorridos: calcTotal.diasCorridos,
      iofRate: calcTotal.iofRate,
      irRate: calcTotal.irRate
    });

    restante -= principal;
  }

  const totals = slices.reduce((acc, slice) => {
    acc.principal += slice.principal;
    acc.rendimento += slice.rendimento;
    acc.iof += slice.iof;
    acc.ir += slice.ir;
    acc.liquido += slice.liquido;
    return acc;
  }, { principal: 0, rendimento: 0, iof: 0, ir: 0, liquido: 0 });

  return { ok: true, group, slices, totals };
}

function setMessage(text, success = false) {
  const msg = el("form-msg");
  msg.textContent = text || "";
  msg.style.color = success ? "#16a34a" : "#dc2626";
}

function setContaMessage(text, success = false) {
  const msg = el("conta-invest-msg");
  msg.textContent = text || "";
  msg.style.color = success ? "#16a34a" : "#dc2626";
}

function setResgateMessage(text, success = false) {
  const msg = el("resgate-msg");
  msg.textContent = text || "";
  msg.style.color = success ? "#16a34a" : "#dc2626";
}

function setCarteiraMessage(text, success = false) {
  const msg = el("carteira-msg");
  if (!msg) return;
  msg.textContent = text || "";
  msg.style.color = success ? "#16a34a" : "#dc2626";
}

function activateInvestmentTab(tabName, mode = null) {
  document.querySelectorAll(".invest-tab").forEach((button) => {
    const isActive = button.dataset.investTab === tabName &&
      (!button.dataset.investMode || button.dataset.investMode === mode);
    button.classList.toggle("active", isActive);
  });

  document.querySelectorAll(".invest-tab-panel").forEach((panel) => {
    panel.classList.toggle("hidden", panel.id !== `panel-${tabName}`);
    panel.classList.toggle("active", panel.id === `panel-${tabName}`);
  });

  if (tabName === "aplicacao") {
    setInvestmentFormMode(mode || "novo");
  }
}

function setInvestmentFormMode(mode) {
  state.formMode = mode === "aporte" ? "aporte" : "novo";
  const isAporte = state.formMode === "aporte";
  const group = el("grupo-produto-existente");
  const title = el("invest-form-title");
  const saveButton = el("btn-salvar-investimento");

  group.classList.toggle("hidden", !isAporte);
  title.textContent = isAporte ? "Novo aporte em produto existente" : "Nova aplicação";
  saveButton.textContent = isAporte ? "Salvar aporte" : "Salvar aplicação";

  if (!isAporte) {
    el("invest-produto-existente").value = "";
    el("invest-tipo-produto").disabled = false;
    el("invest-nome").disabled = false;
    el("invest-cnpj").disabled = false;
    el("invest-classe-fundo").disabled = false;
    el("invest-administrador").disabled = false;
    el("invest-cota-inicial").disabled = false;
    el("invest-cota-atual").disabled = false;
  } else {
    preencherProdutoExistente();
  }

  toggleInvestmentTypeFields();
  setMessage("");
}

function toggleInvestmentTypeFields() {
  const tipo = el("invest-tipo-produto")?.value || "cdb";
  const isFundo = tipo === "fundo_investimento";
  const grupoFundo = el("grupo-fundo");
  const cnpjLabel = el("invest-cnpj-label");
  const nome = el("invest-nome");

  if (grupoFundo) grupoFundo.classList.toggle("hidden", !isFundo);
  if (cnpjLabel) cnpjLabel.textContent = isFundo ? "CNPJ do fundo" : "CNPJ do emissor / produto";
  if (nome && !nome.value) {
    nome.placeholder = isFundo ? "Ex: Nome do fundo" : "Ex: CDB Santander Liquidez Diária";
  }

  ["invest-vencimento", "invest-liquidez", "invest-data-carencia", "invest-dias-carencia", "invest-percentual-cdi", "invest-cdi-anual"].forEach((id) => {
    const input = el(id);
    if (!input) return;
    input.closest("div")?.classList.toggle("fund-disabled-field", isFundo);
    input.disabled = isFundo;
  });

  if (isFundo) {
    el("invest-liquidez").value = "diaria";
    el("invest-percentual-cdi").value = "0";
    el("invest-cdi-anual").value = "0";
    el("invest-vencimento").value = "";
    el("invest-data-carencia").value = "";
    el("invest-dias-carencia").value = "";
    preencherFundoPorCnpj();
  } else {
    if (parsePercentBR(el("invest-percentual-cdi").value || 0) === 0) el("invest-percentual-cdi").value = "100";
    if (parsePercentBR(el("invest-cdi-anual").value || 0) === 0) el("invest-cdi-anual").value = "10,65";
  }

  toggleCarenciaFields();
}

function setupCleanMoneyInput(input) {
  if (!input) return;

  input.addEventListener("focus", () => {
    if (parseMoneyBR(input.value) === 0) {
      input.value = "";
      return;
    }
    input.select();
  });

  input.addEventListener("blur", () => {
    if (!input.value.trim()) {
      input.value = "0,00";
    }
  });
}

function setAccessAlert(text) {
  const alert = el("access-alert");
  alert.textContent = text;
  alert.classList.toggle("hidden", !text);
}

function requireInvestmentAccess() {
  return !!window.ArolixAccess?.hasInvestmentAccess(state.profile || {});
}

async function loadSession() {
  if (!(await window.ArolixSecurity.requireMfaForProtectedPage())) return false;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    window.location.href = "../login.html";
    return false;
  }

  state.user = user;

  const { data: profile } = await supabase
    .from("user_profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  state.profile = profile || null;

  if (!requireInvestmentAccess()) {
    setAccessAlert("Investimentos e CVM estão disponíveis apenas para usuários VIP.");
    ["form-investimento", "form-resgate", "lista-investimentos"].forEach((id) => {
      const node = el(id);
      if (node) node.classList.add("hidden");
    });
    document.querySelectorAll(".invest-tabs, .invest-side").forEach((node) => node.classList.add("hidden"));
    return false;
  }

  return true;
}

async function loadContas() {
  const { data, error } = await window.ArolixRuntime.selectAll(supabase
    .from("contas_bancarias")
    .select("id,nome,saldo_atual,saldo_inicial,data_saldo,tipo_conta")
    .eq("user_id", state.user.id)
    .order("nome"));

  if (error) throw error;
  state.contas = await contasComSaldoCalculado(data || []);
  renderContaOptions();
}

async function contasComSaldoCalculado(contas) {
  if (!contas.length) return [];

  const { data: movs, error } = await window.ArolixRuntime.selectAll(supabase
    .from("movimentacoes")
    .select("conta_id,tipo,valor,descricao,data")
    .eq("user_id", state.user.id));

  if (error) throw error;

  const movsPorConta = new Map();
  (movs || []).forEach((mov) => {
    if (!movsPorConta.has(mov.conta_id)) movsPorConta.set(mov.conta_id, []);
    movsPorConta.get(mov.conta_id).push(mov);
  });

  return contas.map((conta) => {
    const saldo = computeContaBalance(conta, movsPorConta.get(conta.id) || []);
    return {
      ...conta,
      saldo_calculado: Number(saldo.toFixed(2))
    };
  });
}

function computeContaBalance(conta, movs = []) {
  return window.ArolixRuntime.computeContaBalance(conta, movs);
}

function renderContaOptions() {
  const origem = el("invest-conta-origem");
  const destino = el("invest-conta-destino");
  const resgateDestino = el("resgate-conta-destino");
  origem.innerHTML = "";
  destino.innerHTML = "";
  if (resgateDestino) resgateDestino.innerHTML = "";

  const contasCorrentes = state.contas.filter(c => (c.tipo_conta || "corrente") === "corrente");
  const contasInvestimento = state.contas.filter(c => c.tipo_conta === "investimento");

  origem.append(new Option("Selecione a conta corrente", ""));
  contasCorrentes.forEach(c => origem.append(new Option(`${c.nome} — saldo calculado ${money(c.saldo_calculado ?? c.saldo_atual ?? 0)}`, c.id)));

  if (resgateDestino) {
    resgateDestino.append(new Option("Selecione a conta corrente destino", ""));
    contasCorrentes.forEach(c => resgateDestino.append(new Option(`${c.nome} — conta corrente`, c.id)));
  }

  destino.append(new Option("Selecione a conta de investimento", ""));
  contasInvestimento.forEach(c => destino.append(new Option(`💼 ${c.nome} — conta investimento`, c.id)));

  if (contasInvestimento.length === 0) {
    const opt = new Option("Crie uma conta do tipo investimento primeiro", "");
    opt.disabled = true;
    destino.append(opt);
  }

  renderContasInvestimento(contasInvestimento);
}

function renderContasInvestimento(contasInvestimento = []) {
  const list = el("lista-contas-investimento");
  if (!list) return;

  if (!contasInvestimento.length) {
    list.innerHTML = `<p class="muted">Nenhuma conta de investimento criada ainda.</p>`;
    return;
  }

  list.innerHTML = contasInvestimento.map((conta) => `
    <div class="mini-item investment-account-item">
      <div>
        <strong>${escapeHtml(conta.nome)}</strong>
        <span>Conta separada para patrimônio aplicado</span>
      </div>
      <em>Investimento</em>
    </div>
  `).join("");
}

function toggleCarenciaFields() {
  const isFundo = el("invest-tipo-produto")?.value === "fundo_investimento";
  const isCarencia = !isFundo && el("invest-liquidez").value === "carencia";
  el("grupo-carencia").classList.toggle("hidden", !isCarencia);
  if (!isCarencia) {
    el("invest-data-carencia").value = "";
    el("invest-dias-carencia").value = "";
  }
}

async function loadInvestimentos() {
  const { data, error } = await window.ArolixRuntime.selectAll(supabase
    .from("investimentos")
    .select("*")
    .eq("user_id", state.user.id)
    .order("data_aplicacao", { ascending: false }));

  if (error) throw error;
  state.investimentos = data || [];
  await loadResgates();
  renderInvestimentos();
  renderProdutoOptions();
  renderResgatePreview();
}

async function loadResgates() {
  const { data, error } = await window.ArolixRuntime.selectAll(supabase
    .from("investimento_resgates")
    .select("*")
    .eq("user_id", state.user.id)
    .order("data_resgate", { ascending: false }));

  if (error) {
    console.warn("Tabela de resgates ainda não disponível.", error);
    state.resgates = [];
    return;
  }

  state.resgates = data || [];
}

function renderProdutoOptions() {
  const produtos = buildProductGroups();
  const aporteSelect = el("invest-produto-existente");
  const resgateSelect = el("resgate-produto");

  if (aporteSelect) {
    const current = aporteSelect.value;
    aporteSelect.innerHTML = "";
    aporteSelect.append(new Option("Selecione o produto para aporte", ""));
    produtos.forEach((produto) => {
      aporteSelect.append(new Option(`${investmentTypeLabel(produto.base.tipo, produto.base)} — ${produto.base.nome} — disponível ${money(produto.principalDisponivel)}`, produto.id));
    });
    aporteSelect.value = produtos.some(p => p.id === current) ? current : "";
  }

  if (resgateSelect) {
    const current = resgateSelect.value;
    resgateSelect.innerHTML = "";
    resgateSelect.append(new Option("Selecione o produto", ""));
    produtos
      .filter(p => p.principalDisponivel > 0)
      .forEach((produto) => {
        resgateSelect.append(new Option(`${investmentTypeLabel(produto.base.tipo, produto.base)} — ${produto.base.nome} — disponível ${money(produto.principalDisponivel)}`, produto.id));
      });
    resgateSelect.value = produtos.some(p => p.id === current) ? current : "";
  }
}

function preencherProdutoExistente() {
  const produtoId = el("invest-produto-existente").value;
  if (!produtoId) {
    el("invest-nome").disabled = false;
    el("invest-tipo-produto").disabled = false;
    el("invest-cnpj").disabled = false;
    el("invest-classe-fundo").disabled = false;
    el("invest-administrador").disabled = false;
    el("invest-cota-inicial").disabled = false;
    el("invest-cota-atual").disabled = false;
    if (state.formMode === "aporte") {
      el("invest-nome").value = "";
      el("invest-cnpj").value = "";
      el("invest-classe-fundo").value = "";
      el("invest-administrador").value = "";
      el("invest-cota-inicial").value = "";
      el("invest-cota-atual").value = "";
    }
    toggleInvestmentTypeFields();
    return;
  }

  const produto = buildProductGroups().find(p => p.id === produtoId);
  if (!produto) return;
  const base = produto.base;

  el("invest-tipo-produto").value = isFundoInvestimento(base) ? "fundo_investimento" : (base.tipo || "cdb");
  el("invest-nome").value = base.nome || "";
  el("invest-cnpj").value = formatCnpj(base.cnpj_emissor || "");
  el("invest-classe-fundo").value = base.classe_fundo || getObservationField(base, "Classe do fundo");
  el("invest-administrador").value = base.administrador || getObservationField(base, "Administrador/gestor");
  el("invest-cota-inicial").value = "";
  el("invest-cota-atual").value = formatDecimalBR(getFundCotaAtual(base), 8);
  el("invest-vencimento").value = base.data_vencimento || "";
  el("invest-liquidez").value = base.liquidez || "diaria";
  el("invest-data-carencia").value = base.data_carencia || "";
  el("invest-dias-carencia").value = base.dias_carencia || "";
  el("invest-percentual-cdi").value = String(base.percentual_cdi || 100).replace(".", ",");
  el("invest-cdi-anual").value = String(base.cdi_anual_referencia || 10.65).replace(".", ",");
  el("invest-conta-destino").value = base.conta_investimento_id || "";
  el("invest-tipo-produto").disabled = true;
  el("invest-nome").disabled = true;
  el("invest-cnpj").disabled = true;
  el("invest-classe-fundo").disabled = true;
  el("invest-administrador").disabled = true;
  el("invest-cota-inicial").disabled = false;
  el("invest-cota-atual").disabled = false;
  toggleInvestmentTypeFields();
}

async function criarContaInvestimento() {
  if (!requireInvestmentAccess()) return;

  const button = el("btn-criar-conta-investimento");
  const nome = el("nova-conta-investimento-nome").value.trim();

  if (!nome) {
    setContaMessage("Informe o nome da conta de investimento.");
    return;
  }

  button.disabled = true;
  setContaMessage("");

  try {
    const conta = {
      id: uid(),
      user_id: state.user.id,
      nome,
      saldo_inicial: 0,
      saldo_atual: 0,
      data_saldo: isoToday(),
      tipo_conta: "investimento"
    };

    const { error } = await supabase
      .from("contas_bancarias")
      .insert([conta]);

    if (error) throw error;

    el("nova-conta-investimento-nome").value = "";
    await loadContas();
    setContaMessage("Conta de investimento criada.", true);
  } catch (error) {
    console.error(error);
    setContaMessage(error.message || "Erro ao criar conta de investimento.");
  } finally {
    button.disabled = false;
  }
}


function accountName(id) {
  return state.contas.find(c => c.id === id)?.nome || "-";
}

// O extrato usa eventos efetivos, não o resgatado acumulado de cada aporte.
function investmentStatementEntries(grupo, resgates = state.resgates) {
  const ids = new Set(grupo.aportes.map(aporte => aporte.id));
  const aportes = grupo.aportes.map(aporte => ({
    id: `aporte-${aporte.id}`, data: aporte.data_aplicacao, tipo: "aporte",
    principal: Number(aporte.valor_aplicado || 0), liquido: null,
    rendimento: null, impostos: null
  }));
  const retiradas = resgates.filter(resgate => ids.has(resgate.investimento_id)).map(resgate => ({
    id: `resgate-${resgate.id}`, data: resgate.data_resgate, tipo: "resgate",
    principal: Number(resgate.valor_principal_resgatado || 0),
    liquido: resgate.valor_liquido == null ? null : Number(resgate.valor_liquido),
    rendimento: resgate.rendimento_bruto == null ? null : Number(resgate.rendimento_bruto),
    impostos: Number(resgate.iof || 0) + Number(resgate.ir || 0)
  }));
  return [...aportes, ...retiradas].sort((a, b) =>
    String(b.data).localeCompare(String(a.data)) || a.id.localeCompare(b.id));
}

function investmentStatementRange(mode, { month, year, start, end }) {
  if (mode === "all") return { start: "", end: "" };
  if (mode === "month" && /^\d{4}-(0[1-9]|1[0-2])$/.test(month || "")) {
    const [y, m] = month.split("-").map(Number);
    return { start: `${month}-01`, end: `${month}-${new Date(y, m, 0).getDate()}` };
  }
  if (mode === "year" && /^\d{4}$/.test(year || "")) {
    return { start: `${year}-01-01`, end: `${year}-12-31` };
  }
  const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || "") &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if (mode === "custom" && validDate(start) && validDate(end) && start <= end) return { start, end };
  return null;
}

function investmentStatementPage(entries, range, tipo = "all", requestedPage = 1) {
  const filtered = entries.filter(entry => (!range.start || entry.data >= range.start) &&
    (!range.end || entry.data <= range.end) && (tipo === "all" || entry.tipo === tipo));
  const pages = Math.max(1, Math.ceil(filtered.length / 10));
  const page = Math.max(1, Math.min(requestedPage, pages));
  return {
    rows: filtered.slice((page - 1) * 10, page * 10), page, pages, count: filtered.length,
    aportes: filtered.filter(entry => entry.tipo === "aporte").reduce((sum, entry) => sum + entry.principal, 0),
    resgates: filtered.filter(entry => entry.tipo === "resgate").reduce((sum, entry) => sum + entry.principal, 0)
  };
}

function mountInvestmentStatement(card, grupo) {
  const root = card.querySelector(".investment-statement");
  const today = isoToday();
  root.innerHTML = `
    <summary>Ver extrato <span>Movimentações por período</span></summary>
    <div class="statement-content">
      <div class="statement-filters">
        <label>Período<select data-filter="mode"><option value="month">Mês</option><option value="year">Ano</option><option value="custom">Personalizado</option><option value="all">Todo o histórico</option></select></label>
        <label data-period="month">Mês de referência<input type="month" data-filter="month" value="${today.slice(0, 7)}"></label>
        <label data-period="year" hidden>Ano de referência<input type="number" min="1900" max="9999" data-filter="year" value="${today.slice(0, 4)}"></label>
        <label data-period="custom" hidden>De<input type="date" data-filter="start" value="${today.slice(0, 7)}-01"></label>
        <label data-period="custom" hidden>Até<input type="date" data-filter="end" value="${today}"></label>
        <label>Movimentação<select data-filter="type"><option value="all">Todas</option><option value="aporte">Aportes</option><option value="resgate">Resgates</option></select></label>
      </div>
      <div class="statement-results" aria-live="polite"></div>
    </div>`;
  let page = 1;
  const entries = investmentStatementEntries(grupo);
  const value = name => root.querySelector(`[data-filter="${name}"]`).value;
  const render = () => {
    const mode = value("mode");
    root.querySelectorAll("[data-period]").forEach(field => { field.hidden = field.dataset.period !== mode; });
    const range = investmentStatementRange(mode, { month: value("month"), year: value("year"), start: value("start"), end: value("end") });
    const results = root.querySelector(".statement-results");
    if (!range) {
      results.innerHTML = '<p role="alert" class="statement-empty">Informe um período válido. A data inicial não pode ser posterior à final.</p>';
      return;
    }
    const result = investmentStatementPage(entries, range, value("type"), page);
    page = result.page;
    const rows = result.rows.map(entry => {
      const aporte = entry.tipo === "aporte" ? grupo.aportes.find(item => `aporte-${item.id}` === entry.id) : null;
      const calc = aporte ? calculateInvestimento({ ...aporte, valor_aplicado: principalDisponivel(aporte) }) : null;
      const position = aporte ? `<details class="statement-position"><summary>Posição atual</summary><p>Principal disponível: ${money(principalDisponivel(aporte))}<br>Líquido estimado hoje: ${money(calc.valorLiquido)}<br>${isFundoInvestimento(aporte) ? `Cota atual: ${formatDecimalBR(calc.cotaAtual, 8) || "—"}<br>Cotas disponíveis: ${formatDecimalBR(calc.quantidadeCotas, 8) || "—"}` : `IOF/IR estimados: ${calc.iofRate}% / ${calc.irRate}%`}</p></details>` : "";
      return `<tr>
      <td>${formatDateBR(entry.data)}</td><td><span class="statement-kind ${entry.tipo}">${entry.tipo === "aporte" ? "Aporte" : "Resgate"}</span>${position}</td>
      <td>${money(entry.principal)}</td><td>${entry.rendimento == null ? "—" : money(entry.rendimento)}</td>
      <td>${entry.impostos == null ? "—" : money(entry.impostos)}</td><td>${entry.liquido == null ? "—" : money(entry.liquido)}</td>
    </tr>`;
    }).join("");
    results.innerHTML = `
      <div class="statement-totals"><div><span>Aportes no filtro</span><strong>${money(result.aportes)}</strong></div><div><span>Principal resgatado no filtro</span><strong>${money(result.resgates)}</strong></div></div>
      <p class="statement-help">${range.start ? `${formatDateBR(range.start)} a ${formatDateBR(range.end)}` : "Todo o histórico"} · ${result.count} registro(s). Os saldos do resumo são atuais e não mudam com o filtro.</p>
      ${result.count ? `<div class="aportes-table-wrap" tabindex="0" role="region" aria-label="Tabela do extrato de ${escapeHtml(grupo.base.nome)}"><table class="aportes-table statement-table"><caption>Extrato de ${escapeHtml(grupo.base.nome)} · mais recentes primeiro</caption><thead><tr><th scope="col">Data</th><th scope="col">Movimento</th><th scope="col">Principal</th><th scope="col">Rendimento realizado</th><th scope="col">IOF + IR</th><th scope="col">Líquido resgatado</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="statement-empty">Nenhuma movimentação neste período. Selecione outro mês ou “Todo o histórico”.</p>'}
      <p class="statement-help">Resgates que utilizam mais de um aporte aparecem separados por aporte de origem. Rendimentos e impostos são os registrados no resgate; não representam a rentabilidade do período.</p>
      <div class="statement-pagination"><span>${result.count ? (page - 1) * 10 + 1 : 0}–${Math.min(page * 10, result.count)} de ${result.count}</span><button type="button" class="btn-secondary" data-page="prev" ${page === 1 ? "disabled" : ""}>Anterior</button><span>Página ${page} de ${result.pages}</span><button type="button" class="btn-secondary" data-page="next" ${page === result.pages ? "disabled" : ""}>Próxima</button></div>`;
  };
  root.addEventListener("change", event => {
    if (!event.target.matches("[data-filter]")) return;
    page = 1;
    render();
  });
  root.addEventListener("click", event => {
    const button = event.target.closest("[data-page]");
    if (!button || button.disabled) return;
    page += button.dataset.page === "next" ? 1 : -1;
    render();
    root.querySelector(`[data-page="${button.dataset.page}"]`).focus();
  });
  render();
}

function renderInvestimentos() {
  const list = el("lista-investimentos");
  list.innerHTML = "";

  const grupos = buildProductGroups();

  if (grupos.length === 0) {
    list.innerHTML = "<p>Nenhuma aplicação cadastrada ainda.</p>";
  }

  const totals = {
    aplicado: 0,
    rendimento: 0,
    iof: 0,
    ir: 0,
    liquido: 0
  };

  grupos.forEach((grupo) => {
    const item = grupo.base;
    const isFundo = isFundoInvestimento(item);
    totals.aplicado += grupo.principalDisponivel;
    totals.rendimento += grupo.rendimento;
    totals.iof += grupo.iof;
    totals.ir += grupo.ir;
    totals.liquido += grupo.liquido;

    const card = document.createElement("article");
    card.className = "invest-card";
    const tipoLabel = investmentTypeLabel(item.tipo, item);
    const classeFundo = item.classe_fundo || getObservationField(item, "Classe do fundo");
    const administradorFundo = item.administrador || getObservationField(item, "Administrador/gestor") || item.instituicao;
    const indicadorProduto = isFundo
      ? escapeHtml(classeFundo || "Fundo")
      : `${Number(item.percentual_cdi || 0).toLocaleString("pt-BR")}% do CDI`;
    card.innerHTML = `
      <div class="invest-product-heading">
        <span class="pill">${tipoLabel} • ${indicadorProduto}</span>
        <h3>${escapeHtml(item.nome)}</h3>
        <p><strong>Instituição:</strong> ${escapeHtml(item.instituicao || "-")}</p>
        <p>${grupo.aportes.length} aporte(s) · Conta: ${escapeHtml(accountName(item.conta_investimento_id))}</p>
      </div>
      <details class="invest-product-details">
        <summary>Informações do produto e atualização</summary>
        <p><strong>CNPJ:</strong> ${formatCnpj(item.cnpj_emissor)}</p>
        ${isFundo ? `<p><strong>Classe:</strong> ${escapeHtml(classeFundo || "-")} • <strong>Administrador:</strong> ${escapeHtml(administradorFundo || "-")}</p>` : ""}
        <p><strong>Aportes:</strong> ${grupo.aportes.length}${!isFundo ? ` • <strong>Vencimento:</strong> ${formatDateBR(item.data_vencimento)}` : ""}</p>
        ${!isFundo && item.liquidez === "carencia" ? `<p><strong>Carência:</strong> ${formatDateBR(item.data_carencia)}${item.dias_carencia ? ` • ${Number(item.dias_carencia)} dias` : ""}</p>` : ""}
        <p><strong>Destino:</strong> ${escapeHtml(accountName(item.conta_investimento_id))}</p>
        ${isFundo ? `
          <div class="fund-balance-update">
            <div>
              <strong>Cotas pela CVM</strong>
              <span>Atualiza cota de aplicação e cota atual pelo CNPJ do fundo.</span>
            </div>
            <button class="btn-secondary btn-atualizar-cotas-cvm" type="button" data-produto-id="${escapeHtml(grupo.id)}">Atualizar pela CVM</button>
          </div>
          <p class="fund-note">O rendimento do fundo é calculado por quantidade de cotas vezes a cota atual oficial da CVM.</p>
        ` : ""}
        ${item.observacoes ? `<p><strong>Obs.:</strong> ${escapeHtml(item.observacoes)}</p>` : ""}
      </details>
      <div class="invest-meta" aria-label="Posição atual do investimento">
        <div><span>Principal disponível</span><strong>${money(grupo.principalDisponivel)}</strong></div>
        <div><span>Rendimento bruto</span><strong class="${grupo.rendimento >= 0 ? "positive" : "negative"}">${money(grupo.rendimento)}</strong></div>
        <div><span>IOF estimado</span><strong class="negative">${money(grupo.iof)}</strong></div>
        <div><span>IR estimado</span><strong class="negative">${money(grupo.ir)}</strong></div>
        <div><span>Total aportado</span><strong>${money(grupo.principalAplicado)}</strong></div>
        <div><span>Líquido estimado</span><strong>${money(grupo.liquido)}</strong></div>
      </div>
      <details class="investment-statement"></details>
    `;
    list.appendChild(card);
    mountInvestmentStatement(card, grupo);
  });

  el("total-aplicado").textContent = money(totals.aplicado);
  el("total-rendimento").textContent = money(totals.rendimento);
  el("total-iof").textContent = money(totals.iof);
  el("total-ir").textContent = money(totals.ir);
  el("total-liquido").textContent = money(totals.liquido);
}

async function atualizarCotasFundoPelaCvm(produtoId) {
  if (!requireInvestmentAccess()) return;

  const button = [...document.querySelectorAll(".btn-atualizar-cotas-cvm")]
    .find(element => element.dataset.produtoId === produtoId);
  const group = buildProductGroups().find(g => g.id === produtoId);

  if (!group) {
    setCarteiraMessage("Produto não encontrado.");
    return;
  }

  const cnpj = normalizeCnpjCvm(group.base.cnpj_emissor);
  if (cnpj.length !== 14) {
    setCarteiraMessage("Este fundo não possui CNPJ válido para consulta na CVM.");
    return;
  }

  if (button) button.disabled = true;
  setCarteiraMessage("Consultando cotas oficiais da CVM...");

  try {
    const cotaAtual = await buscarCotaCvm(cnpj, isoToday());
    const updates = await Promise.all(group.aportes.map(async (aporte) => {
      const cotaInicial = getFundCotaInicial(aporte) > 0
        ? { quota: getFundCotaInicial(aporte), date: aporte.data_aplicacao }
        : await buscarCotaCvm(cnpj, aporte.data_aplicacao);
      const observacoes = buildObservationWithFields(aporte.observacoes, [
        { label: "Tipo informado", value: "Fundo de investimento" },
        { label: "Classe do fundo", value: aporte.classe_fundo || getObservationField(aporte, "Classe do fundo") },
        { label: "Administrador/gestor", value: aporte.administrador || getObservationField(aporte, "Administrador/gestor") || aporte.instituicao },
        { label: "Cota da aplicação", value: formatDecimalBR(cotaInicial.quota, 8) },
        { label: "Data cota aplicação", value: formatDateBR(cotaInicial.date) },
        { label: "Cota atual", value: formatDecimalBR(cotaAtual.quota, 8) },
        { label: "Data cota atual", value: formatDateBR(cotaAtual.date) }
      ]);

      const payload = {
        cnpj_emissor: cnpj,
        cota_inicial: Number(cotaInicial.quota),
        cota_atual: Number(cotaAtual.quota),
        observacoes
      };

      const result = await supabase
        .from("investimentos")
        .update(payload)
        .eq("id", aporte.id)
        .eq("user_id", state.user.id);

      if (!result.error || !isSchemaCacheError(result.error)) return result;

      return supabase
        .from("investimentos")
        .update({ observacoes })
        .eq("id", aporte.id)
        .eq("user_id", state.user.id);
    }));

    const updateError = updates.find(result => result.error)?.error;
    if (updateError) throw updateError;

    await loadInvestimentos();
    setCarteiraMessage(`Cotas atualizadas pela CVM. Cota atual de ${formatDateBR(cotaAtual.date)}.`, true);
  } catch (error) {
    console.error(error);
    setCarteiraMessage(error.message || "Erro ao atualizar cotas pela CVM.");
  } finally {
    if (button) button.disabled = false;
  }
}

async function recalcConta(contaId) {
  if (!contaId) return;

  const { data: conta, error: contaError } = await supabase
    .from("contas_bancarias")
    .select("saldo_inicial,data_saldo")
    .eq("id", contaId)
    .eq("user_id", state.user.id)
    .maybeSingle();

  if (contaError) throw contaError;
  if (!conta) throw new Error('Conta não encontrada para recalcular o saldo.');
  const saldoInicial = Number(conta?.saldo_inicial || 0);
  const dataSaldo = conta?.data_saldo || null;

  const { data: movs, error } = await window.ArolixRuntime.selectAll(supabase
    .from("movimentacoes")
    .select("tipo,valor,descricao,data")
    .eq("conta_id", contaId)
    .eq("user_id", state.user.id));

  if (error) throw error;

  const saldo = computeContaBalance({ saldo_inicial: saldoInicial, data_saldo: dataSaldo }, movs || []);

  const { error: updateError } = await supabase
    .from("contas_bancarias")
    .update({ saldo_atual: Number(saldo.toFixed(2)) })
    .eq("id", contaId)
    .eq("user_id", state.user.id);
  if (updateError) throw updateError;
}

async function registrarTransferenciaInvestimento(investimento, origemId, destinoId) {
  return window.ArolixRuntime.transfer(supabase, {
    id: uid(), origem: origemId, destino: destinoId, valor: investimento.valor_aplicado,
    data: investimento.data_aplicacao,
    descricao: `Aplicação ${investmentTypeLabel(investimento.tipo, investimento)} — ${investimento.nome}`
  });
}

async function registrarTransferenciaResgate({ produtoNome, valorLiquido, dataResgate, origemId, destinoId }) {
  return window.ArolixRuntime.transfer(supabase, {
    id: uid(), origem: origemId, destino: destinoId, valor: valorLiquido,
    data: dataResgate, descricao: `Resgate investimento — ${produtoNome}`
  });
}

function renderResgatePreview() {
  const previewEl = el("resgate-preview");
  if (!previewEl) return;

  const produtoId = el("resgate-produto").value;
  const valor = parseMoneyBR(el("resgate-valor").value);
  const dataResgate = el("resgate-data").value || isoToday();
  const preview = buildResgatePreview(produtoId, valor, dataResgate);

  if (!produtoId || !valor) {
    previewEl.innerHTML = "Selecione um produto e informe o valor para estimar líquido, IOF e IR.";
    previewEl.classList.remove("preview-error");
    return;
  }

  if (!preview.ok) {
    previewEl.innerHTML = escapeHtml(preview.message);
    previewEl.classList.add("preview-error");
    return;
  }

  previewEl.classList.remove("preview-error");
  previewEl.innerHTML = `
    <div class="preview-grid">
      <div><span>Principal resgatado</span><strong>${money(preview.totals.principal)}</strong></div>
      <div><span>Rendimento bruto</span><strong>${money(preview.totals.rendimento)}</strong></div>
      <div><span>IOF estimado</span><strong>${money(preview.totals.iof)}</strong></div>
      <div><span>IR estimado</span><strong>${money(preview.totals.ir)}</strong></div>
      <div><span>Líquido estimado</span><strong>${money(preview.totals.liquido)}</strong></div>
    </div>
    <p>Estimativa feita aporte por aporte, usando primeiro os aportes mais antigos.</p>
  `;
}

async function handleSubmit(event) {
  event.preventDefault();
  if (!requireInvestmentAccess()) return;

  const button = event.submitter || event.target.querySelector('[type="submit"]');
  if (!button || button.disabled) return;
  button.disabled = true;
  setMessage("");
  let persisted = false;

  try {
    const nome = el("invest-nome").value.trim();
    const produtoExistenteId = state.formMode === "aporte" ? (el("invest-produto-existente").value || null) : null;
    const produtoExistente = produtoExistenteId
      ? buildProductGroups().find(p => p.id === produtoExistenteId)
      : null;
    const tipoProduto = produtoExistente
      ? (isFundoInvestimento(produtoExistente.base) ? "fundo_investimento" : (produtoExistente.base.tipo || "cdb"))
      : (el("invest-tipo-produto").value || "cdb");
    const isFundo = tipoProduto === "fundo_investimento";
    const valor = parseMoneyBR(el("invest-valor").value);
    const dataAplicacao = el("invest-data").value;
    const origemId = el("invest-conta-origem").value || null;
    const destinoId = el("invest-conta-destino").value || null;
    const gerarTransferencia = el("invest-gerar-transferencia").checked;
    const liquidez = el("invest-liquidez").value;
    const diasCarencia = Number(el("invest-dias-carencia").value || 0);
    const dataCarencia = el("invest-data-carencia").value || addDaysISO(dataAplicacao, diasCarencia);

    if (!nome || !valor || valor <= 0 || !dataAplicacao) {
      throw new Error("Informe nome, valor e data da aplicação.");
    }

    if (state.formMode === "aporte" && !produtoExistente) {
      throw new Error("Selecione o produto que receberá este aporte.");
    }

    if (!isFundo && liquidez === "carencia" && !dataCarencia && !diasCarencia) {
      throw new Error("Informe a data fim da carência ou a quantidade de dias de carência.");
    }

    if (gerarTransferencia && (!origemId || !destinoId)) {
      throw new Error("Para gerar a transferência, selecione conta origem e conta de investimento.");
    }

    if (gerarTransferencia && origemId === destinoId) {
      throw new Error("Conta origem e destino precisam ser diferentes.");
    }

    if (!destinoId || state.contas.find(c => c.id === destinoId)?.tipo_conta !== 'investimento') {
      throw new Error('Selecione uma conta de investimento para guardar esta aplicação.');
    }
    if (gerarTransferencia && state.contas.find(c => c.id === origemId)?.tipo_conta === 'investimento') {
      throw new Error('Selecione uma conta corrente para a origem da aplicação.');
    }
    if (!isFundo && liquidez === 'vencimento' && !el('invest-vencimento').value) {
      throw new Error('Informe o vencimento desta aplicação.');
    }
    if (!isFundo && el('invest-vencimento').value && el('invest-vencimento').value < dataAplicacao) {
      throw new Error('O vencimento não pode ser anterior à aplicação.');
    }
    if (!isFundo && liquidez === 'carencia' && dataCarencia < dataAplicacao) {
      throw new Error('A carência não pode terminar antes da aplicação.');
    }

    const classeFundo = isFundo ? (el("invest-classe-fundo").value.trim() || null) : null;
    const administrador = isFundo ? (el("invest-administrador").value.trim() || null) : null;
    const cnpjFundo = isFundo ? normalizeCnpjCvm(el("invest-cnpj").value) : normalizeCnpj(el("invest-cnpj").value);
    let cotaInicial = isFundo ? parseDecimalBR(el("invest-cota-inicial").value) : 0;
    let cotaAtual = isFundo ? parseDecimalBR(el("invest-cota-atual").value) : 0;

    if (isFundo && cnpjFundo.length !== 14) {
      throw new Error("Informe um CNPJ de fundo válido.");
    }

    if (isFundo) {
      setCvmMessage("Validando CNPJ e cotas oficiais na CVM...");
      const [cotaAplicacaoCvm, cotaAtualCvm] = await Promise.all([
        buscarCotaCvm(cnpjFundo, dataAplicacao),
        buscarCotaCvm(cnpjFundo, isoToday())
      ]);
      cotaInicial = Number(cotaAplicacaoCvm.quota);
      cotaAtual = Number(cotaAtualCvm.quota || cotaAplicacaoCvm.quota);
      el("invest-cnpj").value = formatCnpj(cnpjFundo);
      el("invest-cota-inicial").value = formatDecimalBR(cotaInicial, 8);
      el("invest-cota-atual").value = formatDecimalBR(cotaAtual, 8);
      setCvmMessage(
        `CNPJ validado na CVM. Cota da aplicação em ${formatDateBR(cotaAplicacaoCvm.date)} e cota atual de ${formatDateBR(cotaAtualCvm.date)}.`,
        true
      );
    }

    if (isFundo && (!cotaInicial || cotaInicial <= 0)) {
      throw new Error("Não encontrei cota oficial para esse CNPJ na CVM. Confira se o CNPJ é de um fundo de investimento.");
    }

    const observacoes = isFundo
      ? buildObservationWithFields(el("invest-observacoes").value.trim(), [
          { label: "Tipo informado", value: "Fundo de investimento" },
          { label: "Classe do fundo", value: classeFundo },
          { label: "Administrador/gestor", value: administrador },
          { label: "Cota da aplicação", value: formatDecimalBR(cotaInicial, 8) },
          { label: "Cota atual", value: cotaAtual ? formatDecimalBR(cotaAtual, 8) : formatDecimalBR(cotaInicial, 8) }
        ])
      : (el("invest-observacoes").value.trim() || null);
    const investimento = {
      id: uid(),
      user_id: state.user.id,
      produto_grupo_id: produtoExistente ? produtoExistente.id : null,
      tipo: tipoProduto,
      indexador: isFundo ? "manual" : "cdi",
      nome,
      instituicao: produtoExistente?.base.instituicao
        || (isFundo && el('invest-administrador').value.trim())
        || state.contas.find(c => c.id === destinoId)?.nome || 'Instituição não informada',
      cnpj_emissor: cnpjFundo,
      valor_aplicado: Number(valor.toFixed(2)),
      data_aplicacao: dataAplicacao,
      data_vencimento: isFundo ? null : (el("invest-vencimento").value || null),
      percentual_cdi: isFundo ? 0 : parsePercentBR(el("invest-percentual-cdi").value || 100, 100),
      cdi_anual_referencia: isFundo ? 0 : parsePercentBR(el("invest-cdi-anual").value || 0),
      liquidez: isFundo ? "diaria" : liquidez,
      data_carencia: !isFundo && liquidez === "carencia" ? dataCarencia : null,
      dias_carencia: !isFundo && liquidez === "carencia" && diasCarencia > 0 ? diasCarencia : null,
      classe_fundo: classeFundo,
      administrador,
      cota_inicial: cotaInicial || null,
      cota_atual: cotaAtual || cotaInicial || null,
      conta_origem_id: origemId,
      conta_investimento_id: destinoId,
      observacoes,
      status: "ativo"
    };

    if (!investimento.produto_grupo_id) {
      investimento.produto_grupo_id = investimento.id;
    }

    await insertInvestimento(investimento);
    let transferenciaId = null;
    try {
      if (gerarTransferencia) {
        transferenciaId = await registrarTransferenciaInvestimento(investimento, origemId, destinoId);
        const { error: linkError } = await supabase
          .from('investimentos').update({ transferencia_id: transferenciaId })
          .eq('id', investimento.id).eq('user_id', state.user.id);
        if (linkError) throw linkError;
      }
      persisted = true;
    } catch (transferError) {
      const { error: deleteError } = await supabase.from('investimentos').delete()
        .eq('id', investimento.id).eq('user_id', state.user.id);
      if (deleteError) throw new Error('Não foi possível concluir nem desfazer a aplicação. Reabra a carteira antes de tentar novamente.');
      if (transferenciaId) await window.ArolixRuntime.deleteTransfer(supabase, transferenciaId);
      throw transferError;
    }

    event.target.reset();
    el("invest-produto-existente").value = "";
    el("invest-tipo-produto").value = "cdb";
    el("invest-tipo-produto").disabled = false;
    el("invest-nome").disabled = false;
    el("invest-cnpj").disabled = false;
    el("invest-classe-fundo").disabled = false;
    el("invest-administrador").disabled = false;
    el("invest-classe-fundo").value = "";
    el("invest-administrador").value = "";
    el("invest-cota-inicial").value = "";
    el("invest-cota-atual").value = "";
    setCvmMessage("");
    el("invest-valor").value = "0,00";
    el("invest-data").value = isoToday();
    el("invest-percentual-cdi").value = "100";
    el("invest-cdi-anual").value = "10,65";
    el("invest-gerar-transferencia").checked = true;
    toggleInvestmentTypeFields();
    setInvestmentFormMode(state.formMode);

    if (gerarTransferencia) await Promise.all([recalcConta(origemId), recalcConta(destinoId)]);
    await loadContas();
    await loadInvestimentos();
    setMessage("Aplicação salva com sucesso.", true);
  } catch (error) {
    console.error(error);
    setMessage(persisted ? 'Aplicação salva. Reabra a carteira para atualizar os saldos; não repita o aporte.' : (error.message || 'Erro ao salvar aplicação.'));
  } finally {
    button.disabled = false;
  }
}

async function handleResgateSubmit(event) {
  event.preventDefault();
  if (!requireInvestmentAccess()) return;

  const button = event.submitter || event.target.querySelector('[type="submit"]');
  if (!button || button.disabled) return;
  button.disabled = true;
  setResgateMessage("");
  let persisted = false;

  try {
    const produtoId = el("resgate-produto").value;
    const valor = parseMoneyBR(el("resgate-valor").value);
    const dataResgate = el("resgate-data").value || isoToday();
    const contaDestinoId = el("resgate-conta-destino").value || null;
    const observacoes = el("resgate-observacoes").value.trim() || null;
    const preview = buildResgatePreview(produtoId, valor, dataResgate);

    if (!preview.ok) throw new Error(preview.message);
    if (!contaDestinoId) throw new Error("Selecione a conta corrente que vai receber o resgate.");
    if (state.contas.find(c => c.id === contaDestinoId)?.tipo_conta === 'investimento') {
      throw new Error('Selecione uma conta corrente para receber o resgate.');
    }

    const contaInvestimentoId = preview.group.base.conta_investimento_id;
    if (!contaInvestimentoId) throw new Error("Este produto não possui conta de investimento destino.");

    const rows = preview.slices.map((slice) => ({
      id: uid(),
      user_id: state.user.id,
      investimento_id: slice.aporte.id,
      produto_grupo_id: preview.group.id,
      data_resgate: dataResgate,
      valor_bruto_solicitado: Number(valor.toFixed(2)),
      valor_principal_resgatado: Number(slice.principal.toFixed(2)),
      rendimento_bruto: Number(slice.rendimento.toFixed(2)),
      iof: Number(slice.iof.toFixed(2)),
      ir: Number(slice.ir.toFixed(2)),
      valor_liquido: Number(slice.liquido.toFixed(2)),
      conta_destino_id: contaDestinoId,
      transferencia_id: null,
      observacoes
    }));

    const { error } = await supabase.from("investimento_resgates").insert(rows);
    if (error) throw error;

    let transferenciaId = null;
    try {
      transferenciaId = await registrarTransferenciaResgate({
        produtoNome: preview.group.base.nome,
        valorLiquido: preview.totals.liquido,
        dataResgate,
        origemId: contaInvestimentoId,
        destinoId: contaDestinoId
      });

      const { error: linkError } = await supabase
        .from("investimento_resgates")
        .update({ transferencia_id: transferenciaId })
        .in("id", rows.map(r => r.id))
        .eq("user_id", state.user.id);
      if (linkError) throw linkError;
      persisted = true;
    } catch (transferError) {
      const { error: deleteError } = await supabase
        .from("investimento_resgates")
        .delete()
        .in("id", rows.map(r => r.id))
        .eq("user_id", state.user.id);
      if (deleteError) throw new Error('Não foi possível concluir nem desfazer o resgate. Reabra a carteira antes de tentar novamente.');
      if (transferenciaId) await window.ArolixRuntime.deleteTransfer(supabase, transferenciaId);
      throw transferError;
    }

    event.target.reset();
    el("resgate-data").value = isoToday();
    el("resgate-valor").value = "0,00";

    await Promise.all([recalcConta(contaInvestimentoId), recalcConta(contaDestinoId)]);
    await loadContas();
    await loadInvestimentos();
    setResgateMessage("Resgate registrado com sucesso.", true);
  } catch (error) {
    console.error(error);
    setResgateMessage(persisted ? 'Resgate salvo. Reabra a carteira para atualizar os saldos; não repita o resgate.' : (error.message || 'Erro ao registrar resgate.'));
  } finally {
    button.disabled = false;
  }
}

async function boot() {
  el("btn-voltar").onclick = () => { window.location.href = "../app.html"; };
  el("btn-sair").onclick = async () => {
    await supabase.auth.signOut();
    window.location.href = "../login.html";
  };
  el("btn-recarregar").onclick = async () => {
    await loadContas();
    await loadInvestimentos();
  };
  el("btn-criar-conta-investimento").onclick = criarContaInvestimento;
  el("btn-buscar-cotas-cvm").onclick = buscarCotasFormulario;
  el("lista-investimentos").addEventListener("click", (event) => {
    const button = event.target.closest(".btn-atualizar-cotas-cvm");
    if (!button) return;
    atualizarCotasFundoPelaCvm(button.dataset.produtoId);
  });
  el("form-investimento").addEventListener("submit", handleSubmit);
  el("form-resgate").addEventListener("submit", handleResgateSubmit);
  el("invest-produto-existente").addEventListener("change", preencherProdutoExistente);
  el("invest-tipo-produto").addEventListener("change", toggleInvestmentTypeFields);
  el("invest-cnpj").addEventListener("input", handleCnpjInput);
  el("invest-liquidez").addEventListener("change", toggleCarenciaFields);
  document.querySelectorAll(".invest-tab").forEach((button) => {
    button.addEventListener("click", () => {
      activateInvestmentTab(button.dataset.investTab, button.dataset.investMode || null);
    });
  });
  setupCleanMoneyInput(el("invest-valor"));
  setupCleanMoneyInput(el("resgate-valor"));
  ["resgate-produto", "resgate-valor", "resgate-data"].forEach((id) => {
    el(id).addEventListener("input", renderResgatePreview);
    el(id).addEventListener("change", renderResgatePreview);
  });
  el("invest-data").value = isoToday();
  el("resgate-data").value = isoToday();
  toggleCarenciaFields();
  activateInvestmentTab("carteira");

  try {
    const ok = await loadSession();
    if (!ok) return;
    await loadContas();
    await loadInvestimentos();
  } catch (error) {
    console.error(error);
    setAccessAlert(
      "Não foi possível carregar o módulo. Verifique se a migration de investimentos foi aplicada no Supabase."
    );
  }
}

document.addEventListener("DOMContentLoaded", boot);
