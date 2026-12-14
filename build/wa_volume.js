// build/wa_volume.js - Preenche a QUANTIDADE de disparos (MKT.wa_dia: dia, enviadas, entregues)
// lendo o analytics de mensagens das 2 contas oficiais (WABAs) direto no graph.facebook.com.
// Roda no GitHub Actions, sem computador. Complementa o whatsapp_custo.js (que so cuida do CUSTO).
//
// Fonte: GET /{waba-id}?fields=analytics.start(UNIX).end(UNIX).granularity(DAY)
//   -> analytics.data_points: [{start, end, sent, delivered}]  (sent=enviadas, delivered=entregues)
// Soma as 2 WABAs por dia. Mantem o historico anterior ao primeiro dia buscado.
//
// MODOS (env WA_VOL_MODE):
//   "apply" (PADRAO): reescreve MKT.wa_dia de DESDE em diante.
//   "dump" : so mostra o que faria, nao grava.
// Segredo: META_TOKEN (mesmo do meta_ads). Precisa de permissao de WhatsApp na conta.

const fs = require('fs');
const path = require('path');

const TOKEN = process.env.META_TOKEN;
const MODE = (process.env.WA_VOL_MODE || 'apply').toLowerCase();
const GRAPH = 'https://graph.facebook.com/v21.0';
const HTML = path.join(__dirname, '..', 'comercial.html');

// As 2 contas oficiais (portfolios). Pode sobrescrever por env WA_WABAS="id1,id2".
const WABAS = (process.env.WA_WABAS || '1449224473733724,1439724318263670')
  .split(',').map(s => s.trim()).filter(Boolean);

// A partir de quando reescrever o wa_dia (mantem o historico antes disso).
const DESDE = (process.env.WA_VOL_DESDE || '2026-11-01').trim(); // YYYY-MM-DD

const agora = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16);
const diaDe = unix => new Date(unix * 1000).toISOString().slice(0, 10);

async function graph(pathq) {
  const sep = pathq.indexOf('?') >= 0 ? '&' : '?';
  const url = GRAPH + pathq + sep + 'access_token=' + encodeURIComponent(TOKEN);
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  const j = await r.json();
  if (j.error) throw new Error('Meta API (' + (j.error.code || '?') + '): ' + j.error.message);
  return j;
}

function carregaBloco(lines, nome) {
  const idx = lines.findIndex(l => l.indexOf('window.' + nome + '=') === 0);
  if (idx < 0) throw new Error('nao achei window.' + nome);
  const obj = JSON.parse(lines[idx].replace(new RegExp('^window\\.' + nome + '='), '').replace(/;\s*$/, ''));
  return { idx, obj };
}

