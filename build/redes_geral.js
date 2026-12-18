// build/redes_geral.js - Instagram e Facebook dia a dia no BI Geral (window.BI do geral.html), pela API oficial do Meta.
// Roda no GitHub Actions. env META_TOKEN (token de sistema). RG_MODE: "dump" (so mostra) | "apply" (grava).
// Blocos gravados:
//   ig_dia [dia, visualizacoes, contas_alcancadas, visitas_perfil, interacoes, cliques_link, novos_seguidores]
//   fb     [dia, visualizacoes, pessoas_alcancadas, visitas_pagina, interacoes, cliques_link, novos_seguidores]
//   ig     [dia, formato, curtidas, comentarios, link, legenda]   (posts da marca, publicos)
//   ig_seg / fb_seg [dia, seguidores]
// REPO PUBLICO: so numeros e posts publicos da marca. Nada de dado de cliente.
const fs = require('fs');
const path = require('path');
const MODE = (process.env.RG_MODE || 'dump').toLowerCase();
const TOKEN = process.env.META_TOKEN || '';
const YT_KEY = process.env.YOUTUBE_KEY || '';
const YT_HANDLE = process.env.YT_HANDLE || 'gruponobreeducacao';
const G = 'https://graph.facebook.com/v21.0';
const DIAS = +(process.env.RG_DIAS || 28);
const HTML = path.join(__dirname, '..', 'geral.html');
const n = x => Number(x) || 0;
const diaBRT = ts => new Date(ts * 1000 - 3 * 3600 * 1000).toISOString().slice(0, 10);

async function get(url) {
  const r = await fetch(url + (url.includes('?') ? '&' : '?') + 'access_token=' + TOKEN);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error((j.error && j.error.message) || ('HTTP ' + r.status));
  return j;
}

async function contas() {
  const j = await get(`${G}/me/accounts?fields=id,name,access_token,followers_count,fan_count,instagram_business_account{id,username,followers_count}&limit=100`);
  const pg = (j.data || []).find(p => p.instagram_business_account && /nobre/i.test(p.instagram_business_account.username || '')) || (j.data || [])[0];
  if (!pg) throw new Error('nenhuma pagina no token');
  return pg;
}

// tenta cada metrica sozinha (o Meta aposenta metricas com frequencia); devolve {metrica: {dia: valor}}
async function serie(id, tok, metricas, extra, since, until) {
  const out = {};
  for (const m of metricas) {
    try {
      const j = await (async () => {
        const r = await fetch(`${G}/${id}/insights?metric=${m}&period=day&since=${since}&until=${until}${extra || ''}&access_token=${tok}`);
        const x = await r.json(); if (x.error) throw new Error(x.error.message); return x;
      })();
      const d = {};
      for (const it of (j.data || [])) for (const v of (it.values || [])) {
        const dia = diaBRT(Math.floor(new Date(v.end_time).getTime() / 1000) - 86400);
        d[dia] = (d[dia] || 0) + (typeof v.value === 'object' ? Object.values(v.value).reduce((s, x) => s + n(x), 0) : n(v.value));
      }
      out[m] = d; console.log(`  ${m}: ok (${Object.keys(d).length} dias)`);
    } catch (e) { console.log(`  ${m}: indisponivel (${e.message.slice(0, 120)})`); }
  }
  return out;
}

// metrica do Instagram que so existe como total_value: um pedido por dia
async function igTotalDia(ig, tok, m, dias) {
  const d = {};
  for (const dia of dias) {
    const a = Math.floor(new Date(dia + 'T03:00:00Z').getTime() / 1000), b = a + 86400;
    try {
      const r = await fetch(`${G}/${ig}/insights?metric=${m}&period=day&metric_type=total_value&since=${a}&until=${b}&access_token=${tok}`);
      const x = await r.json(); if (x.error) throw new Error(x.error.message);
      const it = (x.data || [])[0]; d[dia] = n(it && it.total_value && it.total_value.value);
    } catch (e) { console.log(`  ${m} ${dia}: ${e.message.slice(0, 100)}`); return null; }
  }
  console.log(`  ${m} (total por dia): ok`);
  return d;
}


