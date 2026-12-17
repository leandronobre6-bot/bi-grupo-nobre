// build/campanha.js - Monta window.CAMPANHA do comercial.html: investimento em midia paga x faturamento
// e o desempenho do time com os leads das campanhas.
// Fontes: Meta Ads (API de Marketing, META_TOKEN), Kommo (KOMMO_TOKEN) e Setti (SETTI_KEY).
// Roda no GitHub Actions de 2 em 2 horas. MODO (env CAMP_MODE): "dump" (PADRAO, so confere) | "descobrir" | "apply".
// REPO PUBLICO: o log e o bloco so podem ter numeros, nomes de campanha, de formulario e de vendedor.
// NUNCA imprimir ou gravar nome, telefone, e-mail ou CPF de cliente.

const fs = require('fs');
const path = require('path');
const MODE = (process.env.CAMP_MODE || 'dump').toLowerCase();
const META = process.env.META_TOKEN, KTOKEN = process.env.KOMMO_TOKEN, SKEY = process.env.SETTI_KEY;
const CONTAS = (process.env.META_CONTAS || '1583289613090179').split(',').map(s => 'act_' + s.trim()).filter(Boolean);
const GRAPH = 'https://graph.facebook.com/v21.0';
const KOMMO = 'https://gruponobre.kommo.com';
const SETTI = 'https://educacional24x7.com.br/advance4/api/v1';
const HTML = path.join(__dirname, '..', 'comercial.html');
const DIAS = Number(process.env.CAMP_DIAS || 75);

const sleep = ms => new Promise(r => setTimeout(r, ms));
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const dg = s => String(s || '').replace(/\D/g, '');
const diaBRT = ms => new Date(ms - 3 * 3600 * 1000).toISOString().slice(0, 10);
const hojeISO = () => diaBRT(Date.now());

async function graph(pq) {
  const url = (pq.startsWith('http') ? pq : GRAPH + pq) + (pq.includes('access_token=') ? '' : (pq.includes('?') ? '&' : '?') + 'access_token=' + encodeURIComponent(META));
  for (let t = 1; t <= 4; t++) {
    const r = await fetch(url); const j = await r.json().catch(() => ({}));
    if (!j.error) return j;
    if (t === 4 || !/temporar|unavailable|rate|limit/i.test(j.error.message || '')) throw new Error('Meta ' + (j.error.code || '') + ': ' + j.error.message);
    await sleep(3000 * t);
  }
}
async function kget(pq) {
  for (let t = 1; t <= 5; t++) {
    await sleep(t === 1 ? 170 : 400 * t);
    try {
      const r = await fetch(KOMMO + pq, { headers: { Authorization: 'Bearer ' + KTOKEN, Accept: 'application/json' } });
      if (r.status === 204) return { _embedded: {} };
      if (r.status === 429) { await sleep(3000); continue; }
      return await r.json().catch(() => ({}));
    } catch (e) { if (t === 5) throw e; }
  }
  return {};
}
async function kall(pq, chave, max = 200) {
  const out = [];
  for (let p = 1; p <= max; p++) {
    const j = await kget(pq + (pq.includes('?') ? '&' : '?') + 'page=' + p + '&limit=250');
    const xs = (j._embedded && j._embedded[chave]) || [];
    out.push(...xs);
    if (xs.length < 250) break;
  }
  return out;
}

