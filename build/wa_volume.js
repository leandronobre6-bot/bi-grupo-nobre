// build/wa_volume.js - Preenche a QUANTIDADE de disparos (MKT.wa_dia: dia, enviadas, entregues)
// lendo o analytics de mensagens das contas-mae (WABAs) dos DOIS Gerenciadores do Grupo Nobre,
// direto no graph.facebook.com. Roda no GitHub Actions, sem computador.
//
// Fonte: para cada token, descobre as WABAs dos negocios (owned/client) + as atribuidas ao usuario
//        do sistema, e le GET /{waba}?fields=analytics.start().end().granularity(DAY). Soma tudo por dia.
//
// TOKENS (podem ter 1 ou 2):
//   META_TOKEN   (obrigatorio)  -> Gerenciador Grupo Nobre (business 2419165905193341)
//   META_TOKEN2  (opcional)     -> Gerenciador Grupo Nobre Educacao (business 144548844017936)
//
// MODOS (env WA_VOL_MODE): "apply" (PADRAO, grava) | "dump" (so mostra).

const fs = require('fs');
const path = require('path');

const TOKENS = [process.env.META_TOKEN, process.env.META_TOKEN2].map(t => (t || '').trim()).filter(Boolean);
const MODE = (process.env.WA_VOL_MODE || 'apply').toLowerCase();
const GRAPH = 'https://graph.facebook.com/v21.0';
const HTML = path.join(__dirname, '..', 'comercial.html');
const BUSINESSES = ['2419165905193341', '144548844017936'];
const WABAS_FIXAS = (process.env.WA_WABAS || '1906407536627306,1439724318263670,2105041010376483,1616629899948032,3131721057177059,1107710238667132,1788892389903477,946779591378416,1054195347487780,2088291605129818,100090716852267,29204217142560493,28945908165067882,39695766233401747,40144934078483637,30470944362493480,29297860536489860,24715091958113378,29135036256166684,25095425570047468,28103572616010446').split(',').map(s => s.trim()).filter(Boolean);
const DESDE = (process.env.WA_VOL_DESDE || '2026-01-01').trim(); // reescreve wa_dia de DESDE em diante (teto Meta: 1 ano)

const agora = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16);
const diaDe = unix => new Date(unix * 1000).toISOString().slice(0, 10);

async function graph(pathq, token) {
  const sep = pathq.indexOf('?') >= 0 ? '&' : '?';
  const url = GRAPH + pathq + sep + 'access_token=' + encodeURIComponent(token);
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

// Descobre as WABAs que um token alcanca (nos 2 negocios + atribuidas ao usuario do sistema).
async function descobreWabas(token, nomeConta) {
  const achadas = new Set();
  for (const b of BUSINESSES) {
    for (const edge of ['owned_whatsapp_business_accounts', 'client_whatsapp_business_accounts']) {
      try {
        const r = await graph('/' + b + '/' + edge + '?fields=id,name&limit=200', token);
        for (const w of (r.data || [])) { achadas.add(String(w.id)); nomeConta[w.id] = w.name || w.id; }
      } catch (e) { /* negocio sem acesso por esse token: ignora */ }
    }
  }
  try {
    const r = await graph('/me/assigned_whatsapp_business_accounts?fields=id,name&limit=200', token);
    for (const w of (r.data || [])) { achadas.add(String(w.id)); nomeConta[w.id] = w.name || w.id; }
  } catch (e) { /* ignora */ }
  return [...achadas];
}

async function main() {
  if (!TOKENS.length) throw new Error('Falta segredo META_TOKEN');
  const inicio = Math.floor(new Date(DESDE + 'T00:00:00Z').getTime() / 1000);
  const fim = Math.floor(Date.now() / 1000);

  const porDia = {};          // dia -> [enviadas, entregues]
  const lidas = new Set();    // WABAs ja lidas (evita duplicar entre tokens)
  const nomeConta = {};
  let totalWabas = 0;

  for (let i = 0; i < TOKENS.length; i++) {
    const token = TOKENS[i];
    console.log('== TOKEN ' + (i + 1) + ' de ' + TOKENS.length + ' ==');
    let wabas = await descobreWabas(token, nomeConta);
    wabas = [...new Set(wabas.concat(WABAS_FIXAS))]; // tenta tambem os IDs fixos (teste de leitura direta)
    console.log('  WABAs deste token: ' + wabas.length + (wabas.length ? ' -> ' + wabas.map(c => c + '(' + (nomeConta[c] || '?') + ')').join(', ') : ''));
    for (const waba of wabas) {
      if (lidas.has(waba)) continue; // ja lida com sucesso por outro token
      // tenta a janela cheia; se der "Invalid parameter" (conta nova), tenta janelas mais recentes
      const janelas = [inicio, fim - 300 * 86400, fim - 90 * 86400, fim - 25 * 86400];
      let ok = false, ult = '';
      for (const ini of janelas) {
        if (ini >= fim) continue;
        try {
          const j = await graph('/' + waba + '?fields=analytics.start(' + ini + ').end(' + fim + ').granularity(DAY)', token);
          const pts = (j.analytics && j.analytics.data_points) || [];
          for (const p of pts) {
            const d = diaDe(p.start);
            if (!porDia[d]) porDia[d] = [0, 0];
            porDia[d][0] += Number(p.sent || 0);
            porDia[d][1] += Number(p.delivered || 0);
          }
          lidas.add(waba); totalWabas++; ok = true; break;
        } catch (e) { ult = e.message; if (!/Invalid parameter/i.test(e.message)) break; }
      }
      if (!ok) console.log('  WABA ' + waba + ' falhou: ' + ult);
    }
  }

  const dias = Object.keys(porDia).sort();
  const novas = dias.map(d => [d, porDia[d][0], porDia[d][1]]);
  const totEnv = novas.reduce((a, r) => a + r[1], 0);
  const totEnt = novas.reduce((a, r) => a + r[2], 0);
  console.log('WABAs lidas: ' + totalWabas + ' | dias: ' + novas.length + ' | enviadas=' + totEnv + ' entregues=' + totEnt);
  if (novas.length) console.log('  primeiro: ' + JSON.stringify(novas[0]) + ' | ultimo: ' + JSON.stringify(novas[novas.length - 1]));

  if (MODE === 'dump') { console.log('MODO CONFERENCIA: nada gravado.'); return; }
  if (!novas.length) { console.log('Nenhum dia retornado: nada reescrito (preserva o que ja tem).'); return; }

  const lines = fs.readFileSync(HTML, 'utf8').split('\n');
  const M = carregaBloco(lines, 'MKT');
  const antigos = (M.obj.wa_dia || []).filter(r => String(r[0]) < DESDE);
  const novoArr = antigos.concat(novas).sort((a, b) => String(a[0]).localeCompare(String(b[0])));

  if (JSON.stringify(M.obj.wa_dia) === JSON.stringify(novoArr)) { console.log('Sem mudanca no wa_dia: nada reescrito.'); return; }
  M.obj.wa_dia = novoArr;
  M.obj.wa_dia_cols = ['dia', 'enviadas', 'entregues'];
  M.obj.wa_vol_gerado = agora();
  lines[M.idx] = 'window.MKT=' + JSON.stringify(M.obj) + ';';
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log('OK: MKT.wa_dia atualizado (' + novoArr.length + ' linhas, ate ' + novoArr[novoArr.length - 1][0] + '). wa_vol_gerado=' + M.obj.wa_vol_gerado);
}
main().catch(e => { console.error('ERRO:', e.message); process.exit(1); });
