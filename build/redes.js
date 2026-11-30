// build/redes.js - Monta window.REDES do comercial.html com dados das redes sociais (gratis, API oficial de cada rede).
// Roda no GitHub Actions. MODO (env REDES_MODE): "dump" (so mostra, NAO altera) | "apply" (reescreve o bloco).
// YouTube: env YOUTUBE_KEY (chave da API YouTube Data v3). Handles: env YT_HANDLES (virgula), padrao abaixo.
// Bloco: { gerado, fonte, canais:[{rede,handle,nome,inscritos,videos,views}], serie:[[data,rede,handle,inscritos,views,videos]] }.
// REPO PUBLICO: o log e publico. So numeros e nomes publicos de canal; nada de PII de cliente.

const fs = require('fs');
const path = require('path');

const MODE = (process.env.REDES_MODE || 'dump').toLowerCase();
const YT_KEY = process.env.YOUTUBE_KEY || '';
const YT_HANDLES = (process.env.YT_HANDLES || '@nobreeduc,@gruponobreeducacao').split(',').map(s => s.trim()).filter(Boolean);
const HTML = path.join(__dirname, '..', 'comercial.html');
const n = x => Number(x) || 0;

async function ytCanal(handle) {
  const h = handle.replace(/^@/, '');
  const url = `https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&forHandle=${encodeURIComponent(h)}&key=${YT_KEY}`;
  const r = await fetch(url);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.items || !j.items[0]) {
    console.log(`YouTube ${handle}: sem dados (status ${r.status}) ${JSON.stringify((j.error && j.error.message) || '')}`);
    return null;
  }
  const it = j.items[0];
  const s = it.statistics || {};
  const oculto = s.hiddenSubscriberCount ? ' (inscritos ocultos)' : '';
  return {
    rede: 'YouTube', handle: '@' + h, nome: ((it.snippet && it.snippet.title) || ('@' + h)) + oculto,
    inscritos: n(s.subscriberCount), videos: n(s.videoCount), views: n(s.viewCount)
  };
}

function carregaOuCria() {
  let lines = fs.readFileSync(HTML, 'utf8').split('\n');
  let idx = lines.findIndex(l => l.indexOf('window.REDES=') === 0);
  if (idx < 0) {
    const mkt = lines.findIndex(l => l.indexOf('window.MKT=') === 0);
    if (mkt < 0) throw new Error("nao achei window.MKT para ancorar window.REDES");
    lines.splice(mkt + 1, 0, 'window.REDES={"gerado":"","fonte":"","canais":[],"serie":[]};');
    idx = mkt + 1;
    console.log('window.REDES nao existia; bloco semente inserido apos window.MKT.');
  }
  const obj = JSON.parse(lines[idx].replace(/^window\.REDES=/, '').replace(/;\s*$/, ''));
  if (!Array.isArray(obj.canais)) obj.canais = [];
  if (!Array.isArray(obj.serie)) obj.serie = [];
  return { lines, idx, obj };
}

async function main() {
  console.log('== REDES == MODE=' + MODE);
  const { lines, idx, obj } = carregaOuCria();

  const canais = [];
  if (YT_KEY) {
    for (const h of YT_HANDLES) { const c = await ytCanal(h); if (c) canais.push(c); }
  } else {
    console.log('AVISO: sem YOUTUBE_KEY; YouTube nao sera atualizado.');
  }

  if (canais.length === 0) { console.error('ABORTA: 0 canais coletados; nao mexer no bloco.'); process.exit(1); }
  console.log('Canais coletados:');
  canais.forEach(c => console.log(`  ${c.rede} ${c.nome} (${c.handle}): ${c.inscritos} inscritos, ${c.videos} videos, ${c.views} views`));

  // preserva canais de outras redes (ex.: Instagram) que ja existiam no bloco
  const outras = obj.canais.filter(c => c.rede !== 'YouTube');
  const novos = canais.concat(outras);

  // serie: um ponto por dia por canal (substitui o ponto de hoje dos canais atualizados)
  const hoje = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10); // BRT
  let serie = obj.serie.filter(p => !(p[0] === hoje && canais.some(c => c.rede === p[1] && c.handle === p[2])));
  canais.forEach(c => serie.push([hoje, c.rede, c.handle, c.inscritos, c.views, c.videos]));
  serie.sort((a, b) => (a[0] + a[1] + a[2]).localeCompare(b[0] + b[1] + b[2]));

  const carimbo = new Date(Date.now() - 3 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16); // BRT YYYY-MM-DD HH:MM
  if (MODE !== 'apply') { console.log('MODO CONFERENCIA: nada foi alterado. Para valer, rode com REDES_MODE=apply.'); return; }

  obj.gerado = carimbo;
  obj.canais = novos;
  obj.serie = serie;
  obj.fonte = 'APIs oficiais gratuitas das redes (GitHub Actions, de hora em hora). YouTube: YouTube Data API v3. Historico anterior preservado.';
  lines[idx] = 'window.REDES=' + JSON.stringify(obj) + ';';
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log(`OK: window.REDES reescrito. canais=${novos.length} serie=${serie.length}. gerado=${carimbo}`);
}

main().catch(e => { console.error('FALHA:', e && (e.stack || e.message || e)); process.exit(1); });
