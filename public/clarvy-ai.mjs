// 从简 Clarvy (claudeai.chat / congjianai.com) 原生 PKCE S256 OAuth 与流式 AI 调度模块
// 资本三流看板 V2.12 · 显式防 1024 截断、length 智能升额恢复、Gemini 4 深度模型目录、多协议解析与 Token 账本

export const SITE_SLUG = 'three-flows';
export const OAUTH_LOGIN_PATH = '/__oc_site_auth/login';
export const OAUTH_TOKEN_URL = `https://claudeai.chat/api/sites/oauth/token?slug=${SITE_SLUG}`;
export const PLATFORM_AI_CHAT_URL = '/__oc_site_ai/v1/chat/completions';
export const CLARVY_REGISTER_URL = 'https://claudeai.chat/?ref=three-flows&from=ai_drawer';

// 防平台代理默认 1024 截断：自动模式下显式下发 4096；length 空输出时自动升额至 8192 重试一次
export const DEFAULT_MAX_TOKENS = 4096;
export const RETRY_BOOST_MAX_TOKENS = 8192;

// 以 2026-12-05 实测 claudeai.chat/api/models 费率为准（深度档优先 Gemini 4 系列，移除高价 gpt-6.2-astra）
export const PLATFORM_MODEL_PRESETS = Object.freeze([
  Object.freeze({
    id: '',
    label: '自动调度（平台默认路由）',
    tier: 'auto',
    costX: null,
    inPerK: null,
    outPerK: null,
    hint: '由从简平台自动路由当前可用模型；想控本建议优先选下方省费档或 Gemini 4 深度档'
  }),
  Object.freeze({
    id: 'gpt-6-luna',
    label: 'GPT-6-Luna · 0.2x（极省）',
    tier: 'eco',
    costX: 0.2,
    inPerK: 0.000212,
    outPerK: 0.00106,
    hint: '极省轻快档（0.2x，入 0.0002 / 出 0.0011 积分/ktok），适合日常追问'
  }),
  Object.freeze({
    id: 'deepseek-v4-flash',
    label: 'DeepSeek V4.1 Flash · 0.5x（轻量）',
    tier: 'eco',
    costX: 0.5,
    inPerK: 0.00112,
    outPerK: 0.00337,
    hint: '1M 长上下文中文快模型（0.5x，入 0.0011 / 出 0.0034 积分/ktok），不易思考截断'
  }),
  Object.freeze({
    id: 'gpt-6.2-sol',
    label: 'GPT-6.2-Sol · 0.5x（均衡）',
    tier: 'eco',
    costX: 0.5,
    inPerK: 0.001,
    outPerK: 0.005,
    hint: '高性价比均衡档（0.5x，入 0.0010 / 出 0.0050 积分/ktok）'
  }),
  Object.freeze({
    id: 'antigravity-gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen · 1.4x（深度性价比）',
    tier: 'deep',
    costX: 1.4,
    inPerK: 0.003,
    outPerK: 0.015,
    hint: 'Gemini 4 深度高性价比档（1.4x，约为 GPT-6.2-Astra 的 1/3 价格），1M 上下文'
  }),
  Object.freeze({
    id: 'antigravity-gemini-4-carbon',
    label: 'Gemini 4 Carbon · 1.8x（深度主力）',
    tier: 'deep',
    costX: 1.8,
    inPerK: 0.004,
    outPerK: 0.02,
    hint: 'Gemini 4 深度主力档（1.8x，不到 GPT-6.2-Astra 一半价格），适合复杂口径分析'
  }),
  Object.freeze({
    id: 'antigravity-gemini-4-neon',
    label: 'Gemini 4 Neon · 2.7x（深度旗舰）',
    tier: 'deep',
    costX: 2.7,
    inPerK: 0.006,
    outPerK: 0.03,
    hint: 'Gemini 4 深度旗舰档（2.7x，比 GPT-6.2-Astra 便宜约 34%），复杂推理首选'
  })
]);

// 平台统一 OAuth 会话键
export const SSO_STATE_KEY = 'oc_sso_state';
export const SSO_VERIFIER_KEY = 'oc_sso_verifier';
export const VISITOR_TOK_KEY = 'oc_visitor_tok';
export const VISITOR_USER_KEY = 'oc_visitor_user';
export const VISITOR_REMEMBER_KEY = 'oc_sso_remember';

// 资本三流页面路由恢复键（保护 #observed?panel=... 等 hash 路由不丢失）
export const SSO_RETURN_HASH_KEY = 'tf_sso_return_hash';
export const SSO_RETURN_OPEN_KEY = 'tf_sso_return_open';

// 历史废弃的备用 API Key 存储键（V2.12 启动时自动清理）
const LEGACY_KEY_STORAGE_KEYS = Object.freeze([
  'tf_clarvy_key_cfg_v210',
  'tf_clarvy_api_key_sess_v210',
  'tf_clarvy_api_key_local_v210'
]);

// 模型偏好与 Token 消耗账本存储键
const MODEL_PREF_KEY = 'tf_clarvy_model_pref_v211';
const USAGE_STATS_KEY = 'tf_clarvy_usage_v211';

const ALLOWED_HASH_PAGES = new Set(['overview', 'brief', 'model', 'observed', 'method', 'guide']);
const VALID_CONTEXT_MODES = new Set(['full', 'compact', 'none']);
const IGNORED_RECENT_MODELS = new Set(['自动调度', '从简 API Key', 'auto']);

/* ==================== 安全 Storage 包装 ==================== */
function safeSessionGet(key) {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSessionSet(key, val) {
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(key, val);
  } catch { /* ignore */ }
}

function safeSessionRemove(key) {
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(key);
  } catch { /* ignore */ }
}

function safeLocalGet(key) {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeLocalSet(key, val) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(key, val);
  } catch { /* ignore */ }
}

function safeLocalRemove(key) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
  } catch { /* ignore */ }
}

/* ==================== 清理历史残留 API Key 存储（V2.12） ==================== */
export function purgeLegacyClarvyKeyStorage() {
  const removedKeys = [];
  for (const key of LEGACY_KEY_STORAGE_KEYS) {
    const hadSession = safeSessionGet(key) !== null;
    const hadLocal = safeLocalGet(key) !== null;
    safeSessionRemove(key);
    safeLocalRemove(key);
    if (hadSession || hadLocal) {
      removedKeys.push(key);
    }
  }
  return {
    purged: removedKeys.length > 0,
    removedKeys
  };
}

/* ==================== 模型与成本控制偏好 ==================== */
function defaultAiModelPrefs() {
  return {
    model: '',
    allowAutoFallback: false,
    contextMode: 'full',
    historyTurns: 4,
    maxTokens: 0,
    recentModels: [],
    fetchedModels: []
  };
}

function sanitizeModelId(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 128 || /[\r\n\t\0]/.test(s)) return '';
  return s;
}

function sanitizeRecentModels(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const id = sanitizeModelId(item);
    if (!id || IGNORED_RECENT_MODELS.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= 10) break;
  }
  return out;
}

function sanitizeFetchedModels(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    let id = '';
    let label = '';
    if (typeof item === 'string') {
      id = sanitizeModelId(item);
    } else if (item && typeof item === 'object') {
      id = sanitizeModelId(item.id || item.name || item.model);
      label = String(item.label || item.display_name || '').trim().slice(0, 128);
    }
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(label && label !== id ? { id, label } : { id });
    if (out.length >= 60) break;
  }
  return out;
}

function normalizeAiModelPrefs(raw) {
  const base = defaultAiModelPrefs();
  if (!raw || typeof raw !== 'object') return base;
  const ctxMode = VALID_CONTEXT_MODES.has(raw.contextMode) ? raw.contextMode : base.contextMode;
  const parsedTurns = Number(raw.historyTurns);
  const historyTurns = Number.isFinite(parsedTurns) && parsedTurns >= 0 ? Math.min(20, Math.floor(parsedTurns)) : base.historyTurns;
  const parsedMaxTok = Number(raw.maxTokens);
  const maxTokens = Number.isFinite(parsedMaxTok) && parsedMaxTok >= 0 ? Math.min(65536, Math.floor(parsedMaxTok)) : base.maxTokens;
  return {
    model: sanitizeModelId(raw.model),
    allowAutoFallback: Boolean(raw.allowAutoFallback),
    contextMode: ctxMode,
    historyTurns,
    maxTokens,
    recentModels: sanitizeRecentModels(raw.recentModels),
    fetchedModels: sanitizeFetchedModels(raw.fetchedModels)
  };
}

export function loadAiModelPrefs() {
  try {
    const raw = safeLocalGet(MODEL_PREF_KEY);
    if (!raw) return defaultAiModelPrefs();
    return normalizeAiModelPrefs(JSON.parse(raw));
  } catch {
    return defaultAiModelPrefs();
  }
}

export function saveAiModelPrefs(patch = {}) {
  const cur = loadAiModelPrefs();
  const next = normalizeAiModelPrefs({ ...cur, ...(patch && typeof patch === 'object' ? patch : {}) });
  safeLocalSet(MODEL_PREF_KEY, JSON.stringify(next));
  return next;
}

