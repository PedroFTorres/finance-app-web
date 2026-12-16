const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
const helpers = source.slice(source.indexOf('function sanitizeFileName('), source.indexOf('let IS_SAVING_COMPROVANTES'));
const pdf = name => ({ name, type: 'application/pdf', size: 250 });

function setup(options = {}) {
  const row = { id: 'entry', user_id: 'owner', baixado: true, valor: 100, data: '2026-10-01',
    data_baixa: '2026-10-03', conta_id: 'bank', categoria_id: 'category', recorrencia_id: 'series',
    comprovantes: [], ...options.row };
  const uploads = [], removed = [], updates = [], queries = [];
  let sequence = 0;
  const ctx = vm.createContext({
    console, Date, Error, JSON, STATE: { user: { id: 'owner' } },
    COMPROVANTES_BUCKET: 'comprovantes', MAX_COMPROVANTE_BYTES: 10 * 1024 * 1024,
    hasFinancialAccess: () => options.access !== false, uid: () => `uuid-${++sequence}`,
    supabase: {
      storage: { from(bucket) {
        assert.equal(bucket, 'comprovantes');
        return {
          async upload(filePath, file, config) {
            uploads.push({ path: filePath, file, config });
            return { error: uploads.length === options.failUpload ? new Error('Upload falhou') : null };
          },
          async remove(paths) { removed.push(...paths); return { error: null }; }
        };
      } },
      from(table) {
        assert.ok((options.partial ? ['movimentacoes'] : ['receitas', 'despesas']).includes(table));
        const filters = []; let patch;
        return {
          select() { return this; },
          update(value) { patch = value; updates.push(value); return this; },
          eq(key, value) { filters.push([key, value]); return this; },
          is(key, value) { filters.push([key, value]); return this; },
          ilike(key, value) { filters.push([key, value]); return this; },
          async maybeSingle() {
            queries.push({ table, filters, patch });
            if (patch && options.conflict) return { data: null, error: null };
            if (patch && options.failSave) return { data: null, error: new Error('Gravação falhou') };
            const matches = filters.every(([key, value]) => key === 'comprovantes'
              ? (value === null ? row[key] == null : JSON.stringify(row[key]) === value)
              : key === 'descricao' && value.startsWith('%')
                ? row[key]?.toLowerCase().includes(value.slice(1, -1).toLowerCase())
                : row[key] === value);
            if (!matches) return { data: null, error: null };
            if (patch) Object.assign(row, JSON.parse(JSON.stringify(patch)));
            return { data: JSON.parse(JSON.stringify(row)), error: null };
          }
        };
      }
    }
  });
  vm.runInContext(helpers, ctx);
  return { ctx, row, uploads, removed, updates, queries,
    append: (tipo, files) => ctx.appendComprovantesLancamento(tipo, 'entry', files, options.partial) };
}

for (const tipo of ['receita', 'despesa']) {
  test(`anexar após baixa em ${tipo} não altera valores, datas, conta ou recorrência`, async () => {
    const f = setup(); const original = { ...f.row };
    const result = await f.append(tipo, [pdf('comprovante.pdf')]);
    assert.equal(result.length, 1);
    assert.equal(f.row.comprovantes.length, 1);
    for (const key of Object.keys(original).filter(key => key !== 'comprovantes')) assert.equal(f.row[key], original[key]);
    assert.deepEqual(Object.keys(f.updates[0]).sort(), ['comprovante_nome', 'comprovante_path', 'comprovante_uploaded_at', 'comprovantes']);
    assert.ok(f.uploads[0].path.startsWith(`owner/${tipo}/entry/`));
    assert.equal(f.uploads[0].config.upsert, false);
    assert.ok(f.queries.every(query => query.filters.some(([key, value]) => key === 'user_id' && value === 'owner')));
  });
}

test('mantém comprovantes anteriores e compatibilidade com anexo legado', async () => {
  for (const row of [{ comprovantes: [{ path: 'old.pdf', nome: 'Anterior.pdf' }] },
    { comprovante_path: 'old.pdf', comprovante_nome: 'Anterior.pdf' }]) {
    const f = setup({ row });
    await f.append('despesa', [pdf('novo.pdf')]);
    assert.equal(f.row.comprovantes.length, 2);
    assert.equal(f.row.comprovante_path, 'old.pdf');
    assert.equal(f.row.comprovantes[0].nome, 'Anterior.pdf');
    assert.deepEqual(f.removed, []);
  }
});

