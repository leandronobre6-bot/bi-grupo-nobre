// build/geral.js - Mantem o window.BI do geral.html (BI Geral da diretoria) atualizado sozinho, de 2 em 2 horas.
// Fontes: os blocos do comercial.html ja atualizados pelos outros robos (Setti, Meta, WhatsApp, redes),
// o data/comercial.json (Principia pelo webhook) e a API do Kommo (KOMMO_TOKEN).
// MODO (env GERAL_MODE): "dump" (so confere) | "apply". REPO PUBLICO: so numeros agregados; nada de cliente.
const fs = require('fs');
const path = require('path');
const MODE = (process.env.GERAL_MODE || 'dump').toLowerCase();
const TOKEN = process.env.KOMMO_TOKEN;
const KOMMO = 'https://gruponobre.kommo.com';
const RAIZ = path.join(__dirname, '..');
const KDIAS = Number(process.env.KDIAS || 45);

const sleep = ms => new Promise(r => setTimeout(r, ms));
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const diaBRT = s => new Date(s * 1000 - 3 * 3600 * 1000).toISOString().slice(0, 10);
const agoraBRT = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16);
const toks = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z]+/).filter(t => t.length > 1);
const titulo = s => String(s || '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());

function bloco(arquivo, nome) {
  const lines = fs.readFileSync(path.join(RAIZ, arquivo), 'utf8').split('\n');
  const idx = lines.findIndex(l => l.indexOf('window.' + nome + '=') === 0);
  if (idx < 0) throw new Error('nao achei window.' + nome + ' em ' + arquivo);
  return { lines, idx, obj: JSON.parse(lines[idx].replace(new RegExp('^window\\.' + nome + '='), '').replace(/;\s*$/, '')) };
}
let GADS = null;
// Google Ads: planilha gravada pelo script da conta (so numeros de campanha)
async function leGoogleAds() {
  try {
    const r = await fetch('https://docs.google.com/spreadsheets/d/1RfKxJFfxQvw_XSuiXra9KIG6jb-iCDH3vaVfOYxG2Jo/export?format=csv');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const rows = [];
    for (const l of (await r.text()).split(/\r?\n/).slice(1)) {
      const c = []; let cur = '', q = false;
      for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { c.push(cur); cur = ''; } else cur += ch; }
      c.push(cur);
      if (/^\d{4}-\d{2}-\d{2}$/.test(c[0])) rows.push([c[0], c[1], +c[2] || 0, +c[3] || 0, +c[4] || 0, +c[5] || 0]);
    }
    GADS = rows; console.log('Google Ads: ' + rows.length + ' linhas, gasto total ' + rows.reduce((t, x) => t + x[2], 0).toFixed(2));
  } catch (e) { console.log('AVISO Google Ads: planilha nao lida (' + e.message + '); mantido o anterior'); }
}
let GA = null;
// Google Analytics: servico "Senhas BI Grupo Nobre" (Apps Script) devolve os totais por dia e por mes do GA4
async function leGA() {
  try {
    const m = fs.readFileSync(path.join(__dirname, '..', 'comercial.html'), 'utf8').match(/const SENHAS_URL='([^']*)'/);
    if (!m || !m[1]) return;
    const j = await (await fetch(m[1] + '?ga=1')).json();
    if (!j.ok) throw new Error(j.erro || 'sem dados');
    GA = j; console.log('Google Analytics: ' + j.dias.length + ' dias, ' + j.meses.length + ' meses');
  } catch (e) { console.log('AVISO Google Analytics: ' + String(e.message).slice(0, 160) + '; mantido o anterior'); }
}
async function kget(pq) {
  for (let t = 1; t <= 5; t++) {
    await sleep(t === 1 ? 170 : 500 * t);
    try {
      const r = await fetch(KOMMO + pq, { headers: { Authorization: 'Bearer ' + TOKEN, Accept: 'application/json' } });
      if (r.status === 204) return { _embedded: {} };
      if (r.status === 429) { await sleep(3000); continue; }
      return await r.json().catch(() => ({}));
    } catch (e) { if (t === 5) throw e; }
  }
  return {};
}
async function kall(pq, chave, max) {
  const out = [];
  for (let p = 1; p <= max; p++) {
    const j = await kget(pq + (pq.includes('?') ? '&' : '?') + 'page=' + p + '&limit=250');
    const xs = (j._embedded && j._embedded[chave]) || []; out.push(...xs);
    if (xs.length < 250) break;
  }
  return out;
}
// troca as linhas de um bloco a partir de uma data (mantem o historico anterior)
function trocaDesde(antigas, novas, chaveData, desde) {
  return antigas.filter(r => String(r[chaveData]) < desde).concat(novas.filter(r => String(r[chaveData]) >= desde)).sort((a, b) => String(a[chaveData]).localeCompare(String(b[chaveData])));
}