export function recordRecentModel(modelId) {
  const clean = sanitizeModelId(modelId);
  const cur = loadAiModelPrefs();
  if (!clean || IGNORED_RECENT_MODELS.has(clean)) return cur;
  const nextRecent = [clean, ...cur.recentModels.filter(m => m !== clean)].slice(0, 10);
  return saveAiModelPrefs({ recentModels: nextRecent });
}

/* ==================== Token 估算与会话消耗账本 ==================== */
function flattenContentToText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const item of content) {
    if (typeof item === 'string') parts.push(item);
    else if (item && typeof item === 'object') {
      if (typeof item.text === 'string') parts.push(item.text);
      else if (item.text && typeof item.text.value === 'string') parts.push(item.text.value);
      else if (typeof item.content === 'string') parts.push(item.content);
    }
  }
  return parts.join('\n');
}

// 校准中英文混合启发式估算（仅在接口未返回 usage 或发送前预估时使用）
export function estimateTextTokens(text) {
  const s = String(text || '');
  if (!s) return 0;
  let score = 0;
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      score += 1.5;
      i++;
      continue;
    }
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      score += 0.9;
    } else if (code >= 0x30 && code <= 0x39) {
      score += 0.34;
    } else if (code <= 0x7f) {
      score += 0.27;
    } else {
      score += 1.1;
    }
  }
  return Math.max(1, Math.ceil(score));
}

export function estimateMessagesTokens(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return 0;
  let total = 3; // reply priming overhead
  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue;
    total += 4; // message framing + role overhead
    const contentText = flattenContentToText(msg.content);
    if (contentText) total += estimateTextTokens(contentText);
    if (msg.name) total += estimateTextTokens(String(msg.name)) + 1;
  }
  return total;
}

export function formatTokenCount(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num <= 0) return '0';
  const rounded = Math.round(num);
  if (rounded < 10000) {
    return rounded.toLocaleString('en-US');
  }
  if (rounded < 1000000) {
    return `${(rounded / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return `${(rounded / 1000000).toFixed(2).replace(/\.?0+$/, '')}M`;
}

function defaultAiUsageStats() {
  return {
    requests: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    reasoningTokens: 0,
    cachedTokens: 0,
    apiReportedCount: 0,
    estimatedCount: 0,
    lastModel: '',
    lastUsage: null
  };
}

function toSafeInt(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function normalizeUsageRecord(u) {
  if (!u || typeof u !== 'object') return null;
  const promptTokens = toSafeInt(u.promptTokens);
  const completionTokens = toSafeInt(u.completionTokens);
  const reasoningTokens = toSafeInt(u.reasoningTokens);
  const cachedTokens = toSafeInt(u.cachedTokens);
  const rawTotal = toSafeInt(u.totalTokens);
  const totalTokens = rawTotal > 0 ? rawTotal : promptTokens + completionTokens;
  const source = u.source === 'api' ? 'api' : 'estimated';
  const elapsedMs = toSafeInt(u.elapsedMs);
  return {
    promptTokens,
    completionTokens,
    totalTokens,
    reasoningTokens,
    cachedTokens,
    source,
    elapsedMs
  };
}

export function loadAiUsageStats() {
  try {
    const raw = safeLocalGet(USAGE_STATS_KEY);
    if (!raw) return defaultAiUsageStats();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaultAiUsageStats();
    return {
      requests: toSafeInt(parsed.requests),
      promptTokens: toSafeInt(parsed.promptTokens),
      completionTokens: toSafeInt(parsed.completionTokens),
      totalTokens: toSafeInt(parsed.totalTokens),
      reasoningTokens: toSafeInt(parsed.reasoningTokens),
      cachedTokens: toSafeInt(parsed.cachedTokens),
      apiReportedCount: toSafeInt(parsed.apiReportedCount),
      estimatedCount: toSafeInt(parsed.estimatedCount),
      lastModel: String(parsed.lastModel || '').trim(),
      lastUsage: normalizeUsageRecord(parsed.lastUsage)
    };
  } catch {
    return defaultAiUsageStats();
  }
}

export function recordAiUsage({ model = '', usage = null } = {}) {
  const cur = loadAiUsageStats();
  const norm = normalizeUsageRecord(usage) || {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    reasoningTokens: 0,
    cachedTokens: 0,
    source: 'estimated',
    elapsedMs: 0
  };
  const next = {
    requests: cur.requests + 1,
    promptTokens: cur.promptTokens + norm.promptTokens,
    completionTokens: cur.completionTokens + norm.completionTokens,
    totalTokens: cur.totalTokens + norm.totalTokens,
    reasoningTokens: cur.reasoningTokens + norm.reasoningTokens,
    cachedTokens: cur.cachedTokens + norm.cachedTokens,
    apiReportedCount: cur.apiReportedCount + (norm.source === 'api' ? 1 : 0),
    estimatedCount: cur.estimatedCount + (norm.source === 'api' ? 0 : 1),
    lastModel: String(model || '').trim() || cur.lastModel,
    lastUsage: norm
  };
  safeLocalSet(USAGE_STATS_KEY, JSON.stringify(next));
  return next;
}

export function resetAiUsageStats() {
  safeLocalRemove(USAGE_STATS_KEY);
  return defaultAiUsageStats();
}

/* ==================== 安全 URL Hash 校验 ==================== */
export function sanitizeReturnHash(hash) {
  const raw = String(hash || '').trim();
  if (!raw) return '';
  const withHash = raw.startsWith('#') ? raw : `#${raw}`;
  if (/[\r\n<>'"`]/.test(withHash) || /javascript:|data:|vbscript:/i.test(withHash)) return '';
  const body = withHash.slice(1);
  const pagePart = body.split('?')[0];
  if (!ALLOWED_HASH_PAGES.has(pagePart)) return '';
  return withHash;
}

/* ==================== PKCE S256 OAuth 工具 ==================== */
function base64UrlEncode(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function generateOAuthState() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

export function generateCodeVerifier() {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

export async function computeCodeChallengeS256(verifier) {
  const data = new TextEncoder().encode(String(verifier));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return base64UrlEncode(new Uint8Array(digest));
}

/* ==================== 访客 OAuth 会话隔离存储与干净登出 ==================== */
export function getPlatformSsoRemember() {
  return safeLocalGet(VISITOR_REMEMBER_KEY) === '1';
}

export function setPlatformSsoRemember(flag) {
  const enabled = Boolean(flag);
  if (enabled) {
    safeLocalSet(VISITOR_REMEMBER_KEY, '1');
    const tok = safeSessionGet(VISITOR_TOK_KEY);
    const usr = safeSessionGet(VISITOR_USER_KEY);
    if (tok) safeLocalSet(VISITOR_TOK_KEY, tok);
    if (usr) safeLocalSet(VISITOR_USER_KEY, usr);
  } else {
    safeLocalRemove(VISITOR_REMEMBER_KEY);
    safeLocalRemove(VISITOR_TOK_KEY);
    safeLocalRemove(VISITOR_USER_KEY);
  }
}

export function getPlatformVisitorToken() {
  const sessTok = safeSessionGet(VISITOR_TOK_KEY);
  if (sessTok) return sessTok.trim();
  const localTok = safeLocalGet(VISITOR_TOK_KEY);
  if (localTok) {
    safeSessionSet(VISITOR_TOK_KEY, localTok.trim());
    return localTok.trim();
  }
  return '';
}

export function getPlatformVisitorUser() {
  const raw = safeSessionGet(VISITOR_USER_KEY) || safeLocalGet(VISITOR_USER_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : { name: String(parsed) };
  } catch {
    return { name: String(raw) };
  }
}

export function formatVisitorDisplayName(user) {
  if (!user) return '从简账号';
  if (typeof user === 'string') return user.trim() || '从简账号';
  const name =
    user.displayName ||
    user.display_name ||
    user.nickname ||
    user.name ||
    user.username ||
    user.email ||
    user.id ||
    '';
  return String(name).trim() || '从简账号';
}

export function isPlatformSsoConnected() {
  return Boolean(getPlatformVisitorToken());
}

export function savePlatformVisitorSession({ token, user = null, remember = null } = {}) {
  const cleanTok = String(token || '').trim();
  if (!cleanTok) return;
  const shouldRemember = remember === null ? getPlatformSsoRemember() : Boolean(remember);
  safeSessionSet(VISITOR_TOK_KEY, cleanTok);
  const serializedUser = user ? JSON.stringify(user) : '';
  if (serializedUser) safeSessionSet(VISITOR_USER_KEY, serializedUser);
  else safeSessionRemove(VISITOR_USER_KEY);

  if (shouldRemember) {
    safeLocalSet(VISITOR_REMEMBER_KEY, '1');
    safeLocalSet(VISITOR_TOK_KEY, cleanTok);
    if (serializedUser) safeLocalSet(VISITOR_USER_KEY, serializedUser);
  } else {
    safeLocalRemove(VISITOR_REMEMBER_KEY);
    safeLocalRemove(VISITOR_TOK_KEY);
    safeLocalRemove(VISITOR_USER_KEY);
  }
}

export function clearPlatformVisitorSession() {
  for (const key of [
    VISITOR_TOK_KEY,
    VISITOR_USER_KEY,
    SSO_STATE_KEY,
    SSO_VERIFIER_KEY,
    VISITOR_REMEMBER_KEY,
    SSO_RETURN_HASH_KEY,
    SSO_RETURN_OPEN_KEY
  ]) {
    safeSessionRemove(key);
    safeLocalRemove(key);
  }
}

/* ==================== OAuth 发起与回调（完整保留原 URL Hash/Panel） ==================== */
function getCleanRedirectTarget(redirectPath) {
  if (redirectPath) return String(redirectPath);
  if (typeof window === 'undefined') return '/';
  const params = new URLSearchParams(window.location.search);
  params.delete('code');
  params.delete('state');
  params.delete('error');
  params.delete('error_description');
  const qs = params.toString();
  return `${window.location.pathname}${qs ? `?${qs}` : ''}`;
}

export async function buildPlatformOAuthLoginUrl({
  redirectPath = '',
  returnHash = null,
  reopenDrawer = true
} = {}) {
  const state = generateOAuthState();
  const verifier = generateCodeVerifier();
  const challenge = await computeCodeChallengeS256(verifier);

  const safeHash = sanitizeReturnHash(
    returnHash !== null ? returnHash : (typeof window !== 'undefined' ? window.location.hash : '')
  );

  safeSessionSet(SSO_STATE_KEY, state);
  safeSessionSet(SSO_VERIFIER_KEY, verifier);
  if (safeHash) safeSessionSet(SSO_RETURN_HASH_KEY, safeHash);
  else safeSessionRemove(SSO_RETURN_HASH_KEY);
  safeSessionSet(SSO_RETURN_OPEN_KEY, reopenDrawer ? '1' : '0');

  const redirect = getCleanRedirectTarget(redirectPath);
  const url =
    `${OAUTH_LOGIN_PATH}?redirect=${encodeURIComponent(redirect)}` +
    `&state=${encodeURIComponent(state)}` +
    `&code_challenge=${encodeURIComponent(challenge)}` +
    `&code_challenge_method=S256` +
    `&scope=profile%20ai`;

  return { url, state, challenge, redirect, returnHash: safeHash };
}

export async function startPlatformOAuthLogin(options = {}) {
  const built = await buildPlatformOAuthLoginUrl(options);
  if (typeof window !== 'undefined') {
    window.location.assign(built.url);
  }
  return built;
}

function stripOAuthParamsFromUrl(restoreHash = '') {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('code');
    url.searchParams.delete('state');
    url.searchParams.delete('error');
    url.searchParams.delete('error_description');
    const safeHash = sanitizeReturnHash(restoreHash) || sanitizeReturnHash(url.hash);
    const clean = `${url.pathname}${url.search}${safeHash}`;
    window.history.replaceState(null, '', clean);
  } catch { /* ignore */ }
}

export async function handlePlatformOAuthCallback() {
  if (typeof window === 'undefined') return { handled: false };
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const returnedState = params.get('state');
  const oauthError = params.get('error');
  const oauthErrorDesc = params.get('error_description');

  if (!code && !oauthError) {
    return { handled: false };
  }

  const savedState = safeSessionGet(SSO_STATE_KEY);
  const codeVerifier = safeSessionGet(SSO_VERIFIER_KEY);
  const returnHash = sanitizeReturnHash(safeSessionGet(SSO_RETURN_HASH_KEY));
  const reopenDrawer = safeSessionGet(SSO_RETURN_OPEN_KEY) !== '0';

  // 一次性消费 state、verifier 与临时路由状态，防重放
  safeSessionRemove(SSO_STATE_KEY);
  safeSessionRemove(SSO_VERIFIER_KEY);
  safeSessionRemove(SSO_RETURN_HASH_KEY);
  safeSessionRemove(SSO_RETURN_OPEN_KEY);

  if (oauthError) {
    stripOAuthParamsFromUrl(returnHash);
    return {
      handled: true,
      ok: false,
      error: oauthErrorDesc || `授权未完成（${oauthError}），您可随时重新点击一键授权。`,
      returnHash,
      reopenDrawer
    };
  }

  if (!returnedState || !savedState || returnedState !== savedState || !codeVerifier) {
    stripOAuthParamsFromUrl(returnHash);
    return {
      handled: true,
      ok: false,
      error: '从简账号授权状态校验失败（state 不匹配或会话已过期），请重新点击一键授权。',
      returnHash,
      reopenDrawer
    };
  }

  try {
    const res = await fetch(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        code,
        code_verifier: codeVerifier
      })
    });
    const data = await res.json().catch(() => ({}));
    stripOAuthParamsFromUrl(returnHash);

    const token = String(data?.token || data?.access_token || '').trim();
    const user = data?.user || data?.profile || null;

    if (!res.ok || !token) {
      return {
        handled: true,
        ok: false,
        error: data?.error_description || data?.error || data?.message || `授权换票失败（HTTP ${res.status}）`,
        returnHash,
        reopenDrawer
      };
    }

    savePlatformVisitorSession({ token, user });
    return {
      handled: true,
      ok: true,
      token,
      user,
      displayName: formatVisitorDisplayName(user),
      returnHash,
      reopenDrawer
    };
  } catch (err) {
    stripOAuthParamsFromUrl(returnHash);
    return {
      handled: true,
      ok: false,
      error: `授权换票网络异常（${err?.message || 'network_error'}），请稍后重试。`,
      returnHash,
      reopenDrawer
    };
  }
}

