#!/usr/bin/env node
// auto.mjs —— 逐节自动刷：看视频 -> 开测验 -> 作答 -> 提交 -> 下一节
//
// 用法:
//   node auto.mjs [起始编号] [本次最多跑几节]
// 例:
//   node auto.mjs 0 5      从目录第 0 节开始，跑 5 节
//   node auto.mjs          从上次进度接着跑，直到没有新章节
//
// 前置：Chrome 带 --remote-debugging-port=9222 启动，已登录学习通，
//       并且当前标签页停在**这门课的任意页面**（脚本会从地址栏读 courseId/enc）。
//
// 状态文件（都在当前目录，已被 .gitignore 忽略）：
//   chapters.json   课程目录缓存
//   progress.json   { done: [chapterId...], scores: { chapterId: "66.7" } }
//   answers.json    可选，人工答案库 { "<chapterId>": { "<题目id>": "ABC" } }
//   quiz_<id>.json  每节导出的题目快照
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { open, ev, nav, sleep, courseUrl } from './lib/cdp.mjs';

// 标签页不可见时学习通会暂停视频；Windows 上试着把浏览器窗口拉回前台（60s 最多试一次）
let lastFocusTry = 0;
async function tryFocus(c, log) {
  if (process.platform !== 'win32') { log('  ⚠ 标签页不可见，视频可能停住（请让窗口保持可见）'); return; }
  if (Date.now() - lastFocusTry < 60000) return;
  lastFocusTry = Date.now();
  let title = '';
  try { title = String(await ev(c, 'document.title')); } catch {}
  const script = new URL('./tools/focus-chrome.ps1', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Title', title], { encoding: 'utf8', timeout: 20000 });
    log('  ⚠ 窗口被挡住/最小化，尝试拉前台：' + out.trim());
  } catch (e) {
    log('  ⚠ 窗口不可见且拉前台失败，请手动点一下浏览器窗口（视频会停住）');
  }
}

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const FILE = {
  chapters: 'chapters.json',
  progress: 'progress.json',
  answers: 'answers.json',
};

const DEEP_SRC = `const deep=(d)=>{for(const f of d.querySelectorAll('iframe')){try{if(f.contentDocument){const r=deep(f.contentDocument);if(r&&r.querySelector&&r.querySelector('.TiMu'))return r}}catch(e){}}return d};`;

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

const VID_SRC = `const vid=()=>{const f=document.getElementById('iframe');if(!f||!f.contentDocument)return null;const vf=f.contentDocument.querySelector('iframe.ans-insertvideo-online');if(!vf||!vf.contentDocument)return null;const v=vf.contentDocument.querySelector('video');if(!v)return null;return {v,d:vf.contentDocument,f};};`;

const STATUS_JS = `(() => {
  ${VID_SRC}
  const r = vid();
  if (!r) return JSON.stringify({ none: true });
  const t = (r.f.contentDocument.body.innerText || '');
  return JSON.stringify({
    ct: r.v.currentTime, dur: r.v.duration, paused: r.v.paused,
    err: r.v.error && r.v.error.code,
    done: /任务点已完成/.test(t),
    bad: /网络错误|加载失败/.test(t),
    hidden: document.visibilityState === 'hidden',
  });
})()`;

const PLAY_JS = `(() => {
  ${VID_SRC}
  const r = vid();
  if (!r) return 0;
  r.v.muted = true;
  const b = r.d.querySelector('.vjs-big-play-button');
  if (b && r.v.paused) b.click();
  r.v.play().catch(() => {});
  return 1;
})()`;

const SWITCH_LINE_JS = `(name) => {
  ${VID_SRC}
  const r = vid();
  if (!r) return 0;
  [...r.d.querySelectorAll('li,label,span,a')]
    .filter((e) => (e.innerText || '').trim() === name)
    .forEach((e) => e.click());
  r.v.muted = true;
  try { r.v.load(); } catch (e) {}
  r.v.play().catch(() => {});
  return 1;
}`;

const DUMP_JS = `(() => {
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
})()`;

