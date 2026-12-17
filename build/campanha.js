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

async function main() {
  if (!META || !KTOKEN) throw new Error('Faltam segredos META_TOKEN/KOMMO_TOKEN');
  console.log('== CAMPANHA == MODE=' + MODE);
  if (MODE === 'descobrir') return descobrir();
  if (MODE === 'descobrir2' || MODE === 'dump') return descobrir2();
}
main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