/* ==================== 统一状态查询（纯原生 OAuth） ==================== */
export function getAiStatus() {
  const visitorToken = getPlatformVisitorToken();
  const visitorUser = getPlatformVisitorUser();
  const ssoConnected = Boolean(visitorToken);
  const prefs = loadAiModelPrefs();

  return {
    mode: ssoConnected ? 'sso' : 'none',
    ready: ssoConnected,
    ssoConnected,
    userDisplayName: ssoConnected ? formatVisitorDisplayName(visitorUser) : '',
    rememberSso: getPlatformSsoRemember(),
    selectedModel: prefs.model
  };
}

/* ==================== 多协议 Usage & 正文/思考链解析（V2.12） ==================== */
function isLengthTruncated(finishReason) {
  return /length|max_tokens|max_output_tokens/i.test(String(finishReason || '').trim());
}

function extractContentBlocks(blocks) {
  let text = '';
  let reasoning = '';
  if (!Array.isArray(blocks)) return { text, reasoning };
  for (const b of blocks) {
    if (typeof b === 'string') {
      text += b;
      continue;
    }
    if (!b || typeof b !== 'object') continue;
    const bType = String(b.type || '').toLowerCase();
    if (bType === 'thinking' || bType === 'reasoning' || bType === 'reasoning_content' || b.thought === true) {
      if (typeof b.thinking === 'string') reasoning += b.thinking;
      else if (typeof b.reasoning === 'string') reasoning += b.reasoning;
      else if (typeof b.reasoning_content === 'string') reasoning += b.reasoning_content;
      else if (typeof b.text === 'string') reasoning += b.text;
      else if (Array.isArray(b.summary)) {
        for (const s of b.summary) {
          if (typeof s === 'string') reasoning += s;
          else if (typeof s?.text === 'string') reasoning += s.text;
        }
      }
    } else if (bType === 'refusal') {
      if (typeof b.refusal === 'string') text += b.refusal;
      else if (typeof b.text === 'string') text += b.text;
    } else if (bType === 'text' || bType === 'output_text' || bType === 'input_text' || !bType) {
      if (typeof b.text === 'string') text += b.text;
      else if (b.text && typeof b.text.value === 'string') text += b.text.value;
      else if (typeof b.content === 'string') text += b.content;
    } else if (typeof b.text === 'string') {
      text += b.text;
    }
  }
  return { text, reasoning };
}

function extractGeminiParts(parts) {
  let text = '';
  let reasoning = '';
  if (!Array.isArray(parts)) return { text, reasoning };
  for (const part of parts) {
    if (typeof part === 'string') {
      text += part;
      continue;
    }
    if (!part || typeof part !== 'object') continue;
    if (typeof part.text === 'string' && part.text.length > 0) {
      if (part.thought === true) reasoning += part.text;
      else text += part.text;
    } else if (typeof part.thought === 'string' && part.thought.length > 0) {
      reasoning += part.thought;
    }
  }
  return { text, reasoning };
}

function extractReasoningValue(val) {
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    if (typeof val.text === 'string') return val.text;
    if (typeof val.thinking === 'string') return val.thinking;
    if (typeof val.summary === 'string') return val.summary;
    if (typeof val.content === 'string') return val.content;
  }
  return '';
}

function extractReasoningDetails(details) {
  if (!details) return '';
  if (typeof details === 'string') return details;
  if (Array.isArray(details)) {
    let out = '';
    for (const item of details) {
      if (typeof item === 'string') {
        out += item;
      } else if (item && typeof item === 'object') {
        if (typeof item.text === 'string') out += item.text;
        else if (typeof item.summary === 'string') out += item.summary;
        else if (Array.isArray(item.summary)) {
          for (const s of item.summary) {
            if (typeof s === 'string') out += s;
            else if (typeof s?.text === 'string') out += s.text;
          }
        } else if (typeof item.thinking === 'string') out += item.thinking;
        else if (typeof item.content === 'string') out += item.content;
      }
    }
    return out;
  }
  return extractReasoningValue(details);
}