// ---------- Setti (a partir do window.VENDAS do comercial.html) ----------
function settiDoComercial(B) {
  const V = bloco('comercial.html', 'VENDAS').obj; const D = V.dims; const c = {}; V.cols.forEach((k, i) => c[k] = i);
  const CASA = new Set(['Leandro Nobre', 'Julio Cesar']);
  const peds = new Map();
  for (const r of V.rows) {
    if (D.status[r[c.status]] !== 'Fechado' || r[c.devolucao]) continue;
    const mes = String(r[c.data]).slice(0, 7); if (mes < '2024-10') continue;
    const k = r[c.pedido];
    const p = peds.get(k) || { mes, nat: D.natureza[r[c.natureza]] || 'Sem natureza', cond: D.condicao[r[c.condicao]] || 'Sem condição', forma: D.forma[r[c.forma]] || 'Sem forma', vend: D.vendedor[r[c.vendedor]] || 'Sem vendedor', uf: D.uf[r[c.uf]] || '', cid: (D.cidade && D.cidade[r[c.cidade]]) || '', val: 0, tab: 0, cursos: [] };
    p.val += Number(r[c.valor]) || 0; p.tab += Number(r[c.valor_tabela]) || 0; p.cursos.push(D.curso[r[c.curso]]);
    peds.set(k, p);
  }
  const ag = (fk) => { const m = new Map(); for (const p of peds.values()) { const k = fk(p); const o = m.get(k) || [0, 0]; o[0]++; o[1] += p.val; m.set(k, o); } return [...m.entries()].map(([k, o]) => [...k.split('\u0001'), o[0], r2(o[1])]); };
  const J = (...a) => a.join('\u0001');
  const novos = {
    setti_mes: ag(p => J(p.mes, p.nat, p.cond)),
    setti_vend_mes: ag(p => J(p.mes, CASA.has(p.vend) ? 'Grupo Nobre' : p.vend)),
    setti_uf_mes: ag(p => J(p.mes, p.uf || 'Sem UF')),
    setti_cid_mes: ag(p => J(p.mes, p.cid ? p.cid + (p.uf ? ' / ' + p.uf : '') : 'Sem cidade')),
    setti_prod_mes: ag(p => J(p.mes, p.cursos.join(' + '))),
    setti_forma_mes: ag(p => J(p.mes, p.forma)),
  };
  const bruto = new Map(); for (const p of peds.values()) { const o = bruto.get(p.mes) || [0, 0, 0]; o[0]++; o[1] += p.val; o[2] += p.tab; bruto.set(p.mes, o); }
  novos.setti_bruto_mes = [...bruto.entries()].map(([m, o]) => [m, o[0], r2(o[1]), r2(o[2])]);
  // conferencia com o que o BI Geral tinha (out/2026)
  const soma = (rows, m, i) => r2(rows.filter(r => r[0] === m).reduce((s, r) => s + Number(r[i] || 0), 0));
  console.log('Setti out/2026: antes R$' + soma(B.setti_mes || [], '2026-10', 4) + ' | agora R$' + soma(novos.setti_mes, '2026-10', 4) + ' | nov/2026 agora R$' + soma(novos.setti_mes, '2026-11', 4) + ' | dez/2026 agora R$' + soma(novos.setti_mes, '2026-12', 4));
  for (const k of Object.keys(novos)) B[k] = trocaDesde(B[k] || [], novos[k], 0, '2024-10');
  // vendas pelo site (pagamento no site, sem vendedor da equipe): a partir de nov/2026 vem do Setti (o Magento saiu)
  { const EMP = new Set(['Grupo Nobre', 'Leandro Nobre', 'Julio Cesar', 'Formação de Turmas e Grupos', 'Formação Grupos', 'Sem vendedor', 'Secretaria']);
    const m = new Map(); for (const p of peds.values()) { if (p.mes < '2026-11' || !(p.cond === 'Pagamento Site' || p.cond === 'Site Nobreplay') || !EMP.has(p.vend)) continue; const o = m.get(p.mes) || [0, 0, 0]; o[0]++; o[1] += p.cursos.length; o[2] += p.val; m.set(p.mes, o); }
    const novosSite = [...m.entries()].map(([k, o]) => [k, o[0], o[1], r2(o[2]), r2(o[2]), 0]);
    B.site_mes = trocaDesde(B.site_mes || [], novosSite, 0, '2026-11');
    console.log('Vendas pelo site (Setti): ' + JSON.stringify(novosSite)); }
  B.setti_info = { gerado: agoraBRT(), fonte: 'API Setti Advance (pedidos fechados, sem devoluções), pelo robô do GitHub de 2 em 2 horas. Vendas pelo site entram aqui (no BI Comercial ficam de fora).' };
}

