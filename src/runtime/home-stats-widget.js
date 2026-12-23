/* Antigravity Atelier - Home Activity & Token Usage Dashboard (Zero Deps, Shadow DOM, React-Safe) */
(function (root) {
  'use strict';

  const G =
    root ||
    (typeof globalThis !== 'undefined'
      ? globalThis
      : typeof window !== 'undefined'
        ? window
        : null);
  if (!G || !G.document) return;

  // Never self-inject into Antigravity Enhanced's own Config Studio UI
  if (
    (typeof G.document.getElementById === 'function' && G.document.getElementById('atelier-app')) ||
    /\bconfig studio\b/i.test(String(G.document.title || ''))
  ) {
    return;
  }

  if (G.__AG_ATELIER_HOME_STATS__ && typeof G.__AG_ATELIER_HOME_STATS__.destroy === 'function') {
    G.__AG_ATELIER_HOME_STATS__.destroy();
  }

  const VERSION = '1.0.0';
  const HOST_ID = 'ag-atelier-home-stats-host';
  const COLLAPSE_STORAGE_KEY = 'ag_atelier_home_stats_collapsed_v1';
  const DEFAULT_STUDIO_URL = 'http://127.0.0.1:19420';
  const REFRESH_INTERVAL_MS = 60000;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const SUPPORTED_LANGUAGES = Object.freeze(['en', 'vi', 'zh', 'es', 'fr', 'hi']);

  const BRAND_COLORS = Object.freeze({
    gemini: '#4285F4',
    claude: '#D97757',
    openai: '#10A37F',
    deepseek: '#4D6BFE',
    qwen: '#6366F1',
    llama: '#0668E1',
    grok: '#94A3B8',
    mistral: '#F97316',
    other: '#8B9BB4',
  });

  const GREETING_PATTERNS = [
    /\bgood to see you\b/i,
    /\bwhat['’]s next\?/i,
    /\bwhat should we build today\b/i,
    /\bwelcome back\b/i,
    /\bwhere should we pick up\b/i,
    /\bhow can i help you today\b/i,
    /rất vui được gặp lại/i,
    /hôm nay chúng ta cùng xây dựng/i,
    /hôm nay tôi có thể giúp gì/i,
    /很高兴见到你/,
    /今天我们一起构建/,
    /qué bueno verte/i,
    /qué construimos hoy/i,
    /ravi de vous revoir/i,
    /que construisons-nous/i,
    /आपसे मिलकर अच्छा लगा/,
    /आज हम क्या बनाएँ/,
  ];

  const I18N = {
    en: {
      title: 'Activity & Usage',
      activeDays: 'Active Days',
      totalTokens: 'Total Tokens',
      conversations: 'Conversations',
      recent7d: 'Last 7 Days',
      streakPill: '{n}d streak',
      bestStreak: 'Best {n}d',
      noStreak: 'Start a streak',
      turnsSub: '{n} turns',
      todaySub: 'Today {n}',
      inOutSub: 'In {in} · Out {out}',
      cacheBadge: '{pct}% cache',
      heatmapTitle: 'Activity Heatmap',
      less: 'Less',
      more: 'More',
      noActivity: 'No activity',
      tokensWord: 'tokens',
      turnsWord: 'turns',
      chatsWord: 'chats',
      sourceExact: 'Exact',
      sourceHybrid: '~ Hybrid',
      sourceEstimated: '~ Est.',
      sourceExactTip: 'Measured directly from local transcript token counters',
      sourceHybridTip: 'Combines exact token counters with deterministic estimates',
      sourceEstimatedTip: 'Estimated deterministically from local conversation transcripts',
      refreshTip: 'Refresh usage stats',
      collapseTip: 'Minimize stats card',
      expandTip: 'Expand stats card',
      loading: 'Syncing activity…',
      offline: 'Stats studio offline',
      retry: 'Retry',
      empty: 'No local activity recorded yet',
      pillDays: '{n}d',
      topModelsLabel: 'Top models',
      userTotalTip: '{user} user · {total} total · {turns} turns',
      tokenBreakdownTip: 'Input {in} · Output {out} · Cache {cache} ({pct}% hit) · Today {today}',
      weekdays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      months: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    },
    vi: {
      title: 'Hoạt động & Token',
      activeDays: 'Ngày hoạt động',
      totalTokens: 'Tổng Token',
      conversations: 'Hội thoại',
      recent7d: '7 ngày qua',
      streakPill: 'Chuỗi {n} ngày',
      bestStreak: 'Kỷ lục {n} ngày',
      noStreak: 'Bắt đầu chuỗi',
      turnsSub: '{n} lượt hỏi',
      todaySub: 'Hôm nay {n}',
      inOutSub: 'Vào {in} · Ra {out}',
      cacheBadge: '{pct}% cache',
      heatmapTitle: 'Biểu đồ hoạt động',
      less: 'Ít',
      more: 'Nhiều',
      noActivity: 'Chưa có hoạt động',
      tokensWord: 'token',
      turnsWord: 'lượt',
      chatsWord: 'hội thoại',
      sourceExact: 'Chính xác',
      sourceHybrid: '~ Kết hợp',
      sourceEstimated: '~ Ước lượng',
      sourceExactTip: 'Đo trực tiếp từ bộ đếm token trong nhật ký cục bộ',
      sourceHybridTip: 'Kết hợp số token chính xác và ước lượng tất định',
      sourceEstimatedTip: 'Ước lượng tất định từ lịch sử hội thoại cục bộ',
      refreshTip: 'Làm mới thống kê',
      collapseTip: 'Thu gọn bảng thống kê',
      expandTip: 'Mở rộng bảng thống kê',
      loading: 'Đang đồng bộ hoạt động…',
      offline: 'Chưa kết nối Studio thống kê',
      retry: 'Thử lại',
      empty: 'Chưa ghi nhận hoạt động cục bộ',
      pillDays: '{n} ngày',
      topModelsLabel: 'Model dùng nhiều',
      userTotalTip: '{user} người dùng · {total} tổng · {turns} lượt',
      tokenBreakdownTip: 'Đầu vào {in} · Đầu ra {out} · Cache {cache} ({pct}% trúng) · Hôm nay {today}',
      weekdays: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'],
      months: ['Th1', 'Th2', 'Th3', 'Th4', 'Th5', 'Th6', 'Th7', 'Th8', 'Th9', 'Th10', 'Th11', 'Th12'],
    },
    zh: {
      title: '活动与 Token 用量',
      activeDays: '活跃天数',
      totalTokens: '总 Token',
      conversations: '对话数',
      recent7d: '近 7 天',
      streakPill: '连续 {n} 天',
      bestStreak: '最长 {n} 天',
      noStreak: '开启连续记录',
      turnsSub: '{n} 轮对话',
      todaySub: '今日 {n}',
      inOutSub: '入 {in} · 出 {out}',
      cacheBadge: '{pct}% 缓存',
      heatmapTitle: '活跃热力图',
      less: '少',
      more: '多',
      noActivity: '无活动',
      tokensWord: 'Token',
      turnsWord: '轮',
      chatsWord: '对话',
      sourceExact: '精确',
      sourceHybrid: '~ 混合',
      sourceEstimated: '~ 估算',
      sourceExactTip: '直接统计自本地对话日志中的精确 Token 计数',
      sourceHybridTip: '结合精确 Token 计数与确定性文本估算',
      sourceEstimatedTip: '基于本地对话记录进行确定性估算',
      refreshTip: '刷新使用统计',
      collapseTip: '收起统计卡片',
      expandTip: '展开统计卡片',
      loading: '正在同步活动数据…',
      offline: '统计服务未连接',
      retry: '重试',
      empty: '暂未检测到本地活动记录',
      pillDays: '{n}天',
      topModelsLabel: '常用模型',
      userTotalTip: '用户 {user} · 总计 {total} · {turns} 轮',
      tokenBreakdownTip: '输入 {in} · 输出 {out} · 缓存 {cache} ({pct}% 命中) · 今日 {today}',
      weekdays: ['日', '一', '二', '三', '四', '五', '六'],
      months: ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'],
    },
    es: {
      title: 'Actividad y Uso',
      activeDays: 'Días activos',
      totalTokens: 'Tokens totales',
      conversations: 'Conversaciones',
      recent7d: 'Últimos 7 días',
      streakPill: 'Racha {n}d',
      bestStreak: 'Mejor {n}d',
      noStreak: 'Inicia racha',
      turnsSub: '{n} turnos',
      todaySub: 'Hoy {n}',
      inOutSub: 'Ent {in} · Sal {out}',
      cacheBadge: '{pct}% caché',
      heatmapTitle: 'Mapa de actividad',
      less: 'Menos',
      more: 'Más',
      noActivity: 'Sin actividad',
      tokensWord: 'tokens',
      turnsWord: 'turnos',
      chatsWord: 'chats',
      sourceExact: 'Exacto',
      sourceHybrid: '~ Híbrido',
      sourceEstimated: '~ Est.',
      sourceExactTip: 'Medido directamente desde los contadores locales de tokens',
      sourceHybridTip: 'Combina contadores exactos con estimaciones deterministas',
      sourceEstimatedTip: 'Estimado de forma determinista desde registros locales',
      refreshTip: 'Actualizar estadísticas',
      collapseTip: 'Minimizar tarjeta',
      expandTip: 'Expandir tarjeta',
      loading: 'Sincronizando actividad…',
      offline: 'Estudio sin conexión',
      retry: 'Reintentar',
      empty: 'Aún no hay actividad local registrada',
      pillDays: '{n}d',
      topModelsLabel: 'Modelos principales',
      userTotalTip: '{user} usuario · {total} total · {turns} turnos',
      tokenBreakdownTip: 'Entrada {in} · Salida {out} · Caché {cache} ({pct}% acierto) · Hoy {today}',
      weekdays: ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'],
      months: ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'],
    },
    fr: {
      title: 'Activité et Usage',
      activeDays: 'Jours actifs',
      totalTokens: 'Jetons totaux',
      conversations: 'Conversations',
      recent7d: '7 derniers jours',
      streakPill: 'Série {n}j',
      bestStreak: 'Record {n}j',
      noStreak: 'Lancer une série',
      turnsSub: '{n} tours',
      todaySub: 'Auj. {n}',
      inOutSub: 'Ent {in} · Sor {out}',
      cacheBadge: '{pct}% cache',
      heatmapTitle: 'Calendrier d’activité',
      less: 'Moins',
      more: 'Plus',
      noActivity: 'Aucune activité',
      tokensWord: 'jetons',
      turnsWord: 'tours',
      chatsWord: 'chats',
      sourceExact: 'Exact',
      sourceHybrid: '~ Hybride',
      sourceEstimated: '~ Est.',
      sourceExactTip: 'Mesuré directement depuis les compteurs locaux de jetons',
      sourceHybridTip: 'Combine compteurs exacts et estimations déterministes',
      sourceEstimatedTip: 'Estimé de manière déterministe depuis les journaux locaux',
      refreshTip: 'Actualiser les statistiques',
      collapseTip: 'Réduire la carte',
      expandTip: 'Développer la carte',
      loading: 'Synchronisation de l’activité…',
      offline: 'Studio hors ligne',
      retry: 'Réessayer',
      empty: 'Aucune activité locale enregistrée',
      pillDays: '{n}j',
      topModelsLabel: 'Modèles principaux',
      userTotalTip: '{user} utilisateur · {total} total · {turns} tours',
      tokenBreakdownTip: 'Entrée {in} · Sortie {out} · Cache {cache} ({pct}% succès) · Auj. {today}',
      weekdays: ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'],
      months: ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'],
    },
    hi: {
      title: 'गतिविधि और उपयोग',
      activeDays: 'सक्रिय दिन',
      totalTokens: 'कुल टोकन',
      conversations: 'बातचीत',
      recent7d: 'पिछले 7 दिन',
      streakPill: '{n} दिन स्ट्रीक',
      bestStreak: 'सर्वश्रेष्ठ {n} दिन',
      noStreak: 'स्ट्रीक शुरू करें',
      turnsSub: '{n} चरण',
      todaySub: 'आज {n}',
      inOutSub: 'इन {in} · आउट {out}',
      cacheBadge: '{pct}% कैश',
      heatmapTitle: 'गतिविधि हीटमैप',
      less: 'कम',
      more: 'अधिक',
      noActivity: 'कोई गतिविधि नहीं',
      tokensWord: 'टोकन',
      turnsWord: 'चरण',
      chatsWord: 'चैट',
      sourceExact: 'सटीक',
      sourceHybrid: '~ हाइब्रिड',
      sourceEstimated: '~ अनुमानित',
      sourceExactTip: 'स्थानीय ट्रांसक्रिप्ट टोकन काउंटर से सीधे मापा गया',
      sourceHybridTip: 'सटीक काउंटर और निर्धारक अनुमान का संयोजन',
      sourceEstimatedTip: 'स्थानीय बातचीत लॉग से निर्धारक रूप से अनुमानित',
      refreshTip: 'आँकड़े ताज़ा करें',
      collapseTip: 'कार्ड छोटा करें',
      expandTip: 'कार्ड बड़ा करें',
      loading: 'गतिविधि सिंक हो रही है…',
      offline: 'स्टूडियो ऑफ़लाइन है',
      retry: 'पुनः प्रयास करें',
      empty: 'अभी तक कोई स्थानीय गतिविधि नहीं',
      pillDays: '{n} दिन',
      topModelsLabel: 'प्रमुख मॉडल',
      userTotalTip: '{user} उपयोगकर्ता · {total} कुल · {turns} चरण',
      tokenBreakdownTip: 'इनपुट {in} · आउटपुट {out} · कैश {cache} ({pct}% हिट) · आज {today}',
      weekdays: ['रवि', 'सोम', 'मंगल', 'बुध', 'गुरु', 'शुक्र', 'शनि'],
      months: ['जन', 'फ़र', 'मार्च', 'अप्रै', 'मई', 'जून', 'जुला', 'अग', 'सित', 'अक्टू', 'नवं', 'दिस'],
    },
  };

  function normalizeLanguage(lang) {
    const code = String(lang || 'en').trim().toLowerCase().slice(0, 2);
    return SUPPORTED_LANGUAGES.includes(code) ? code : 'en';
  }

  function normalizeAppearance(app) {
    const val = String(app || '').trim().toLowerCase();
    if (val === 'light' || val === 'dark') return val;
    const htmlAttr = G.document?.documentElement?.getAttribute?.('data-ag-atelier-host-theme');
    if (htmlAttr === 'light' || htmlAttr === 'dark') return htmlAttr;
    try {
      if (typeof G.matchMedia === 'function' && G.matchMedia('(prefers-color-scheme: light)').matches) {
        return 'light';
      }
    } catch {
      // Ignore matchMedia errors
    }
    return 'dark';
  }

  function normalizeHexColor(hex) {
    const str = String(hex || '').trim();
    if (/^#[0-9a-f]{6}$/i.test(str)) return str;
    if (/^#[0-9a-f]{3}$/i.test(str)) {
      return '#' + str[1] + str[1] + str[2] + str[2] + str[3] + str[3];
    }
    return '';
  }

  function resolveAccentHex(explicitHex, appearance) {
    const clean = normalizeHexColor(explicitHex);
    if (clean) return clean;
    try {
      if (typeof G.getComputedStyle === 'function' && G.document?.documentElement) {
        const cs = G.getComputedStyle(G.document.documentElement);
        for (const prop of ['--atelier-accent', '--m3-primary', '--primary']) {
          const val = normalizeHexColor(cs.getPropertyValue(prop));
          if (val) return val;
        }
      }
    } catch {
      // Ignore style read errors
    }
    return appearance === 'light' ? '#0B57D0' : '#A8C7FA';
  }

  function hexToRgbTriplet(hex) {
    const clean = normalizeHexColor(hex) || '#A8C7FA';
    return [
      Number.parseInt(clean.slice(1, 3), 16),
      Number.parseInt(clean.slice(3, 5), 16),
      Number.parseInt(clean.slice(5, 7), 16),
    ];
  }

  function sanitizeLoopbackStudioUrl(url) {
    const raw = String(url || '').trim().replace(/\/+$/, '');
    if (!raw) return DEFAULT_STUDIO_URL;
    try {
      const parsed = new URL(raw);
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]')
      ) {
        return parsed.origin;
      }
    } catch {
      // Fallback below
    }
    return DEFAULT_STUDIO_URL;
  }

  function formatCompactNumber(value) {
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0) return '0';
    if (num < 1000) return String(Math.round(num));
    const units = [
      { threshold: 1e12, suffix: 'T' },
      { threshold: 1e9, suffix: 'B' },
      { threshold: 1e6, suffix: 'M' },
      { threshold: 1e3, suffix: 'K' },
    ];
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (num >= u.threshold) {
        const scaled = num / u.threshold;
        if (scaled >= 999.5 && i > 0) {
          return `1${units[i - 1].suffix}`;
        }
        if (scaled >= 100) return `${Math.round(scaled)}${u.suffix}`;
        const rounded = Math.round(scaled * 10) / 10;
        if (rounded >= 1000 && i > 0) {
          return `1${units[i - 1].suffix}`;
        }
        return `${rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)}${u.suffix}`;
      }
    }
    return String(Math.round(num));
  }

  function formatTemplate(tpl, vars) {
    return String(tpl || '').replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) =>
      vars && vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : ''
    );
  }

  function parseYmdDate(ymd) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
    if (!m) return null;
    const year = Number(m[1]);
    const month = Number(m[2]) - 1;
    const day = Number(m[3]);
    const dt = new Date(year, month, day);
    if (Number.isNaN(dt.getTime())) return null;
    return { year, month, day, dayOfWeek: dt.getDay() };
  }

  function formatDisplayDate(ymd, dict, lang) {
    const parsed = parseYmdDate(ymd);
    if (!parsed) return String(ymd || '');
    const monthName = (dict.months && dict.months[parsed.month]) || String(parsed.month + 1);
    const weekday = (dict.weekdays && dict.weekdays[parsed.dayOfWeek]) || '';
    if (lang === 'zh') {
      return `${parsed.year}年${monthName}${parsed.day}日 (${weekday})`;
    }
    if (lang === 'vi') {
      return `${weekday}, ${parsed.day} ${monthName} ${parsed.year}`;
    }
    return `${weekday}, ${monthName} ${parsed.day}, ${parsed.year}`;
  }

  function prettifyModelName(modelName) {
    const raw = String(modelName || '').trim();
    if (!raw) return 'Model';
    return raw
      .replace(/[-_]+/g, ' ')
      .replace(/\bxhigh\b/i, 'XHigh')
      .replace(/\b(\w)/g, (c) => c.toUpperCase())
      .replace(/\bGpt\b/g, 'GPT')
      .replace(/\bAi\b/g, 'AI')
      .slice(0, 26);
  }

  function loadCollapsedPref() {
    try {
      return G.localStorage?.getItem(COLLAPSE_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  function saveCollapsedPref(collapsed) {
    try {
      G.localStorage?.setItem(COLLAPSE_STORAGE_KEY, collapsed ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
  }

  // Safe DOM creation helpers (strictly createElement / createElementNS / textContent only)
  function createEl(tag, attrs, text) {
    const node = G.document.createElement(tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        const v = attrs[k];
        if (v === undefined || v === null || v === false) continue;
        if (k === 'className') node.className = String(v);
        else if (k === 'style' && typeof v === 'object') {
          for (const sk of Object.keys(v)) {
            node.style[sk] = v[sk];
          }
        } else {
          node.setAttribute(k, v === true ? '' : String(v));
        }
      }
    }
    if (text !== undefined && text !== null) {
      node.textContent = String(text);
    }
    return node;
  }

  function clearChildren(node) {
    if (!node) return;
    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function createSvgIcon(paths, size = 14, viewBox = '0 0 24 24') {
    const doc = G.document;
    const svg =
      typeof doc.createElementNS === 'function'
        ? doc.createElementNS(SVG_NS, 'svg')
        : doc.createElement('svg');
    svg.setAttribute('viewBox', viewBox);
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.9');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < paths.length; i++) {
      const def = paths[i];
      const tag = def.tag || 'path';
      const child =
        typeof doc.createElementNS === 'function'
          ? doc.createElementNS(SVG_NS, tag)
          : doc.createElement(tag);
      for (const attr of Object.keys(def)) {
        if (attr === 'tag') continue;
        child.setAttribute(attr, String(def[attr]));
      }
      svg.appendChild(child);
    }
    return svg;
  }

  const ICONS = {
    spark: () =>
      createSvgIcon([
        { d: 'M12 3l1.9 5.3L19.2 10.2l-5.3 1.9L12 17.4l-1.9-5.3-5.3-1.9 5.3-1.9L12 3z', fill: 'currentColor', stroke: 'none' },
      ], 14),
    calendar: () =>
      createSvgIcon([
        { tag: 'rect', x: '3', y: '5', width: '18', height: '16', rx: '3' },
        { d: 'M16 3v4M8 3v4M3 10h18' },
      ], 13),
    tokens: () =>
      createSvgIcon([
        { d: 'M12 2L4 6.5v11L12 22l8-4.5v-11L12 2z' },
        { d: 'M12 22V11.5M20 6.5L12 11.5 4 6.5' },
      ], 13),
    chats: () =>
      createSvgIcon([
        { d: 'M21 12a8.5 8.5 0 0 1-12.5 7.5L3 21l1.5-5.5A8.5 8.5 0 1 1 21 12z' },
      ], 13),
    bolt: () =>
      createSvgIcon([
        { d: 'M13 2L4 14h7l-1 8 9-12h-7l1-8z' },
      ], 13),
    flame: () =>
      createSvgIcon([
        {
          d: 'M12 2.5c.8 2.8 4.8 4.8 4.8 9.2a4.8 4.8 0 1 1-9.6 0c0-1.9.8-3.5 1.8-4.7.2 1.4 1.1 2.2 2 2.2.4-2.4 0-4.7 1-6.7z',
          fill: 'currentColor',
          stroke: 'none',
        },
      ], 12),
    refresh: () =>
      createSvgIcon([
        { d: 'M21 12a9 9 0 1 1-2.64-6.36' },
        { d: 'M21 3v6h-6' },
      ], 13),
    chevronUp: () => createSvgIcon([{ d: 'M18 15l-6-6-6 6' }], 13),
    chevronDown: () => createSvgIcon([{ d: 'M6 9l6 6 6-6' }], 13),
  };

  // ---- Visibility & Empty-State Detection ----
  function isNodeHidden(node) {
    if (!node) return true;
    if (node.hidden) return true;
    const styleAttr = typeof node.getAttribute === 'function' ? node.getAttribute('style') || '' : '';
    if (/\bdisplay\s*:\s*none\b/i.test(styleAttr) || /\bvisibility\s*:\s*hidden\b/i.test(styleAttr)) {
      return true;
    }
    if (node.style && (node.style.display === 'none' || node.style.visibility === 'hidden')) {
      return true;
    }
    try {
      if (typeof G.getComputedStyle === 'function') {
        const cs = G.getComputedStyle(node);
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0')) {
          return true;
        }
      }
    } catch {
      // Ignore
    }
    return false;
  }

  function safeRect(node) {
    if (!node || typeof node.getBoundingClientRect !== 'function') {
      return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    }
    try {
      const r = node.getBoundingClientRect();
      return {
        left: Number(r.left) || 0,
        top: Number(r.top) || 0,
        right: Number(r.right) || 0,
        bottom: Number(r.bottom) || 0,
        width: Number(r.width) || 0,
        height: Number(r.height) || 0,
      };
    } catch {
      return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    }
  }

  function isOwnNode(node) {
    let cur = node;
    while (cur) {
      if (cur.id === HOST_ID) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  function safeQuery(selector, rootNode) {
    const scope = rootNode || G.document;
    if (!scope || typeof scope.querySelector !== 'function') return null;
    try {
      return scope.querySelector(selector);
    } catch {
      return null;
    }
  }

  function safeQueryAll(selector, rootNode) {
    const scope = rootNode || G.document;
    if (!scope || typeof scope.querySelectorAll !== 'function') return [];
    try {
      return Array.from(scope.querySelectorAll(selector));
    } catch {
      return [];
    }
  }

  function isConversationRoute() {
    const pathname = String(G.location?.pathname || '');
    if (/^\/c\/[^/]+/i.test(pathname)) return true;
    if (/^\/(?:feeds|sidecars|onboarding|settings|chatski-connect|customizations|plugins|automations)\b/i.test(pathname)) return true;
    return false;
  }

  function hasVisibleConversationTurns() {
    const selectors = [
      '[data-turn-index]',
      '[data-turn-content]',
      '[data-step-list]',
      '[aria-label="Conversation turns"]',
      '[data-quotable-pane-cascade-id]',
      '[data-message-id]',
      '[data-turn-id]',
    ];
    for (let i = 0; i < selectors.length; i++) {
      const nodes = safeQueryAll(selectors[i]);
      for (let j = 0; j < nodes.length; j++) {
        const n = nodes[j];
        if (!isOwnNode(n) && !isNodeHidden(n)) return true;
      }
    }
    return false;
  }

  function findGreetingElement(homeContainer) {
    const direct = safeQuery('[data-testid="home-greeting"]', homeContainer || G.document);
    if (direct && !isOwnNode(direct) && !isNodeHidden(direct)) return direct;

    const candidates = safeQueryAll('h1, h2, [class*="home-greeting"], [class*="welcome"]', homeContainer || G.document);
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (isOwnNode(el) || isNodeHidden(el)) continue;
      const text = String(el.textContent || '').trim();
      if (!text || text.length > 160) continue;
      for (let p = 0; p < GREETING_PATTERNS.length; p++) {
        if (GREETING_PATTERNS[p].test(text)) return el;
      }
    }
    return null;
  }

  function findComposerElement(homeContainer) {
    const scope = homeContainer || G.document;
    const selectors = [
      '#antigravity\\.agentSidePanelInputBox',
      '[data-agent-composer-root]',
      '.surface-composer',
      '.surface-composer-card',
      '[aria-label="Message input"]',
      '[role="combobox"][contenteditable="true"]',
      'textarea[placeholder]',
    ];
    for (let i = 0; i < selectors.length; i++) {
      const node = safeQuery(selectors[i], scope);
      if (node && !isOwnNode(node) && !isNodeHidden(node)) return node;
    }
    return null;
  }

  function detectHomeEmptyState() {
    if (isConversationRoute()) {
      return { active: false, homeEl: null, greetingEl: null, composerEl: null, envBarEl: null, tipsEl: null };
    }
    if (hasVisibleConversationTurns()) {
      return { active: false, homeEl: null, greetingEl: null, composerEl: null, envBarEl: null, tipsEl: null };
    }
    const homeEl = safeQuery('.agy-home');
    const visibleHome = homeEl && !isOwnNode(homeEl) && !isNodeHidden(homeEl) ? homeEl : null;
    const greetingEl = findGreetingElement(visibleHome || G.document);

    if (!visibleHome && !greetingEl) {
      return { active: false, homeEl: null, greetingEl: null, composerEl: null, envBarEl: null, tipsEl: null };
    }

    const composerEl = findComposerElement(visibleHome || G.document);
    const envBarEl = safeQuery('[data-ag-atelier-env-bar="1"]', visibleHome || G.document);
    const tipsEl = safeQuery('[aria-label="Announcements and tips"]', visibleHome || G.document);
    return {
      active: true,
      homeEl: visibleHome,
      greetingEl,
      composerEl,
      envBarEl: envBarEl && !isOwnNode(envBarEl) && !isNodeHidden(envBarEl) ? envBarEl : null,
      tipsEl: tipsEl && !isNodeHidden(tipsEl) ? tipsEl : null,
    };
  }

  // ---- Shadow DOM Styles ----
  function buildStylesheet() {
    return `
      :host {
        all: initial;
        position: fixed;
        z-index: 12;
        pointer-events: none;
        display: block;
        font-family: 'Google Sans', 'Google Sans Text', 'Google Sans Flex', system-ui, -apple-system, sans-serif;
        --hs-font-mono: 'Google Sans Code', ui-monospace, SFMono-Regular, Menlo, monospace;
        --hs-accent: #A8C7FA;
        --hs-accent-rgb: 168, 199, 250;
        --hs-surface: rgba(18, 21, 30, 0.72);
        --hs-surface-tile: rgba(255, 255, 255, 0.052);
        --hs-surface-tile-hover: rgba(255, 255, 255, 0.095);
        --hs-border: rgba(255, 255, 255, 0.13);
        --hs-border-subtle: rgba(255, 255, 255, 0.075);
        --hs-text: rgba(255, 255, 255, 0.96);
        --hs-muted: rgba(203, 213, 225, 0.74);
        --hs-faint: rgba(203, 213, 225, 0.48);
        --hs-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.13), 0 20px 48px -14px rgba(0, 0, 0, 0.56), 0 2px 8px rgba(0, 0, 0, 0.30);
        --hs-tip-bg: rgba(14, 17, 25, 0.94);
        --hs-tip-border: rgba(255, 255, 255, 0.16);
        --hs-lvl-0: rgba(255, 255, 255, 0.065);
        --hs-lvl-0-border: rgba(255, 255, 255, 0.06);
        --hs-lvl-1: rgba(var(--hs-accent-rgb), 0.24);
        --hs-lvl-2: rgba(var(--hs-accent-rgb), 0.46);
        --hs-lvl-3: rgba(var(--hs-accent-rgb), 0.72);
        --hs-lvl-4: rgba(var(--hs-accent-rgb), 0.98);
        --hs-ease: cubic-bezier(0.22, 1, 0.36, 1);
      }

      :host([data-m3-theme="light"]) {
        --hs-surface: rgba(248, 250, 255, 0.82);
        --hs-surface-tile: rgba(15, 23, 42, 0.044);
        --hs-surface-tile-hover: rgba(15, 23, 42, 0.082);
        --hs-border: rgba(15, 23, 42, 0.12);
        --hs-border-subtle: rgba(15, 23, 42, 0.075);
        --hs-text: #0F172A;
        --hs-muted: rgba(15, 23, 42, 0.64);
        --hs-faint: rgba(15, 23, 42, 0.44);
        --hs-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.88), 0 16px 38px -12px rgba(15, 23, 42, 0.16), 0 1px 4px rgba(15, 23, 42, 0.06);
        --hs-tip-bg: rgba(15, 23, 42, 0.94);
        --hs-tip-border: rgba(255, 255, 255, 0.14);
        --hs-lvl-0: rgba(15, 23, 42, 0.068);
        --hs-lvl-0-border: rgba(15, 23, 42, 0.075);
        --hs-lvl-1: rgba(var(--hs-accent-rgb), 0.22);
        --hs-lvl-2: rgba(var(--hs-accent-rgb), 0.45);
        --hs-lvl-3: rgba(var(--hs-accent-rgb), 0.72);
        --hs-lvl-4: rgba(var(--hs-accent-rgb), 0.96);
      }

      :host([data-visible="0"]) {
        display: none !important;
      }

      * { box-sizing: border-box; }

      @keyframes hs-enter {
        from { opacity: 0; transform: translateY(6px) scale(0.988); }
        to { opacity: 1; transform: translateY(0) scale(1); }
      }

      @keyframes hs-spin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }

      .shell {
        width: 100%;
        display: flex;
        justify-content: center;
        pointer-events: none;
        animation: hs-enter 260ms var(--hs-ease) both;
      }

      .card, .pill {
        pointer-events: auto;
        position: relative;
        color: var(--hs-text);
        background: var(--hs-surface);
        backdrop-filter: blur(26px) saturate(175%);
        -webkit-backdrop-filter: blur(26px) saturate(175%);
        border: 1px solid var(--hs-border);
        box-shadow: var(--hs-shadow);
        overflow: visible;
      }

      .card {
        width: 100%;
        border-radius: 20px;
        padding: 13px 15px 11px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }

      .card::before {
        content: '';
        position: absolute;
        inset: 0;
        border-radius: inherit;
        pointer-events: none;
        background: radial-gradient(
          70% 55% at 50% 0%,
          rgba(var(--hs-accent-rgb), 0.14) 0%,
          transparent 100%
        );
      }

      .card > * { position: relative; z-index: 1; }

      /* Header */
      .header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        min-height: 24px;
      }

      .title-wrap {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
      }

      .brand-dot {
        width: 22px;
        height: 22px;
        border-radius: 8px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--hs-accent);
        background: rgba(var(--hs-accent-rgb), 0.16);
        border: 1px solid rgba(var(--hs-accent-rgb), 0.24);
        flex-shrink: 0;
      }

      .title {
        font-size: 12.5px;
        font-weight: 600;
        letter-spacing: 0.01em;
        color: var(--hs-text);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .header-right {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        flex-shrink: 0;
      }

      .streak-badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 2px 8px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        color: var(--hs-accent);
        background: rgba(var(--hs-accent-rgb), 0.15);
        border: 1px solid rgba(var(--hs-accent-rgb), 0.26);
        white-space: nowrap;
      }

      .streak-badge.cold {
        color: var(--hs-muted);
        background: var(--hs-surface-tile);
        border-color: var(--hs-border-subtle);
      }

      .icon-btn {
        appearance: none;
        border: 1px solid transparent;
        background: var(--hs-surface-tile);
        color: var(--hs-muted);
        width: 24px;
        height: 24px;
        border-radius: 8px;
        padding: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: background-color 140ms var(--hs-ease), color 140ms var(--hs-ease), border-color 140ms var(--hs-ease), transform 140ms var(--hs-ease);
      }

      .icon-btn:hover {
        background: var(--hs-surface-tile-hover);
        color: var(--hs-text);
        border-color: var(--hs-border);
      }

      .icon-btn:active { transform: scale(0.92); }
      .icon-btn.spinning svg { animation: hs-spin 720ms linear infinite; }

      /* KPI Grid */
      .kpi-row {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 7px;
      }

      .kpi-tile {
        background: var(--hs-surface-tile);
        border: 1px solid var(--hs-border-subtle);
        border-radius: 13px;
        padding: 8px 10px 7px;
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
        transition: background-color 150ms var(--hs-ease), border-color 150ms var(--hs-ease), transform 150ms var(--hs-ease);
      }

      .kpi-tile:hover {
        background: var(--hs-surface-tile-hover);
        border-color: rgba(var(--hs-accent-rgb), 0.28);
        transform: translateY(-1px);
      }

      .kpi-head {
        display: flex;
        align-items: center;
        gap: 5px;
        color: var(--hs-muted);
        font-size: 10.5px;
        font-weight: 500;
        line-height: 1.2;
      }

      .kpi-icon {
        color: var(--hs-accent);
        display: inline-flex;
        align-items: center;
        flex-shrink: 0;
        opacity: 0.92;
      }

      .kpi-label {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .kpi-val {
        font-family: var(--hs-font-mono);
        font-size: 18px;
        font-weight: 650;
        line-height: 1.18;
        letter-spacing: -0.02em;
        font-variant-numeric: tabular-nums;
        color: var(--hs-text);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .kpi-sub {
        font-size: 10px;
        line-height: 1.2;
        color: var(--hs-faint);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      /* Heatmap */
      .heatmap-box {
        --hm-sq: 12px;
        --hm-gap: 4px;
        --hm-cols: 32;
        background: var(--hs-surface-tile);
        border: 1px solid var(--hs-border-subtle);
        border-radius: 14px;
        padding: 8px 11px 9px;
        display: flex;
        flex-direction: column;
        gap: 6px;
        position: relative;
      }

      .heatmap-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 10px;
        color: var(--hs-muted);
      }

      .heatmap-title {
        font-size: 10px;
        font-weight: 500;
        color: var(--hs-muted);
        white-space: nowrap;
      }

      .heatmap-scroll {
        overflow-x: auto;
        overflow-y: visible;
        scrollbar-width: none;
        display: flex;
        justify-content: center;
      }

      .heatmap-scroll::-webkit-scrollbar {
        display: none;
      }

      .heatmap-canvas {
        display: flex;
        flex-direction: column;
        gap: 5px;
        width: max-content;
      }

      .heatmap-months {
        display: grid;
        grid-template-columns: 24px repeat(var(--hm-cols), var(--hm-sq));
        column-gap: var(--hm-gap);
        align-items: center;
        width: max-content;
      }

      .month-cell {
        font-size: 9.5px;
        font-weight: 500;
        color: var(--hs-faint);
        white-space: nowrap;
        overflow: visible;
      }

      .legend {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        font-size: 9.5px;
        color: var(--hs-faint);
        flex-shrink: 0;
      }

      .legend-sq {
        width: 9px;
        height: 9px;
        border-radius: 2.5px;
      }

      .heatmap-body {
        display: grid;
        grid-template-columns: 24px max-content;
        column-gap: 4px;
        align-items: stretch;
        width: max-content;
      }

      .weekday-col {
        display: grid;
        grid-template-rows: repeat(7, var(--hm-sq));
        row-gap: var(--hm-gap);
        align-items: center;
      }

      .weekday-lbl {
        font-size: 9px;
        line-height: 1;
        color: var(--hs-faint);
        text-align: right;
        padding-right: 3px;
        user-select: none;
      }

      .heatmap-grid {
        display: grid;
        grid-template-columns: repeat(var(--hm-cols), var(--hm-sq));
        grid-template-rows: repeat(7, var(--hm-sq));
        grid-auto-flow: column;
        gap: var(--hm-gap);
        width: max-content;
      }

      .hm-cell {
        width: var(--hm-sq);
        height: var(--hm-sq);
        aspect-ratio: 1 / 1;
        border-radius: 3px;
        border: 1px solid transparent;
        background: var(--hs-lvl-0);
        border-color: var(--hs-lvl-0-border);
        cursor: pointer;
        outline: none;
        transition: transform 110ms var(--hs-ease), border-color 110ms var(--hs-ease), box-shadow 110ms var(--hs-ease);
      }

      .hm-cell[data-level="1"] { background: var(--hs-lvl-1); border-color: transparent; }
      .hm-cell[data-level="2"] { background: var(--hs-lvl-2); border-color: transparent; }
      .hm-cell[data-level="3"] { background: var(--hs-lvl-3); border-color: transparent; }
      .hm-cell[data-level="4"] {
        background: var(--hs-lvl-4);
        border-color: transparent;
        box-shadow: 0 0 6px rgba(var(--hs-accent-rgb), 0.34);
      }

      .hm-cell:hover,
      .hm-cell:focus-visible {
        transform: scale(1.24);
        border-color: var(--hs-text);
        z-index: 2;
      }

      .hm-tooltip {
        position: absolute;
        left: 0;
        top: 0;
        z-index: 10;
        pointer-events: none;
        padding: 5px 8px;
        border-radius: 8px;
        background: var(--hs-tip-bg);
        color: #F8FAFC;
        border: 1px solid var(--hs-tip-border);
        box-shadow: 0 8px 22px rgba(0, 0, 0, 0.38);
        font-size: 10.5px;
        line-height: 1.3;
        white-space: nowrap;
        opacity: 0;
        transform: translate(-50%, calc(-100% - 8px));
        transition: opacity 110ms ease;
      }

      .hm-tooltip.show { opacity: 1; }
      .hm-tip-date { font-weight: 600; color: #FFFFFF; }
      .hm-tip-meta { color: rgba(226, 232, 240, 0.84); font-family: var(--hs-font-mono); font-size: 10px; }

      /* Footer */
      .footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        min-height: 20px;
      }

      .model-chips {
        display: flex;
        align-items: center;
        gap: 5px;
        flex-wrap: nowrap;
        min-width: 0;
        overflow: hidden;
      }

      .model-chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 2px 7px;
        border-radius: 999px;
        font-size: 10px;
        color: var(--hs-muted);
        background: var(--hs-surface-tile);
        border: 1px solid var(--hs-border-subtle);
        white-space: nowrap;
        max-width: 195px;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .model-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        flex-shrink: 0;
      }

      .model-pct {
        font-family: var(--hs-font-mono);
        font-size: 9.5px;
        color: var(--hs-faint);
      }

      .footer-meta {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
        font-size: 10px;
        color: var(--hs-faint);
      }

      .meta-tag {
        padding: 1.5px 6px;
        border-radius: 999px;
        background: var(--hs-surface-tile);
        border: 1px solid var(--hs-border-subtle);
        font-size: 9.5px;
        color: var(--hs-muted);
        white-space: nowrap;
      }

      .status-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 8px 10px;
        border-radius: 12px;
        background: var(--hs-surface-tile);
        border: 1px solid var(--hs-border-subtle);
        font-size: 11px;
        color: var(--hs-muted);
      }

      .retry-btn {
        appearance: none;
        border: 1px solid rgba(var(--hs-accent-rgb), 0.35);
        background: rgba(var(--hs-accent-rgb), 0.14);
        color: var(--hs-accent);
        font-size: 10.5px;
        font-weight: 600;
        padding: 3px 9px;
        border-radius: 999px;
        cursor: pointer;
      }

      /* Collapsed Pill */
      .pill {
        border-radius: 999px;
        padding: 6px 10px 6px 12px;
        display: inline-flex;
        align-items: center;
        gap: 9px;
        cursor: pointer;
        font-size: 11.5px;
        transition: border-color 150ms var(--hs-ease), transform 150ms var(--hs-ease);
      }

      .pill:hover {
        border-color: rgba(var(--hs-accent-rgb), 0.42);
        transform: translateY(-1px);
      }

      .pill-metric {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-variant-numeric: tabular-nums;
        font-weight: 600;
        color: var(--hs-text);
        white-space: nowrap;
      }

      .pill-sep {
        width: 3px;
        height: 3px;
        border-radius: 50%;
        background: var(--hs-faint);
      }

      .pill-spark {
        display: inline-flex;
        align-items: center;
        gap: 2.5px;
      }

      .pill-sq {
        width: 7px;
        height: 7px;
        border-radius: 2px;
        background: var(--hs-lvl-0);
      }
      .pill-sq[data-level="1"] { background: var(--hs-lvl-1); }
      .pill-sq[data-level="2"] { background: var(--hs-lvl-2); }
      .pill-sq[data-level="3"] { background: var(--hs-lvl-3); }
      .pill-sq[data-level="4"] { background: var(--hs-lvl-4); }

      /* Compact / Narrow adaptive tweaks */
      :host([data-narrow="1"]) .kpi-row {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      :host([data-narrow="1"]) .heatmap-box {
        --hm-sq: 10px;
        --hm-gap: 3px;
      }
      :host([data-narrow="1"]) .heatmap-scroll {
        justify-content: flex-end;
      }
      :host([data-narrow="1"]) .heatmap-months {
        grid-template-columns: repeat(var(--hm-cols), var(--hm-sq));
      }
      :host([data-narrow="1"]) .heatmap-months .month-pad,
      :host([data-narrow="1"]) .weekday-col {
        display: none;
      }
      :host([data-narrow="1"]) .heatmap-body {
        grid-template-columns: max-content;
      }
      :host([data-compact="1"]) .card {
        padding: 8px 12px 7px;
        gap: 5px;
        border-radius: 18px;
      }
      :host([data-compact="1"]) .kpi-tile {
        padding: 5px 8px;
        gap: 2px;
      }
      :host([data-compact="1"]) .kpi-val {
        font-size: 15px;
      }
      :host([data-compact="1"]) .heatmap-box {
        padding: 6px 9px;
        gap: 3px;
        --hm-sq: 9px;
        --hm-gap: 2.5px;
      }

      @media (prefers-reduced-motion: reduce) {
        .shell, .kpi-tile, .hm-cell, .icon-btn, .pill, .hm-tooltip {
          animation: none !important;
          transition: none !important;
        }
      }
    `;
  }

  // ---- Widget State & Lifecycle ----
  const state = {
    enabled: true,
    visible: false,
    collapsed: loadCollapsedPref(),
    studioUrl: DEFAULT_STUDIO_URL,
    language: 'en',
    appearance: normalizeAppearance(),
    accentColor: '',
    loading: false,
    error: '',
    stats: null,
    lastFetchedAt: 0,
  };

  let isDestroyed = false;
  let hostEl = null;
  let shadowRoot = null;
  let mountContainer = null;
  let domObserver = null;
  let htmlObserver = null;
  let resizeObserver = null;
  let observedHomeEl = null;
  let refreshTimer = null;
  let rafId = 0;
  let rafIsTimeout = false;
  let fetchSeq = 0;
  let activeAbortCtrl = null;
  let lastPathname = String(G.location?.pathname || '');
  let listenersAttached = false;
  let lastDetection = { active: false, homeEl: null, greetingEl: null, composerEl: null, envBarEl: null, tipsEl: null };

  function getDict() {
    return I18N[state.language] || I18N.en;
  }

  function applyThemeVars() {
    if (!hostEl) return;
    const appearance = normalizeAppearance(state.appearance);
    const accentHex = resolveAccentHex(state.accentColor, appearance);
    const [r, g, b] = hexToRgbTriplet(accentHex);
    if (hostEl.getAttribute('data-m3-theme') !== appearance) {
      hostEl.setAttribute('data-m3-theme', appearance);
    }
    hostEl.style.setProperty('--hs-accent', accentHex);
    hostEl.style.setProperty('--hs-accent-rgb', `${r}, ${g}, ${b}`);
  }

  function ensureHost() {
    if (isDestroyed || !G.document?.body) return null;
    if (hostEl && hostEl.isConnected) return hostEl;

    const existing = typeof G.document.getElementById === 'function' ? G.document.getElementById(HOST_ID) : null;
    if (existing) existing.remove();

    hostEl = createEl('div', {
      id: HOST_ID,
      'data-ag-atelier-owned': '1',
      'data-ag-i18n-ignore': 'true',
      'data-find-ignore': 'true',
      'data-visible': '0',
      'data-m3-theme': normalizeAppearance(state.appearance),
    });

    G.document.body.appendChild(hostEl);
    shadowRoot = hostEl.attachShadow({ mode: 'open' });

    const styleEl = createEl('style', null, buildStylesheet());
    mountContainer = createEl('div', { className: 'shell' });
    shadowRoot.appendChild(styleEl);
    shadowRoot.appendChild(mountContainer);
    applyThemeVars();
    return hostEl;
  }

  function syncPosition(detection) {
    if (!hostEl) return;
    const det = detection || lastDetection;
    if (!det || !det.active) return;

    const vw = Number(G.innerWidth) || 0;
    const vh = Number(G.innerHeight) || 0;
    const homeRect = safeRect(det.homeEl);
    const greetingRect = safeRect(det.greetingEl);
    const composerRect = safeRect(det.composerEl);
    const envBarRect = safeRect(det.envBarEl);
    const tipsRect = safeRect(det.tipsEl);

    const hasMeasuredLayout =
      homeRect.width > 0 || greetingRect.height > 0 || composerRect.height > 0;

    if (!hasMeasuredLayout) {
      hostEl.style.left = '50%';
      hostEl.style.top = 'clamp(52px, 6.5vh, 88px)';
      hostEl.style.width = state.collapsed ? 'auto' : 'min(596px, calc(100vw - 32px))';
      hostEl.style.maxHeight = '';
      hostEl.style.transform = 'translateX(-50%)';
      hostEl.setAttribute('data-placement', 'above');
      hostEl.removeAttribute('data-narrow');
      hostEl.removeAttribute('data-compact');
      return;
    }

    const boundsLeft = homeRect.width > 0 ? homeRect.left : 0;
    const boundsWidth = homeRect.width > 0 ? homeRect.width : vw || 1200;
    const boundsRight = boundsLeft + boundsWidth;
    const boundsTop = homeRect.height > 0 ? homeRect.top : 0;
    const boundsBottom = homeRect.height > 0 ? homeRect.bottom : vh || 800;

    const centerX =
      greetingRect.width > 0
        ? greetingRect.left + greetingRect.width / 2
        : boundsLeft + boundsWidth / 2;

    const cardWidth = Math.max(280, Math.min(596, Math.floor(boundsWidth - 32)));
    const clampedLeft = Math.max(
      boundsLeft + 16,
      Math.min(boundsRight - cardWidth - 16, Math.round(centerX - cardWidth / 2))
    );

    // Clear the frameless window header (~40px) when .agy-home spans from y=0
    const topSafeEdge = boundsTop < 36 ? Math.max(boundsTop + 18, 46) : boundsTop + 16;

    const topFloor =
      greetingRect.height > 0
        ? greetingRect.bottom + 18
        : topSafeEdge + 12;

    let bottomCeil = boundsBottom - 124;
    if (composerRect.height > 0 && composerRect.top > boundsTop + 40) {
      bottomCeil = Math.min(bottomCeil, composerRect.top - 16);
    }
    if (envBarRect.height > 0 && envBarRect.top > boundsTop + 40) {
      bottomCeil = Math.min(bottomCeil, envBarRect.top - 14);
    }
    if (tipsRect.height > 4 && tipsRect.top > topFloor) {
      bottomCeil = Math.min(bottomCeil, tipsRect.top - 12);
    }

    const normalExpandedH = cardWidth < 460 ? 380 : 332;
    const compactExpandedH = cardWidth < 460 ? 290 : 242;
    const collapsedH = 44;

    const availableAbove =
      greetingRect.height > 0 ? greetingRect.top - topSafeEdge - 16 : 0;
    const availableBelow = bottomCeil - topFloor;

    const minAboveNeeded = state.collapsed ? 46 : (cardWidth < 460 ? 280 : 240);
    const minBelowNeeded = state.collapsed ? 46 : 196;

    let finalTop = topSafeEdge;
    let maxHeight = 0;
    let placedAbove = true;
    let useCompact = false;

    if (greetingRect.height > 0) {
      const preferAbove =
        availableAbove >= minAboveNeeded ||
        (availableAbove >= availableBelow && availableAbove >= (state.collapsed ? 44 : 180));

      if (preferAbove) {
        placedAbove = true;
        const wouldBeCompact = availableAbove < normalExpandedH + 8;
        useCompact = !state.collapsed && wouldBeCompact;
        const expandedH = wouldBeCompact ? compactExpandedH : normalExpandedH;
        const targetH = state.collapsed ? collapsedH : expandedH;
        // Anchor cleanly in the upper zone so the card never crowds the greeting or composer
        // and collapsing/expanding keeps the same top anchor without vertical jumping.
        const slackForExpanded = Math.max(0, availableAbove - expandedH);
        const topOffset = Math.min(28, Math.round(slackForExpanded * 0.35));
        finalTop = Math.max(
          topSafeEdge,
          Math.min(Math.round(greetingRect.top - targetH - 16), Math.round(topSafeEdge + topOffset))
        );
        maxHeight = Math.max(44, Math.floor(greetingRect.top - finalTop - 16));
      } else if (availableBelow >= minBelowNeeded) {
        placedAbove = false;
        useCompact = !state.collapsed && availableBelow < normalExpandedH + 8;
        const targetH = state.collapsed
          ? collapsedH
          : (useCompact ? compactExpandedH : normalExpandedH);
        if (!state.collapsed && availableBelow > targetH + 36) {
          finalTop = Math.round(topFloor + Math.min(24, (availableBelow - targetH) * 0.22));
        } else {
          finalTop = Math.round(topFloor);
        }
        maxHeight = Math.max(44, Math.floor(bottomCeil - finalTop));
      } else {
        placedAbove = availableAbove >= availableBelow;
        useCompact = !state.collapsed;
        if (placedAbove) {
          finalTop = Math.round(topSafeEdge);
          maxHeight = Math.max(44, Math.floor(greetingRect.top - finalTop - 14));
        } else {
          finalTop = Math.max(topSafeEdge, Math.round(topFloor));
          maxHeight = Math.max(44, Math.floor(bottomCeil - finalTop));
        }
      }
    } else {
      placedAbove = true;
      finalTop = Math.round(topSafeEdge + 12);
      maxHeight = Math.max(44, Math.floor(bottomCeil - finalTop));
      useCompact = !state.collapsed && maxHeight < normalExpandedH + 8;
    }

    hostEl.style.transform = '';
    hostEl.style.left = `${clampedLeft}px`;
    hostEl.style.top = `${finalTop}px`;
    hostEl.style.width = `${cardWidth}px`;
    hostEl.style.maxHeight = maxHeight > 0 ? `${maxHeight}px` : '';
    hostEl.setAttribute('data-placement', placedAbove ? 'above' : 'below');

    if (cardWidth < 460) hostEl.setAttribute('data-narrow', '1');
    else hostEl.removeAttribute('data-narrow');

    if (useCompact || (!state.collapsed && maxHeight > 0 && maxHeight < normalExpandedH)) {
      hostEl.setAttribute('data-compact', '1');
    } else {
      hostEl.removeAttribute('data-compact');
    }
  }

  function renderHeatmap(stats, dict) {
    const rawDays = Array.isArray(stats?.heatmap) ? stats.heatmap : [];
    const targetDays = rawDays.length > 84 ? Math.min(224, Math.ceil(rawDays.length / 7) * 7) : 84;
    const days = rawDays.length >= targetDays ? rawDays.slice(-targetDays) : rawDays.slice();
    while (days.length < targetDays) {
      days.unshift({ date: '', tokens: 0, turns: 0, conversations: 0, level: 0 });
    }
    const cols = Math.max(1, Math.ceil(days.length / 7));

    const box = createEl('div', { className: 'heatmap-box' });
    box.style.setProperty('--hm-cols', String(cols));

    const topBar = createEl('div', { className: 'heatmap-top' });
    topBar.appendChild(createEl('span', { className: 'heatmap-title' }, dict.heatmapTitle));

    const legend = createEl('div', { className: 'legend' });
    legend.appendChild(createEl('span', null, dict.less));
    for (let lvl = 0; lvl <= 4; lvl++) {
      const sq = createEl('span', { className: 'legend-sq', 'data-level': String(lvl) });
      sq.style.background = `var(--hs-lvl-${lvl})`;
      if (lvl === 0) sq.style.border = '1px solid var(--hs-lvl-0-border)';
      legend.appendChild(sq);
    }
    legend.appendChild(createEl('span', null, dict.more));
    topBar.appendChild(legend);
    box.appendChild(topBar);

    const scrollWrap = createEl('div', { className: 'heatmap-scroll' });
    const canvasWrap = createEl('div', { className: 'heatmap-canvas' });

    const monthRow = createEl('div', { className: 'heatmap-months' });
    monthRow.style.setProperty('--hm-cols', String(cols));
    monthRow.appendChild(createEl('span', { className: 'month-pad', 'aria-hidden': 'true' }));

    let prevMonth = -1;
    let lastLabelCol = -4;
    for (let col = 0; col < cols; col++) {
      const sample = days[col * 7] || days[col * 7 + 3];
      const parsed = sample && sample.date ? parseYmdDate(sample.date) : null;
      let label = '';
      if (parsed && parsed.month !== prevMonth) {
        if (col - lastLabelCol >= 3) {
          label = (dict.months && dict.months[parsed.month]) || '';
          lastLabelCol = col;
        }
        prevMonth = parsed.month;
      }
      monthRow.appendChild(createEl('span', { className: 'month-cell' }, label));
    }
    canvasWrap.appendChild(monthRow);

    const body = createEl('div', { className: 'heatmap-body' });

    // Because days.length is an exact multiple of 7 consecutive days, row r shares the exact same weekday across all columns!
    const weekdayCol = createEl('div', { className: 'weekday-col', 'aria-hidden': 'true' });
    for (let r = 0; r < 7; r++) {
      let lbl = '';
      if (r === 1 || r === 3 || r === 5) {
        const parsed = days[r] && days[r].date ? parseYmdDate(days[r].date) : null;
        if (parsed && dict.weekdays) {
          lbl = dict.weekdays[parsed.dayOfWeek] || '';
        }
      }
      weekdayCol.appendChild(createEl('span', { className: 'weekday-lbl' }, lbl));
    }
    body.appendChild(weekdayCol);

    const tooltip = createEl('div', { className: 'hm-tooltip', role: 'tooltip' });
    const tipDate = createEl('div', { className: 'hm-tip-date' });
    const tipMeta = createEl('div', { className: 'hm-tip-meta' });
    tooltip.appendChild(tipDate);
    tooltip.appendChild(tipMeta);

    const grid = createEl('div', {
      className: 'heatmap-grid',
      role: 'grid',
      'aria-label': dict.heatmapTitle,
    });
    grid.style.setProperty('--hm-cols', String(cols));

    function showTooltip(cellEl, day) {
      if (!day || !day.date) return;
      tipDate.textContent = formatDisplayDate(day.date, dict, state.language);
      const tok = Number(day.tokens) || 0;
      const turns = Number(day.turns) || 0;
      const convs = Number(day.conversations) || 0;
      if (tok <= 0 && turns <= 0 && convs <= 0) {
        tipMeta.textContent = dict.noActivity;
      } else {
        const parts = [];
        if (tok > 0) parts.push(`${formatCompactNumber(tok)} ${dict.tokensWord}`);
        if (turns > 0) parts.push(`${formatCompactNumber(turns)} ${dict.turnsWord}`);
        if (convs > 0) parts.push(`${formatCompactNumber(convs)} ${dict.chatsWord}`);
        tipMeta.textContent = parts.join(' · ');
      }
      const boxRect = safeRect(box);
      const cellRect = safeRect(cellEl);
      if (boxRect.width > 0 && cellRect.width > 0) {
        const relX = cellRect.left - boxRect.left + cellRect.width / 2;
        const clampedX = Math.max(68, Math.min(boxRect.width - 68, relX));
        const relY = cellRect.top - boxRect.top;
        tooltip.style.left = `${Math.round(clampedX)}px`;
        tooltip.style.top = `${Math.round(relY)}px`;
      }
      tooltip.classList.add('show');
    }

    function hideTooltip() {
      tooltip.classList.remove('show');
    }

    for (let i = 0; i < days.length; i++) {
      const day = days[i] || { date: '', tokens: 0, turns: 0, conversations: 0, level: 0 };
      const lvl = Math.max(0, Math.min(4, Math.trunc(Number(day.level) || 0)));
      const tokStr = formatCompactNumber(day.tokens);
      const aria = day.date
        ? `${day.date}: ${tokStr} ${dict.tokensWord}, ${Number(day.turns) || 0} ${dict.turnsWord}`
        : dict.noActivity;

      const cell = createEl('div', {
        className: 'hm-cell',
        role: 'gridcell',
        tabindex: '0',
        'data-date': day.date || '',
        'data-level': String(lvl),
        'aria-label': aria,
      });

      cell.addEventListener('pointerenter', () => showTooltip(cell, day));
      cell.addEventListener('pointerleave', hideTooltip);
      cell.addEventListener('focus', () => showTooltip(cell, day));
      cell.addEventListener('blur', hideTooltip);
      grid.appendChild(cell);
    }

    body.appendChild(grid);
    canvasWrap.appendChild(body);
    scrollWrap.appendChild(canvasWrap);
    box.appendChild(scrollWrap);
    box.appendChild(tooltip);
    return box;
  }

  function renderCollapsedPill(dict) {
    const stats = state.stats;
    const isEstimated = stats?.tokenSource === 'estimated';
    const activeDays = Number(stats?.activeDays) || 0;
    const currentStreak = Number(stats?.currentStreak) || 0;
    const totalTokensNum = Number(stats?.tokens?.total) || 0;
    const totalTokStr =
      (isEstimated && totalTokensNum > 0 ? '~' : '') +
      (stats?.tokens?.formatted?.total || formatCompactNumber(totalTokensNum));

    const pill = createEl('div', {
      className: 'pill',
      role: 'button',
      tabindex: '0',
      'aria-expanded': 'false',
      'aria-label': dict.expandTip,
    });

    const dot = createEl('span', { className: 'brand-dot' });
    dot.appendChild(ICONS.spark());
    pill.appendChild(dot);

    if (stats) {
      pill.appendChild(createEl('span', { className: 'pill-metric' }, formatTemplate(dict.pillDays, { n: activeDays })));
      if (currentStreak > 0) {
        pill.appendChild(createEl('span', { className: 'pill-sep' }));
        const streakSpan = createEl('span', { className: 'pill-metric', style: { color: 'var(--hs-accent)' } });
        streakSpan.appendChild(ICONS.flame());
        streakSpan.appendChild(createEl('span', null, formatTemplate(dict.pillDays, { n: currentStreak })));
        pill.appendChild(streakSpan);
      }
      pill.appendChild(createEl('span', { className: 'pill-sep' }));
      pill.appendChild(createEl('span', { className: 'pill-metric', style: { fontFamily: 'var(--hs-font-mono)' } }, totalTokStr));

      const recent7 = Array.isArray(stats.heatmap) ? stats.heatmap.slice(-7) : [];
      if (recent7.length > 0) {
        const spark = createEl('span', { className: 'pill-spark', 'aria-hidden': 'true' });
        for (let i = 0; i < recent7.length; i++) {
          const lvl = Math.max(0, Math.min(4, Math.trunc(Number(recent7[i]?.level) || 0)));
          spark.appendChild(createEl('span', { className: 'pill-sq', 'data-level': String(lvl) }));
        }
        pill.appendChild(spark);
      }
    } else {
      pill.appendChild(createEl('span', { className: 'pill-metric' }, state.loading ? dict.loading : dict.title));
    }

    const expandBtn = createEl('button', {
      className: 'icon-btn',
      type: 'button',
      'data-action': 'expand',
      title: dict.expandTip,
      'aria-label': dict.expandTip,
    });
    expandBtn.appendChild(ICONS.chevronDown());
    pill.appendChild(expandBtn);

    function toggleExpand(ev) {
      if (ev) ev.stopPropagation();
      state.collapsed = false;
      saveCollapsedPref(false);
      render();
      syncPosition();
    }

    pill.addEventListener('click', toggleExpand);
    pill.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        toggleExpand(ev);
      }
    });
    return pill;
  }

  function createKpiTile({ icon, label, value, sublabel, tooltip }) {
    const tile = createEl('div', { className: 'kpi-tile', title: tooltip || '' });
    const head = createEl('div', { className: 'kpi-head' });
    const iconWrap = createEl('span', { className: 'kpi-icon' });
    iconWrap.appendChild(icon);
    head.appendChild(iconWrap);
    head.appendChild(createEl('span', { className: 'kpi-label' }, label));
    tile.appendChild(head);
    tile.appendChild(createEl('div', { className: 'kpi-val' }, value));
    tile.appendChild(createEl('div', { className: 'kpi-sub' }, sublabel));
    return tile;
  }

  function renderExpandedCard(dict) {
    const stats = state.stats;
    const card = createEl('section', {
      className: 'card',
      'aria-label': dict.title,
    });

    // Header
    const header = createEl('div', { className: 'header' });
    const titleWrap = createEl('div', { className: 'title-wrap' });
    const brandDot = createEl('span', { className: 'brand-dot' });
    brandDot.appendChild(ICONS.spark());
    titleWrap.appendChild(brandDot);
    titleWrap.appendChild(createEl('span', { className: 'title' }, dict.title));
    header.appendChild(titleWrap);

    const headerRight = createEl('div', { className: 'header-right' });

    if (stats) {
      const streak = Number(stats.currentStreak) || 0;
      const longest = Number(stats.longestStreak) || 0;
      const streakBadge = createEl('span', {
        className: streak > 0 ? 'streak-badge' : 'streak-badge cold',
        title: formatTemplate(dict.bestStreak, { n: longest }),
      });
      if (streak > 0) streakBadge.appendChild(ICONS.flame());
      streakBadge.appendChild(
        createEl(
          'span',
          null,
          streak > 0 ? formatTemplate(dict.streakPill, { n: streak }) : dict.noStreak
        )
      );
      headerRight.appendChild(streakBadge);
    }

    const refreshBtn = createEl('button', {
      className: state.loading ? 'icon-btn spinning' : 'icon-btn',
      type: 'button',
      'data-action': 'refresh',
      title: dict.refreshTip,
      'aria-label': dict.refreshTip,
    });
    refreshBtn.appendChild(ICONS.refresh());
    refreshBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      refresh({ force: true });
    });
    headerRight.appendChild(refreshBtn);

    const collapseBtn = createEl('button', {
      className: 'icon-btn',
      type: 'button',
      'data-action': 'collapse',
      title: dict.collapseTip,
      'aria-label': dict.collapseTip,
      'aria-expanded': 'true',
    });
    collapseBtn.appendChild(ICONS.chevronUp());
    collapseBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      state.collapsed = true;
      saveCollapsedPref(true);
      render();
      syncPosition();
    });
    headerRight.appendChild(collapseBtn);

    header.appendChild(headerRight);
    card.appendChild(header);

    // Body: stats vs loading/error state
    if (!stats) {
      const banner = createEl('div', { className: 'status-banner' });
      const msg = state.loading
        ? dict.loading
        : state.error
          ? dict.offline
          : dict.empty;
      banner.appendChild(createEl('span', null, msg));
      if (!state.loading) {
        const retryBtn = createEl('button', { className: 'retry-btn', type: 'button' }, dict.retry);
        retryBtn.addEventListener('click', () => refresh({ force: true }));
        banner.appendChild(retryBtn);
      }
      card.appendChild(banner);
      return card;
    }

    const tokenSource = String(stats.tokenSource || 'exact').toLowerCase();
    const estPrefix = tokenSource === 'estimated' ? '~' : '';
    const tokens = stats.tokens || {};
    const fmt = tokens.formatted || {};

    const totalTokVal = `${estPrefix}${fmt.total || formatCompactNumber(tokens.total)}`;
    const inTokVal = fmt.input || formatCompactNumber(tokens.input);
    const outTokVal = fmt.output || formatCompactNumber(tokens.output);
    const cacheTokVal = fmt.cacheRead || formatCompactNumber(tokens.cacheRead);
    const todayTokVal = fmt.today || formatCompactNumber(tokens.today ?? stats.today?.tokens);
    const last7dTokVal = `${estPrefix}${fmt.last7d || formatCompactNumber(tokens.last7d ?? stats.last7d?.tokens)}`;
    const cacheHitPct = Math.round(Number(tokens.cacheHitRate) || 0);

    const activeDays = Number(stats.activeDays) || 0;
    const longestStreak = Number(stats.longestStreak) || 0;
    const totalConvs = Number(stats.totalConversations) || 0;
    const userConvs = Number(stats.userConversations) || 0;
    const totalTurns = Number(stats.totalTurns) || 0;

    // 4 KPI Tiles
    const kpiRow = createEl('div', { className: 'kpi-row' });
    kpiRow.appendChild(
      createKpiTile({
        icon: ICONS.calendar(),
        label: dict.activeDays,
        value: formatCompactNumber(activeDays),
        sublabel: formatTemplate(dict.bestStreak, { n: longestStreak }),
        tooltip: stats.firstActiveDate && stats.lastActiveDate
          ? `${stats.firstActiveDate} → ${stats.lastActiveDate}`
          : '',
      })
    );
    kpiRow.appendChild(
      createKpiTile({
        icon: ICONS.tokens(),
        label: dict.totalTokens,
        value: totalTokVal,
        sublabel: formatTemplate(dict.inOutSub, { in: inTokVal, out: outTokVal }),
        tooltip: formatTemplate(dict.tokenBreakdownTip, {
          in: inTokVal,
          out: outTokVal,
          cache: cacheTokVal,
          pct: cacheHitPct,
          today: todayTokVal,
        }),
      })
    );
    kpiRow.appendChild(
      createKpiTile({
        icon: ICONS.chats(),
        label: dict.conversations,
        value: formatCompactNumber(totalConvs),
        sublabel: formatTemplate(dict.turnsSub, { n: formatCompactNumber(totalTurns) }),
        tooltip:
          userConvs > 0 && userConvs !== totalConvs
            ? formatTemplate(dict.userTotalTip, {
                user: formatCompactNumber(userConvs),
                total: formatCompactNumber(totalConvs),
                turns: formatCompactNumber(totalTurns),
              })
            : '',
      })
    );
    kpiRow.appendChild(
      createKpiTile({
        icon: ICONS.bolt(),
        label: dict.recent7d,
        value: last7dTokVal,
        sublabel: formatTemplate(dict.todaySub, { n: todayTokVal }),
        tooltip: `${dict.recent7d}: ${last7dTokVal} · ${formatTemplate(dict.todaySub, { n: todayTokVal })}`,
      })
    );
    card.appendChild(kpiRow);

    // 12-week / 84-day Activity Heatmap
    card.appendChild(renderHeatmap(stats, dict));

    // Footer: Top Model chips + cache/source badge
    const footer = createEl('div', { className: 'footer' });
    const chipsWrap = createEl('div', { className: 'model-chips', 'aria-label': dict.topModelsLabel });
    const topModels = Array.isArray(stats.topModels) ? stats.topModels.slice(0, 2) : [];
    for (let i = 0; i < topModels.length; i++) {
      const m = topModels[i];
      if (!m || !m.model) continue;
      const brandKey = String(m.brand || 'other').toLowerCase();
      const dotColor = BRAND_COLORS[brandKey] || BRAND_COLORS.other;
      const chip = createEl('span', {
        className: 'model-chip',
        title: `${m.model} (${formatCompactNumber(m.tokens)} ${dict.tokensWord})`,
      });
      chip.appendChild(createEl('span', { className: 'model-dot', style: { backgroundColor: dotColor } }));
      chip.appendChild(createEl('span', null, prettifyModelName(m.model)));
      if (Number.isFinite(Number(m.sharePct)) && Number(m.sharePct) > 0) {
        chip.appendChild(createEl('span', { className: 'model-pct' }, `${Math.round(Number(m.sharePct))}%`));
      }
      chipsWrap.appendChild(chip);
    }
    footer.appendChild(chipsWrap);

    const meta = createEl('div', { className: 'footer-meta' });
    if (cacheHitPct > 0) {
      meta.appendChild(
        createEl('span', { className: 'meta-tag' }, formatTemplate(dict.cacheBadge, { pct: cacheHitPct }))
      );
    }

    const srcLabel =
      tokenSource === 'estimated'
        ? dict.sourceEstimated
        : tokenSource === 'hybrid'
          ? dict.sourceHybrid
          : dict.sourceExact;
    const srcTip =
      tokenSource === 'estimated'
        ? dict.sourceEstimatedTip
        : tokenSource === 'hybrid'
          ? dict.sourceHybridTip
          : dict.sourceExactTip;
    meta.appendChild(createEl('span', { className: 'meta-tag', title: srcTip }, srcLabel));

    footer.appendChild(meta);
    card.appendChild(footer);
    return card;
  }

  function render() {
    if (isDestroyed || !hostEl || !mountContainer) return;
    applyThemeVars();
    clearChildren(mountContainer);
    const dict = getDict();
    const content = state.collapsed ? renderCollapsedPill(dict) : renderExpandedCard(dict);
    mountContainer.appendChild(content);
  }

  // ---- Fetching & Polling ----
  function stopRefreshTimer() {
    if (refreshTimer !== null) {
      G.clearInterval(refreshTimer);
      refreshTimer = null;
    }
  }

  function syncRefreshTimer() {
    const shouldPoll =
      !isDestroyed &&
      state.enabled &&
      state.visible &&
      !(G.document && G.document.hidden);

    if (!shouldPoll) {
      stopRefreshTimer();
      return;
    }
    if (refreshTimer === null && typeof G.setInterval === 'function') {
      refreshTimer = G.setInterval(() => {
        if (!isDestroyed && state.enabled && state.visible && !(G.document && G.document.hidden)) {
          fetchUsageStats(false);
        }
      }, REFRESH_INTERVAL_MS);
    }
  }

  function abortActiveFetch() {
    if (activeAbortCtrl) {
      try {
        activeAbortCtrl.abort();
      } catch {
        // Ignore
      }
      activeAbortCtrl = null;
    }
  }

  async function fetchUsageStats(force) {
    if (isDestroyed || !state.enabled) return null;
    if (typeof G.fetch !== 'function') return null;

    abortActiveFetch();
    const seq = ++fetchSeq;
    const base = sanitizeLoopbackStudioUrl(state.studioUrl);
    const url = `${base}/api/usage/stats${force ? '?refresh=1' : ''}`;

    state.loading = true;
    state.error = '';
    if (state.visible) render();

    let signal;
    if (typeof G.AbortController === 'function') {
      activeAbortCtrl = new G.AbortController();
      signal = activeAbortCtrl.signal;
    }

    try {
      const resp = await G.fetch(url, {
        method: 'GET',
        cache: 'no-store',
        signal,
      });
      if (isDestroyed || seq !== fetchSeq) return null;
      if (!resp || !resp.ok) {
        throw new Error(`HTTP ${resp ? resp.status : 'error'}`);
      }
      const data = await resp.json();
      if (isDestroyed || seq !== fetchSeq) return null;
      if (data && typeof data === 'object') {
        state.stats = data;
        state.lastFetchedAt = Date.now();
        state.error = '';
      }
    } catch (err) {
      if (isDestroyed || seq !== fetchSeq) return null;
      if (err && err.name === 'AbortError') return null;
      state.error = String(err?.message || 'fetch failed');
    } finally {
      if (!isDestroyed && seq === fetchSeq) {
        state.loading = false;
        activeAbortCtrl = null;
        if (state.visible) {
          render();
          syncPosition();
        }
      }
    }
    return state.stats;
  }

  // ---- Reconciliation & Observers ----
  function syncResizeObserverTarget(homeEl) {
    if (typeof G.ResizeObserver !== 'function') return;
    if (observedHomeEl === homeEl && resizeObserver) return;
    if (resizeObserver) {
      try {
        resizeObserver.disconnect();
      } catch {
        // Ignore
      }
      resizeObserver = null;
      observedHomeEl = null;
    }
    if (!homeEl || isDestroyed) return;
    try {
      resizeObserver = new G.ResizeObserver(() => {
        if (!isDestroyed && state.visible) scheduleReconcile();
      });
      resizeObserver.observe(homeEl);
      observedHomeEl = homeEl;
    } catch {
      resizeObserver = null;
      observedHomeEl = null;
    }
  }

  function reconcile() {
    if (isDestroyed) return;
    lastPathname = String(G.location?.pathname || '');

    if (!state.enabled) {
      state.visible = false;
      if (hostEl) hostEl.setAttribute('data-visible', '0');
      syncResizeObserverTarget(null);
      stopRefreshTimer();
      return;
    }

    const det = detectHomeEmptyState();
    lastDetection = det;
    const wasVisible = state.visible;
    state.visible = Boolean(det.active);

    if (!state.visible) {
      if (hostEl) hostEl.setAttribute('data-visible', '0');
      syncResizeObserverTarget(null);
      stopRefreshTimer();
      return;
    }

    if (!ensureHost()) return;
    hostEl.setAttribute('data-visible', '1');
    syncResizeObserverTarget(det.homeEl || det.greetingEl);

    if (!wasVisible) {
      render();
    }
    syncPosition(det);
    syncRefreshTimer();

    const stale = !state.stats || Date.now() - state.lastFetchedAt >= REFRESH_INTERVAL_MS;
    if (stale && !state.loading) {
      fetchUsageStats(false);
    }
  }

  function cancelScheduledReconcile() {
    if (!rafId) return;
    if (rafIsTimeout) {
      if (typeof G.clearTimeout === 'function') G.clearTimeout(rafId);
    } else if (typeof G.cancelAnimationFrame === 'function') {
      G.cancelAnimationFrame(rafId);
    }
    rafId = 0;
    rafIsTimeout = false;
  }

  function scheduleReconcile() {
    if (isDestroyed || rafId) return;
    const onTick = () => {
      rafId = 0;
      rafIsTimeout = false;
      reconcile();
    };
    if (!(G.document && G.document.hidden) && typeof G.requestAnimationFrame === 'function') {
      rafIsTimeout = false;
      rafId = G.requestAnimationFrame(onTick);
    } else if (typeof G.setTimeout === 'function') {
      rafIsTimeout = true;
      rafId = G.setTimeout(onTick, 16);
    } else {
      onTick();
    }
  }

  function onDomMutations(records) {
    if (isDestroyed || !records || !records.length) return;
    const curPath = String(G.location?.pathname || '');
    let relevant = curPath !== lastPathname;
    if (!relevant) {
      for (let i = 0; i < records.length; i++) {
        const rec = records[i];
        if (!rec || isOwnNode(rec.target)) continue;
        relevant = true;
        break;
      }
    }
    if (relevant) scheduleReconcile();
  }

  function onHtmlMutations() {
    if (isDestroyed) return;
    const nextApp = normalizeAppearance();
    const changed = nextApp !== state.appearance;
    if (changed) {
      state.appearance = nextApp;
    }
    applyThemeVars();
  }

  function onWindowResize() {
    if (!isDestroyed && state.visible) scheduleReconcile();
  }

  function onRouteEvent() {
    if (!isDestroyed) scheduleReconcile();
  }

  function onHomeScroll(ev) {
    if (isDestroyed || !state.visible || !lastDetection.homeEl) return;
    const target = ev && ev.target;
    if (!target || isOwnNode(target)) return;
    if (
      target === lastDetection.homeEl ||
      (typeof lastDetection.homeEl.contains === 'function' && lastDetection.homeEl.contains(target))
    ) {
      scheduleReconcile();
    }
  }

  function onVisibilityChange() {
    if (isDestroyed) return;
    if (G.document && G.document.hidden) {
      stopRefreshTimer();
    } else {
      scheduleReconcile();
    }
  }

  function attachObservers() {
    if (isDestroyed) return;
    const MO = G.MutationObserver || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
    if (typeof MO === 'function') {
      if (!domObserver && G.document?.body) {
        domObserver = new MO(onDomMutations);
        domObserver.observe(G.document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['class', 'style', 'hidden', 'data-testid'],
        });
      }
      if (!htmlObserver && G.document?.documentElement) {
        htmlObserver = new MO(onHtmlMutations);
        htmlObserver.observe(G.document.documentElement, {
          attributes: true,
          attributeFilter: ['data-ag-atelier-host-theme', 'style', 'class'],
        });
      }
    }

    if (!listenersAttached) {
      if (typeof G.addEventListener === 'function') {
        G.addEventListener('resize', onWindowResize);
        G.addEventListener('popstate', onRouteEvent);
        G.addEventListener('hashchange', onRouteEvent);
      }
      if (G.document && typeof G.document.addEventListener === 'function') {
        G.document.addEventListener('visibilitychange', onVisibilityChange);
        G.document.addEventListener('scroll', onHomeScroll, { passive: true, capture: true });
      }
      listenersAttached = true;
    }
  }

  function detachObservers() {
    if (domObserver) {
      try {
        domObserver.disconnect();
      } catch {
        // Ignore
      }
      domObserver = null;
    }
    if (htmlObserver) {
      try {
        htmlObserver.disconnect();
      } catch {
        // Ignore
      }
      htmlObserver = null;
    }
    syncResizeObserverTarget(null);
    if (listenersAttached) {
      if (typeof G.removeEventListener === 'function') {
        G.removeEventListener('resize', onWindowResize);
        G.removeEventListener('popstate', onRouteEvent);
        G.removeEventListener('hashchange', onRouteEvent);
      }
      if (G.document && typeof G.document.removeEventListener === 'function') {
        G.document.removeEventListener('visibilitychange', onVisibilityChange);
        G.document.removeEventListener('scroll', onHomeScroll, true);
      }
      listenersAttached = false;
    }
  }

  // ---- Public API ----
  function update(options) {
    if (isDestroyed) return getState();
    const opts = options && typeof options === 'object' ? options : {};

    let studioUrlChanged = false;
    let renderNeeded = false;

    if (Object.prototype.hasOwnProperty.call(opts, 'enabled')) {
      const nextEnabled = opts.enabled !== false;
      if (nextEnabled !== state.enabled) {
        state.enabled = nextEnabled;
        renderNeeded = true;
      }
    }
    if (typeof opts.studioUrl === 'string' && opts.studioUrl.trim()) {
      const nextUrl = sanitizeLoopbackStudioUrl(opts.studioUrl);
      if (nextUrl !== state.studioUrl) {
        state.studioUrl = nextUrl;
        studioUrlChanged = true;
      }
    }
    if (typeof opts.language === 'string' && opts.language.trim()) {
      const nextLang = normalizeLanguage(opts.language);
      if (nextLang !== state.language) {
        state.language = nextLang;
        renderNeeded = true;
      }
    }
    if (typeof opts.appearance === 'string' && opts.appearance.trim()) {
      const nextApp = normalizeAppearance(opts.appearance);
      if (nextApp !== state.appearance) {
        state.appearance = nextApp;
        renderNeeded = true;
      }
    } else {
      state.appearance = normalizeAppearance();
    }
    if (Object.prototype.hasOwnProperty.call(opts, 'accentColor')) {
      const nextAccent = normalizeHexColor(opts.accentColor);
      if (nextAccent !== state.accentColor) {
        state.accentColor = nextAccent;
        renderNeeded = true;
      }
    }

    if (!state.enabled) {
      cancelScheduledReconcile();
      stopRefreshTimer();
      abortActiveFetch();
      state.visible = false;
      if (hostEl) hostEl.setAttribute('data-visible', '0');
      syncResizeObserverTarget(null);
      return getState();
    }

    attachObservers();
    reconcile();
    if (state.visible && renderNeeded) {
      render();
      syncPosition();
    }
    if (studioUrlChanged && state.visible) {
      fetchUsageStats(false);
    }
    return getState();
  }

  function refresh(opts) {
    if (isDestroyed) return Promise.resolve(null);
    const force = Boolean(opts && opts.force);
    attachObservers();
    reconcile();
    if (!state.enabled || !state.visible) {
      return Promise.resolve(state.stats);
    }
    return fetchUsageStats(force);
  }

  function getState() {
    const resolvedApp = normalizeAppearance(state.appearance);
    return {
      version: VERSION,
      enabled: state.enabled,
      visible: state.visible,
      collapsed: state.collapsed,
      studioUrl: state.studioUrl,
      language: state.language,
      appearance: resolvedApp,
      accentColor: resolveAccentHex(state.accentColor, resolvedApp),
      loading: state.loading,
      error: state.error,
      stats: state.stats,
      lastFetchedAt: state.lastFetchedAt,
    };
  }

  function destroy() {
    if (isDestroyed) return;
    isDestroyed = true;
    cancelScheduledReconcile();
    stopRefreshTimer();
    abortActiveFetch();
    detachObservers();

    if (hostEl) {
      try {
        hostEl.remove();
      } catch {
        if (hostEl.parentNode) hostEl.parentNode.removeChild(hostEl);
      }
    }
    const leftover = typeof G.document?.getElementById === 'function' ? G.document.getElementById(HOST_ID) : null;
    if (leftover) {
      try {
        leftover.remove();
      } catch {
        // Ignore
      }
    }

    hostEl = null;
    shadowRoot = null;
    mountContainer = null;
    state.visible = false;
    state.loading = false;

    if (G.__AG_ATELIER_HOME_STATS__ === api) {
      delete G.__AG_ATELIER_HOME_STATS__;
    }
    if (G.window && G.window !== G && G.window.__AG_ATELIER_HOME_STATS__ === api) {
      delete G.window.__AG_ATELIER_HOME_STATS__;
    }
  }

  const api = {
    version: VERSION,
    SUPPORTED_LANGUAGES,
    formatCompactNumber,
    update,
    refresh,
    destroy,
    getState,
  };

  G.__AG_ATELIER_HOME_STATS__ = api;
  if (G.window && G.window !== G) {
    G.window.__AG_ATELIER_HOME_STATS__ = api;
  }

  // Initial passive mount check once DOM is ready
  if (G.document.body) {
    attachObservers();
    reconcile();
  } else if (typeof G.document.addEventListener === 'function') {
    G.document.addEventListener(
      'DOMContentLoaded',
      () => {
        if (!isDestroyed && state.enabled) {
          attachObservers();
          reconcile();
        }
      },
      { once: true }
    );
  }
})(typeof window !== 'undefined' ? window : globalThis);
