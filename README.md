# cx-auto · 学习通网页版自动刷课（CDP）

用 Chrome DevTools Protocol 接管一个**已经登录**的 Chrome，直接操作学习通网页版的 DOM：
自动看视频、开章节测验、勾选项、提交，一节接一节往下走。

- 不注入扩展、不改客户端、不调用私有接口、不接管你的账号密码。
- 所有操作都发生在你自己的浏览器里，和手动点是一样的请求。

> ⚠️ 仅供个人学习、研究浏览器自动化使用。用它刷课可能违反学校的教学管理规定，
> 后果（成绩、纪律处分、账号风控）由使用者自负。请先在**不重要的课**上试。

📖 **第一次用？直接看 [使用说明（手把手）](USAGE.md)** —— 从装 Node 到读懂日志、卡住怎么救，都在里面。
下面这份是速查版。

---

## 它怎么工作

学习通（超星）网页版的课程页分三层：

```
studentstudy 页面
└─ iframe#iframe            → knowledge/cards 资源页
   └─ iframe.ans-insertvideo-online → 视频播放器（<video>）
```

章节测验的题目藏在**三层同域 iframe** 的最里层，节点是 `div.TiMu`。
本项目的做法：

1. 从地址栏读出 `courseId / clazzid / cpi / enc`，拼出经典目录页，抓全部小节；
2. 逐节打开 → 找到 `<video>`，静音起播，轮询播放进度（**只能 1x，脚本不改速、不拖拽**）；
3. 播完点「章节测验」→ 导出题目 → 按答案库或启发式勾选 → 提交 → 回读成绩；
4. 写 `progress.json`，继续下一节（新章解锁时会自动重新抓目录）。

已知的坑，脚本里都处理了：

| 现象 | 处理 |
| --- | --- |
| 「网络错误导致视频下载中途失败」 | 点「公网1 / 公网2」切线路，再 `load()+play()`，进度不清零 |
| `li.click()` 勾不上选项 | 真正可点的是 `li` 里的 `<a>`（或 `label`），脚本点那个 |
| 题干是乱码（`font-cxsecret` 字体加密） | 只读选项文字作答；题目原文会存到 `quiz_<id>.json` 供人工核对 |
| 「任务点已完成」文字有时不出现 | 以「播放到 `duration-2`」为完成判据 |

---

## 环境要求

- Windows / macOS / Linux 都行，只要能跑 **Node.js ≥ 22**（用到全局 `fetch` 和 `WebSocket`）。
- **Chrome / Edge 等 Chromium 浏览器**，能开 `--remote-debugging-port`。
- 一个已经登录学习通的浏览器 profile。

不需要 `npm install`：零依赖。

---

## 快速开始

### 1. 用调试端口启动 Chrome

Windows（PowerShell）：

```powershell
.\tools\start-chrome.ps1
```

macOS / Linux：

```bash
google-chrome --remote-debugging-port=9222 --user-data-dir="$PWD/chrome-profile" https://i.chaoxing.com
```

要点：

- `--user-data-dir` 指向一个**独立目录**，这样不会和你日常用的 Chrome 抢实例；
- 端口默认 `9222`，可用环境变量 `CDP_PORT` 改。

### 2. 登录 + 打开课程

在弹出的 Chrome 里登录学习通（扫码/密码都行），进入**这门课的任意页面**
（课程目录、某一节课都行，只要地址栏里有 `courseId` 和 `enc`）。

### 3. 开跑

```bash
node auto.mjs          # 从上次进度接着跑，直到没有新章节
node auto.mjs 0 3      # 从目录第 0 节开始，只跑 3 节（先小范围试）
```

跑起来后**不要最小化 / 关闭这个 Chrome 窗口，也不要锁屏**——学习通会检测「离开页面」，
而且脚本是操作真实页面的。

跑起来会看到这样一串日志（每 2 分钟一行进度）：

```
=== [12] 3.4 国防（军事）战略【中】
  video 420/900
  video end 900/900
  quiz n=3
  filled 405888110:ABC | 405888111:对
  result {"score":"66.7"}
  chapters=47
```

每一行什么意思、卡住了怎么办，见 [USAGE.md](USAGE.md#6-日志怎么读)。

---

## 命令一览（`cx.mjs`）

需要手动排查时用：

```bash
node cx.mjs url                 # 打印推断出的课程目录地址
node cx.mjs list                # 抓目录 → chapters.json，并打印编号
node cx.mjs open 12             # 打开第 12 节
node cx.mjs vid                 # 看当前视频状态（ct/dur/paused/err）
node cx.mjs play                # 静音起播
node cx.mjs watch 30            # 盯进度到 93%，最多 30 分钟
node cx.mjs quiz                # 点开「章节测验」
node cx.mjs quizdump            # 导出题目到 quiz.json（含选项原文）
node cx.mjs fill '{"405887556":"ABC","405887558":"对"}'
node cx.mjs submit              # 提交 → 确定 → 回读成绩
```

`cdp.mjs` 是更底层的调试口：

```bash
node cdp.mjs list               # 列出可调试的标签页
node cdp.mjs goto <url>
node cdp.mjs eval "document.title"
node cdp.mjs shot out.png
```

---

## 想让分数好看一点：`answers.json`

启发式只能保证「把题做完」，正确率一般。想要分，就人工答一次、把答案存下来复用：

```json
{
  "1221810859": {
    "405888427": "对",
    "405888428": "错",
    "405888429": "对"
  }
}
```

- 键是 `chapterId`（在小节 URL 的 `chapterId=` 后），
- 内层键是题目 id（`quiz_<chapterId>.json` 里的 `id`），
- 值是选项字母串（多选如 `"ABC"`），判断题写 `"对"` / `"错"`。

脚本每节会先看 `answers.json`，没有才用启发式。

---

## 文件说明

| 文件 | 作用 |
| --- | --- |
| `lib/cdp.mjs` | 极简 CDP 客户端（`/json/list` → WebSocket → `Runtime.evaluate`） |
| `cdp.mjs` | CDP 命令行工具（list/goto/eval/shot） |
| `cx.mjs` | 学习通单步命令（list/open/vid/play/watch/quiz/quizdump/fill/submit） |
| `auto.mjs` | 主循环：逐节刷完 |
| `tools/start-chrome.ps1` | 用独立 profile + 调试端口拉起 Chrome（Windows） |
| `chapters.json` | 目录缓存（自动生成） |
| `progress.json` | 已完成的小节和成绩（自动生成） |
| `quiz_<chapterId>.json` | 每节题目快照（自动生成） |

---

## 常见问题

**Q：提示「连不上 127.0.0.1:9222」？**
Chrome 不是用调试端口启动的。关掉所有 Chrome 窗口，用 `tools\start-chrome.ps1` 重开。

**Q：提示「当前页面里没有 courseId/clazzid/cpi/enc」？**
当前标签页不在课程页面里。先手动点到这门课的目录页或任意小节。

**Q：视频一直不走 / 卡在某个秒数？**
脚本会自动切「公网1/公网2」。如果反复卡，多半是网络断了，`node cx.mjs watch 5` 看下 `err` 字段。

**Q：成绩很低会不会影响成绩/学分？**
任务点完成和测验得分是两件事：**低分也会点亮任务点、解锁下一节**，但会计入平时分。
想拿高分就补 `answers.json`。

**Q：能加速吗？**
不能。学习通会检测 `playbackRate` 和 `currentTime` 跳变，改了会被重置回 1x 并拉回原位。
所以这门课有多少分钟视频，就要挂多少分钟。

---

## License

MIT