function extractErrorText(obj) {
  if (!obj || typeof obj !== 'object') return '';
  const errObj = obj.error ?? obj.response?.error ?? obj.data?.error;
  if (!errObj) {
    if (obj.type === 'error' || obj.type === 'response.failed') {
      return String(obj.message || obj.response?.status_details?.message || '上游模型服务返回错误');
    }
    return '';
  }
  if (typeof errObj === 'string') return errObj.trim();
  if (typeof errObj === 'object') {
    return String(errObj.message || errObj.msg || errObj.detail || errObj.type || errObj.code || JSON.stringify(errObj)).trim();
  }
  return String(errObj).trim();
}

function extractUsageFromObject(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const candidates = [
    obj.usage,
    obj.message?.usage,
    obj.response?.usage,
    obj.usageMetadata,
    obj.response?.usageMetadata,
    obj.data?.usage,
    obj.data?.usageMetadata
  ].filter(u => u && typeof u === 'object');

  if (candidates.length === 0) return null;

  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let reasoningTokens = 0;
  let cachedTokens = 0;
  let foundAny = false;

  for (const u of candidates) {
    const p =
      u.prompt_tokens ??
      u.input_tokens ??
      u.promptTokenCount;
    const c =
      u.completion_tokens ??
      u.output_tokens ??
      u.candidatesTokenCount;
    const t =
      u.total_tokens ??
      u.totalTokenCount;
    const r =
      u.completion_tokens_details?.reasoning_tokens ??
      u.output_tokens_details?.reasoning_tokens ??
      u.reasoning_tokens ??
      u.thoughtsTokenCount;
    const cache =
      u.prompt_tokens_details?.cached_tokens ??
      u.input_tokens_details?.cached_tokens ??
      u.cache_read_input_tokens ??
      u.cached_tokens ??
      u.cachedContentTokenCount;

    if (Number.isFinite(Number(p)) && Number(p) >= 0) {
      promptTokens = Math.max(promptTokens, Math.round(Number(p)));
      foundAny = true;
    }
    if (Number.isFinite(Number(c)) && Number(c) >= 0) {
      completionTokens = Math.max(completionTokens, Math.round(Number(c)));
      foundAny = true;
    }
    if (Number.isFinite(Number(t)) && Number(t) >= 0) {
      totalTokens = Math.max(totalTokens, Math.round(Number(t)));
      foundAny = true;
    }
    if (Number.isFinite(Number(r)) && Number(r) >= 0) {
      reasoningTokens = Math.max(reasoningTokens, Math.round(Number(r)));
      foundAny = true;
    }
    if (Number.isFinite(Number(cache)) && Number(cache) >= 0) {
      cachedTokens = Math.max(cachedTokens, Math.round(Number(cache)));
      foundAny = true;
    }
  }

  if (!foundAny) return null;
  return { promptTokens, completionTokens, totalTokens, reasoningTokens, cachedTokens };
}

function extractUsageFromHeaders(headers) {
  if (!headers || typeof headers.get !== 'function') return null;
  const readNum = (...names) => {
    for (const name of names) {
      const raw = headers.get(name);
      if (raw !== null && raw !== undefined && String(raw).trim() !== '') {
        const n = Number(raw);
        if (Number.isFinite(n) && n >= 0) return Math.round(n);
      }
    }
    return null;
  };
  const p = readNum('x-usage-prompt-tokens', 'x-usage-input-tokens');
  const c = readNum('x-usage-completion-tokens', 'x-usage-output-tokens');
  const t = readNum('x-usage-total-tokens');
  const r = readNum('x-usage-reasoning-tokens');
  const cache = readNum('x-usage-cached-tokens');
  if (p === null && c === null && t === null && r === null && cache === null) return null;
  return {
    promptTokens: p || 0,
    completionTokens: c || 0,
    totalTokens: t || 0,
    reasoningTokens: r || 0,
    cachedTokens: cache || 0
  };
}

function mergeUsageAccumulator(target, incoming) {
  if (!incoming) return target;
  if (!target) {
    return {
      promptTokens: incoming.promptTokens || 0,
      completionTokens: incoming.completionTokens || 0,
      totalTokens: incoming.totalTokens || 0,
      reasoningTokens: incoming.reasoningTokens || 0,
      cachedTokens: incoming.cachedTokens || 0
    };
  }
  return {
    promptTokens: Math.max(target.promptTokens, incoming.promptTokens || 0),
    completionTokens: Math.max(target.completionTokens, incoming.completionTokens || 0),
    totalTokens: Math.max(target.totalTokens, incoming.totalTokens || 0),
    reasoningTokens: Math.max(target.reasoningTokens, incoming.reasoningTokens || 0),
    cachedTokens: Math.max(target.cachedTokens, incoming.cachedTokens || 0)
  };
}

function extractModelFromObject(obj) {
  if (!obj || typeof obj !== 'object') return '';
  const cand =
    obj.model ||
    obj.message?.model ||
    obj.response?.model ||
    obj.modelVersion ||
    obj.data?.model ||
    '';
  return typeof cand === 'string' ? cand.trim() : '';
}

function extractFinishReasonFromObject(obj) {
  if (!obj || typeof obj !== 'object') return '';
  const cand =
    obj.choices?.[0]?.finish_reason ||
    obj.delta?.stop_reason ||
    obj.stop_reason ||
    obj.response?.incomplete_details?.reason ||
    (obj.type === 'response.completed' ? obj.response?.status : '') ||
    obj.candidates?.[0]?.finishReason ||
    obj.data?.choices?.[0]?.finish_reason ||
    '';
  return typeof cand === 'string' ? cand.trim() : '';
}

function extractResponsesOutput(respObj) {
  let text = '';
  let reasoning = '';
  if (!respObj || typeof respObj !== 'object') return { text, reasoning };
  const hasTopLevelOutputText = typeof respObj.output_text === 'string' && respObj.output_text.length > 0;
  if (hasTopLevelOutputText) {
    text = respObj.output_text;
  }
  if (Array.isArray(respObj.output)) {
    for (const item of respObj.output) {
      if (!item || typeof item !== 'object') continue;
      if (item.type === 'reasoning') {
        if (Array.isArray(item.summary)) {
          for (const s of item.summary) {
            if (typeof s === 'string') reasoning += s;
            else if (typeof s?.text === 'string') reasoning += s.text;
          }
        }
        if (Array.isArray(item.content)) {
          const blk = extractContentBlocks(item.content);
          reasoning += blk.reasoning || blk.text;
        }
      } else if (Array.isArray(item.content)) {
        const blk = extractContentBlocks(item.content);
        if (!hasTopLevelOutputText && blk.text) text += blk.text;
        if (blk.reasoning) reasoning += blk.reasoning;
      } else if (typeof item.text === 'string' && !hasTopLevelOutputText) {
        text += item.text;
      }
    }
  }
  return { text, reasoning };
}

