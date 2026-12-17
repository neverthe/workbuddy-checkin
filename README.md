# WorkBuddy 每日自动签到（GitHub Actions）

每天自动领取 **WorkBuddy（原 CodeBuddy）「Buddy 加油站」** 签到积分，跑在 GitHub Actions 云端，**电脑不开机也能签**；Cookie 快过期时每周一自动创建 Issue 邮件提醒。

> 本项目只调用官方正常页面接口，仅用于**本人账号**的每日签到。接口参数来自公开资料与浏览器抓包整理。

## 特性

- 每天北京时间 **10:17–13:13 之间随机执行**：两条错峰 cron（10:17 / 11:43 启动）+ 0–90 分钟随机等待，互为兜底，避开 GitHub 高峰时段丢触发
- **幂等**：当天已签到自动跳过，不会重复领取
- **Cookie 模式**（零依赖，推荐）或 **Bearer Token 模式** 二选一
- **过期检测**：每次运行打印 Cookie 剩余天数，剩余 ≤ 48 小时输出 warning（Actions 页面黄色告警）
- **每周一 10:00 提醒**：自动创建 Issue 并 assign 给你（触发 GitHub 邮件通知），正文带更新步骤
- 可选 PushPlus 推送
- 零第三方依赖（Node.js 18+ 内置 `fetch`）

## 目录结构

```
checkin.mjs                       签到脚本（Node 18+，零依赖）
remind.mjs                        每周 Cookie 更新提醒脚本
.github/workflows/checkin.yml     每日签到工作流（10:17 / 11:43 双 cron 兜底 + 随机等待）
.github/workflows/remind.yml      每周一 10:00 提醒工作流
trigger-local.ps1                 本机兜底触发（用 gh CLI 调 workflow_dispatch；GitHub schedule 不可靠时用）
trigger-hidden.vbs                隐藏窗口启动 trigger-local.ps1（无弹窗），配合 Windows 计划任务
```

## 工作原理

| 用途 | 方法 | 地址（Cookie 模式） |
| --- | --- | --- |
| 查询今日签到状态 | `POST` | `https://www.workbuddy.cn/billing/meter/checkin-activity-status` |
| 领取每日积分 | `POST` | `https://www.workbuddy.cn/billing/meter/daily-checkin` |

- 请求体为 `{}`；若用 Bearer Token 模式，走 `/v2/billing/meter/...`
- 网关会校验 `User-Agent`（需与登录浏览器一致），所以脚本会带 `Origin`、`Referer` 和浏览器 UA
- 状态返回字段：`data.today_checked_in`、`data.daily_credit`、`data.streak_days`、`data.cumulative_days`、`data.total_credits`
- 签到返回字段：`data.credit`、`data.streak_days`、`data.tomorrow_credit`

## 快速开始

### 1. 建仓库

- 点右上角 **Fork**（或 **Use this template** / 新建仓库并复制本仓库文件）到你自己的 GitHub 账号；
- Fork 后到仓库 **Actions** 页签，点 **I understand my workflows, go ahead and enable them** 启用工作流。

> Fork 不会复制原仓库的 Secrets，需要按下面第 3 步自己配置。

### 2. 获取 Cookie

1. 用日常浏览器（如 Edge）登录 `https://www.workbuddy.cn`
2. F12 → **Network** → 刷新页面 → 点开任意一个发往 `www.workbuddy.cn` 的 `/billing/meter/...`（或 `/console/...`）JSON 请求
3. 右键 → **Copy → Copy as cURL (bash)**，复制 `-b '...'` 里的**整条 Cookie**
   - 必须保留 `9c412d6095037d16`、`session`、`session_2`、`cb_login_mode`、`cb_login_realm`、`tgw_l7_route` 这些字段；只贴 `session` 会 401

### 3. 配置 Secrets / Variables

仓库 **Settings → Secrets and variables → Actions**：

| 类型 | 名称 | 必填 | 说明 |
| --- | --- | --- | --- |
| Secret | `WB_COOKIE` | ✅（Cookie 模式） | 浏览器整条 Cookie 头 |
| Secret | `WB_USER_ID` | 可选 | 请求头 `X-User-Id`（抓包请求头里如有就填） |
| Variable | `WB_USER_AGENT` | 可选 | 浏览器 User-Agent；默认内置一个 Edge 159 的 UA，换浏览器登录需同步改这里 |
| Variable | `WB_BASE` | 可选 | 默认 `https://www.workbuddy.cn` |
| Secret | `WB_ACCESS_TOKEN` | 可选 | Bearer Token 模式（走 `/v2` 接口） |
| Secret | `WB_REFRESH_TOKEN` | 可选 | Bearer 模式下 401 时尝试续期（新 token 仅本次运行使用） |
| Secret | `PUSHPLUS_TOKEN` | 可选 | PushPlus token，成功/失败推送通知 |

### 4. 手动验证