test('falha no segundo upload remove somente o arquivo novo já enviado', async () => {
  const f = setup({ failUpload: 2 });
  await assert.rejects(f.append('despesa', [pdf('a.pdf'), pdf('b.pdf')]), /Upload falhou/);
  assert.deepEqual(f.removed, [f.uploads[0].path]);
  assert.equal(f.updates.length, 0);
});

for (const option of ['failSave', 'conflict']) {
  test(`${option}: preserva os anexos anteriores e limpa novos uploads não vinculados`, async () => {
    const f = setup({ [option]: true, row: { comprovantes: [{ path: 'old.pdf', nome: 'Anterior' }] } });
    await assert.rejects(f.append('despesa', [pdf('novo.pdf')]));
    assert.deepEqual(f.removed, [f.uploads[0].path]);
    assert.equal(f.row.comprovantes.length, 1);
    assert.equal(f.row.comprovantes[0].path, 'old.pdf');
  });
}

test('valida todos os arquivos antes de enviar: tipo, tamanho e seleção vazia', async () => {
  for (const files of [[], [pdf('ok.pdf'), { name: 'bad.exe', type: 'application/octet-stream', size: 20 }],
    [{ ...pdf('grande.pdf'), size: 10485761 }]]) {
    const f = setup();
    await assert.rejects(f.append('despesa', files));
    assert.equal(f.uploads.length, 0);
    assert.equal(f.updates.length, 0);
  }
});

test('bloqueia acesso sem plano, lançamento de outro dono ou baixa cancelada', async () => {
  for (const option of [{ access: false }, { row: { user_id: 'other' } }, { row: { baixado: false } }]) {
    const f = setup(option);
    await assert.rejects(f.append('despesa', [pdf('novo.pdf')]));
    assert.equal(f.uploads.length, 0);
    assert.equal(f.updates.length, 0);
  }
});

test('arquivos com o mesmo nome recebem caminhos únicos', async () => {
  const f = setup();
  await f.append('despesa', [pdf('recibo.pdf'), pdf('recibo.pdf')]);
  assert.notEqual(f.uploads[0].path, f.uploads[1].path);
  assert.equal(f.row.comprovantes.length, 2);
});

const partialRow = { tipo: 'debito', lancamento_id: null, descricao: 'Fornecedor (Baixa parcial, restante R$ 80,00)' };

