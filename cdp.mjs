#!/usr/bin/env node
// cdp.mjs —— 通用 CDP 小工具（排查问题用）
//   node cdp.mjs list            列出所有标签页
//   node cdp.mjs goto <url>      当前标签页跳转
//   node cdp.mjs eval <js>       在页面里执行 JS（返回 JSON）
//   node cdp.mjs shot <out.png>  截图
import fs from 'node:fs';
import { targets, open, ev, nav, sleep } from './lib/cdp.mjs';

const [cmd, ...rest] = process.argv.slice(2);

if (cmd === 'list') {
  const ts = await targets();
  for (const t of ts) if (t.type === 'page') console.log(t.url);
} else if (!cmd) {
  console.log('用法: node cdp.mjs list|goto <url>|eval <js>|shot <out.png>');
} else {
  const c = await open();
  if (cmd === 'goto') {
    await nav(c, rest[0]);
    await sleep(1500);
    console.log('navigated ' + rest[0]);
  } else if (cmd === 'eval') {
    console.log(JSON.stringify(await ev(c, rest.join(' ')), null, 1));
  } else if (cmd === 'shot') {
    const out = rest[0] || 'shot.png';
    const r = await c.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(out, Buffer.from(r.data, 'base64'));
    console.log('saved ' + out);
  } else {
    console.log('未知命令: ' + cmd);
  }
  c.close();
}
setTimeout(() => process.exit(0), 300);