// ---------- YouTube (chave publica da API YouTube Data): total do canal e videos ----------
// A API publica nao da horas assistidas (isso exige o YouTube Analytics com login do dono do canal).
// Visualizacoes por dia = diferenca do total do canal entre um dia e o anterior (yt_snap guarda o total de cada dia).
const isoDur = d => { const m = String(d || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/) || []; const h = +m[1] || 0, mi = +m[2] || 0, se = +m[3] || 0; return (h ? h + ':' + String(mi).padStart(2, '0') : mi) + ':' + String(se).padStart(2, '0'); };
const durSeg = d => { const m = String(d || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/) || []; return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0); };
async function youtube() {
  if (!YT_KEY) { console.log('YouTube: sem YOUTUBE_KEY'); return null; }
  const yj = async u => { const r = await fetch(u + '&key=' + YT_KEY); const j = await r.json(); if (j.error) throw new Error(j.error.message); return j; };
  const c = await yj(`https://www.googleapis.com/youtube/v3/channels?part=statistics,contentDetails&forHandle=${YT_HANDLE}`);
  const it = (c.items || [])[0]; if (!it) throw new Error('canal nao achado');
  const st = it.statistics || {}; const up = it.contentDetails.relatedPlaylists.uploads;
  const ids = []; let tok = '';
  for (let i = 0; i < 6; i++) { const j = await yj(`https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&maxResults=50&playlistId=${up}${tok ? '&pageToken=' + tok : ''}`); (j.items || []).forEach(x => ids.push(x.contentDetails.videoId)); tok = j.nextPageToken; if (!tok) break; }
  const vids = [];
  for (let i = 0; i < ids.length; i += 50) {
    const j = await yj(`https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics,contentDetails&id=${ids.slice(i, i + 50).join(',')}`);
    (j.items || []).forEach(v => { const sg = durSeg(v.contentDetails.duration); vids.push([String(v.snippet.title || '').slice(0, 90), sg <= 180 ? 'Short' : 'Vídeo', isoDur(v.contentDetails.duration), n(v.statistics.viewCount), 0, 0]); });
  }
  console.log(`YouTube: ${n(st.subscriberCount)} inscritos, ${n(st.viewCount)} visualizacoes no total, ${vids.length} videos lidos`);
  return { inscritos: n(st.subscriberCount), views: n(st.viewCount), vids: vids.sort((a, b) => b[3] - a[3]).slice(0, 50) };
}