/** 无答案库时的兜底猜法：判断→对；单选→最长的选项；多选→除最后一项全选 */
function guess(q) {
  if (q.type === '判断题') return '对';
  const opts = q.opts || [];
  if (!opts.length) return '';
  if (q.type === '单选题') {
    let best = opts[0];
    for (const o of opts) if ((o.t || '').length >= (best.t || '').length) best = o;
    return best.v;
  }
  return opts.slice(0, -1).map((o) => o.v).join('');
}

function readJson(f, def) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; }
}

async function main() {
  const startArg = process.argv[2];
  const maxArg = process.argv[3];
  const progress = readJson(FILE.progress, { done: [], scores: {} });
  const answers = readJson(FILE.answers, {});
  const c = await open();

  const course = await courseUrl(c);
  log('课程目录: ' + course.slice(0, 90) + '...');

  let chapters = readJson(FILE.chapters, []);
  let i = startArg !== undefined ? Number(startArg) : Math.min(progress.done.length, chapters.length || 0);
  let count = 0;
  const maxSections = maxArg !== undefined ? Number(maxArg) : Infinity;
  let refreshMiss = 0;

  while (count < maxSections) {
    if (i >= chapters.length) {
      log('刷新目录…');
      await nav(c, course);
      await sleep(8000);
      const fresh = JSON.parse(await ev(c, LIST_JS));
      fs.writeFileSync(FILE.chapters, JSON.stringify(fresh, null, 1));
      if (fresh.length <= chapters.length) {
        refreshMiss++;
        if (refreshMiss > 3) { log('没有新章节了，收工'); break; }
      } else {
        refreshMiss = 0;
      }
      chapters = fresh;
      if (i >= chapters.length) { log('目录到头了'); break; }
    }

    const ch = chapters[i];
    const chapterId = (String(ch.href).match(/chapterId=(\d+)/) || [])[1] || '';
    log(`--- [${i}] ${ch.title}`);

    // 1) 打开小节
    await nav(c, ch.href);
    await sleep(8000);

    // 2) 看视频
    const seen = { last: -1, stall: 0, line: 0 };
    const deadline = Date.now() + 60 * 60000;
    let finished = false;
    let blank = 0;
    while (Date.now() < deadline) {
      const s = JSON.parse(await ev(c, STATUS_JS));
      // 刚进小节时视频 iframe 常常还没加载出来：连续 8 次（约 40s）都为空才认为这节没有视频
      if (s.none) {
        if (++blank < 8) { await sleep(5000); continue; }
        log('  这节没有视频（等 40s 仍为空）');
        finished = true;
        break;
      }
      blank = 0;
      // 标签页藏起来（Chrome 被最小化 / 被别的窗口完全挡住）时，学习通播放器会立刻暂停，
      // 表现在界面上就是「一直在等、进度不动」。这里试着把浏览器窗口拉到前台。
      if (s.hidden) {
        await tryFocus(c, log);
      }
      // 页面上的「任务点已完成」文案不可靠（有时未播完也显示已完成），必须以播放进度为准
      if (s.done && s.dur && s.ct >= s.dur * 0.98) { log(`  视频已完成 ${Math.round(s.ct)}/${Math.round(s.dur)}`); finished = true; break; }
      if (s.dur && s.ct >= s.dur - 2) { log(`  视频到底 ${Math.round(s.ct)}/${Math.round(s.dur)}`); finished = true; break; }
      if (Math.abs(s.ct - seen.last) < 1) seen.stall++; else seen.stall = 0;
      seen.last = s.ct;
      if (s.err || s.bad || seen.stall >= 3) {
        seen.line = 1 - seen.line;
        const name = '公网' + (seen.line + 1);
        await ev(c, `(${SWITCH_LINE_JS})(${JSON.stringify(name)})`);
        log('  卡住，切线路 -> ' + name);
        seen.stall = 0;
        await sleep(8000);
        continue;
      }
      if (s.paused) await ev(c, PLAY_JS);
      await sleep(10000);
    }
    if (!finished) log('  视频超时，先往下走');

    // 3) 测验
    let dump = { n: 0, qs: [] };
    for (let attempt = 0; attempt < 3; attempt++) {
      await ev(c, `(() => { const s = document.getElementById('dct2'); if (s) s.click(); return 1; })()`);
      await sleep(8000);
      dump = JSON.parse(await ev(c, DUMP_JS));
      log(`  测验题数 ${dump.n}`);
      if (dump.n > 0) break;
      await sleep(5000);
    }
    fs.writeFileSync(`quiz_${chapterId}.json`, JSON.stringify(dump, null, 1));

    if (dump.n === 0) {
      // 有些课的测验模块是 work/index.html，needRedirect 会让它白屏；
      // 但它内部那个 mooc-ans/api/work 地址顶层打开是能渲染的，直接去那儿答题。
      // 注意要递归找：外层几层里可能先撞上投票/报错之类的空框架。
      const wurlJs = `(() => {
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
      let wurl = await ev(c, wurlJs);
      if (!wurl) { await sleep(6000); wurl = await ev(c, wurlJs); }
      if (wurl) {
        log('  测验模块白屏，直接打开题目页');
        await nav(c, wurl);
        await sleep(6000);
        dump = JSON.parse(await ev(c, DUMP_JS));
        fs.writeFileSync(`quiz_${chapterId}.json`, JSON.stringify(dump, null, 1));
        log(`  测验题数 ${dump.n}（直连题目页）`);
      }
    }
    if (dump.n > 0) {
      const mine = answers[chapterId] || {};
      const map = {};
      for (const q of dump.qs) map[q.id] = mine[q.id] || guess(q);
      const fill = `(() => {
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
          res.push(id + ':' + lis.map((li) => li.querySelector('input')).filter((x) => x && x.checked).map((x) => x.value).join(''));
        }
        return res.join(' | ');
      })()`;
      log('  作答 ' + (await ev(c, fill)));

      // 提交后页面常常立刻跳转，Execution context 会被销毁；
      // 所以下面每一步都要容错，别让整轮因为一次「上下文丢了」而挂掉
      const evSafe = async (js) => { try { return await ev(c, js); } catch (e) { return ''; } };
      await evSafe(`(() => { ${DEEP_SRC} const d=deep(document); const els=[...d.querySelectorAll('a,button,input,span,div')].filter((e)=>e.offsetParent!==null); const sub=els.find((e)=>/^(提交|交卷)$/.test((e.innerText||e.value||'').trim())); if(!sub) return 'noSub'; sub.click(); return 'sub'; })()`);
      await sleep(3000);
      await evSafe(`(() => { ${DEEP_SRC} const d=deep(document); const ok=[...d.querySelectorAll('a,button,input,span,div')].filter((e)=>e.offsetParent!==null && /^(确定|确认)$/.test((e.innerText||e.value||'').trim())); if(ok[0]) ok[0].click(); return 1; })()`);
      await sleep(6000);
      let res = '';
      for (let k = 0; k < 4 && !res; k++) {
        res = await evSafe(`(() => { ${DEEP_SRC} const d=deep(document); const t=(d.body.innerText||'').replace(/\\s+/g,' '); const m=t.match(/本次成绩[：:]\\s*([\\d.]+)/); return m ? JSON.stringify({score:m[1]}) : ''; })()`);
        if (!res) await sleep(3000);
      }
      if (!res) res = '{"score":null}';
      log('  成绩 ' + res);
      try { progress.scores[chapterId] = JSON.parse(res).score; } catch {}
    }

    if (dump.n === 0) {
      // 有「章节测验」tab 却抓不到题 = 异常，不能假装完成（会让后面章节锁死）
      const hasTab = Number(await ev(c, `(() => { const s = document.getElementById('dct2'); return s ? 1 : 0; })()`)) === 1;
      if (hasTab) { log('  测验抓不到题（页面有测验 tab），本节不记完成，先停下'); break; }
      log('  这节没有章节测验，直接记完成');
    }

    if (finished && chapterId && !progress.done.includes(chapterId)) progress.done.push(chapterId);
    if (!finished) log('  视频没看完，不记为完成');
    fs.writeFileSync(FILE.progress, JSON.stringify(progress, null, 1));
    i++;
    count++;
  }
  log('结束，本次处理 ' + count + ' 节；累计完成 ' + progress.done.length + ' 节');
  c.close();
}

main().catch((e) => { console.error('出错: ' + e.message); process.exit(1); });
