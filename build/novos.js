// build/novos.js - Reconstrói window.NOVOS e window.CLIENTES do comercial.html a partir da API Setti.
// NOVOS    = base de ALUNOS NOVOS: uma linha por aluno unico [primeira_compra, uf]. Denominador do CAC.
// CLIENTES = base de alunos para LTV/especialidades/UF: uma linha por aluno com pedidos, total, extensao/pos,
//            especialidades (bitmask) e ultima compra. Mesma puxada do Setti.
// Roda no GitHub Actions (o runner alcança o Setti; a nuvem do Claude nao).
// MODO (env NOVOS_MODE): "dump" (PADRAO: so mostra numeros) | "apply" (reescreve/insere os blocos).
// Segredo (env): SETTI_KEY. Inicio do historico (env DESDE_YM): padrao 2022-01.
// REPO PUBLICO: o log do Actions e publico. NUNCA imprimir nome/CPF/celular/e-mail/codigo de aluno.
//   O comprador so e usado em memoria como CHAVE para deduplicar; nada de identidade sai no bloco nem no log.

const fs = require('fs');
const path = require('path');

const MODE = (process.env.NOVOS_MODE || 'dump').toLowerCase();
const SETTI_KEY = process.env.SETTI_KEY;
const DESDE_YM = process.env.DESDE_YM || '2022-01';
const SETTI = 'https://educacional24x7.com.br/advance4/api/v1';
const HTML = path.join(__dirname, '..', 'comercial.html');

const nn = v => (v && typeof v === 'object') ? (v.nome || v.descricao || v.nm || '') : (v == null ? '' : String(v));
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const dig = s => String(s || '').replace(/\D/g, '');

// --- Especialidades (mesmas 18 categorias do bloco antigo, na mesma ordem = bit 2^indice) ---
const ESPECIALIDADES = ['Combos e bônus', 'Cuidados paliativos', 'Estética', 'Feridas, laser e estomaterapia',
  'Gestão e liderança', 'Neonatal e pediatria', 'Oncologia e hematologia', 'Outros', 'PICC e acessos vasculares',
  'Perícia e forense', 'Saúde da mulher e obstetrícia', 'Saúde do trabalhador', 'Saúde pública',
  'Sutura e procedimentos', 'Taxas e serviços', 'Terapia intensiva e cardiologia', 'USG e POCUS', 'Urgência e emergência'];
// palavras-chave por indice de categoria (texto do curso e normalizado sem acento antes de casar; pode casar varias)
const semAcento = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const KW = [
  [0, /combo|bonus|black friday|natal premiad|esquenta|kit |10 habilita/],
  [14, /agendamento|aula particular|dependencia|estagio|fora do prazo|mais prazo|dentro do prazo|formacao de (turmas|grupos)|formacao grupos|2a via|reagendament|taxa|multa|inscricao pos|nobreplay stream/],
  [16, /\bpocus\b|ultrassonografia|ultrassom|usg beira leito|\busg\b/],
  [9, /pericia|forense|toxicolog/],
  [2, /estetica|cosmetolog|envelhecimento cutaneo|harmoniza|aromaterapia/],
  [3, /ferida|lesao|lesoes|curativo|estomatera|estomiz|ostom|ulcera|pe diabetico|cicatriz|cobertura|\bpele\b|desbridament|laser|pressao|vacuo|incontinencia/],
  [8, /\bpicc\b|acesso venoso|acessos? vascular|puncao|cateter(?!ismo card)|port.?a.?cath|intraosse|linha media|midline|hipodermoclise|jugular|terapia infusional|umbilical|\bavp\b/],
  [10, /obstetr|\bdiu\b|implanon|gestante|\bparto|partograma|cardiotocografia|perineal|aleitamento|saude da mulher|classificacao de risco em obst/],
  [5, /neonatal|pediatric|pediatria|recem.?nascid|prematuro|oncopediatria/],
  [6, /oncolog|hemato|cancer|quimioterap|radioterap/],
  [15, /\buti\b|terapia intensiva|intensivista|cardiolog|\bcardio|ecmo|ventilacao mecanica|hemodinamica|eletrocardiograma|\becg\b|gasometria|choque|paciente critico|paciente grave|drogas vasoativas|hemoterapia|dialise|coagulograma|interpretacao de exames|analgesia|sedacao|bloqueio neuromuscular|sondas, drenos/],
  [17, /urgencia|emergencia|trauma|pre.?hospitalar|suporte (avancado|basico) de vida|primeiros socorros|triagem|classificacao de risco(?!.*obst)|supraglotic|dispositivo intraosseo/],
  [13, /sutura|instrumentacao|prescricao de medicament/],
  [1, /paliativ/],
  [11, /trabalhador|ocupacional|ergonomia|e.?social|do trabalho|no trabalho|seguranca do trabalho|psicodinamica/],
  [12, /saude da familia|saude publica|\bnasf\b|atencao basica|vacin|imuniza|epidemiolog|vigilancia em saude|sistemas de saude/],
  [4, /gestao|gerenciament|lideranca|auditoria|compliance|qualidade|negociacao|logistica|supply|\bmba\b|administracao de medicament|educacao continuada|seguranca do paciente/]
];
function bitsCurso(nomeRaw) {
  const nome = semAcento(nomeRaw);
  let b = 0, achou = false;
  for (const [idx, re] of KW) { if (re.test(nome)) { b |= (1 << idx); achou = true; } }
  // "com USG" num curso de PICC/acesso: conta como PICC, nao como USG (salvo USG obstetrica)
  if ((b & (1 << 8)) && (b & (1 << 16)) && !/obst/.test(nome)) b &= ~(1 << 16);
  if (!achou) b |= (1 << 7); // Outros
  return b;
}