// ---------- Blog (nobreeducacao.com.br/posts, pagina publica da Thinkr): posts publicados por mes ----------
// As visualizacoes ficam so no painel da Thinkr (/admin/posts), com login; aqui entra so a contagem de posts.
async function blog() {
  const ids = new Set(), porMes = {}; let pag = 0;
  for (let p = 1; p <= 60; p++) {
    const r = await fetch('https://www.nobreeducacao.com.br/posts/index/page:' + p, { headers: { 'User-Agent': 'Mozilla/5.0 (robo BI Grupo Nobre)' } });
    if (!r.ok) { if (p === 1) throw new Error('HTTP ' + r.status); break; }
    const h = await r.text();
    // cada card: link /posts/ver/ID/... seguido da data dd/mm/aaaa
    const re = /\/posts\/ver\/0*(\d+)\/[^"'\s>]*[\s\S]{0,1500}?(\d{2})\/(\d{2})\/(20\d{2})/g;
    let m, novos = 0;
    while ((m = re.exec(h))) { if (ids.has(m[1])) continue; ids.add(m[1]); novos++; const mes = m[4] + '-' + m[3]; porMes[mes] = (porMes[mes] || 0) + 1; }
    pag = p; if (!novos) break;
  }
  console.log(`Blog: ${ids.size} posts em ${pag} paginas; por mes: ${JSON.stringify(porMes)}`);
  return { total: ids.size, porMes };
}

async function main() {
  console.log('== redes_geral == MODE=' + MODE + ' DIAS=' + DIAS);
  if (!TOKEN) { console.error('sem META_TOKEN'); process.exit(1); }
  const pg = await contas();
  const tok = pg.access_token || TOKEN;
  const igA = pg.instagram_business_account || {};
  console.log(`Pagina: ${pg.name} (seguidores ${pg.followers_count || pg.fan_count}) | Instagram: @${igA.username} (${igA.followers_count})`);
  const hoje = diaBRT(Math.floor(Date.now() / 1000));
  const dias = []; for (let i = DIAS; i >= 1; i--) dias.push(diaBRT(Math.floor(Date.now() / 1000) - i * 86400));
  const since = Math.floor(new Date(dias[0] + 'T03:00:00Z').getTime() / 1000), until = Math.floor(new Date(hoje + 'T03:00:00Z').getTime() / 1000);

  // ---------- Instagram ----------
  console.log('Instagram:');
  const igS = await serie(igA.id, tok, ['reach', 'follower_count'], '', since, until);
  const igT = {};
  for (const m of ['views', 'profile_views', 'total_interactions', 'website_clicks', 'profile_links_taps']) igT[m] = await igTotalDia(igA.id, tok, m, dias);
  const igDia = dias.map(d => [d, n((igT.views || {})[d]), n((igS.reach || {})[d]), n((igT.profile_views || {})[d]), n((igT.total_interactions || {})[d]),
    n((igT.website_clicks || {})[d]) + n((igT.profile_links_taps || {})[d]), n((igS.follower_count || {})[d])]);
  // posts
  const posts = []; let url = `${G}/${igA.id}/media?fields=timestamp,media_type,media_product_type,like_count,comments_count,permalink,caption&limit=100&access_token=${tok}`;
  const corte = '2026-10-01';
  for (let i = 0; i < 10 && url; i++) {
    const r = await fetch(url); const j = await r.json(); if (j.error) { console.log('  posts: ' + j.error.message); break; }
    for (const m of (j.data || [])) {
      const dia = diaBRT(Math.floor(new Date(m.timestamp).getTime() / 1000)); if (dia < corte) { url = null; break; }
      const fmt = m.media_product_type === 'REELS' ? 'Reels' : m.media_type === 'CAROUSEL_ALBUM' ? 'Carrossel' : m.media_type === 'VIDEO' ? 'Vídeo' : 'Imagem';
      posts.push([dia, fmt, n(m.like_count), n(m.comments_count), m.permalink, String(m.caption || '').replace(/\s+/g, ' ').slice(0, 120)]);
    }
    url = url && j.paging && j.paging.next;
  }
  console.log(`  posts desde ${corte}: ${posts.length}`);

  // ---------- Facebook ----------
  console.log('Facebook:');
  const fbS = await serie(pg.id, tok, ['page_media_view', 'page_impressions', 'page_impressions_unique', 'page_views_total', 'page_post_engagements', 'page_total_actions', 'page_daily_follows_unique', 'page_follows'], '', since, until);
  const pick = (...ms) => { for (const m of ms) if (fbS[m] && Object.keys(fbS[m]).length) return fbS[m]; return {}; };
  const fV = pick('page_media_view', 'page_impressions'), fR = pick('page_impressions_unique'), fP = pick('page_views_total'), fE = pick('page_post_engagements'),
    fC = pick('page_total_actions'), fN = pick('page_daily_follows_unique');
  const fbDia = dias.map(d => [d, n(fV[d]), n(fR[d]), n(fP[d]), n(fE[d]), n(fC[d]), n(fN[d])]);

  console.log('ig_dia (ultimos 5):'); igDia.slice(-5).forEach(r => console.log('  ' + JSON.stringify(r)));
  console.log('fb (ultimos 5):'); fbDia.slice(-5).forEach(r => console.log('  ' + JSON.stringify(r)));
  console.log('posts (3 mais recentes):'); posts.slice(0, 3).forEach(r => console.log('  ' + JSON.stringify(r.slice(0, 4))));

  let bl = null; try { bl = await blog(); } catch (e) { console.log('Blog falhou: ' + e.message); }
  let yt = null; try { yt = await youtube(); } catch (e) { console.log('YouTube falhou: ' + e.message); }
  const vazio = rows => rows.every(r => r.slice(1).every(v => !v));
  if (MODE !== 'apply') { console.log('MODO CONFERENCIA: nada alterado.'); return; }
  const lines = fs.readFileSync(HTML, 'utf8').split('\n');
  const idx = lines.findIndex(l => l.startsWith('window.BI='));
  const B = JSON.parse(lines[idx].slice('window.BI='.length).replace(/;\s*$/, ''));
  const junta = (velho, novo) => { const ds = new Set(novo.map(r => r[0])); return [...(velho || []).filter(r => !ds.has(r[0])), ...novo].sort((a, b) => a[0] < b[0] ? -1 : 1); };
  if (!vazio(igDia)) B.ig_dia = junta(B.ig_dia, igDia); else console.log('AVISO: Instagram por dia veio vazio; mantido o anterior.');
  if (!vazio(fbDia)) B.fb = junta(B.fb, fbDia); else console.log('AVISO: Facebook por dia veio vazio; mantido o anterior.');
  if (posts.length) { const us = new Set(posts.map(p => p[4])); B.ig = [...(B.ig || []).filter(p => !us.has(p[4])), ...posts].sort((a, b) => a[0] < b[0] ? -1 : 1); }
  const seg = (arr, v) => { if (!v) return arr; const a = (arr || []).filter(x => x[0] !== hoje); a.push([hoje, v]); return a; };
  B.ig_seg = seg(B.ig_seg, n(igA.followers_count)); B.fb_seg = seg(B.fb_seg, n(pg.followers_count || pg.fan_count));
  if (yt) {
    const hojeY = hoje; B.yt_snap = (B.yt_snap || []).filter(x => x[0] !== hojeY); B.yt_snap.push([hojeY, yt.views, yt.inscritos]); B.yt_snap.sort((a, b) => a[0] < b[0] ? -1 : 1);
    const novos = [];
    for (let i = 1; i < B.yt_snap.length; i++) { const [d0, v0, s0] = B.yt_snap[i - 1], [d1, v1, s1] = B.yt_snap[i];
      // so dias seguidos; o ponto de hoje ainda esta parcial, entao grava o dia anterior completo
      const ontem = new Date(new Date(d1 + 'T12:00:00Z').getTime() - 86400000).toISOString().slice(0, 10);
      if (d0 === ontem && d1 < hojeY) novos.push([d1, Math.max(0, v1 - v0), 0, s1 - s0]); }
    if (novos.length) { const ds = new Set(novos.map(r => r[0])); B.yt_dia = [...(B.yt_dia || []).filter(r => !ds.has(r[0])), ...novos].sort((a, b) => a[0] < b[0] ? -1 : 1);
      const ms = {}; B.yt_dia.filter(r => r[0] >= '2026-12-01').forEach(r => { const m = r[0].slice(0, 7); ms[m] = ms[m] || [m, 0, 0, 0]; ms[m][1] += r[1]; ms[m][3] += r[3]; });
      Object.values(ms).forEach(r => { B.yt_mes = (B.yt_mes || []).filter(x => x[0] !== r[0]).concat([r]); }); }
    if (yt.vids.length) B.yt_videos = yt.vids;
    B.yt_info = { inscritos: yt.inscritos, visualizacoes_total: yt.views, nota: 'Por dia: diferença do total de visualizações do canal (API pública). Horas assistidas exigem o YouTube Analytics com login do dono do canal.' };
  }
  if (bl && bl.total) {
    B.blog_mes = Object.entries(bl.porMes).sort().map(([m, q]) => [m, q]);
    B.blog_info = { posts_total: bl.total, nota: 'Posts contados na página pública do blog (nobreeducacao.com.br/posts). As visualizações ficam no painel da Thinkr e não entram pelo robô.' };
  }
  B.fontes_robo = Object.assign({}, B.fontes_robo, { redes: new Date(Date.now() - 3 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 16) });
  lines[idx] = 'window.BI=' + JSON.stringify(B) + ';';
  fs.writeFileSync(HTML, lines.join('\n'));
  console.log('OK: ig_dia, fb, ig, ig_seg e fb_seg gravados no geral.html');
}
main().catch(e => { console.error('ERRO: ' + e.message); process.exit(1); });