test('anexa depois à movimentação da baixa parcial, sem atualizar o lançamento original', async () => {
  for (const [tipo, movimento] of [['despesa', 'debito'], ['receita', 'credito']]) {
    const f = setup({ partial: true, row: {
      ...partialRow, tipo: movimento, comprovantes: [{ path: 'anterior.pdf', nome: 'Anterior.pdf' }]
    } });
    const original = { ...f.row };
    await f.append(tipo, [pdf('parcela.pdf')]);
    assert.equal(f.row.comprovantes.length, 2);
    assert.equal(f.row.comprovantes[0].path, 'anterior.pdf');
    assert.match(f.uploads[0].path, /^owner\/baixa-parcial\/entry\//);
    assert.deepEqual(Object.keys(f.updates[0]), ['comprovantes']);
    const { comprovantes: _anexos, ...dados } = f.row;
    const { comprovantes: _anteriores, ...antes } = original;
    assert.deepEqual(dados, antes);
    assert.ok(f.queries.every(query => query.table === 'movimentacoes' &&
      query.filters.some(([key, value]) => key === 'user_id' && value === 'owner')));
  }
});

test('rejeita movimentação de outro usuário, baixa total e movimento sem baixa parcial', async () => {
  for (const patch of [{ user_id: 'other' }, { lancamento_id: 'total' }, { descricao: 'Transferência' }, { tipo: 'credito' }]) {
    const f = setup({ partial: true, row: { ...partialRow, ...patch } });
    await assert.rejects(f.append('despesa', [pdf('parcela.pdf')]), /baixa não foi encontrada/);
    assert.equal(f.uploads.length, 0);
  }
});

test('conflito ao anexar em baixa parcial não apaga comprovantes anteriores', async () => {
  const f = setup({ partial: true, conflict: true, row: {
    ...partialRow, comprovantes: [{ path: 'anterior.pdf' }]
  } });
  await assert.rejects(f.append('despesa', [pdf('novo.pdf')]), /outra janela/);
  assert.deepEqual(f.removed, [f.uploads[0].path]);
  assert.deepEqual(f.row.comprovantes, [{ path: 'anterior.pdf' }]);
});

function confirmBaixa({ failUpload = false, failUpdate = false, total = false } = {}) {
  const start = source.indexOf('document.getElementById("confirmar-baixa")?.addEventListener');
  const end = source.indexOf('document.getElementById("juros-baixa")\n  ?.addEventListener', start);
  const nodes = { 'data-baixa': {value:'2026-12-16'}, 'valor-pago-baixa': {value:total ? '100' : '20'},
    'juros-baixa': {value:'0'}, 'desconto-baixa': {value:'0'}, 'conta-baixa-select': {value:'bank'},
    'modal-baixa': {classList:{add(){}}} };
  const writes = [], fileCalls = [], removidos = [], alerts = [];
  let run;
  nodes['confirmar-baixa'] = { addEventListener(_name, handler) { run = handler; } };
  const ctx = vm.createContext({
    console:{error(){}}, alert:message=>alerts.push(message), document:{getElementById:id=>nodes[id]},
    BAIXA_ATUAL:{tipo:'despesa',lancamento:{id:'original',valor:100,descricao:'Fornecedor'}}, IS_BAIXANDO:false,
    STATE:{user:{id:'owner'},contas:[]}, uid:()=> 'movimento-1',
    parseMoneyValue:Number, fmtMoney:String, isContaInvestimento:()=>false,
    getComprovanteFiles:()=>[pdf('parcela.pdf')],validateComprovanteFile:()=>{},resetComprovanteInput:()=>{},
    friendlySaveError:error=>error.message, ContasService:{recalc:async()=>{}},
    App:{refreshLancamentos:async()=>{},renderExtrato:async()=>{}},
    uploadComprovantesBaixa:async (_files,tipo,id)=>{
      fileCalls.push({tipo,id});
      if(failUpload) throw new Error('PDF não enviado');
      return [{path:'owner/parcela.pdf',nome:'parcela.pdf'}];
    },
    removeComprovantes:async paths=>removidos.push(...paths),
    supabase:{from(table){
      return {select(){return this;},eq(){return this;},limit:async()=>({data:[]}),
        maybeSingle:async()=>({data:{id:'original',valor:100,baixado:false},error:null}),
        insert:async value=>{writes.push({op:'insert',table,value});return {error:null};},
        update(value){writes.push({op:'update',table,value});return this;},
        delete(){writes.push({op:'delete',table});return this;},
        then(resolve){return Promise.resolve({error:failUpdate && writes.length === 2 ? new Error('Saldo não salvo') : null}).then(resolve);}
      };
    }}
  });
  vm.runInContext(source.slice(start,end), ctx);
  return {run,writes,fileCalls,removidos,alerts};
}

test('nova baixa parcial guarda anexos no pagamento, e só o saldo restante no lançamento', async () => {
  const f=confirmBaixa();
  await f.run();
  assert.deepEqual(f.fileCalls,[{tipo:'baixa-parcial',id:'movimento-1'}]);
  assert.equal(f.writes[0].value[0].comprovantes[0].path,'owner/parcela.pdf');
  assert.equal(f.writes[0].value[0].baixa_parcial_lancamento_id,'original');
  assert.equal(f.writes[1].value.valor,80);
  assert.equal(f.writes[1].value.comprovantes,undefined);
  assert.equal(f.alerts.length,0);
});

test('a quitação final mantém o PDF no lançamento e fora das baixas parciais', async () => {
  const f=confirmBaixa({total:true});
  await f.run();
  assert.deepEqual(f.fileCalls,[{tipo:'despesa',id:'original'}]);
  assert.equal(f.writes[0].value[0].comprovantes,undefined);
  assert.equal(f.writes[1].value.comprovantes.length,1);
});

test('falha no PDF não grava pagamento; falha no saldo desfaz movimento e limpa anexo novo', async () => {
  const semUpload=confirmBaixa({failUpload:true});
  await semUpload.run();
  assert.equal(semUpload.writes.length,0);
  assert.deepEqual(semUpload.alerts,['PDF não enviado']);
  const semSaldo=confirmBaixa({failUpdate:true});
  await semSaldo.run();
  assert.ok(semSaldo.writes.some(write=>write.op==='delete' && write.table==='movimentacoes'));
  assert.deepEqual(semSaldo.removidos,['owner/parcela.pdf']);
  assert.deepEqual(semSaldo.alerts,['Saldo não salvo']);
});