function extractProtocolFrame(parsed, { isStreaming = true, depth = 0 } = {}) {
  const empty = {
    textDelta: '',
    reasoningDelta: '',
    fallbackText: '',
    fallbackReasoning: '',
    model: '',
    finishReason: '',
    usage: null,
    error: ''
  };
  if (!parsed || typeof parsed !== 'object') return empty;

  const result = {
    textDelta: '',
    reasoningDelta: '',
    fallbackText: '',
    fallbackReasoning: '',
    model: extractModelFromObject(parsed),
    finishReason: extractFinishReasonFromObject(parsed),
    usage: extractUsageFromObject(parsed),
    error: extractErrorText(parsed)
  };
  if (result.error) return result;

  let matchedStructured = false;

  // 1) OpenAI Chat Completions & Legacy Completions（兼容 reasoning_details / thought / parts / refusal）
  const choice = parsed.choices?.[0];
  if (choice && typeof choice === 'object') {
    matchedStructured = true;
    const d = choice.delta;
    if (d && typeof d === 'object') {
      // 思考链与正文彻底分离：绝不被 content: "" 遮蔽
      const rPart =
        extractReasoningValue(d.reasoning_content) ||
        extractReasoningValue(d.reasoning) ||
        extractReasoningValue(d.thinking) ||
        extractReasoningValue(d.thought) ||
        extractReasoningDetails(d.reasoning_details);
      if (rPart) result.reasoningDelta += rPart;

      let dText = '';
      let dReason = '';
      if (typeof d.content === 'string' && d.content.length > 0) {
        dText = d.content;
      } else if (Array.isArray(d.content)) {
        const blk = extractContentBlocks(d.content);
        dText = blk.text;
        dReason = blk.reasoning;
      }
      if (Array.isArray(d.parts)) {
        const p = extractGeminiParts(d.parts);
        if (!dText && p.text) dText = p.text;
        if (!rPart && !dReason && p.reasoning) dReason = p.reasoning;
      }
      if (!dText && typeof d.refusal === 'string' && d.refusal.length > 0) {
        dText = d.refusal;
      }
      if (dText) result.textDelta += dText;
      if (dReason) result.reasoningDelta += dReason;
    }

    const msg = choice.message;
    if (msg && typeof msg === 'object') {
      const rMsg =
        extractReasoningValue(msg.reasoning_content) ||
        extractReasoningValue(msg.reasoning) ||
        extractReasoningValue(msg.thinking) ||
        extractReasoningValue(msg.thought) ||
        extractReasoningDetails(msg.reasoning_details);
      if (rMsg) {
        if (isStreaming) result.fallbackReasoning += rMsg;
        else result.reasoningDelta += rMsg;
      }
      let mText = '';
      let mReason = '';
      if (typeof msg.content === 'string' && msg.content.length > 0) {
        mText = msg.content;
      } else if (Array.isArray(msg.content)) {
        const blk = extractContentBlocks(msg.content);
        mText = blk.text;
        mReason = blk.reasoning;
      }
      if (Array.isArray(msg.parts)) {
        const p = extractGeminiParts(msg.parts);
        if (!mText && p.text) mText = p.text;
        if (!rMsg && !mReason && p.reasoning) mReason = p.reasoning;
      }
      if (!mText && typeof msg.refusal === 'string' && msg.refusal.length > 0) {
        mText = msg.refusal;
      }
      if (mText) {
        if (isStreaming) result.fallbackText += mText;
        else result.textDelta += mText;
      }
      if (mReason) {
        if (isStreaming) result.fallbackReasoning += mReason;
        else result.reasoningDelta += mReason;
      }
    }

    if (typeof choice.text === 'string' && choice.text.length > 0) {
      result.textDelta += choice.text;
    }
  }

  // 2) OpenAI Responses API (SSE & JSON)
  const pType = String(parsed.type || '');
  if (pType === 'response.output_text.delta' || pType === 'response.text.delta') {
    matchedStructured = true;
    if (typeof parsed.delta === 'string' && parsed.delta.length > 0) {
      result.textDelta += parsed.delta;
    } else if (typeof parsed.delta?.text === 'string' && parsed.delta.text.length > 0) {
      result.textDelta += parsed.delta.text;
    }
  } else if (
    pType === 'response.reasoning_summary_text.delta' ||
    pType === 'response.reasoning_text.delta' ||
    pType === 'response.reasoning.delta'
  ) {
    matchedStructured = true;
    if (typeof parsed.delta === 'string' && parsed.delta.length > 0) {
      result.reasoningDelta += parsed.delta;
    } else if (typeof parsed.delta?.text === 'string' && parsed.delta.text.length > 0) {
      result.reasoningDelta += parsed.delta.text;
    }
  } else if (pType === 'response.output_text.done') {
    matchedStructured = true;
    if (typeof parsed.text === 'string' && parsed.text.length > 0) {
      result.fallbackText += parsed.text;
    }
  } else if (
    pType === 'response.completed' ||
    pType === 'response.done' ||
    pType === 'response.incomplete' ||
    Array.isArray(parsed.output) ||
    typeof parsed.output_text === 'string'
  ) {
    matchedStructured = true;
    const out = extractResponsesOutput(parsed.response || parsed);
    if (out.text) {
      if (isStreaming) result.fallbackText += out.text;
      else result.textDelta += out.text;
    }
    if (out.reasoning) {
      if (isStreaming) result.fallbackReasoning += out.reasoning;
      else result.reasoningDelta += out.reasoning;
    }
  }

  // 3) Anthropic Messages (SSE & JSON)
  if (pType === 'content_block_start') {
    matchedStructured = true;
    const cb = parsed.content_block;
    if (cb && typeof cb === 'object') {
      if (cb.type === 'thinking' && typeof cb.thinking === 'string' && cb.thinking.length > 0) {
        result.reasoningDelta += cb.thinking;
      } else if (cb.type === 'text' && typeof cb.text === 'string' && cb.text.length > 0) {
        result.textDelta += cb.text;
      }
    }
  } else if (pType === 'content_block_delta') {
    matchedStructured = true;
    const d = parsed.delta;
    if (d && typeof d === 'object') {
      if (d.type === 'thinking_delta' && typeof d.thinking === 'string' && d.thinking.length > 0) {
        result.reasoningDelta += d.thinking;
      } else if (d.type === 'text_delta' && typeof d.text === 'string' && d.text.length > 0) {
        result.textDelta += d.text;
      } else if (typeof d.thinking === 'string' && d.thinking.length > 0) {
        result.reasoningDelta += d.thinking;
      } else if (typeof d.text === 'string' && d.text.length > 0) {
        result.textDelta += d.text;
      }
    }
  } else if (
    pType === 'message_start' ||
    pType === 'message_delta' ||
    pType === 'message_stop' ||
    pType === 'content_block_stop' ||
    pType === 'ping'
  ) {
    matchedStructured = true;
  }

  // 4) Gemini (SSE & JSON)
  const geminiParts = parsed.candidates?.[0]?.content?.parts;
  if (Array.isArray(geminiParts)) {
    matchedStructured = true;
    const p = extractGeminiParts(geminiParts);
    if (p.text) result.textDelta += p.text;
    if (p.reasoning) result.reasoningDelta += p.reasoning;
  }

  // 5) 通用字段 & Anthropic 非流式 content[] & 外层 data.* 包装
  if (!matchedStructured) {
    if (Array.isArray(parsed.content)) {
      const blk = extractContentBlocks(parsed.content);
      if (blk.text) {
        if (isStreaming) result.fallbackText += blk.text;
        else result.textDelta += blk.text;
      }
      if (blk.reasoning) {
        if (isStreaming) result.fallbackReasoning += blk.reasoning;
        else result.reasoningDelta += blk.reasoning;
      }
    } else if (typeof parsed.content === 'string' && parsed.content.length > 0) {
      if (isStreaming) result.fallbackText += parsed.content;
      else result.textDelta += parsed.content;
    } else if (typeof parsed.delta?.thinking === 'string' && parsed.delta.thinking.length > 0) {
      result.reasoningDelta += parsed.delta.thinking;
    } else if (typeof parsed.delta?.text === 'string' && parsed.delta.text.length > 0) {
      result.textDelta += parsed.delta.text;
    } else if (typeof parsed.text === 'string' && parsed.text.length > 0) {
      result.textDelta += parsed.text;
    } else if (typeof parsed.reply === 'string' && parsed.reply.length > 0) {
      if (isStreaming) result.fallbackText += parsed.reply;
      else result.textDelta += parsed.reply;
    } else if (depth < 2 && parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)) {
      const inner = extractProtocolFrame(parsed.data, { isStreaming, depth: depth + 1 });
      result.textDelta = inner.textDelta;
      result.reasoningDelta = inner.reasoningDelta;
      result.fallbackText = inner.fallbackText;
      result.fallbackReasoning = inner.fallbackReasoning;
      result.model = result.model || inner.model;
      result.finishReason = result.finishReason || inner.finishReason;
      result.usage = mergeUsageAccumulator(result.usage, inner.usage);
      result.error = result.error || inner.error;
    }
  }

  return result;
}

