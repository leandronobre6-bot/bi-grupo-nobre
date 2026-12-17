// build/comercial_ativ.js - Reconstrói window.ATIV (atividade/tempo de resposta por vendedor/dia) e
// window.INDIC (indicacoes: pedidas/conseguidas) do comercial.html pela API de EVENTS do Kommo
// (outgoing_chat_message / incoming_chat_message). Roda no GitHub Actions, de 2 em 2 horas, sem Claude.
// MODO (env ATIV_MODE): "dump" (PADRAO: so mostra) | "apply" (reescreve os blocos).
// Segredo: KOMMO_TOKEN. REPO PUBLICO: so numeros e nomes de vendedor; NUNCA texto/telefone de cliente no bloco.

const fs = require('fs');
const path = require('path');
const MODE = (process.env.ATIV_MODE || 'dump').toLowerCase();
const TOKEN = process.env.KOMMO_TOKEN;
const KOMMO = 'https://gruponobre.kommo.com';
const HTML = path.join(__dirname, '..', 'comercial.html');
const DIAS = Number(process.env.ATIV_DIAS || 45);

const sleep = ms => new Promise(r => setTimeout(r, ms));
const toks = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z]+/).filter(t => t.length > 1);
const titulo = s => String(s || '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());
const ALIAS = [{ tem: ['matheus'], nome: 'Matheus Gato' }];
function normVend(apiName) {
  const at = new Set(toks(apiName));
  if (at.size === 0 || at.has('israel')) return 'Sem responsável'; // Israel (administrativo) fica fora do BI
  if (at.has('julio') || (at.has('leandro') && at.has('nobre'))) return 'Grupo Nobre';
  for (const a of ALIAS) if (a.tem.every(t => at.has(t))) return a.nome;
  return titulo(apiName);
}
const NAO_VEND = new Set(['Sem responsável']);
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
const diaBRT = tsSec => new Date(tsSec * 1000 - 3 * 3600 * 1000).toISOString().slice(0, 10);
const horaBRT = tsSec => new Date(tsSec * 1000 - 3 * 3600 * 1000).getUTCHours();
const msgTexto = ev => { try { const m = ev.value_after && ev.value_after[0] && ev.value_after[0].message; return m ? String(m.text || '') : ''; } catch (e) { return ''; } };

function carregaBloco(lines, nome) {
  const idx = lines.findIndex(l => l.indexOf('window.' + nome + '=') === 0);
  if (idx < 0) throw new Error('nao achei window.' + nome);
  const obj = JSON.parse(lines[idx].replace(new RegExp('^window\\.' + nome + '='), '').replace(/;\s*$/, ''));
  return { idx, obj };
}

async function main() {
  if (!TOKEN) throw new Error('Falta segredo KOMMO_TOKEN');
  console.log('== comercial_ativ (ATIV/INDIC) == MODE=' + MODE + ' DIAS=' + DIAS);
  const from = Math.floor((Date.now() - DIAS * 86400 * 1000) / 1000);
  if (MODE === 'debug') {
    const j = await kget(`/api/v4/events?filter[type]=incoming_chat_message&filter[created_at][from]=${from}&page=1&limit=5`);
    const evs = (j._embedded && j._embedded.events) || [];
    console.log('qtd=' + evs.length);
    for (const e of evs.slice(0, 3)) {
      console.log('--- evento ---');
      console.log('keys=' + JSON.stringify(Object.keys(e)));
      console.log('value_after=' + JSON.stringify(e.value_after));
    }
    return;
  }
  if (MODE === 'notesprobe') {
    // confirma que da pra ler notas de todos os leads (endpoint global) e onde fica o texto
    async function probe(p) { try { const r = await fetch(KOMMO + p, { headers: { Authorization: 'Bearer ' + TOKEN, Accept: 'application/json' } }); const t = await r.text(); return { s: r.status, body: t.slice(0, 500) }; } catch (e) { return { s: 0, body: 'ERRO ' + (e && e.message) }; } }
    const g = await probe(`/api/v4/leads/notes?filter[created_at][from]=${from}&page=1&limit=3`);
    console.log('leads/notes global status=' + g.s);
    console.log('amostra=' + g.body);
    return;
  }
  if (MODE === 'chatprobe') {
    // sondagem: o que o token alcanca da API de Chats (amojo) do Kommo
    async function probe(p) { try { const r = await fetch(KOMMO + p, { headers: { Authorization: 'Bearer ' + TOKEN, Accept: 'application/json' } }); const t = await r.text(); return r.status + ' ' + t.slice(0, 300); } catch (e) { return 'ERRO ' + (e && e.message); } }
    console.log('account amojo_id: ' + await probe('/api/v4/account?with=amojo_id,amojo_rights,user_groups'));
    console.log('talks: ' + await probe('/api/v4/talks?limit=2'));
    // 1 talk_id de um evento recente para testar leitura de mensagens
    const j = await kget(`/api/v4/events?filter[type]=incoming_chat_message&filter[created_at][from]=${from}&page=1&limit=1`);
    const ev = (j._embedded && j._embedded.events || [])[0];
    const talkId = ev && ev.value_after && ev.value_after[0] && ev.value_after[0].message && ev.value_after[0].message.talk_id;
    const leadId = ev && ev.entity_id;
    console.log('talk_id amostra=' + talkId + ' lead=' + leadId);
    if (talkId) console.log('talk: ' + await probe('/api/v4/talks/' + talkId));
    if (leadId) console.log('chats do lead: ' + await probe('/api/v4/leads/' + leadId + '/chats'));
    return;
  }
  const users = await usuarios();

  // puxa eventos de mensagem (entra e sai) na janela
  const porLead = {}; // leadId -> [{ts,dir,user}]
  let totOut = 0, totIn = 0;
  for (const tipo of ['outgoing_chat_message', 'incoming_chat_message']) {
    for (let p = 1; p <= 250; p++) {
      let j;
      try { j = await kget(`/api/v4/events?filter[type]=${tipo}&filter[created_at][from]=${from}&page=${p}&limit=250`); }
      catch (e) { console.log('  ' + tipo + ' parou na pag ' + p + ' (' + (e && e.message) + ')'); break; }
      const evs = (j._embedded && j._embedded.events) || [];
      for (const e of evs) {
        const lead = e.entity_id; if (e.entity_type !== 'lead' || !lead) continue;
        const dir = tipo === 'outgoing_chat_message' ? 'out' : 'in';
        const user = dir === 'out' ? normVend(users[e.created_by] || '') : null;
        (porLead[lead] = porLead[lead] || []).push({ ts: e.created_at, dir, user });
        if (dir === 'out') totOut++; else totIn++;
      }
      if (evs.length < 250) break;
    }
  }
  console.log('Mensagens: saida=' + totOut + ' entrada=' + totIn + ' | leads com conversa=' + Object.keys(porLead).length);

  // leads do funil Comercial (decisao de 17/12/2026: o controle do desenvolvimento do time usa so o funil Comercial)
  const COMERCIAL = 13666616; const doComercial = new Set();
  for (let p = 1; p <= 400; p++) {
    let j; try { j = await kget(`/api/v4/leads?filter[pipeline_id][]=${COMERCIAL}&filter[updated_at][from]=${from}&page=${p}&limit=250`); } catch (e) { console.log('  leads do Comercial parou na pag ' + p); break; }
    const ls = (j._embedded && j._embedded.leads) || []; ls.forEach(l => doComercial.add(String(l.id))); if (ls.length < 250) break;
  }
  console.log('Leads do funil Comercial mexidos na janela: ' + doComercial.size);
  function agrega(filtroLead) {
  // ATIV por (dia, vendedor): enviadas, conversas, r15, r60, soma_min_cap24h, n_resp
  const ag = {}; // dia|vend -> {...}
  const key = (d, v) => d + '|' + v;
  const bump = (d, v, f, x) => { const k = key(d, v); if (!ag[k]) ag[k] = { dia: d, vend: v, enviadas: 0, leads: new Set(), r15: 0, r60: 0, somaMin: 0, nResp: 0 }; ag[k][f] = f === 'leads' ? ag[k].leads.add(x) : ag[k][f] + x; };
  const horaAg = {}; // hora -> enviadas
  let somaGlobal = [], respondidasTot = 0;
  for (const lead of Object.keys(porLead)) {
    if (filtroLead && !filtroLead(lead)) continue;
    const msgs = porLead[lead].filter(m => m.ts).sort((a, b) => a.ts - b.ts);
    // enviadas + conversas + distribuicao por hora
    for (const m of msgs) if (m.dir === 'out' && m.user && !NAO_VEND.has(m.user)) {
      const d = diaBRT(m.ts); bump(d, m.user, 'enviadas', 1); bump(d, m.user, 'leads', lead);
      horaAg[horaBRT(m.ts)] = (horaAg[horaBRT(m.ts)] || 0) + 1;
    }
    // tempo de resposta: cada entrada seguida de uma saida (<=24h) conta para o vendedor que respondeu
    for (let i = 0; i < msgs.length; i++) {
      if (msgs[i].dir !== 'in') continue;
      // proxima saida
      let j = i + 1; while (j < msgs.length && msgs[j].dir !== 'out') j++;
      if (j >= msgs.length) break;
      const out = msgs[j]; const delta = (out.ts - msgs[i].ts) / 60; // minutos
      if (delta < 0 || delta > 24 * 60) continue;
      const v = out.user; if (!v || NAO_VEND.has(v)) continue;
      const d = diaBRT(out.ts);
      bump(d, v, 'r15', delta <= 15 ? 1 : 0); bump(d, v, 'r60', delta <= 60 ? 1 : 0);
      bump(d, v, 'somaMin', Math.min(delta, 24 * 60)); bump(d, v, 'nResp', 1);
      somaGlobal.push(delta); respondidasTot++;
    }
  }
  const rows = Object.values(ag).map(a => [a.dia, a.vend, a.enviadas, a.leads.size, a.r15, a.r60, Math.round(a.somaMin), a.nResp, 1]).sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1]));
  return { rows, horaAg, somaGlobal, respondidasTot };
  }
  const tudo = agrega(null);
  const rows = tudo.rows, horaAg = tudo.horaAg, somaGlobal = tudo.somaGlobal, respondidasTot = tudo.respondidasTot;
  const rowsCom = agrega(l => doComercial.has(String(l))).rows;
  console.log('ATIV so do funil Comercial: ' + rowsCom.length + ' linhas (dia x vendedor)');
  somaGlobal.sort((a, b) => a - b);
  const mediana = somaGlobal.length ? Math.round(somaGlobal[Math.floor(somaGlobal.length / 2)] * 10) / 10 : 0;
  const hora = Array.from({ length: 24 }, (_, h) => [h, horaAg[h] || 0]);

  // INDIC: le as notas "INDICACAO_BOT" que o robo do Kommo (Salesbot) coloca no lead quando o cliente
  // menciona indicacao na conversa. Cada nota ja traz responsible_user_id (vendedor) e entity_id (lead).
  const MARCADOR = 'INDICACAO_BOT';
  const indPorVend = {}; // vendedor -> Set(leadId)
  let totNotas = 0;
  for (let p = 1; p <= 200; p++) {
    let j;
    try { j = await kget(`/api/v4/leads/notes?filter[note_type]=common&filter[created_at][from]=${from}&order[created_at]=desc&page=${p}&limit=250`); }
    catch (e) { console.log('  notas parou na pag ' + p + ' (' + (e && e.message) + ')'); break; }
    const ns = (j._embedded && j._embedded.notes) || [];
    for (const n of ns) {
      totNotas++;
      const txt = (n.params && (n.params.text || n.params.service || '')) || '';
      if (String(txt).indexOf(MARCADOR) < 0) continue;
      const vend = normVend(users[n.responsible_user_id] || '');
      if (NAO_VEND.has(vend)) continue;
      (indPorVend[vend] = indPorVend[vend] || new Set()).add(n.entity_id);
    }
    if (ns.length < 250) break;
  }
  // INDIC (2): leads criados no periodo cuja ORIGEM (campo Origem/Fonte/Canal) ou etiqueta diz "Indicação".
  // E o que o vendedor marca no Kommo quando o lead veio indicado; conta por vendedor responsavel.
  let indLeads = 0;
  try {
    const cj = await kget('/api/v4/leads/custom_fields?limit=250');
    const cfs = ((cj._embedded && cj._embedded.custom_fields) || []).filter(c => /origem|fonte|canal|source|indica/i.test(c.name || ''));
    const ids = new Set(cfs.map(c => c.id));
    for (let p = 1; p <= 400; p++) {
      let j;
      try { j = await kget(`/api/v4/leads?filter[created_at][from]=${from}&with=tags&page=${p}&limit=250`); }
      catch (e) { console.log('  leads (indicacao) parou na pag ' + p + ' (' + (e && e.message) + ')'); break; }
      const ls = (j._embedded && j._embedded.leads) || [];
      for (const l of ls) {
        let ind = ((l._embedded && l._embedded.tags) || []).some(t => /indica/i.test(t.name || ''));
        if (!ind) for (const f of (l.custom_fields_values || [])) {
          if (!ids.has(f.field_id)) continue;
          if ((f.values || []).some(v => /indica/i.test(String(v && (v.value != null ? v.value : v))))) { ind = true; break; }
        }
        if (!ind) continue;
        const vend = normVend(users[l.responsible_user_id] || '');
        if (!vend || NAO_VEND.has(vend)) continue;
        (indPorVend[vend] = indPorVend[vend] || new Set()).add(l.id); indLeads++;
      }
      if (ls.length < 250) break;
    }
  } catch (e) { console.log('  indicacao por origem falhou: ' + (e && e.message)); }
  console.log('INDIC por origem/etiqueta "Indicação": ' + indLeads + ' leads');
  const indRows = Object.keys(indPorVend).map(v => [v, 0, indPorVend[v].size]).sort((a, b) => b[2] - a[2]);
  const indTotal = indRows.reduce((s, r) => s + r[2], 0);

  console.log('ATIV linhas (dia x vendedor): ' + rows.length + ' | mediana resposta=' + mediana + ' min | respondidas=' + respondidasTot);
  console.log('INDIC (notas ' + MARCADOR + '): ' + indTotal + ' indicacoes | notas common lidas=' + totNotas);
  indRows.forEach(r => console.log(`  ${r[0]}: conseguidas=${r[2]}`));
  console.log('Atividade por vendedor (total enviadas / respondidas):');
  const porV = {}; rows.forEach(r => { porV[r[1]] = porV[r[1]] || { env: 0, resp: 0 }; porV[r[1]].env += r[2]; porV[r[1]].resp += r[7]; });
  Object.keys(porV).sort((a, b) => porV[b].env - porV[a].env).forEach(v => console.log(`  ${v}: enviadas=${porV[v].env} respondidas=${porV[v].resp}`));

  if (rows.length === 0) { console.error('ABORTA: 0 atividade; nao mexer.'); process.exit(1); }
  if (MODE !== 'apply') { console.log('MODO CONFERENCIA: nada alterado. Para valer, ATIV_MODE=apply.'); return; }

  const lines = fs.readFileSync(HTML, 'utf8').split('\n');
  const carimbo = new Date(Date.now() - 3 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16);
  const desde = diaBRT(from), ate = diaBRT(Math.floor(Date.now() / 1000));
  const A = carregaBloco(lines, 'ATIV');
  A.obj.desde = desde; A.obj.ate = ate; A.obj.mediana_min = mediana; A.obj.respondidas = respondidasTot;
  A.obj.vendedor_dia = rows; A.obj.vendedor_dia_comercial = rowsCom; A.obj.hora = hora; A.obj.gerado = carimbo;
  A.obj.fonte = 'API Kommo (eventos outgoing/incoming_chat_message)';
  lines[A.idx] = 'window.ATIV=' + JSON.stringify(A.obj) + ';';
  // INDIC: vem das notas INDICACAO_BOT que o Salesbot do Kommo poe no lead quando o cliente
  // cita indicacao na conversa. Grava SEMPRE (mesmo vazio) para nunca mostrar dado velho.
  {
    const I = carregaBloco(lines, 'INDIC');
    I.obj.desde = desde; I.obj.rows = indRows; I.obj.gerado = carimbo;
    I.obj.cols = ['vendedor', 'pedidas', 'conseguidas'];
    I.obj.obs = 'Automatico (API Kommo): conta os leads que chegaram por indicação (origem ou etiqueta "Indicação" no Kommo, e a marca do robozinho na conversa) por vendedor desde ' + desde + '.';
    lines[I.idx] = 'window.INDIC=' + JSON.stringify(I.obj) + ';';
  }
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log('OK: window.ATIV e INDIC reescritos. gerado=' + carimbo + ' | indicacoes=' + indTotal);
}
main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
