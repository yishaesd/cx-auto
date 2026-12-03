#!/usr/bin/env node
// cx.mjs —— 学习通网页版驱动（Chrome CDP）
//
// 用法: node cx.mjs <命令> [参数]
//   url                  打印从当前页面推断出的课程目录地址（先把 Chrome 停在课程页）
//   list                 抓课程目录 -> chapters.json（同时打印编号）
//   open <url|编号>      打开某一节
//   vid                  读当前视频状态
//   play                 静音起播
//   watch [maxMin]       盯进度到 93%（默认 40 分钟）
//   quiz                 点开「章节测验」
//   quizdump             把题目导出到 quiz.json 并打印
//   fill '{"id":"ABC"}'  勾选答案（判断题用 对/错）
//   submit               提交并确认，回读成绩
//   state                打印当前页面
//
// 前置条件：Chrome 已用 --remote-debugging-port=9222 启动，且已登录学习通。
import fs from 'node:fs';
import { open, ev, nav, sleep, courseUrl } from './lib/cdp.mjs';

// 深搜：返回第一个含 .TiMu 的 document（题目藏在三层同域 iframe 里，必须无条件递归）
const DEEP_SRC = `const deep=(d)=>{for(const f of d.querySelectorAll('iframe')){try{if(f.contentDocument){const r=deep(f.contentDocument);if(r&&r.querySelector&&r.querySelector('.TiMu'))return r}}catch(e){}}return d};`;

const VID_SRC = `const vid=()=>{const f=document.getElementById('iframe');if(!f||!f.contentDocument)return null;const vf=f.contentDocument.querySelector('iframe.ans-insertvideo-online');if(!vf||!vf.contentDocument)return null;const v=vf.contentDocument.querySelector('video');if(!v)return null;return {v,d:vf.contentDocument,f};};`;

const LIST_JS = `(() => {
  const out = [];
  document.querySelectorAll('div.leveltwo').forEach((d) => {
    const a = d.querySelector('a[href*="studentstudy"]');
    if (!a) return;
    out.push({
      title: (a.getAttribute('aria-label') || a.innerText || '').replace(/\\s+/g, ' ').trim(),
      href: a.href,
    });
  });
  return JSON.stringify(out);
})()`;

const STATUS_JS = `(() => {
  ${VID_SRC}
  const r = vid();
  if (!r) return JSON.stringify({ none: true });
  const t = (r.f.contentDocument.body.innerText || '');
  return JSON.stringify({
    ct: r.v.currentTime,
    dur: r.v.duration,
    paused: r.v.paused,
    rate: r.v.playbackRate,
    err: r.v.error && r.v.error.code,
    done: /任务点已完成/.test(t),
    bad: /网络错误|加载失败/.test(t),
  });
})()`;

const PLAY_JS = `(() => {
  ${VID_SRC}
  const r = vid();
  if (!r) return 'no video';
  r.v.muted = true;
  const b = r.d.querySelector('.vjs-big-play-button');
  if (b && r.v.paused) b.click();
  r.v.play().catch(() => {});
  return JSON.stringify({ ct: r.v.currentTime, dur: r.v.duration });
})()`;

const SWITCH_LINE_JS = `(name) => {
  ${VID_SRC}
  const r = vid();
  if (!r) return 0;
  [...r.d.querySelectorAll('li,label,span,a')]
    .filter((e) => (e.innerText || '').trim() === name)
    .forEach((e) => e.click());
  const v = r.v;
  v.muted = true;
  try { v.load(); } catch (e) {}
  v.play().catch(() => {});
  return 1;
}`;

async function page() {
  return open();
}

async function cmdUrl() {
  const c = await page();
  console.log(await courseUrl(c));
  c.close();
}

async function cmdList() {
  const c = await page();
  const course = await courseUrl(c);
  await nav(c, course);
  await sleep(7000);
  const arr = JSON.parse(await ev(c, LIST_JS));
  fs.writeFileSync('chapters.json', JSON.stringify(arr, null, 1));
  arr.forEach((x, i) => console.log(i, x.title));
  console.log(`共 ${arr.length} 节 -> chapters.json`);
  c.close();
}

async function cmdOpen(arg) {
  let url = arg;
  if (/^\d+$/.test(String(arg))) {
    const arr = JSON.parse(fs.readFileSync('chapters.json', 'utf8'));
    url = arr[Number(arg)]?.href;
    if (!url) throw new Error('chapters.json 里没有这一条');
  }
  const c = await page();
  await nav(c, url);
  await sleep(7000);
  console.log('opened ' + url);
  c.close();
}

async function cmdVid() {
  const c = await page();
  console.log(await ev(c, STATUS_JS));
  c.close();
}

async function cmdPlay() {
  const c = await page();
  console.log(await ev(c, PLAY_JS));
  c.close();
}

async function cmdWatch(maxMin = 40) {
  const c = await page();
  const deadline = Date.now() + Number(maxMin) * 60000;
  let last = -1, stall = 0, line = 0;
  while (Date.now() < deadline) {
    const s = JSON.parse(await ev(c, STATUS_JS));
    if (s.none) { console.log('没有视频'); break; }
    if (s.done) { console.log('已完成 ' + Math.round(s.ct) + '/' + Math.round(s.dur)); break; }
    if (s.dur && s.ct >= s.dur - 2) { console.log('已播到底 ' + Math.round(s.ct) + '/' + Math.round(s.dur)); break; }
    if (Math.abs(s.ct - last) < 1) stall++; else stall = 0;
    last = s.ct;
    if (s.err || s.bad || stall >= 3) {
      line = 1 - line;
      await ev(c, `(${SWITCH_LINE_JS})(${JSON.stringify('公网' + (line + 1))})`);
      console.log('切线路 -> 公网' + (line + 1));
      stall = 0;
      await sleep(8000);
      continue;
    }
    if (s.paused) await ev(c, PLAY_JS);
    await sleep(10000);
  }
  c.close();
}