export async function consumeStreamingResponse(resp, onDelta, { onReasoning } = {}) {
  const ctype = String(resp.headers?.get?.('content-type') || '').toLowerCase();
  const headerUsage = extractUsageFromHeaders(resp.headers);

  let acc = '';
  let reasoningAcc = '';
  let fallbackText = '';
  let fallbackReasoning = '';
  let resolvedModel = '';
  let finishReason = '';
  let apiUsage = null;
  let streamError = '';
  let bytesReceived = 0;
  let sseEvents = 0;

  const emitText = (delta) => {
    if (!delta) return;
    acc += delta;
    if (typeof onDelta === 'function') onDelta(delta, acc);
  };

  const emitReasoning = (rDelta) => {
    if (!rDelta) return;
    reasoningAcc += rDelta;
    if (typeof onReasoning === 'function') onReasoning(rDelta, reasoningAcc);
  };

  const applyFrame = (parsed, { isStreaming }) => {
    const frame = extractProtocolFrame(parsed, { isStreaming });
    if (frame.model && !resolvedModel) resolvedModel = frame.model;
    if (frame.finishReason) finishReason = frame.finishReason;
    if (frame.usage) apiUsage = mergeUsageAccumulator(apiUsage, frame.usage);
    if (frame.error && !streamError) {
      streamError = frame.error;
      return;
    }
    if (frame.reasoningDelta) emitReasoning(frame.reasoningDelta);
    if (frame.textDelta) emitText(frame.textDelta);
    if (frame.fallbackText) fallbackText = frame.fallbackText;
    if (frame.fallbackReasoning) fallbackReasoning = frame.fallbackReasoning;
  };

  const parseJsonBodyText = (rawText) => {
    const trimmed = String(rawText || '').replace(/^\uFEFF/, '').trim();
    if (!trimmed) return;
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        for (const item of parsed) applyFrame(item, { isStreaming: false });
      } else {
        applyFrame(parsed, { isStreaming: false });
      }
      return;
    } catch { /* fallback to NDJSON below */ }

    const lines = trimmed.split(/\r?\n/);
    for (const line of lines) {
      const s = line.trim();
      if (!s || (!s.startsWith('{') && !s.startsWith('['))) continue;
      try {
        const parsed = JSON.parse(s);
        applyFrame(parsed, { isStreaming: true });
      } catch { /* ignore */ }
    }
  };

  // SSE 状态机：兼容标准空行分隔、多行 data: 拼接与无空行紧凑 SSE
  let currentEventType = '';
  let dataLines = [];

  const dispatchSseEvent = (eventType, payloadRaw) => {
    const payload = String(payloadRaw || '').trim();
    if (!payload) {
      if (eventType === 'error' && !streamError) {
        streamError = '流式接口返回 error 事件';
      }
      return;
    }
    sseEvents++;
    if (payload === '[DONE]') return;

    let parsed = null;
    try {
      parsed = JSON.parse(payload);
    } catch {
      if (eventType === 'error' && !streamError) {
        streamError = payload.slice(0, 300);
      }
      return;
    }

    if (eventType === 'error') {
      const errMsg = extractErrorText(parsed) || payload.slice(0, 300);
      if (errMsg && !streamError) streamError = errMsg;
      return;
    }

    applyFrame(parsed, { isStreaming: true });
  };

  const flushSseBuffer = () => {
    if (dataLines.length === 0 && !currentEventType) return;
    const ev = currentEventType;
    const joined = dataLines.join('\n');
    currentEventType = '';
    dataLines = [];
    dispatchSseEvent(ev, joined);
  };

  const tryParseJsonString = (s) => {
    const trimmed = s.trim();
    if (!trimmed) return false;
    if (trimmed === '[DONE]') return true;
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false;
    try {
      JSON.parse(trimmed);
      return true;
    } catch {
      return false;
    }
  };

  const processSseLine = (rawLine) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line === '') {
      flushSseBuffer();
      return;
    }
    if (line.startsWith(':')) {
      return;
    }
    if (line.startsWith('event:')) {
      if (dataLines.length > 0) flushSseBuffer();
      currentEventType = line.slice(6).trim();
      return;
    }
    if (line.startsWith('data:')) {
      let val = line.slice(5);
      if (val.startsWith(' ')) val = val.slice(1);
      if (dataLines.length > 0 && tryParseJsonString(dataLines.join('\n'))) {
        flushSseBuffer();
      }
      dataLines.push(val);
      if (tryParseJsonString(dataLines.join('\n'))) {
        flushSseBuffer();
      }
      return;
    }
    const trimmed = line.trim();
    if (trimmed.startsWith('{') && tryParseJsonString(trimmed)) {
      flushSseBuffer();
      dispatchSseEvent('', trimmed);
    }
  };

  const detectMode = (sample, isEof = false) => {
    const stripped = sample.replace(/^\uFEFF/, '').trimStart();
    if (!stripped) return isEof ? (ctype.includes('text/event-stream') ? 'sse' : 'json') : null;
    if (stripped.startsWith('{') || stripped.startsWith('[')) return 'json';
    if (/^(?:data:|event:|id:|retry:|:)/i.test(stripped)) return 'sse';
    if (isEof || stripped.length >= 8) {
      return ctype.includes('text/event-stream') ? 'sse' : 'json';
    }
    return null;
  };

  if (resp.body && typeof resp.body.getReader === 'function') {
    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let mode = null; // null | 'sse' | 'json'
    let sniffBuf = '';
    let sseBuf = '';
    let jsonBuf = '';

    const feedSseText = (chunk) => {
      sseBuf += chunk;
      const lines = sseBuf.split('\n');
      sseBuf = lines.pop() || '';
      for (const l of lines) processSseLine(l);
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          bytesReceived += value.byteLength || value.length || 0;
          const decoded = decoder.decode(value, { stream: true });
          if (mode === null) {
            sniffBuf += decoded;
            mode = detectMode(sniffBuf, false);
            if (mode === 'sse') {
              feedSseText(sniffBuf);
              sniffBuf = '';
            } else if (mode === 'json') {
              jsonBuf += sniffBuf;
              sniffBuf = '';
            }
          } else if (mode === 'sse') {
            feedSseText(decoded);
          } else {
            jsonBuf += decoded;
          }
        }
      }
      const flushed = decoder.decode();
      if (flushed) {
        if (mode === null) sniffBuf += flushed;
        else if (mode === 'sse') feedSseText(flushed);
        else jsonBuf += flushed;
      }

      if (mode === null) {
        mode = detectMode(sniffBuf, true);
        if (mode === 'sse') feedSseText(sniffBuf);
        else jsonBuf += sniffBuf;
        sniffBuf = '';
      }

      if (mode === 'sse') {
        if (sseBuf) {
          processSseLine(sseBuf);
          sseBuf = '';
        }
        flushSseBuffer();
      } else {
        parseJsonBodyText(jsonBuf);
      }
    } finally {
      try { reader.releaseLock(); } catch { /* ignore */ }
    }
  } else {
    const rawText = await resp.text().catch(() => '');
    bytesReceived = new TextEncoder().encode(rawText).byteLength;
    const mode = detectMode(rawText, true);
    if (mode === 'sse') {
      const lines = rawText.split('\n');
      for (const l of lines) processSseLine(l);
      flushSseBuffer();
    } else {
      parseJsonBodyText(rawText);
    }
  }

  // 若流式期间未收到增量 delta 但拿到了完整快照（如 Responses output_text.done / completed），兜底输出一次
  if (!acc && fallbackText) {
    emitText(fallbackText);
  }
  if (!reasoningAcc && fallbackReasoning) {
    emitReasoning(fallbackReasoning);
  }

  const finalApiUsage = headerUsage ? mergeUsageAccumulator(apiUsage, headerUsage) : apiUsage;

  return {
    text: acc,
    reasoning: reasoningAcc,
    model: resolvedModel,
    usage: finalApiUsage,
    finishReason,
    streamError,
    diagnostics: {
      status: Number(resp.status) || 0,
      contentType: ctype,
      finishReason: finishReason || '',
      bytesReceived,
      sseEvents,
      hasReasoning: Boolean(reasoningAcc.trim()),
      resolvedModel: resolvedModel || '',
      reasoningTokens: toSafeInt(finalApiUsage?.reasoningTokens)
    }
  };
}

function finalizeUsage({ apiUsage, messages, text, reasoning, startedAt }) {
  const elapsedMs = Math.max(0, Math.round(Date.now() - startedAt));
  const hasApiNumbers = Boolean(
    apiUsage &&
    (apiUsage.promptTokens > 0 || apiUsage.completionTokens > 0 || apiUsage.totalTokens > 0)
  );

  if (hasApiNumbers) {
    let promptTokens = toSafeInt(apiUsage.promptTokens);
    let completionTokens = toSafeInt(apiUsage.completionTokens);
    let totalTokens = toSafeInt(apiUsage.totalTokens);
    const reasoningTokens = toSafeInt(apiUsage.reasoningTokens);
    const cachedTokens = toSafeInt(apiUsage.cachedTokens);

    if (totalTokens <= 0) {
      totalTokens = promptTokens + completionTokens;
    } else if (promptTokens <= 0 && totalTokens > completionTokens) {
      promptTokens = totalTokens - completionTokens;
    } else if (completionTokens <= 0 && totalTokens > promptTokens) {
      completionTokens = totalTokens - promptTokens;
    }

    return {
      promptTokens,
      completionTokens,
      totalTokens,
      reasoningTokens,
      cachedTokens,
      source: 'api',
      elapsedMs
    };
  }

  const promptTokens = estimateMessagesTokens(messages);
  const textTokens = estimateTextTokens(text);
  const reasoningTokens = estimateTextTokens(reasoning);
  const completionTokens = textTokens + reasoningTokens;
  return {
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
    reasoningTokens,
    cachedTokens: 0,
    source: 'estimated',
    elapsedMs
  };
}

async function readErrorMessage(resp) {
  const text = await resp.text().catch(() => '');
  if (!text) return `HTTP ${resp.status}`;
  try {
    const j = JSON.parse(text);
    const msg = j?.error?.message || j?.error || j?.message;
    if (typeof msg === 'string' && msg.trim()) return msg.trim();
    if (msg && typeof msg === 'object') return JSON.stringify(msg).slice(0, 160);
    return `HTTP ${resp.status}`;
  } catch {
    return `HTTP ${resp.status}: ${text.slice(0, 160)}`;
  }
}

