// 学习通自动刷课 v2：逐节 看视频 -> 答题 -> 提交，目录每节自动刷新（解锁新章）
// 用法: node auto.mjs [startIndex] [maxSections]
import fs from 'node:fs';

const PORT = process.env.CDP_PORT || '9222';
const base = `http://127.0.0.1:${PORT}`;
const COURSE = 'https://mooc1-1.chaoxing.com/mooc-ans/mycourse/studentcourse?courseId=267121803&clazzid=154776181&cpi=563036001&enc=29989715dddba80b0029b301ab55b702&fromMiddle=1&vc=1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function pickPage() {
  const r = await fetch(`${base}/json/list`);
  const ts = await r.json();
  const pages = ts.filter((t) => t.type === 'page');
  return pages.find((p) => (p.url || '').includes('chaoxing')) || pages[0];
}
function conn(wsUrl) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pend = new Map();
    ws.onmessage = (m) => {
      const msg = JSON.parse(typeof m.data === 'string' ? m.data : m.data.toString());
      if (msg.id && pend.has(msg.id)) { pend.get(msg.id)(msg); pend.delete(msg.id); }
    };
    ws.onopen = () => res({
      send(method, params = {}) {
        return new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
      },
      close() { ws.close(); },
    });
    ws.onerror = rej;
  });
}

const DEEP_SRC = `const deep=(d)=>{for(const f of d.querySelectorAll('iframe')){try{if(f.contentDocument){const r=deep(f.contentDocument);if(r&&r.querySelector&&r.querySelector('.TiMu'))return r}}catch(e){}}return d};`;
const VID_SRC = `const vid=()=>{const f=document.getElementById('iframe');if(!f||!f.contentDocument)return null;const vf=f.contentDocument.querySelector('iframe.ans-insertvideo-online');if(!vf||!vf.contentDocument)return null;const v=vf.contentDocument.querySelector('video');if(!v)return null;return {v,d:vf.contentDocument}};`;