async function descobrir() {
  console.log('== DESCOBRIR: como os leads de campanha chegam no Kommo (so nomes de campos e contagens) ==');
  const since = Math.floor(Date.now() / 1000) - 20 * 86400;
  const leads = await kall('/api/v4/leads?with=source_id&filter[created_at][from]=' + since, 'leads', 12);
  console.log('leads criados em 20 dias (amostra ate 3000): ' + leads.length);
  const campos = {}, tags = {}, src = {};
  const valores = {};
  for (const l of leads) {
    for (const f of (l.custom_fields_values || [])) {
      const k = f.field_name + (f.field_code ? ' [' + f.field_code + ']' : '');
      campos[k] = (campos[k] || 0) + 1;
      if (/utm|form|campan|origem|fonte|anunc|^ad|source|medium|fbclid|gclid|referr|produto|curso|interesse/i.test(f.field_name + ' ' + (f.field_code || ''))) {
        let v = String((f.values && f.values[0] && (f.values[0].value ?? f.values[0].enum_id)) ?? '');
        if (/fbclid|gclid|clid/i.test(f.field_name + (f.field_code || ''))) v = v ? '(preenchido)' : '';
        v = v.replace(/\d{8,}/g, '#').slice(0, 70);
        (valores[k] = valores[k] || {})[v] = (valores[k][v] || 0) + 1;
      }
    }
    for (const t of ((l._embedded && l._embedded.tags) || [])) tags[t.name] = (tags[t.name] || 0) + 1;
    src[l.source_id || 'sem'] = (src[l.source_id || 'sem'] || 0) + 1;
  }
  const top = (o, n) => JSON.stringify(Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n));
  console.log('campos preenchidos: ' + top(campos, 60));
  console.log('tags (top 60): ' + top(tags, 60));
  console.log('source_id: ' + top(src, 30));
  for (const k of Object.keys(valores)) console.log('valores de ' + k + ': ' + top(valores[k], 25));
  try { const s = await kget('/api/v4/sources'); console.log('fontes cadastradas: ' + JSON.stringify(((s._embedded && s._embedded.sources) || []).map(x => [x.id, x.name, x.pipeline_id]))); } catch (e) { console.log('sources: ' + e.message); }
  // Meta: contas acessiveis, campanhas com gasto e formularios
  try {
    const a = await graph('/me/adaccounts?fields=id,name,account_status,currency&limit=100');
    console.log('contas de anuncio no token: ' + JSON.stringify((a.data || []).map(x => [x.id, x.name, x.account_status, x.currency])));
  } catch (e) { console.log('adaccounts: ' + e.message); }
  for (const c of CONTAS) {
    try {
      const ins = await graph(`/${c}/insights?level=campaign&fields=campaign_id,campaign_name,objective,spend,actions&time_range[since]=2026-11-01&time_range[until]=${hojeISO()}&limit=200`);
      for (const r of (ins.data || [])) console.log(`  ${c} | ${r.campaign_name} | ${r.objective} | R$${r.spend} | acoes=${JSON.stringify((r.actions || []).map(a => a.action_type + ':' + a.value))}`);
    } catch (e) { console.log(c + ' insights: ' + e.message); }
  }
  try {
    const pg = await graph('/me/accounts?fields=id,name&limit=50');
    console.log('paginas no token: ' + JSON.stringify((pg.data || []).map(p => [p.id, p.name])));
    for (const p of (pg.data || [])) {
      try { const f = await graph(`/${p.id}/leadgen_forms?fields=id,name,status,leads_count,created_time&limit=100`); console.log('  formularios da pagina ' + p.name + ': ' + JSON.stringify((f.data || []).map(x => [x.id, x.name, x.status, x.leads_count, String(x.created_time).slice(0, 10)]))); }
      catch (e) { console.log('  formularios ' + p.name + ': ' + e.message); }
    }
  } catch (e) { console.log('paginas: ' + e.message); }
}

async function descobrir2() {
  console.log('== DESCOBRIR 2: leads desde 01/11 por fonte, funil e marcas de Meta ==');
  const since = Math.floor(new Date('2026-11-01T03:00:00Z').getTime() / 1000);
  const pip = await kget('/api/v4/leads/pipelines'); const pn = {}; ((pip._embedded && pip._embedded.pipelines) || []).forEach(p => pn[p.id] = p.name);
  const leads = await kall('/api/v4/leads?with=source_id&filter[created_at][from]=' + since, 'leads', 400);
  console.log('leads criados desde 01/11: ' + leads.length);
  const g = {}; const tagsMeta = {}; const camp = {};
  for (const l of leads) {
    const cf = {}; (l.custom_fields_values || []).forEach(f => cf[f.field_code || f.field_name] = (f.values && f.values[0] && f.values[0].value));
    const tags = ((l._embedded && l._embedded.tags) || []).map(t => t.name);
    const meta = cf.META_CAMPAIGN_ID ? 'metaID' : (tags.some(t => /^fb\d+/.test(t)) ? 'tagfb' : '-');
    const k = (l.source_id || 'sem') + ' | ' + (pn[l.pipeline_id] || l.pipeline_id) + ' | ' + meta;
    g[k] = (g[k] || 0) + 1;
    if (meta !== '-') { tags.forEach(t => tagsMeta[t] = (tagsMeta[t] || 0) + 1); const c = cf.META_CAMPAIGN_ID || '(sem id)'; camp[c] = (camp[c] || 0) + 1; }
  }
  const top = (o, n) => JSON.stringify(Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n));
  console.log('fonte | funil | marca meta: ' + top(g, 80));
  console.log('tags dos leads com marca meta: ' + top(tagsMeta, 40));
  console.log('ids de campanha nos leads: ' + top(camp, 40));
  // amostra de 1 lead por source_id (so nomes de campos e tags, sem valores pessoais)
  const vistos = new Set();
  for (const l of leads) { if (vistos.has(l.source_id) || vistos.size > 15) continue; vistos.add(l.source_id);
    console.log('  source ' + l.source_id + ': campos=' + JSON.stringify((l.custom_fields_values || []).map(f => f.field_code || f.field_name)) + ' tags=' + JSON.stringify(((l._embedded && l._embedded.tags) || []).map(t => t.name)) + ' nome_do_lead_tem_formulario=' + (/form|formul/i.test(l.name || '') ? 'sim' : 'nao')); }
}