function isMaxCompletionTokensError(errMsg) {
  const s = String(errMsg || '');
  return (
    (/max_completion_tokens/i.test(s) && /max_tokens/i.test(s)) ||
    /use\s+['"`]?max_completion_tokens['"`]?/i.test(s) ||
    /max_tokens.*not\s+supported.*max_completion_tokens/i.test(s)
  );
}

function isLikelyModelRejectionError(errMsg) {
  const s = String(errMsg || '');
  if (/stream_options|max_tokens|max_completion_tokens/i.test(s)) return false;
  return /\bmodel\b.*(?:not\s+found|does\s+not\s+exist|unavailable|unsupported|invalid|unknown|not\s+allowed)|(?:invalid|unknown|unsupported)\s+model/i.test(s);
}

function buildSafeDiagnostics(baseDiag, { sentMaxTokens, resolvedModel, usage, attempts, hasReasoning }) {
  return {
    status: Number(baseDiag?.status) || 0,
    contentType: String(baseDiag?.contentType || ''),
    finishReason: String(baseDiag?.finishReason || ''),
    bytesReceived: Number(baseDiag?.bytesReceived) || 0,
    sseEvents: Number(baseDiag?.sseEvents) || 0,
    hasReasoning: Boolean(hasReasoning),
    sentMaxTokens: toSafeInt(sentMaxTokens),
    resolvedModel: String(resolvedModel || ''),
    reasoningTokens: toSafeInt(usage?.reasoningTokens),
    attempts: attempts.map(a => ({
      stream: Boolean(a.stream),
      maxTokens: toSafeInt(a.maxTokens),
      status: Number(a.status) || 0,
      finishReason: String(a.finishReason || ''),
      bytesReceived: Number(a.bytesReceived) || 0,
      textLen: Number(a.textLen) || 0,
      reasoningLen: Number(a.reasoningLen) || 0
    }))
  };
}

/* ==================== 从简原生 OAuth 同源直调通道（V2.12） ==================== */
async function executePlatformSsoChat({
  visitorToken,
  messages,
  requestedModel = '',
  allowAutoFallback = false,
  requestedMaxTokens = 0,
  temperature = 0.35,
  signal,
  onDelta,
  onReasoning,
  onStatus
}) {
  const startedAt = Date.now();
  const cleanRequestedModel = sanitizeModelId(requestedModel);
  let activeModel = cleanRequestedModel;
  let fellBackFrom = '';
  let reasoningNotified = false;
  let maxTokensField = 'max_tokens';
  let usedStreamOptions = true;

  // 自动默认模式下绝不省略 max_tokens：显式下发 DEFAULT_MAX_TOKENS (4096)，根治平台网关 1024 截断
  let sentMaxTokens = requestedMaxTokens > 0 ? Math.floor(requestedMaxTokens) : DEFAULT_MAX_TOKENS;
  const attempts = [];

  const wrappedOnReasoning = (rDelta, rAcc) => {
    if (!reasoningNotified && rDelta) {
      reasoningNotified = true;
      onStatus?.('模型思考中…');
    }
    if (typeof onReasoning === 'function') onReasoning(rDelta, rAcc);
  };

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream, application/json',
    Authorization: `Bearer ${visitorToken}`
  };

  const sendReq = ({ useModel, stream = true, includeStreamOptions = true, maxTok = sentMaxTokens }) => {
    const body = {
      messages,
      temperature,
      stream,
      [maxTokensField]: Math.floor(maxTok)
    };
    if (useModel) body.model = useModel;
    if (stream && includeStreamOptions) {
      body.stream_options = { include_usage: true };
    }
    return fetch(PLATFORM_AI_CHAT_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal
    });
  };

  // 发送并自动适配 stream_options 与 max_tokens/max_completion_tokens 400/422 参数兼容
  const sendWithParamCompat = async ({ useModel, stream, maxTok }) => {
    let lastErrMsg = '';
    let res = await sendReq({
      useModel,
      stream,
      includeStreamOptions: stream && usedStreamOptions,
      maxTok
    });

    for (let compatTry = 0; compatTry < 2; compatTry++) {
      if (res.status !== 400 && res.status !== 422) break;
      lastErrMsg = await readErrorMessage(res);

      let adjusted = false;
      if (maxTokensField === 'max_tokens' && isMaxCompletionTokensError(lastErrMsg)) {
        maxTokensField = 'max_completion_tokens';
        adjusted = true;
        if (stream && usedStreamOptions && /stream_options/i.test(lastErrMsg)) {
          usedStreamOptions = false;
        }
      } else if (stream && usedStreamOptions && !(useModel && isLikelyModelRejectionError(lastErrMsg))) {
        usedStreamOptions = false;
        adjusted = true;
      }

      if (!adjusted) break;
      lastErrMsg = '';
      res = await sendReq({
        useModel,
        stream,
        includeStreamOptions: stream && usedStreamOptions,
        maxTok
      });
    }

    return { res, lastErrMsg };
  };

  onStatus?.('正在连接模型…');

  let { res, lastErrMsg } = await sendWithParamCompat({
    useModel: activeModel,
    stream: true,
    maxTok: sentMaxTokens
  });

  // 严格成本控制：显式指定模型被拒（400/404/422）时，仅在 allowAutoFallback === true 时允许回落
  if (activeModel && (res.status === 400 || res.status === 404 || res.status === 422)) {
    if (allowAutoFallback !== true) {
      return {
        ok: false,
        modelRejected: true,
        rejectedModel: activeModel,
        status: res.status,
        error: `指定模型「${activeModel}」当前账号暂不可用或名称不匹配（HTTP ${res.status}）。为保护成本控制，已暂停自动切换；请更换模型，或点击下方按钮改用平台自动调度重试。`
      };
    }
    if (!lastErrMsg) {
      try { await res.body?.cancel?.(); } catch { /* ignore */ }
    }
    fellBackFrom = activeModel;
    activeModel = '';
    onStatus?.(`模型 ${fellBackFrom} 不可用，正在回落至平台自动调度…`);
    ({ res, lastErrMsg } = await sendWithParamCompat({
      useModel: '',
      stream: true,
      maxTok: sentMaxTokens
    }));
  }

  if (res.status === 401 || res.status === 403) {
    clearPlatformVisitorSession();
    return {
      ok: false,
      authExpired: true,
      status: res.status,
      error: '登录已过期或授权已失效，请点击下方「一键重新授权」继续免费问答。'
    };
  }

  if (res.status === 402 || res.status === 429) {
    const msg = lastErrMsg || await readErrorMessage(res);
    return {
      ok: false,
      quotaExceeded: true,
      status: res.status,
      error: `从简账号额度或频率受限（${msg}），可前往 claudeai.chat 查看余额或稍后重试。`
    };
  }

  if (!res.ok) {
    const msg = lastErrMsg || await readErrorMessage(res);
    return {
      ok: false,
      status: res.status,
      error: `从简平台模型暂未响应（${msg}）`
    };
  }

  const parsed = await consumeStreamingResponse(res, onDelta, { onReasoning: wrappedOnReasoning });
  attempts.push({
    stream: true,
    maxTokens: sentMaxTokens,
    status: Number(res.status) || 0,
    finishReason: parsed.finishReason || '',
    bytesReceived: parsed.diagnostics.bytesReceived,
    textLen: parsed.text.length,
    reasoningLen: parsed.reasoning.length
  });

  if (parsed.streamError) {
    const usage = finalizeUsage({
      apiUsage: parsed.usage,
      messages,
      text: parsed.text,
      reasoning: parsed.reasoning,
      startedAt
    });
    return {
      ok: false,
      status: res.status,
      sentMaxTokens,
      usage,
      error: `模型服务返回错误：${parsed.streamError}`,
      diagnostics: buildSafeDiagnostics(parsed.diagnostics, {
        sentMaxTokens,
        resolvedModel: parsed.model || activeModel,
        usage,
        attempts,
        hasReasoning: Boolean(parsed.reasoning.trim())
      })
    };
  }

  let recoveredFromEmptyStream = false;
  let boostedMaxTokens = 0;
  let finalText = parsed.text;
  let finalReasoning = parsed.reasoning;
  let resolvedModel = parsed.model;
  let finalApiUsage = parsed.usage;
  let finalDiagRaw = parsed.diagnostics;
  const firstTruncated = isLengthTruncated(parsed.finishReason);

  // 智能重试策略（最多 1 次重试，避免无谓双倍耗时）
  if (!finalText.trim() && !signal?.aborted) {
    // 情况 A2/A3：已命中 length 截断，且不满足「自动默认上限且 < 8192」时，尊重用户手动成本上限，绝不静默放大
    if (firstTruncated && !(requestedMaxTokens <= 0 && sentMaxTokens < RETRY_BOOST_MAX_TOKENS)) {
      const usage = finalizeUsage({
        apiUsage: finalApiUsage,
        messages,
        text: '',
        reasoning: finalReasoning,
        startedAt
      });
      const diag = buildSafeDiagnostics(finalDiagRaw, {
        sentMaxTokens,
        resolvedModel: resolvedModel || activeModel,
        usage,
        attempts,
        hasReasoning: Boolean(finalReasoning.trim())
      });
      const usedOutLabel = formatTokenCount(usage.completionTokens);
      const isManualSmallCap = requestedMaxTokens > 0 && requestedMaxTokens < RETRY_BOOST_MAX_TOKENS;
      const errMsg = isManualSmallCap
        ? `模型在手动输出上限（${sentMaxTokens} tok，已用输出 ${usedOutLabel} tok，finish_reason: ${parsed.finishReason}）处被截断，思考过程耗尽额度且未生成正文。为尊重您的成本上限，已暂停自动放大额度；可点击下方放宽至 ${RETRY_BOOST_MAX_TOKENS} tok 重试，或切换轻量快模型（如 DeepSeek V4.1 Flash / GPT-6-Luna）。`
        : `模型在当前输出上限（${sentMaxTokens} tok，已用输出 ${usedOutLabel} tok，finish_reason: ${parsed.finishReason}）处被截断，思考过程耗尽额度且未生成正文。建议切换轻量快模型（如 DeepSeek V4.1 Flash / GPT-6-Luna）或进一步放宽输出上限重试。`;

      return {
        ok: false,
        status: diag.status || 200,
        lengthTruncated: true,
        sentMaxTokens,
        reasoning: finalReasoning,
        usage,
        diagnostics: diag,
        error: errMsg
      };
    }

    // 情况 A1（自动默认上限 + length 截断 -> 同步提额至 8192 并切非流式）或 情况 B（非 length 空流 -> 保持有效上限切非流式）
    let retryMaxTokens = sentMaxTokens;
    let didBoost = false;
    if (firstTruncated && requestedMaxTokens <= 0 && sentMaxTokens < RETRY_BOOST_MAX_TOKENS) {
      retryMaxTokens = RETRY_BOOST_MAX_TOKENS;
      didBoost = true;
      onStatus?.(`思考耗尽默认上限（${sentMaxTokens} tok），正在自动放宽至 ${RETRY_BOOST_MAX_TOKENS} tok 并切换非流式重试…`);
    } else {
      onStatus?.('流式响应为空，正在自动切换非流式重试…');
    }

    sentMaxTokens = retryMaxTokens;
    const retryCall = await sendWithParamCompat({
      useModel: activeModel,
      stream: false,
      maxTok: retryMaxTokens
    });
    const retryRes = retryCall.res;

    if (retryRes.status === 401 || retryRes.status === 403) {
      clearPlatformVisitorSession();
      return {
        ok: false,
        authExpired: true,
        status: retryRes.status,
        error: '登录已过期或授权已失效，请点击下方「一键重新授权」继续免费问答。'
      };
    }

    if (retryRes.status === 402 || retryRes.status === 429) {
      const msg = retryCall.lastErrMsg || await readErrorMessage(retryRes);
      return {
        ok: false,
        quotaExceeded: true,
        status: retryRes.status,
        error: `从简账号额度或频率受限（${msg}），可前往 claudeai.chat 查看余额或稍后重试。`
      };
    }

    if (retryRes.ok) {
      const retryParsed = await consumeStreamingResponse(retryRes, onDelta, {
        onReasoning: finalReasoning ? undefined : wrappedOnReasoning
      });
      attempts.push({
        stream: false,
        maxTokens: retryMaxTokens,
        status: Number(retryRes.status) || 0,
        finishReason: retryParsed.finishReason || '',
        bytesReceived: retryParsed.diagnostics.bytesReceived,
        textLen: retryParsed.text.length,
        reasoningLen: retryParsed.reasoning.length
      });

      if (retryParsed.streamError) {
        const failedUsage = finalizeUsage({
          apiUsage: mergeUsageAccumulator(finalApiUsage, retryParsed.usage),
          messages,
          text: '',
          reasoning: retryParsed.reasoning || finalReasoning,
          startedAt
        });
        return {
          ok: false,
          status: retryRes.status,
          sentMaxTokens,
          usage: failedUsage,
          error: `模型服务返回错误：${retryParsed.streamError}`,
          diagnostics: buildSafeDiagnostics(retryParsed.diagnostics, {
            sentMaxTokens,
            resolvedModel: retryParsed.model || resolvedModel || activeModel,
            usage: failedUsage,
            attempts,
            hasReasoning: Boolean((retryParsed.reasoning || finalReasoning).trim())
          })
        };
      }

      finalText = retryParsed.text;
      finalReasoning = retryParsed.reasoning || finalReasoning;
      resolvedModel = retryParsed.model || resolvedModel;
      finalDiagRaw = retryParsed.diagnostics;

      if (finalText.trim()) {
        // 重试成功：如实返回本次成功 usage
        finalApiUsage = retryParsed.usage;
        recoveredFromEmptyStream = true;
        if (didBoost) boostedMaxTokens = retryMaxTokens;
      } else {
        // 重试失败：保留最终（或最大）真实 API usage
        finalApiUsage = mergeUsageAccumulator(finalApiUsage, retryParsed.usage);
      }
    } else {
      const msg = retryCall.lastErrMsg || await readErrorMessage(retryRes);
      attempts.push({
        stream: false,
        maxTokens: retryMaxTokens,
        status: Number(retryRes.status) || 0,
        finishReason: '',
        bytesReceived: 0,
        textLen: 0,
        reasoningLen: 0
      });
      const failedUsage = finalizeUsage({
        apiUsage: finalApiUsage,
        messages,
        text: '',
        reasoning: finalReasoning,
        startedAt
      });
      return {
        ok: false,
        status: retryRes.status,
        lengthTruncated: firstTruncated,
        sentMaxTokens,
        reasoning: finalReasoning,
        usage: failedUsage,
        diagnostics: buildSafeDiagnostics(finalDiagRaw, {
          sentMaxTokens,
          resolvedModel: resolvedModel || activeModel,
          usage: failedUsage,
          attempts,
          hasReasoning: Boolean(finalReasoning.trim())
        }),
        error: finalReasoning.trim()
          ? `流式仅返回思考过程且非流式重试失败（${msg}），请放宽输出上限或切换轻量模型后重试。`
          : `流式响应为空且非流式重试失败（${msg}），请稍后重试。`
      };
    }
  }

  // 情况 C：重试后（或 abort 后）依然空正文
  if (!finalText.trim()) {
    const usage = finalizeUsage({
      apiUsage: finalApiUsage,
      messages,
      text: '',
      reasoning: finalReasoning,
      startedAt
    });
    const finalTruncated = isLengthTruncated(finalDiagRaw?.finishReason) || firstTruncated;
    const diag = buildSafeDiagnostics(finalDiagRaw, {
      sentMaxTokens,
      resolvedModel: resolvedModel || activeModel,
      usage,
      attempts,
      hasReasoning: Boolean(finalReasoning.trim())
    });

    if (finalTruncated) {
      const reasonLabel = diag.finishReason || 'length';
      const usedOutLabel = formatTokenCount(usage.completionTokens);
      return {
        ok: false,
        status: diag.status || 200,
        lengthTruncated: true,
        sentMaxTokens,
        reasoning: finalReasoning,
        diagnostics: diag,
        usage,
        error: `模型思考耗尽输出上限（已放宽至 ${sentMaxTokens} tok，已用输出 ${usedOutLabel} tok，finish_reason: ${reasonLabel}）仍未生成正文，建议切换轻量快模型（如 deepseek-v4-flash / gpt-6-luna）或进一步放宽上限重试。`
      };
    }
    if (finalReasoning.trim()) {
      return {
        ok: false,
        status: diag.status || 200,
        lengthTruncated: false,
        sentMaxTokens,
        reasoning: finalReasoning,
        diagnostics: diag,
        usage,
        error: '模型输出了思考过程但未生成最终正文（可能因思考链耗尽输出上限），建议放宽输出上限或切换轻量模型（如 deepseek-v4-flash / gpt-6-luna）重试。'
      };
    }
    return {
      ok: false,
      status: diag.status || 200,
      lengthTruncated: false,
      sentMaxTokens,
      reasoning: '',
      diagnostics: diag,
      usage,
      error: '模型已响应（HTTP 200）但流式与非流式重试后均未返回正文，请切换模型或稍后重试。'
    };
  }

  if (resolvedModel) {
    recordRecentModel(resolvedModel);
  }

  const usage = finalizeUsage({
    apiUsage: finalApiUsage,
    messages,
    text: finalText,
    reasoning: finalReasoning,
    startedAt
  });

  const displayModel = resolvedModel || activeModel || '自动调度';
  return {
    ok: true,
    channel: 'platform_sso',
    model: displayModel,
    requestedModel: cleanRequestedModel,
    fellBackFrom,
    recoveredFromEmptyStream,
    boostedMaxTokens,
    text: finalText,
    reasoning: finalReasoning,
    usage
  };
}

