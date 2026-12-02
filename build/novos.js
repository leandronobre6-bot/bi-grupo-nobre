// build/novos.js - Reconstrói window.NOVOS do comercial.html a partir da API Setti (Grupo Nobre).
// window.NOVOS = base de ALUNOS NOVOS: uma linha por aluno unico, com a data da PRIMEIRA compra e a UF.
// É o denominador do CAC (alunos novos no periodo). Também traz faturamento/alunos por mes (so para log/conferencia).
// Roda no GitHub Actions (o runner alcança o Setti; a nuvem do Claude nao).
// MODO (env NOVOS_MODE): "dump" (PADRAO: so mostra numeros, NAO altera nada) | "apply" (reescreve/insere o bloco).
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

// data ISO (YYYY-MM-DD) a partir do dt_fechamento do Setti (aceita d/m/Y, Y-m-d, ou com hora)
function isoData(s) {
  s = String(s || '').trim();
  if (!s) return '';
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/); if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = s.match(/^(\d{2})-(\d{2})-(\d{4})/); if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return s.slice(0, 10);
}

// lista de janelas mensais do inicio (DESDE_YM) ate o mes atual, inclusive
function janelasDesde(desdeYm) {
  const [ay, am] = desdeYm.split('-').map(Number);
  const hoje = new Date();
  const out = [];
  let y = ay, mo = am - 1; // mo 0-based
  while (y < hoje.getFullYear() || (y === hoje.getFullYear() && mo <= hoje.getMonth())) {
    const ini = new Date(y, mo, 1);
    const fim = new Date(y, mo + 1, 0);
    const f = x => `${String(x.getMonth() + 1).padStart(2, '0')}/${String(x.getDate()).padStart(2, '0')}/${x.getFullYear()}`;
    const ym = `${ini.getFullYear()}-${String(ini.getMonth() + 1).padStart(2, '0')}`;
    out.push({ ini: f(ini), fim: f(fim), ym });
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

// chave de aluno (so em memoria; nunca sai): prioridade codigo > cpf > e-mail > nome
function chaveAluno(comp) {
  const cod = nn(comp.codigo);
  if (cod) return 'c:' + cod;
  const cpf = dig(comp.cpf);
  if (cpf.length >= 11) return 'd:' + cpf;
  const email = String(comp.email || '').trim().toLowerCase();
  if (email) return 'e:' + email;
  const nome = String(comp.nome || '').trim().toLowerCase();
  return nome ? 'n:' + nome : '';
}

function valorPedido(p) {
  // mesma regra do VENDAS: por item (vl_curso - vl_acrescimo), menos a matricula uma vez no pedido
  const itens = p.itens || [];
  let v = 0;
  itens.forEach((it, i) => { v += r2(it.vl_curso) - r2(it.vl_acrescimo); });
  v -= r2(p.vl_matricula);
  return r2(v);
}

function pedidoTemValido(p) {
  // conta se o pedido tem ao menos 1 item SEM devolucao (pedido fechado "sem devolucao")
  const itens = p.itens || [];
  if (!itens.length) return true; // sem itens detalhados: considera valido
  return itens.some(it => !it.dt_devolucao);
}

function carregaLinhas() {
  return fs.readFileSync(HTML, 'utf8').split('\n');
}

async function main() {
  if (!SETTI_KEY) throw new Error('Falta segredo SETTI_KEY');
  console.log('== NOVOS (Setti -> BI) == MODE=' + MODE + ' DESDE=' + DESDE_YM);

  const janelas = janelasDesde(DESDE_YM);
  console.log('Janela: ' + janelas[0].ym + ' .. ' + janelas[janelas.length - 1].ym + ' (' + janelas.length + ' meses)');

  // aluno -> { primeira: 'YYYY-MM-DD', uf: 'SP' } (uf da primeira compra valida)
  const aluno = new Map();
  const fatMes = {};   // ym -> faturamento (soma valorPedido)
  let totPedidos = 0;

  for (const j of janelas) {
    let pedidos;
    try { pedidos = await setti(j.ini, j.fim); }
    catch (e) { console.error('ERRO Setti ' + j.ym + ': ' + e.message); throw e; }
    totPedidos += pedidos.length;
    for (const p of pedidos) {
      const comp = p.comprador || {};
      const k = chaveAluno(comp);
      const data = isoData(p.dt_fechamento);
      if (!data) continue;
      const valido = pedidoTemValido(p);
      // faturamento do mes (soma dos pedidos com valor, pela data de fechamento)
      const ymPed = data.slice(0, 7);
      fatMes[ymPed] = r2((fatMes[ymPed] || 0) + valorPedido(p));
      if (!k || !valido) continue;
      const uf = nn((comp.endereco || {}).uf || comp.uf || '');
      const cur = aluno.get(k);
      if (!cur || data < cur.primeira) {
        aluno.set(k, { primeira: data, uf });
      }
    }
    if (pedidos.length) console.log('  ' + j.ym + ': ' + pedidos.length + ' pedidos fechados | alunos unicos ate aqui: ' + aluno.size);
  }

  // monta as linhas: [primeira_compra, uf], ordenadas por data
  const rows = [...aluno.values()].map(a => [a.primeira, a.uf]).sort((x, y) => x[0].localeCompare(y[0]));

  // novos por mes (quantos alunos tiveram a 1a compra naquele mes)
  const novosMes = {};
  for (const r of rows) { const ym = r[0].slice(0, 7); novosMes[ym] = (novosMes[ym] || 0) + 1; }

  console.log('Total de pedidos lidos: ' + totPedidos + ' | alunos unicos (novos no total): ' + rows.length);
  const meses = Object.keys(novosMes).sort();
  const ult = meses.slice(-8);
  console.log('Alunos novos / faturamento por mes (ultimos 8):');
  for (const m of ult) console.log('  ' + m + ': novos=' + (novosMes[m] || 0) + ' | faturamento=R$' + r2(fatMes[m] || 0));

  if (rows.length < 100) { console.error('ABORTA: so ' + rows.length + ' alunos (<100); algo errado, nao gravar.'); process.exit(1); }

  if (MODE !== 'apply') {
    console.log('MODO CONFERENCIA: nada alterado. Para valer, NOVOS_MODE=apply.');
    return;
  }

  const agora = new Date();
  const br = new Date(agora.getTime() - 3 * 3600 * 1000);
  const carimbo = br.toISOString().replace('T', ' ').slice(0, 16);
  const obj = {
    gerado: carimbo,
    obs: 'Uma linha por aluno unico (chave = codigo/CPF/e-mail/nome do Setti, usada so para deduplicar e NUNCA guardada). Data da primeira compra fechada sem devolucao. Denominador do CAC.',
    fonte: 'API Setti Advance (GitHub Actions): historico desde ' + DESDE_YM + ', status Fechado (3,5).',
    cols: ['primeira_compra', 'uf'],
    rows,
    total_alunos: rows.length,
    novos_mes: novosMes,
    faturamento_mes: fatMes
  };

  const lines = carregaLinhas();
  let idx = -1, idxCli = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].indexOf('window.NOVOS=') === 0) idx = i;
    if (lines[i].indexOf('window.CLIENTES=') === 0) idxCli = i;
  }
  const linha = 'window.NOVOS=' + JSON.stringify(obj) + ';';
  if (idx >= 0) {
    lines[idx] = linha;
  } else if (idxCli >= 0) {
    lines.splice(idxCli + 1, 0, linha); // insere logo apos window.CLIENTES
  } else {
    throw new Error('nao achei onde inserir window.NOVOS (sem window.CLIENTES)');
  }
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log('OK: window.NOVOS ' + (idx >= 0 ? 'reescrito' : 'inserido') + '. alunos=' + rows.length + ' gerado=' + carimbo);
}

main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
