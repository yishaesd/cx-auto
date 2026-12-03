# cx-auto

学习通（超星）网页版自动刷课工具，基于 Chrome DevTools Protocol，零依赖。

用 CDP 接管一个已经登录的 Chrome，直接操作页面 DOM：自动看视频、开章节测验、勾选答案、提交，一节接一节往下走。

- 不注入扩展、不改客户端、不调用私有接口
- 所有操作都在你自己的浏览器里完成，和手动点击发出的请求一致
- 零依赖，只要 Node.js ≥ 22

## 已知限制

- **视频只能 1x 实时播放**：学习通会检测 `playbackRate` 与 `currentTime` 跳变，加速会被重置、拖拽会被拉回原位。有多少分钟视频就要挂多少分钟。
- 题干被自定义字体加密（显示为乱码），脚本只按选项文字作答；分数靠 `answers.json` 人工答案库提升。
- 低分不影响任务点完成与下一节解锁，但会计入平时分。

## 快速开始

```powershell
# 1. 用独立 profile + 调试端口启动 Chrome（Windows）
.\tools\start-chrome.ps1

# 2. 在弹出的 Chrome 里登录学习通，进入这门课的任意页面

# 3. 开跑（先小范围试 3 节）
node auto.mjs 0 3

# 4. 确认无误后从上次进度接着跑
node auto.mjs
```

macOS / Linux：

```bash
google-chrome --remote-debugging-port=9222 --user-data-dir="$PWD/chrome-profile" https://i.chaoxing.com
node auto.mjs 0 3
```

运行期间不要最小化/关闭该 Chrome 窗口，也不要锁屏。

## 命令

```bash
node cx.mjs url                 # 推断课程目录地址
node cx.mjs list                # 抓目录 -> chapters.json
node cx.mjs open 12             # 打开第 12 节
node cx.mjs vid                 # 视频状态
node cx.mjs play                # 静音起播
node cx.mjs watch 30            # 盯进度到 93%
node cx.mjs quiz                # 打开章节测验
node cx.mjs quizdump            # 导出题目 -> quiz.json
node cx.mjs fill '{"405887556":"ABC"}'
node cx.mjs submit              # 提交并回读成绩
```

底层调试口：

```bash
node cdp.mjs list | goto <url> | eval "<js>" | shot out.png
```

## 答案库 answers.json

```json
{
  "1221810859": {
    "405888427": "对",
    "405888428": "错"
  }
}
```

外层键为 `chapterId`，内层键为题目 `id`（见 `quiz_<chapterId>.json`），多选用字母串如 `"ABC"`，判断题写 `"对"` / `"错"`。

## 免责声明

仅供个人学习与浏览器自动化研究使用。使用本工具可能违反学校的教学管理规定，由此产生的成绩、纪律或账号风控后果由使用者自行承担。请先在无关紧要的课程上验证。

## License

MIT