async function main() {
  const startIdx = Number(process.argv[2] || 0);
  const maxSections = Number(process.argv[3] || 999);
  let chapters = JSON.parse(fs.readFileSync('chapters.json', 'utf8'));
  const progress = fs.existsSync('progress.json') ? JSON.parse(fs.readFileSync('progress.json', 'utf8')) : { done: [], scores: {} };
  const answers = fs.existsSync('answers.json') ? JSON.parse(fs.readFileSync('answers.json', 'utf8')) : {};

  const p = await pickPage();
  const c = await conn(p.webSocketDebuggerUrl);
  await c.send('Runtime.enable');
  await c.send('Page.enable');
  const ev = async (expr) => {
    const r = await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300));
    return r.result?.result?.value;
  };
  const nav = async (url) => { await c.send('Page.navigate', { url }); };

  const LIST_JS = `(() => { const out=[...document.querySelectorAll('div.leveltwo a[href*="studentstudy"]')].map((a)=>({title:(a.getAttribute('aria-label')||a.innerText||'').replace(/\\s+/g,' ').trim(), href:a.href})); return JSON.stringify(out); })()`;
  async function refresh() {
    await nav(COURSE);
    await sleep(7000);
    const j = await ev(LIST_JS);
    const arr = JSON.parse(j || '[]');
    if (arr.length) { chapters = arr; fs.writeFileSync('chapters.json', JSON.stringify(arr, null, 1)); log(`  chapters=${arr.length}`); }
    return arr.length;
  }

  let i = startIdx, count = 0, idle = 0;
  while (count < maxSections) {
    if (i >= chapters.length) {
      const n = await refresh();
      if (i >= n) { idle++; if (idle > 3) { log('no new chapters, stop'); break; } log('  waiting for unlock...'); await sleep(60000); continue; }
    }
    const ch = chapters[i];
    const id = (ch.href.match(/chapterId=(\d+)/) || [])[1];
    if (progress.done.includes(id)) { i++; continue; }
    log(`=== [${i}] ${ch.title}`);
    await nav(ch.href);
    await sleep(6000);
    // 直接导航有时会被踢回目录页（iframe 数为 0）：改成点目录里对应的链接进小节
    for (let k = 0; k < 3; k++) {
      const frames = Number(await ev(`document.querySelectorAll('iframe').length`)) || 0;
      if (frames > 0) break;
      await ev(`(() => { const a=[...document.querySelectorAll('a')].find((x)=>((x.getAttribute('href')||'').includes('chapterId=${id}'))); if (a) { a.click(); return 1; } return 0; })()`);
      await sleep(7000);
    }
    await sleep(3000);
    count++;
    idle = 0;

    // ---- 视频 ----
    // 刚进小节时视频 iframe 常常还没加载出来，先等一会儿再判断「有没有视频」
    let vinfo = { none: true };
    for (let k = 0; k < 8; k++) {
      vinfo = JSON.parse(await ev(`(() => {${VID_SRC} const r=vid(); if(!r) return JSON.stringify({none:true}); return JSON.stringify({dur:r.v.duration}); })()`));
      if (!vinfo.none) break;
      await sleep(4000);
    }
    if (vinfo.none) log('  这节没有视频（等 32s 仍为空）');
    if (!vinfo.none) {
      await ev(`(() => {${VID_SRC} const r=vid(); r.v.muted=true; const b=r.d.querySelector('.vjs-big-play-button'); if(b && r.v.paused) b.click(); r.v.play().catch(()=>{}); return 1; })()`);
      const t0 = Date.now();
      let lastLog = 0, lastCt = -1, stall = 0, line = 0;
      while (Date.now() - t0 < 50 * 60000) {
        const s = JSON.parse(await ev(`(() => {${VID_SRC} const r=vid(); if(!r) return JSON.stringify({none:true}); const t=(document.getElementById('iframe').contentDocument.body.innerText||''); return JSON.stringify({ct:r.v.currentTime,dur:r.v.duration,p:r.v.paused,err:r.v.error&&r.v.error.code,done:/任务点已完成/.test(t),bad:/网络错误|加载失败/.test(t)}); })()`));
        if (s.none) break;
        if (s.done && s.dur && s.ct >= s.dur * 0.98) { log(`  video ok ${Math.round(s.ct)}/${Math.round(s.dur)}`); break; }
        if (s.dur && s.ct >= s.dur - 2) { log(`  video end ${Math.round(s.ct)}/${Math.round(s.dur)}`); break; }
        if (Date.now() - lastLog > 120000) { log(`  video ${Math.round(s.ct)}/${Math.round(s.dur)}`); lastLog = Date.now(); }
        if (Math.abs(s.ct - lastCt) < 1) stall++; else stall = 0;
        lastCt = s.ct;
        if (s.err || s.bad || stall >= 3) {
          line = 1 - line;
          await ev(`(() => {${VID_SRC} const r=vid(); const name='公网'+(1+${line}); [...r.d.querySelectorAll('li,label,span,a')].filter((e)=>(e.innerText||'').trim()===name).forEach((e)=>e.click()); const v=r.v; v.muted=true; try{v.load();}catch(e){} v.play().catch(()=>{}); return 1; })()`);
          log(`  switch line ${1 + line}`);
          stall = 0; await sleep(8000); continue;
        }
        if (s.p) await ev(`(() => {${VID_SRC} const r=vid(); r.v.muted=true; const b=r.d.querySelector('.vjs-big-play-button'); if(b)b.click(); r.v.play().catch(()=>{}); return 1; })()`);
        await sleep(10000);
      }

      // 播完不等于服务端记了账（12.9 的坑）：banner 没变「任务点已完成」就从头重播一遍
      const bannerDone = async () => Number(await ev(`(() => { const f=document.getElementById('iframe'); const d=f&&f.contentDocument; const t=(document.body.innerText||'')+(d?(d.body.innerText||''):''); return /任务点已完成/.test(t) ? 1 : 0; })()`)) === 1;
      let counted = false;
      for (let k = 0; k < 10; k++) { if (await bannerDone()) { counted = true; break; } await sleep(6000); }
      if (!counted) {
        log('  视频播完但服务端没记完成，从头重播一遍');
        await ev(`(() => {${VID_SRC} const r=vid(); const v=r.v; v.muted=true; try{ v.currentTime=0; }catch(e){} v.play().catch(()=>{}); return 1; })()`);
        const t1 = Date.now();
        while (Date.now() - t1 < 50 * 60000) {
          const s2 = JSON.parse(await ev(`(() => {${VID_SRC} const r=vid(); if(!r) return JSON.stringify({none:true}); return JSON.stringify({ct:r.v.currentTime,dur:r.v.duration}); })()`));
          if (s2.none) break;
          if (s2.dur && s2.ct >= s2.dur - 2) { log(`  video re-end ${Math.round(s2.ct)}/${Math.round(s2.dur)}`); break; }
          await sleep(10000);
        }
        for (let k = 0; k < 10; k++) { if (await bannerDone()) { log('  重播后已记完成'); break; } await sleep(6000); }
      }
    }

    // ---- 测验 ----
    let dump = { n: 0, qs: [] };
    // 测验 iframe 挂载很慢（实测 12–15 s，偶尔更久），所以这里耐心多轮等
    for (let attempt = 0; attempt < 6; attempt++) {
      await ev(`(() => { const s=document.getElementById('dct2'); if(s) s.click(); return 1; })()`);
      await sleep(attempt === 0 ? 12000 : 8000);
      dump = JSON.parse(await ev(`(() => {${DEEP_SRC} const d=deep(document); const qs=[...d.querySelectorAll('.TiMu')].map((q)=>{const id=q.getAttribute('data'); const stem=(q.querySelector('.Zy_TItle')?.innerText||'').replace(/\\s+/g,' ').trim(); const type=(stem.match(/【(.*?)】/)||[null,'?'])[1]; const opts=[...q.querySelectorAll('ul.Zy_ulTop li, ul.Zy_ulBottom li')].map((li)=>{const inp=li.querySelector('input'); const lab=(li.getAttribute('aria-label')||li.innerText||'').replace(/\\s+/g,' ').trim(); return {v:inp?inp.value:'?',t:lab};}); return {id,type,stem,opts};}); return JSON.stringify({n:qs.length,qs}); })()`));
      log(`  quiz n=${dump.n}`);
      if (dump.n) break;
      await sleep(8000);
    }
    fs.writeFileSync(`quiz_${id}.json`, JSON.stringify(dump, null, 1));

    if (!dump.n) {
      // 有「章节测验」这个 tab 才算异常；没有 tab 的纯视频小节直接记完成
      const hasTab = Number(await ev(`(() => { const s = document.getElementById('dct2'); return s ? 1 : 0; })()`)) === 1;
      if (!hasTab) { log('  这节没有章节测验，直接记完成'); progress.done.push(id); fs.writeFileSync('progress.json', JSON.stringify(progress, null, 1)); i++; continue; }
      // 兜底：测验模块 iframe 白屏（12.6 这种）时，直接打开它的 api/work 地址
      // 注意要递归找——外层几层 iframe 里可能先撞上投票/报错之类的空框架
      const WURL_JS = `(() => {
        const found = [];
        const walk = (d, depth) => {
          if (!d || depth > 3) return;
          for (const f of d.querySelectorAll('iframe')) {
            const s = f.getAttribute('src') || '';
            if (s && /\\/api\\/work/.test(s)) { found.push(new URL(s, location.origin).href); return; }
            try { if (f.contentDocument) walk(f.contentDocument, depth + 1); } catch (e) {}
          }
        };
        walk(document, 0);
        return found[0] || '';
      })()`;
      let wurl = await ev(WURL_JS);
      if (!wurl) {
        // 有时 api/work 框架要过几秒才建出来
        await sleep(6000);
        wurl = await ev(WURL_JS);
      }
      if (wurl && /\/api\/work/.test(wurl)) {
        log('  测验模块白屏，直接打开题目页');
        await nav(wurl);
        await sleep(6000);
        dump = JSON.parse(await ev(`(() => {${DEEP_SRC} const d=deep(document); const qs=[...d.querySelectorAll('.TiMu')].map((q)=>{const id=q.getAttribute('data'); const stem=(q.querySelector('.Zy_TItle')?.innerText||'').replace(/\\s+/g,' ').trim(); const type=(stem.match(/【(.*?)】/)||[null,'?'])[1]; const opts=[...q.querySelectorAll('ul.Zy_ulTop li, ul.Zy_ulBottom li')].map((li)=>{const inp=li.querySelector('input'); const lab=(li.getAttribute('aria-label')||li.innerText||'').replace(/\\s+/g,' ').trim(); return {v:inp?inp.value:'?',t:lab};}); return {id,type,stem,opts};}); return JSON.stringify({n:qs.length,qs}); })()`));
        log(`  quiz n=${dump.n} (直连题目页)`);
        fs.writeFileSync(`quiz_${id}.json`, JSON.stringify(dump, null, 1));
      }
      if (!dump.n) { log('  quiz empty - 不标记完成，停止（后面章节已锁）'); break; }
    }

    const plan = {};
    for (const q of dump.qs) {
      if (answers[q.id]) { plan[q.id] = answers[q.id]; continue; }
      const vs = q.opts.map((o) => o.v);
      if (q.type === '判断题') plan[q.id] = '对';
      else if (q.type === '单选题') {
        let best = 0;
        q.opts.forEach((o, k) => { if (o.t.length >= q.opts[best].t.length) best = k; });
        plan[q.id] = q.opts[best].v;
      } else plan[q.id] = vs.slice(0, Math.max(1, vs.length - 1)).join('');
    }
    const fillRes = await ev(`(() => {${DEEP_SRC} const d=deep(document); const map=${JSON.stringify(plan)}; const res=[]; for(const [id,ansRaw] of Object.entries(map)){ let ans=String(ansRaw).trim(); if(ans==='对')ans='true'; if(ans==='错')ans='false'; const q=d.querySelector('.TiMu[data="'+id+'"]'); if(!q){res.push(id+':noq');continue;} const lis=[...q.querySelectorAll('ul.Zy_ulTop li, ul.Zy_ulBottom li')]; for(const li of lis){const inp=li.querySelector('input'); if(!inp)continue; const on=ans.includes(inp.value)||(ans==='true'&&inp.value==='true')||(ans==='false'&&inp.value==='false'); if(on!==!!inp.checked){const a=li.querySelector('a')||li.querySelector('label')||li; a.click();}} const picked=lis.map((li)=>li.querySelector('input')).filter((x)=>x&&x.checked).map((x)=>x.value).join(''); res.push(id+':'+picked);} return res.join(' | '); })()`);
    log('  filled ' + fillRes);

    // 提交：点「提交」后页面可能立刻跳转（Execution context 被销毁），
    // 所以每一步都 try/catch，别让一次上下文切换把整轮跑挂掉
    const evSafe = async (js) => { try { return await ev(js); } catch (e) { return ''; } };
    // 提交：优先点真正的按钮（a.Btn_blue_1）；DIV.ZY_sub 那种容器文字里也含「提交」，
    // 点它没用，会把这一节拖成「提交失败」
    await evSafe(`(() => {${DEEP_SRC} const d=deep(document);
      const cand=[...d.querySelectorAll('a.Btn_blue_1, a.workBtnIn, a, button, input[type=button], input[type=submit]')]
        .filter((e)=>e.offsetParent!==null);
      let sub=cand.find((e)=>/^(提交|交卷)$/.test((e.innerText||e.value||'').trim()));
      if(!sub) sub=cand.find((e)=>/(提交|交卷)/.test((e.innerText||e.value||'').trim()));
      if(!sub) return 'noSub';
      sub.click(); return 'sub'; })()`);
    await sleep(3000);
    await evSafe(`(() => {${DEEP_SRC} const d=deep(document); const ok=[...d.querySelectorAll('a,button,input,span,div')].filter((e)=>e.offsetParent!==null && /^(确定|确认)$/.test((e.innerText||e.value||'').trim())); if(ok[0]) ok[0].click(); return 1; })()`);
    await sleep(6000);
    let res = '';
    for (let k = 0; k < 4 && !res; k++) {
      res = await evSafe(`(() => {${DEEP_SRC} const d=deep(document); const t=(d.body.innerText||'').replace(/\\s+/g,' '); const m=t.match(/本次成绩[：:]\\s*([\\d.]+)/); return m ? JSON.stringify({score:m[1]}) : ''; })()`);
      if (!res) await sleep(3000);
    }
    if (!res) {
      // 提交后没读到成绩：多半是点「提交」那一下没落在真正的按钮上（12.8 的 A.Btn_blue_1），重试一次
      log('  没读到成绩，重试提交一次');
      await evSafe(`(() => { const a=[...document.querySelectorAll('a.Btn_blue_1, a.workBtnIn, a, button')].find((e)=>/^提交$/.test((e.innerText||'').trim()) && e.offsetParent!==null); if(a){a.click(); return 'sub';} return 'noSub'; })()`);
      await sleep(3000);
      await evSafe(`(() => {${DEEP_SRC} const d=deep(document); const ok=[...d.querySelectorAll('a,button,span,div')].filter((e)=>e.offsetParent!==null && /^(确定|确认)$/.test((e.innerText||e.value||'').trim())); if(ok[0]) ok[0].click(); return 1; })()`);
      await sleep(6000);
      for (let k = 0; k < 4 && !res; k++) {
        res = await evSafe(`(() => {${DEEP_SRC} const d=deep(document); const t=(d.body.innerText||'').replace(/\\s+/g,' '); const m=t.match(/本次成绩[：:]\\s*([\\d.]+)/); return m ? JSON.stringify({score:m[1]}) : ''; })()`);
        if (!res) await sleep(3000);
      }
    }
    if (!res) res = '{"score":null}';
    log('  result ' + res);
    try { progress.scores[id] = JSON.parse(res).score; } catch {}
    progress.done.push(id);
    fs.writeFileSync('progress.json', JSON.stringify(progress, null, 1));
    i++;
  }
  log('DONE pass, done=' + progress.done.length);
  c.close();
}
main().catch((e) => { console.error('FATAL', e.message); process.exit(1); });
