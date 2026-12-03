// lib/cdp.mjs —— 零依赖的 Chrome DevTools Protocol 小工具（Node 20+，用全局 fetch / WebSocket）
//
// 设计前提：你自己已经用 Chrome 登录了学习通，脚本只是"接管"这个浏览器，
// 不注入扩展、不伪造请求、不碰服务端接口。

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function baseUrl(port = process.env.CDP_PORT || 9222) {
  return `http://127.0.0.1:${port}`;
}

export async function targets(base = baseUrl()) {
  let r;
  try {
    r = await fetch(`${base}/json/list`);
  } catch (e) {
    throw new Error(`连不上 ${base}：Chrome 是否用 --remote-debugging-port=${base.split(':').pop()} 启动？`);
  }
  if (!r.ok) throw new Error(`CDP 返回 ${r.status}：${base}/json/list`);
  return r.json();
}

export async function pickPage(base = baseUrl(), match = 'chaoxing') {
  const pages = (await targets(base)).filter((t) => t.type === 'page');
  if (!pages.length) throw new Error('没有可用的标签页');
  return pages.find((t) => (t.url || '').includes(match)) || pages[0];
}

export function connect(wsUrl) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(wsUrl);
    let id = 0;
    const pending = new Map();
    ws.onmessage = (m) => {
      const msg = JSON.parse(typeof m.data === 'string' ? m.data : m.data.toString());
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      }
    };
    ws.onopen = () =>
      res({
        ws,
        send(method, params = {}) {
          return new Promise((resolve, reject) => {
            const mid = ++id;
            pending.set(mid, { resolve, reject });
            ws.send(JSON.stringify({ id: mid, method, params }));
          });
        },
        close() {
          try { ws.close(); } catch {}
        },
      });
    ws.onerror = () => rej(new Error('WebSocket 连接失败'));
  });
}

/** 连到页面并打开 Runtime */
export async function open(match = 'chaoxing', base) {
  const p = await pickPage(base, match);
  const c = await connect(p.webSocketDebuggerUrl);
  await c.send('Runtime.enable');
  return c;
}

/** 在页面里执行 JS，返回 by-value 结果 */
export async function ev(c, expression, { awaitPromise = true } = {}) {
  const r = await c.send('Runtime.evaluate', {
    expression,
    awaitPromise,
    returnByValue: true,
    userGesture: true,
  });
  if (r.exceptionDetails) {
    const t = r.exceptionDetails.text || '';
    const d = r.exceptionDetails.exception?.description || '';
    throw new Error(`页面 JS 报错：${t} ${d}`.slice(0, 400));
  }
  return r.result?.value;
}

export async function nav(c, url) {
  await c.send('Page.enable');
  await c.send('Page.navigate', { url });
}

/**
 * 从当前页面 URL 里取出 courseId / clazzid / cpi / enc，
 * 拼成"经典版"课程目录页地址（整份目录都在文档里，好抓）。
 * enc 是每次登录会话的凭证，所以必须从你自己浏览器里现取，不能写死。
 */
export async function courseUrl(c) {
  const href = await ev(c, 'location.href');
  const q = new URL(href).searchParams;
  let courseId = q.get('courseId') || q.get('courseid');
  let clazzid = q.get('clazzid') || q.get('clazzId');
  let enc = q.get('enc');
  let cpi = q.get('cpi');

  // 小节页(studentstudy)里通常没有 cpi，但课程目录页不带 cpi 也能正常渲染；
  // 以防某些页面把参数藏在链接里，再兜底扫一遍页面内的链接。
  if (!courseId || !clazzid || !enc) {
    const found = await ev(
      c,
      `(() => {
        const a = [...document.querySelectorAll('a[href*="studentcourse"], a[href*="studentstudy"]')]
          .map((x) => x.href)
          .find((h) => /courseId=/i.test(h) && /enc=/.test(h));
        return a || '';
      })()`
    );
    if (found) {
      const fq = new URL(found).searchParams;
      courseId = courseId || fq.get('courseId') || fq.get('courseid');
      clazzid = clazzid || fq.get('clazzid') || fq.get('clazzId');
      enc = enc || fq.get('enc');
      cpi = cpi || fq.get('cpi');
    }
  }

  if (!courseId || !clazzid || !enc) {
    throw new Error(
      '当前页面里没有 courseId/clazzid/enc。请先在 Chrome 里打开这门课的任意一节（地址栏里能看到 studentstudy?chapterId=...&courseId=...&enc=...），再运行。'
    );
  }
  const tail = cpi ? `&cpi=${cpi}` : '';
  return `https://mooc1-1.chaoxing.com/mooc-ans/mycourse/studentcourse?courseId=${courseId}&clazzid=${clazzid}${tail}&enc=${enc}&fromMiddle=1&vc=1`;
}
