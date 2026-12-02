// build/agora.js - Reconstrói window.AGORA (foto do funil agora) do comercial.html pela API do Kommo.
//   A.esp  = fila de espera agora: leads abertos cuja ultima mensagem do cliente ainda nao teve resposta
//            humana, por faixa de tempo (<1h, 1-4h, 4-12h, >12h), por funil e por vendedor.
//   A.nov  = entradas de hoje: leads criados no Kommo desde 00h (BRT), por funil, hora e origem.
//   A.site = pedidos de "Ver preco" de origem site criados hoje (aproximado pela origem do lead no Kommo).
// Roda no GitHub Actions, de hora em hora, SEM Windsor/Drive/Claude.
// MODO (env AGORA_MODE): "dump" (PADRAO) | "apply". Segredo: KOMMO_TOKEN.
// REPO PUBLICO: so numeros e nomes de vendedor/funil/origem; NUNCA nome/telefone/texto de cliente.

const fs = require('fs');
const path = require('path');
const MODE = (process.env.AGORA_MODE || 'dump').toLowerCase();
const TOKEN = process.env.KOMMO_TOKEN;
const KOMMO = 'https://gruponobre.kommo.com';
const HTML = path.join(__dirname, '..', 'comercial.html');
const WON = 142, LOST = 143;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const r1 = n => Math.round((Number(n) || 0) * 10) / 10;
const toks = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z]+/).filter(t => t.length > 1);
const titulo = s => String(s || '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());
const ALIAS = [{ tem: ['matheus'], nome: 'Matheus Gato' }];
function normVend(apiName) {
  const at = new Set(toks(apiName));
  if (at.size === 0) return 'Sem responsável';
  if (at.has('julio') || (at.has('leandro') && at.has('nobre'))) return 'Grupo Nobre';
  for (const a of ALIAS) if (a.tem.every(t => at.has(t))) return a.nome;
  return titulo(apiName);
}
async function kget(pathq) {
  let lastErr;
  for (let t = 1; t <= 5; t++) {
    await sleep(t === 1 ? 160 : 160 * t);
    try {
      const r = await fetch(KOMMO + pathq, { headers: { Authorization: 'Bearer ' + TOKEN, Accept: 'application/json' } });
      if (r.status === 204) return { _s: 204, _embedded: {} };
      if (r.status === 429) { await sleep(2000); continue; }
      const j = await r.json().catch(() => ({})); j._s = r.status; return j;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('kget falhou: ' + pathq);
}
async function usuarios() {
  const map = {};
  for (let p = 1; p <= 20; p++) { const j = await kget(`/api/v4/users?page=${p}&limit=250`); const us = (j._embedded && j._embedded.users) || []; for (const u of us) map[u.id] = u.name; if (us.length < 250) break; }
  return map;
}
async function pipelines() {
  const j = await kget('/api/v4/leads/pipelines');
  const ps = (j._embedded && j._embedded.pipelines) || [];
  const out = {};
  for (const p of ps) { const st = {}; const sts = (p._embedded && p._embedded.statuses) || []; for (const s of sts) st[s.id] = s.name; out[p.id] = { name: p.name, statuses: st }; }
  return out;
}
async function leadsDoFunil(pipeId, extra) {
  const leads = [];
  for (let page = 1; page <= 200; page++) {
    let j;
    try { j = await kget(`/api/v4/leads?filter[pipeline_id][]=${pipeId}${extra || ''}&page=${page}&limit=250`); }
    catch (e) { console.log(`  funil ${pipeId} parou na pagina ${page} (${e && e.message})`); break; }
    const ls = (j._embedded && j._embedded.leads) || [];
    for (const l of ls) leads.push(l);
    if (ls.length < 250) break;
  }
  return leads;
}
function carregaBloco(lines, nome) {
  const idx = lines.findIndex(l => l.indexOf('window.' + nome + '=') === 0);
  if (idx < 0) throw new Error('nao achei window.' + nome);
  const obj = JSON.parse(lines[idx].replace(new RegExp('^window\\.' + nome + '='), '').replace(/;\s*$/, ''));
  return { idx, obj };
}
// origem do lead: campo "Origem/Fonte" dos custom fields, senao fonte de entrada, senao 1a etiqueta, senao "Sem origem"
function origemLead(l) {
  const cfs = l.custom_fields_values || [];
  for (const c of cfs) { if (/origem|fonte|source/i.test(c.field_name || '')) { const v = (c.values && c.values[0] && (c.values[0].value)); if (v) return String(v); } }
  const tags = (l._embedded && l._embedded.tags) || [];
  if (tags.length) return String(tags[0].name || 'Sem origem');
  return 'Sem origem';
}
const faixa = h => h < 1 ? 0 : h < 4 ? 1 : h < 12 ? 2 : 3;
const horaLabelBRT = ms => { const d = new Date(ms - 3 * 3600 * 1000); return String(d.getUTCDate()).padStart(2, '0') + '/' + String(d.getUTCMonth() + 1).padStart(2, '0') + ' ' + String(d.getUTCHours()).padStart(2, '0') + 'h'; };

async function main() {
  if (!TOKEN) throw new Error('Falta segredo KOMMO_TOKEN');
  console.log('== AGORA (foto do funil) == MODE=' + MODE);
  const agora = Date.now();
  const users = await usuarios();
  const pipes = await pipelines();

  // ---------- A.esp : fila de espera (leads abertos esperando resposta humana) ----------
  // eventos de mensagem dos ultimos 7 dias -> timeline por lead
  const from7 = Math.floor((agora - 7 * 86400 * 1000) / 1000);
  const porLead = {}; // leadId -> [{ts,dir,human}]
  for (const tipo of ['outgoing_chat_message', 'incoming_chat_message']) {
    for (let p = 1; p <= 250; p++) {
      let j;
      try { j = await kget(`/api/v4/events?filter[type]=${tipo}&filter[created_at][from]=${from7}&page=${p}&limit=250`); }
      catch (e) { console.log('  ' + tipo + ' parou pag ' + p); break; }
      const evs = (j._embedded && j._embedded.events) || [];
      for (const e of evs) {
        if (e.entity_type !== 'lead' || !e.entity_id) continue;
        const dir = tipo === 'outgoing_chat_message' ? 'out' : 'in';
        const human = dir === 'out' ? !NAO(users[e.created_by]) : false;
        (porLead[e.entity_id] = porLead[e.entity_id] || []).push({ ts: e.created_at, dir, human });
      }
      if (evs.length < 250) break;
    }
  }
  function NAO(name) { return normVend(name || '') === 'Sem responsável'; }
  // tempo esperando por lead: desde a 1a mensagem do cliente sem resposta humana depois dela
  const espLead = {}; // leadId -> horas esperando (se esta esperando)
  for (const lead of Object.keys(porLead)) {
    const msgs = porLead[lead].filter(m => m.ts).sort((a, b) => a.ts - b.ts);
    let waitStart = null;
    for (const m of msgs) {
      if (m.dir === 'in') { if (waitStart == null) waitStart = m.ts; }
      else if (m.dir === 'out' && m.human) { waitStart = null; } // humano respondeu, zera
    }
    if (waitStart != null) espLead[lead] = (agora / 1000 - waitStart) / 3600;
  }
  // mapa leadId -> {funil, vend, aberto} para os leads que estao esperando
  const espTotal = { total: 0, faixas: [0, 0, 0, 0], funil: {}, vend: {} };
  // puxa os leads que estao esperando (em lote por id) para saber funil/responsavel/status
  const idsEsp = Object.keys(espLead);
  for (let i = 0; i < idsEsp.length; i += 200) {
    const lote = idsEsp.slice(i, i + 200);
    const q = lote.map(id => 'filter[id][]=' + id).join('&');
    let j; try { j = await kget('/api/v4/leads?' + q + '&limit=250'); } catch (e) { continue; }
    const ls = (j._embedded && j._embedded.leads) || [];
    for (const l of ls) {
      if (l.status_id === WON || l.status_id === LOST) continue; // so abertos
      const funilNome = (pipes[l.pipeline_id] && pipes[l.pipeline_id].name) || ('Funil ' + l.pipeline_id);
      const vend = normVend(users[l.responsible_user_id] || '');
      const fx = faixa(espLead[l.id]);
      espTotal.total++; espTotal.faixas[fx]++;
      const F = espTotal.funil[funilNome] = espTotal.funil[funilNome] || [0, 0, 0, 0];
      F[fx]++;
      const V = espTotal.vend[vend] = espTotal.vend[vend] || [0, 0, 0, 0];
      V[fx]++;
    }
  }
  const por_funil = Object.entries(espTotal.funil).map(([n, f]) => [n, f[0], f[1], f[2], f[3], f[0] + f[1] + f[2] + f[3]]).sort((a, b) => b[5] - a[5]);
  const por_vend = Object.entries(espTotal.vend).map(([n, f]) => [n, f[0], f[1], f[2], f[3], f[0] + f[1] + f[2] + f[3]]).sort((a, b) => b[5] - a[5]);
  const carimbo = new Date(agora - 3 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16);
  const esp = {
    total: espTotal.total, faixas: espTotal.faixas, por_funil, por_vend,
    regra: 'Leads abertos em que a última mensagem do cliente no WhatsApp, nos últimos 7 dias, ainda não teve resposta humana (robô e disparo não contam). Tempo desde a 1ª mensagem do cliente sem resposta, em horas corridas, até ' + carimbo + '.'
  };
  console.log('ESP: fila=' + esp.total + ' faixas=' + JSON.stringify(esp.faixas));

  // ---------- A.nov : leads criados hoje (desde 00h BRT) ----------
  const meiaNoite = new Date(agora - 3 * 3600 * 1000); meiaNoite.setUTCHours(0, 0, 0, 0);
  const fromHoje = Math.floor((meiaNoite.getTime() + 3 * 3600 * 1000) / 1000); // 00h BRT em epoch
  const criados = [];
  for (let p = 1; p <= 100; p++) {
    let j;
    try { j = await kget(`/api/v4/leads?filter[created_at][from]=${fromHoje}&page=${p}&limit=250`); }
    catch (e) { break; }
    const ls = (j._embedded && j._embedded.leads) || [];
    for (const l of ls) criados.push(l);
    if (ls.length < 250) break;
  }
  const porFunilN = {}, horaMap = {}, origemMap = {};
  let siteTotal = 0;
  for (const l of criados) {
    const funilNome = (pipes[l.pipeline_id] && pipes[l.pipeline_id].name) || ('Funil ' + l.pipeline_id);
    porFunilN[funilNome] = (porFunilN[funilNome] || 0) + 1;
    const hl = horaLabelBRT((l.created_at || 0) * 1000);
    (horaMap[hl] = horaMap[hl] || {})[funilNome] = (horaMap[hl][funilNome] || 0) + 1;
    const org = origemLead(l);
    const ok = org + '||' + funilNome;
    origemMap[ok] = (origemMap[ok] || 0) + 1;
    if (/site|ver pre|extens|compra/i.test(org)) siteTotal++;
  }
  const funisN = Object.keys(porFunilN).sort((a, b) => porFunilN[b] - porFunilN[a]);
  const funilN = funisN.map(f => [f, porFunilN[f]]);
  const horaRows = Object.keys(horaMap).sort().map(h => { const row = [h]; let tot = 0; for (const f of funisN) { const c = horaMap[h][f] || 0; row.push(c); tot += c; } row.push(tot); return row; });
  const origemRows = Object.entries(origemMap).map(([k, v]) => { const [org, fun] = k.split('||'); return [org, fun, v]; }).sort((a, b) => b[2] - a[2]).slice(0, 40);
  const nov = {
    total: criados.length, funis: funisN, funil: funilN, hora: horaRows, origem: origemRows,
    desde: 'hoje 00h', ate: carimbo, obs: 'Leads criados no Kommo hoje (desde 00h de Brasília).'
  };
  const site = { total: siteTotal, obs: 'Leads de origem Site (Ver preço/Extensão/Compra) criados hoje no Kommo.' };
  console.log('NOV: criados hoje=' + nov.total + ' | site=' + site.total + ' | funis=' + funisN.join(','));

  if (esp.total === 0 && nov.total === 0) { console.error('ABORTA: esp e nov zerados; nao mexer.'); process.exit(1); }
  if (MODE !== 'apply') { console.log('MODO CONFERENCIA: nada alterado. Para valer, AGORA_MODE=apply.'); return; }

  const lines = fs.readFileSync(HTML, 'utf8').split('\n');
  const A = carregaBloco(lines, 'AGORA');
  A.obj.esp = esp; A.obj.nov = nov; A.obj.site = site; A.obj.gerado = carimbo;
  lines[A.idx] = 'window.AGORA=' + JSON.stringify(A.obj) + ';';
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log('OK: window.AGORA reescrito. gerado=' + carimbo);
}
main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