// ---------- Principia (webhook, data/comercial.json PRB) ----------
function principia(B) {
  const j = JSON.parse(fs.readFileSync(path.join(RAIZ, 'data', 'comercial.json'), 'utf8'));
  const P = j.PRB; if (!P || !P.pr_dia) { console.log('Principia: sem PRB, mantem'); return; }
  const CORTE = '2026-11-17'; // ate 16/11 o BI Geral tinha o painel completo; depois disso vale o webhook
  B.pr_dia = trocaDesde(B.pr_dia || [], P.pr_dia, 0, CORTE);
  B.pr_ef_dia = trocaDesde(B.pr_ef_dia || [], P.pr_ef_dia || [], 0, CORTE);
  // meses a partir de nov/2026 recalculados pelos dias
  const mesDe = (rows, ini, keyIdx, vIdx) => { const m = new Map(); rows.filter(r => r[0] >= ini).forEach(r => { const k = [r[0].slice(0, 7), ...keyIdx.map(i => r[i])].join('\u0001'); const o = m.get(k) || Array(vIdx.length).fill(0); vIdx.forEach((i, x) => o[x] += Number(r[i]) || 0); m.set(k, o); }); return [...m.entries()].map(([k, o]) => [...k.split('\u0001'), ...o.map(r2)]); };
  B.pr_mes = trocaDesde(B.pr_mes || [], mesDe(B.pr_dia, '2026-11-01', [1, 2], [3, 4]), 0, '2026-11');
  B.pr_ef_mes = trocaDesde(B.pr_ef_mes || [], mesDe(B.pr_ef_dia, '2026-11-01', [1], [2, 3]), 0, '2026-11');
  console.log('Principia: dias ate ' + (B.pr_dia.slice(-1)[0] || [''])[0] + ' | efetivado dez/2026 R$' + r2(B.pr_ef_mes.filter(r => r[0] === '2026-12').reduce((s, r) => s + r[3], 0)));
}

