// build/leads_site.js - Leads do site ("Ver preço" e compra) para o BI, lidos do Kommo pela API.
// Substitui a planilha que dependia do computador Secretaria. Grava LEADS_CSV em data/comercial.json
// no mesmo formato da planilha, SEM nome e SEM telefone (colunas ficam vazias).
// MODO (env LS_MODE): "dump" | "apply". Segredo: KOMMO_TOKEN. REPO PUBLICO: nada de cliente no log.
const fs = require('fs');
const path = require('path');
const MODE = (process.env.LS_MODE || 'dump').toLowerCase();
const TOKEN = process.env.KOMMO_TOKEN;
const KOMMO = 'https://gruponobre.kommo.com';
const ARQ = path.join(__dirname, '..', 'data', 'comercial.json');
const CORTE = process.env.LS_DESDE || '2026-11-01'; // antes disso fica o que veio da planilha
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function kget(pq) {
  for (let t = 1; t <= 5; t++) {
    await sleep(t === 1 ? 170 : 500 * t);
    try { const r = await fetch(KOMMO + pq, { headers: { Authorization: 'Bearer ' + TOKEN, Accept: 'application/json' } }); if (r.status === 204) return { _embedded: {} }; if (r.status === 429) { await sleep(3000); continue; } return await r.json().catch(() => ({})); }
    catch (e) { if (t === 5) throw e; }
  }
  return {};
}
const dataBR = s => { const d = new Date(s * 1000 - 3 * 3600 * 1000).toISOString(); return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)} ${d.slice(11, 19)}`; };
const iso = br => `${br.slice(6, 10)}-${br.slice(3, 5)}-${br.slice(0, 2)}`;
const csvq = v => { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '));

function aplica(linhasCsv) {
  const J = JSON.parse(fs.readFileSync(ARQ, 'utf8'));
  const velho = String(J.LEADS_CSV || '').split('\n');
  const cab = 'Carimbo de data/hora,Nome,Telefone comercial,Estado,Lead titulo,referrer,Origem,utm_campaign';
  const antigas = velho.slice(1).filter(l => /^\d{2}\/\d{2}\/\d{4}/.test(l) && iso(l.slice(0, 10)) < CORTE);
  J.LEADS_CSV = [cab, ...antigas, ...linhasCsv].join('\n');
  J.SNAP_TS = Date.now();
  fs.writeFileSync(ARQ, JSON.stringify(J));
  console.log('OK: LEADS_CSV com ' + antigas.length + ' linhas antigas da planilha + ' + linhasCsv.length + ' do Kommo.');
}

async function main() {
  if (MODE === 'patch') { aplica(JSON.parse(fs.readFileSync('/tmp/leads_site.json', 'utf8'))); return; }
  if (!TOKEN) throw new Error('Falta KOMMO_TOKEN');
  const since = Math.floor(new Date(CORTE + 'T03:00:00Z').getTime() / 1000);
  const leads = [];
  for (let p = 1; p <= 600; p++) { const j = await kget(`/api/v4/leads?with=contacts,source_id&filter[created_at][from]=${since}&page=${p}&limit=250`); const ls = (j._embedded && j._embedded.leads) || []; leads.push(...ls); if (ls.length < 250) break; }
  const site = leads.filter(l => { const tags = ((l._embedded && l._embedded.tags) || []).map(t => t.name); const cf = (l.custom_fields_values || []).map(f => f.field_code); return tags.some(t => /^site\./.test(t)) || cf.includes('REFERRER'); });
  console.log('Leads desde ' + CORTE + ': ' + leads.length + ' | do site: ' + site.length);
  const cids = [...new Set(site.flatMap(l => ((l._embedded && l._embedded.contacts) || []).map(c => c.id)))];
  const ufDe = {}; const prodDe = {}; const camposContato = {};
  for (let i = 0; i < cids.length; i += 50) {
    const j = await kget('/api/v4/contacts?limit=250&' + cids.slice(i, i + 50).map(id => 'filter[id][]=' + id).join('&'));
    for (const c of ((j._embedded && j._embedded.contacts) || [])) {
      for (const f of (c.custom_fields_values || [])) {
        camposContato[f.field_name] = (camposContato[f.field_name] || 0) + 1;
        if (/^produto$/i.test(f.field_name)) prodDe[c.id] = String((f.values[0] || {}).value || '');
        if (/estado|^uf$/i.test(f.field_name)) { const v = String((f.values[0] || {}).value || '').trim().toUpperCase(); const sigla = UFS.has(v) ? v : (v.match(/\b([A-Z]{2})\b/) || [])[1]; if (sigla && UFS.has(sigla)) ufDe[c.id] = sigla; }
      }
    }
  }
  console.log('Campos dos contatos do site (nome: qtd): ' + JSON.stringify(camposContato));
  const linhas = site.map(l => {
    const cf = {}; (l.custom_fields_values || []).forEach(f => cf[f.field_code || f.field_name] = (f.values[0] || {}).value);
    const tags = ((l._embedded && l._embedded.tags) || []).map(t => t.name);
    const uf = ((l._embedded && l._embedded.contacts) || []).map(c => ufDe[c.id]).find(Boolean) || '';
    const tipo = tags.includes('site.compra') ? 'Compra' : tags.includes('site.pos') ? 'Ver preço | Pós' : 'Ver preço';
    // titulo do lead so entra se for nome de curso (nunca nome de pessoa); senao usa o Produto do contato
    const ehCurso = t => /habilita|curso|p[oó]s|combo|mba|enferm|especializa|capacita|forma[cç][aã]o|triagem|sutura|picc|pocus|usg|diu|implanon|laser|feridas|uti|instrumenta/i.test(String(t || ''));
    const prod = ((l._embedded && l._embedded.contacts) || []).map(c => prodDe[c.id]).find(Boolean) || '';
    const titulo = ehCurso(l.name) ? l.name : (ehCurso(prod) ? prod : 'Curso não informado');
    return [dataBR(l.created_at), '', '', uf, titulo, cf.REFERRER || '', 'Site Grupo Nobre | ' + tipo, cf.UTM_CAMPAIGN || ''];
  }).sort((a, b) => iso(a[0]).localeCompare(iso(b[0])) || a[0].localeCompare(b[0]));
  const porMes = {}; linhas.forEach(r => { const m = iso(r[0]).slice(0, 7); porMes[m] = (porMes[m] || 0) + 1; });
  console.log('Leads do site por mes: ' + JSON.stringify(porMes) + ' | com UF: ' + linhas.filter(r => r[3]).length);
  const nomes = {}; linhas.forEach(r => { const k = r[4] === 'Curso não informado' ? 'sem curso' : 'curso'; nomes[k] = (nomes[k] || 0) + 1; });
  console.log('Titulo dos leads: ' + JSON.stringify(nomes));
  if (!linhas.length) { console.error('ABORTA: nenhum lead do site; nao mexer.'); process.exit(1); }
  if (MODE !== 'apply') { console.log('MODO CONFERENCIA: nada alterado.'); return; }
  const csv = linhas.map(r => r.map(csvq).join(','));
  fs.writeFileSync('/tmp/leads_site.json', JSON.stringify(csv));
  aplica(csv);
}
main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
