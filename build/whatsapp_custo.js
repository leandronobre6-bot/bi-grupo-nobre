// build/whatsapp_custo.js - Religa o custo do WhatsApp (MKT.whatsapp_pago) lendo a API do Meta
// (conversation_analytics) das 2 contas WABA do Grupo Nobre. Roda no GitHub Actions (alcanca graph.facebook.com).
// MODO (env WA_MODE): "dump" (PADRAO: so mostra) | "apply" (reescreve MKT.whatsapp_pago e wa_meses).
// Segredo: META_TOKEN (precisa de permissao whatsapp_business_management/_messaging). WABAs: env WA_WABAS (virgula).
// REPO PUBLICO: so numeros agregados por mes.

const fs = require('fs');
const path = require('path');
const MODE = (process.env.WA_MODE || 'dump').toLowerCase();
const TOKEN = process.env.META_TOKEN;
const GRAPH = 'https://graph.facebook.com/v21.0';
const HTML = path.join(__dirname, '..', 'comercial.html');
// WABAs conhecidas das 2 contas oficiais principais (Nobreplay 92559-1349 e Nobre Educacao 92515-8598),
// confirmadas no Gerenciador de Negocios. Servem de base caso a descoberta automatica ainda nao propague.
const WABAS_PADRAO = ['2144414286468905', '2074058869892455'];
const WABAS_ENV = (process.env.WA_WABAS || WABAS_PADRAO.join(',')).split(',').map(s => s.trim()).filter(Boolean);
const BUSINESSES = (process.env.WA_BUSINESSES || '2419165905193341,144548844017936').split(',').map(s => s.trim()).filter(Boolean);
const DESDE_YM = process.env.WA_DESDE || '2026-05';