function isoData(s) {
  s = String(s || '').trim();
  if (!s) return '';
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/); if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = s.match(/^(\d{2})-(\d{2})-(\d{4})/); if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return s.slice(0, 10);
}

function janelasDesde(desdeYm) {
  const [ay, am] = desdeYm.split('-').map(Number);
  const hoje = new Date();
  const out = [];
  let y = ay, mo = am - 1;
  while (y < hoje.getFullYear() || (y === hoje.getFullYear() && mo <= hoje.getMonth())) {
    const ini = new Date(y, mo, 1), fim = new Date(y, mo + 1, 0);
    const f = x => `${String(x.getMonth() + 1).padStart(2, '0')}/${String(x.getDate()).padStart(2, '0')}/${x.getFullYear()}`;
    out.push({ ini: f(ini), fim: f(fim), ym: `${ini.getFullYear()}-${String(ini.getMonth() + 1).padStart(2, '0')}` });
    mo++; if (mo > 11) { mo = 0; y++; }
  }
  return out;
}

async function setti(ini, fim) {
  const u = `${SETTI}/educacional/pacotescurso/listar?cod_unidade=1&status=3,5&dt_fechamento_ini=${ini}&dt_fechamento_fim=${fim}`;
  const res = await fetch(u, { headers: { 'X-Api-Key': SETTI_KEY } });
  if (!res.ok) throw new Error('Setti HTTP ' + res.status + ' em ' + ini + '..' + fim);
  const j = await res.json();
  return j.data || [];
}

function chaveAluno(comp) {
  const cod = nn(comp.codigo); if (cod) return 'c:' + cod;
  const cpf = dig(comp.cpf); if (cpf.length >= 11) return 'd:' + cpf;
  const email = String(comp.email || '').trim().toLowerCase(); if (email) return 'e:' + email;
  const nome = String(comp.nome || '').trim().toLowerCase(); return nome ? 'n:' + nome : '';
}

function carregaLinhas() { return fs.readFileSync(HTML, 'utf8').split('\n'); }

