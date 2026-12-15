#!/usr/bin/env node
/**
 * WorkBuddy(原 CodeBuddy) 每日签到自动领积分
 * 依赖：Node.js 18+（内置 fetch），零第三方依赖
 *
 * 环境变量（二选一：Authorization Bearer 或 浏览器 Cookie）：
 *   WB_COOKIE         浏览器整条 Cookie 头（网页端登录态，约 7 天过期；需保留 session、session_2、9c412d6095037d16 等字段）
 *   WB_ACCESS_TOKEN   Bearer accessToken（桌面客户端凭据，走 /v2 接口）
 *   WB_USER_ID        可选   对应请求头 X-User-Id
 *   WB_REFRESH_TOKEN  可选   401 时尝试用 refreshToken 续期（仅 token 模式）
 *   WB_BASE           可选   站点域名，默认 https://www.workbuddy.cn
 *   WB_USER_AGENT     可选   浏览器 User-Agent，Cookie 模式必须带浏览器 UA
 *   PUSHPLUS_TOKEN    可选   PushPlus token，成功/失败时推送通知
 */

const BASE = (process.env.WB_BASE || 'https://www.workbuddy.cn').replace(/\/+$/, '');
const ACCESS_TOKEN = (process.env.WB_ACCESS_TOKEN || '').trim();
const COOKIE = (process.env.WB_COOKIE || '').trim();
const USER_ID = (process.env.WB_USER_ID || '').trim();
const REFRESH_TOKEN = (process.env.WB_REFRESH_TOKEN || '').trim();
const PUSHPLUS_TOKEN = (process.env.PUSHPLUS_TOKEN || '').trim();
// 注意：登录态 session 与浏览器 UA 绑定，网关会校验 UA；换浏览器登录后需同步改这里（或配 WB_USER_AGENT）
const USER_AGENT = (
  process.env.WB_USER_AGENT ||
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36 Edg/159.0.0.0'
).trim();

// Bearer token 走 v2 接口；Cookie 走网页端 /billing/ 接口
const API_PREFIX = ACCESS_TOKEN ? '/v2/billing/meter' : '/billing/meter';
const API_STATUS = `${API_PREFIX}/checkin-activity-status`;
const API_CHECKIN = `${API_PREFIX}/daily-checkin`;
const API_REFRESH = '/v2/plugin/auth/token/refresh';

const log = (...a) => console.log(`[${new Date().toISOString()}]`, ...a);

async function request(path, { token, method = 'POST', headers = {}, body = '{}' } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      'Content-Type': 'application/json',
      'User-Agent': USER_AGENT,
      Origin: BASE,
      Referer: `${BASE}/profile/usage`,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(COOKIE ? { Cookie: COOKIE } : {}),
      ...(USER_ID ? { 'X-User-Id': USER_ID } : {}),
      'X-Request-Id': crypto.randomUUID(),
      ...headers,
    },
    body,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, ok: res.ok, text, json };
}

function looksLikeAuthError(r) {
  if (r.status === 401 || r.status === 403) return true;
  const err = `${r.json?.error || ''} ${r.json?.error_description || ''}`;
  return /invalid_token|expired|unauthor/i.test(err);
}

function looksLikeAlreadySigned(r) {
  if (r.json?.code === 10001) return true;
  return /已签到|已经签到|重复签到|今天已签|明天再来/.test(r.text);
}

function summary(r) {
  // 只打印接口返回内容，绝不打印本地凭据
  return `HTTP ${r.status} ${r.text.slice(0, 400)}`;
}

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

function authErrorHint() {
  return ACCESS_TOKEN
    ? '登录态已失效：请重新获取 WB_ACCESS_TOKEN 并更新 GitHub Secrets'
    : 'Cookie 已失效：请重新登录后从浏览器 DevTools 复制整条 Cookie 头更新 GitHub Secrets 的 WB_COOKIE（需保留 session、session_2、9c412d6095037d16 等字段）';
}