const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
async function graph(pathq) {
  const sep = pathq.indexOf('?') < 0 ? '?' : '&';
  const url = GRAPH + pathq + sep + 'access_token=' + encodeURIComponent(TOKEN);
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, j };
}
function carregaBloco(lines, nome) {
  const idx = lines.findIndex(l => l.indexOf('window.' + nome + '=') === 0);
  if (idx < 0) throw new Error('nao achei window.' + nome);
  const obj = JSON.parse(lines[idx].replace(new RegExp('^window\\.' + nome + '='), '').replace(/;\s*$/, ''));
  return { idx, obj };
}
const ymDe = sec => { const d = new Date(sec * 1000 - 3 * 3600 * 1000); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'); };

// Descobre as contas WABA automaticamente (sem IDs chumbados): varre as empresas e pega as contas proprias e de cliente.
async function descobrirWabas() {
  const achadas = new Map(); // id -> nome
  for (const biz of BUSINESSES) {
    for (const rel of ['owned_whatsapp_business_accounts', 'client_whatsapp_business_accounts']) {
      let after = '';
      for (let pg = 0; pg < 20; pg++) {
        const { j } = await graph(`/${biz}/${rel}?fields=id,name&limit=50${after ? '&after=' + after : ''}`);
        if (j.error) break;
        (j.data || []).forEach(w => achadas.set(String(w.id), w.name || '?'));
        const cur = j.paging && j.paging.cursors;
        if (cur && cur.after && j.data && j.data.length) after = cur.after; else break;
      }
    }
  }
  return achadas; // Map
}

async function main() {
  if (!TOKEN) throw new Error('Falta segredo META_TOKEN');
  console.log('== whatsapp_custo == MODE=' + MODE + ' WABAS_ENV=' + (WABAS_ENV.join(',') || '(auto)') + ' desde=' + DESDE_YM);
  if (MODE === 'probe') {
    // 1) permissoes do token
    const perm = await graph('/me/permissions');
    const concedidas = ((perm.j.data) || []).filter(p => p.status === 'granted').map(p => p.permission);
    console.log('Permissoes do token: ' + concedidas.join(', '));
    console.log('Tem whatsapp?: ' + concedidas.filter(p => /whatsapp/i.test(p)).join(',') || '(nenhuma)');
    // 2) tenta listar WABAs sob os portfolios de negocio
    for (const biz of BUSINESSES) {
      for (const rel of ['owned_whatsapp_business_accounts', 'client_whatsapp_business_accounts']) {
        const { status, j } = await graph(`/${biz}/${rel}?fields=id,name&limit=50`);
        if (j.error) { console.log(`biz ${biz}/${rel}: ERRO ${j.error.code} ${j.error.message}`); continue; }
        const ws = j.data || [];
        console.log(`biz ${biz}/${rel}: ${ws.length} contas -> ` + ws.map(w => w.id + ' (' + (w.name || '?') + ')').join(' | '));
      }
    }
    // 3) tenta ler cada WABA informado por env (teste direto)
    for (const waba of WABAS_ENV) {
      const { j } = await graph(`/${waba}?fields=id,name,currency,timezone_id`);
      if (j.error) console.log(`WABA env ${waba}: ERRO ${j.error.code} ${j.error.message}`);
      else console.log(`WABA env ${waba}: OK nome=${j.name || '?'} moeda=${j.currency || '?'}`);
    }
    return;
  }
  // Monta a lista de WABAs: descobertas automaticamente, unidas com as do env (se houver).
  const descobertas = await descobrirWabas();
  const WABAS = [...new Set([...descobertas.keys(), ...WABAS_ENV])];
  console.log('WABAs descobertas: ' + (descobertas.size ? [...descobertas.entries()].map(([id, n]) => id + ' (' + n + ')').join(' | ') : '(nenhuma)'));
  console.log('WABAs a ler (' + WABAS.length + '): ' + WABAS.join(', '));
  if (!WABAS.length) { console.error('ABORTA: nenhuma conta WABA encontrada. Atribua o usuario de sistema as contas do WhatsApp. Nao mexer.'); process.exit(2); }

  const [ay, am] = DESDE_YM.split('-').map(Number);
  const start = Math.floor(Date.UTC(ay, am - 1, 1) / 1000);
  const end = Math.floor(Date.now() / 1000);
  const porMes = {}; // YYYY-MM -> custo USD somado das contas
  let okContas = 0;
  for (const waba of WABAS) {
    const campos = `conversation_analytics.start(${start}).end(${end}).granularity(MONTHLY).metric_types(["COST","CONVERSATION"])`;
    const { status, j } = await graph(`/${waba}?fields=${encodeURIComponent(campos)}`);
    if (j.error) {
      const e = j.error;
      console.log(`WABA ${waba}: ERRO ${e.code}/${e.error_subcode || '-'} ${e.message} | ${e.error_user_title || ''} ${e.error_user_msg || ''} (type=${e.type})`);
      continue;
    }
    const ca = j.conversation_analytics;
    const pontos = (ca && ca.data && ca.data[0] && ca.data[0].data_points) || [];
    if (!pontos.length) { console.log(`WABA ${waba}: status ${status}, 0 pontos. resposta=` + JSON.stringify(j).slice(0, 300)); continue; }
    okContas++;
    let somaConta = 0;
    for (const p of pontos) {
      const ym = ymDe(p.start);
      const custo = Number(p.cost) || 0;
      porMes[ym] = r2((porMes[ym] || 0) + custo);
      somaConta += custo;
    }
    console.log(`WABA ${waba}: ${pontos.length} pontos | custo total no periodo US$${r2(somaConta)}`);
  }
  const meses = Object.keys(porMes).sort();
  console.log('Custo WhatsApp por mes (US$, soma das contas):');
  meses.forEach(m => console.log('  ' + m + ': US$' + porMes[m]));
  if (okContas === 0) { console.error('ABORTA: nenhuma conta WABA respondeu (token sem permissao de WhatsApp?). Nao mexer.'); process.exit(2); }

  if (MODE !== 'apply') { console.log('MODO CONFERENCIA: nada alterado. Para valer, WA_MODE=apply.'); return; }
  const lines = fs.readFileSync(HTML, 'utf8').split('\n');
  const M = carregaBloco(lines, 'MKT');
  // whatsapp_pago no formato [mes, moeda, valor]; agora so USD (custo estimado da API), uma linha por mes
  const novas = meses.map(m => [m, 'USD', porMes[m]]);
  // preserva meses anteriores ao DESDE (historico de cobrancas reais), substitui os de DESDE em diante
  const antigos = (M.obj.whatsapp_pago || []).filter(r => String(r[0]) < DESDE_YM);
  M.obj.whatsapp_pago = antigos.concat(novas).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  M.obj.wa_fonte = 'API do Meta (conversation_analytics, custo estimado) das contas WABA ' + WABAS.join(' e ') + ', de ' + DESDE_YM + ' em diante; meses anteriores = cobrancas reais do historico.';
  M.obj.wa_gerado = new Date(Date.now() - 3 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16);
  lines[M.idx] = 'window.MKT=' + JSON.stringify(M.obj) + ';';
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log('OK: MKT.whatsapp_pago atualizado (' + M.obj.whatsapp_pago.length + ' meses). wa_gerado=' + M.obj.wa_gerado);
}
main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