// ---------- Meta Ads, WhatsApp e redes (blocos do comercial.html) ----------
function marketing(B) {
  const M = bloco('comercial.html', 'MKT').obj;
  if (M.ads_mes && M.ads_mes.length) B.ads_mes = trocaDesde(B.ads_mes || [], M.ads_mes, 0, '2026-01');
  if (M.wa_dia && M.wa_dia.length) {
    const ult = (B.wa_msgs || []).reduce((m, r) => r[0] > m ? r[0] : m, '');
    const novos = M.wa_dia.filter(r => r[0] > ult).map(r => [r[0], 'Todas as APIs', r[1], r[2], 0]);
    B.wa_msgs = (B.wa_msgs || []).concat(novos);
    console.log('WhatsApp: ' + novos.length + ' dias novos (total de todas as APIs)');
  }
  // custo do WhatsApp cobrado no cartão (Faturamento do Meta), mensal, desde out/2026: uma linha por mês no dia 01
  if (M.whatsapp_pago && M.whatsapp_pago.length) {
    const meses = M.whatsapp_pago.filter(r => r[0] >= '2026-10');
    const ms = new Set(meses.map(r => r[0]));
    B.wa_pay = (B.wa_pay || []).filter(r => !ms.has(String(r[0]).slice(0, 7))).concat(meses.map(r => [r[0] + '-01', 'Todas as APIs', r[1], r[2]]));
    console.log('WhatsApp cobrado: ' + meses.map(r => r[0] + ' ' + r[1] + ' ' + r[2]).join(' | '));
  }
  if (GADS) B.gads_dia = GADS;
  if (GA && GA.dias.length) {
    const ds = new Set(GA.dias.map(r => r[0])); B.ga_dia = [...(B.ga_dia || []).filter(r => !ds.has(r[0])), ...GA.dias].sort((a, b) => a[0] < b[0] ? -1 : 1);
    const ms = new Set(GA.meses.map(r => r[0])); B.ga_mes = [...(B.ga_mes || []).filter(r => !ms.has(r[0])), ...GA.meses].sort((a, b) => a[0] < b[0] ? -1 : 1);
  }
  try {
    const R = bloco('comercial.html', 'REDES').obj; const hoje = agoraBRT().slice(0, 10);
    const seg = n => (R.canais || []).find(c => c.rede === n);
    const add = (k, v) => { if (!v) return; B[k] = (B[k] || []).filter(r => r[0] !== hoje).concat([[hoje, v]]); };
    add('ig_seg', (seg('Instagram') || {}).inscritos); add('fb_seg', (seg('Facebook') || {}).inscritos);
  } catch (e) { console.log('redes: ' + e.message); }
}