async function main() {
  if (!SETTI_KEY) throw new Error('Falta segredo SETTI_KEY');
  console.log('== NOVOS/CLIENTES (Setti -> BI) == MODE=' + MODE + ' DESDE=' + DESDE_YM);
  const janelas = janelasDesde(DESDE_YM);
  console.log('Janela: ' + janelas[0].ym + ' .. ' + janelas[janelas.length - 1].ym + ' (' + janelas.length + ' meses)');

  // aluno -> acumulador
  const aluno = new Map();
  const fatMes = {};
  let totPedidos = 0;

  for (const j of janelas) {
    let pedidos;
    try { pedidos = await setti(j.ini, j.fim); } catch (e) { console.error('ERRO Setti ' + j.ym + ': ' + e.message); throw e; }
    totPedidos += pedidos.length;
    for (const p of pedidos) {
      const comp = p.comprador || {};
      const k = chaveAluno(comp);
      const data = isoData(p.dt_fechamento);
      if (!data) continue;
      const itens = p.itens || [];
      const matr = r2(p.vl_matricula);
      // valor do pedido (igual VENDAS): soma dos itens (vl_curso - vl_acrescimo) menos matricula uma vez
      let valPed = 0; let temValido = false;
      for (const it of itens) { valPed += r2(it.vl_curso) - r2(it.vl_acrescimo); if (!it.dt_devolucao) temValido = true; }
      valPed = r2(valPed - matr);
      if (!itens.length) temValido = true;
      const ymPed = data.slice(0, 7);
      fatMes[ymPed] = r2((fatMes[ymPed] || 0) + valPed);
      if (!k || !temValido) continue;
      const uf = nn((comp.endereco || {}).uf || comp.uf || '');
      let a = aluno.get(k);
      if (!a) { a = { primeira: data, uf, ult: data, ped: new Set(), total: 0, vext: 0, vpos: 0, pext: '', ppos: '', bits: 0 }; aluno.set(k, a); }
      if (data < a.primeira) { a.primeira = data; a.uf = uf; }
      if (data > a.ult) a.ult = data;
      a.ped.add(String(p.num_pedido || p.cod_pedido || (data + Math.random())));
      a.total = r2(a.total + valPed);
      for (const it of itens) {
        if (it.dt_devolucao) continue;
        const nome = nn(it.curso);
        a.bits |= bitsCurso(nome);
        const nat = nn(it.natureza);
        const vit = r2(r2(it.vl_curso) - r2(it.vl_acrescimo));
        if (nat === 'Extensão') { a.vext = r2(a.vext + vit); if (!a.pext || data < a.pext) a.pext = data; }
        else if (nat === 'Pós graduação') { a.vpos = r2(a.vpos + vit); if (!a.ppos || data < a.ppos) a.ppos = data; }
      }
    }
    if (pedidos.length) console.log('  ' + j.ym + ': ' + pedidos.length + ' pedidos | alunos unicos ate aqui: ' + aluno.size);
  }

  const alunos = [...aluno.values()];
  // NOVOS: [primeira_compra, uf]
  const rowsNovos = alunos.map(a => [a.primeira, a.uf]).sort((x, y) => x[0].localeCompare(y[0]));
  // CLIENTES: [primeira_compra, uf, pedidos, total, valor_extensao, valor_pos, primeira_extensao, primeira_pos, especialidades_bits, ultima_compra]
  const rowsCli = alunos.map(a => [a.primeira, a.uf, a.ped.size, r2(a.total), r2(a.vext), r2(a.vpos), a.pext || '', a.ppos || '', a.bits, a.ult])
    .sort((x, y) => x[0].localeCompare(y[0]));

  const novosMes = {};
  for (const r of rowsNovos) { const ym = r[0].slice(0, 7); novosMes[ym] = (novosMes[ym] || 0) + 1; }
  console.log('Total pedidos: ' + totPedidos + ' | alunos unicos: ' + alunos.length);
  const meses = Object.keys(novosMes).sort().slice(-8);
  console.log('Alunos novos / faturamento por mes (ultimos 8):');
  for (const m of meses) console.log('  ' + m + ': novos=' + (novosMes[m] || 0) + ' | faturamento=R$' + r2(fatMes[m] || 0));
  // distribuicao de especialidades (conferencia contra a base antiga)
  const dist = ESPECIALIDADES.map((_, i) => 0);
  for (const a of alunos) for (let i = 0; i < 18; i++) if (a.bits & (1 << i)) dist[i]++;
  console.log('Especialidades (alunos com o bit):');
  ESPECIALIDADES.forEach((nm, i) => console.log('  ' + String(i).padStart(2) + ' ' + nm.padEnd(34) + dist[i]));

  if (alunos.length < 100) { console.error('ABORTA: so ' + alunos.length + ' alunos (<100); nao gravar.'); process.exit(1); }
  if (MODE !== 'apply') { console.log('MODO CONFERENCIA: nada alterado. Para valer, NOVOS_MODE=apply.'); return; }

  const carimbo = new Date(Date.now() - 3 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16);
  const objNovos = {
    gerado: carimbo,
    obs: 'Uma linha por aluno unico (chave = codigo/CPF/e-mail/nome do Setti, usada so para deduplicar e NUNCA guardada). Data da primeira compra fechada sem devolucao. Denominador do CAC.',
    fonte: 'API Setti Advance (GitHub Actions): historico desde ' + DESDE_YM + ', status Fechado (3,5).',
    cols: ['primeira_compra', 'uf'], rows: rowsNovos, total_alunos: rowsNovos.length, novos_mes: novosMes, faturamento_mes: fatMes
  };
  const objCli = {
    gerado: carimbo,
    obs: 'Uma linha por aluno (dedup por codigo/CPF/e-mail/nome do Setti, sem guardar nenhum). So pedidos fechados sem devolucao. Via API Setti.',
    especialidades: ESPECIALIDADES,
    cols: ['primeira_compra', 'uf', 'pedidos', 'total', 'valor_extensao', 'valor_pos', 'primeira_extensao', 'primeira_pos', 'especialidades_bits', 'ultima_compra'],
    rows: rowsCli
  };

  const lines = carregaLinhas();
  let iN = -1, iC = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].indexOf('window.NOVOS=') === 0) iN = i;
    if (lines[i].indexOf('window.CLIENTES=') === 0) iC = i;
  }
  const linhaN = 'window.NOVOS=' + JSON.stringify(objNovos) + ';';
  const linhaC = 'window.CLIENTES=' + JSON.stringify(objCli) + ';';
  if (iC >= 0) lines[iC] = linhaC; else throw new Error('nao achei window.CLIENTES para reescrever');
  if (iN >= 0) lines[iN] = linhaN;
  else { // insere NOVOS logo apos CLIENTES
    const pos = (iC >= 0 ? iC : lines.length - 1) + 1; lines.splice(pos, 0, linhaN);
  }
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log('OK: window.NOVOS (' + rowsNovos.length + ') e window.CLIENTES (' + rowsCli.length + ') atualizados. gerado=' + carimbo);
}
if (require.main === module) {
  main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
} else {
  module.exports = { bitsCurso, ESPECIALIDADES };
}