async function tryRefresh() {
  if (!REFRESH_TOKEN) return null;
  log('token 可能失效，尝试用 refreshToken 续期…');
  const r = await request(API_REFRESH, {
    headers: { 'X-Refresh-Token': REFRESH_TOKEN, 'X-Auth-Refresh-Source': 'plugin' },
  });
  if (!r.ok) {
    log('续期失败:', summary(r));
    return null;
  }
  const newToken =
    r.json?.data?.accessToken || r.json?.accessToken || r.json?.data?.token || r.json?.access_token;
  if (!newToken) {
    log('续期响应中未找到新 token:', summary(r));
    return null;
  }
  log('续期成功（新 token 仅本次运行使用）');
  return newToken;
}

async function notify(title, content) {
  if (!PUSHPLUS_TOKEN) return;
  try {
    await fetch('https://www.pushplus.plus/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: PUSHPLUS_TOKEN, title, content, template: 'txt' }),
    });
  } catch (e) {
    log('通知发送失败:', e.message);
  }
}

async function main() {
  if (!ACCESS_TOKEN && !COOKIE) {
    throw new Error('缺少 WB_ACCESS_TOKEN（或 WB_COOKIE）环境变量，请在 GitHub Secrets 中配置');
  }
  log(`目标站点: ${BASE} | 认证方式: ${ACCESS_TOKEN ? 'Bearer token' : 'Cookie'}${USER_ID ? ' + uid' : ''}`);

  const expiry = cookieExpiry();
  if (expiry) {
    const msg = `Cookie 预计有效期至 ${expiry.expiresAt.toISOString()}（剩余 ${(expiry.hoursLeft / 24).toFixed(1)} 天）`;
    log(`⚠️ ${msg}`);
    if (expiry.hoursLeft <= 48) {
      console.log(`::warning::${msg}，请重新登录后复制整条 Cookie 更新 GitHub Secret WB_COOKIE`);
      await notify(
        'WorkBuddy Cookie 即将过期',
        `${msg}\n请重新登录 www.workbuddy.cn 后从 DevTools 复制整条 Cookie 更新 GitHub Secret WB_COOKIE`,
      );
    }
  }

  let token = ACCESS_TOKEN;

  // 1) 查询今日签到状态
  let status = await request(API_STATUS, { token });
  if (looksLikeAuthError(status) && token) {
    const refreshed = await tryRefresh();
    if (refreshed) {
      token = refreshed;
      status = await request(API_STATUS, { token });
    }
  }
  if (looksLikeAuthError(status)) {
    throw new Error(`${authErrorHint()} | ${summary(status)}`);
  }
  const sd = status.json?.data || {};
  log(
    `今日状态: 已签到=${sd.today_checked_in ?? '未知'} | 每日积分=${sd.daily_credit ?? '-'} | 连续=${sd.streak_days ?? '-'} 天 | 本季累计=${sd.cumulative_days ?? '-'} 天 | 积分总数=${sd.total_credits ?? '-'}`,
  );

  if (sd.today_checked_in === true) {
    log('✅ 今日已签到，无需重复领取');
    return;
  }

  // 2) 执行签到（接口幂等：今日已签到重复调用只会提示已签到，不会重复领取）
  const checkin = await request(API_CHECKIN, { token });

  if (looksLikeAuthError(checkin)) {
    throw new Error(`${authErrorHint()} | ${summary(checkin)}`);
  }
  if (looksLikeAlreadySigned(checkin)) {
    log('✅ 今日已签到，无需重复领取');
    return;
  }
  const code = checkin.json?.code;
  if (!checkin.ok || (typeof code === 'number' && code !== 0 && code !== 200)) {
    throw new Error(`签到失败: ${summary(checkin)}`);
  }

  const cd = checkin.json?.data || {};
  log(
    `✅ 签到成功: +${cd.credit ?? '-'} 积分 | 连续=${cd.streak_days ?? '-'} 天 | 本季累计=${cd.cumulative_days ?? '-'} 天 | 明日=${cd.tomorrow_credit ?? '-'}`,
  );
  log('接口返回:', summary(checkin));
  await notify(
    'WorkBuddy 签到成功',
    `+${cd.credit ?? '-'} 积分，连续 ${cd.streak_days ?? '-'} 天，本季累计 ${cd.cumulative_days ?? '-'} 天\n时间: ${new Date().toISOString()}`,
  );
}

main().catch(async (err) => {
  console.error('❌', err.message);
  await notify('WorkBuddy 签到失败', err.message);
  process.exit(1);
});