// ---------- Kommo (API) ----------
async function kommo(B) {
  if (!TOKEN) { console.log('Kommo: sem token, mantem'); return; }
  const pip = await kget('/api/v4/leads/pipelines'); const pn = {}, st = {};
  ((pip._embedded && pip._embedded.pipelines) || []).forEach(p => { pn[p.id] = p.name; ((p._embedded && p._embedded.statuses) || []).forEach(s => st[p.id + ':' + s.id] = [s.name, s.sort]); });
  const us = {}; (await kall('/api/v4/users', 'users', 5)).forEach(u => us[u.id] = u.name);
  const normV = n => { const at = new Set(toks(n)); if (!at.size) return 'Sem responsável'; if (at.has('julio') || (at.has('leandro') && at.has('nobre'))) return 'Grupo Nobre'; if (at.has('matheus')) return 'Matheus Gato'; return titulo(n); };
  const desdeDia = diaBRT(Math.floor(Date.now() / 1000) - KDIAS * 86400);
  const from = Math.floor(new Date(desdeDia + 'T03:00:00Z').getTime() / 1000);
  // criados no periodo
  const criados = await kall('/api/v4/leads?filter[created_at][from]=' + from, 'leads', 800);
  // fechados no periodo: leads atualizados no periodo com closed_at no periodo
  const atual = await kall('/api/v4/leads?filter[updated_at][from]=' + from, 'leads', 800);
  console.log('Kommo: criados ' + criados.length + ' | atualizados ' + atual.length + ' desde ' + desdeDia);
  const cnt = new Map(), gan = new Map(), per = new Map(), ven = new Map(), ori = new Map();
  const inc = (m, k, v) => { const o = m.get(k) || [0, 0]; o[0]++; o[1] += Number(v) || 0; m.set(k, o); };
  const origem = l => { const tags = ((l._embedded && l._embedded.tags) || []).map(t => t.name); const cf = {}; (l.custom_fields_values || []).forEach(f => cf[f.field_code || f.field_name] = 1);
    if (cf.META_CAMPAIGN_ID || tags.some(t => /^fb\d+/.test(t))) return 'Campanhas pagas (Meta)'; if (tags.some(t => /^site\./.test(t)) || cf.REFERRER) return 'Site'; if (/Disparos/.test(pn[l.pipeline_id] || '') || tags.some(t => /disparo|lote|lista/i.test(t))) return 'Disparos'; return 'Sem origem'; };
  for (const l of criados) { const d = diaBRT(l.created_at); inc(cnt, d + '\u0001' + (pn[l.pipeline_id] || l.pipeline_id)); inc(ori, d + '\u0001' + origem(l)); }
  for (const l of atual) {
    if (!l.closed_at || l.closed_at < from) continue; const d = diaBRT(l.closed_at); const f = pn[l.pipeline_id] || String(l.pipeline_id);
    if (l.status_id === 142) { inc(gan, d + '\u0001' + f, l.price); inc(ven, d + '\u0001' + normV(us[l.responsible_user_id] || '') + '\u0001' + f, l.price); }
    if (l.status_id === 143) inc(per, d + '\u0001' + f, l.price);
  }
  const arr = (m, comValor) => [...m.entries()].map(([k, o]) => comValor ? [...k.split('\u0001'), o[0], r2(o[1])] : [...k.split('\u0001'), o[0]]);
  B.k_criados = trocaDesde(B.k_criados || [], arr(cnt, false), 0, desdeDia);
  B.k_ganhos = trocaDesde(B.k_ganhos || [], arr(gan, true), 0, desdeDia);
  B.k_perdidos = trocaDesde(B.k_perdidos || [], arr(per, true), 0, desdeDia);
  B.k_vendedor = trocaDesde(B.k_vendedor || [], arr(ven, true), 0, desdeDia);
  B.k_origem = trocaDesde(B.k_origem || [], arr(ori, false), 0, desdeDia);
  B.k_info = { fonte: 'Kommo API oficial (robô do GitHub de 2 em 2 horas)', atualizado: agoraBRT(), nota: 'Criados pela data de criação; ganhos e perdidos pela data de fechamento; vendedor = responsável do lead.' };
  const g30 = arr(gan, true).filter(r => r[0] >= diaBRT(Math.floor(Date.now() / 1000) - 30 * 86400));
  console.log('Kommo: ganhos nos ultimos 30 dias ' + g30.reduce((s, r) => s + r[2], 0) + ' | R$' + r2(g30.reduce((s, r) => s + r[3], 0)));
}

async function main() {
  console.log('== GERAL (window.BI do BI Geral) == MODE=' + MODE);
  await leGoogleAds();
  await leGA();
  const G = bloco('geral.html', 'BI'); const B = G.obj;
  settiDoComercial(B);
  principia(B);
  marketing(B);
  await kommo(B);
  B.atualizado = agoraBRT();
  B.fontes_robo = { setti: B.setti_info.gerado, kommo: (B.k_info || {}).atualizado || '', principia: 'webhook', meta: agoraBRT() };
  if (MODE !== 'apply') { console.log('MODO CONFERENCIA: nada alterado.'); return; }
  G.lines[G.idx] = 'window.BI=' + JSON.stringify(B) + ';';
  fs.writeFileSync(path.join(RAIZ, 'geral.html'), G.lines.join('\n'));
  console.log('OK: window.BI do geral.html atualizado. atualizado=' + B.atualizado);
}
main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
