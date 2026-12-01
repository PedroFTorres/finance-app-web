const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
test('página principal explica a solução, preserva canonical e não exige JavaScript para SEO',()=>{
  const html=read('index.html');
  assert.equal(html,read('vendas.html'));
  assert.match(html,/<title>Arolix \| Aplicativo de controle financeiro pessoal<\/title>/);
  assert.equal((html.match(/<h1>/g)||[]).length,1);
  assert.match(html,/<h1>Aplicativo de controle financeiro\./);
  assert.match(html,/href="aplicativo-controle-financeiro-como-escolher.html"/);
  assert.match(html,/APLICATIVO DE CONTROLE FINANCEIRO PESSOAL/);
  for(const text of ['receitas e despesas','contas a pagar e a receber','cartão de crédito','por categoria'])assert.ok(html.toLowerCase().includes(text));
  assert.match(html,/<link rel="canonical" href="https:\/\/arolix.com.br\/">/);
  assert.match(html,/<meta name="robots" content="index, follow/);
  assert.doesNotMatch(html,/name="keywords"|noindex|aggregateRating|reviewCount/);
});
test('dados estruturados descrevem somente o aplicativo e a oferta reais',()=>{
  const html=read('index.html');
  const data=JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(data['@context'],'https://schema.org');
  const website=data['@graph'].find(item=>item['@type']==='WebSite');
  assert.equal(website.name,'Arolix');assert.equal(website.url,'https://arolix.com.br/');
  const app=data['@graph'].find(item=>item['@type']==='WebApplication');
  assert.equal(app.applicationCategory,'FinanceApplication');assert.equal(app.offers.price,'19.90');
  assert.equal(app.offers.priceCurrency,'BRL');assert.match(app.offers.description,/30 dias/);
  assert.match(app.offers.description,/Investimentos e consulta CVM não inclusos/);
  assert.ok(html.includes('19,90'));assert.ok(html.includes('5 dias'));
});
test('oferta pública, planos e checkout mantêm o mesmo preço de 19,90',()=>{
  for(const file of ['index.html','vendas.html','controle-cartao-credito.html','como-controlar-compras-parceladas.html','como-organizar-contas-do-mes.html','como-controlar-gastos-por-categoria.html','upgrade.html','premium-access-client.js']){
    const source=read(file);
    assert.match(source,/19,90/,file);
    assert.doesNotMatch(source,/(?<!\d)9[,.]90(?!\d)/,file);
  }
  assert.match(read('supabase/functions/asaas-create-checkout/index.ts'),/const PLAN_VALUE = 19\.90;/);
  assert.match(read('supabase/functions/asaas-create-checkout/index.ts'),/const PLAN_DAYS = 30;/);
});
test('sitemap divulga somente páginas canônicas e robots permite ler noindex e recursos',()=>{
  const xml=read('sitemap.xml'),robots=read('robots.txt');
  assert.match(xml,/xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9"/);
  const urls=Array.from(xml.matchAll(/<loc>(.*?)<\/loc>/g),match=>match[1]);
  assert.deepEqual(urls,['https://arolix.com.br/','https://arolix.com.br/blog/','https://arolix.com.br/controle-cartao-credito.html','https://arolix.com.br/como-controlar-compras-parceladas.html','https://arolix.com.br/como-organizar-contas-do-mes.html','https://arolix.com.br/como-controlar-gastos-por-categoria.html','https://arolix.com.br/planilha-de-controle-financeiro-pessoal.html','https://arolix.com.br/orcamento-familiar.html','https://arolix.com.br/regra-50-30-20.html','https://arolix.com.br/aplicativo-controle-financeiro-como-escolher.html']);
  for(const url of urls){
    const pathname=new URL(url).pathname;
    const file=pathname.slice(1)+(pathname.endsWith('/')?'index.html':'');
    assert.ok(fs.existsSync(path.join(root,file)));
    assert.ok(read(file).includes('<link rel="canonical" href="'+url+'">'));
  }
  assert.match(robots,/Sitemap: https:\/\/arolix.com.br\/sitemap.xml/);
  assert.match(robots,/User-agent: \*\nAllow: \//);
  assert.doesNotMatch(robots,/Disallow: \/(?:$|app.html|login.html|vendas.css|vendas.js)/m);
});
test('página de cartão e guia têm conteúdo distinto, links reais e dados estruturados honestos',()=>{
  for(const file of ['controle-cartao-credito.html','como-controlar-compras-parceladas.html','como-organizar-contas-do-mes.html','como-controlar-gastos-por-categoria.html']){
    const html=read(file);
    assert.equal((html.match(/<h1>/g)||[]).length,1);
    assert.match(html,/<meta name="robots" content="index, follow/);
    assert.doesNotMatch(html,/aggregateRating|reviewCount|name="keywords"|src="[^"]*supabase/);
    const data=JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    assert.ok(data['@graph'].some(item=>item['@type']==='BreadcrumbList'));
    assert.ok(read('blog/index.html').includes('href="/'+file+'"'));
    assert.match(html,/href="login.html"/);
    assert.match(html,/5 dias/);assert.match(html,/19,90/);assert.match(html,/30 dias/);
  }
  assert.match(read('controle-cartao-credito.html'),/href="como-controlar-compras-parceladas.html"/);
  assert.match(read('como-controlar-compras-parceladas.html'),/href="controle-cartao-credito.html"/);
  assert.match(read('como-controlar-compras-parceladas.html'),/https:\/\/www.bcb.gov.br/);
});
test('blog reúne os guias nas URLs existentes e está ligado ao menu, à home e aos artigos',()=>{
  const home=read('index.html'), blog=read('blog/index.html');
  assert.match(home, /href="\/blog\/">Blog<\/a>/);
  assert.match(home, /href="\/blog\/">Ver todos os artigos/);
  assert.equal((home.match(/class="resource-card"/g)||[]).length,3);
  assert.match(blog, /<meta name="robots" content="index, follow/);
  assert.match(blog, /<title>Finanças pessoais:/);
  assert.match(blog, /<h1>Finanças pessoais <em>na prática\./);
  for(const topic of ['contas','gastos','cartao']){
    assert.ok(blog.includes('href="#'+topic+'"'));
    assert.ok(blog.includes('id="'+topic+'"'));
  }
  assert.doesNotMatch(blog, /<script\b/);
  for(const article of ['planilha-de-controle-financeiro-pessoal.html','como-organizar-contas-do-mes.html','como-controlar-gastos-por-categoria.html','como-controlar-compras-parceladas.html','controle-cartao-credito.html']){
    assert.ok(blog.includes('href="/'+article+'"'),article);
    assert.ok(read(article).includes('href="/blog/">Blog</a>'),article);
  }
});
test('guias de cartão oferecem exemplos distintos e encaminham para a planilha',()=>{
  const cartao=read('controle-cartao-credito.html');
  const parcelas=read('como-controlar-compras-parceladas.html');
  assert.match(cartao, /id="controle-na-pratica"[\s\S]*?R\$ 800[\s\S]*?href="planilha-de-controle-financeiro-pessoal\.html"/);
  assert.match(parcelas, /Como saber se uma nova parcela cabe no orçamento\?[\s\S]*?R\$ 620[\s\S]*?href="planilha-de-controle-financeiro-pessoal\.html"/);
  const article=JSON.parse(parcelas.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1])['@graph'][0];
  assert.ok(parcelas.includes('property="article:modified_time" content="'+article.dateModified+'"'));
  assert.ok(parcelas.includes('Atualizado em <time datetime="'+article.dateModified+'"'));
});
test('guia de orçamento familiar tem navegação, dados estruturados e exemplo coerente',()=>{
  const file='orcamento-familiar.html', html=read(file);
  assert.match(html, /<title>Orçamento familiar:/);
  assert.equal((html.match(/<h1>/g)||[]).length,1);
  assert.ok(read('blog/index.html').includes('href="/'+file+'"'));
  assert.match(html, /href="planilha-de-controle-financeiro-pessoal\.html"/);
  const data=JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(data['@graph'][0].mainEntityOfPage,'https://arolix.com.br/'+file);
  for(const [,id] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(html.includes('id="'+id+'"'),id);
  const values=Array.from(html.matchAll(/<td class="numeric">R\$ ([\d.]+),00<\/td>/g), match=>Number(match[1].replaceAll('.','')));
  assert.equal(values.length,8);
  const [income,...budget]=values;
  const remainder=budget.pop(), total=budget.pop();
  assert.equal(budget.reduce((sum,value)=>sum+value,0),total);
  assert.equal(income-total,remainder);
});
test('telas internas e autenticação não disputam a busca com a página pública',()=>{
  for(const file of ['app.html','cartao.html','login.html','offline.html','pagamento-retorno.html','perfil.html','reset.html','upgrade.html','investimentos/index.html','capitalizacao/index.html']){
    const html=read(file);
    assert.equal((html.match(/name="robots"/g)||[]).length,1,file);
    assert.match(html,/<meta name="robots" content="noindex, follow">/,file);
  }
});
