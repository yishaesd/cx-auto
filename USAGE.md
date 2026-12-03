# 使用说明（手把手）

这份文档假设你**从来没跑过命令行脚本**，照着做就行。全程大约 5 分钟准备，之后是挂着等。

> 只想看最短路径？跳到最后的 [一分钟版](#一分钟版)。

---

## 0. 你需要准备什么

| 东西 | 要求 | 怎么确认 |
| --- | --- | --- |
| Node.js | **≥ 22**（用到全局 `fetch` / `WebSocket`） | 终端里 `node -v`，看到 `v22.x` / `v24.x` 就行 |
| Chromium 系浏览器 | Chrome、Edge 都行 | 能正常打开学习通网页版 |
| 学习通账号 | 已经能网页登录 | 手机扫码或账号密码 |

没有 Node？去 <https://nodejs.org> 下 LTS 版，一路下一步。装完**重开一个终端**再 `node -v`。

不用 `npm install`：这个项目零依赖，clone 下来就能跑。

---

## 1. 下载代码

```bash
git clone https://github.com/yishaesd/cx-auto.git
cd cx-auto
```

没有 git 的话，在网页上点 **Code → Download ZIP**，解压后进那个目录也一样。

---

## 2. 用一个「干净的」Chrome 启动

这一步是整件事的关键：脚本要通过**调试端口**和浏览器说话，而你日常用的那个 Chrome 通常已经开着，
端口是抢不到的。

### Windows

在 `cx-auto` 目录里打开 PowerShell（地址栏输入 `powershell` 回车也行），执行：

```powershell
.\tools\start-chrome.ps1
```

如果提示「禁止运行脚本」，用这条绕过（只对当前窗口生效）：

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\start-chrome.ps1
```

脚本会做三件事：

1. 找一个 Chrome / Edge 的可执行文件；
2. 用**独立的数据目录** `chrome-profile\` 启动它（不会影响你平时的书签、登录）；
3. 打开 `https://i.chaoxing.com`，并验证 `9222` 端口通了。

### macOS / Linux

```bash
# macOS
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --remote-debugging-port=9222 --user-data-dir="$PWD/chrome-profile" https://i.chaoxing.com

# Linux
google-chrome --remote-debugging-port=9222 --user-data-dir="$PWD/chrome-profile" https://i.chaoxing.com
```

### 确认端口通了

另开一个终端，在项目目录里：

```bash
node cdp.mjs list
```

能列出一个或多个标签页（URL 里带 `chaoxing`）就说明通了。
报「连不上 127.0.0.1:9222」就是浏览器没用调试端口起，回去重做这一步。

> 想换端口：启动时加 `--remote-debugging-port=9333`，脚本这边设环境变量 `CDP_PORT=9333`。

---

## 3. 登录，并停在课程页面

在刚弹出的那个 Chrome 里：

1. 登录学习通（扫码最省事）；
2. 进入你要刷的**那门课**——点「课程」→ 那门课 → 进到目录页或任意一节课。

判断「停对地方了」：地址栏里能看到 `courseId=` 和 `enc=`，例如

```
https://mooc1-1.chaoxing.com/mooc-ans/mycourse/studentcourse?courseId=267121803&clazzid=154776181&enc=2998...
```

脚本就是靠这两个参数认出「你要刷哪门课」的，**不需要你填任何配置**。

---

## 4. 先试跑一节

```bash
node auto.mjs 0 1
```

含义：从目录第 `0` 节开始，最多做 `1` 节。

你会看到（按顺序）：

```
课程目录: https://mooc1-1.chaoxing.com/...      ← 自动拼出来的目录地址
=== [0] 1.1 国防的内涵                          ← 正在做第 0 节
  video 42/837                                  ← 每 2 分钟一行，42 秒 / 共 837 秒
  video 162/837
  ...
  video end 837/837                             ← 播完了
  quiz n=3                                      ← 测验有 3 题
  filled 405887556:ABC | 405887558:对            ← 每题填了什么
  result {"score":"66.7"}                       ← 提交后回读的成绩
  chapters=47                                   ← 目录刷新，已解锁 47 节
结束，本次处理 1 节；累计完成 1 节
```

同时目录里多了几个文件：`chapters.json`（目录缓存）、`progress.json`（进度）、`quiz_<id>.json`（题目快照）。

**这一节跑通了，就可以放着不管了。**

---

## 5. 正式跑

```bash
node auto.mjs
```

不带参数 = 从上次停下的地方接着跑，直到「没有新章节了」。

```bash
node auto.mjs 30 5     # 指定从第 30 节开始，只跑 5 节
```

### 跑的时候请注意

| 要做 | 不要做 |
| --- | --- |
| 让这个 Chrome 窗口**保持打开、可见** | ❌ 最小化窗口（会触发「离开页面」，视频可能停） |
| 电脑**别锁屏、别睡眠** | ❌ 合盖 / 手动锁屏 |
| 可以去做别的事，用另一个窗口 | ❌ 在**这个** Chrome 里点别的课、刷新、关标签页 |

可以顺手把电源计划改成「永不睡眠」：

```powershell
powercfg /change standby-timeout-ac 0
powercfg /change monitor-timeout-ac 15
```

（只是关屏、不锁屏是可以的。）

### 停 / 继续

- 停：在那个终端按 `Ctrl + C`，或直接关掉终端窗口。
- 继续：再 `node auto.mjs`，它会读 `progress.json` 跳过已完成的小节。
- 换一门课：在 Chrome 里打开新课程页面，再 `node auto.mjs`（记得先删掉旧的 `chapters.json` / `progress.json`，
  否则会沿用上一门课的进度）。

---

## 6. 日志怎么读

每一节固定几行，认这三个关键词就够：

| 日志 | 含义 | 要不要管 |
| --- | --- | --- |
| `=== [12] 3.4 国防（军事）战略【中】` | 开始第 12 节 | — |
| `video 420/900` | 播放进度（每 2 分钟一行） | 数字在涨就正常 |
| `video end 900/900` | 这节播完了 | — |
| `quiz n=3` | 测验抓到 3 题 | `n=0` 才需要管 |
| `filled 405887556:ABC` | 这题的作答 | 想核对就开 `quiz_<id>.json` |
| `result {"score":"66.7"}` | 提交后的成绩 | 低分不影响解锁 |
| `chapters=61` | 目录刷新过，现在解锁到 61 节 | 数字变大 = 在推进 |
| `no new chapters, stop` | 全部章节都做完了 | 收工 |

Windows 的 PowerShell 用 GBK 显示中文，日志里可能出现乱码（`鏂板叴...`），**不影响功能**。
想看清楚就先把终端切成 UTF-8：`chcp 65001`。

---

## 7. 卡住的时候：手动接管

单步命令都在 `cx.mjs` 里，按需用：

```bash
node cx.mjs state          # 看当前这一节的状态（视频进度、是否有错、任务点）
node cx.mjs url            # 打印脚本推断出的课程目录地址（排查「认不出课程」）
node cx.mjs list           # 重新抓目录，打印每节编号
node cx.mjs open 12        # 手动打开第 12 节
node cx.mjs vid            # 只看视频：ct（当前秒）/ dur（总秒）/ paused / err
node cx.mjs play           # 手动起播（静音）
node cx.mjs watch 30       # 盯这一节的进度，最多 30 分钟
node cx.mjs quiz           # 点开「章节测验」
node cx.mjs quizdump       # 把题目导出到 quiz.json（含选项原文）
node cx.mjs fill '{"405887556":"ABC","405887558":"对"}'
node cx.mjs submit         # 提交 + 确认 + 回读成绩
```

典型场景：

- **视频卡在某个秒数不动** → `node cx.mjs vid` 看 `err`；不是 `null` 就说明断线了，
  脚本下个轮询会自动点「公网1/公网2」。等两分钟还不走，`node cx.mjs watch 5` 手动盯。
- **`quiz n=0`（抓不到题）** → 说明测验没加载出来（常见于那一节根本没测验、或者页面被别的东西挡住）。
  `node cx.mjs quiz` 点一次，再 `node cx.mjs quizdump` 看看。仍然 0 就跳过这一节：
  `node auto.mjs <下一节编号>`。
- **想看某节到底考了什么** → 跑完那节后打开 `quiz_<chapterId>.json`，
  里面有题干（可能乱码）、选项原文和标准答案位置。

---

## 8. 想让分数好看：`answers.json`

脚本默认是**启发式猜**（判断题一律「对」、单选选最长的、多选全选），
正确率一般——但**低分照样点亮任务点、照样解锁下一节**，只是会计入平时分。

想提分，就自己答一遍，把答案存成 `answers.json` 复用：

```json
{
  "1221810859": {
    "405888427": "对",
    "405888428": "错",
    "405888429": "ABC"
  }
}
```

| 层级 | 是什么 | 从哪看 |
| --- | --- | --- |
| 外层键 | `chapterId` | 小节 URL 里 `chapterId=` 后面那串 |
| 内层键 | 题目 id | `quiz_<chapterId>.json` 里每题的 `id` |
| 值 | 答案 | 单选 `"A"`、多选 `"ABC"`（连写，不要空格）、判断 `"对"`/`"错"` |

放在项目根目录，脚本每节会**先查 answers.json，没有才猜**。

> ⚠️ 测验提交后一般**不能重做**（或只记第一次成绩），所以别等刷完再补答案——
> 想保分就在开始刷那门课之前，把 `answers.json` 准备好。

---

## 9. 故障排查表

| 症状 | 原因 | 处理 |
| --- | --- | --- |
| `连不上 127.0.0.1:9222` | 浏览器没开调试端口 | 关掉所有 Chrome，用 `tools\start-chrome.ps1` 重开 |
| `当前页面里没有 courseId/clazzid/enc` | 当前标签不是课程页 | 手动点到课程目录或任意小节，再跑 |
| `node: command not found` | Node 没装 / 没进 PATH | 重装 Node，重开终端 |
| 视频一直 `420/900` 不动 | 网络断 / 页面被切走 | 看 `err`；别在这个 Chrome 里点别的 |
| `quiz n=0` 然后脚本停下 | 这节没测验 / 测验没加载 | 手动 `cx.mjs quiz` + `quizdump`，或跳过 |
| 日志中文乱码 | 控制台 GBK | `chcp 65001`，不影响运行 |
| 跑到一半整个停了 | 电脑睡眠 / 网络断 / 终端被关 | 重新 `node auto.mjs`，会从 `progress.json` 接着跑 |
| 任务点没打勾 | 视频没播到 90% | `node cx.mjs state` 看 `ct/dur`，补完再走 |

---

## 10. 几个常见误解

**能加速吗？**
不能。学习通会检测 `playbackRate` 和 `currentTime` 跳变，改了会被重置回 1x 并拉回原位。
所以这门课有多少分钟视频，就得挂多少分钟（一节 5–25 分钟很正常）。

**能多开、并发几门课吗？**
不建议。同一账号并发会被判定多端登录，容易触发风控；而且一个浏览器标签页里同时只能操作一个页面。
如果你想多开，至少用**不同账号 + 不同 profile**。

**会被发现吗？**
脚本就是在你的浏览器里点页面，和手动操作发出的请求一样；但「一直不动鼠标、视频自动往下走」
这种模式本身是可疑的，学校/平台若查后台行为（时长分布、切页频率）是能看出来的。
**别在重要课程、别在全班都在刷的时段刷。**

**任务点完成 ≠ 分数**
「任务点已完成」只看视频/测验是否参与，跟测验得分是两件事。低分也解锁，但会计入平时分。

---

## 11. 合规提醒

- 本项目仅供**个人学习、研究浏览器自动化**（CDP、iframe、DOM 事件）。
- 用它刷课可能违反学校的教学管理规定；成绩、纪律处分、账号风控等后果由**使用者自负**。
- 请先在**不重要的课**上试；不要拿去代刷别人的账号。

---

## 一分钟版

```bash
git clone https://github.com/yishaesd/cx-auto.git && cd cx-auto
node -v                      # 要 ≥ 22
.\tools\start-chrome.ps1     # Windows；macOS/Linux 见第 2 节
# 在弹出的 Chrome 里登录学习通 → 打开那门课
node auto.mjs 0 3            # 先试 3 节
node auto.mjs                # 没问题就一路跑
```

保持 Chrome 窗口可见、电脑不锁屏，剩下的时间交给它。