// ---------------- APPLY ----------------
const DESDE = process.env.CAMP_DESDE || '2026-10-01';
const toks = x => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z]+/).filter(t => t.length > 1);
const titulo = x => String(x || '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());
function normVend(n) {
  const at = new Set(toks(n)); if (!at.size) return 'Sem responsável';
  if (at.has('julio') || (at.has('leandro') && at.has('nobre'))) return 'Grupo Nobre';
  if (at.has('matheus')) return 'Matheus Gato';
  return titulo(n);
}
const nomeV = v => (v && typeof v === 'object') ? (v.nome || v.descricao || '') : String(v || '');
function isoData(x) { x = String(x || '').trim(); let m = x.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return m[0]; m = x.match(/^(\d{2})\/(\d{2})\/(\d{4})/); if (m) return `${m[3]}-${m[2]}-${m[1]}`; return x.slice(0, 10); }
const mdY = d => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;
function meses(desde) { const out = []; let y = +desde.slice(0, 4), m = +desde.slice(5, 7); const h = hojeISO(); while (`${y}-${String(m).padStart(2, '0')}` <= h.slice(0, 7)) { const ini = `${y}-${String(m).padStart(2, '0')}-01`; const fimD = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); out.push([ini, fimD > h ? h : fimD]); m++; if (m > 12) { m = 1; y++; } } return out; }

async function metaDados() {
  const camps = {}; const dia = {}; const formCamp = {};
  for (const c of CONTAS) {
    // campanhas (nome, objetivo, situacao)
    let url = `/${c}/campaigns?fields=id,name,objective,effective_status,start_time&limit=200`;
    for (let g = 0; url && g < 20; g++) { const j = await graph(url); (j.data || []).forEach(x => camps[x.id] = [x.name, x.objective, x.effective_status, String(x.start_time || '').slice(0, 10)]); url = j.paging && j.paging.next || null; }
    // formulario de cadastro -> campanha (pelo criativo dos anuncios)
    url = `/${c}/ads?fields=campaign_id,creative{object_story_spec,asset_feed_spec}&limit=100`;
    for (let g = 0; url && g < 30; g++) { const j = await graph(url); (j.data || []).forEach(a => { const m = JSON.stringify(a.creative || {}).match(/lead_gen_form_id"?\s*:\s*"?(\d+)/); if (m) formCamp[m[1]] = a.campaign_id; }); url = j.paging && j.paging.next || null; }
    // gasto e resultados por dia e campanha
    url = `/${c}/insights?level=campaign&time_increment=1&fields=campaign_id,spend,impressions,inline_link_clicks,actions&time_range[since]=${DESDE}&time_range[until]=${hojeISO()}&limit=500`;
    for (let g = 0; url && g < 200; g++) {
      const j = await graph(url);
      for (const r of (j.data || [])) {
        const a = {}; (r.actions || []).forEach(x => a[x.action_type] = Number(x.value) || 0);
        const k = r.date_start + '|' + r.campaign_id;
        dia[k] = [r.date_start, r.campaign_id, r2(r.spend), Math.round(r.impressions || 0), Math.round(r.inline_link_clicks || 0),
          Math.round(a['onsite_conversion.lead_grouped'] || a.lead || 0), Math.round(a.landing_page_view || 0),
          Math.round(a['offsite_conversion.fb_pixel_initiate_checkout'] || 0), Math.round(a['offsite_conversion.fb_pixel_purchase'] || 0),
          Math.round(a['onsite_conversion.messaging_conversation_started_7d'] || 0)];
      }
      url = j.paging && j.paging.next || null;
    }
  }
  return { camps, dia: Object.values(dia).sort((x, y) => (x[0] + x[1]).localeCompare(y[0] + y[1])), formCamp };
}