async function main() {
  if (!TOKEN) throw new Error('Falta segredo META_TOKEN');
  const inicio = Math.floor(new Date(DESDE + 'T00:00:00Z').getTime() / 1000);
  const fim = Math.floor(Date.now() / 1000);

  // Descobre TODAS as contas-mae (WABAs) dos dois negocios e soma o analytics de cada uma
  // (o analytics da WABA ja agrega todos os numeros dela). Nao depende de IDs fixos.
  const BUSINESSES = ['2419165905193341', '144548844017936'];
  const nomeConta = {};
  let contas = [];
  for (const b of BUSINESSES) {
    for (const edge of ['owned_whatsapp_business_accounts', 'client_whatsapp_business_accounts']) {
      try {
        const r = await graph('/' + b + '/' + edge + '?fields=id,name&limit=200');
        for (const w of (r.data || [])) { contas.push(String(w.id)); nomeConta[w.id] = w.name || w.id; }
      } catch (e) { console.log('  ' + b + '/' + edge + ': ' + e.message); }
    }
  }
  // tambem as atribuidas diretamente ao usuario do sistema
  try {
    const r = await graph('/me/assigned_whatsapp_business_accounts?fields=id,name&limit=200');
    for (const w of (r.data || [])) { contas.push(String(w.id)); nomeConta[w.id] = w.name || w.id; }
  } catch (e) { /* ignora */ }
  contas = [...new Set(contas)];
  if (!contas.length) { contas = WABAS.slice(); console.log('usando IDs fixos (nenhuma WABA descoberta)'); }
  else console.log('WABAs descobertas: ' + contas.length + ' -> ' + contas.map(c => c + '(' + (nomeConta[c] || '?') + ')').join(', '));

  // mapa dia -> [enviadas, entregues] somando as contas
  const porDia = {};
  const erros = [];
  for (const waba of contas) {
    console.log('== WABA ' + waba + ' ==');
    const q = '/' + waba + '?fields=analytics.start(' + inicio + ').end(' + fim + ').granularity(DAY)';
    try {
      const j = await graph(q);
      const pts = (j.analytics && j.analytics.data_points) || [];
      console.log('  data_points: ' + pts.length);
      for (const p of pts) {
        const d = diaDe(p.start);
        if (!porDia[d]) porDia[d] = [0, 0];
        porDia[d][0] += Number(p.sent || 0);
        porDia[d][1] += Number(p.delivered || 0);
      }
    } catch (e) { console.log('  FALHOU: ' + e.message); erros.push(waba + ': ' + e.message); }
  }

  // Descoberta: se nada veio, lista o que o token CONSEGUE enxergar (pra saber se e escopo ou asset).
  if (!Object.keys(porDia).length) {
    console.log('--- DESCOBERTA (o que o token alcanca) ---');
    try { const me = await graph('/me?fields=id,name'); console.log('  token user: ' + me.name + ' (' + me.id + ')'); } catch (e) { console.log('  /me falhou: ' + e.message); }
    try { const p = await graph('/me/permissions'); const ok = ((p.data||[]).filter(x=>x.status==='granted').map(x=>x.permission)); console.log('  permissoes do token: ' + (ok.length?ok.join(', '):'(nenhuma listada)')); } catch (e) { console.log('  /me/permissions: ' + e.message); }
    for (const b of ['2419165905193341', '144548844017936']) {
      try { const r = await graph('/' + b + '?fields=id,name'); console.log('  negocio ' + b + ': OK (' + r.name + ')'); } catch (e) { console.log('  negocio ' + b + ': ' + e.message); }
    }
    for (const w of WABAS) {
      try { const r = await graph('/' + w + '?fields=id,name'); console.log('  WABA ' + w + ' (basico): OK (' + (r.name||'sem nome') + ')'); } catch (e) { console.log('  WABA ' + w + ' (basico): ' + e.message); }
    }
    for (const edge of ['assigned_whatsapp_business_accounts', 'whatsapp_business_accounts']) {
      try {
        const r = await graph('/me/' + edge + '?fields=id,name&limit=50');
        const arr = (r.data || []).map(w => w.id + '/' + (w.name || 'sem nome'));
        console.log('  /me/' + edge + ' (' + arr.length + '): ' + arr.join(' | '));
      } catch (e) { console.log('  /me/' + edge + ': ' + e.message); }
    }
    for (const b of ['2419165905193341', '144548844017936']) {
      for (const edge of ['owned_whatsapp_business_accounts', 'client_whatsapp_business_accounts']) {
        try {
          const r = await graph('/' + b + '/' + edge + '?fields=id,name&limit=50');
          const arr = (r.data || []).map(w => w.id + '/' + (w.name || 'sem nome'));
          console.log('  ' + b + ' ' + edge + ' (' + arr.length + '): ' + arr.join(' | '));
        } catch (e) { console.log('  ' + b + ' ' + edge + ': ' + e.message); }
      }
    }
    try {
      const b = await graph('/me/businesses?fields=id,name,owned_whatsapp_business_accounts{id,name},client_whatsapp_business_accounts{id,name}&limit=50');
      const arr = (b.data || []);
      console.log('  negocios acessiveis: ' + arr.length);
      for (const n of arr) {
        const own = ((n.owned_whatsapp_business_accounts || {}).data || []).map(w => w.id + '/' + w.name);
        const cli = ((n.client_whatsapp_business_accounts || {}).data || []).map(w => w.id + '/' + w.name);
        console.log('   - ' + n.name + ' (' + n.id + ') | WABAs proprias: [' + own.join(' , ') + '] | clientes: [' + cli.join(' , ') + ']');
      }
    } catch (e) { console.log('  /me/businesses falhou: ' + e.message); }
    throw new Error('Token sem acesso de WhatsApp as WABAs pedidas. ' + erros.join(' | '));
  }

  const dias = Object.keys(porDia).sort();
  const novas = dias.map(d => [d, porDia[d][0], porDia[d][1]]);
  const totEnv = novas.reduce((a, r) => a + r[1], 0);
  const totEnt = novas.reduce((a, r) => a + r[2], 0);
  console.log('Dias lidos: ' + novas.length + ' | enviadas=' + totEnv + ' entregues=' + totEnt);
  if (novas.length) console.log('  primeiro: ' + JSON.stringify(novas[0]) + ' | ultimo: ' + JSON.stringify(novas[novas.length - 1]));

  if (MODE === 'dump') { console.log('MODO CONFERENCIA: nada gravado.'); return; }
  if (!novas.length) { console.log('Nenhum dia retornado: nada reescrito (preserva o que ja tem).'); return; }

  const lines = fs.readFileSync(HTML, 'utf8').split('\n');
  const M = carregaBloco(lines, 'MKT');
  const antigos = (M.obj.wa_dia || []).filter(r => String(r[0]) < DESDE);
  const novoArr = antigos.concat(novas).sort((a, b) => String(a[0]).localeCompare(String(b[0])));

  const igual = JSON.stringify(M.obj.wa_dia) === JSON.stringify(novoArr);
  if (igual) { console.log('Sem mudanca no wa_dia: nada reescrito.'); return; }
  M.obj.wa_dia = novoArr;
  M.obj.wa_dia_cols = ['dia', 'enviadas', 'entregues'];
  M.obj.wa_vol_gerado = agora();
  lines[M.idx] = 'window.MKT=' + JSON.stringify(M.obj) + ';';
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log('OK: MKT.wa_dia atualizado (' + novoArr.length + ' linhas, ate ' + novoArr[novoArr.length - 1][0] + '). wa_vol_gerado=' + M.obj.wa_vol_gerado);
}
main().catch(e => { console.error('ERRO:', e.message); process.exit(1); });
