const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const read = file => fs.readFileSync(path.join(root,file),'utf8');
const file = 'aplicativo-controle-financeiro-como-escolher.html';
const html = read(file);

test('guia comercial tem intenção de escolha e identidade SEO própria', () => {
  assert.equal((html.match(/<h1>/g)||[]).length,1);
  assert.match(html,/<h1>Aplicativo de controle financeiro: <em>como escolher/);
  assert.match(html,/<a href="\/">aplicativo de controle financeiro Arolix<\/a>/);
  assert.match(html,new RegExp(`<link rel="canonical" href="https://arolix.com.br/${file.replaceAll('.','\\.')}">`));
  const schemas = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m=>JSON.parse(m[1]));
  assert.equal(schemas[0]['@graph'][0]['@type'],'Article');
  assert(!schemas.some(schema=>JSON.stringify(schema).includes('aggregateRating')));
  assert.match(html,/não é um ranking independente/);
  assert(read('blog/index.html').includes(`href="/${file}"`));
  assert(read('sitemap.xml').includes(`https://arolix.com.br/${file}`));
  assert(read('public-analytics.js').includes(`'/${file}'`));
});

test('guia oferece cadastro e plano sem prometer recursos indisponíveis', () => {
  assert((html.match(/href="login.html"/g)||[]).length >= 3);
  assert.match(html,/href="upgrade.html"/);
  assert.match(html,/5 dias de teste/);
  assert.match(html,/R\$ 19,90 por 30 dias/);
  assert.match(html,/Não há plano gratuito permanente/);
  assert.match(html,/não há conexão automática com bancos/);
  assert.match(html,/Não prometemos notificações de vencimento/);
  assert.match(html,/não equivale a um aplicativo nativo/);
});

test('atalhos e links internos do guia resolvem para destinos existentes', () => {
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]));
  for(const [,href] of html.matchAll(/\bhref="([^"]+)"/g)) {
    if(href.startsWith('#')) { assert(ids.has(href.slice(1)),href); continue; }
    if(/^https?:/.test(href)) continue;
    const target = href.split(/[?#]/)[0].replace(/^\//,'');
    if(target) assert(fs.existsSync(path.join(root,target)),href);
  }
  for(const keyword of ['aplicativo de controle financeiro','app de controle financeiro','controle financeiro pessoal']) assert(html.toLowerCase().includes(keyword));
  const research = read('docs/pesquisa-app-financeiro-2026-11-30.txt');
  for(const config of ['Brasil','Portuguese','rede Google','11/2025 a 10/2026','Não somar']) assert(research.includes(config));
});
