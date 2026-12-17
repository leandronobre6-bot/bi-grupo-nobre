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
  const csv = linhas.map(r => r.map(csvq).join(','));
  fs.writeFileSync('/tmp/leads_site.json', JSON.stringify(csv));
  aplica(csv);
}
main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