async function aplicar() {
  if (!SKEY) throw new Error('Falta SETTI_KEY');
  const t0 = Date.now();
  // 1) Meta
  const M = await metaDados();
  const gastoTot = M.dia.reduce((s, r) => s + r[2], 0);
  console.log(`Meta: ${Object.keys(M.camps).length} campanhas, ${M.dia.length} linhas dia x campanha, gasto desde ${DESDE} R$${r2(gastoTot)}; formularios ligados a campanha: ${Object.keys(M.formCamp).length}`);

  // 2) Kommo: usuarios, funis, leads de campanha
  const us = {}; (await kall('/api/v4/users', 'users', 5)).forEach(u => us[u.id] = u.name);
  const pip = await kget('/api/v4/leads/pipelines'); const pn = {}, sn = {};
  ((pip._embedded && pip._embedded.pipelines) || []).forEach(p => { pn[p.id] = p.name; ((p._embedded && p._embedded.statuses) || []).forEach(st => sn[p.id + ':' + st.id] = st.name); });
  const since = Math.floor(new Date(DESDE + 'T03:00:00Z').getTime() / 1000);
  const todos = await kall('/api/v4/leads?with=contacts,source_id&filter[created_at][from]=' + since, 'leads', 600);
  const camp = [];
  for (const l of todos) {
    const cf = {}; (l.custom_fields_values || []).forEach(f => cf[f.field_code || f.field_name] = f.values && f.values[0] && f.values[0].value);
    const tags = ((l._embedded && l._embedded.tags) || []).map(t => String(t.name));
    const ftag = tags.find(t => /^fb\d{6,}$/.test(t));
    let cid = null, canal = null;
    if (cf.META_CAMPAIGN_ID) { cid = String(cf.META_CAMPAIGN_ID); canal = 'WhatsApp pelo anúncio'; }
    if (ftag) { const fid = ftag.slice(2); cid = M.formCamp[fid] || cid || ('form:' + fid); canal = 'Formulário do anúncio'; }
    if (!cid) continue;
    camp.push({ l, cid, canal, tags });
  }
  console.log(`Kommo: ${todos.length} leads criados desde ${DESDE}; ${camp.length} vieram de campanha paga`);

  // 3) telefones dos contatos (so na memoria, para casar com o Setti)
  const cids = [...new Set(camp.flatMap(x => ((x.l._embedded && x.l._embedded.contacts) || []).map(c => c.id)))];
  const foneDe = {};
  for (let i = 0; i < cids.length; i += 50) {
    const q = cids.slice(i, i + 50).map(id => 'filter[id][]=' + id).join('&');
    const j = await kget('/api/v4/contacts?limit=250&' + q);
    for (const c of ((j._embedded && j._embedded.contacts) || [])) {
      const fs_ = []; (c.custom_fields_values || []).forEach(f => { if (f.field_code === 'PHONE') (f.values || []).forEach(v => { const d = dg(v.value); if (d.length >= 8) fs_.push(d.slice(-8)); }); });
      foneDe[c.id] = fs_;
    }
  }

  // 4) conversas de cada lead (eventos de mensagem)
  const ev = {};
  const ids = camp.map(x => x.l.id);
  // descobre o formato de filtro que a API aceita (testa no primeiro lote)
  let fmtEv = null;
  {
    const q = ids.slice(0, 10).map(id => 'filter[entity_id][]=' + id).join('&');
    const variantes = [
      `filter[entity][]=lead&${q}&filter[type][]=incoming_chat_message&filter[type][]=outgoing_chat_message`,
      `filter[entity]=lead&${q}&filter[type]=incoming_chat_message,outgoing_chat_message`,
      `filter[entity]=lead&${q.replace(/filter\[entity_id\]\[\]=/g, 'filter[entity_id][]=')}&filter[type][0]=incoming_chat_message&filter[type][1]=outgoing_chat_message`,
    ];
    for (let k = 0; k < variantes.length; k++) {
      const j = await kget('/api/v4/events?' + variantes[k] + '&limit=100');
      const es = (j._embedded && j._embedded.events) || [];
      const tipos = {}; es.forEach(e => tipos[e.type + '/' + e.entity_type] = (tipos[e.type + '/' + e.entity_type] || 0) + 1);
      console.log('  eventos formato ' + k + ': ' + es.length + ' ' + JSON.stringify(tipos) + (j.title ? ' erro=' + j.title + ' ' + JSON.stringify(j['validation-errors'] || j.detail || '').slice(0, 200) : ''));
      if (es.length && fmtEv === null && es.every(e => /chat_message/.test(e.type))) fmtEv = k;
    }
    if (fmtEv === null) fmtEv = 0;
  }
  for (let i = 0; i < ids.length; i += 10) {
    const q = ids.slice(i, i + 10).map(id => 'filter[entity_id][]=' + id).join('&');
    const tiposQ = fmtEv === 1 ? `filter[entity]=lead&${q}&filter[type]=incoming_chat_message,outgoing_chat_message` : fmtEv === 2 ? `filter[entity]=lead&${q}&filter[type][0]=incoming_chat_message&filter[type][1]=outgoing_chat_message` : `filter[entity][]=lead&${q}&filter[type][]=incoming_chat_message&filter[type][]=outgoing_chat_message`;
    for (let p = 1; p <= 20; p++) {
      const j = await kget(`/api/v4/events?${tiposQ}&page=${p}&limit=100`);
      const es = (j._embedded && j._embedded.events) || [];
      for (const e of es) {
        let txt = ''; try { txt = String(e.value_after[0].message.text || ''); } catch (x) {}
        (ev[e.entity_id] = ev[e.entity_id] || []).push({ ts: e.created_at, dir: e.type === 'outgoing_chat_message' ? 'out' : 'in', hum: e.type === 'outgoing_chat_message' && Number(e.created_by) > 0, txt: txt.trim().toLowerCase().slice(0, 80) });
      }
      if (es.length < 100) break;
    }
  }
  console.log('Eventos de mensagem lidos: ' + Object.values(ev).reduce((n, a) => n + a.length, 0) + ' em ' + Object.keys(ev).length + ' leads');
  // textos de botao: mesma frase curta repetida por varios leads conta como clique, nao como resposta
  const freq = {}; Object.values(ev).forEach(ms => new Set(ms.filter(m => m.dir === 'in').map(m => m.txt)).forEach(t => freq[t] = (freq[t] || 0) + 1));
  const ehBotao = t => !t || (t.length <= 45 && (freq[t] || 0) >= 3);

  // 5) Setti: pedidos fechados desde DESDE por telefone
  const vendasFone = {};
  let nPed = 0;
  for (const [ini, fim] of meses(DESDE)) {
    const u = `${SETTI}/educacional/pacotescurso/listar?cod_unidade=1&status=3,5&dt_fechamento_ini=${mdY(ini)}&dt_fechamento_fim=${mdY(fim)}`;
    const r = await fetch(u, { headers: { 'X-Api-Key': SKEY } }); if (!r.ok) throw new Error('Setti HTTP ' + r.status);
    for (const p of ((await r.json()).data || [])) {
      const vn = nomeV(p.vendedor && (p.vendedor.nome || p.vendedor.nm_vendedor) || p.vendedor); if (/israel/i.test(vn)) continue;
      const f = dg((p.comprador || {}).celular); if (f.length < 8) continue;
      let val = 0; (p.itens || []).forEach((it, i) => { const pos = /p[oó]s/i.test(nomeV(it.natureza)); const matr = i === 0 ? Number(p.vl_matricula || 0) : 0; val += pos ? matr : (Number(it.vl_curso || 0) - Number(it.vl_acrescimo || 0) - matr); });
      (vendasFone[f.slice(-8)] = vendasFone[f.slice(-8)] || []).push({ d: isoData(p.dt_fechamento), v: r2(val), ped: String(p.num_pedido || '') });
      nPed++;
    }
  }
  console.log(`Setti: ${nPed} pedidos fechados desde ${DESDE} com telefone`);

  // 6) linhas por lead (sem dado pessoal)
  const usados = new Set();
  const rows = [];
  camp.sort((a, b) => b.l.created_at - a.l.created_at); // o lead mais recente fica com a venda
  for (const x of camp) {
    const l = x.l; const dia = diaBRT(l.created_at * 1000);
    const ms = (ev[l.id] || []).sort((a, b) => a.ts - b.ts);
    const hum = ms.filter(m => m.hum);
    const resp = ms.some(m => m.dir === 'in' && !ehBotao(m.txt)) ? 1 : 0;
    const h1 = hum.length ? r2((hum[0].ts - l.created_at) / 3600) : -1;
    const diasContato = new Set(hum.map(m => diaBRT(m.ts * 1000))).size;
    const fones = ((l._embedded && l._embedded.contacts) || []).flatMap(c => foneDe[c.id] || []);
    let vv = 0, vd = '', np = 0;
    for (const f of fones) for (const s of (vendasFone[f] || [])) { if (usados.has(s.ped) || s.d < addDia(dia, -1)) continue; usados.add(s.ped); vv += s.v; np++; if (!vd || s.d < vd) vd = s.d; }
    const etapa = l.status_id === 142 ? 'Venda ganha' : l.status_id === 143 ? 'Venda perdida' : (sn[l.pipeline_id + ':' + l.status_id] || 'Em aberto');
    const estudante = x.tags.some(t => /estudante|gradua/i.test(t)) ? 1 : 0;
    rows.push([dia, x.cid, x.canal, normVend(us[l.responsible_user_id] || ''), resp, h1, hum.length, diasContato, r2(vv), vd, np, pn[l.pipeline_id] || '', etapa, fones.length ? 1 : 0, estudante]);
  }
  rows.sort((a, b) => a[0].localeCompare(b[0]));
  const tot = rows.reduce((s, r) => s + r[8], 0);
  console.log(`Leads de campanha: ${rows.length} | com venda: ${rows.filter(r => r[8] > 0).length} | receita R$${r2(tot)} | responderam: ${rows.filter(r => r[4]).length}`);
  const porV = {}; rows.forEach(r => { porV[r[3]] = porV[r[3]] || [0, 0, 0]; porV[r[3]][0]++; porV[r[3]][1] += r[4]; porV[r[3]][2] += r[8]; });
  Object.entries(porV).sort((a, b) => b[1][0] - a[1][0]).forEach(([v, a]) => console.log(`  ${v}: leads=${a[0]} responderam=${a[1]} receita=R$${r2(a[2])}`));
  if (MODE !== 'apply') { console.log('MODO CONFERENCIA: nada alterado.'); return; }
  if (!M.dia.length) { console.error('ABORTA: Meta sem dados; nao mexer.'); process.exit(1); }

  const carimbo = new Date(Date.now() - 3 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16);
  const bloco = {
    gerado: carimbo, desde: DESDE,
    fonte: 'Meta Ads (API de Marketing), Kommo (leads de anúncio: formulário e WhatsApp pelo anúncio) e Setti (pedidos fechados casados pelo telefone do lead). Robô do GitHub de 2 em 2 horas.',
    regra: 'Lead de campanha = lead do Kommo que veio de anúncio do Meta (formulário do anúncio ou conversa iniciada no WhatsApp pelo anúncio). Venda = pedido fechado no Setti do mesmo telefone a partir do dia em que o lead entrou. Respondeu = mandou mensagem escrita (clique em botão não conta). 1ª resposta = horas entre a entrada do lead e a primeira mensagem de uma pessoa da equipe.',
    camps: M.camps,
    meta_cols: ['dia', 'campanha', 'gasto', 'impressoes', 'cliques', 'leads_meta', 'visitas_pagina', 'checkouts', 'compras', 'conversas'],
    meta: M.dia,
    lead_cols: ['dia', 'campanha', 'canal', 'consultor', 'respondeu', 'h_1a_resposta', 'msgs_consultor', 'dias_com_contato', 'venda_valor', 'venda_dia', 'pedidos', 'funil', 'etapa', 'tem_telefone', 'estudante'],
    leads: rows
  };
  const lines = fs.readFileSync(HTML, 'utf8').split('\n');
  const idx = lines.findIndex(x => x.indexOf('window.CAMPANHA=') === 0);
  const linha = 'window.CAMPANHA=' + JSON.stringify(bloco) + ';';
  if (idx >= 0) lines[idx] = linha;
  else { const k = lines.findIndex(x => x.indexOf('window.SETTI_KOMMO=') === 0); if (k < 0) throw new Error('nao achei onde inserir'); lines.splice(k + 1, 0, linha); }
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log('OK: window.CAMPANHA gravado (' + rows.length + ' leads, ' + M.dia.length + ' linhas Meta) em ' + Math.round((Date.now() - t0) / 1000) + 's');
}
const addDia = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);

async function main() {
  if (!META || !KTOKEN) throw new Error('Faltam segredos META_TOKEN/KOMMO_TOKEN');
  console.log('== CAMPANHA == MODE=' + MODE);
  if (MODE === 'descobrir') return descobrir();
  if (MODE === 'descobrir2') return descobrir2();
  return aplicar();
}
main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