export async function streamClarvyChat({
  systemPrompt = '',
  historyMessages = [],
  userMessage = '',
  model = undefined,
  allowAutoFallback = undefined,
  maxTokens = undefined,
  temperature = 0.35,
  signal,
  onDelta,
  onReasoning,
  onStatus
} = {}) {
  const visitorToken = getPlatformVisitorToken();
  const prefs = loadAiModelPrefs();

  if (!visitorToken) {
    return {
      ok: false,
      needsAuth: true,
      error: '请先点击上方「一键登录从简，立即免费问答」，即可免填 API Key 直接使用本人免费额度流式对话。'
    };
  }

  const resolvedAllowFallback =
    allowAutoFallback !== undefined ? Boolean(allowAutoFallback) : Boolean(prefs.allowAutoFallback);
  const resolvedMaxTokens =
    maxTokens !== undefined
      ? Math.max(0, Math.floor(Number(maxTokens) || 0))
      : prefs.maxTokens;

  const ssoModel =
    model !== undefined && model !== null
      ? sanitizeModelId(model)
      : prefs.model;

  const messages = [];
  if (systemPrompt) messages.push({ role: 'system', content: String(systemPrompt) });
  for (const m of historyMessages) {
    if (m && (m.role === 'user' || m.role === 'assistant') && m.content) {
      messages.push({ role: m.role, content: String(m.content) });
    }
  }
  messages.push({ role: 'user', content: String(userMessage) });

  try {
    return await executePlatformSsoChat({
      visitorToken,
      messages,
      requestedModel: ssoModel,
      allowAutoFallback: resolvedAllowFallback,
      requestedMaxTokens: resolvedMaxTokens,
      temperature,
      signal,
      onDelta,
      onReasoning,
      onStatus
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return {
      ok: false,
      networkError: true,
      error: `同源 AI 接口连接异常（${err?.message || 'network_error'}），请确认网络连通后重试。`
    };
  }
}
