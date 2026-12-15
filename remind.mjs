import { execFileSync } from 'node:child_process';

const REPO = process.env.GITHUB_REPOSITORY || '';
const OWNER = (process.env.GITHUB_REPOSITORY_OWNER || REPO.split('/')[0] || '').trim();
const COOKIE = (process.env.WB_COOKIE || '').trim();

function cookieExpiry() {
  if (!COOKIE) return null;
  // session=<id>|<unixSeconds>|<sig>
  const m = COOKIE.match(/(?:^|;\s*)session=([^;]+)/);
  if (!m) return null;
  const parts = m[1].split('|');
  const ts = Number(parts[1]);
  if (parts.length < 2 || !Number.isFinite(ts) || ts <= 0) return null;
  return { expiresAt: new Date(ts * 1000), hoursLeft: (ts * 1000 - Date.now()) / 3600000 };
}

const gh = (args, opts = {}) => execFileSync('gh', args, { encoding: 'utf8', env: process.env, ...opts });

// 1) 关闭上一次的提醒 issue（若还开着），避免堆积
try {
  const openNums = gh([
    'issue', 'list', '--repo', REPO, '--state', 'open',
    '--search', '请更新 WorkBuddy Cookie in:title',
    '--json', 'number', '--jq', '.[].number',
  ]).trim();
  for (const n of openNums.split(/\s+/).filter(Boolean)) {
    gh(['issue', 'close', n, '--repo', REPO]);
    console.log('closed previous reminder issue #' + n);
  }
} catch (e) {
  console.log('cleanup old issues skipped:', e.message);
}

// 2) 计算 Cookie 剩余时间并创建新提醒
const exp = cookieExpiry();
const daysLeft = exp ? (exp.hoursLeft / 24).toFixed(1) : '?';
const statusLine = exp
  ? `当前 Cookie 预计有效期至 **${exp.expiresAt.toISOString().replace('T', ' ').slice(0, 16)} UTC**，剩余 **${daysLeft} 天**。`
  : '无法解析当前 Cookie 的过期时间，请直接确认登录态是否有效。';

const today = new Date().toISOString().slice(0, 10);
const title = `⏰ 请更新 WorkBuddy Cookie（${today}，剩余 ${daysLeft} 天）`;

const body = [
  `@${OWNER} 每周一提醒：请更新 WorkBuddy 每日签到的 Cookie，避免自动签到失效。`,
  '',
  statusLine,
  '',
  '## 更新步骤',
  '',
  '1. 用 **Edge 浏览器**登录 https://www.workbuddy.cn （换浏览器登录需同步更新 WB_USER_AGENT）',
  '2. F12 → Network → 点开任意一个 `/billing/meter/...` 请求 → 右键 **Copy → Copy as cURL (bash)**',
  '3. 从 `-b \'...\'` 里复制整条 Cookie（要含 `9c412d6095037d16`、`session`、`session_2`、`cb_login_mode`、`cb_login_realm`、`tgw_l7_route`）',
  '4. 本地执行：',
  '',
  '```powershell',
  `gh secret set WB_COOKIE --repo ${REPO} --body "<粘贴整条 Cookie>"`,
  '```',
  '',
  '5. 到 Actions 页手动触发 `WorkBuddy 每日签到` 验证一次，成功后可关闭本 issue。',
  '',
  '> 本提醒由 GitHub Actions 每周一 10:00（北京时间）自动创建并 assign 给你，GitHub 会发邮件通知。',
].join('\n');

const args = ['issue', 'create', '--repo', REPO, '--title', title, '--body', body];
if (OWNER) args.push('--assignee', OWNER);
const out = gh(args);
console.log('issue created:', out.trim());