async function cmdQuiz() {
  const c = await page();
  console.log(await ev(c, `(() => { const s = document.getElementById('dct2'); if (!s) return '找不到「章节测验」'; s.click(); return 'clicked'; })()`));
  await sleep(8000);
  console.log(await ev(c, `(() => { ${DEEP_SRC} const d = deep(document); return JSON.stringify({ n: d.querySelectorAll('.TiMu').length }); })()`));
  c.close();
}

async function cmdQuizdump() {
  const c = await page();
  const raw = await ev(c, `(() => {
    ${DEEP_SRC}
    const d = deep(document);
    const qs = [...d.querySelectorAll('.TiMu')].map((q) => {
      const id = q.getAttribute('data');
      const stem = (q.querySelector('.Zy_TItle')?.innerText || '').replace(/\\s+/g, ' ').trim();
      const type = (stem.match(/【(.*?)】/) || [null, '?'])[1];
      const opts = [...q.querySelectorAll('ul.Zy_ulTop li, ul.Zy_ulBottom li')].map((li) => {
        const inp = li.querySelector('input');
        const lab = (li.getAttribute('aria-label') || li.innerText || '').replace(/\\s+/g, ' ').trim();
        return { v: inp ? inp.value : '?', t: lab };
      });
      return { id, type, stem, opts };
    });
    return JSON.stringify({ n: qs.length, qs });
  })()`);
  fs.writeFileSync('quiz.json', raw);
  const o = JSON.parse(raw);
  console.log('n=' + o.n);
  for (const q of o.qs) {
    console.log('---- ' + q.id + ' [' + q.type + ']');
    for (const op of q.opts) console.log('  ' + op.v + '. ' + op.t);
  }
  c.close();
}

async function cmdFill(mapJson) {
  const map = JSON.parse(mapJson);
  const c = await page();
  const js = `(() => {
    ${DEEP_SRC}
    const d = deep(document);
    const map = ${JSON.stringify(map)};
    const res = [];
    for (const [id, ansRaw] of Object.entries(map)) {
      let ans = String(ansRaw).trim();
      if (ans === '对') ans = 'true';
      if (ans === '错') ans = 'false';
      const q = d.querySelector('.TiMu[data="' + id + '"]');
      if (!q) { res.push(id + ':noq'); continue; }
      const lis = [...q.querySelectorAll('ul.Zy_ulTop li, ul.Zy_ulBottom li')];
      for (const li of lis) {
        const inp = li.querySelector('input');
        if (!inp) continue;
        const on = ans.includes(inp.value) || (ans === 'true' && inp.value === 'true') || (ans === 'false' && inp.value === 'false');
        if (on !== !!inp.checked) { const a = li.querySelector('a') || li.querySelector('label') || li; a.click(); }
      }
      const picked = lis.map((li) => li.querySelector('input')).filter((x) => x && x.checked).map((x) => x.value).join('');
      res.push(id + ':' + picked);
    }
    return res.join(' | ');
  })()`;
  console.log(await ev(c, js));
  c.close();
}

async function cmdSubmit() {
  const c = await page();
  console.log(await ev(c, `(() => {
    ${DEEP_SRC}
    const d = deep(document);
    const els = [...d.querySelectorAll('a,button,input,span,div')].filter((e) => e.offsetParent !== null);
    const sub = els.find((e) => /^(提交|交卷)$/.test((e.innerText || e.value || '').trim()));
    if (!sub) return '找不到提交按钮';
    sub.click();
    return 'clicked submit';
  })()`));
  await sleep(2500);
  console.log(await ev(c, `(() => {
    ${DEEP_SRC}
    const d = deep(document);
    const ok = [...d.querySelectorAll('a,button,input,span,div')].filter((e) => e.offsetParent !== null && /^(确定|确认)$/.test((e.innerText || e.value || '').trim()));
    if (ok[0]) { ok[0].click(); return 'confirmed'; }
    return 'no dialog';
  })()`));
  await sleep(4000);
  console.log(await ev(c, `(() => {
    ${DEEP_SRC}
    const d = deep(document);
    const t = (d.body.innerText || '').replace(/\\s+/g, ' ');
    const m = t.match(/本次成绩[：:]\\s*([\\d.]+)/);
    return JSON.stringify({ score: m ? m[1] : null, head: t.slice(0, 160) });
  })()`));
  c.close();
}

async function cmdState() {
  const c = await page();
  console.log(await ev(c, 'JSON.stringify({ url: location.href.slice(0, 160), title: document.title })'));
  c.close();
}

const cmds = { url: cmdUrl, list: cmdList, open: cmdOpen, vid: cmdVid, play: cmdPlay, watch: cmdWatch, quiz: cmdQuiz, quizdump: cmdQuizdump, fill: cmdFill, submit: cmdSubmit, state: cmdState };
const [cmd, ...args] = process.argv.slice(2);
if (!cmds[cmd]) {
  console.log('命令: ' + Object.keys(cmds).join(' | '));
  process.exit(1);
}
cmds[cmd](...args).catch((e) => { console.error('出错: ' + e.message); process.exit(1); });
