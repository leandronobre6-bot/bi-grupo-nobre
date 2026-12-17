// build/meta_ads.js - Religa o gasto do Meta Ads no BI (window.MKT.ads_mes) lendo a API de Marketing
// do Meta direto (graph.facebook.com), sem depender de computador nem Claude. Roda no GitHub Actions.
// MODO (env META_MODE): "dump" (PADRAO: so mostra) | "apply" (reescreve o bloco MKT).
// Segredo: META_TOKEN (token do usuario de sistema "BI Leitura Redes", permissao ads_read, nunca expira).
// Conta de anuncios: act_1583289613090179 (Grupo Nobre, BRL). Repo publico: so numeros agregados.

const fs = require('fs');
const path = require('path');
const MODE = (process.env.META_MODE || 'dump').toLowerCase();
const TOKEN = process.env.META_TOKEN;
const ACCOUNT = 'act_' + (process.env.META_ACCOUNT || '1583289613090179');
const GRAPH = 'https://graph.facebook.com/v21.0';
const HTML = path.join(__dirname, '..', 'comercial.html');
const DESDE = process.env.META_DESDE || '2024-01-01'; // janela de meses que o robo atualiza

const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const hojeISO = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);

async function graph(pathq) {
  const sep = pathq.indexOf('?') < 0 ? '?' : '&';
  const url = GRAPH + pathq + sep + 'access_token=' + encodeURIComponent(TOKEN);
  const r = await fetch(url, { headers: { Accept: 'application/json' } });
  const j = await r.json().catch(() => ({}));
  if (j.error) throw new Error('Meta API ' + (j.error.code || '') + ': ' + (j.error.message || JSON.stringify(j.error)));
  return j;
}

// soma de leads a partir do campo actions das insights
function leadsDe(row) {
  const acts = row.actions || [];
  let n = 0;
  for (const a of acts) {
    const t = String(a.action_type || '');
    if (/lead/i.test(t)) n += Number(a.value) || 0; // lead, onsite_conversion.lead_grouped, etc.
  }
  return Math.round(n);
}

function carregaBloco(lines, nome) {
  const idx = lines.findIndex(l => l.indexOf('window.' + nome + '=') === 0);
  if (idx < 0) throw new Error('nao achei window.' + nome);
  const obj = JSON.parse(lines[idx].replace(new RegExp('^window\\.' + nome + '='), '').replace(/;\s*$/, ''));
  return { idx, obj };
}

async function main() {
  if (!TOKEN) throw new Error('Falta segredo META_TOKEN');
  console.log('== meta_ads == MODE=' + MODE + ' conta=' + ACCOUNT + ' desde=' + DESDE);

  // confere a conta e a moeda
  const info = await graph('/' + ACCOUNT + '?fields=name,currency,account_status');
  console.log('Conta: ' + info.name + ' | moeda=' + info.currency + ' | status=' + info.account_status);

  // insights por mes (um request, time_increment=monthly)
  const campos = 'spend,impressions,reach,clicks,inline_link_clicks,actions';
  const until = hojeISO();
  let url = `/${ACCOUNT}/insights?level=account&time_increment=monthly&fields=${campos}&time_range[since]=${DESDE}&time_range[until]=${until}&limit=500`;
  const porMes = {}; // "YYYY-MM" -> [gasto,impressoes,alcance,cliques,cliques_link,leads]
  let guard = 0;
  while (url && guard++ < 40) {
    const j = await graph(url);
    for (const row of (j.data || [])) {
      const mes = String(row.date_start || '').slice(0, 7);
      if (!mes) continue;
      porMes[mes] = [
        r2(row.spend), Math.round(row.impressions || 0), Math.round(row.reach || 0),
        Math.round(row.clicks || 0), Math.round(row.inline_link_clicks || 0), leadsDe(row)
      ];
    }
    url = (j.paging && j.paging.next) ? j.paging.next.replace(GRAPH, '').replace(/[?&]access_token=[^&]*/, '') : null;
    if (url && url[0] !== '/') url = '/' + url;
  }
  const meses = Object.keys(porMes).sort();
  console.log('Meses lidos: ' + meses.length + ' (' + (meses[0] || '-') + ' a ' + (meses[meses.length - 1] || '-') + ')');
  const cicloMes = hojeISO().slice(0, 7);
  console.log('Gasto do mes atual (' + cicloMes + '): R$' + (porMes[cicloMes] ? porMes[cicloMes][0] : 0));
  meses.forEach(m => console.log('  ' + m + ': R$' + porMes[m][0] + ' | impr=' + porMes[m][1] + ' | cliques=' + porMes[m][3] + ' | leads=' + porMes[m][5]));

  if (meses.length === 0) { console.error('ABORTA: 0 meses lidos; nao mexer.'); process.exit(1); }
  if (MODE !== 'apply') { console.log('MODO CONFERENCIA: nada alterado. Para valer, META_MODE=apply.'); return; }

  // APPLY: funde com o ads_mes existente (mantem meses antigos fora da janela; atualiza/insere os lidos)
  const lines = fs.readFileSync(HTML, 'utf8').split('\n');
  const M = carregaBloco(lines, 'MKT');
  const existentes = {};
  for (const row of (M.obj.ads_mes || [])) existentes[row[0]] = row;
  for (const m of meses) existentes[m] = [m, ...porMes[m]];
  M.obj.ads_mes = Object.keys(existentes).sort().map(m => existentes[m]);
  M.obj.gerado = new Date(Date.now() - 3 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16);
  M.obj.fonte_ads = 'API de Marketing do Meta (conta ' + ACCOUNT + ')';
  M.obj.obs = 'Gasto mensal das contas de anúncios do Meta lido pela API de Marketing (robô do GitHub de 2 em 2 horas). Google Ads entra quando a integração for ligada.';
  lines[M.idx] = 'window.MKT=' + JSON.stringify(M.obj) + ';';
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log('OK: window.MKT.ads_mes atualizado (' + M.obj.ads_mes.length + ' meses). gerado=' + M.obj.gerado);
}
main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
