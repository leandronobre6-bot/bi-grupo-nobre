// build/comercial_ativ.js - Reconstrói window.ATIV (atividade/tempo de resposta) e window.INDIC (indicações)
// do comercial.html pela API do Kommo (events + notes). Roda no GitHub Actions, de hora em hora, sem Claude.
// MODO (env ATIV_MODE): "dump" (PADRAO: so mostra) | "apply" (reescreve os blocos).
// Segredo: KOMMO_TOKEN. REPO PUBLICO: so numeros e nomes de vendedor; NUNCA texto/telefone de cliente.

const fs = require('fs');
const path = require('path');
const MODE = (process.env.ATIV_MODE || 'dump').toLowerCase();
const TOKEN = process.env.KOMMO_TOKEN;
const KOMMO = 'https://gruponobre.kommo.com';
const HTML = path.join(__dirname, '..', 'comercial.html');
const DIAS = Number(process.env.ATIV_DIAS || 30);

const sleep = ms => new Promise(r => setTimeout(r, ms));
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

async function main() {
  if (!TOKEN) throw new Error('Falta segredo KOMMO_TOKEN');
  console.log('== comercial_ativ (DESCOBERTA events/notes) == MODE=' + MODE + ' DIAS=' + DIAS);
  const from = Math.floor((Date.now() - DIAS * 86400 * 1000) / 1000);
  const users = await usuarios();
  console.log('Usuarios: ' + Object.keys(users).length);

  // 1) DESCOBERTA: tipos de evento disponiveis na conta (para montar atividade/tempo de resposta)
  const tipos = {};
  let sampleEvent = null, totalEv = 0;
  for (let p = 1; p <= 6; p++) {
    const j = await kget(`/api/v4/events?filter[created_at][from]=${from}&page=${p}&limit=100`);
    const evs = (j._embedded && j._embedded.events) || [];
    for (const e of evs) { tipos[e.type] = (tipos[e.type] || 0) + 1; if (!sampleEvent && /message/i.test(e.type || '')) sampleEvent = e; totalEv++; }
    if (evs.length < 100) break;
  }
  console.log('Eventos amostrados (6 pag): ' + totalEv);
  console.log('Tipos de evento: ' + JSON.stringify(tipos));
  if (sampleEvent) console.log('Chaves de um evento de mensagem: ' + JSON.stringify(Object.keys(sampleEvent)) + ' | value_after keys: ' + JSON.stringify(sampleEvent.value_after ? Object.keys(sampleEvent.value_after[0] || {}) : 'n/a'));

  // 2) DESCOBERTA: notes de um lead recente (para achar "indicacao" no texto)
  const jl = await kget(`/api/v4/leads?page=1&limit=1&order[created_at]=desc`);
  const lead0 = jl._embedded && jl._embedded.leads && jl._embedded.leads[0];
  if (lead0) {
    const jn = await kget(`/api/v4/leads/${lead0.id}/notes?limit=5`);
    const notes = (jn._embedded && jn._embedded.notes) || [];
    console.log('Notes de 1 lead: ' + notes.length + ' | tipos: ' + JSON.stringify([...new Set(notes.map(n => n.note_type))]));
    if (notes[0]) console.log('note_type/params exemplo: ' + notes[0].note_type + ' / ' + JSON.stringify(Object.keys(notes[0].params || {})));
  }
  console.log('MODO DESCOBERTA: nada alterado. Proximo passo monta ATIV/INDIC com os tipos acima.');
}
main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