到 **Actions → WorkBuddy 每日签到 → Run workflow** 手动触发一次。
- 手动触发会**跳过随机等待**，立即执行
- 成功日志示例：
  ```
  [..] 目标站点: https://www.workbuddy.cn | 认证方式: Cookie + uid
  [..] ⚠️ Cookie 预计有效期至 2026-12-22T01:49:41.000Z（剩余 7.0 天）
  [..] 今日状态: 已签到=false | 每日积分=100 | 连续=38 天 | 本季累计=38 天 | 积分总数=3800
  [..] ✅ 签到成功: +100 积分 | 连续=39 天 | 本季累计=39 天 | 明日=100
  ```

## 定时说明

- **签到**：两条错峰 cron 互为兜底 —— UTC 02:17（北京 10:17）与 UTC 03:43（北京 11:43），各自启动后随机等待 0–90 分钟再执行 → 实际在 **北京时间 10:17–13:13 随机**。第一条成功后再触发时脚本幂等直接跳过，不会重复领积分
- **为什么要错峰 + 两条**：GitHub Actions 的 `schedule` 在整点/半点（如 UTC 02:30）属于高峰，可能延迟甚至丢弃触发；分钟错开到 `:17` / `:43` 并加第二条兜底可以提高命中率（2026-12-16 实测 10:30 那次定时被丢弃，未产生任何 run）
- **提醒**：每周一 UTC 02:00（北京时间 10:00）创建提醒 Issue，自动关闭上周的旧提醒 Issue；Issue assign + @你，GitHub 会向账号主邮箱发邮件
- **免费额度**：私有仓库 Actions 免费 2000 分钟/月，本方案约 1350–1400 分钟/月；公开仓库不限分钟数。Secrets 在公开仓库里同样是加密存储、日志自动脱敏，不会泄露
- **本机兜底触发（重要）**：GitHub Actions 的 `schedule` 实测不可靠（2026-12-16 / 12-17 连续两天两条 cron 都没触发、无任何 `event=schedule` 的 run），因此本机加了 Windows 计划任务 **`WorkBuddy 签到触发`** 兜底：每天 **10:05 / 11:20 / 12:35** 运行 `trigger-hidden.vbs`（隐藏窗口无弹窗）→ `trigger-local.ps1` 用本机已登录的 `gh` CLI 执行 `gh workflow run checkin.yml` → GitHub 侧立即执行签到（dispatch 不随机等待）。**网络不需要开代理**：脚本先直连（实测 api.github.com 可直连成功），直连失败才自动回退到本地代理 127.0.0.1:7897。日志追加在 `trigger.log`；仅在开机登录时运行。**注意：`gh` 需保持登录**，否则当天触发失败，可手动 `gh workflow run checkin.yml --repo neverthe/workbuddy-checkin` 补签

## 本地测试

```powershell
# PowerShell，Cookie 模式
$env:WB_COOKIE = "整条Cookie"
$env:WB_USER_ID = "可选的X-User-Id"
node checkin.mjs

# 提醒脚本（本地测试）
$env:GITHUB_REPOSITORY = "你的用户名/仓库名"
$env:WB_COOKIE = "整条Cookie"
gh auth login
node remind.mjs
```

## 常见问题

**Q: 报 `401 invalid_token` / 登录态已失效？**
1. Cookie 过期（约 7 天有效期）→ 重新登录并复制整条 Cookie 更新 `WB_COOKIE`；
2. 浏览器 UA 与登录时不一致 → 把当前浏览器的 UA 填到 `WB_USER_AGENT`（或改脚本默认 UA）。

**Q: 网页端怎么找不到签到按钮？**
网页端没有签到 UI（按钮在桌面客户端里），签到走的是活动接口，本项目直接调用接口。

**Q: 为什么每周都要更新 Cookie？能提醒吗？**
`session` 约 7 天过期。脚本会在剩余 ≤ 48 小时时打 warning；`remind.yml` 每周一 10:00 自动建 Issue 提醒你，并 assign 给你触发邮件。更新后到 Actions 手动跑一次验证即可。若想收不到邮件，可在 GitHub Settings → Notifications 确认 Actions / Issues 邮件通知开启。

**Q: Fork 后没有我的 Secrets？**
正常，Secrets 不会随 Fork 复制。按第 3 步自己配置即可（凭据只在你自己仓库的 Secrets 里）。

**Q: 仓库 60 天没有活动，定时任务不跑了？**
GitHub 对长期无提交的仓库可能暂停 scheduled workflow，到 Actions 页点一次启用即可。

**Q: 能改时间吗？**
改 `.github/workflows/checkin.yml` 里的 `cron`（UTC 时间，北京时间 = UTC+8）和随机等待秒数即可。

## 安全说明

- 所有凭据只保存在仓库的 **GitHub Secrets**（GitHub 服务端加密存储，运行日志中自动显示 `***`），不会出现在代码、提交历史或仓库文件中
- **不要把 Cookie / token 写进代码、Issue 或提交历史**；`.gitignore` 可忽略本地临时文件
- Cookie 等价于登录凭证，若怀疑泄露，在客户端/浏览器退出重新登录即可使旧会话失效
- 推荐使用 Cookie 模式：权限仅限网页登录态，7 天自动过期；不建议在仓库里长期保存其它长期凭证

## 免责声明

本项目仅供学习交流与个人使用。自动化签到是否符合官方活动条款请自行评估；接口可能随官方更新而失效，使用风险自负。
