/* Antigravity Atelier - In-App Browser Runtime (Safe DOM API only) */
(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : window);
  if (!G || !G.document) return;
  // Never self-inject into Antigravity Enhanced's own Config Studio UI
  if (
    (typeof G.document.getElementById === 'function' && G.document.getElementById('atelier-app')) ||
    /\bconfig studio\b/i.test(String(G.document.title || ''))
  ) {
    return;
  }
  if (G.__AG_ATELIER__ && typeof G.__AG_ATELIER__.destroy === 'function') {
    G.__AG_ATELIER__.destroy();
  }

  const STYLE_ID = 'ag-atelier-theme-css';
  const WALLPAPER_ID = 'ag-atelier-wallpaper-root';
  const PANEL_HOST_ID = 'ag-atelier-panel-host';
  const TELEMETRY_WRAP_ID = 'ag-atelier-telemetry-wrap';
  const BELOW_COMPOSER_BAR_ID = 'ag-atelier-below-composer-bar';
  const SPEED_BADGE_ID = 'ag-atelier-speed-badge';
  const CONTEXT_METER_ID = 'ag-atelier-context-meter';
  const CONTEXT_POPOVER_ID = 'ag-atelier-context-popover';
  const MODEL_QUOTA_BAR_ID = 'ag-atelier-model-quota-bar';
  const SYNCED_QUOTA_STORAGE_KEY = 'ag_atelier_synced_quota_v1';
  const BOOT_CACHE_STORAGE_KEY = 'ag_atelier_boot_cache_v1';
  const BOOT_CACHE_MAX_BYTES = 64 * 1024 - 1;
  const LOGO_CLASS = 'ag-atelier-model-logo';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const PRESET_SWATCHES = [
    { id: 'midnight-glass', label: 'Midnight', bg: '#090D16', accent: '#38BDF8', appearance: 'dark' },
    { id: 'obsidian-slate', label: 'Obsidian', bg: '#0B0C10', accent: '#818CF8', appearance: 'dark' },
    { id: 'tokyo-night', label: 'Tokyo', bg: '#1A1B26', accent: '#7AA2F7', appearance: 'dark' },
    { id: 'sakura', label: 'Sakura', bg: '#140D15', accent: '#F472B6', appearance: 'dark' },
    { id: 'crimson', label: 'Crimson', bg: '#12090C', accent: '#F43F5E', appearance: 'dark' },
    { id: 'catppuccin-mocha', label: 'Mocha', bg: '#1E1E2E', accent: '#CBA6F7', appearance: 'dark' },
    { id: 'dracula', label: 'Dracula', bg: '#282A36', accent: '#BD93F9', appearance: 'dark' },
    { id: 'rose-pine', label: 'Rosé Pine', bg: '#191724', accent: '#EBBCBA', appearance: 'dark' },
    { id: 'gruvbox', label: 'Gruvbox', bg: '#1D2021', accent: '#FABD2F', appearance: 'dark' },
    { id: 'cyberpunk', label: 'Cyberpunk', bg: '#0D091A', accent: '#FF2E97', appearance: 'dark' },
    { id: 'emerald', label: 'Emerald', bg: '#091512', accent: '#34D399', appearance: 'dark' },
    { id: 'amethyst', label: 'Amethyst', bg: '#110D1D', accent: '#A855F7', appearance: 'dark' },
    { id: 'frosted-daylight', label: 'Daylight', bg: '#F3F6FB', accent: '#2563EB', appearance: 'light' },
    { id: 'warm-paper', label: 'Paper', bg: '#F7F4EC', accent: '#B94F2A', appearance: 'light' },
    { id: 'nord-snow', label: 'Nord', bg: '#ECEFF4', accent: '#4C6F99', appearance: 'light' },
    { id: 'sakura-day', label: 'Sakura Day', bg: '#FFF5F8', accent: '#DB2777', appearance: 'light' },
  ];

  const MODEL_BRAND_RULES = [
    { id: 'gemini', label: 'Google Gemini', accent: '#4285F4', ctx: 1000000, re: /\b(?:gemini|gemma|imagen|veo|lyria)\b|\borchestrator\s*\(\s*(?:neon|carbon|helium|hydrogen|argon)\s*\)/i },
    { id: 'claude', label: 'Anthropic Claude', accent: '#D97757', ctx: 200000, re: /\b(?:claude|opus|sonnet|haiku|anthropic)\b/i },
    { id: 'openai', label: 'OpenAI', accent: '#10A37F', ctx: 200000, re: /\b(?:gpt|openai|chatgpt|codex|o1|o3|o4)(?:-[a-z0-9.]+)?\b/i },
    { id: 'deepseek', label: 'DeepSeek', accent: '#4D6BFE', ctx: 128000, re: /\b(?:deepseek)\b/i },
    { id: 'qwen', label: 'Qwen', accent: '#6366F1', ctx: 256000, re: /\b(?:qwen)\b/i },
    { id: 'llama', label: 'Meta Llama', accent: '#0668E1', ctx: 128000, re: /\b(?:llama|meta)\b/i },
    { id: 'grok', label: 'xAI Grok', accent: '#E2E8F0', ctx: 256000, re: /\b(?:grok|xai)\b/i },
    { id: 'mistral', label: 'Mistral', accent: '#F97316', ctx: 128000, re: /\b(?:mistral|codestral|devstral|mixtral)\b/i },
  ];
  const ROLE_PREFIX_RE = /^(?:orchestrator|agent|planner|assistant|worker)\s+/i;

  const LANGUAGE_OPTIONS = [
    { code: 'vi', abbr: 'VI', name: 'Tiếng Việt' },
    { code: 'en', abbr: 'EN', name: 'English' },
    { code: 'zh', abbr: 'ZH', name: '中文' },
    { code: 'es', abbr: 'ES', name: 'Español' },
    { code: 'fr', abbr: 'FR', name: 'Français' },
    { code: 'hi', abbr: 'HI', name: 'हिन्दी' },
  ];

  const I18N = {
    vi: {
      title: 'Enhanced',
      tabs: { theme: 'Giao diện', wallpaper: 'Hình nền', bar: 'Thanh' },
      themeOn: 'Tùy biến giao diện',
      presets: 'Bộ màu',
      glassBlur: 'Độ mờ kính',
      customCss: 'Custom CSS',
      contextMeter: 'Thanh Context',
      modelLogos: 'Logo các Model',
      animatedLogo: 'Logo A đa sắc động',
      homeStatsCard: 'Bảng thống kê trang chủ',
      wallpaperOn: 'Bật hình nền',
      audioSync: 'Đồng bộ nhạc',
      audioNativeFmt: 'Gốc: {style}',
      audioManualFmt: 'Thủ công: {style}',
      audioNotSupported: 'Hình nền này không hỗ trợ',
      audioStyles: {
        bars: 'Cột sóng nhạc',
        ring: 'Vòng sóng nhạc',
        wave: 'Sóng âm thanh',
        'scripted-bars': 'EQ tùy biến',
        'effects-only': 'Hiệu ứng nhạc',
        'web-audio': 'Âm thanh Web',
      },
      audioViz: {
        bars: 'Cột sóng',
        ring: 'Vòng tròn',
        glow: 'Ánh sáng',
      },
      sceneMotion: 'Chuyển động cảnh',
      wpOpacity: 'Độ rõ nền',
      wpBlur: 'Làm mờ nền',
      wpDim: 'Lớp phủ tối',
      wpVault: 'Hình nền đã cài',
      noVault: 'Chưa cài hình nền',
      desktopWp: 'Hình nền Desktop (Làm mờ)',
      wpStatus: {
        off: 'Đang tắt',
        loading: 'Đang tải...',
        playing: 'Đang phát',
        desktop: 'Nền Desktop',
        'preview-fallback': 'Ảnh xem trước',
        error: 'Lỗi tải nền',
      },
      openStudio: 'Mở cài đặt',
      openingStudio: 'Đang mở…',
      studioOpened: 'Đã mở cài đặt',
      updateBtn: 'Cập nhật',
      restartToUpdateBtn: 'Khởi động lại',
      updatingBtn: 'Đang cập nhật…',
      restartingBtn: 'Đang khởi động lại…',
      updateFailed: 'Lỗi cập nhật',
      close: 'Đóng',
      toggleTip: 'Antigravity Enhanced (Ctrl+Shift+Alt+T)',
      quotaTitle: 'Quota tài khoản',
      quotaSyncing: 'Đang đồng bộ quota…',
      quotaLeft: 'còn {pct}%',
      quotaH5: 'Giới hạn 5 giờ',
      quotaWeekly: 'Giới hạn tuần',
      ctxWindow: 'Context window',
      ctxFresh: 'Đầu vào mới',
      ctxCacheRead: 'Đọc cache',
      ctxCacheWrite: 'Ghi cache',
      ctxThinking: 'Suy luận',
      ctxTools: 'Công cụ',
      ctxOutput: 'Đầu ra',
      ctxEstimated: 'Context ước lượng',
      ctxFree: 'Còn trống',
      ctxSession: 'Phiên & tốc độ',
      ctxModel: 'Model',
      ctxSpeed: 'Tốc độ',
      ctxCacheHit: 'Tỉ lệ cache',
      ctxTipSuffix: 'Nhấn để xem chi tiết',
    },
    en: {
      title: 'Enhanced',
      tabs: { theme: 'Theme', wallpaper: 'Wallpaper', bar: 'Bar' },
      themeOn: 'Custom Theme',
      presets: 'Presets',
      glassBlur: 'Glass Blur',
      customCss: 'Custom CSS',
      contextMeter: 'Context Meter',
      modelLogos: 'Model Logos',
      animatedLogo: 'Animated A Logo',
      homeStatsCard: 'Home Usage Stats',
      wallpaperOn: 'Wallpaper Backdrop',
      audioSync: 'Music Sync',
      audioNativeFmt: 'Native: {style}',
      audioManualFmt: 'Manual: {style}',
      audioNotSupported: 'Not supported by this wallpaper',
      audioStyles: {
        bars: 'Audio Bars',
        ring: 'Audio Ring',
        wave: 'Audio Wave',
        'scripted-bars': 'Custom EQ',
        'effects-only': 'Audio Effects',
        'web-audio': 'Web Audio',
      },
      audioViz: {
        bars: 'Bars',
        ring: 'Ring',
        glow: 'Glow',
      },
      sceneMotion: 'Live Motion',
      wpOpacity: 'Opacity',
      wpBlur: 'Blur',
      wpDim: 'Dim Scrim',
      wpVault: 'Installed Wallpapers',
      noVault: 'No wallpaper selected',
      desktopWp: 'Desktop Wallpaper (Blurred)',
      wpStatus: {
        off: 'Off',
        loading: 'Loading...',
        playing: 'Playing',
        desktop: 'Desktop',
        'preview-fallback': 'Preview fallback',
        error: 'Load failed',
      },
      openStudio: 'Open Setting',
      openingStudio: 'Opening…',
      studioOpened: 'Settings Opened',
      updateBtn: 'Update',
      restartToUpdateBtn: 'Restart',
      updatingBtn: 'Updating…',
      restartingBtn: 'Restarting…',
      updateFailed: 'Update failed',
      close: 'Close',
      toggleTip: 'Antigravity Enhanced (Ctrl+Shift+Alt+T)',
      quotaTitle: 'Account quota',
      quotaSyncing: 'Syncing quota…',
      quotaLeft: '{pct}% left',
      quotaH5: '5h limit',
      quotaWeekly: 'Weekly limit',
      ctxWindow: 'Context window',
      ctxFresh: 'Fresh input',
      ctxCacheRead: 'Cache read',
      ctxCacheWrite: 'Cache write',
      ctxThinking: 'Thinking',
      ctxTools: 'Tools',
      ctxOutput: 'Output',
      ctxEstimated: 'Estimated context',
      ctxFree: 'Free space',
      ctxSession: 'Session & speed',
      ctxModel: 'Model',
      ctxSpeed: 'Speed',
      ctxCacheHit: 'Cache hit',
      ctxTipSuffix: 'Click for details',
    },
    zh: {
      title: 'Enhanced',
      tabs: { theme: '主题', wallpaper: '壁纸', bar: '工具栏' },
      themeOn: '自定义主题',
      presets: '配色预设',
      glassBlur: '毛玻璃模糊',
      customCss: '自定义 CSS',
      contextMeter: '上下文计量',
      modelLogos: '模型图标',
      animatedLogo: '彩色动态 A 标志',
      homeStatsCard: '首页统计看板',
      wallpaperOn: '启用背景壁纸',
      audioSync: '音乐律动',
      audioNativeFmt: '原生：{style}',
      audioManualFmt: '手动：{style}',
      audioNotSupported: '此壁纸不支持',
      audioStyles: {
        bars: '频谱柱',
        ring: '音频光环',
        wave: '音频波形',
        'scripted-bars': '定制均衡器',
        'effects-only': '音频特效',
        'web-audio': '网页音频',
      },
      audioViz: {
        bars: '频谱柱',
        ring: '光环',
        glow: '辉光',
      },
      sceneMotion: '动态场景',
      wpOpacity: '不透明度',
      wpBlur: '模糊度',
      wpDim: '暗化遮罩',
      wpVault: '已安装壁纸',
      noVault: '未选择壁纸',
      desktopWp: '桌面壁纸（毛玻璃模糊）',
      wpStatus: {
        off: '已关闭',
        loading: '加载中...',
        playing: '播放中',
        desktop: '桌面壁纸',
        'preview-fallback': '预览图',
        error: '加载失败',
      },
      openStudio: '打开设置',
      openingStudio: '正在打开…',
      studioOpened: '已打开设置',
      updateBtn: '更新',
      restartToUpdateBtn: '重启更新',
      updatingBtn: '更新中…',
      restartingBtn: '重启中…',
      updateFailed: '更新失败',
      close: '关闭',
      toggleTip: 'Antigravity Enhanced (Ctrl+Shift+Alt+T)',
      quotaTitle: '账号配额',
      quotaSyncing: '正在同步配额…',
      quotaLeft: '剩余 {pct}%',
      quotaH5: '5小时限额',
      quotaWeekly: '每周限额',
      ctxWindow: '上下文窗口',
      ctxFresh: '新输入',
      ctxCacheRead: '缓存读取',
      ctxCacheWrite: '缓存写入',
      ctxThinking: '思考推理',
      ctxTools: '工具调用',
      ctxOutput: '输出',
      ctxEstimated: '估算上下文',
      ctxFree: '剩余空间',
      ctxSession: '会话与速度',
      ctxModel: '模型',
      ctxSpeed: '速度',
      ctxCacheHit: '缓存命中',
      ctxTipSuffix: '点击查看详情',
    },
    es: {
      title: 'Enhanced',
      tabs: { theme: 'Tema', wallpaper: 'Fondo', bar: 'Barra' },
      themeOn: 'Tema personalizado',
      presets: 'Preajustes',
      glassBlur: 'Desenfoque',
      customCss: 'CSS personalizado',
      contextMeter: 'Medidor de contexto',
      modelLogos: 'Logos de modelos',
      animatedLogo: 'Logo A animado',
      homeStatsCard: 'Estadísticas de inicio',
      wallpaperOn: 'Fondo de pantalla',
      audioSync: 'Sincronizar música',
      audioNativeFmt: 'Nativo: {style}',
      audioManualFmt: 'Manual: {style}',
      audioNotSupported: 'No compatible con este fondo',
      audioStyles: {
        bars: 'Barras de audio',
        ring: 'Anillo de audio',
        wave: 'Onda de audio',
        'scripted-bars': 'EQ personalizado',
        'effects-only': 'Efectos de audio',
        'web-audio': 'Audio Web',
      },
      audioViz: {
        bars: 'Barras',
        ring: 'Anillo',
        glow: 'Brillo',
      },
      sceneMotion: 'Escena viva',
      wpOpacity: 'Opacidad',
      wpBlur: 'Desenfoque',
      wpDim: 'Capa oscura',
      wpVault: 'Fondos instalados',
      noVault: 'Sin fondo activo',
      desktopWp: 'Fondo de escritorio (Desenfocado)',
      wpStatus: {
        off: 'Apagado',
        loading: 'Cargando...',
        playing: 'En curso',
        desktop: 'Escritorio',
        'preview-fallback': 'Vista previa',
        error: 'Error de carga',
      },
      openStudio: 'Abrir ajustes',
      openingStudio: 'Abriendo…',
      studioOpened: 'Ajustes abiertos',
      updateBtn: 'Actualizar',
      restartToUpdateBtn: 'Reiniciar',
      updatingBtn: 'Actualizando…',
      restartingBtn: 'Reiniciando…',
      updateFailed: 'Error',
      close: 'Cerrar',
      toggleTip: 'Antigravity Enhanced (Ctrl+Shift+Alt+T)',
      quotaTitle: 'Cuota de cuenta',
      quotaSyncing: 'Sincronizando cuota…',
      quotaLeft: '{pct}% libre',
      quotaH5: 'Límite 5 h',
      quotaWeekly: 'Límite semanal',
      ctxWindow: 'Ventana de contexto',
      ctxFresh: 'Entrada nueva',
      ctxCacheRead: 'Lectura caché',
      ctxCacheWrite: 'Escritura caché',
      ctxThinking: 'Razonamiento',
      ctxTools: 'Herramientas',
      ctxOutput: 'Salida',
      ctxEstimated: 'Contexto estimado',
      ctxFree: 'Espacio libre',
      ctxSession: 'Sesión y velocidad',
      ctxModel: 'Modelo',
      ctxSpeed: 'Velocidad',
      ctxCacheHit: 'Acierto caché',
      ctxTipSuffix: 'Haz clic para ver detalles',
    },
    fr: {
      title: 'Enhanced',
      tabs: { theme: 'Thème', wallpaper: 'Fond', bar: 'Barre' },
      themeOn: 'Thème personnalisé',
      presets: 'Préréglages',
      glassBlur: 'Flou verre',
      customCss: 'CSS personnalisé',
      contextMeter: 'Jauge de contexte',
      modelLogos: 'Logos modèles',
      animatedLogo: 'Logo A animé',
      homeStatsCard: 'Statistiques d’accueil',
      wallpaperOn: 'Arrière-plan',
      audioSync: 'Synchro musique',
      audioNativeFmt: 'Natif : {style}',
      audioManualFmt: 'Manuel : {style}',
      audioNotSupported: 'Non pris en charge par ce fond',
      audioStyles: {
        bars: 'Barres audio',
        ring: 'Anneau audio',
        wave: 'Onde audio',
        'scripted-bars': 'EQ personnalisé',
        'effects-only': 'Effets audio',
        'web-audio': 'Audio Web',
      },
      audioViz: {
        bars: 'Barres',
        ring: 'Anneau',
        glow: 'Halo',
      },
      sceneMotion: 'Scène animée',
      wpOpacity: 'Opacité',
      wpBlur: 'Flou',
      wpDim: 'Voile sombre',
      wpVault: 'Fonds installés',
      noVault: 'Aucun fond actif',
      desktopWp: 'Fond d’écran Bureau (Flouté)',
      wpStatus: {
        off: 'Désactivé',
        loading: 'Chargement...',
        playing: 'En cours',
        desktop: 'Bureau',
        'preview-fallback': 'Aperçu',
        error: 'Échec',
      },
      openStudio: 'Ouvrir les paramètres',
      openingStudio: 'Ouverture…',
      studioOpened: 'Paramètres ouverts',
      updateBtn: 'Mettre à jour',
      restartToUpdateBtn: 'Redémarrer',
      updatingBtn: 'Mise à jour…',
      restartingBtn: 'Redémarrage…',
      updateFailed: 'Échec',
      close: 'Fermer',
      toggleTip: 'Antigravity Enhanced (Ctrl+Shift+Alt+T)',
      quotaTitle: 'Quota du compte',
      quotaSyncing: 'Synchronisation…',
      quotaLeft: '{pct}% restant',
      quotaH5: 'Limite 5 h',
      quotaWeekly: 'Limite hebdo',
      ctxWindow: 'Fenêtre de contexte',
      ctxFresh: 'Nouvelle entrée',
      ctxCacheRead: 'Lecture cache',
      ctxCacheWrite: 'Écriture cache',
      ctxThinking: 'Réflexion',
      ctxTools: 'Outils',
      ctxOutput: 'Sortie',
      ctxEstimated: 'Contexte estimé',
      ctxFree: 'Espace libre',
      ctxSession: 'Session & vitesse',
      ctxModel: 'Modèle',
      ctxSpeed: 'Vitesse',
      ctxCacheHit: 'Taux cache',
      ctxTipSuffix: 'Cliquer pour les détails',
    },
    hi: {
      title: 'Enhanced',
      tabs: { theme: 'थीम', wallpaper: 'वॉलपेपर', bar: 'बार' },
      themeOn: 'कस्टम थीम',
      presets: 'प्रीसेट',
      glassBlur: 'ग्लास ब्लर',
      customCss: 'कस्टम CSS',
      contextMeter: 'कॉन्टेक्स्ट मीटर',
      modelLogos: 'मॉडल लोगो',
      animatedLogo: 'एनिमेटेड A लोगो',
      homeStatsCard: 'होम उपयोग आँकड़े',
      wallpaperOn: 'वॉलपेपर बैकड्रॉप',
      audioSync: 'म्यूज़िक सिंक',
      audioNativeFmt: 'नेटिव: {style}',
      audioManualFmt: 'मैनुअल: {style}',
      audioNotSupported: 'इस वॉलपेपर द्वारा समर्थित नहीं',
      audioStyles: {
        bars: 'ऑडियो बार्स',
        ring: 'ऑडियो रिंग',
        wave: 'ऑडियो वेव',
        'scripted-bars': 'कस्टम EQ',
        'effects-only': 'ऑडियो इफ़ेक्ट्स',
        'web-audio': 'वेब ऑडियो',
      },
      audioViz: {
        bars: 'बार्स',
        ring: 'रिंग',
        glow: 'ग्लो',
      },
      sceneMotion: 'लाइव मोशन',
      wpOpacity: 'अपारदर्शिता',
      wpBlur: 'ब्लर',
      wpDim: 'डिम ओवरले',
      wpVault: 'इंस्टॉल वॉलपेपर',
      noVault: 'कोई वॉलपेपर नहीं',
      desktopWp: 'डेस्कटॉप वॉलपेपर (ब्लर)',
      wpStatus: {
        off: 'बंद',
        loading: 'लोड हो रहा…',
        playing: 'चालू',
        desktop: 'डेस्कटॉप',
        'preview-fallback': 'प्रीव्यू',
        error: 'लोड विफल',
      },
      openStudio: 'सेटिंग्स खोलें',
      openingStudio: 'खुल रहा है…',
      studioOpened: 'सेटिंग्स खुलीं',
      updateBtn: 'अपडेट',
      restartToUpdateBtn: 'रीस्टार्ट',
      updatingBtn: 'अपडेट हो रहा…',
      restartingBtn: 'रीस्टार्ट हो रहा…',
      updateFailed: 'विफल',
      close: 'बंद करें',
      toggleTip: 'Antigravity Enhanced (Ctrl+Shift+Alt+T)',
      quotaTitle: 'अकाउंट कोटा',
      quotaSyncing: 'कोटा सिंक हो रहा…',
      quotaLeft: '{pct}% शेष',
      quotaH5: '5 घंटे की सीमा',
      quotaWeekly: 'साप्ताहिक सीमा',
      ctxWindow: 'कॉन्टेक्स्ट विंडो',
      ctxFresh: 'नया इनपुट',
      ctxCacheRead: 'कैश रीड',
      ctxCacheWrite: 'कैश राइट',
      ctxThinking: 'विचार प्रक्रिया',
      ctxTools: 'टूल्स',
      ctxOutput: 'आउटपुट',
      ctxEstimated: 'अनुमानित कॉन्टेक्स्ट',
      ctxFree: 'खाली स्थान',
      ctxSession: 'सत्र और गति',
      ctxModel: 'मॉडल',
      ctxSpeed: 'गति',
      ctxCacheHit: 'कैश हिट',
      ctxTipSuffix: 'विवरण के लिए क्लिक करें',
    },
  };

  function normalizeLang(code) {
    return Object.prototype.hasOwnProperty.call(I18N, code) ? code : 'vi';
  }

  function el(tag, attrs, children) {
    const node = G.document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null) continue;
        if (k === 'className') node.className = v;
        else if (k === 'textContent') node.textContent = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
        else node.setAttribute(k, String(v));
      }
    }
    if (Array.isArray(children)) {
      for (const child of children) {
        if (child === null || child === undefined) continue;
        node.appendChild(typeof child === 'string' ? G.document.createTextNode(child) : child);
      }
    }
    return node;
  }

  function svgEl(tag, attrs, children) {
    const node = G.document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null) continue;
        if (k === 'className') node.setAttribute('class', String(v));
        else node.setAttribute(k, String(v));
      }
    }
    if (Array.isArray(children)) {
      for (const child of children) {
        if (child) node.appendChild(child);
      }
    }
    return node;
  }

  function detectBrand(text) {
    const src = String(text || '').trim();
    for (const rule of MODEL_BRAND_RULES) {
      if (rule.re.test(src)) {
        let ctx = rule.ctx;
        if (rule.id === 'claude' && /\b1m\b/i.test(src)) ctx = 1000000;
        else if (rule.id === 'openai' && /\b(?:gpt-5|codex)\b/i.test(src)) ctx = 400000;
        return { id: rule.id, label: rule.label, accent: rule.accent, ctx };
      }
    }
    return null;
  }

  function formatTokens(n) {
    const val = Math.max(0, Math.round(Number(n) || 0));
    if (val >= 1000000) {
      const m = val / 1000000;
      return Number.isInteger(m) ? `${m}M` : `${m.toFixed(1).replace(/\.0$/, '')}M`;
    }
    if (val >= 1000) {
      const k = val / 1000;
      return k >= 100 || Number.isInteger(k) ? `${Math.round(k)}K` : `${k.toFixed(1).replace(/\.0$/, '')}K`;
    }
    return String(val);
  }

  let gemGradSeq = 0;

  function buildBrandSvg(brandId) {
    if (brandId === 'gemini') {
      const seq = ++gemGradSeq;
      const clipId = `ag-gem-clip-${seq}`;
      const gTop = `ag-gem-top-${seq}`;
      const gLeft = `ag-gem-left-${seq}`;
      const gBot = `ag-gem-bot-${seq}`;
      const starPath =
        'M12 1.2C12.95 1.2 13.7 6.95 14.95 9.05C17.05 10.3 22.8 11.05 22.8 12C22.8 12.95 17.05 13.7 14.95 14.95C13.7 17.05 12.95 22.8 12 22.8C11.05 22.8 10.3 17.05 9.05 14.95C6.95 13.7 1.2 12.95 1.2 12C1.2 11.05 6.95 10.3 9.05 9.05C10.3 6.95 11.05 1.2 12 1.2Z';
      return svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
        svgEl('defs', null, [
          svgEl('clipPath', { id: clipId }, [svgEl('path', { d: starPath })]),
          svgEl('radialGradient', { id: gTop, cx: '0.5', cy: '0.12', r: '0.58' }, [
            svgEl('stop', { offset: '0%', 'stop-color': '#EA4335' }),
            svgEl('stop', { offset: '100%', 'stop-color': '#EA4335', 'stop-opacity': '0' }),
          ]),
          svgEl('radialGradient', { id: gLeft, cx: '0.12', cy: '0.5', r: '0.58' }, [
            svgEl('stop', { offset: '0%', 'stop-color': '#FBBC04' }),
            svgEl('stop', { offset: '100%', 'stop-color': '#FBBC04', 'stop-opacity': '0' }),
          ]),
          svgEl('radialGradient', { id: gBot, cx: '0.5', cy: '0.88', r: '0.58' }, [
            svgEl('stop', { offset: '0%', 'stop-color': '#34A853' }),
            svgEl('stop', { offset: '100%', 'stop-color': '#34A853', 'stop-opacity': '0' }),
          ]),
        ]),
        svgEl('g', { 'clip-path': `url(#${clipId})` }, [
          svgEl('rect', { x: '0', y: '0', width: '24', height: '24', fill: '#4285F4' }),
          svgEl('rect', { x: '0', y: '0', width: '24', height: '24', fill: `url(#${gTop})` }),
          svgEl('rect', { x: '0', y: '0', width: '24', height: '24', fill: `url(#${gLeft})` }),
          svgEl('rect', { x: '0', y: '0', width: '24', height: '24', fill: `url(#${gBot})` }),
        ]),
      ]);
    }
    if (brandId === 'claude') {
      return svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
        svgEl('path', {
          d: 'M12.1 1.6l.95 7.45 4.8-5.7 1.3 1-4.3 6.2 6.85-2.75.6 1.55-7.05 2.05 6.85 2.9-.7 1.5-6.6-3.45 4.1 6.3-1.4.9-4.55-6-.95 7.6-1.65-.1.95-7.55-4.75 5.65-1.35-1.05 4.4-6.15-6.95 2.6-.55-1.55 7.1-2-6.8-2.95.65-1.5 6.65 3.45-4.05-6.3 1.4-.9 4.5 6 .9-7.55z',
          fill: '#D97757',
        }),
      ]);
    }
    if (brandId === 'openai') {
      return svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
        svgEl('path', {
          d: 'M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z',
          fill: 'currentColor',
        }),
      ]);
    }
    if (brandId === 'deepseek') {
      return svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
        svgEl('circle', { cx: '12', cy: '12', r: '9.5', fill: '#4D6BFE' }),
        svgEl('path', {
          d: 'M7 13.5C8.5 9.5 14 7.5 17.5 10C15 11 13.5 13.5 13 16.5C10.5 16.5 8.2 15.3 7 13.5Z',
          fill: '#FFFFFF',
        }),
      ]);
    }
    if (brandId === 'qwen') {
      return svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
        svgEl('path', {
          d: 'M12 2.5L20.5 7.25V16.75L12 21.5L3.5 16.75V7.25L12 2.5Z',
          fill: 'rgba(99,102,241,0.18)',
          stroke: '#818CF8',
          'stroke-width': '1.9',
        }),
        svgEl('circle', { cx: '12', cy: '11.5', r: '3.6', fill: 'none', stroke: '#C7D2FE', 'stroke-width': '1.9' }),
        svgEl('line', { x1: '14.5', y1: '14', x2: '17.2', y2: '16.8', stroke: '#C7D2FE', 'stroke-width': '1.9', 'stroke-linecap': 'round' }),
      ]);
    }
    if (brandId === 'llama') {
      return svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
        svgEl('path', {
          d: 'M4.5 13.5C4.5 9.8 7 7.5 9.4 7.5C11.4 7.5 12.2 9.4 12.8 11.1C13.5 9.3 14.7 7.5 16.7 7.5C18.9 7.5 20.5 9.8 20.5 13.2C20.5 15.8 18.9 17.2 17 17.2C14.8 17.2 13.5 15.1 12.5 13.2C11.5 15.1 10.2 17.2 8 17.2C5.9 17.2 4.5 15.8 4.5 13.5Z',
          fill: 'none',
          stroke: '#3B82F6',
          'stroke-width': '2.1',
          'stroke-linejoin': 'round',
        }),
      ]);
    }
    if (brandId === 'grok') {
      return svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
        svgEl('circle', { cx: '12', cy: '12', r: '8.5', fill: 'none', stroke: '#E2E8F0', 'stroke-width': '1.8' }),
        svgEl('line', { x1: '6.5', y1: '17.5', x2: '17.5', y2: '6.5', stroke: '#F8FAFC', 'stroke-width': '2.1', 'stroke-linecap': 'round' }),
      ]);
    }
    if (brandId === 'mistral') {
      return svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
        svgEl('rect', { x: '3', y: '4', width: '5', height: '4', fill: '#FBBF24' }),
        svgEl('rect', { x: '16', y: '4', width: '5', height: '4', fill: '#FBBF24' }),
        svgEl('rect', { x: '3', y: '9', width: '18', height: '4', fill: '#F97316' }),
        svgEl('rect', { x: '3', y: '14', width: '6', height: '5', fill: '#EA580C' }),
        svgEl('rect', { x: '15', y: '14', width: '6', height: '5', fill: '#EA580C' }),
      ]);
    }
    return svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
      svgEl('circle', { cx: '12', cy: '12', r: '7', fill: 'none', stroke: '#94A3B8', 'stroke-width': '2' }),
      svgEl('circle', { cx: '12', cy: '12', r: '2.5', fill: '#94A3B8' }),
    ]);
  }

  const SETTINGS_GEAR_PATH =
    'M10.56 4.69 L10.56 2.1 Q10.71 1.73 11.22 1.68 L12.78 1.68 Q13.29 1.73 13.44 2.1 L13.44 4.69 A7.45 7.45 0 0 1 16.15 5.81 L17.98 3.98 Q18.35 3.83 18.75 4.15 L19.85 5.25 Q20.17 5.65 20.02 6.02 L18.19 7.85 A7.45 7.45 0 0 1 19.31 10.56 L21.9 10.56 Q22.27 10.71 22.32 11.22 L22.32 12.78 Q22.27 13.29 21.9 13.44 L19.31 13.44 A7.45 7.45 0 0 1 18.19 16.15 L20.02 17.98 Q20.17 18.35 19.85 18.75 L18.75 19.85 Q18.35 20.17 17.98 20.02 L16.15 18.19 A7.45 7.45 0 0 1 13.44 19.31 L13.44 21.9 Q13.29 22.27 12.78 22.32 L11.22 22.32 Q10.71 22.27 10.56 21.9 L10.56 19.31 A7.45 7.45 0 0 1 7.85 18.19 L6.02 20.02 Q5.65 20.17 5.25 19.85 L4.15 18.75 Q3.83 18.35 3.98 17.98 L5.81 16.15 A7.45 7.45 0 0 1 4.69 13.44 L2.1 13.44 Q1.73 13.29 1.68 12.78 L1.68 11.22 Q1.73 10.71 2.1 10.56 L4.69 10.56 A7.45 7.45 0 0 1 5.81 7.85 L3.98 6.02 Q3.83 5.65 4.15 5.25 L5.25 4.15 Q5.65 3.83 6.02 3.98 L7.85 5.81 A7.45 7.45 0 0 1 10.56 4.69 Z M12 8.4A3.6 3.6 0 1 0 12 15.6A3.6 3.6 0 1 0 12 8.4Z';

  function buildAnimatedGearMark(size, className = 'fab-gear') {
    return svgEl(
      'svg',
      {
        className,
        'data-icon': 'settings-gear',
        width: String(size),
        height: String(size),
        viewBox: '0 0 24 24',
        'aria-hidden': 'true',
      },
      [
        svgEl('path', {
          d: SETTINGS_GEAR_PATH,
          fill: 'currentColor',
          'fill-rule': 'evenodd',
        }),
      ]
    );
  }

  function buildPrismaticAMark(size, extraClass = '') {
    const gradId = `ag-qp-a-grad-${++gemGradSeq}`;
    return svgEl(
      'svg',
      {
        className: extraClass || 'head-logo',
        width: String(size),
        height: String(size),
        viewBox: '0 0 180 180',
        fill: 'none',
        'aria-hidden': 'true',
        'data-icon': 'prismatic-a',
      },
      [
        svgEl('defs', null, [
          svgEl('linearGradient', { id: gradId, x1: '20', y1: '26', x2: '160', y2: '154', gradientUnits: 'userSpaceOnUse' }, [
            svgEl('stop', { offset: '0%', 'stop-color': '#4285F4' }),
            svgEl('stop', { offset: '34%', 'stop-color': '#EA4335' }),
            svgEl('stop', { offset: '68%', 'stop-color': '#FBBC05' }),
            svgEl('stop', { offset: '100%', 'stop-color': '#34A853' }),
          ]),
        ]),
        svgEl('path', {
          d: 'M144.248 149.062C151.748 154.688 162.998 150.938 152.685 140.625C121.748 110.625 128.31 28.125 89.8727 28.125C51.4352 28.125 57.9977 110.625 27.0602 140.625C15.8102 151.875 27.9977 154.688 35.4977 149.062C64.5602 129.375 62.6852 94.6875 89.8727 94.6875C117.06 94.6875 115.185 129.375 144.248 149.062Z',
          fill: `url(#${gradId})`,
        }),
      ]
    );
  }

  function buildGoogleSparkMark(size, animated = false) {
    if (animated) {
      const gradId = `ag-fab-grad-${++gemGradSeq}`;
      return svgEl('svg', { className: 'fab-spark', width: String(size), height: String(size), viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
        svgEl('defs', null, [
          svgEl('linearGradient', { id: gradId, x1: '0%', y1: '0%', x2: '100%', y2: '100%', gradientUnits: 'objectBoundingBox' }, [
            svgEl('stop', { offset: '0%', 'stop-color': '#4285F4' }),
            svgEl('stop', { offset: '25%', 'stop-color': '#EA4335' }),
            svgEl('stop', { offset: '50%', 'stop-color': '#FBBC04' }),
            svgEl('stop', { offset: '75%', 'stop-color': '#34A853' }),
            svgEl('stop', { offset: '100%', 'stop-color': '#4285F4' }),
            svgEl('animateTransform', {
              attributeName: 'gradientTransform',
              type: 'rotate',
              from: '0 0.5 0.5',
              to: '360 0.5 0.5',
              dur: '5s',
              repeatCount: 'indefinite',
            }),
          ]),
        ]),
        svgEl('path', {
          d: 'M12 2L14.6 9.4L22 12L14.6 14.6L12 22L9.4 14.6L2 12L9.4 9.4L12 2Z',
          fill: `url(#${gradId})`,
        }),
      ]);
    }
    return svgEl('svg', { width: String(size), height: String(size), viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
      svgEl('path', {
        d: 'M12 2L14.6 9.4L22 12L14.6 14.6L12 22L9.4 14.6L2 12L9.4 9.4L12 2Z',
        fill: '#4285F4',
      }),
      svgEl('path', { d: 'M12 2L14.6 9.4L12 12V2Z', fill: '#EA4335' }),
      svgEl('path', { d: 'M2 12L9.4 9.4L12 12H2Z', fill: '#FBBC04' }),
      svgEl('path', { d: 'M12 12L14.6 14.6L12 22V12Z', fill: '#34A853' }),
    ]);
  }

  function loadSyncedQuota() {
    try {
      const raw = G.localStorage?.getItem(SYNCED_QUOTA_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.version === 2 && parsed.buckets && typeof parsed.buckets === 'object') {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  let state = {
    config: null,
    compiledCss: '',
    vault: [],
    desktopWallpaper: null,
    updateStatus: null,
    studioUrl: 'http://127.0.0.1:19420',
    mediaBlobUrl: '',
    drawerOpen: false,
    drawerTab: 'theme',
    wpMenuOpen: false,
    langMenuOpen: false,
    wallpaperStatus: 'off',
    wallpaperRevealed: false,
    activeMediaKey: '',
    objectUrls: [],
    mediaBlobs: new Map(),
    pendingBlobs: new Map(),
    httpMediaFailed: new Set(),
    transcriptTokens: null,
    transcriptBreakdown: null,
    transcriptMeta: null,
    transcriptSpeed: null,
    transcriptConvId: '',
    lastTranscriptFetchAt: 0,
    liveTokPerSec: null,
    isStreamingNow: false,
    streamLastLen: 0,
    streamLastTs: 0,
    contextPopoverOpen: false,
    ctxExpandSession: false,
    syncedQuota: loadSyncedQuota(),
  };

  const DIRTY_HOST = 1 << 0;
  const DIRTY_HOLE = 1 << 1;
  const DIRTY_MENU = 1 << 2;
  const DIRTY_COMPOSER = 1 << 3;
  const DIRTY_TELEMETRY = 1 << 4;
  const DIRTY_FRAMING = 1 << 5;
  const DIRTY_TERMINAL = 1 << 6;
  const DIRTY_FRAME_MASK = DIRTY_HOST | DIRTY_HOLE | DIRTY_FRAMING | DIRTY_MENU | DIRTY_TERMINAL;
  const OWN_ANCESTOR_SEL = `#${PANEL_HOST_ID},#ag-atelier-home-stats-host,#${TELEMETRY_WRAP_ID},#${BELOW_COMPOSER_BAR_ID},#${CONTEXT_POPOVER_ID},#${MODEL_QUOTA_BAR_ID},.ag-atelier-inline-drawer,#${WALLPAPER_ID}`;
  const XTERM_ANCESTOR_SEL = '.xterm,[class*="xterm"]';
  const TERMINAL_ANCESTOR_SEL = '.xterm,[class*="xterm"],[data-testid^="terminal-"],[data-testid*="terminal"]';
  const TERMINAL_PRESENT_SEL = '.xterm,[data-testid="terminal-tab-surface"],[data-testid="terminal-active"]';
  const MENU_CONTAINER_SEL = '[data-testid="model-selector-panel"],[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper],.agy-fastpick,.atelier-model-menu';
  const HOLE_OBS_SEL = '[data-main-content-body],[data-side-panel-body],[data-browser-hole],[data-side-panel-body="true"] .browser-hole-ancestor,[data-testid="aux-pane-split"]';

  let isDestroyed = false;
  let baseObserversAttached = false;
  let bodyObserversAttached = false;
  let hydrationScheduled = false;
  const bootStartedAt = Date.now();
  let lastAppliedCss = '';
  let lastBootCacheSig = '';
  let lastFramingSig = '';
  let lastFramingMediaNode = null;
  let wpRevealFallbackTimer = null;
  let bodyReadyObserver = null;
  let bodyReadyDclAttached = false;
  const bodyReadyQueue = new Set();
  let styleObserver = null;
  let domObserver = null;
  let triggerObserver = null;
  const observedModelTriggers = new WeakSet();
  let isMutatingModelLogos = false;
  let holeResizeObserver = null;
  const observedHoleTargets = new Set();
  let lastHasHole = false;
  let holeTrackUntil = 0;
  let holeStableFrames = 0;
  let lastClipPath = '';
  let lastWpTopPx = null;
  let auxAnimSplit = null;
  let auxAnimMode = '';
  let auxAnimTimer = null;
  let auxAnimEndTarget = null;
  let auxAnimEndHandler = null;
  let auxSashDragSplit = null;
  let lastDockedState = null;
  let lastCtxMeterSig = '';
  let lastHomeStatsSig = '';
  let wpSwapSeq = 0;
  const spriteControllers = new WeakMap();
  const activeSpriteControllers = new Set();
  const managedTimers = new Set();
  let streamIdleTimer = null;
  let pendingDirtyFlags = 0;
  let deferredWhileHidden = 0;
  let composerFlushDue = false;
  let syncRafId = 0;
  let syncRafPending = false;
  let syncDebounceTimer = null;
  let telemetryTimer = null;
  let lastTelemetryRunAt = 0;
  let pointerMoveAttached = false;
  let quotaSyncInFlight = false;
  let lastQuotaAttemptAt = 0;
  let selectionInFlight = false;
  let activeProbePromise = null;
  let quotaBucketTab = '';
  let expandedDrawerKey = '';
  let drawerTouchedThisOpen = false;
  let lastModelMenuOpen = false;
  const discoveredEffortLevels = new Map();
  let discoveredOrchModels = null;
  let orchSelectedModel = '';
  let orchSelectedEffort = '';
  const boundRowClicks = new WeakSet();
  let mediaQueryList = null;
  let eventSource = null;
  let currentEventUrl = '';
  let audioEventSource = null;
  let currentAudioStreamUrl = '';
  let lastAudioFrame = null;
  let activeSceneLiveCtrl = null;
  let activeWebIframe = null;
  let audioOverlayCtrl = null;
  const webIframeAudioListeners = new WeakMap();
  let panelHost = null;
  let panelShadow = null;
  let launcherBtn = null;
  let drawerEl = null;
  let isDraggingQuickSlider = false;
  let sliderCommitTimer = null;
  let studioLaunchState = 'idle';
  let studioToastTimer = null;
  let updateActionState = 'idle';
  let updateErrorTimer = null;

  function rafSchedule(fn) {
    return typeof G.requestAnimationFrame === 'function' ? G.requestAnimationFrame(fn) : setTimeout(fn, 16);
  }

  function rafCancel(id) {
    if (!id) return;
    if (typeof G.cancelAnimationFrame === 'function') G.cancelAnimationFrame(id);
    else clearTimeout(id);
  }

  function setManagedTimeout(fn, ms) {
    if (isDestroyed) return null;
    const id = setTimeout(() => {
      managedTimers.delete(id);
      if (!isDestroyed) fn();
    }, ms);
    managedTimers.add(id);
    return id;
  }

  function clearManagedTimer(id) {
    if (!id) return;
    clearTimeout(id);
    managedTimers.delete(id);
  }

  function flushBodyReady() {
    if (isDestroyed || !G.document.body) return;
    if (bodyReadyObserver) {
      bodyReadyObserver.disconnect();
      bodyReadyObserver = null;
    }
    if (bodyReadyDclAttached) {
      G.document.removeEventListener('DOMContentLoaded', flushBodyReady);
      bodyReadyDclAttached = false;
    }
    const callbacks = Array.from(bodyReadyQueue);
    bodyReadyQueue.clear();
    for (const fn of callbacks) {
      if (isDestroyed) break;
      try {
        fn(G.document.body);
      } catch {
        // Isolate early-boot callback failures
      }
    }
  }

  function whenBodyReady(fn) {
    if (isDestroyed || typeof fn !== 'function') return;
    if (G.document.body) {
      fn(G.document.body);
      return;
    }
    bodyReadyQueue.add(fn);
    if (!bodyReadyDclAttached) {
      bodyReadyDclAttached = true;
      G.document.addEventListener('DOMContentLoaded', flushBodyReady, { once: true });
    }
    if (!bodyReadyObserver && typeof G.MutationObserver === 'function' && G.document.documentElement) {
      bodyReadyObserver = new G.MutationObserver(() => {
        if (G.document.body) flushBodyReady();
      });
      bodyReadyObserver.observe(G.document.documentElement, { childList: true });
    }
  }

  function utf8ByteLength(str) {
    const s = String(str || '');
    if (typeof G.TextEncoder === 'function') {
      try {
        return new G.TextEncoder().encode(s).length;
      } catch {
        // Fallback to manual UTF-8 count
      }
    }
    let bytes = 0;
    for (let i = 0; i < s.length; i++) {
      const code = s.charCodeAt(i);
      if (code < 0x80) bytes += 1;
      else if (code < 0x800) bytes += 2;
      else if (code >= 0xd800 && code <= 0xdbff) {
        bytes += 4;
        i++;
      } else {
        bytes += 3;
      }
    }
    return bytes;
  }

  function sanitizeBootBgColor(val) {
    const s = String(val || '').trim();
    if (!s || s.length > 64) return '';
    return /^(?:#[0-9a-f]{3,8}|(?:rgba?|hsla?)\([^;{}<>]+\))$/i.test(s) ? s : '';
  }

  function resolveWallpaperBgColor(cssText, hostTheme) {
    const fallback = hostTheme === 'light' ? '#F3F6FB' : '#090D16';
    try {
      const css = String(cssText || '');
      if (css) {
        const blockRe =
          hostTheme === 'light'
            ? /\[data-ag-atelier-host-theme="light"\][^{]*\{([^}]*)\}/i
            : /\[data-ag-atelier-host-theme="dark"\][^{]*\{([^}]*)\}/i;
        const blockMatch = blockRe.exec(css);
        const scope = blockMatch ? blockMatch[1] : css;
        const bgMatch = /--(?:body-background|background)\s*:\s*([^;}\n]+)/i.exec(scope);
        if (bgMatch) {
          const clean = sanitizeBootBgColor(bgMatch[1].replace(/\s*!important\s*$/i, ''));
          if (clean) return clean;
        }
      }
      const html = G.document?.documentElement;
      if (html && typeof G.getComputedStyle === 'function') {
        const cs = G.getComputedStyle(html);
        const computed = sanitizeBootBgColor(
          cs.getPropertyValue('--body-background') || cs.getPropertyValue('--background')
        );
        if (computed) return computed;
      }
    } catch {
      // Ignore computed style failures during document_start
    }
    return fallback;
  }

  function saveBootCache() {
    const cfg = state.config;
    if (!cfg) return;
    const hostThemeAttr = resolveEffectiveAppearance();
    const themeEnabled = Boolean(cfg.theme?.enabled);
    const wallpaperOn = Boolean(cfg.wallpaper?.enabled && getActiveWallpaper());
    const compiledCss = typeof state.compiledCss === 'string' ? state.compiledCss : '';
    const wallpaperBgColor = resolveWallpaperBgColor(compiledCss, hostThemeAttr);

    const html = G.document?.documentElement;
    if (html && wallpaperBgColor && html.style.getPropertyValue('--atelier-boot-bg') !== wallpaperBgColor) {
      html.style.setProperty('--atelier-boot-bg', wallpaperBgColor);
    }

    const sig = `${themeEnabled ? 1 : 0}|${wallpaperOn ? 1 : 0}|${hostThemeAttr}|${wallpaperBgColor}|${compiledCss}`;
    if (lastBootCacheSig === sig) {
      try {
        if (G.localStorage?.getItem(BOOT_CACHE_STORAGE_KEY)) return;
      } catch {
        return;
      }
    }

    const snapshot = {
      compiledCss,
      hostThemeAttr,
      themeEnabled,
      wallpaperOn,
      wallpaperBgColor,
      savedAt: Date.now(),
    };

    try {
      let raw = JSON.stringify(snapshot);
      if (utf8ByteLength(raw) > BOOT_CACHE_MAX_BYTES) {
        const customIdx = compiledCss.indexOf('/* User Custom CSS */');
        if (customIdx > 0) {
          snapshot.compiledCss = compiledCss.slice(0, customIdx).trimEnd();
          raw = JSON.stringify(snapshot);
        }
      }
      if (utf8ByteLength(raw) > BOOT_CACHE_MAX_BYTES) {
        return;
      }
      G.localStorage?.setItem(BOOT_CACHE_STORAGE_KEY, raw);
      lastBootCacheSig = sig;
    } catch {
      // Ignore storage quota or opaque-origin errors
    }
  }

  function hydrateFromBootCache() {
    try {
      const raw = G.localStorage?.getItem(BOOT_CACHE_STORAGE_KEY);
      if (!raw || utf8ByteLength(raw) > BOOT_CACHE_MAX_BYTES) return false;
      const snap = JSON.parse(raw);
      if (!snap || typeof snap !== 'object') return false;

      const html = G.document?.documentElement;
      const compiledCss = typeof snap.compiledCss === 'string' ? snap.compiledCss : '';
      const hostThemeAttr =
        snap.hostThemeAttr === 'light' || snap.hostThemeAttr === 'dark'
          ? snap.hostThemeAttr
          : detectHostTheme();
      const bg = sanitizeBootBgColor(snap.wallpaperBgColor);

      if (compiledCss) {
        ensureThemeStyle(compiledCss);
      }
      if (html) {
        if (snap.themeEnabled) {
          if (html.getAttribute('data-ag-atelier') !== 'on') {
            html.setAttribute('data-ag-atelier', 'on');
          }
        }
        if (html.getAttribute('data-ag-atelier-host-theme') !== hostThemeAttr) {
          html.setAttribute('data-ag-atelier-host-theme', hostThemeAttr);
        }
        if (bg && html.style.getPropertyValue('--atelier-boot-bg') !== bg) {
          html.style.setProperty('--atelier-boot-bg', bg);
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  function syncPointerMoveListener() {
    let needsPointer = false;
    for (const ctrl of activeSpriteControllers) {
      if (typeof ctrl.setMouse === 'function') {
        needsPointer = true;
        break;
      }
    }
    if (needsPointer && !pointerMoveAttached && !isDestroyed) {
      G.addEventListener('pointermove', onGlobalPointerMove, { passive: true });
      pointerMoveAttached = true;
    } else if (!needsPointer && pointerMoveAttached) {
      G.removeEventListener('pointermove', onGlobalPointerMove);
      pointerMoveAttached = false;
    }
  }

  function flushDirtyFlags(mask) {
    if (isDestroyed) return;
    const toRun = pendingDirtyFlags & mask;
    if (!toRun) return;
    if (G.document.hidden) {
      deferredWhileHidden |= toRun;
      pendingDirtyFlags &= ~toRun;
      if (toRun & DIRTY_COMPOSER) composerFlushDue = false;
      return;
    }
    pendingDirtyFlags &= ~toRun;
    if (toRun & DIRTY_COMPOSER) composerFlushDue = false;

    if (toRun & DIRTY_HOST) {
      syncHostAttributes(Boolean(toRun & DIRTY_HOLE));
    } else if (toRun & DIRTY_HOLE) {
      syncBrowserHoleCutout(true);
    } else if (toRun & DIRTY_TERMINAL) {
      syncSidePanelStates();
    }
    if (toRun & DIRTY_FRAMING) {
      syncWallpaperFraming();
    }
    if (toRun & DIRTY_MENU) {
      syncModelLogos(true);
      syncModelMenuQuota();
      syncAnimatedTurbo();
    }
    if (toRun & DIRTY_COMPOSER) {
      syncAnimatedAppLogo();
      if (!(toRun & DIRTY_MENU)) {
        syncAnimatedTurbo();
        syncModelLogos(false);
      }
      syncComposerScrimCleanup();
    }
    if (toRun & DIRTY_TELEMETRY) {
      lastTelemetryRunAt = Date.now();
      syncLiveSpeed();
      syncContextMeter();
    }
  }

  function requestSyncFrame() {
    if (syncRafPending || isDestroyed) return;
    syncRafPending = true;
    const id = rafSchedule(() => {
      syncRafPending = false;
      syncRafId = 0;
      let mask = DIRTY_FRAME_MASK;
      if (composerFlushDue) {
        composerFlushDue = false;
        mask |= DIRTY_COMPOSER;
      }
      flushDirtyFlags(mask);
    });
    if (syncRafPending) syncRafId = id;
  }

  function scheduleSync(flags, options = {}) {
    if (isDestroyed || !flags) return;
    if (G.document.hidden) {
      deferredWhileHidden |= flags | pendingDirtyFlags;
      pendingDirtyFlags = 0;
      composerFlushDue = false;
      if (syncRafId || syncRafPending) {
        rafCancel(syncRafId);
        syncRafId = 0;
        syncRafPending = false;
      }
      if (syncDebounceTimer) {
        clearTimeout(syncDebounceTimer);
        syncDebounceTimer = null;
      }
      if (telemetryTimer) {
        clearTimeout(telemetryTimer);
        telemetryTimer = null;
      }
      return;
    }

    pendingDirtyFlags |= flags;

    if (options.immediate) {
      if (flags & DIRTY_COMPOSER) {
        composerFlushDue = false;
        if (syncDebounceTimer) {
          clearTimeout(syncDebounceTimer);
          syncDebounceTimer = null;
        }
      }
      flushDirtyFlags(flags);
      return;
    }

    if (pendingDirtyFlags & DIRTY_FRAME_MASK) {
      requestSyncFrame();
    }

    if (flags & DIRTY_COMPOSER) {
      const hydrating = Date.now() - bootStartedAt < 2500 && !isShellHydrated();
      const delay = typeof options.delayMs === 'number' ? options.delayMs : hydrating ? 40 : 160;
      if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
      syncDebounceTimer = setTimeout(() => {
        syncDebounceTimer = null;
        if (isDestroyed || G.document.hidden) return;
        composerFlushDue = true;
        requestSyncFrame();
      }, delay);
    }

    if (pendingDirtyFlags & DIRTY_TELEMETRY) {
      if (!telemetryTimer) {
        const hydrating = Date.now() - bootStartedAt < 2500 && !isShellHydrated();
        const elapsed = Date.now() - lastTelemetryRunAt;
        const wait = hydrating ? 50 : elapsed >= 900 ? 180 : Math.max(120, 900 - elapsed);
        telemetryTimer = setTimeout(() => {
          telemetryTimer = null;
          flushDirtyFlags(DIRTY_TELEMETRY);
        }, wait);
      }
    }
  }

  function hasMediaBlob(key) {
    return state.mediaBlobs.has(key);
  }

  function findMediaBlobUrl(wpId, relPath) {
    const exact = relPath ? `${wpId}:${relPath}` : '';
    if (exact && state.mediaBlobs.has(exact)) return state.mediaBlobs.get(exact);
    const prefix = `${wpId}:${relPath}:`;
    for (const [k, url] of state.mediaBlobs.entries()) {
      if (k === wpId || k.startsWith(prefix)) return url;
    }
    return '';
  }

  function beginMediaBlob(key, mimeType) {
    state.pendingBlobs.set(key, { mimeType: mimeType || 'application/octet-stream', chunks: [] });
  }

  function appendMediaBlobChunk(key, b64) {
    const entry = state.pendingBlobs.get(key);
    if (!entry || !b64) return;
    const bin = G.atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    entry.chunks.push(bytes);
  }

  function finishMediaBlob(key) {
    const entry = state.pendingBlobs.get(key);
    state.pendingBlobs.delete(key);
    if (!entry) return '';
    const prev = state.mediaBlobs.get(key);
    if (prev) {
      try {
        G.URL.revokeObjectURL(prev);
      } catch {
        // Ignore
      }
    }
    const blob = new G.Blob(entry.chunks, { type: entry.mimeType });
    const url = G.URL.createObjectURL(blob);
    state.mediaBlobs.set(key, url);
    state.objectUrls.push(url);
    return url;
  }

  function detectHostTheme() {
    const html = G.document.documentElement;
    const body = G.document.body;
    const check = (node) => {
      if (!node) return null;
      const cls = node.className || '';
      const dt = node.getAttribute('data-theme') || '';
      if (/\b(light|light-theme|theme-light)\b/i.test(cls) || /light/i.test(dt)) return 'light';
      if (/\b(dark|dark-theme|theme-dark)\b/i.test(cls) || /dark/i.test(dt)) return 'dark';
      return null;
    };
    const found = check(body) || check(html);
    if (found) return found;
    if (G.matchMedia && G.matchMedia('(prefers-color-scheme: light)').matches) return 'light';
    return 'dark';
  }

  function resolveEffectiveAppearance() {
    const cfgTheme = state.config?.theme;
    if (cfgTheme?.enabled) {
      if (cfgTheme.mode === 'light') return 'light';
      if (cfgTheme.mode === 'dark') return 'dark';
    }
    return detectHostTheme();
  }

  function collectBrowserHoleRects() {
    let nodes = Array.from(G.document.querySelectorAll('[data-browser-hole]:not([data-browser-hole="false"])'));
    if (nodes.length === 0) {
      // Antigravity WebContentsView built-in browser panes mount their viewport inside a nested .browser-hole-ancestor
      const nestedAncestors = Array.from(
        G.document.querySelectorAll('[data-side-panel-body="true"] .browser-hole-ancestor, [data-main-content-body] .browser-hole-ancestor')
      );
      nodes = nestedAncestors.filter(
        (el) => !nestedAncestors.some((other) => other !== el && typeof el.contains === 'function' && el.contains(other))
      );
    }
    if (nodes.length === 0) {
      nodes = Array.from(
        G.document.querySelectorAll('[data-side-panel-body][data-has-browser-hole="true"], [data-main-content-body][data-has-browser-hole="true"]')
      );
    }

    const raw = [];
    for (const node of nodes) {
      if (!node || typeof node.getBoundingClientRect !== 'function') continue;
      const r = node.getBoundingClientRect();
      if (r.width > 4 && r.height > 4) {
        raw.push({
          left: Math.round(r.left),
          top: Math.round(r.top),
          right: Math.round(r.right),
          bottom: Math.round(r.bottom),
        });
      }
    }

    // Drop rects completely contained inside another measured hole rect
    return raw.filter((a, i) => {
      for (let j = 0; j < raw.length; j++) {
        if (i === j) continue;
        const b = raw[j];
        if (b.left <= a.left && b.top <= a.top && b.right >= a.right && b.bottom >= a.bottom) {
          if (b.left !== a.left || b.top !== a.top || b.right !== a.right || b.bottom !== a.bottom || j < i) {
            return false;
          }
        }
      }
      return true;
    });
  }

  function refreshHoleResizeObservations() {
    if (!holeResizeObserver) return;
    for (const node of Array.from(observedHoleTargets)) {
      if (!node || !node.isConnected) {
        try {
          holeResizeObserver.unobserve(node);
        } catch {
          // Ignore
        }
        observedHoleTargets.delete(node);
      }
    }
    const candidates = G.document.querySelectorAll(HOLE_OBS_SEL);
    for (const node of candidates) {
      if (node && !observedHoleTargets.has(node)) {
        observedHoleTargets.add(node);
        try {
          holeResizeObserver.observe(node);
        } catch {
          // Ignore
        }
      }
    }
  }

  function syncSidePanelStates() {
    const sideBodies = G.document.querySelectorAll('[data-side-panel-body="true"]');
    for (const sideBody of sideBodies) {
      if (!sideBody || !sideBody.querySelector) continue;
      const hasTerm = Boolean(sideBody.querySelector(TERMINAL_PRESENT_SEL));
      if (hasTerm) {
        if (sideBody.getAttribute('data-ag-atelier-has-terminal') !== '1') {
          sideBody.setAttribute('data-ag-atelier-has-terminal', '1');
        }
      } else if (sideBody.hasAttribute('data-ag-atelier-has-terminal')) {
        sideBody.removeAttribute('data-ag-atelier-has-terminal');
      }

      const bodyHasHole =
        G.document.body &&
        (G.document.body.getAttribute('data-has-browser-hole') === 'true' ||
          G.document.body.getAttribute('data-has-drawer-browser-hole') === 'true');
      const hasSideHole = Boolean(
        bodyHasHole &&
          (sideBody.querySelector('[data-browser-hole="true"], [data-has-browser-hole="true"], .browser-hole-ancestor') ||
            sideBody.getAttribute('data-has-browser-hole') === 'true')
      );
      if (hasSideHole) {
        if (sideBody.getAttribute('data-ag-atelier-side-hole') !== '1') {
          sideBody.setAttribute('data-ag-atelier-side-hole', '1');
        }
      } else if (sideBody.hasAttribute('data-ag-atelier-side-hole')) {
        sideBody.removeAttribute('data-ag-atelier-side-hole');
      }
    }

    const activeAuxWraps = new Set();
    for (const btn of G.document.querySelectorAll('[data-testid="toggle-aux-sidebar"]')) {
      const wrap = btn?.parentElement;
      if (wrap && wrap.tagName === 'DIV') {
        activeAuxWraps.add(wrap);
        if (wrap.getAttribute('data-ag-atelier-aux-toggle-wrap') !== '1') {
          wrap.setAttribute('data-ag-atelier-aux-toggle-wrap', '1');
        }
      }
    }
    for (const stale of G.document.querySelectorAll('[data-ag-atelier-aux-toggle-wrap="1"]')) {
      if (!activeAuxWraps.has(stale)) stale.removeAttribute('data-ag-atelier-aux-toggle-wrap');
    }

    const activeStrips = new Set();
    for (const newTabBtn of G.document.querySelectorAll('[data-testid="side-panel-new-tab-button"]')) {
      const strip = newTabBtn?.closest?.('.agy-layout-vars.shrink-0');
      if (strip) {
        activeStrips.add(strip);
        if (strip.getAttribute('data-ag-atelier-side-strip') !== '1') {
          strip.setAttribute('data-ag-atelier-side-strip', '1');
        }
      }
    }
    for (const stale of G.document.querySelectorAll('[data-ag-atelier-side-strip="1"]')) {
      if (!activeStrips.has(stale)) stale.removeAttribute('data-ag-atelier-side-strip');
    }
  }

  function measureWallpaperTopOffset() {
    const topBar = G.document.querySelector('.agy-shell > .shrink-0.flex.bg-sidebar');
    if (!topBar || typeof topBar.getBoundingClientRect !== 'function') return 0;
    try {
      const rect = topBar.getBoundingClientRect();
      if (!rect) return 0;
      const h = Number(rect.height);
      const b = Number(rect.bottom);
      if (Number.isFinite(h) && h >= 16 && h <= 64 && Number.isFinite(b) && b > 0) {
        return Math.round(b);
      }
    } catch {
      // Ignore layout read errors in headless/mock environments
    }
    return 0;
  }

  function syncWallpaperTopOffset(wpRoot = null) {
    const wpTop = measureWallpaperTopOffset();
    const pxVal = `${wpTop}px`;
    const html = G.document.documentElement;
    if (lastWpTopPx !== wpTop) {
      lastWpTopPx = wpTop;
      if (html && html.style.getPropertyValue('--atelier-wp-top') !== pxVal) {
        html.style.setProperty('--atelier-wp-top', pxVal);
      }
    }
    const rootNode = wpRoot || G.document.getElementById(WALLPAPER_ID);
    if (rootNode && rootNode.style.getPropertyValue('--atelier-wp-top') !== pxVal) {
      rootNode.style.setProperty('--atelier-wp-top', pxVal);
    }
    return wpTop;
  }

  function syncBrowserHoleCutout(refreshObservations = false) {
    const html = G.document.documentElement;
    const body = G.document.body;
    const wpRoot = G.document.getElementById(WALLPAPER_ID);
    const hasHole =
      body &&
      (body.getAttribute('data-has-browser-hole') === 'true' ||
        body.getAttribute('data-has-drawer-browser-hole') === 'true');
    const holeStateChanged = Boolean(hasHole) !== lastHasHole;

    if (holeStateChanged) {
      lastHasHole = Boolean(hasHole);
      holeTrackUntil = auxAnimMode ? 0 : Date.now() + (hasHole ? 420 : 120);
      holeStableFrames = 0;
      refreshObservations = !auxAnimMode;
    }

    // While side panel is actively sliding open/closed, avoid full querySelectorAll / getBoundingClientRect layout thrash
    if (auxAnimMode) {
      if (!hasHole && wpRoot && lastClipPath !== '') {
        wpRoot.style.clipPath = '';
        lastClipPath = '';
      }
      return;
    }

    const wpTop = syncWallpaperTopOffset(wpRoot);

    if (refreshObservations || observedHoleTargets.size <= 1) {
      syncSidePanelStates();
      refreshHoleResizeObservations();
    }

    if (!hasHole) {
      if (wpRoot && lastClipPath !== '') {
        wpRoot.style.clipPath = '';
        lastClipPath = '';
      }
      if (html) {
        if (html.hasAttribute('data-ag-atelier-browser-hole')) {
          html.removeAttribute('data-ag-atelier-browser-hole');
          syncVideoPlayback();
        }
        // Defer removing data-ag-atelier-hole-clipped while side panel is closing to avoid a 2nd full-document style recalc on Frame 1
        if (auxAnimMode !== 'closing' && html.hasAttribute('data-ag-atelier-hole-clipped')) {
          html.removeAttribute('data-ag-atelier-hole-clipped');
        }
      }
      if (Date.now() < holeTrackUntil && holeStableFrames < 2) {
        holeStableFrames += 1;
        scheduleSync(DIRTY_HOLE);
      }
      return;
    }

    const rects = collectBrowserHoleRects();
    const vw = Math.max(1, G.innerWidth || html?.clientWidth || 1920);
    const vh = Math.max(1, G.innerHeight || html?.clientHeight || 1080);
    const outerW = vw;
    const outerH = Math.max(1, vh - wpTop);

    if (wpRoot && rects.length > 0) {
      // Disjoint subpaths via path(evenodd, ...) eliminate the 1px Skia bridge seam artifact produced by polygon(evenodd, ...)
      const outerPath = `M 0 0 H ${outerW} V ${outerH} H 0 Z`;
      const cutouts = rects
        .map((r) => {
          const x1 = Math.max(0, Math.min(outerW, Math.floor(r.left)));
          const y1 = Math.max(0, Math.min(outerH, Math.floor(r.top - wpTop)));
          const x2 = Math.max(0, Math.min(outerW, Math.ceil(r.right)));
          const y2 = Math.max(0, Math.min(outerH, Math.ceil(r.bottom - wpTop)));
          if (y2 <= y1 || x2 <= x1) return '';
          return `M ${x1} ${y1} H ${x2} V ${y2} H ${x1} Z`;
        })
        .filter(Boolean)
        .join(' ');
      const nextClip = cutouts ? `path(evenodd, "${outerPath} ${cutouts}")` : '';
      if (lastClipPath !== nextClip) {
        wpRoot.style.clipPath = nextClip;
        lastClipPath = nextClip;
        holeStableFrames = 0;
      } else {
        holeStableFrames += 1;
      }
      if (html) {
        if (html.getAttribute('data-ag-atelier-hole-clipped') !== '1') {
          html.setAttribute('data-ag-atelier-hole-clipped', '1');
        }
        if (html.hasAttribute('data-ag-atelier-browser-hole')) {
          html.removeAttribute('data-ag-atelier-browser-hole');
          syncVideoPlayback();
        }
      }
      if (Date.now() < holeTrackUntil && holeStableFrames < 2) scheduleSync(DIRTY_HOLE);
      return;
    }

    if (wpRoot && lastClipPath !== '') {
      wpRoot.style.clipPath = '';
      lastClipPath = '';
    }
    if (html) {
      if (html.hasAttribute('data-ag-atelier-hole-clipped')) html.removeAttribute('data-ag-atelier-hole-clipped');
      if (html.getAttribute('data-ag-atelier-browser-hole') !== '1') {
        html.setAttribute('data-ag-atelier-browser-hole', '1');
        syncVideoPlayback();
      }
    }
    if (Date.now() < holeTrackUntil && holeStableFrames < 2) {
      holeStableFrames += 1;
      scheduleSync(DIRTY_HOLE);
    }
  }

  function syncWallpaperHtmlAttr() {
    const html = G.document.documentElement;
    if (!html) return;
    const cfg = state.config;
    const activeWp = getActiveWallpaper();
    const shouldShow = Boolean(cfg?.wallpaper?.enabled && activeWp && state.wallpaperRevealed);
    if (shouldShow) {
      if (html.getAttribute('data-ag-atelier-wallpaper') !== 'on') {
        html.setAttribute('data-ag-atelier-wallpaper', 'on');
      }
    } else if (html.hasAttribute('data-ag-atelier-wallpaper')) {
      html.removeAttribute('data-ag-atelier-wallpaper');
    }
  }

  function syncHostAttributes(refreshHoleObs = false) {
    const html = G.document.documentElement;
    const cfg = state.config;
    if (!cfg || !html) return;

    if (cfg.theme?.enabled) {
      if (html.getAttribute('data-ag-atelier') !== 'on') html.setAttribute('data-ag-atelier', 'on');
    } else if (html.hasAttribute('data-ag-atelier')) {
      html.removeAttribute('data-ag-atelier');
    }

    const hostTheme = resolveEffectiveAppearance();
    if (html.getAttribute('data-ag-atelier-host-theme') !== hostTheme) {
      html.setAttribute('data-ag-atelier-host-theme', hostTheme);
    }
    if (panelHost && panelHost.getAttribute('data-m3-theme') !== hostTheme) {
      panelHost.setAttribute('data-m3-theme', hostTheme);
    }

    syncBrowserHoleCutout(refreshHoleObs);
    syncWallpaperHtmlAttr();
    syncHiddenEcoState();
    syncVideoPlayback();
    syncHomeStatsWidget();
  }

  function syncHomeStatsWidget(force = false) {
    const cfg = state.config;
    if (isDestroyed || !cfg) return;
    try {
      const widget = G.__AG_ATELIER_HOME_STATS__;
      if (!widget || typeof widget.update !== 'function') return;
      const opts = {
        enabled: cfg.ui?.homeStatsCard !== false,
        studioUrl: state.studioUrl || '',
        language: cfg.ui?.language || 'en',
        appearance: resolveEffectiveAppearance(),
        accentColor: resolveActiveAccentHex(),
      };
      const sig = `${opts.enabled ? 1 : 0}|${opts.studioUrl}|${opts.language}|${opts.appearance}|${opts.accentColor}`;
      if (!force && sig === lastHomeStatsSig) return;
      lastHomeStatsSig = sig;
      widget.update(opts);
    } catch {
      // Non-fatal home stats widget sync error
    }
  }

  function isDesktopBackdropConfig(wpCfg) {
    return Boolean(wpCfg?.enabled && (!wpCfg.activeId || wpCfg.activeId === '__desktop__'));
  }

  function getActiveWallpaper() {
    const wpCfg = state.config?.wallpaper;
    if (!wpCfg) return null;
    if (isDesktopBackdropConfig(wpCfg)) {
      if (state.desktopWallpaper?.available) {
        return {
          id: '__desktop__',
          kind: 'desktop',
          mimeType: state.desktopWallpaper.mimeType || 'image/jpeg',
          sizeBytes: Number(state.desktopWallpaper.sizeBytes) || 0,
          versionKey: String(state.desktopWallpaper.versionKey || '1'),
        };
      }
      return null;
    }
    const id = wpCfg.activeId;
    if (!id || !Array.isArray(state.vault)) return null;
    return state.vault.find((item) => item.id === id) || null;
  }

  function ensureThemeStyle(cssText) {
    const nextCss = typeof cssText === 'string' ? cssText : '';
    const parent = G.document.head || G.document.documentElement;
    if (!parent) return false;
    let styleEl = G.document.getElementById(STYLE_ID);
    if (!styleEl) {
      styleEl = G.document.createElement('style');
      styleEl.id = STYLE_ID;
      styleEl.setAttribute('data-ag-atelier-owned', '1');
      styleEl.textContent = nextCss;
      parent.appendChild(styleEl);
      lastAppliedCss = nextCss;
      return true;
    }
    if (lastAppliedCss === nextCss && styleEl.isConnected && styleEl.textContent === nextCss) {
      return false;
    }
    if (styleEl.textContent !== nextCss) {
      styleEl.textContent = nextCss;
    }
    lastAppliedCss = nextCss;
    return true;
  }

  function isEcoModeEnabled() {
    return state.config?.wallpaper?.ecoMode !== false;
  }

  function syncHiddenEcoState() {
    const html = G.document.documentElement;
    const hiddenEco = Boolean(G.document.hidden && isEcoModeEnabled());
    if (html) {
      if (hiddenEco) {
        if (html.getAttribute('data-ag-atelier-hidden') !== '1') {
          html.setAttribute('data-ag-atelier-hidden', '1');
        }
        if (html.dataset) html.dataset.agAtelierHidden = '1';
      } else {
        if (html.hasAttribute('data-ag-atelier-hidden')) {
          html.removeAttribute('data-ag-atelier-hidden');
        }
        if (html.dataset && 'agAtelierHidden' in html.dataset) {
          delete html.dataset.agAtelierHidden;
        }
      }
    }
    if (panelHost) {
      if (hiddenEco) {
        if (panelHost.getAttribute('data-ag-atelier-hidden') !== '1') {
          panelHost.setAttribute('data-ag-atelier-hidden', '1');
        }
      } else if (panelHost.hasAttribute('data-ag-atelier-hidden')) {
        panelHost.removeAttribute('data-ag-atelier-hidden');
      }
    }
  }

  function encodeRelPath(rel) {
    return String(rel || '')
      .split('/')
      .filter(Boolean)
      .map((seg) => encodeURIComponent(seg))
      .join('/');
  }

  function resolveActiveAccentHex() {
    const cfg = state.config;
    const custom = typeof cfg?.theme?.accentColor === 'string' ? cfg.theme.accentColor.trim() : '';
    if (/^#[0-9a-f]{6}$/i.test(custom)) return custom;
    const activeSwatch = PRESET_SWATCHES.find((p) => p.id === cfg?.theme?.preset);
    if (activeSwatch && /^#[0-9a-f]{6}$/i.test(activeSwatch.accent)) return activeSwatch.accent;
    return '#38BDF8';
  }

  function hexToRgbTriplet(hex) {
    const clean = typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex.trim()) ? hex.trim() : '#38BDF8';
    return [
      Number.parseInt(clean.slice(1, 3), 16),
      Number.parseInt(clean.slice(3, 5), 16),
      Number.parseInt(clean.slice(5, 7), 16),
    ];
  }

  function buildBands128(frame) {
    if (Array.isArray(frame?.bands128) && frame.bands128.length === 128) {
      return frame.bands128;
    }
    const src = Array.isArray(frame?.bands) ? frame.bands : [];
    const out = new Array(128);
    for (let i = 0; i < 64; i++) {
      const v = i < src.length ? Math.max(0, Number(src[i]) || 0) : 0;
      out[i] = v;
      out[i + 64] = v;
    }
    return out;
  }

  function ensureWebIframeDirectBridge(iframe) {
    if (!iframe) return;
    try {
      const cw = iframe.contentWindow;
      if (!cw || cw.__AG_WE_AUDIO_SHIM__) return;
      let list = webIframeAudioListeners.get(iframe);
      if (!list) {
        list = [];
        webIframeAudioListeners.set(iframe, list);
      }
      if (typeof cw.wallpaperRegisterAudioListener !== 'function') {
        cw.wallpaperRegisterAudioListener = (fn) => {
          if (typeof fn === 'function' && !list.includes(fn)) {
            list.push(fn);
          }
        };
      }
    } catch {
      // Cross-origin iframe relies on server-injected WE audio shim + postMessage
    }
  }

  function forwardAudioToWebIframe(iframe, frame) {
    if (!iframe || !iframe.isConnected) return;
    const bands128 = buildBands128(frame);
    const payload = {
      type: 'ag-atelier-audio',
      bands128,
      active: Boolean(frame?.active),
      rms: Number(frame?.rms) || 0,
      bass: Number(frame?.bass) || 0,
      mid: Number(frame?.mid) || 0,
      treble: Number(frame?.treble) || 0,
      beat: Number(frame?.beat) || 0,
      ts: Number(frame?.ts) || Date.now(),
    };
    try {
      if (iframe.contentWindow && typeof iframe.contentWindow.postMessage === 'function') {
        iframe.contentWindow.postMessage(payload, '*');
      }
    } catch {
      // Ignore postMessage failure while iframe navigates
    }
    const listeners = webIframeAudioListeners.get(iframe);
    if (listeners && listeners.length > 0) {
      for (let i = 0; i < listeners.length; i++) {
        try {
          listeners[i](bands128);
        } catch {
          // Isolate wallpaper listener errors
        }
      }
    }
  }

  function resolveWallpaperAudioStyle(wp) {
    if (!wp || wp.supportsAudioSync !== true) return 'none';
    const raw = typeof wp.audioMeta?.style === 'string' ? wp.audioMeta.style.trim().toLowerCase() : '';
    if (
      raw === 'bars' ||
      raw === 'ring' ||
      raw === 'wave' ||
      raw === 'scripted-bars' ||
      raw === 'effects-only' ||
      raw === 'web-audio'
    ) {
      return raw;
    }
    if (wp.kind === 'web' || wp.type === 'web') return 'web-audio';
    const vt = typeof wp.audioMeta?.visualizerType === 'string' ? wp.audioMeta.visualizerType.trim().toLowerCase() : '';
    if (vt === 'ring') return 'ring';
    if (vt === 'wave') return 'wave';
    if (vt === 'pulse' || vt === 'glow') return 'effects-only';
    if (vt === 'bars') return 'bars';
    return 'bars';
  }

  function resolveOverlayVisualizerMode(cfg, wp) {
    if (!cfg?.wallpaper?.enabled || !wp || cfg.wallpaper.audioSync === false) return 'off';
    if (activeSceneLiveCtrl && typeof activeSceneLiveCtrl.isWebglActive === 'function' && activeSceneLiveCtrl.isWebglActive()) {
      return 'off';
    }
    const vis = cfg.wallpaper.audioVisualizer || 'auto';
    if (vis === 'bars' || vis === 'ring' || vis === 'glow') return vis;
    if (vis === 'auto' && wp.supportsAudioSync === true && wp.kind !== 'web') {
      const style = resolveWallpaperAudioStyle(wp);
      if (style === 'none' || style === 'effects-only' || style === 'web-audio') return 'off';
      if (style === 'ring') return 'ring';
      if (style === 'bars' || style === 'scripted-bars' || style === 'wave') return 'bars';
      const hint = wp.audioMeta?.visualizerType;
      if (hint === 'none') return 'off';
      if (hint === 'ring') return 'ring';
      if (hint === 'pulse' || hint === 'glow') return 'glow';
      return 'bars';
    }
    return 'off';
  }

  function disposeAudioOverlay() {
    if (audioOverlayCtrl) {
      audioOverlayCtrl.dispose();
      audioOverlayCtrl = null;
    }
  }

  function createAudioOverlayController(rootEl) {
    const canvas = el('canvas', {
      className: 'ag-atelier-audio-overlay',
      'aria-hidden': 'true',
      style: {
        position: 'absolute',
        inset: '0',
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: '2',
      },
    });
    rootEl.appendChild(canvas);
    const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;

    let mode = 'off';
    let accentHex = resolveActiveAccentHex();
    let sensitivity = 1.2;
    let disposed = false;
    let rafId = 0;
    let lastDrawAt = 0;
    let visibleAlpha = 0;
    let targetActive = false;
    let targetBass = 0;
    let targetMid = 0;
    let targetBeat = 0;
    let smoothBass = 0;
    let smoothBeat = 0;
    const smoothBands = new Float32Array(48);
    const targetBands = new Float32Array(48);

    const resize = () => {
      if (disposed || !canvas.isConnected) return;
      const vw = Math.max(1, Math.min(1920, Math.round(G.innerWidth || G.document.documentElement?.clientWidth || 1280)));
      const vh = Math.max(1, Math.min(1080, Math.round((G.innerHeight || G.document.documentElement?.clientHeight || 720) - (lastWpTopPx || 0))));
      if (canvas.width !== vw || canvas.height !== vh) {
        canvas.width = vw;
        canvas.height = vh;
      }
    };
    resize();

    const stopLoop = () => {
      if (rafId) {
        rafCancel(rafId);
        rafId = 0;
      }
    };

    const draw = (nowTs) => {
      rafId = 0;
      if (disposed || isDestroyed || !ctx || !canvas.isConnected) return;
      if (mode === 'off' || shouldPauseWallpaperPlayback()) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        return;
      }
      const ts = Number(nowTs) || Date.now();
      if (isEcoModeEnabled() && lastDrawAt && ts - lastDrawAt < 28) {
        rafId = rafSchedule(draw);
        return;
      }
      lastDrawAt = ts;

      const targetVis = targetActive ? 1 : 0;
      visibleAlpha += (targetVis - visibleAlpha) * (targetActive ? 0.22 : 0.1);
      smoothBass += (targetBass - smoothBass) * 0.28;
      smoothBeat += (targetBeat - smoothBeat) * 0.34;
      for (let i = 0; i < smoothBands.length; i++) {
        const tv = targetActive ? targetBands[i] : 0;
        smoothBands[i] += (tv - smoothBands[i]) * (tv > smoothBands[i] ? 0.36 : 0.16);
      }

      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      if (visibleAlpha < 0.008 && !targetActive) {
        visibleAlpha = 0;
        return;
      }

      const [r, g, b] = hexToRgbTriplet(accentHex);
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, visibleAlpha));

      if (mode === 'bars') {
        const count = smoothBands.length;
        const padX = Math.round(w * 0.06);
        const usableW = Math.max(64, w - padX * 2);
        const step = usableW / count;
        const barW = Math.max(3, Math.floor(step * 0.62));
        const maxH = Math.round(h * 0.2);
        const baseY = h - 10;
        const grad = ctx.createLinearGradient(0, baseY - maxH, 0, baseY);
        grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.82)`);
        grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0.18)`);
        ctx.fillStyle = grad;
        for (let i = 0; i < count; i++) {
          const val = Math.max(0, Math.min(1, smoothBands[i] * sensitivity));
          const bh = Math.max(3, Math.round(val * maxH));
          const x = Math.round(padX + i * step + (step - barW) * 0.5);
          const y = baseY - bh;
          ctx.fillRect(x, y, barW, bh);
        }
      } else if (mode === 'ring') {
        const cx = w * 0.5;
        const cy = h * 0.5;
        const baseR = Math.min(w, h) * 0.22 + smoothBass * 18 * sensitivity;
        const count = smoothBands.length;
        ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(0.42 + smoothBeat * 0.35).toFixed(3)})`;
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const ang = (i / count) * Math.PI * 2 - Math.PI * 0.5;
          const mag = Math.min(1, smoothBands[i] * sensitivity) * (Math.min(w, h) * 0.09);
          const x1 = cx + Math.cos(ang) * baseR;
          const y1 = cy + Math.sin(ang) * baseR;
          const x2 = cx + Math.cos(ang) * (baseR + 6 + mag);
          const y2 = cy + Math.sin(ang) * (baseR + 6 + mag);
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
        }
        ctx.stroke();
      } else if (mode === 'glow') {
        const strength = Math.min(0.45, (0.08 + smoothBass * 0.22 + smoothBeat * 0.18) * sensitivity);
        const grad = ctx.createRadialGradient(w * 0.5, h * 0.96, h * 0.04, w * 0.5, h * 0.96, Math.max(w, h) * 0.62);
        grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${strength.toFixed(3)})`);
        grad.addColorStop(0.55, `rgba(${r}, ${g}, ${b}, ${(strength * 0.35).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      }

      ctx.restore();
      rafId = rafSchedule(draw);
    };

    const ensureRunning = () => {
      if (disposed || isDestroyed || !ctx || mode === 'off' || shouldPauseWallpaperPlayback()) return;
      if (!rafId) rafId = rafSchedule(draw);
    };

    return {
      canvas,
      setConfig(nextMode, nextColor, nextSens) {
        mode = nextMode || 'off';
        accentHex = nextColor || resolveActiveAccentHex();
        sensitivity = Number.isFinite(Number(nextSens)) ? Number(nextSens) : 1.2;
        if (mode === 'off') {
          stopLoop();
          if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
        } else if (targetActive || visibleAlpha > 0.01) {
          ensureRunning();
        }
      },
      setAudioFrame(frame) {
        if (disposed || mode === 'off') return;
        targetActive = Boolean(frame?.active);
        targetBass = Math.max(0, Math.min(1, Number(frame?.bass) || 0));
        targetMid = Math.max(0, Math.min(1, Number(frame?.mid) || 0));
        targetBeat = Math.max(0, Math.min(1, Number(frame?.beat) || 0));
        const bands = Array.isArray(frame?.bands) ? frame.bands : [];
        for (let i = 0; i < targetBands.length; i++) {
          const srcIdx = Math.min(bands.length - 1, Math.floor((i / targetBands.length) * Math.max(1, bands.length)));
          targetBands[i] = bands.length > 0 ? Math.max(0, Math.min(1, Number(bands[srcIdx]) || 0)) : targetMid;
        }
        if (targetActive || visibleAlpha > 0.01) {
          ensureRunning();
        }
      },
      syncPlayState() {
        if (disposed) return;
        if (mode === 'off' || shouldPauseWallpaperPlayback()) {
          stopLoop();
        } else if (targetActive || visibleAlpha > 0.01) {
          ensureRunning();
        }
      },
      resize,
      dispose() {
        if (disposed) return;
        disposed = true;
        stopLoop();
        if (canvas.parentNode) canvas.remove();
      },
    };
  }

  function syncAudioOverlay() {
    const cfg = state.config;
    const wp = getActiveWallpaper();
    const wpRoot = G.document.getElementById(WALLPAPER_ID);
    const mode = wpRoot ? resolveOverlayVisualizerMode(cfg, wp) : 'off';
    if (mode === 'off' || !wpRoot) {
      disposeAudioOverlay();
      return;
    }
    if (!audioOverlayCtrl || !audioOverlayCtrl.canvas?.isConnected || audioOverlayCtrl.canvas.parentNode !== wpRoot) {
      disposeAudioOverlay();
      audioOverlayCtrl = createAudioOverlayController(wpRoot);
    }
    const wpColor = Array.isArray(wp?.audioMeta?.colors) && wp.audioMeta.colors[0] ? wp.audioMeta.colors[0] : resolveActiveAccentHex();
    // AudioSyncService already scales /api/audio/stream frames by cfg.wallpaper.audioSensitivity
    audioOverlayCtrl.setConfig(mode, wpColor, 1.0);
  }

  function shouldStreamAudio(cfg, wp) {
    if (!cfg?.wallpaper?.enabled || !wp) return false;
    if (cfg.wallpaper.audioSync === false) return false;
    const vis = cfg.wallpaper.audioVisualizer || 'auto';
    if (vis === 'bars' || vis === 'ring' || vis === 'glow') return true;
    if (wp.supportsAudioSync === true) return true;
    return false;
  }

  function shouldConnectAudioStream() {
    if (isDestroyed || !G.EventSource || !state.studioUrl) return false;
    if (G.document.hidden) return false;
    if (shouldPauseWallpaperPlayback()) return false;
    return shouldStreamAudio(state.config, getActiveWallpaper());
  }

  function dispatchAudioFrame(frame) {
    lastAudioFrame = frame;
    if (activeSceneLiveCtrl && typeof activeSceneLiveCtrl.setAudioFrame === 'function') {
      try {
        activeSceneLiveCtrl.setAudioFrame(frame);
      } catch {
        // Isolate WebGL audio frame errors
      }
    }
    if (activeWebIframe && activeWebIframe.isConnected) {
      forwardAudioToWebIframe(activeWebIframe, frame);
    }
    if (audioOverlayCtrl) {
      audioOverlayCtrl.setAudioFrame(frame);
    }
  }

  function closeAudioSyncStream(sendSilentReset = true) {
    if (audioEventSource) {
      try {
        audioEventSource.close();
      } catch {
        // Ignore close errors
      }
      audioEventSource = null;
    }
    currentAudioStreamUrl = '';
    if (sendSilentReset && lastAudioFrame && lastAudioFrame.active) {
      dispatchAudioFrame({
        ts: Date.now(),
        active: false,
        rms: 0,
        bass: 0,
        mid: 0,
        treble: 0,
        beat: 0,
        bands: [],
        bands128: [],
      });
    }
  }

  function syncAudioSyncStream() {
    syncAudioOverlay();
    if (!shouldConnectAudioStream()) {
      closeAudioSyncStream(true);
      return;
    }
    const streamUrl = `${state.studioUrl}/api/audio/stream`;
    if (audioEventSource && currentAudioStreamUrl === streamUrl && audioEventSource.readyState !== 2) {
      return;
    }
    closeAudioSyncStream(false);
    currentAudioStreamUrl = streamUrl;
    try {
      const es = new G.EventSource(streamUrl);
      es.onmessage = (ev) => {
        if (isDestroyed || es !== audioEventSource) return;
        if (!shouldConnectAudioStream()) {
          closeAudioSyncStream(true);
          return;
        }
        try {
          const frame = JSON.parse(ev.data);
          if (frame && typeof frame === 'object') {
            dispatchAudioFrame(frame);
          }
        } catch {
          // Ignore malformed audio SSE frame
        }
      };
      es.onerror = () => {
        if (isDestroyed || !shouldConnectAudioStream()) {
          closeAudioSyncStream(false);
        }
      };
      audioEventSource = es;
    } catch {
      currentAudioStreamUrl = '';
    }
  }

  function shouldPauseWallpaperPlayback() {
    if (G.document.hidden && isEcoModeEnabled()) return true;
    if (G.document.documentElement?.getAttribute?.('data-ag-atelier-browser-hole') === '1') return true;
    return (
      Boolean(state.config?.wallpaper?.pauseOnBlur) &&
      typeof G.document.hasFocus === 'function' &&
      !G.document.hasFocus()
    );
  }

  function syncVideoPlayback() {
    const shouldPause = shouldPauseWallpaperPlayback();
    const wpRoot = G.document.getElementById(WALLPAPER_ID);
    if (wpRoot) {
      const videos = wpRoot.querySelectorAll('video');
      for (const video of videos) {
        if (shouldPause) {
          if (!video.paused) video.pause();
        } else if (video.paused) {
          const p = video.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      }
    }
    for (const ctrl of activeSpriteControllers) {
      ctrl.syncPlayState();
    }
    if (audioOverlayCtrl) {
      audioOverlayCtrl.syncPlayState();
    }
    syncAudioSyncStream();
  }

  function setWallpaperStatus(nextStatus) {
    if (state.wallpaperStatus === nextStatus) return;
    state.wallpaperStatus = nextStatus;
    if (state.drawerOpen && state.drawerTab === 'wallpaper') {
      renderPanelContent();
    }
  }

  function syncWallpaperFraming() {
    const wpRoot = G.document.getElementById(WALLPAPER_ID);
    if (!wpRoot) return;
    const mediaNodes = wpRoot.querySelectorAll('.ag-atelier-wp-media:not([data-wp-outgoing="1"])');
    const mediaNode = mediaNodes.length > 0 ? mediaNodes[mediaNodes.length - 1] : null;
    if (activeSceneLiveCtrl && typeof activeSceneLiveCtrl.resize === 'function') {
      activeSceneLiveCtrl.resize();
    }
    if (audioOverlayCtrl && typeof audioOverlayCtrl.resize === 'function') {
      audioOverlayCtrl.resize();
    }
    if (!mediaNode || mediaNode.tagName === 'IFRAME' || mediaNode.getAttribute?.('data-scene-live') === '1') {
      syncWallpaperTopOffset(wpRoot);
      return;
    }

    if (wpRoot.getAttribute('data-ag-desktop-backdrop') === '1') {
      if (mediaNode.hasAttribute('data-wp-fit-mode')) {
        mediaNode.removeAttribute('data-wp-fit-mode');
      }
      const staleAmbient = wpRoot.querySelector('.ag-atelier-wp-ambient:not([data-wp-outgoing="1"])');
      if (staleAmbient) {
        if (staleAmbient.tagName === 'VIDEO') disposeVideoElement(staleAmbient);
        else staleAmbient.remove();
      }
      syncWallpaperTopOffset(wpRoot);
      return;
    }

    const isCanvas = mediaNode.tagName === 'CANVAS';
    const natW = isCanvas
      ? (mediaNode.width || 0)
      : (mediaNode.videoWidth || mediaNode.naturalWidth || 0);
    const natH = isCanvas
      ? (mediaNode.height || 0)
      : (mediaNode.videoHeight || mediaNode.naturalHeight || 0);
    if (natW <= 0 || natH <= 0) return;

    const wpTop = syncWallpaperTopOffset(wpRoot);
    const boxW = Math.max(1, G.innerWidth || G.document.documentElement?.clientWidth || 1);
    const boxH = Math.max(1, (G.innerHeight || G.document.documentElement?.clientHeight || 1) - wpTop);
    const configuredFit = state.config?.wallpaper?.fit || 'cover';
    const framingSig = `${configuredFit}|${boxW}x${boxH}|${natW}x${natH}`;
    if (lastFramingMediaNode === mediaNode && lastFramingSig === framingSig) {
      return;
    }
    lastFramingMediaNode = mediaNode;
    lastFramingSig = framingSig;

    const natRatio = natW / natH;
    const boxRatio = boxW / boxH;
    const ratioDiff = Math.max(natRatio / boxRatio, boxRatio / natRatio);

    const existingAmbient = wpRoot.querySelector('.ag-atelier-wp-ambient:not([data-wp-outgoing="1"])');
    const isEntering = mediaNode.hasAttribute('data-wp-entering');
    if (configuredFit === 'cover' && ratioDiff > 1.35) {
      if (mediaNode.getAttribute('data-wp-fit-mode') !== 'ambient-contain') {
        mediaNode.setAttribute('data-wp-fit-mode', 'ambient-contain');
      }
      if (isCanvas) {
        const ctrl = spriteControllers.get(mediaNode);
        if (ctrl && typeof ctrl.setAmbientCanvas === 'function') {
          let ambientNode = existingAmbient;
          if (!ambientNode || ambientNode.tagName !== 'CANVAS') {
            if (ambientNode) ambientNode.remove();
            ambientNode = el('canvas', {
              className: 'ag-atelier-wp-ambient',
              width: String(natW),
              height: String(natH),
              'data-wp-entering': isEntering ? '1' : null,
            });
            ambientNode.width = natW;
            ambientNode.height = natH;
            wpRoot.insertBefore(ambientNode, mediaNode);
          } else if (ambientNode.width !== natW || ambientNode.height !== natH) {
            ambientNode.width = natW;
            ambientNode.height = natH;
          }
          ctrl.setAmbientCanvas(ambientNode);
        } else if (ctrl && ctrl.ambientFallbackSrc) {
          if (!existingAmbient || existingAmbient.tagName !== 'IMG') {
            if (existingAmbient) existingAmbient.remove();
            const ambientNode = el('img', {
              className: 'ag-atelier-wp-ambient',
              src: ctrl.ambientFallbackSrc,
              alt: '',
              'data-wp-entering': isEntering ? '1' : null,
            });
            wpRoot.insertBefore(ambientNode, mediaNode);
          } else if (existingAmbient.src !== ctrl.ambientFallbackSrc) {
            existingAmbient.src = ctrl.ambientFallbackSrc;
          }
        }
      } else {
        const mediaSrc = mediaNode.currentSrc || mediaNode.src || '';
        if (mediaSrc) {
          if (!existingAmbient || existingAmbient.tagName !== mediaNode.tagName) {
            if (existingAmbient) {
              if (existingAmbient.tagName === 'VIDEO') disposeVideoElement(existingAmbient);
              else existingAmbient.remove();
            }
            let ambientNode;
            if (mediaNode.tagName === 'VIDEO') {
              ambientNode = el('video', {
                className: 'ag-atelier-wp-ambient',
                src: mediaSrc,
                autoplay: 'true',
                loop: 'true',
                muted: 'true',
                playsinline: 'true',
                preload: 'metadata',
                'data-wp-entering': isEntering ? '1' : null,
              });
              ambientNode.muted = true;
              ambientNode.loop = true;
              ambientNode.autoplay = true;
              ambientNode.playsInline = true;
              ambientNode.preload = 'metadata';
              ambientNode.disablePictureInPicture = true;
              ambientNode.disableRemotePlayback = true;
            } else {
              ambientNode = el('img', {
                className: 'ag-atelier-wp-ambient',
                src: mediaSrc,
                alt: '',
                'data-wp-entering': isEntering ? '1' : null,
              });
            }
            wpRoot.insertBefore(ambientNode, mediaNode);
          } else if (existingAmbient.src !== mediaSrc) {
            existingAmbient.src = mediaSrc;
          }
        }
      }
    } else {
      if (mediaNode.hasAttribute('data-wp-fit-mode')) {
        mediaNode.removeAttribute('data-wp-fit-mode');
      }
      if (isCanvas) {
        const ctrl = spriteControllers.get(mediaNode);
        if (ctrl && typeof ctrl.setAmbientCanvas === 'function') ctrl.setAmbientCanvas(null);
      }
      if (existingAmbient) {
        if (existingAmbient.tagName === 'VIDEO') disposeVideoElement(existingAmbient);
        else existingAmbient.remove();
      }
    }
  }

  function mountPreviewFallbackImg(rootEl, wp, seq, oldWithoutScrim = [], failedNode = null) {
    if (failedNode && failedNode.parentNode === rootEl) {
      disposeWallpaperNodes([failedNode]);
    }
    if (!wp.previewRel || wp.previewRel === wp.mediaRel) {
      clearManagedTimer(wpRevealFallbackTimer);
      wpRevealFallbackTimer = null;
      setWallpaperStatus('error');
      if (oldWithoutScrim.length === 0) {
        state.wallpaperRevealed = false;
        syncWallpaperHtmlAttr();
      }
      return;
    }
    const previewBlob = findMediaBlobUrl(wp.id, wp.previewRel);
    const previewSrc =
      previewBlob || `${state.studioUrl}/api/media/${encodeURIComponent(wp.id)}/${wp.previewRel}`;
    state.activeMediaKey = `${wp.id}|preview-fallback|${previewSrc}`;
    lastFramingSig = '';
    lastFramingMediaNode = null;

    const imgNode = el('img', {
      className: 'ag-atelier-wp-media',
      alt: '',
      decoding: 'async',
      'data-wp-entering': '1',
    });
    imgNode.decoding = 'async';

    let previewSettled = false;
    const finishPreview = () => {
      if (previewSettled || seq !== wpSwapSeq || isDestroyed) return;
      previewSettled = true;
      clearManagedTimer(wpRevealFallbackTimer);
      wpRevealFallbackTimer = null;
      setWallpaperStatus('preview-fallback');
      if (!state.wallpaperRevealed) {
        state.wallpaperRevealed = true;
        syncWallpaperHtmlAttr();
      }
      syncWallpaperFraming();
      rafSchedule(() => {
        if (seq !== wpSwapSeq || isDestroyed) return;
        imgNode.removeAttribute('data-wp-entering');
        const freshAmbient = rootEl.querySelector('.ag-atelier-wp-ambient:not([data-wp-outgoing="1"])');
        if (freshAmbient) freshAmbient.removeAttribute('data-wp-entering');
        if (oldWithoutScrim.length > 0) {
          setManagedTimeout(() => {
            if (seq === wpSwapSeq && !isDestroyed) disposeWallpaperNodes(oldWithoutScrim);
          }, 180);
        }
      });
    };

    const onPreviewLoad = () => {
      if (seq !== wpSwapSeq || isDestroyed) return;
      if (typeof imgNode.decode === 'function') {
        imgNode.decode().catch(() => {}).then(finishPreview);
      } else {
        finishPreview();
      }
    };
    imgNode.addEventListener('load', onPreviewLoad, { once: true });
    imgNode.addEventListener('error', () => {
      if (seq !== wpSwapSeq || isDestroyed) return;
      clearManagedTimer(wpRevealFallbackTimer);
      wpRevealFallbackTimer = null;
      setWallpaperStatus('error');
      if (oldWithoutScrim.length === 0) {
        state.wallpaperRevealed = false;
        syncWallpaperHtmlAttr();
      }
    });

    let scrim = rootEl.querySelector('.ag-atelier-wp-scrim');
    if (!scrim) {
      scrim = el('div', { className: 'ag-atelier-wp-scrim' });
      rootEl.appendChild(imgNode);
      rootEl.appendChild(scrim);
    } else {
      rootEl.insertBefore(imgNode, scrim);
    }
    clearManagedTimer(wpRevealFallbackTimer);
    wpRevealFallbackTimer = setManagedTimeout(finishPreview, 1500);
    imgNode.src = previewSrc;
    if (imgNode.complete && imgNode.naturalWidth > 0) {
      onPreviewLoad();
    }
  }

  function disposeVideoElement(video) {
    if (!video) return;
    const rawSrc = String(video.getAttribute?.('src') || video.src || '');
    try {
      if (typeof video.pause === 'function') video.pause();
      if (typeof video.removeAttribute === 'function') video.removeAttribute('src');
      if ('src' in video) video.src = '';
      if ('srcObject' in video) video.srcObject = null;
      if (typeof video.load === 'function') video.load();
    } catch {
      // Ignore decoder cleanup failures
    }
    if (rawSrc.startsWith('blob:')) {
      try {
        G.URL?.revokeObjectURL?.(rawSrc);
      } catch {
        // Ignore revoke errors
      }
      state.objectUrls = state.objectUrls.filter((u) => u !== rawSrc);
      for (const [k, u] of Array.from(state.mediaBlobs.entries())) {
        if (u === rawSrc) state.mediaBlobs.delete(k);
      }
    }
    if (video.parentNode) video.remove();
  }

  function disposeWallpaperNodes(nodes) {
    for (const node of nodes) {
      if (!node) continue;
      if (node === lastFramingMediaNode) {
        lastFramingMediaNode = null;
        lastFramingSig = '';
      }
      const ctrl = spriteControllers.get(node);
      if (ctrl) {
        ctrl.dispose();
        spriteControllers.delete(node);
      }
      if (node === activeWebIframe) {
        activeWebIframe = null;
      }
      if (node.tagName === 'VIDEO') {
        disposeVideoElement(node);
        continue;
      }
      if (node.parentNode) node.remove();
    }
    syncPointerMoveListener();
  }

  function renderWallpaperLayer() {
    const cfg = state.config;
    const wp = getActiveWallpaper();
    let rootEl = G.document.getElementById(WALLPAPER_ID);

    if (!cfg?.wallpaper?.enabled || !wp) {
      ++wpSwapSeq;
      clearManagedTimer(wpRevealFallbackTimer);
      wpRevealFallbackTimer = null;
      state.wallpaperRevealed = false;
      syncWallpaperHtmlAttr();
      disposeAudioOverlay();
      closeAudioSyncStream(false);
      activeWebIframe = null;
      activeSceneLiveCtrl = null;
      if (rootEl) {
        disposeWallpaperNodes(Array.from(rootEl.children));
        rootEl.remove();
      }
      state.activeMediaKey = '';
      lastClipPath = '';
      lastFramingSig = '';
      lastFramingMediaNode = null;
      setWallpaperStatus('off');
      syncComposerScrimCleanup();
      return;
    }

    if (!G.document.body) {
      whenBodyReady(renderWallpaperLayer);
      return;
    }

    syncComposerScrimCleanup();

    if (!rootEl) {
      rootEl = el('div', { id: WALLPAPER_ID, 'aria-hidden': 'true' });
      G.document.body.insertBefore(rootEl, G.document.body.firstChild);
    } else if (rootEl.parentNode !== G.document.body) {
      G.document.body.insertBefore(rootEl, G.document.body.firstChild);
    }

    syncWallpaperTopOffset(rootEl);
    syncBrowserHoleCutout();

    const isDesktop = wp.kind === 'desktop';
    if (isDesktop) {
      if (rootEl.getAttribute('data-ag-desktop-backdrop') !== '1') {
        rootEl.setAttribute('data-ag-desktop-backdrop', '1');
      }
    } else if (rootEl.hasAttribute('data-ag-desktop-backdrop')) {
      rootEl.removeAttribute('data-ag-desktop-backdrop');
    }

    const desktopVer = isDesktop ? String(wp.versionKey || '1') : '';
    const verTag = isDesktop ? desktopVer : wp.sizeBytes || wp.extractorVersion || '';
    const verQ = wp.kind !== 'web' && verTag ? `?v=${encodeURIComponent(verTag)}` : '';
    const httpSrc = isDesktop
      ? `${state.studioUrl}/api/desktop-wallpaper${verQ}`
      : wp.mediaRel
        ? `${state.studioUrl}/api/media/${encodeURIComponent(wp.id)}/${wp.mediaRel}${verQ}`
        : `${state.studioUrl}/api/media/${encodeURIComponent(wp.id)}${verQ}`;
    const blobSrc = isDesktop
      ? state.mediaBlobs.get(`__desktop__:${desktopVer}`) || findMediaBlobUrl('__desktop__', desktopVer)
      : state.mediaBlobUrl || (wp.mediaRel ? findMediaBlobUrl(wp.id, wp.mediaRel) : '');
    const cacheKey = isDesktop
      ? `__desktop__:${desktopVer}`
      : `${wp.id}:${wp.mediaRel || ''}:${wp.sizeBytes || 0}`;
    const preferHttp = isDesktop
      ? !blobSrc && !state.httpMediaFailed.has(cacheKey)
      : wp.kind === 'web' || !state.httpMediaFailed.has(cacheKey);
    const mediaSrc = isDesktop
      ? blobSrc || httpSrc
      : state.mediaBlobUrl || (preferHttp ? httpSrc : blobSrc || httpSrc);
    const liveRenderer =
      G.__AG_ATELIER_SCENE_RENDERER__ && typeof G.__AG_ATELIER_SCENE_RENDERER__.mount === 'function'
        ? G.__AG_ATELIER_SCENE_RENDERER__
        : null;
    const sceneEngine =
      wp.kind === 'scene-bundle' &&
      G.__AG_ATELIER_SCENE_ENGINE__ &&
      typeof G.__AG_ATELIER_SCENE_ENGINE__.mountSceneBundle === 'function'
        ? G.__AG_ATELIER_SCENE_ENGINE__
        : null;
    const isSceneLive = wp.kind === 'scene-live';
    const isSpritesheet =
      wp.kind === 'scene-spritesheet' &&
      Array.isArray(wp.spritesheet?.frames) &&
      wp.spritesheet.frames.length > 0;
    const ssSig = isSpritesheet
      ? `|${wp.spritesheet.frames.length}x${wp.spritesheet.frames[0]?.width || wp.width || 0}x${wp.spritesheet.frames[0]?.height || wp.height || 0}`
      : isSceneLive
        ? `|live-v${wp.extractorVersion || 6}|${wp.manifestRel || 'scene-bundle.json'}|${wp.sizeBytes || 0}`
        : sceneEngine
          ? `|v${wp.extractorVersion || 3}|${wp.sizeBytes || 0}`
          : '';
    const mediaKey = `${wp.id}|${wp.kind}|${mediaSrc}${ssSig}`;

    const activeMedia = rootEl.querySelector('.ag-atelier-wp-media:not([data-wp-outgoing="1"])');
    if (state.activeMediaKey === mediaKey && activeMedia) {
      if (activeSceneLiveCtrl && typeof activeSceneLiveCtrl.syncOptions === 'function') {
        activeSceneLiveCtrl.syncOptions();
      }
      syncWallpaperFraming();
      syncVideoPlayback();
      syncAudioSyncStream();
      return;
    }

    state.activeMediaKey = mediaKey;
    lastFramingSig = '';
    lastFramingMediaNode = null;
    setWallpaperStatus('loading');

    const seq = ++wpSwapSeq;
    clearManagedTimer(wpRevealFallbackTimer);
    wpRevealFallbackTimer = null;

    const oldNodes = Array.from(rootEl.children);
    let scrim = oldNodes.find((n) => n.classList && n.classList.contains('ag-atelier-wp-scrim'));
    const oldWithoutScrim = oldNodes.filter(
      (n) => n !== scrim && !(n.classList && n.classList.contains('ag-atelier-audio-overlay'))
    );
    for (const oldNode of oldWithoutScrim) {
      if (oldNode && oldNode.setAttribute) {
        oldNode.setAttribute('data-wp-outgoing', '1');
      }
      if (oldNode === activeWebIframe) {
        activeWebIframe = null;
      }
    }
    if (!isSceneLive) {
      activeSceneLiveCtrl = null;
    }

    let mediaNode = null;
    let checkAlreadyReady = null;
    let settled = false;
    const finishSwap = () => {
      if (settled || seq !== wpSwapSeq || isDestroyed) return;
      settled = true;
      clearManagedTimer(wpRevealFallbackTimer);
      wpRevealFallbackTimer = null;

      if (!state.wallpaperRevealed) {
        state.wallpaperRevealed = true;
        syncWallpaperHtmlAttr();
      }
      syncWallpaperFraming();

      rafSchedule(() => {
        if (seq !== wpSwapSeq || isDestroyed) return;
        if (mediaNode && mediaNode.removeAttribute) {
          mediaNode.removeAttribute('data-wp-entering');
        }
        const freshAmbient = rootEl.querySelector('.ag-atelier-wp-ambient:not([data-wp-outgoing="1"])');
        if (freshAmbient && freshAmbient.removeAttribute) {
          freshAmbient.removeAttribute('data-wp-entering');
        }
        if (oldWithoutScrim.length > 0) {
          setManagedTimeout(() => {
            if (seq === wpSwapSeq && !isDestroyed) {
              disposeWallpaperNodes(oldWithoutScrim);
            }
          }, 180);
        }
      });
    };

    const attachMediaErrorFallback = (targetObj, allowPreviewFallback) => {
      let retriedBlob = false;
      let retriedHttp = false;
      targetObj.addEventListener('error', async () => {
        if (seq !== wpSwapSeq || isDestroyed) return;
        const curSrc = String(targetObj.src || '');
        if (!retriedBlob && !curSrc.startsWith('blob:') && wp.kind !== 'web') {
          retriedBlob = true;
          state.httpMediaFailed.add(cacheKey);
          if (blobSrc) {
            targetObj.src = blobSrc;
            return;
          }
          const ok = await tryBlobFallback(httpSrc, targetObj, cacheKey);
          if (ok || isDestroyed) return;
        }
        if (!retriedHttp && curSrc.startsWith('blob:') && wp.kind !== 'web') {
          retriedHttp = true;
          targetObj.src = httpSrc;
          return;
        }
        if (allowPreviewFallback && wp.previewRel && wp.previewRel !== wp.mediaRel) {
          mountPreviewFallbackImg(rootEl, wp, seq, oldWithoutScrim, mediaNode);
        } else {
          clearManagedTimer(wpRevealFallbackTimer);
          wpRevealFallbackTimer = null;
          setWallpaperStatus('error');
          if (oldWithoutScrim.length === 0) {
            state.wallpaperRevealed = false;
            syncWallpaperHtmlAttr();
          }
        }
      });
    };

    const createStaticImgNode = (allowPreviewFallback) => {
      const imgNode = el('img', {
        className: 'ag-atelier-wp-media',
        alt: '',
        decoding: 'async',
        'data-wp-entering': '1',
      });
      imgNode.decoding = 'async';
      let imgReadyCalled = false;
      const onImgReady = () => {
        if (imgReadyCalled || seq !== wpSwapSeq || isDestroyed) return;
        imgReadyCalled = true;
        const done = () => {
          if (seq !== wpSwapSeq || isDestroyed) return;
          setWallpaperStatus(isDesktop ? 'desktop' : 'playing');
          finishSwap();
        };
        if (typeof imgNode.decode === 'function') {
          imgNode.decode().catch(() => {}).then(done);
        } else {
          done();
        }
      };
      imgNode.addEventListener('load', onImgReady, { once: true });
      attachMediaErrorFallback(imgNode, allowPreviewFallback);
      imgNode.src = mediaSrc;
      checkAlreadyReady = () => {
        if (imgNode.complete && imgNode.naturalWidth > 0) {
          onImgReady();
        }
      };
      return imgNode;
    };

    if (wp.kind === 'video') {
      mediaNode = el('video', {
        className: 'ag-atelier-wp-media',
        autoplay: 'true',
        loop: 'true',
        muted: 'true',
        playsinline: 'true',
        preload: 'metadata',
        'data-wp-entering': '1',
      });
      mediaNode.muted = true;
      mediaNode.loop = true;
      mediaNode.autoplay = true;
      mediaNode.playsInline = true;
      mediaNode.preload = 'metadata';
      mediaNode.disablePictureInPicture = true;
      mediaNode.disableRemotePlayback = true;
      mediaNode.addEventListener('loadedmetadata', () => {
        if (seq !== wpSwapSeq || isDestroyed) return;
        syncWallpaperFraming();
      });
      const onVideoFrameReady = () => {
        if (seq !== wpSwapSeq || isDestroyed) return;
        setWallpaperStatus('playing');
        syncVideoPlayback();
        finishSwap();
      };
      mediaNode.addEventListener('loadeddata', onVideoFrameReady, { once: true });
      mediaNode.addEventListener('canplay', () => {
        if (seq !== wpSwapSeq || isDestroyed) return;
        syncVideoPlayback();
        if (mediaNode.readyState >= 2) onVideoFrameReady();
      });
      attachMediaErrorFallback(mediaNode, true);
      mediaNode.src = mediaSrc;
      checkAlreadyReady = () => {
        if (mediaNode.readyState >= 2) onVideoFrameReady();
      };
    } else if (wp.kind === 'web' && !blobSrc) {
      mediaNode = el('iframe', {
        className: 'ag-atelier-wp-media',
        src: mediaSrc,
        sandbox: 'allow-scripts allow-same-origin',
        tabindex: '-1',
        'data-wp-entering': '1',
      });
      activeWebIframe = mediaNode;
      mediaNode.addEventListener('load', () => {
        if (seq !== wpSwapSeq || isDestroyed) return;
        ensureWebIframeDirectBridge(mediaNode);
        setWallpaperStatus('playing');
        finishSwap();
        syncAudioSyncStream();
      }, { once: true });
      attachMediaErrorFallback(mediaNode, false);
    } else if (isSceneLive) {
      // v6 Live Animated Scene: instant 0ms Frame-0 crisp baseImage + optional WebGL2 motion/audio layer
      const baseImg = el('img', {
        alt: '',
        crossorigin: 'anonymous',
        decoding: 'async',
        style: {
          position: 'absolute',
          inset: '0',
          width: '100%',
          height: '100%',
          objectFit: 'var(--atelier-wp-fit, cover)',
          objectPosition: 'center center',
          pointerEvents: 'none',
        },
      });
      baseImg.crossOrigin = 'anonymous';
      baseImg.decoding = 'async';
      const glSlot = el('div', {
        className: 'ag-atelier-scene-gl-slot',
        style: {
          position: 'absolute',
          inset: '0',
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          opacity: '0',
          transition: 'opacity 220ms ease-out',
        },
      });
      mediaNode = el(
        'div',
        {
          className: 'ag-atelier-wp-media',
          'data-scene-live': '1',
          'data-wp-entering': '1',
        },
        [baseImg, glSlot]
      );

      let imgReadyCalled = false;
      const onBaseImgReady = () => {
        if (imgReadyCalled || seq !== wpSwapSeq || isDestroyed) return;
        imgReadyCalled = true;
        const done = () => {
          if (seq !== wpSwapSeq || isDestroyed) return;
          setWallpaperStatus('playing');
          finishSwap();
        };
        if (typeof baseImg.decode === 'function') {
          baseImg.decode().catch(() => {}).then(done);
        } else {
          done();
        }
      };
      baseImg.addEventListener('load', onBaseImgReady, { once: true });
      attachMediaErrorFallback(baseImg, true);
      baseImg.src = mediaSrc;
      checkAlreadyReady = () => {
        if (baseImg.complete && baseImg.naturalWidth > 0) {
          onBaseImgReady();
        }
      };

      let disposed = false;
      let engineCtrl = null;
      let glReady = false;
      let mountInFlight = false;
      let mountFailed = false;

      const buildSceneMountOptions = (bundle) => {
        const curCfg = state.config || cfg;
        const itemBaseUrl = `${state.studioUrl}/api/wallpapers/${encodeURIComponent(wp.id)}`;
        return {
          manifest: bundle,
          bundle,
          itemBaseUrl,
          assetBaseUrl: `${itemBaseUrl}/assets`,
          baseImageUrl: mediaSrc,
          versionTag: String(verTag || ''),
          sceneMotion: curCfg?.wallpaper?.sceneMotion !== false,
          parallax: curCfg?.wallpaper?.parallax !== false,
          ecoMode: curCfg?.wallpaper?.ecoMode !== false,
          audioSync: curCfg?.wallpaper?.audioSync !== false,
          // AudioSyncService already scales /api/audio/stream frames by cfg.wallpaper.audioSensitivity
          audioSensitivity: 1.0,
          audioVisualizer: curCfg?.wallpaper?.audioVisualizer || 'auto',
          supportsAudioSync: wp.supportsAudioSync === true,
          audioMeta: wp.audioMeta || null,
          accentColor: resolveActiveAccentHex(),
          startPaused: shouldPauseWallpaperPlayback() || curCfg?.wallpaper?.sceneMotion === false,
          canvasClassName: 'ag-atelier-scene-gl-canvas',
        };
      };

      const mountWebglIfNeeded = () => {
        if (disposed || isDestroyed || seq !== wpSwapSeq) return;
        if (engineCtrl || mountInFlight || mountFailed) return;
        if (state.config?.wallpaper?.sceneMotion === false) return;
        const renderer =
          G.__AG_ATELIER_SCENE_RENDERER__ && typeof G.__AG_ATELIER_SCENE_RENDERER__.mount === 'function'
            ? G.__AG_ATELIER_SCENE_RENDERER__
            : null;
        if (!renderer || typeof G.fetch !== 'function') return;

        mountInFlight = true;
        const manifestFile = encodeRelPath(wp.manifestRel || 'scene-bundle.json') || 'scene-bundle.json';
        const primaryUrl = `${state.studioUrl}/api/wallpapers/${encodeURIComponent(wp.id)}/${manifestFile}${verQ}`;
        const fallbackUrl = `${state.studioUrl}/api/media/${encodeURIComponent(wp.id)}/bundle${verQ}`;

        G.fetch(primaryUrl)
          .then((res) => {
            if (res && res.ok) return res.json();
            return G.fetch(fallbackUrl).then((fb) => {
              if (!fb || !fb.ok) throw new Error(`HTTP ${res?.status || fb?.status || 404}`);
              return fb.json();
            });
          })
          .then((bundle) => {
            if (disposed || isDestroyed || seq !== wpSwapSeq || !bundle || typeof bundle !== 'object') return null;
            const ctrl = renderer.mount(glSlot, buildSceneMountOptions(bundle));
            if (!ctrl) throw new Error('WebGL2 scene renderer unavailable');
            engineCtrl = ctrl;
            return ctrl.ready && typeof ctrl.ready.then === 'function' ? ctrl.ready : ctrl;
          })
          .then((readyCtrl) => {
            mountInFlight = false;
            if (!readyCtrl) return;
            if (disposed || isDestroyed || seq !== wpSwapSeq) {
              try {
                readyCtrl.destroy?.();
              } catch {
                // Ignore
              }
              return;
            }
            glReady = true;
            const motionOn = state.config?.wallpaper?.sceneMotion !== false;
            glSlot.style.opacity = motionOn ? '1' : '0';
            liveController.syncPlayState();
            if (lastAudioFrame && shouldStreamAudio(state.config, wp) && typeof engineCtrl?.setAudioFrame === 'function') {
              engineCtrl.setAudioFrame(lastAudioFrame);
            }
            syncAudioOverlay();
            syncPointerMoveListener();
          })
          .catch(() => {
            mountInFlight = false;
            mountFailed = true;
            glReady = false;
            if (engineCtrl) {
              try {
                engineCtrl.destroy?.();
              } catch {
                // Ignore
              }
              engineCtrl = null;
            }
            glSlot.style.opacity = '0';
            syncAudioOverlay();
          });
      };

      const liveController = {
        isSceneLive: true,
        isWebglActive() {
          return Boolean(!disposed && engineCtrl && glReady && state.config?.wallpaper?.sceneMotion !== false);
        },
        setAudioFrame(frame) {
          if (disposed || !engineCtrl || typeof engineCtrl.setAudioFrame !== 'function') return;
          engineCtrl.setAudioFrame(frame);
        },
        syncOptions() {
          if (disposed) return;
          const curCfg = state.config;
          const motionOn = curCfg?.wallpaper?.sceneMotion !== false;
          if (motionOn && !engineCtrl && !mountInFlight && !mountFailed) {
            mountWebglIfNeeded();
          }
          if (engineCtrl) {
            if (typeof engineCtrl.setOptions === 'function') {
              const latestWp = getActiveWallpaper();
              const metaWp = latestWp && latestWp.id === wp.id ? latestWp : wp;
              engineCtrl.setOptions({
                sceneMotion: motionOn,
                parallax: curCfg?.wallpaper?.parallax !== false,
                ecoMode: curCfg?.wallpaper?.ecoMode !== false,
                audioSync: curCfg?.wallpaper?.audioSync !== false,
                // AudioSyncService already scales /api/audio/stream frames by cfg.wallpaper.audioSensitivity
                audioSensitivity: 1.0,
                audioVisualizer: curCfg?.wallpaper?.audioVisualizer || 'auto',
                supportsAudioSync: metaWp.supportsAudioSync === true,
                audioMeta: metaWp.audioMeta || null,
                accentColor: resolveActiveAccentHex(),
              });
            }
            if (glReady) {
              glSlot.style.opacity = motionOn ? '1' : '0';
            }
            this.syncPlayState();
          }
          syncAudioOverlay();
        },
        syncPlayState() {
          if (disposed || !engineCtrl) return;
          const paused = shouldPauseWallpaperPlayback() || state.config?.wallpaper?.sceneMotion === false;
          if (typeof engineCtrl.setPaused === 'function') {
            engineCtrl.setPaused(paused);
          } else if (paused) {
            engineCtrl.pause?.();
          } else {
            engineCtrl.resume?.();
          }
        },
        setMouse(nx, ny) {
          if (disposed || !engineCtrl || state.config?.wallpaper?.parallax === false) return;
          if (typeof engineCtrl.setMouse === 'function') {
            engineCtrl.setMouse(nx, ny);
          }
        },
        resize() {
          if (disposed || !engineCtrl || typeof engineCtrl.resize !== 'function') return;
          engineCtrl.resize();
        },
        getStats() {
          return engineCtrl && typeof engineCtrl.getStats === 'function' ? engineCtrl.getStats() : null;
        },
        dispose() {
          if (disposed) return;
          disposed = true;
          glReady = false;
          if (activeSceneLiveCtrl === liveController) {
            activeSceneLiveCtrl = null;
          }
          if (engineCtrl) {
            try {
              engineCtrl.destroy?.();
            } catch {
              // Ignore
            }
            engineCtrl = null;
          }
          activeSpriteControllers.delete(liveController);
          syncPointerMoveListener();
        },
      };

      activeSceneLiveCtrl = liveController;
      spriteControllers.set(mediaNode, liveController);
      activeSpriteControllers.add(liveController);
      syncPointerMoveListener();
      mountWebglIfNeeded();
    } else if (isSpritesheet) {
      const frames = wp.spritesheet.frames;
      const firstFrame = frames[0];
      const frameW = Math.max(1, Math.round(Number(firstFrame?.width || wp.width || 1)));
      const frameH = Math.max(1, Math.round(Number(firstFrame?.height || wp.height || 1)));
      const smooth = frameW > 960;

      mediaNode = el('canvas', {
        className: 'ag-atelier-wp-media',
        width: String(frameW),
        height: String(frameH),
        'data-pixel-art': smooth ? null : '1',
        'data-wp-entering': '1',
      });
      mediaNode.width = frameW;
      mediaNode.height = frameH;

      const ctx = typeof mediaNode.getContext === 'function' ? mediaNode.getContext('2d') : null;
      const atlasImg = new G.Image();
      atlasImg.crossOrigin = 'anonymous';
      atlasImg.decoding = 'async';

      const raf =
        typeof G.requestAnimationFrame === 'function'
          ? G.requestAnimationFrame.bind(G)
          : (fn) => setTimeout(() => fn(Date.now()), 16);
      const caf =
        typeof G.cancelAnimationFrame === 'function'
          ? G.cancelAnimationFrame.bind(G)
          : (id) => clearTimeout(id);

      let timerId = 0;
      let rafId = 0;
      let frameIdx = 0;
      let lastDrawnIdx = -1;
      let disposed = false;
      let loaded = false;
      let ambientCanvas = null;

      const drawFrame = (idx) => {
        if (!ctx || !loaded || disposed) return;
        const f = frames[idx];
        if (!f || !(f.width > 0) || !(f.height > 0)) return;
        ctx.imageSmoothingEnabled = smooth;
        ctx.clearRect(0, 0, mediaNode.width, mediaNode.height);
        ctx.drawImage(atlasImg, f.x, f.y, f.width, f.height, 0, 0, mediaNode.width, mediaNode.height);
        if (ambientCanvas && ambientCanvas.isConnected && typeof ambientCanvas.getContext === 'function') {
          const actx = ambientCanvas.getContext('2d');
          if (actx) {
            actx.imageSmoothingEnabled = true;
            actx.clearRect(0, 0, ambientCanvas.width, ambientCanvas.height);
            actx.drawImage(atlasImg, f.x, f.y, f.width, f.height, 0, 0, ambientCanvas.width, ambientCanvas.height);
          }
        }
        lastDrawnIdx = idx;
      };

      const getFrameDurMs = (idx) => {
        const d = Number(frames[idx]?.duration);
        return Number.isFinite(d) && d > 0 ? Math.max(16, Math.round(d * 1000)) : 100;
      };

      const stopLoop = () => {
        if (timerId) {
          clearTimeout(timerId);
          timerId = 0;
        }
        if (rafId) {
          caf(rafId);
          rafId = 0;
        }
      };

      // Timer-paced frame advancement: wakes only at native spritesheet FPS (not 60Hz) and paints inside rAF
      const scheduleNextFrame = () => {
        if (disposed || isDestroyed || !loaded || frames.length <= 1) return;
        if (shouldPauseWallpaperPlayback() || timerId || rafId) return;
        const waitMs = getFrameDurMs(frameIdx);
        timerId = setTimeout(() => {
          timerId = 0;
          if (disposed || isDestroyed || shouldPauseWallpaperPlayback()) return;
          rafId = raf(() => {
            rafId = 0;
            if (disposed || isDestroyed || shouldPauseWallpaperPlayback()) return;
            const nextIdx = (frameIdx + 1) % frames.length;
            if (nextIdx !== lastDrawnIdx) {
              frameIdx = nextIdx;
              drawFrame(frameIdx);
            }
            scheduleNextFrame();
          });
        }, waitMs);
      };

      const syncPlayState = () => {
        if (disposed || isDestroyed || !loaded || frames.length <= 1) return;
        if (shouldPauseWallpaperPlayback()) {
          stopLoop();
        } else if (!timerId && !rafId) {
          scheduleNextFrame();
        }
      };

      const controller = {
        syncPlayState,
        setAmbientCanvas(nextCanvas) {
          ambientCanvas = nextCanvas || null;
          if (ambientCanvas && loaded && !disposed) {
            drawFrame(frameIdx);
          }
        },
        dispose() {
          if (disposed) return;
          disposed = true;
          stopLoop();
          ambientCanvas = null;
          try {
            atlasImg.src = '';
          } catch {
            // Ignore
          }
          activeSpriteControllers.delete(controller);
        },
      };

      spriteControllers.set(mediaNode, controller);
      activeSpriteControllers.add(controller);

      let atlasReady = false;
      const onAtlasReady = () => {
        if (atlasReady || disposed || seq !== wpSwapSeq || isDestroyed) return;
        atlasReady = true;
        loaded = true;
        drawFrame(0);
        setWallpaperStatus('playing');
        syncPlayState();
        finishSwap();
      };

      const onAtlasLoad = () => {
        if (disposed || seq !== wpSwapSeq || isDestroyed) return;
        if (typeof atlasImg.decode === 'function') {
          atlasImg.decode().catch(() => {}).then(onAtlasReady);
        } else {
          onAtlasReady();
        }
      };
      atlasImg.addEventListener('load', onAtlasLoad, { once: true });
      attachMediaErrorFallback(atlasImg, true);
      atlasImg.src = mediaSrc;
      checkAlreadyReady = () => {
        if (atlasImg.complete && atlasImg.naturalWidth > 0) {
          onAtlasLoad();
        }
      };
    } else if (sceneEngine) {
      // Optional experimental WebGL2 path (only active when explicitly bundled via includeExperimentalWebgl)
      const initW = Math.max(1, Math.round(Number(wp.width) || 1920));
      const initH = Math.max(1, Math.round(Number(wp.height) || 1080));
      mediaNode = el('canvas', {
        className: 'ag-atelier-wp-media',
        width: String(initW),
        height: String(initH),
        'data-scene-bundle': '1',
        'data-wp-entering': '1',
      });
      mediaNode.width = initW;
      mediaNode.height = initH;

      let disposed = false;
      let engineCtrl = null;
      const bundleController = {
        ambientFallbackSrc: mediaSrc,
        syncPlayState() {
          if (disposed || !engineCtrl) return;
          if (shouldPauseWallpaperPlayback()) engineCtrl.pause();
          else engineCtrl.resume();
        },
        setMouse(nx, ny) {
          if (!disposed && engineCtrl) engineCtrl.setMouse(nx, ny);
        },
        getStats() {
          return engineCtrl ? engineCtrl.getStats() : null;
        },
        dispose() {
          if (disposed) return;
          disposed = true;
          if (engineCtrl) {
            try {
              engineCtrl.destroy();
            } catch {
              // Ignore
            }
            engineCtrl = null;
          }
          activeSpriteControllers.delete(bundleController);
          syncPointerMoveListener();
        },
      };

      spriteControllers.set(mediaNode, bundleController);
      activeSpriteControllers.add(bundleController);
      syncPointerMoveListener();

      const bundleUrl = `${state.studioUrl}/api/media/${encodeURIComponent(wp.id)}/bundle${verQ}`;
      const assetBaseUrl = `${state.studioUrl}/api/media/${encodeURIComponent(wp.id)}/asset`;
      G.fetch(bundleUrl)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        })
        .then((bundle) => {
          if (disposed || seq !== wpSwapSeq || isDestroyed) return null;
          engineCtrl = sceneEngine.mountSceneBundle(mediaNode, bundle, assetBaseUrl, {
            versionTag: String(verTag || ''),
            startPaused: shouldPauseWallpaperPlayback(),
          });
          if (!engineCtrl) throw new Error('WebGL2 mount failed');
          return engineCtrl.ready;
        })
        .then((ctrl) => {
          if (!ctrl) return;
          if (disposed || seq !== wpSwapSeq || isDestroyed) {
            try {
              ctrl.destroy();
            } catch {
              // Ignore
            }
            return;
          }
          setWallpaperStatus('playing');
          bundleController.syncPlayState();
          finishSwap();
        })
        .catch(() => {
          if (disposed || seq !== wpSwapSeq || isDestroyed) return;
          bundleController.dispose();
          spriteControllers.delete(mediaNode);
          if (mediaNode.parentNode) mediaNode.remove();
          mediaNode = createStaticImgNode(true);
          if (scrim && scrim.parentNode === rootEl) rootEl.insertBefore(mediaNode, scrim);
          else rootEl.appendChild(mediaNode);
          if (checkAlreadyReady) checkAlreadyReady();
        });
    } else {
      // Static scene-image / graceful fallback for scene-bundle (scene-bg.png)
      mediaNode = createStaticImgNode(wp.kind === 'scene-bundle');
    }

    if (!scrim) {
      scrim = el('div', { className: 'ag-atelier-wp-scrim' });
      rootEl.appendChild(mediaNode);
      rootEl.appendChild(scrim);
    } else {
      rootEl.insertBefore(mediaNode, scrim);
    }

    if (!settled) {
      wpRevealFallbackTimer = setManagedTimeout(finishSwap, sceneEngine ? 3000 : 1500);
    }
    if (checkAlreadyReady) {
      checkAlreadyReady();
    }
    syncVideoPlayback();
    syncAudioSyncStream();
  }

  async function tryBlobFallback(url, node, cacheKey) {
    try {
      const res = await G.fetch(url);
      if (!res.ok) return false;
      const blob = await res.blob();
      const objUrl = G.URL.createObjectURL(blob);
      state.objectUrls.push(objUrl);
      if (cacheKey) state.mediaBlobs.set(cacheKey, objUrl);
      node.src = objUrl;
      return true;
    } catch {
      return false;
    }
  }

  function cleanElementText(node) {
    if (!node) return '';
    const chunks = [];
    const walk = G.document.createTreeWalker(node, G.NodeFilter.SHOW_TEXT);
    let cur;
    while ((cur = walk.nextNode())) {
      if (cur.parentElement && cur.parentElement.closest(`.${LOGO_CLASS}`)) continue;
      const piece = String(cur.nodeValue || '').trim();
      if (piece) chunks.push(piece);
    }
    return chunks.join(' ');
  }

  function removeModelLogos() {
    isMutatingModelLogos = true;
    try {
      const logos = G.document.querySelectorAll(`.${LOGO_CLASS}`);
      for (const logo of logos) logo.remove();
      const marked = G.document.querySelectorAll('[data-ag-atelier-brand]');
      for (const node of marked) {
        node.removeAttribute('data-ag-atelier-brand');
        if (node.dataset && node.dataset.agAtelierSplit === '1') {
          node.normalize();
          delete node.dataset.agAtelierSplit;
        }
      }
    } finally {
      isMutatingModelLogos = false;
    }
  }

  function clearNodeBrandLogo(container) {
    if (!container) return;
    const staleLogos = container.querySelectorAll(`.${LOGO_CLASS}`);
    if (!staleLogos.length && !container.hasAttribute('data-ag-atelier-brand')) return;
    isMutatingModelLogos = true;
    try {
      for (const logo of staleLogos) logo.remove();
      container.removeAttribute('data-ag-atelier-brand');
    } finally {
      isMutatingModelLogos = false;
    }
  }

  const MODEL_TRIGGER_MATCH_SEL =
    '[data-testid="model-selector-trigger"], .agy-model-trigger, .atelier-model-trigger';

  function placeLogoBeforeModelName(container, brand) {
    const isTriggerBtn = Boolean(
      container.matches?.(MODEL_TRIGGER_MATCH_SEL) ||
        (container.tagName === 'BUTTON' && !container.closest?.('[data-testid="model-selector-panel"], [role="menu"]'))
    );
    const existingLogos = Array.from(container.querySelectorAll(`.${LOGO_CLASS}`));
    if (
      existingLogos.length === 1 &&
      existingLogos[0].isConnected &&
      existingLogos[0].getAttribute('data-brand') === brand.id &&
      Boolean(existingLogos[0].querySelector('svg')) &&
      container.getAttribute('data-ag-atelier-brand') === brand.id &&
      (!isTriggerBtn || existingLogos[0].parentElement === container)
    ) {
      return;
    }

    isMutatingModelLogos = true;
    try {
      for (const oldLogo of existingLogos) oldLogo.remove();

      const logoSpan = el('span', { className: LOGO_CLASS, 'data-brand': brand.id }, [buildBrandSvg(brand.id)]);
      container.setAttribute('data-ag-atelier-brand', brand.id);

      // For composer model trigger buttons, insert directly as first child of <button> (which is flex)
      // so React's `span.textContent = "GPT-OSS 120B (Medium)"` reconciliation can NEVER wipe the logo.
      if (isTriggerBtn) {
        container.insertBefore(logoSpan, container.firstChild);
        return;
      }

      const walk = G.document.createTreeWalker(container, G.NodeFilter.SHOW_TEXT);
      let textNode;
      while ((textNode = walk.nextNode())) {
        const val = textNode.nodeValue || '';
        if (!val.trim()) continue;
        const matchedRule = MODEL_BRAND_RULES.find((r) => r.re.test(val));
        if (!matchedRule) continue;

        const roleMatch = ROLE_PREFIX_RE.exec(val.trimStart());
        const leadLen = val.length - val.trimStart().length;
        const splitAt = roleMatch ? leadLen + roleMatch[0].length : 0;

        if (splitAt > 0 && splitAt < val.length) {
          const afterNode = textNode.splitText(splitAt);
          if (container.dataset) container.dataset.agAtelierSplit = '1';
          textNode.parentNode.insertBefore(logoSpan, afterNode);
          return;
        }

        const textParent = textNode.parentNode;
        if (
          textParent &&
          textParent !== container &&
          textParent.tagName === 'SPAN' &&
          textParent.children &&
          textParent.children.length === 0 &&
          textParent.parentElement &&
          container.contains(textParent.parentElement)
        ) {
          textParent.parentElement.insertBefore(logoSpan, textParent);
          return;
        }

        textNode.parentNode.insertBefore(logoSpan, textNode);
        return;
      }

      container.insertBefore(logoSpan, container.firstChild);
    } finally {
      isMutatingModelLogos = false;
    }
  }

  const MODEL_TRIGGER_SELECTORS = [
    '[data-testid="model-selector-trigger"]',
    'button[aria-haspopup="listbox"][aria-label*="model" i]',
    '.agy-model-trigger',
    '[data-testid="composer-footer"] button[aria-expanded]',
    '.atelier-model-trigger',
  ];

  function findModelTriggers() {
    const seen = new Set();
    const out = [];
    for (const sel of MODEL_TRIGGER_SELECTORS) {
      const nodes = G.document.querySelectorAll(sel);
      for (const node of nodes) {
        if (!node || seen.has(node)) continue;
        if (
          node.closest &&
          (node.closest(`#${PANEL_HOST_ID}`) ||
            node.closest(`#${CONTEXT_POPOVER_ID}`) ||
            node.closest(`#${MODEL_QUOTA_BAR_ID}`) ||
            node.closest('.ag-atelier-inline-drawer') ||
            node.closest(TERMINAL_ANCESTOR_SEL))
        ) {
          continue;
        }
        seen.add(node);
        out.push(node);
      }
    }
    return out;
  }

  function findModelTrigger() {
    return findModelTriggers()[0] || null;
  }

  function ensureTriggerObservers(triggers) {
    if (isDestroyed || typeof G.MutationObserver !== 'function' || !triggers.length) return;
    if (!triggerObserver) {
      triggerObserver = new G.MutationObserver(() => {
        if (isDestroyed || isMutatingModelLogos) return;
        scheduleSync(DIRTY_MENU);
      });
    }
    for (const trig of triggers) {
      if (!trig || observedModelTriggers.has(trig)) continue;
      observedModelTriggers.add(trig);
      try {
        triggerObserver.observe(trig, { childList: true, subtree: true, characterData: true });
      } catch {
        // Ignore detached/mock nodes
      }
    }
  }

  const MODEL_MENU_ITEM_SEL = [
    '[data-testid="model-selector-panel"] [role="option"]',
    '[data-testid="model-selector-panel"] [role="menuitem"]',
    '[data-testid="model-selector-panel"] [role="menuitemradio"]',
    '[data-testid="model-selector-panel"] button',
    '[role="menu"] [role="menuitem"]',
    '[role="menu"] [role="menuitemradio"]',
    '[role="menu"] [role="option"]',
    '[role="listbox"] [role="option"]',
    '[data-radix-popper-content-wrapper] [role="option"]',
    '[data-radix-popper-content-wrapper] [role="menuitem"]',
    '[data-radix-popper-content-wrapper] [role="menuitemradio"]',
    '.agy-fastpick [role="option"]',
    '.atelier-model-menu [role="option"]',
  ].join(',');

  function syncModelLogos(scanMenus = true) {
    const show = state.config?.composer?.showModelLogos !== false;
    const triggers = findModelTriggers();
    ensureTriggerObservers(triggers);
    if (!show) {
      removeModelLogos();
      for (const trigger of triggers) {
        syncTriggerMaxEffortHighlight(trigger);
      }
      return;
    }

    for (const trigger of triggers) {
      const txt = cleanElementText(trigger);
      const brand = detectBrand(txt);
      if (brand) {
        placeLogoBeforeModelName(trigger, brand);
      } else {
        clearNodeBrandLogo(trigger);
      }
      syncTriggerMaxEffortHighlight(trigger);
    }

    if (!scanMenus || !G.document.querySelector(MENU_CONTAINER_SEL)) return;

    const items = G.document.querySelectorAll(MODEL_MENU_ITEM_SEL);
    for (const item of items) {
      if (
        item.closest(`#${PANEL_HOST_ID}`) ||
        item.closest(`#${CONTEXT_POPOVER_ID}`) ||
        item.closest(`#${MODEL_QUOTA_BAR_ID}`) ||
        item.closest('.ag-atelier-inline-drawer') ||
        item.closest(TERMINAL_ANCESTOR_SEL) ||
        item.classList?.contains('ag-atelier-effort-label-btn')
      ) {
        continue;
      }
      const txt = cleanElementText(item);
      const brand = detectBrand(txt);
      if (brand) {
        placeLogoBeforeModelName(item, brand);
      } else {
        clearNodeBrandLogo(item);
      }
    }
  }

  const DEFAULT_ORCH_MODELS = ['Gemini 4 Neon', 'Gemini 4 Carbon', 'Gemini 4 Helium', 'Gemini 4 Argon', 'Claude Opus 5.5'];
  const EFFORT_TOKEN_PATTERN =
    'Extra\\s*High|Extra-High|XHigh|Rất\\s*cao|超高|Muy\\s*alto|Très\\s*élevé|Tres\\s*eleve|अति\\s*उच्च|अतिरिक्त|Extra|Max|Medium|Med|Trung\\s*bình|中|Medio|Moyen|मध्यम|High|Cao|高|Alto|Élevé|Eleve|उच्च|Low|Thấp|低|Bajo|Faible|निम्न';
  const EFFORT_LEVEL_RE = new RegExp(`^(?:${EFFORT_TOKEN_PATTERN})$`, 'i');
  const TRAILING_EFFORT_RE = new RegExp(`^(.*?)(\\s+)(${EFFORT_TOKEN_PATTERN})\\s*$`, 'i');
  const EFFORT_ALIAS_MAP = new Map([
    ['low', 'Low'],
    ['thấp', 'Low'],
    ['低', 'Low'],
    ['bajo', 'Low'],
    ['faible', 'Low'],
    ['निम्न', 'Low'],
    ['medium', 'Medium'],
    ['med', 'Medium'],
    ['trung bình', 'Medium'],
    ['中', 'Medium'],
    ['medio', 'Medium'],
    ['moyen', 'Medium'],
    ['मध्यम', 'Medium'],
    ['high', 'High'],
    ['cao', 'High'],
    ['高', 'High'],
    ['alto', 'High'],
    ['élevé', 'High'],
    ['eleve', 'High'],
    ['उच्च', 'High'],
    ['extra high', 'Extra High'],
    ['extra-high', 'Extra High'],
    ['extra', 'Extra High'],
    ['xhigh', 'Extra High'],
    ['rất cao', 'Extra High'],
    ['超高', 'Extra High'],
    ['muy alto', 'Extra High'],
    ['très élevé', 'Extra High'],
    ['tres eleve', 'Extra High'],
    ['अति उच्च', 'Extra High'],
    ['अतिरिक्त', 'Extra High'],
    ['max', 'Max'],
  ]);

  function cssEscapeSafe(str) {
    if (G.CSS && typeof G.CSS.escape === 'function') return G.CSS.escape(String(str || ''));
    return String(str || '').replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, '\\$1');
  }

  function normalizeEffortName(raw) {
    const s = String(raw || '')
      .replace(/[✓✔•]/g, ' ')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
    if (!s) return '';
    if (EFFORT_ALIAS_MAP.has(s)) return EFFORT_ALIAS_MAP.get(s);
    const stripped = s.replace(/\s*\([^)]*\)$/, '').trim();
    if (stripped && EFFORT_ALIAS_MAP.has(stripped)) return EFFORT_ALIAS_MAP.get(stripped);
    return '';
  }

  function defaultLevelsForModel(modelBase) {
    const discovered = discoveredEffortLevels.get(modelBase);
    if (Array.isArray(discovered) && discovered.length >= 2) return discovered;
    if (/\b(?:neon|hydrogen|helium)\b/i.test(String(modelBase || ''))) {
      return ['Low', 'Medium', 'High', 'Extra High'];
    }
    return ['Low', 'Medium', 'High'];
  }

  function isHighestEffortForModel(modelBase, effortRaw, explicitLevels = null) {
    const effort = normalizeEffortName(effortRaw);
    if (!effort) return false;
    if (effort === 'Extra High' || effort === 'Max') return true;
    const levels = Array.isArray(explicitLevels) && explicitLevels.length >= 2
      ? explicitLevels
      : defaultLevelsForModel(modelBase);
    const top = normalizeEffortName(levels[levels.length - 1]);
    return Boolean(top && top === effort);
  }

  function clearMaxEffortHighlight(container) {
    if (!container) return;
    const tagged = container.querySelectorAll('[data-ag-atelier-max-effort]');
    for (const node of tagged) {
      node.removeAttribute('data-ag-atelier-max-effort');
      node.classList?.remove('ag-atelier-max-effort-text');
    }
    const wraps = container.querySelectorAll('span[data-ag-atelier-effort-wrap="1"]');
    for (const wrap of wraps) {
      const parent = wrap.parentNode;
      if (parent) {
        while (wrap.firstChild) parent.insertBefore(wrap.firstChild, wrap);
        wrap.remove();
        if (typeof parent.normalize === 'function') parent.normalize();
      }
    }
  }

  function syncTriggerMaxEffortHighlight(trigger) {
    if (!trigger) return;
    isMutatingModelLogos = true;
    try {
      const fullText = cleanElementText(trigger);
      const m = TRAILING_EFFORT_RE.exec(fullText);
      if (!m) {
        clearMaxEffortHighlight(trigger);
        return;
      }
      const modelBase = m[1].trim();
      const effort = normalizeEffortName(m[3]);
      if (!isHighestEffortForModel(modelBase, effort)) {
        clearMaxEffortHighlight(trigger);
        return;
      }

      // 1. Prefer native dedicated effort <span> (e.g. <span class="opacity-70"> Extra High</span>)
      const spans = trigger.querySelectorAll('span');
      for (const sp of spans) {
        if (sp.classList?.contains(LOGO_CLASS) || sp.closest?.(`.${LOGO_CLASS}`)) continue;
        if (sp.children && sp.children.length > 0) continue;
        const txt = (sp.textContent || '').trim();
        if (EFFORT_LEVEL_RE.test(txt) && normalizeEffortName(txt) === effort) {
          if (sp.getAttribute('data-ag-atelier-max-effort') !== '1') {
            sp.setAttribute('data-ag-atelier-max-effort', '1');
            sp.classList?.add('ag-atelier-max-effort-text');
          }
          return;
        }
      }

      // 2. Fallback: wrap trailing effort text inside a single text node without altering model name
      const walk = G.document.createTreeWalker(trigger, G.NodeFilter.SHOW_TEXT);
      let tn;
      while ((tn = walk.nextNode())) {
        if (tn.parentElement?.closest?.(`.${LOGO_CLASS}`)) continue;
        const val = tn.nodeValue || '';
        const tm = TRAILING_EFFORT_RE.exec(val);
        if (!tm || !tn.parentNode) continue;
        const prefixLen = tm[1].length + tm[2].length;
        if (typeof tn.splitText === 'function' && prefixLen > 0 && prefixLen < val.length) {
          const effortTextNode = tn.splitText(prefixLen);
          const wrap = el('span', {
            className: 'ag-atelier-max-effort-text',
            'data-ag-atelier-max-effort': '1',
            'data-ag-atelier-effort-wrap': '1',
          });
          effortTextNode.parentNode.insertBefore(wrap, effortTextNode);
          wrap.appendChild(effortTextNode);
          return;
        }
      }
    } finally {
      isMutatingModelLogos = false;
    }
  }

  function readEffortMemory() {
    try {
      const raw = G.localStorage?.getItem('ag.prism.effortMemory.v1');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  function sleepMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function isOpenSubmenuNode(menuEl) {
    if (!menuEl || !menuEl.isConnected) return false;
    if (
      menuEl.hasAttribute('hidden') ||
      menuEl.hasAttribute('data-closed') ||
      menuEl.hasAttribute('data-ending-style') ||
      menuEl.getAttribute('aria-hidden') === 'true'
    ) {
      return false;
    }
    return true;
  }

  async function openBaseUiSubmenu(triggerEl, timeoutMs = 450) {
    if (!triggerEl || !triggerEl.isConnected) return null;
    const trigId = triggerEl.id || '';
    const controlsId = triggerEl.getAttribute?.('aria-controls') || '';

    const findExistingForTrigger = () => {
      if (controlsId) {
        const controlled = G.document.getElementById(controlsId);
        if (isOpenSubmenuNode(controlled) && controlled.getAttribute('role') === 'menu') {
          return controlled;
        }
      }
      if (trigId) {
        const direct = G.document.querySelector(
          `[role="menu"][data-nested][aria-labelledby="${cssEscapeSafe(trigId)}"]`
        );
        if (isOpenSubmenuNode(direct)) return direct;
      }
      return null;
    };

    const alreadyOpen = findExistingForTrigger();
    if (alreadyOpen) return alreadyOpen;

    const beforeSet = new Set(G.document.querySelectorAll('[role="menu"][data-nested]'));

    const findMatch = () => {
      const linked = findExistingForTrigger();
      if (linked) return linked;
      const all = G.document.querySelectorAll('[role="menu"][data-nested]');
      for (const m of all) {
        if (!beforeSet.has(m) && isOpenSubmenuNode(m)) return m;
      }
      return null;
    };

    try {
      if (typeof G.PointerEvent === 'function') {
        triggerEl.dispatchEvent(new G.PointerEvent('pointerover', { bubbles: true }));
      }
      if (typeof G.MouseEvent === 'function') {
        triggerEl.dispatchEvent(new G.MouseEvent('mouseover', { bubbles: true }));
      }
      if (typeof G.PointerEvent === 'function') {
        triggerEl.dispatchEvent(new G.PointerEvent('pointermove', { bubbles: true }));
      }
      if (typeof triggerEl.focus === 'function') triggerEl.focus({ preventScroll: true });
      if (typeof G.KeyboardEvent === 'function') {
        triggerEl.dispatchEvent(
          new G.KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true, cancelable: true })
        );
      }
    } catch {
      return null;
    }

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = findMatch();
      if (found) return found;
      await sleepMs(25);
    }
    return findMatch();
  }

  function closeBaseUiSubmenu(subMenuEl) {
    if (!subMenuEl || !subMenuEl.isConnected) return;
    try {
      subMenuEl.dispatchEvent(
        new G.KeyboardEvent('keydown', { key: 'ArrowLeft', code: 'ArrowLeft', bubbles: true, cancelable: true })
      );
    } catch {
      // Ignore
    }
  }

  function parseUsageGroupsFromContainer(container) {
    if (!container) return null;
    const groups = container.querySelectorAll('[role="group"]');
    if (!groups || groups.length === 0) return null;

    const buckets = {};
    let foundAny = false;

    for (const g of groups) {
      const fullText = (g.textContent || '').trim();
      if (!fullText) continue;
      let key = '';
      if (/gemini/i.test(fullText)) key = 'gemini';
      else if (/claude|gpt/i.test(fullText)) key = 'claudeGpt';
      if (!key) continue;

      const lines = Array.from(g.querySelectorAll('*'))
        .filter((x) => x.children.length === 0 && (x.textContent || '').trim())
        .map((x) => x.textContent.trim());

      let section = '';
      const entry = { h5: null, weekly: null };
      for (const line of lines) {
        if (/^weekly\s+limit$/i.test(line)) {
          section = 'weekly';
          if (!entry.weekly) entry.weekly = { pctLeft: null, resetText: '' };
          continue;
        }
        if (/^5h\s+limit$/i.test(line)) {
          section = 'h5';
          if (!entry.h5) entry.h5 = { pctLeft: null, resetText: '' };
          continue;
        }
        if (!section) continue;
        const pctM = /(\d{1,3})\s*%\s*left/i.exec(line);
        if (pctM && entry[section]) {
          entry[section].pctLeft = Math.min(100, Math.max(0, Number(pctM[1])));
          foundAny = true;
          continue;
        }
        if (/^resets?\s+in\s+/i.test(line) && entry[section]) {
          entry[section].resetText = line;
        }
      }

      // Fallback from SVG progress circles if text percentage missing
      const circles = g.querySelectorAll('circle[data-testid="quota-progress-circle"]');
      if (circles.length >= 2) {
        const parseCirclePct = (c) => {
          const da = parseFloat(c.getAttribute('stroke-dasharray') || '0');
          const off = parseFloat(c.getAttribute('stroke-dashoffset') || '0');
          if (da > 0 && Number.isFinite(off)) {
            return Math.min(100, Math.max(0, Math.round((1 - off / da) * 100)));
          }
          return null;
        };
        if (entry.weekly && !Number.isFinite(entry.weekly.pctLeft)) {
          const p = parseCirclePct(circles[0]);
          if (p !== null) {
            entry.weekly.pctLeft = p;
            foundAny = true;
          }
        }
        if (entry.h5 && !Number.isFinite(entry.h5.pctLeft)) {
          const p = parseCirclePct(circles[1]);
          if (p !== null) {
            entry.h5.pctLeft = p;
            foundAny = true;
          }
        }
      }

      if ((entry.h5 && Number.isFinite(entry.h5.pctLeft)) || (entry.weekly && Number.isFinite(entry.weekly.pctLeft))) {
        buckets[key] = entry;
      }
    }

    return foundAny ? buckets : null;
  }

  function saveSyncedQuota(buckets) {
    if (!buckets || typeof buckets !== 'object') return;
    const prev = state.syncedQuota?.buckets || {};
    const merged = {
      gemini: buckets.gemini || prev.gemini || null,
      claudeGpt: buckets.claudeGpt || prev.claudeGpt || null,
    };
    const next = {
      version: 2,
      syncedAt: Date.now(),
      buckets: merged,
    };
    state.syncedQuota = next;
    try {
      G.localStorage?.setItem(SYNCED_QUOTA_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage restrictions
    }
  }

  function scrapeOfficialUsageFromDom() {
    const menus = G.document.querySelectorAll('[role="menu"], [role="dialog"]');
    for (const node of menus) {
      if (node.id === MODEL_QUOTA_BAR_ID || node.closest(`#${PANEL_HOST_ID}`) || node.closest(`#${CONTEXT_POPOVER_ID}`)) {
        continue;
      }
      if (!node.querySelector('[role="group"]')) continue;
      const parsed = parseUsageGroupsFromContainer(node);
      if (parsed) {
        saveSyncedQuota(parsed);
        return true;
      }
    }
    return false;
  }

  async function stealthSyncRealQuota(panel) {
    if (!panel || !panel.isConnected) return;
    if (quotaSyncInFlight || selectionInFlight) return;
    const now = Date.now();
    if (state.syncedQuota?.buckets && now - (state.syncedQuota.syncedAt || 0) < 45000) return;
    if (now - lastQuotaAttemptAt < 10000) return;

    const viewUsage =
      panel.querySelector('[data-testid="model-selector-view-usage"]') ||
      Array.from(panel.querySelectorAll('[role="menuitem"][aria-haspopup="menu"]')).find((n) =>
        /\bview\s+usage\b/i.test(n.textContent || '')
      );
    if (!viewUsage) return;

    quotaSyncInFlight = true;
    lastQuotaAttemptAt = now;
    let subMenu = null;
    try {
      panel.setAttribute('data-ag-atelier-stealth-usage', '1');
      subMenu = await openBaseUiSubmenu(viewUsage, 500);
      if (subMenu) {
        subMenu.setAttribute('data-ag-atelier-stealth-submenu', '1');
        const deadline = Date.now() + 1500;
        let parsed = null;
        while (Date.now() < deadline && subMenu.isConnected) {
          parsed = parseUsageGroupsFromContainer(subMenu);
          const refreshing = Boolean(subMenu.querySelector('[data-testid="model-quota-refreshing"]'));
          if (parsed && !refreshing) break;
          if (parsed && Date.now() > deadline - 300) break;
          await sleepMs(80);
        }
        if (parsed) {
          saveSyncedQuota(parsed);
        }
        closeBaseUiSubmenu(subMenu);
        await sleepMs(50);
      }
    } catch {
      // Non-fatal
    } finally {
      if (subMenu && subMenu.isConnected) {
        subMenu.removeAttribute('data-ag-atelier-stealth-submenu');
      }
      if (panel && panel.isConnected) {
        panel.removeAttribute('data-ag-atelier-stealth-usage');
      }
      quotaSyncInFlight = false;
      if (!isDestroyed) {
        syncModelMenuQuota();
        if (state.contextPopoverOpen) renderContextPopover();
      }
    }
  }

  function getActiveQuotaBucketKey() {
    if (quotaBucketTab === 'gemini' || quotaBucketTab === 'claudeGpt') return quotaBucketTab;
    const trig = findModelTrigger();
    const modelText = trig ? cleanElementText(trig) : '';
    if (/\b(?:claude|opus|sonnet|haiku|gpt|openai|o1|o3|o4)\b/i.test(modelText)) return 'claudeGpt';
    return 'gemini';
  }

  function buildQuotaBarNode(synced, lang) {
    const buckets = synced?.version === 2 && synced.buckets ? synced.buckets : null;
    const activeKey = getActiveQuotaBucketKey();
    const bucket = buckets ? (buckets[activeKey] || buckets.gemini || buckets.claudeGpt) : null;

    const makeTabLogo = (brandId) =>
      el('span', { className: 'ag-atelier-quota-tab-logo', 'data-brand': brandId }, [buildBrandSvg(brandId)]);

    const makeTabBtn = (key, children) =>
      el(
        'button',
        {
          type: 'button',
          className: `ag-atelier-quota-tab${activeKey === key ? ' active' : ''}`,
          'data-quota-tab': key,
          onPointerdown: (ev) => ev.stopPropagation(),
          onClick: (ev) => {
            ev.stopPropagation();
            ev.preventDefault();
            quotaBucketTab = key;
            syncModelMenuQuota();
            syncModelLogos(true);
          },
        },
        children
      );

    const tr = I18N[normalizeLang(lang)];
    const head = el('div', { className: 'ag-atelier-quota-head' }, [
      el('span', { textContent: tr.quotaTitle }),
      el('div', { className: 'ag-atelier-quota-tabs' }, [
        makeTabBtn('gemini', [makeTabLogo('gemini'), el('span', { textContent: 'Gemini' })]),
        makeTabBtn('claudeGpt', [
          makeTabLogo('claude'),
          el('span', { textContent: 'Claude' }),
          el('span', { className: 'ag-atelier-quota-tab-sep', textContent: '·' }),
          makeTabLogo('openai'),
          el('span', { textContent: 'GPT' }),
        ]),
      ]),
    ]);

    if (!bucket) {
      const syncKey = `${lang}|syncing|${activeKey}`;
      return el('div', { id: MODEL_QUOTA_BAR_ID, role: 'presentation', 'data-quota-key': syncKey }, [
        head,
        el('div', {
          className: 'ag-atelier-quota-syncing',
          textContent: tr.quotaSyncing,
        }),
      ]);
    }

    const makeRow = (label, slot) => {
      const pctLeft = Number.isFinite(slot?.pctLeft) ? Math.min(100, Math.max(0, slot.pctLeft)) : null;
      const level = pctLeft === null ? 'ok' : pctLeft >= 50 ? 'ok' : pctLeft >= 20 ? 'warn' : 'low';
      const leftText = pctLeft !== null
        ? tr.quotaLeft.replace('{pct}', String(pctLeft))
        : '—';
      const resetSuffix = slot?.resetText ? ` · ${slot.resetText}` : '';
      return el('div', { className: 'ag-atelier-quota-row' }, [
        el('div', { className: 'ag-atelier-quota-meta' }, [
          el('span', { className: 'ag-atelier-quota-label', textContent: label }),
          el('span', { className: 'ag-atelier-quota-vals' }, [
            el('strong', { textContent: leftText }),
            resetSuffix ? el('span', { textContent: resetSuffix }) : null,
          ]),
        ]),
        el('div', { className: 'ag-atelier-quota-track' }, [
          el('div', {
            className: 'ag-atelier-quota-fill',
            'data-level': level,
            style: { width: `${pctLeft !== null ? Math.max(2, pctLeft) : 0}%` },
          }),
        ]),
      ]);
    };

    const h5 = bucket.h5 || {};
    const wk = bucket.weekly || {};
    const quotaKey = `${lang}|${activeKey}|${h5.pctLeft ?? 'n'}|${h5.resetText || ''}|${wk.pctLeft ?? 'n'}|${wk.resetText || ''}`;

    return el('div', { id: MODEL_QUOTA_BAR_ID, role: 'presentation', 'data-quota-key': quotaKey }, [
      head,
      makeRow(tr.quotaH5, h5),
      makeRow(tr.quotaWeekly, wk),
    ]);
  }

  function createEffortSlider({ levels, activeLevel, onSelect }) {
    const safeLevels = Array.isArray(levels) && levels.length >= 2 ? levels : ['Low', 'Medium', 'High'];
    const normActive = normalizeEffortName(activeLevel);
    let currentIdx = safeLevels.findIndex((l) => normalizeEffortName(l) === normActive);
    if (currentIdx < 0) currentIdx = Math.min(safeLevels.length - 1, 1);

    const track = el('div', { className: 'ag-atelier-effort-track', role: 'slider', 'aria-valuemin': '0', 'aria-valuemax': String(safeLevels.length - 1), 'aria-valuenow': String(currentIdx) });
    const fill = el('div', { className: 'ag-atelier-effort-fill' });
    const thumb = el('div', { className: 'ag-atelier-effort-thumb' });
    track.appendChild(fill);

    const stopNodes = safeLevels.map((lvl, idx) => {
      const pct = safeLevels.length > 1 ? (idx / (safeLevels.length - 1)) * 100 : 100;
      const dot = el('span', { className: 'ag-atelier-effort-stop', style: { left: `${pct}%` } });
      track.appendChild(dot);
      return dot;
    });
    track.appendChild(thumb);

    const labelBtns = safeLevels.map((lvl, idx) =>
      el('button', {
        type: 'button',
        className: 'ag-atelier-effort-label-btn',
        'data-effort-level': lvl,
        textContent: lvl,
        onPointerdown: (ev) => ev.stopPropagation(),
        onMousedown: (ev) => ev.stopPropagation(),
        onClick: (ev) => {
          ev.stopPropagation();
          ev.preventDefault();
          applyVisualIdx(idx);
          if (typeof onSelect === 'function') onSelect(safeLevels[idx]);
        },
      })
    );
    const labelsRow = el('div', { className: 'ag-atelier-effort-labels' }, labelBtns);

    function applyVisualRatio(ratio, snapIdx) {
      const pct = Math.max(0, Math.min(100, ratio * 100));
      fill.style.width = `${pct}%`;
      thumb.style.left = `${pct}%`;
      track.setAttribute('aria-valuenow', String(snapIdx));
      track.setAttribute('aria-valuetext', safeLevels[snapIdx] || '');
      for (let i = 0; i < stopNodes.length; i++) {
        stopNodes[i].classList.toggle('reached', i <= snapIdx);
      }
      const isMaxIdx = snapIdx === safeLevels.length - 1;
      for (let i = 0; i < labelBtns.length; i++) {
        const isActive = i === snapIdx;
        const isMaxActive = isActive && isMaxIdx;
        labelBtns[i].classList.toggle('active', isActive);
        labelBtns[i].classList.toggle('ag-atelier-max-effort-text', isMaxActive);
        if (isMaxActive) labelBtns[i].setAttribute('data-ag-atelier-max-effort', '1');
        else labelBtns[i].removeAttribute('data-ag-atelier-max-effort');
      }
    }

    function applyVisualIdx(idx) {
      currentIdx = Math.max(0, Math.min(safeLevels.length - 1, idx));
      const ratio = safeLevels.length > 1 ? currentIdx / (safeLevels.length - 1) : 1;
      applyVisualRatio(ratio, currentIdx);
    }

    applyVisualIdx(currentIdx);

    let dragging = false;
    let activePointerId = null;
    let dragSnapIdx = currentIdx;

    const ratioFromClientX = (clientX) => {
      if (!Number.isFinite(clientX)) return currentIdx / Math.max(1, safeLevels.length - 1);
      const rect = track.getBoundingClientRect();
      if (!(rect.width > 0)) return currentIdx / Math.max(1, safeLevels.length - 1);
      return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    };

    const onDocPointerMove = (ev) => {
      if (!dragging) return;
      if (activePointerId !== null && ev.pointerId !== undefined && ev.pointerId !== activePointerId) return;
      if (!track.isConnected) {
        dragging = false;
        activePointerId = null;
        G.removeEventListener('pointermove', onDocPointerMove, true);
        G.removeEventListener('pointerup', finishDrag, true);
        G.removeEventListener('pointercancel', finishDrag, true);
        return;
      }
      if (!Number.isFinite(ev?.clientX)) return;
      ev.stopPropagation();
      const r = ratioFromClientX(ev.clientX);
      dragSnapIdx = Math.round(r * (safeLevels.length - 1));
      applyVisualRatio(r, dragSnapIdx);
    };

    const finishDrag = (ev) => {
      if (!dragging) return;
      if (activePointerId !== null && ev.pointerId !== undefined && ev.pointerId !== activePointerId) return;
      ev.stopPropagation();
      dragging = false;
      const ptrId = activePointerId;
      activePointerId = null;
      track.classList.remove('dragging');
      G.removeEventListener('pointermove', onDocPointerMove, true);
      G.removeEventListener('pointerup', finishDrag, true);
      G.removeEventListener('pointercancel', finishDrag, true);
      try {
        if (ptrId !== null) track.releasePointerCapture(ptrId);
      } catch {
        // Ignore
      }
      if (!track.isConnected) return;
      if (Number.isFinite(ev?.clientX)) {
        const r = ratioFromClientX(ev.clientX);
        dragSnapIdx = Math.round(r * (safeLevels.length - 1));
      }
      applyVisualIdx(dragSnapIdx);
      if (typeof onSelect === 'function') onSelect(safeLevels[dragSnapIdx]);
    };

    track.addEventListener('pointerdown', (ev) => {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      ev.stopPropagation();
      ev.preventDefault();
      dragging = true;
      activePointerId = ev.pointerId ?? null;
      track.classList.add('dragging');
      G.addEventListener('pointermove', onDocPointerMove, true);
      G.addEventListener('pointerup', finishDrag, true);
      G.addEventListener('pointercancel', finishDrag, true);
      try {
        if (ev.pointerId !== undefined) track.setPointerCapture(ev.pointerId);
      } catch {
        // Ignore
      }
      const r = ratioFromClientX(ev.clientX);
      dragSnapIdx = Math.round(r * (safeLevels.length - 1));
      applyVisualRatio(r, dragSnapIdx);
    });

    track.addEventListener('pointermove', onDocPointerMove);
    track.addEventListener('pointerup', finishDrag);
    track.addEventListener('pointercancel', finishDrag);
    track.addEventListener('click', (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
    });

    const wrap = el('div', { className: 'ag-atelier-effort-wrap' }, [track, labelsRow]);
    wrap.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    wrap.addEventListener('pointerup', (ev) => ev.stopPropagation());
    wrap.addEventListener('mousedown', (ev) => ev.stopPropagation());
    wrap.addEventListener('mouseup', (ev) => ev.stopPropagation());
    wrap.addEventListener('click', (ev) => ev.stopPropagation());
    return wrap;
  }

  function findMatchingEffortRadio(radios, targetNorm, modelBase) {
    if (!Array.isArray(radios) || radios.length === 0) return null;
    const byText = radios.find((r) => normalizeEffortName(cleanElementText(r)) === targetNorm);
    if (byText) return byText;
    const byAttr = radios.find((r) => {
      const raw =
        r.getAttribute?.('data-value') ||
        r.getAttribute?.('value') ||
        r.getAttribute?.('aria-label') ||
        '';
      return normalizeEffortName(raw) === targetNorm;
    });
    if (byAttr) return byAttr;
    const expectedLevels = defaultLevelsForModel(modelBase);
    const targetIdx = expectedLevels.indexOf(targetNorm);
    if (targetIdx >= 0) {
      return radios[Math.min(targetIdx, radios.length - 1)];
    }
    return null;
  }

  async function probeEffortLevelsForRow(rowEl, modelBase) {
    if (!rowEl || !rowEl.isConnected || selectionInFlight || quotaSyncInFlight || activeProbePromise) return;
    if (discoveredEffortLevels.has(modelBase)) return;
    activeProbePromise = (async () => {
      let subMenu = null;
      try {
        subMenu = await openBaseUiSubmenu(rowEl, 350);
        if (!subMenu || selectionInFlight) return;
        const radios = Array.from(subMenu.querySelectorAll('[role="menuitemradio"]'));
        const levels = radios.map((r) => normalizeEffortName(cleanElementText(r))).filter(Boolean);
        if (levels.length >= 2) {
          discoveredEffortLevels.set(modelBase, levels);
        }
        if (!selectionInFlight) {
          closeBaseUiSubmenu(subMenu);
          await sleepMs(30);
          syncModelMenuQuota();
        }
      } catch {
        // Ignore
      }
    })().finally(() => {
      activeProbePromise = null;
    });
    await activeProbePromise;
  }

  async function probeOrchModels(orchRowEl) {
    if (!orchRowEl || !orchRowEl.isConnected || selectionInFlight || quotaSyncInFlight || activeProbePromise) return;
    if (Array.isArray(discoveredOrchModels) && discoveredOrchModels.length > 0) return;
    activeProbePromise = (async () => {
      let subMenu = null;
      try {
        subMenu = await openBaseUiSubmenu(orchRowEl, 400);
        if (!subMenu || selectionInFlight) return;
        const rows = Array.from(subMenu.querySelectorAll('[data-testid="orchestrator-picker-row"]'));
        const bases = rows
          .map((r) => (r.getAttribute('data-model-base') || cleanElementText(r)).trim())
          .filter(Boolean);
        if (bases.length > 0) {
          discoveredOrchModels = bases;
        }
        if (!selectionInFlight) {
          closeBaseUiSubmenu(subMenu);
          await sleepMs(30);
          syncModelMenuQuota();
        }
      } catch {
        // Ignore
      }
    })().finally(() => {
      activeProbePromise = null;
    });
    await activeProbePromise;
  }

  async function selectModelEffort(rowEl, modelBase, targetLevel) {
    if (!rowEl || !rowEl.isConnected || selectionInFlight) return;
    selectionInFlight = true;
    let subMenu = null;
    try {
      if (activeProbePromise) {
        await Promise.race([activeProbePromise.catch(() => {}), sleepMs(400)]);
      }
      subMenu = await openBaseUiSubmenu(rowEl, 550);
      if (!subMenu) return;
      const targetNorm = normalizeEffortName(targetLevel);
      const radios = Array.from(subMenu.querySelectorAll('[role="menuitemradio"]'));
      const levels = radios.map((r) => normalizeEffortName(cleanElementText(r))).filter(Boolean);
      if (levels.length >= 2) discoveredEffortLevels.set(modelBase, levels);

      const match = findMatchingEffortRadio(radios, targetNorm, modelBase);
      if (match) {
        match.click();
        await sleepMs(60);
      }
      if (subMenu.isConnected) {
        closeBaseUiSubmenu(subMenu);
      }
    } finally {
      selectionInFlight = false;
      setManagedTimeout(() => scheduleSync(DIRTY_COMPOSER | DIRTY_MENU | DIRTY_TELEMETRY, { immediate: true }), 80);
    }
  }

  async function selectOrchestratorModelEffort(orchRowEl, subModelBase, targetLevel) {
    if (!orchRowEl || !orchRowEl.isConnected || selectionInFlight) return;
    selectionInFlight = true;
    let sub1 = null;
    let sub2 = null;
    try {
      if (activeProbePromise) {
        await Promise.race([activeProbePromise.catch(() => {}), sleepMs(400)]);
      }
      sub1 = await openBaseUiSubmenu(orchRowEl, 550);
      if (!sub1) return;
      const pickerRows = Array.from(sub1.querySelectorAll('[data-testid="orchestrator-picker-row"]'));
      const bases = pickerRows.map((r) => (r.getAttribute('data-model-base') || cleanElementText(r)).trim()).filter(Boolean);
      if (bases.length > 0) discoveredOrchModels = bases;

      const targetRow =
        pickerRows.find((r) => (r.getAttribute('data-model-base') || '').trim().toLowerCase() === subModelBase.toLowerCase()) ||
        pickerRows.find((r) => cleanElementText(r).toLowerCase().includes(subModelBase.toLowerCase()));
      if (!targetRow) {
        closeBaseUiSubmenu(sub1);
        return;
      }

      sub2 = await openBaseUiSubmenu(targetRow, 550);
      if (!sub2) {
        closeBaseUiSubmenu(sub1);
        return;
      }

      const targetNorm = normalizeEffortName(targetLevel);
      const radios = Array.from(sub2.querySelectorAll('[role="menuitemradio"]'));
      const levels = radios.map((r) => normalizeEffortName(cleanElementText(r))).filter(Boolean);
      if (levels.length >= 2) discoveredEffortLevels.set(subModelBase, levels);

      const match = findMatchingEffortRadio(radios, targetNorm, subModelBase);
      if (match) {
        match.click();
        await sleepMs(60);
      }
      if (sub2 && sub2.isConnected) closeBaseUiSubmenu(sub2);
      if (sub1 && sub1.isConnected) closeBaseUiSubmenu(sub1);
    } finally {
      selectionInFlight = false;
      setManagedTimeout(() => scheduleSync(DIRTY_COMPOSER | DIRTY_MENU | DIRTY_TELEMETRY, { immediate: true }), 80);
    }
  }

  function parseOrchCurrentLabel(orchRow) {
    const subNode = orchRow?.querySelector('[data-testid="model-selector-orchestrator-model"]');
    const raw = (subNode ? subNode.textContent : '').trim();
    const m = TRAILING_EFFORT_RE.exec(raw);
    if (m) {
      const effort = normalizeEffortName(m[3]);
      if (effort) return { model: m[1].trim(), effort };
    }
    const mem = readEffortMemory();
    const memOrch = mem?.orch && typeof mem.orch === 'object' ? mem.orch : null;
    if (memOrch) {
      const firstKey = Object.keys(memOrch)[0];
      if (firstKey) return { model: firstKey, effort: normalizeEffortName(memOrch[firstKey]) || 'High' };
    }
    return { model: DEFAULT_ORCH_MODELS[0], effort: 'High' };
  }

  function syncDrawerOpenStates(panel) {
    const drawers = panel.querySelectorAll('.ag-atelier-inline-drawer');
    for (const d of drawers) {
      const key = d.getAttribute('data-ag-atelier-drawer-key') || '';
      d.classList.toggle('open', Boolean(key && key === expandedDrawerKey));
    }
    const orchRow = panel.querySelector('[data-testid="model-selector-orchestrator"]');
    if (orchRow) {
      orchRow.setAttribute('data-ag-atelier-drawer-open', expandedDrawerKey === 'orch' ? '1' : '0');
    }
  }

  function syncModelMenuInlineDrawers(panel) {
    const effortGroups = Array.from(panel.querySelectorAll('[data-testid="model-selector-effort-group"]'));
    const orchRow = panel.querySelector('[data-testid="model-selector-orchestrator"]');

    // Determine initial expanded drawer when menu freshly opens
    if (!drawerTouchedThisOpen) {
      let activeModelKey = '';
      for (const eg of effortGroups) {
        const row = eg.closest('[role="menuitem"]');
        if (row && row.querySelector('span.ml-auto')) {
          activeModelKey = `model:${eg.getAttribute('data-model-base') || ''}`;
          break;
        }
      }
      if (!activeModelKey && orchRow && orchRow.querySelector('span.ml-auto')) {
        activeModelKey = 'orch';
      }
      if (activeModelKey) expandedDrawerKey = activeModelKey;
    }

    // 1. Model effort rows
    for (const eg of effortGroups) {
      const row = eg.closest('[role="menuitem"]');
      if (!row || !row.parentElement) continue;
      const modelBase = (eg.getAttribute('data-model-base') || cleanElementText(eg)).trim();
      if (!modelBase) continue;

      row.setAttribute('data-ag-atelier-effort-row', '1');
      row.setAttribute('data-ag-atelier-model-base', modelBase);

      let currentEffort = '';
      let effortSpanNode = null;
      const spans = row.querySelectorAll('span');
      for (const sp of spans) {
        if (sp.children && sp.children.length > 0) continue;
        const txt = (sp.textContent || '').trim();
        if (EFFORT_LEVEL_RE.test(txt)) {
          currentEffort = normalizeEffortName(txt);
          effortSpanNode = sp;
          break;
        }
      }
      const levels = defaultLevelsForModel(modelBase);
      if (!currentEffort) currentEffort = levels[Math.min(levels.length - 1, 1)];
      if (effortSpanNode) {
        const rowIsMax = isHighestEffortForModel(modelBase, currentEffort, levels);
        if (rowIsMax) {
          effortSpanNode.setAttribute('data-ag-atelier-max-effort', '1');
          effortSpanNode.classList?.add('ag-atelier-max-effort-text');
        } else {
          effortSpanNode.removeAttribute('data-ag-atelier-max-effort');
          effortSpanNode.classList?.remove('ag-atelier-max-effort-text');
        }
      }

      const drawerKey = `model:${modelBase}`;
      if (!boundRowClicks.has(row)) {
        boundRowClicks.add(row);
        row.addEventListener(
          'click',
          (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            drawerTouchedThisOpen = true;
            expandedDrawerKey = expandedDrawerKey === drawerKey ? '' : drawerKey;
            syncDrawerOpenStates(panel);
            if (expandedDrawerKey === drawerKey) {
              probeEffortLevelsForRow(row, modelBase);
            }
          },
          true
        );
      }

      const sliderKey = `${modelBase}|${levels.join(',')}|${currentEffort}`;
      let drawer = row.parentElement.querySelector(
        `:scope > .ag-atelier-inline-drawer[data-ag-atelier-drawer-key="${cssEscapeSafe(drawerKey)}"]`
      );
      if (!drawer) {
        drawer = el('div', {
          className: `ag-atelier-inline-drawer${expandedDrawerKey === drawerKey ? ' open' : ''}`,
          'data-ag-atelier-drawer-key': drawerKey,
          'data-ag-atelier-effort-drawer': modelBase,
        });
        row.parentElement.insertBefore(drawer, row.nextSibling);
      } else if (row.nextSibling !== drawer) {
        row.parentElement.insertBefore(drawer, row.nextSibling);
      }

      if (
        drawer.getAttribute('data-slider-key') !== sliderKey &&
        !selectionInFlight &&
        !drawer.querySelector('.ag-atelier-effort-track.dragging')
      ) {
        drawer.setAttribute('data-slider-key', sliderKey);
        while (drawer.firstChild) drawer.removeChild(drawer.firstChild);
        drawer.appendChild(
          el('div', { className: 'ag-atelier-inline-drawer-inner' }, [
            createEffortSlider({
              levels,
              activeLevel: currentEffort,
              onSelect: (lvl) => selectModelEffort(row, modelBase, lvl),
            }),
          ])
        );
      }
    }

    // 2. Orchestrator row + inline downward drawer
    if (orchRow && orchRow.parentElement) {
      if (!orchRow.querySelector('.ag-atelier-orch-chev')) {
        orchRow.appendChild(
          svgEl('svg', { className: 'ag-atelier-orch-chev', width: '14', height: '14', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
            svgEl('path', { d: 'M6 9l6 6 6-6', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
          ])
        );
      }

      const parsedOrch = parseOrchCurrentLabel(orchRow);
      if (!orchSelectedModel) orchSelectedModel = parsedOrch.model;
      if (!orchSelectedEffort) orchSelectedEffort = parsedOrch.effort;

      const orchModels = Array.isArray(discoveredOrchModels) && discoveredOrchModels.length > 0
        ? discoveredOrchModels
        : DEFAULT_ORCH_MODELS;
      if (!orchModels.includes(orchSelectedModel)) {
        orchSelectedModel = orchModels.includes(parsedOrch.model) ? parsedOrch.model : orchModels[0];
      }

      const orchLevels = defaultLevelsForModel(orchSelectedModel);
      if (!orchLevels.some((l) => normalizeEffortName(l) === normalizeEffortName(orchSelectedEffort))) {
        orchSelectedEffort = orchLevels[orchLevels.length - 1];
      }

      if (!boundRowClicks.has(orchRow)) {
        boundRowClicks.add(orchRow);
        orchRow.addEventListener(
          'click',
          (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            drawerTouchedThisOpen = true;
            const latest = parseOrchCurrentLabel(orchRow);
            if (latest.model) orchSelectedModel = latest.model;
            if (latest.effort) orchSelectedEffort = latest.effort;
            expandedDrawerKey = expandedDrawerKey === 'orch' ? '' : 'orch';
            syncModelMenuQuota();
            if (expandedDrawerKey === 'orch') {
              probeOrchModels(orchRow);
            }
          },
          true
        );
      }

      const orchDrawerKey = `orch|${orchModels.join(',')}|${orchSelectedModel}|${orchLevels.join(',')}|${orchSelectedEffort}`;
      let orchDrawer = orchRow.parentElement.querySelector(
        ':scope > .ag-atelier-inline-drawer[data-ag-atelier-orch-drawer="1"]'
      );
      if (!orchDrawer) {
        orchDrawer = el('div', {
          className: `ag-atelier-inline-drawer${expandedDrawerKey === 'orch' ? ' open' : ''}`,
          'data-ag-atelier-drawer-key': 'orch',
          'data-ag-atelier-orch-drawer': '1',
        });
        orchRow.parentElement.insertBefore(orchDrawer, orchRow.nextSibling);
      } else if (orchRow.nextSibling !== orchDrawer) {
        orchRow.parentElement.insertBefore(orchDrawer, orchRow.nextSibling);
      }

      if (
        orchDrawer.getAttribute('data-orch-key') !== orchDrawerKey &&
        !selectionInFlight &&
        !orchDrawer.querySelector('.ag-atelier-effort-track.dragging')
      ) {
        orchDrawer.setAttribute('data-orch-key', orchDrawerKey);
        while (orchDrawer.firstChild) orchDrawer.removeChild(orchDrawer.firstChild);

        const modelButtons = orchModels.map((mName) => {
          const brand = detectBrand(mName);
          const isSel = mName === orchSelectedModel;
          return el(
            'button',
            {
              type: 'button',
              className: `ag-atelier-orch-item${isSel ? ' active' : ''}`,
              'data-orch-submodel': mName,
              onPointerdown: (ev) => ev.stopPropagation(),
              onMousedown: (ev) => ev.stopPropagation(),
              onClick: (ev) => {
                ev.stopPropagation();
                ev.preventDefault();
                orchSelectedModel = mName;
                const mem = readEffortMemory();
                const remembered = normalizeEffortName(mem?.orch?.[mName] || '');
                const lvls = defaultLevelsForModel(mName);
                const nextEff =
                  (remembered && lvls.includes(remembered) ? remembered : '') ||
                  (lvls.includes(orchSelectedEffort) ? orchSelectedEffort : lvls[lvls.length - 1]);
                orchSelectedEffort = nextEff;
                syncModelMenuQuota();
                selectOrchestratorModelEffort(orchRow, mName, nextEff);
              },
            },
            [
              brand ? el('span', { className: LOGO_CLASS, 'data-brand': brand.id }, [buildBrandSvg(brand.id)]) : null,
              el('span', { textContent: mName }),
              isSel ? el('span', { className: 'ag-atelier-orch-check', textContent: '✓' }) : null,
            ]
          );
        });

        const orchBody = el('div', { className: 'ag-atelier-orch-drawer-body' }, [
          el('div', { className: 'ag-atelier-orch-list' }, modelButtons),
          createEffortSlider({
            levels: orchLevels,
            activeLevel: orchSelectedEffort,
            onSelect: (lvl) => {
              orchSelectedEffort = lvl;
              selectOrchestratorModelEffort(orchRow, orchSelectedModel, lvl);
            },
          }),
        ]);
        orchBody.addEventListener('pointerdown', (ev) => ev.stopPropagation());
        orchBody.addEventListener('mousedown', (ev) => ev.stopPropagation());
        orchBody.addEventListener('click', (ev) => ev.stopPropagation());

        orchDrawer.appendChild(el('div', { className: 'ag-atelier-inline-drawer-inner' }, [orchBody]));
      }
    }

    syncDrawerOpenStates(panel);
  }

  function syncModelMenuQuota() {
    scrapeOfficialUsageFromDom();
    const panel = G.document.querySelector('[data-testid="model-selector-panel"]');

    if (!panel || panel.closest(`#${PANEL_HOST_ID}`) || panel.closest(`#${CONTEXT_POPOVER_ID}`)) {
      if (lastModelMenuOpen) {
        lastModelMenuOpen = false;
        drawerTouchedThisOpen = false;
        expandedDrawerKey = '';
        syncModelLogos(false);
        setManagedTimeout(() => {
          if (!isDestroyed) syncModelLogos(false);
        }, 120);
      }
      const stale = G.document.getElementById(MODEL_QUOTA_BAR_ID);
      if (stale) stale.remove();
      return;
    }

    const outerMenu = panel.closest('[role="menu"]');
    if (outerMenu) {
      outerMenu.setAttribute('data-ag-atelier-model-menu', '1');
      panel.removeAttribute('data-ag-atelier-model-menu');
    }

    const justOpened = !lastModelMenuOpen;
    if (justOpened) {
      lastModelMenuOpen = true;
      drawerTouchedThisOpen = false;
      expandedDrawerKey = '';
      orchSelectedModel = '';
      orchSelectedEffort = '';
      setManagedTimeout(() => {
        if (panel.isConnected) stealthSyncRealQuota(panel);
      }, 120);
    }

    syncModelMenuInlineDrawers(panel);

    let anchor = panel.querySelector('[data-testid="model-selector-view-usage"]');
    if (!anchor) {
      const items = panel.querySelectorAll('[role="menuitem"], [role="menuitemradio"], button, a');
      for (const it of items) {
        if (/\bview\s+usage\b/i.test(it.textContent || '')) {
          anchor = it;
          break;
        }
      }
    }
    if (anchor) {
      if (anchor.getAttribute('data-ag-atelier-hidden-usage-row') !== '1') {
        anchor.setAttribute('data-ag-atelier-hidden-usage-row', '1');
      }
      if (anchor.parentElement && anchor.parentElement.getAttribute('data-ag-atelier-usage-footer') !== '1') {
        anchor.parentElement.setAttribute('data-ag-atelier-usage-footer', '1');
      }
    }

    const lang = normalizeLang(state.config?.ui?.language);
    const nextNode = buildQuotaBarNode(state.syncedQuota, lang);
    const existing = panel.querySelector(`#${MODEL_QUOTA_BAR_ID}`);
    if (existing) {
      if (existing.getAttribute('data-quota-key') === nextNode.getAttribute('data-quota-key')) {
        return;
      }
      existing.replaceWith(nextNode);
      return;
    }

    if (anchor && anchor.parentElement) {
      const prevSep = anchor.previousElementSibling;
      if (prevSep && (prevSep.getAttribute('role') === 'separator' || prevSep.tagName === 'HR')) {
        anchor.parentElement.insertBefore(nextNode, prevSep);
      } else {
        anchor.parentElement.insertBefore(nextNode, anchor);
      }
    } else {
      panel.appendChild(nextNode);
    }
  }

  function findComposerFooter() {
    const selectors = [
      '[data-testid="composer-footer"]',
      '[data-testid="agent-input-footer"]',
      '.agy-composer-footer',
      '[data-testid="agent-input-box"] footer',
      '[data-testid="agent-input-box"] > div:last-child',
      '.atelier-composer-footer',
    ];
    for (const sel of selectors) {
      const node = G.document.querySelector(sel);
      if (node && !node.closest(`#${PANEL_HOST_ID}`)) return node;
    }
    return null;
  }

  function detectConversationId() {
    const cascadeNode = G.document.querySelector('[data-cascade-id], [data-conversation-id]');
    if (cascadeNode) {
      const val = cascadeNode.getAttribute('data-cascade-id') || cascadeNode.getAttribute('data-conversation-id');
      if (val && /^[0-9a-f-]{8,64}$/i.test(val.trim())) return val.trim();
    }
    const hrefMatch = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(G.location?.href || '');
    return hrefMatch ? hrefMatch[0] : '';
  }

  async function maybeRefreshTranscriptTokens() {
    if (isDestroyed || G.document.hidden) return;
    const convId = detectConversationId();
    if (!convId || !state.studioUrl) return;
    const now = Date.now();
    if (convId === state.transcriptConvId && now - state.lastTranscriptFetchAt < 3000) return;

    state.transcriptConvId = convId;
    state.lastTranscriptFetchAt = now;
    try {
      const res = await G.fetch(`${state.studioUrl}/api/context?conversationId=${encodeURIComponent(convId)}`);
      if (!res.ok || isDestroyed) return;
      const data = await res.json();
      if (!isDestroyed && data && data.source === 'transcript' && Number.isFinite(data.tokens)) {
        state.transcriptTokens = data.tokens;
        state.transcriptBreakdown = data.breakdown || null;
        state.transcriptMeta = data;
        if (Number.isFinite(data.speedTokPerSec)) {
          state.transcriptSpeed = data.speedTokPerSec;
        }
        syncContextMeter(true);
      }
    } catch {
      // Fall back silently to live DOM estimation
    }
  }

  function syncLiveSpeed() {
    if (isDestroyed || G.document.hidden) return;
    const convEl = G.document.querySelector('[data-testid="conversation-view"]');
    const stopBtn = G.document.querySelector('button[aria-label*="Stop" i], [data-testid*="stop-generation"]');
    const len = convEl ? (convEl.textContent || '').length : 0;
    const now = Date.now();
    const deltaChars = len - state.streamLastLen;

    if (stopBtn && state.streamLastTs > 0 && deltaChars >= 8 && deltaChars <= 600 && now - state.streamLastTs < 4000) {
      const dtSec = Math.max(0.25, (now - state.streamLastTs) / 1000);
      const instTokSec = Math.min(450, Math.max(1, (deltaChars / 3.6) / dtSec));
      state.liveTokPerSec =
        state.liveTokPerSec !== null ? state.liveTokPerSec * 0.6 + instTokSec * 0.4 : instTokSec;
      state.isStreamingNow = true;
      clearManagedTimer(streamIdleTimer);
      streamIdleTimer = setManagedTimeout(() => {
        streamIdleTimer = null;
        state.isStreamingNow = false;
        if (!G.document.hidden) syncContextMeter(true);
      }, 1800);
    } else if (stopBtn) {
      state.isStreamingNow = true;
    } else if (!stopBtn && now - state.streamLastTs > 2000) {
      state.isStreamingNow = false;
    }

    state.streamLastLen = len;
    state.streamLastTs = now;
  }

  function estimateDomTokens() {
    const convEl = G.document.querySelector('[data-testid="conversation-view"], .agy-conversation, .atelier-chat-column, main');
    const editorEl = G.document.querySelector('[data-testid="agent-input-box"], [data-testid="composer-editor"], [contenteditable="true"]');
    let proseChars = 0;
    let codeChars = 0;

    if (convEl) {
      const totalChars = (convEl.textContent || '').length;
      const codeNodes = convEl.querySelectorAll('pre, code');
      for (const c of codeNodes) codeChars += (c.textContent || '').length;
      proseChars = Math.max(0, totalChars - codeChars);
    }
    if (editorEl) {
      proseChars += (editorEl.textContent || '').length;
    }

    return Math.round(proseChars / 3.8 + codeChars / 3.0);
  }

  function closeContextPopover() {
    state.contextPopoverOpen = false;
    const pop = G.document.getElementById(CONTEXT_POPOVER_ID);
    if (pop) pop.remove();
    const btn = G.document.getElementById(CONTEXT_METER_ID);
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function formatContextPct(tokens, total) {
    const val = Math.max(0, Number(tokens) || 0);
    if (val <= 0) return '0%';
    const raw = (val / Math.max(1, total)) * 100;
    if (raw < 0.1) return '<0.1%';
    if (raw < 10) return `${raw.toFixed(1)}%`;
    return `${Math.round(raw)}%`;
  }

  function makeMiniChevronSvg(direction = 'right') {
    const d = direction === 'down' ? 'M6 9l6 6 6-6' : 'M9 6l6 6-6 6';
    return svgEl('svg', { className: 'ag-atelier-ctx-chev', width: '12', height: '12', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
      svgEl('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
    ]);
  }

  function renderContextPopover() {
    const existing = G.document.getElementById(CONTEXT_POPOVER_ID);
    if (!state.contextPopoverOpen) {
      if (existing) existing.remove();
      return;
    }

    const meter = G.document.getElementById(CONTEXT_METER_ID);
    if (!meter) return;

    const trigger = findModelTrigger();
    const modelText = trigger ? cleanElementText(trigger) : '';
    const brand = detectBrand(modelText);
    const meta = state.transcriptMeta && state.transcriptConvId === detectConversationId() ? state.transcriptMeta : null;
    const bd = meta ? (state.transcriptBreakdown || meta.breakdown || null) : null;
    const overrideMax = Number(state.config?.composer?.contextMaxTokensOverride || 0);
    const metaMax = Number(meta?.maxContextTokens || bd?.maxContextTokens || 0);
    const maxTokens = overrideMax > 0 ? overrideMax : (metaMax > 0 ? metaMax : (brand?.ctx || 200000));
    const usedTokens =
      state.transcriptTokens !== null && state.transcriptConvId === detectConversationId()
        ? state.transcriptTokens
        : estimateDomTokens();
    const pct = Math.min(100, Math.round((usedTokens / Math.max(1, maxTokens)) * 100));
    const remainingTokens = Number.isFinite(meta?.remainingTokens)
      ? Math.max(0, meta.remainingTokens)
      : Math.max(0, maxTokens - usedTokens);
    const lang = normalizeLang(state.config?.ui?.language);
    const tr = I18N[lang];
    const spdRaw = state.isStreamingNow
      ? (state.liveTokPerSec || state.transcriptSpeed || 0)
      : (state.transcriptSpeed || state.liveTokPerSec || 0);
    const spdVal = spdRaw > 0 ? (spdRaw >= 100 ? Math.round(spdRaw) : Number(spdRaw.toFixed(1))) : 0;

    const freshInput = bd ? Math.max(0, Number(bd.inputTokens) || 0) : usedTokens;
    const cacheRead = bd ? Math.max(0, Number(bd.cacheReadTokens) || 0) : 0;
    const cacheWrite = Math.max(0, Number(bd?.cacheCreationTokens ?? meta?.cacheCreationTokens ?? 0) || 0);
    const thinkingTok = Math.max(0, Number(bd?.thinkingTokens ?? bd?.reasoningTokens ?? meta?.thinkingTokens ?? meta?.reasoningTokens ?? 0) || 0);
    const toolTok = Math.max(0, Number(bd?.toolTokens ?? meta?.toolTokens ?? 0) || 0);
    const outputTok = bd ? Math.max(0, Number(bd.outputTokens) || 0) : 0;

    const segments = [];
    if (bd) {
      segments.push({
        label: tr.ctxFresh,
        tokens: freshInput,
        color: '#4285F4',
      });
      segments.push({
        label: tr.ctxCacheRead,
        tokens: cacheRead,
        color: '#34A853',
      });
      if (cacheWrite > 0) {
        segments.push({
          label: tr.ctxCacheWrite,
          tokens: cacheWrite,
          color: '#FBBC05',
        });
      }
      if (thinkingTok > 0) {
        segments.push({
          label: tr.ctxThinking,
          tokens: thinkingTok,
          color: cacheWrite > 0 ? '#A142F4' : '#FBBC05',
        });
      }
      if (toolTok > 0) {
        segments.push({
          label: tr.ctxTools,
          tokens: toolTok,
          color: '#24C1E0',
        });
      }
      segments.push({
        label: tr.ctxOutput,
        tokens: outputTok,
        color: '#EA4335',
      });
    } else {
      segments.push({
        label: tr.ctxEstimated,
        tokens: usedTokens,
        color: '#4285F4',
      });
    }

    const totalPrompt = freshInput + cacheRead;
    const cacheHitPct = Number.isFinite(meta?.cacheHitRate)
      ? Math.round(meta.cacheHitRate * (meta.cacheHitRate <= 1 ? 100 : 1))
      : totalPrompt > 0 && cacheRead > 0
        ? Math.round((cacheRead / totalPrompt) * 100)
        : null;

    const pop = existing || el('div', { id: CONTEXT_POPOVER_ID, role: 'dialog', 'aria-label': 'Context window' });
    while (pop.firstChild) pop.removeChild(pop.firstChild);

    // Header row: Context window | 89.9K / 1M (9%) ▾
    pop.appendChild(
      el('div', { className: 'ag-atelier-ctx-pop-head' }, [
        el('div', { className: 'ag-atelier-ctx-pop-title' }, [
          el('span', { className: 'ag-atelier-ctx-spark', 'aria-hidden': 'true' }, [buildGoogleSparkMark(14)]),
          el('span', { textContent: tr.ctxWindow }),
        ]),
        el(
          'button',
          {
            type: 'button',
            className: 'ag-atelier-ctx-pop-summary',
            title: tr.close,
            onClick: (ev) => {
              ev.stopPropagation();
              closeContextPopover();
            },
          },
          [
            el('span', { textContent: `${formatTokens(usedTokens)} / ${formatTokens(maxTokens)} (${pct}%)` }),
            makeMiniChevronSvg('down'),
          ]
        ),
      ])
    );

    // Multi-segment horizontal progress bar
    const barNodes = [];
    for (const seg of segments) {
      if (seg.tokens <= 0) continue;
      const segPct = Math.min(100, (seg.tokens / Math.max(1, maxTokens)) * 100);
      barNodes.push(
        el('div', {
          className: 'ag-atelier-ctx-bar-seg',
          title: `${seg.label}: ${formatTokens(seg.tokens)} (${formatContextPct(seg.tokens, maxTokens)})`,
          style: {
            width: `${segPct.toFixed(3)}%`,
            background: seg.color,
          },
        })
      );
    }
    pop.appendChild(el('div', { className: 'ag-atelier-ctx-pop-bar' }, barNodes));

    // Borderless 3-column breakdown list
    const listRows = [];
    for (const seg of segments) {
      listRows.push(
        el('div', { className: 'ag-atelier-ctx-row' }, [
          el('span', { className: 'ag-atelier-ctx-swatch', style: { background: seg.color } }),
          el('span', { className: 'ag-atelier-ctx-label', textContent: seg.label }),
          el('span', { className: 'ag-atelier-ctx-tok', textContent: formatTokens(seg.tokens) }),
          el('span', { className: 'ag-atelier-ctx-pct', textContent: formatContextPct(seg.tokens, maxTokens) }),
        ])
      );
    }
    listRows.push(
      el('div', { className: 'ag-atelier-ctx-row ag-atelier-ctx-row-free' }, [
        el('span', { className: 'ag-atelier-ctx-swatch ag-atelier-ctx-swatch-free' }),
        el('span', { className: 'ag-atelier-ctx-label', textContent: tr.ctxFree }),
        el('span', { className: 'ag-atelier-ctx-tok', textContent: formatTokens(remainingTokens) }),
        el('span', { className: 'ag-atelier-ctx-pct', textContent: formatContextPct(remainingTokens, maxTokens) }),
      ])
    );
    pop.appendChild(el('div', { className: 'ag-atelier-ctx-list' }, listRows));

    // Subtle hairline divider + collapsible footer row (Session & speed only)
    const activeModelName = (bd?.model || modelText || '—').trim();
    const sessionSummaryParts = [];
    if (spdVal > 0) sessionSummaryParts.push(`${spdVal} tok/s`);
    if (cacheHitPct !== null) sessionSummaryParts.push(`${cacheHitPct}% cache`);
    const sessionSummary = sessionSummaryParts.length > 0 ? sessionSummaryParts.join(' · ') : activeModelName;

    const makeCollapsible = (title, summary, expanded, onToggle, bodyChildren) => {
      const wrap = el('div', { className: `ag-atelier-ctx-acc${expanded ? ' open' : ''}` }, [
        el(
          'button',
          {
            type: 'button',
            className: 'ag-atelier-ctx-acc-btn',
            'aria-expanded': expanded ? 'true' : 'false',
            onClick: (ev) => {
              ev.stopPropagation();
              onToggle();
              renderContextPopover();
            },
          },
          [
            el('span', { className: 'ag-atelier-ctx-acc-left' }, [
              makeMiniChevronSvg('right'),
              el('span', { textContent: title }),
            ]),
            el('span', { className: 'ag-atelier-ctx-acc-meta', textContent: summary }),
          ]
        ),
        expanded ? el('div', { className: 'ag-atelier-ctx-acc-body' }, bodyChildren) : null,
      ]);
      return wrap;
    };

    const makeDetailPair = (k, v) =>
      el('div', { className: 'ag-atelier-ctx-detail-row' }, [
        el('span', { className: 'ag-atelier-ctx-detail-k', textContent: k }),
        el('span', { className: 'ag-atelier-ctx-detail-v', textContent: v }),
      ]);

    const footerSection = el('div', { className: 'ag-atelier-ctx-foot-section' }, [
      makeCollapsible(
        tr.ctxSession,
        sessionSummary,
        state.ctxExpandSession,
        () => {
          state.ctxExpandSession = !state.ctxExpandSession;
        },
        [
          makeDetailPair(tr.ctxModel, activeModelName),
          makeDetailPair(tr.ctxSpeed, spdVal > 0 ? `${spdVal} tok/s` : '—'),
          makeDetailPair(tr.ctxCacheHit, cacheHitPct !== null ? `${cacheHitPct}%` : '—'),
        ]
      ),
    ]);
    pop.appendChild(footerSection);

    if (!pop.parentNode) {
      if (!G.document.body) return;
      G.document.body.appendChild(pop);
    }

    const r = meter.getBoundingClientRect();
    const popW = pop.offsetWidth || 328;
    const left = Math.max(12, Math.min((G.innerWidth || 1280) - popW - 12, r.right - popW + 24));
    const popH = pop.offsetHeight || 240;
    const top = Math.max(12, r.top - popH - 10);
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function removeStaleSpeedNodes() {
    const belowBar = G.document.getElementById(BELOW_COMPOSER_BAR_ID);
    if (belowBar) belowBar.remove();
    const speedBadge = G.document.getElementById(SPEED_BADGE_ID);
    if (speedBadge) speedBadge.remove();
  }

  function syncContextMeter(skipFetch = false) {
    if (isDestroyed) return;
    const show = state.config?.composer?.showContextMeter !== false;
    let wrap = G.document.getElementById(TELEMETRY_WRAP_ID);
    if (!show) {
      closeContextPopover();
      if (wrap) wrap.remove();
      lastCtxMeterSig = '';
      return;
    }

    const footer = findComposerFooter();
    if (!footer) return;

    if (!skipFetch && !G.document.hidden) maybeRefreshTranscriptTokens();

    const trigger = findModelTrigger();
    const modelText = trigger ? cleanElementText(trigger) : '';
    const brand = detectBrand(modelText);
    const overrideMax = Number(state.config?.composer?.contextMaxTokensOverride || 0);
    const maxTokens = overrideMax > 0 ? overrideMax : (brand?.ctx || 200000);
    const convId = detectConversationId();
    const usedTokens =
      state.transcriptTokens !== null && state.transcriptConvId === convId
        ? state.transcriptTokens
        : estimateDomTokens();

    const pct = Math.min(100, Math.round((usedTokens / Math.max(1, maxTokens)) * 100));
    const level = pct >= 80 ? 'high' : pct >= 55 ? 'warn' : 'ok';
    const lang = normalizeLang(state.config?.ui?.language);
    const speed = state.config?.theme?.animatedLogoSpeed || 'normal';

    if (!wrap) {
      wrap = el('div', { id: TELEMETRY_WRAP_ID });
    }

    let meter = G.document.getElementById(CONTEXT_METER_ID);
    if (!meter) {
      meter = el('button', {
        id: CONTEXT_METER_ID,
        type: 'button',
        onClick: (ev) => {
          ev.stopPropagation();
          state.contextPopoverOpen = !state.contextPopoverOpen;
          meter.setAttribute('aria-expanded', state.contextPopoverOpen ? 'true' : 'false');
          renderContextPopover();
        },
      });
    }
    if (meter.parentElement !== wrap) {
      wrap.appendChild(meter);
    }

    const r = 6.2;
    const circumference = 2 * Math.PI * r;
    const offsetStr = (circumference * (1 - Math.max(0.06, pct / 100))).toFixed(2);
    const sig = `${pct}|${usedTokens}|${maxTokens}|${level}|${lang}|${speed}|${state.contextPopoverOpen ? 1 : 0}`;
    const existingSvg = meter.querySelector('svg.ag-atelier-ctx-ring');
    const existingArc = existingSvg ? existingSvg.querySelector('.ag-atelier-ctx-arc') : null;

    if (lastCtxMeterSig !== sig || !existingSvg) {
      lastCtxMeterSig = sig;
      if (meter.getAttribute('data-level') !== level) meter.setAttribute('data-level', level);
      const expStr = state.contextPopoverOpen ? 'true' : 'false';
      if (meter.getAttribute('aria-expanded') !== expStr) meter.setAttribute('aria-expanded', expStr);
      const ariaLbl = `Context ${pct}%`;
      if (meter.getAttribute('aria-label') !== ariaLbl) meter.setAttribute('aria-label', ariaLbl);
      const nextTitle = `Context: ${formatTokens(usedTokens)} / ${formatTokens(maxTokens)} (${pct}%) · ${I18N[lang].ctxTipSuffix}`;
      if (meter.title !== nextTitle) meter.title = nextTitle;

      if (existingSvg && existingArc) {
        if (existingArc.getAttribute('stroke-dashoffset') !== offsetStr) {
          existingArc.setAttribute('stroke-dashoffset', offsetStr);
        }
      } else {
        while (meter.firstChild) meter.removeChild(meter.firstChild);
        meter.appendChild(
          svgEl('svg', { className: 'ag-atelier-ctx-ring', viewBox: '0 0 18 18', 'aria-hidden': 'true' }, [
            svgEl('circle', { className: 'ag-atelier-ctx-track', cx: '9', cy: '9', r: String(r) }),
            svgEl('circle', {
              className: 'ag-atelier-ctx-arc',
              cx: '9',
              cy: '9',
              r: String(r),
              stroke: 'rgba(255, 255, 255, 0.95)',
              'stroke-dasharray': circumference.toFixed(2),
              'stroke-dashoffset': offsetStr,
            }),
          ])
        );
      }
    }

    const permTrigger = footer.querySelector('[data-testid="permissions-selector-trigger"]');
    let rightGroup = permTrigger;
    while (rightGroup && rightGroup.parentElement !== footer) {
      rightGroup = rightGroup.parentElement;
    }

    if (rightGroup && rightGroup.parentElement === footer) {
      if (wrap.parentElement !== footer || wrap.nextSibling !== rightGroup) {
        footer.insertBefore(wrap, rightGroup);
      }
    } else if (wrap.parentElement !== footer) {
      let leftGroup = trigger;
      while (leftGroup && leftGroup.parentElement !== footer) {
        leftGroup = leftGroup.parentElement;
      }
      if (leftGroup && leftGroup.parentElement === footer && leftGroup.nextSibling) {
        footer.insertBefore(wrap, leftGroup.nextSibling);
      } else {
        footer.appendChild(wrap);
      }
    }

    if (state.contextPopoverOpen) renderContextPopover();
  }

  const APP_LOGO_SELECTORS = [
    '[data-testid="app-icon-new-conversation-button"]',
    '[data-testid="home-greeting"] .home-greeting-mark',
    '[data-testid="antigravity-logo"]',
    '.atelier-brand-a-logo',
  ];

  function restoreAnimatedAppLogo() {
    const marked = G.document.querySelectorAll('.ag-atelier-animated-logo, [data-ag-atelier-logo-speed]');
    for (const host of marked) {
      host.classList.remove('ag-atelier-animated-logo');
      host.removeAttribute('data-ag-atelier-logo-speed');
      const defsList = host.querySelectorAll('defs[data-ag-atelier-logo-defs="1"]');
      for (const d of defsList) d.remove();

      const shapes = host.querySelectorAll('[data-ag-atelier-orig-fill]');
      for (const sh of shapes) {
        const orig = sh.getAttribute('data-ag-atelier-orig-fill');
        if (orig === '__unset__') sh.removeAttribute('fill');
        else if (orig !== null) sh.setAttribute('fill', orig);
        sh.removeAttribute('data-ag-atelier-orig-fill');
      }
    }
  }

  function syncAnimatedAppLogo() {
    if (state.config?.theme?.animatedAppLogo === false) {
      restoreAnimatedAppLogo();
      return;
    }

    const speed = state.config?.theme?.animatedLogoSpeed || 'normal';
    const dur = speed === 'fast' ? '3s' : speed === 'slow' ? '9s' : '5.5s';
    const hosts = G.document.querySelectorAll(APP_LOGO_SELECTORS.join(','));

    for (const host of hosts) {
      if (host.closest(`#${PANEL_HOST_ID}`) || host.closest(TERMINAL_ANCESTOR_SEL)) continue;
      const svg = host.tagName && host.tagName.toLowerCase() === 'svg' ? host : host.querySelector('svg');
      const hasDefs = svg ? Boolean(svg.querySelector('defs[data-ag-atelier-logo-defs="1"]')) : true;
      if (
        host.getAttribute('data-ag-atelier-logo-speed') === speed &&
        host.classList.contains('ag-atelier-animated-logo') &&
        hasDefs
      ) {
        continue;
      }

      if (!host.classList.contains('ag-atelier-animated-logo')) host.classList.add('ag-atelier-animated-logo');
      if (host.getAttribute('data-ag-atelier-logo-speed') !== speed) {
        host.setAttribute('data-ag-atelier-logo-speed', speed);
      }
      if (!svg) continue;

      const oldDefs = svg.querySelectorAll('defs[data-ag-atelier-logo-defs="1"]');
      for (const d of oldDefs) d.remove();

      const gradId = `ag-atelier-a-grad-${++gemGradSeq}`;
      const grad = svgEl('linearGradient', {
        id: gradId,
        x1: '0%',
        y1: '0%',
        x2: '100%',
        y2: '100%',
        gradientUnits: 'objectBoundingBox',
      }, [
        svgEl('stop', { offset: '0%', 'stop-color': '#4285F4' }),
        svgEl('stop', { offset: '25%', 'stop-color': '#EA4335' }),
        svgEl('stop', { offset: '50%', 'stop-color': '#FBBC04' }),
        svgEl('stop', { offset: '75%', 'stop-color': '#34A853' }),
        svgEl('stop', { offset: '100%', 'stop-color': '#4285F4' }),
        svgEl('animateTransform', {
          attributeName: 'gradientTransform',
          type: 'rotate',
          from: '0 0.5 0.5',
          to: '360 0.5 0.5',
          dur,
          repeatCount: 'indefinite',
        }),
      ]);

      const defs = svgEl('defs', { 'data-ag-atelier-logo-defs': '1' }, [grad]);
      svg.insertBefore(defs, svg.firstChild);

      const shapes = svg.querySelectorAll('path, polygon, circle, rect');
      for (const sh of shapes) {
        if (sh.closest('defs')) continue;
        const curFill = sh.getAttribute('fill');
        if (curFill === 'none') continue;
        if (!sh.hasAttribute('data-ag-atelier-orig-fill')) {
          sh.setAttribute('data-ag-atelier-orig-fill', curFill === null ? '__unset__' : curFill);
        }
        sh.setAttribute('fill', `url(#${gradId})`);
      }
    }
  }

  function restoreAnimatedTurboForNode(btn) {
    if (!btn) return;
    btn.removeAttribute('data-ag-atelier-turbo');
    btn.removeAttribute('data-ag-atelier-turbo-speed');
    const labeled = btn.querySelectorAll('[data-ag-atelier-turbo-label]');
    for (const node of labeled) {
      node.removeAttribute('data-ag-atelier-turbo-label');
    }
    const wrapped = btn.querySelectorAll('span[data-ag-atelier-turbo-wrap="1"]');
    for (const wrap of wrapped) {
      const parent = wrap.parentNode;
      if (parent) {
        while (wrap.firstChild) parent.insertBefore(wrap.firstChild, wrap);
        wrap.remove();
        parent.normalize();
      }
    }
    const defsList = btn.querySelectorAll('defs[data-ag-atelier-turbo-defs="1"]');
    for (const d of defsList) d.remove();
    const shapes = btn.querySelectorAll('[data-ag-atelier-orig-fill]');
    for (const sh of shapes) {
      const orig = sh.getAttribute('data-ag-atelier-orig-fill');
      if (orig === '__unset__') sh.removeAttribute('fill');
      else if (orig !== null) sh.setAttribute('fill', orig);
      sh.removeAttribute('data-ag-atelier-orig-fill');
    }
  }

  function restoreAnimatedTurbo() {
    const nodes = G.document.querySelectorAll(
      '[data-ag-atelier-turbo], [data-ag-atelier-turbo-speed], [data-testid="permissions-selector-trigger"]'
    );
    for (const btn of nodes) {
      restoreAnimatedTurboForNode(btn);
    }
  }

  const TURBO_LABEL_RE = /\b(?:turbo|siêu tốc)\b|极速|टर्बो/i;

  function syncAnimatedTurbo() {
    if (state.config?.theme?.animatedAppLogo === false) {
      restoreAnimatedTurbo();
      return;
    }

    const speed = state.config?.theme?.animatedLogoSpeed || 'normal';
    const dur = speed === 'fast' ? '3s' : speed === 'slow' ? '9s' : '5.5s';
    const triggers = G.document.querySelectorAll('[data-testid="permissions-selector-trigger"]');

    for (const btn of triggers) {
      if (btn.closest(`#${PANEL_HOST_ID}`) || btn.closest(TERMINAL_ANCESTOR_SEL)) continue;
      const text = cleanElementText(btn);
      const aria = btn.getAttribute('aria-label') || '';
      if (!TURBO_LABEL_RE.test(text) && !TURBO_LABEL_RE.test(aria)) {
        if (btn.hasAttribute('data-ag-atelier-turbo') || btn.hasAttribute('data-ag-atelier-turbo-speed')) {
          restoreAnimatedTurboForNode(btn);
        }
        continue;
      }

      let labelSpan = btn.querySelector('[data-ag-atelier-turbo-label="1"]');
      if (!labelSpan) {
        const spans = btn.querySelectorAll('span');
        for (const sp of spans) {
          if (TURBO_LABEL_RE.test(sp.textContent || '')) {
            sp.setAttribute('data-ag-atelier-turbo-label', '1');
            labelSpan = sp;
            break;
          }
        }
      }
      if (!labelSpan) {
        const walk = G.document.createTreeWalker(btn, G.NodeFilter.SHOW_TEXT);
        let tn;
        while ((tn = walk.nextNode())) {
          if (TURBO_LABEL_RE.test(tn.nodeValue || '') && tn.parentNode) {
            const wrapper = el('span', {
              'data-ag-atelier-turbo-label': '1',
              'data-ag-atelier-turbo-wrap': '1',
            });
            tn.parentNode.insertBefore(wrapper, tn);
            wrapper.appendChild(tn);
            labelSpan = wrapper;
            break;
          }
        }
      }

      const shieldSvg = btn.querySelector('svg');
      if (shieldSvg) {
        // Strip any legacy 4-color gradient defs so crisp red CSS currentColor applies cleanly
        const oldDefs = shieldSvg.querySelectorAll('defs[data-ag-atelier-turbo-defs="1"]');
        for (const d of oldDefs) d.remove();
        const shapes = shieldSvg.querySelectorAll('[data-ag-atelier-orig-fill]');
        for (const sh of shapes) {
          const orig = sh.getAttribute('data-ag-atelier-orig-fill');
          if (orig === '__unset__') sh.removeAttribute('fill');
          else if (orig !== null) sh.setAttribute('fill', orig);
          sh.removeAttribute('data-ag-atelier-orig-fill');
        }
      }
      if (btn.getAttribute('data-ag-atelier-turbo') !== '1') {
        btn.setAttribute('data-ag-atelier-turbo', '1');
      }
      if (btn.hasAttribute('data-ag-atelier-turbo-speed')) {
        btn.removeAttribute('data-ag-atelier-turbo-speed');
      }
    }
  }

  const ENV_DOCK_ATTRS = [
    'data-ag-atelier-env-bar',
    'data-ag-atelier-env-dock-parent',
    'data-ag-atelier-env-bar-wrap',
    'data-ag-atelier-env-docked',
    'data-ag-atelier-env-full',
    'data-ag-atelier-env-toolbar',
    'data-ag-atelier-env-toolbar-row',
  ];

  function clearEnvironmentDockAttrs() {
    for (const attr of ENV_DOCK_ATTRS) {
      for (const node of G.document.querySelectorAll(`[${attr}]`)) {
        node.removeAttribute(attr);
      }
    }
  }

  const AUX_TAG_ATTRS = [
    'data-ag-atelier-hidden-scrim',
    'data-ag-atelier-composer-dock',
    'data-ag-atelier-glass-card',
    'data-ag-atelier-has-composer-card',
    'data-ag-atelier-msg-actions',
    'data-ag-atelier-muted-btn',
    'data-ag-atelier-has-terminal',
    'data-ag-atelier-side-hole',
    'data-ag-atelier-aux-toggle-wrap',
    'data-ag-atelier-side-strip',
  ];

  function restoreComposerScrimCleanup() {
    for (const attr of AUX_TAG_ATTRS) {
      for (const node of G.document.querySelectorAll(`[${attr}]`)) {
        node.removeAttribute(attr);
      }
    }
    clearEnvironmentDockAttrs();
  }

  const ENV_TRIGGER_SEL =
    '[data-testid="location-selector-trigger"], [data-testid="project-selector-trigger"], button[aria-label="Select Environment"]';

  function syncEnvironmentSelectorBars() {
    const envBars = new Set();
    const dockParents = new Set();
    const barWraps = new Set();
    const dockedCards = new Set();
    const fullWidthCards = new Set();
    const envToolbars = new Set();
    const envToolbarRows = new Set();

    const envTriggers = G.document.querySelectorAll(ENV_TRIGGER_SEL);
    for (const trig of envTriggers) {
      if (
        !trig ||
        (trig.closest &&
          (trig.closest(`#${PANEL_HOST_ID}`) ||
            trig.closest(`#${CONTEXT_POPOVER_ID}`) ||
            trig.closest(TERMINAL_ANCESTOR_SEL)))
      ) {
        continue;
      }
      const bar = trig.closest?.('.no-focus-agent-input') || trig.parentElement;
      if (bar && bar !== G.document.body) {
        envBars.add(bar);
        if (bar.getAttribute('data-ag-atelier-env-bar') !== '1') {
          bar.setAttribute('data-ag-atelier-env-bar', '1');
        }
        if (bar.hasAttribute('data-ag-atelier-composer-dock')) {
          bar.removeAttribute('data-ag-atelier-composer-dock');
        }

        const toolbar = bar.closest?.('[data-testid="input-box-bottom-toolbar"]');
        if (toolbar) {
          envToolbars.add(toolbar);
          if (toolbar.getAttribute('data-ag-atelier-env-toolbar') !== '1') {
            toolbar.setAttribute('data-ag-atelier-env-toolbar', '1');
          }
          let tbRow = bar;
          while (tbRow && tbRow.parentElement && tbRow.parentElement !== toolbar) {
            tbRow = tbRow.parentElement;
          }
          if (tbRow && tbRow.parentElement === toolbar && tbRow.tagName === 'DIV') {
            envToolbarRows.add(tbRow);
            if (tbRow.getAttribute('data-ag-atelier-env-toolbar-row') !== '1') {
              tbRow.setAttribute('data-ag-atelier-env-toolbar-row', '1');
            }
          }
        }

        const dockParent =
          bar.closest?.('.surface-composer') ||
          bar.closest?.('[data-testid="agent-input-box"]');
        if (dockParent && dockParent !== G.document.body) {
          const composerCard =
            dockParent.querySelector?.('.surface-composer-card, .agy-composer') ||
            (dockParent.getAttribute?.('data-testid') === 'agent-input-box' ? dockParent : null);
          if (composerCard && composerCard !== bar) {
            dockParents.add(dockParent);
            if (dockParent.getAttribute('data-ag-atelier-env-dock-parent') !== '1') {
              dockParent.setAttribute('data-ag-atelier-env-dock-parent', '1');
            }
            dockedCards.add(composerCard);
            if (composerCard.getAttribute('data-ag-atelier-env-docked') !== '1') {
              composerCard.setAttribute('data-ag-atelier-env-docked', '1');
            }

            let wrap = bar;
            while (wrap && wrap.parentElement && wrap.parentElement !== dockParent) {
              wrap = wrap.parentElement;
            }
            if (wrap && wrap.parentElement === dockParent && wrap !== bar && wrap !== composerCard) {
              barWraps.add(wrap);
              if (wrap.getAttribute('data-ag-atelier-env-bar-wrap') !== '1') {
                wrap.setAttribute('data-ag-atelier-env-bar-wrap', '1');
              }
            }

            try {
              const barRect = bar.getBoundingClientRect?.();
              const cardRect = composerCard.getBoundingClientRect?.();
              if (barRect && cardRect && cardRect.width > 0 && barRect.width >= cardRect.width - 2) {
                fullWidthCards.add(composerCard);
                if (composerCard.getAttribute('data-ag-atelier-env-full') !== '1') {
                  composerCard.setAttribute('data-ag-atelier-env-full', '1');
                }
              }
            } catch {
              // Ignore layout read failures in mock/headless environments
            }
          }
        }
      }
    }

    const activeByAttr = [
      ['data-ag-atelier-env-bar', envBars],
      ['data-ag-atelier-env-dock-parent', dockParents],
      ['data-ag-atelier-env-bar-wrap', barWraps],
      ['data-ag-atelier-env-docked', dockedCards],
      ['data-ag-atelier-env-full', fullWidthCards],
      ['data-ag-atelier-env-toolbar', envToolbars],
      ['data-ag-atelier-env-toolbar-row', envToolbarRows],
    ];
    for (const [attr, activeSet] of activeByAttr) {
      for (const stale of G.document.querySelectorAll(`[${attr}="1"]`)) {
        if (!activeSet.has(stale)) {
          stale.removeAttribute(attr);
        }
      }
    }
    return envBars;
  }

  function syncComposerScrimCleanup() {
    syncSidePanelStates();

    let envBars;
    if (state.config?.theme?.enabled) {
      envBars = syncEnvironmentSelectorBars();
    } else {
      envBars = new Set();
      clearEnvironmentDockAttrs();
    }

    const inputBoxes = Array.from(
      G.document.querySelectorAll('[data-testid="agent-input-box"], [data-testid="composer-editor"]')
    );
    const activeHasCardBoxes = new Set();
    for (const inputBox of inputBoxes) {
      if (inputBox.getAttribute?.('data-testid') === 'agent-input-box' && inputBox.querySelector?.('.surface-composer-card')) {
        activeHasCardBoxes.add(inputBox);
        if (inputBox.getAttribute('data-ag-atelier-has-composer-card') !== '1') {
          inputBox.setAttribute('data-ag-atelier-has-composer-card', '1');
        }
      }
    }
    for (const stale of G.document.querySelectorAll('[data-ag-atelier-has-composer-card="1"]')) {
      if (!activeHasCardBoxes.has(stale)) stale.removeAttribute('data-ag-atelier-has-composer-card');
    }

    const containers = Array.from(
      G.document.querySelectorAll('[data-testid="conversation-view"], [data-side-panel-body="true"]')
    ).filter((c) => c && c.getAttribute?.('data-ag-atelier-has-terminal') !== '1');

    if (state.config?.theme?.enabled) {
      const activeMsgActionRows = new Set();
      const activeMutedBtns = new Set();
      for (const container of containers) {
        if (!container || !container.querySelectorAll) continue;
        if (container.querySelector?.(TERMINAL_PRESENT_SEL)) continue;
        const actionBtns = container.querySelectorAll('button[aria-label="Good response"], button[aria-label="Copy"]');
        for (const btn of actionBtns) {
          const innerWrap = btn.parentElement;
          const rowWrap = innerWrap && innerWrap.tagName === 'DIV' ? innerWrap.parentElement : null;
          if (rowWrap && rowWrap.tagName === 'DIV' && container.contains(rowWrap)) {
            activeMsgActionRows.add(rowWrap);
            if (rowWrap.getAttribute('data-ag-atelier-msg-actions') !== '1') {
              rowWrap.setAttribute('data-ag-atelier-msg-actions', '1');
            }
          }
        }
        const mutedSpans = container.querySelectorAll('[data-testid="autoscroll-viewport"] button > span.text-muted-foreground');
        for (const sp of mutedSpans) {
          const btn = sp.parentElement;
          if (btn && btn.tagName === 'BUTTON') {
            activeMutedBtns.add(btn);
            if (btn.getAttribute('data-ag-atelier-muted-btn') !== '1') {
              btn.setAttribute('data-ag-atelier-muted-btn', '1');
            }
          }
        }
      }
      for (const stale of G.document.querySelectorAll('[data-ag-atelier-msg-actions="1"]')) {
        if (!activeMsgActionRows.has(stale)) stale.removeAttribute('data-ag-atelier-msg-actions');
      }
      for (const stale of G.document.querySelectorAll('[data-ag-atelier-muted-btn="1"]')) {
        if (!activeMutedBtns.has(stale)) stale.removeAttribute('data-ag-atelier-muted-btn');
      }
    } else {
      for (const stale of G.document.querySelectorAll('[data-ag-atelier-msg-actions="1"]')) {
        stale.removeAttribute('data-ag-atelier-msg-actions');
      }
      for (const stale of G.document.querySelectorAll('[data-ag-atelier-muted-btn="1"]')) {
        stale.removeAttribute('data-ag-atelier-muted-btn');
      }
    }

    if (!state.config?.wallpaper?.enabled || !getActiveWallpaper()) {
      for (const node of G.document.querySelectorAll('[data-ag-atelier-hidden-scrim]')) {
        node.removeAttribute('data-ag-atelier-hidden-scrim');
      }
      for (const node of G.document.querySelectorAll('[data-ag-atelier-composer-dock]')) {
        node.removeAttribute('data-ag-atelier-composer-dock');
      }
      for (const node of G.document.querySelectorAll('[data-ag-atelier-glass-card]')) {
        node.removeAttribute('data-ag-atelier-glass-card');
      }
      return;
    }

    const containerSet = new Set(containers);
    const candidates = new Set();

    for (const inputBox of inputBoxes) {
      const glassTarget =
        inputBox.querySelector?.('.surface-composer-card, .agy-composer') ||
        inputBox.closest?.('.surface-composer-card, .agy-composer') ||
        inputBox;
      if (glassTarget && glassTarget.getAttribute('data-ag-atelier-glass-card') !== '1') {
        glassTarget.setAttribute('data-ag-atelier-glass-card', '1');
      }
      if (glassTarget !== inputBox && inputBox.hasAttribute('data-ag-atelier-glass-card')) {
        inputBox.removeAttribute('data-ag-atelier-glass-card');
      }
      let cur = inputBox.parentElement;
      for (let depth = 0; cur && depth < 5; depth++) {
        if (containerSet.has(cur) || cur === G.document.body || cur.tagName === 'MAIN') break;
        const isEnvBar = envBars.has(cur) || cur.getAttribute('data-ag-atelier-env-bar') === '1';
        if (cur !== glassTarget && !isEnvBar && cur.getAttribute('data-ag-atelier-composer-dock') !== '1') {
          cur.setAttribute('data-ag-atelier-composer-dock', '1');
        }
        for (const child of cur.children) candidates.add(child);
        cur = cur.parentElement;
      }
    }

    for (const container of containers) {
      if (container.getAttribute?.('data-ag-atelier-has-terminal') === '1' || container.querySelector?.(TERMINAL_PRESENT_SEL)) {
        continue;
      }
      for (const child of container.children) candidates.add(child);
      for (const node of container.querySelectorAll('.pointer-events-none, [style*="gradient"]')) {
        candidates.add(node);
      }
    }

    for (const node of candidates) {
      if (!node) continue;
      if (envBars.has(node) || (node.closest && node.closest('[data-ag-atelier-env-bar="1"]'))) continue;
      if (inputBoxes.some((box) => node === box || (node.contains && node.contains(box)) || (box.contains && box.contains(node)))) {
        continue;
      }
      if (node.getAttribute?.('data-ag-atelier-hidden-scrim') === '1') continue;
      if (
        node.id === BELOW_COMPOSER_BAR_ID ||
        (node.closest &&
          (node.closest(`#${PANEL_HOST_ID}`) ||
            node.closest(`#${BELOW_COMPOSER_BAR_ID}`) ||
            node.closest('.monaco-editor') ||
            node.closest(TERMINAL_ANCESTOR_SEL)))
      ) {
        continue;
      }
      if (node.textContent && node.textContent.trim().length > 0) continue;

      const rect = node.getBoundingClientRect();
      if (rect.height > 140 || rect.height === 0) continue;

      const cs = G.getComputedStyle(node);
      const bgImg = cs.backgroundImage || '';
      const bgCol = cs.backgroundColor || '';
      const hasGradient = bgImg.includes('gradient');
      const isOpaqueScrim = cs.pointerEvents === 'none' && bgCol !== 'rgba(0, 0, 0, 0)' && bgCol !== 'transparent';
      if (hasGradient || isOpaqueScrim) {
        if (!hasGradient && (node.getAttribute?.('data-testid') === 'overlay-scrollbar-thumb' || rect.width < 40)) {
          continue;
        }
        node.setAttribute('data-ag-atelier-hidden-scrim', '1');
      }
    }
  }

  function syncComposerEnhancements() {
    syncAnimatedAppLogo();
    syncAnimatedTurbo();
    syncModelLogos(true);
    syncModelMenuQuota();
    syncLiveSpeed();
    syncContextMeter();
    syncComposerScrimCleanup();
  }

  async function pushConfigPatch(patch) {
    try {
      const res = await G.fetch(`${state.studioUrl}/api/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (res && res.ok) {
        const data = await res.json();
        if (data && data.config) {
          applyUpdate({
            config: data.config,
            compiledCss: data.compiledCss,
            vault: data.vault || state.vault,
            desktopWallpaper: data.desktopWallpaper || state.desktopWallpaper,
            updateStatus: data.updateStatus || state.updateStatus,
            studioUrl: state.studioUrl,
          });
          return;
        }
      }
    } catch {
      // Local studio may be unreachable under strict CSP; apply wallpaper patch optimistically below
    }
    if (patch && patch.wallpaper && state.config?.wallpaper) {
      state.config = {
        ...state.config,
        wallpaper: { ...state.config.wallpaper, ...patch.wallpaper },
      };
      syncHostAttributes(true);
      renderWallpaperLayer();
      syncAudioSyncStream();
      renderPanelContent();
    }
  }

  function syncUpdateActionStateFromStatus(st) {
    if (!st || typeof st !== 'object') return;
    const isCalm = st.state === 'up-to-date' || st.state === 'available' || st.state === 'idle';
    if (updateActionState === 'restarting' && (st.state === 'error' || (isCalm && !st.restartRequired))) {
      updateActionState = 'idle';
    } else if (updateActionState === 'updating' && (isCalm || st.state === 'error')) {
      updateActionState = 'idle';
    }
  }

  function updateQuickUpdatePillVisual(btn) {
    if (!btn || !state.config) return;
    const lang = normalizeLang(state.config.ui?.language);
    const t = I18N[lang];
    const us = state.updateStatus;
    const show = Boolean(
      updateActionState === 'updating' ||
        updateActionState === 'restarting' ||
        updateActionState === 'error' ||
        (us && (us.restartRequired || (us.updateAvailable && !us.isSkipped)))
    );
    btn.hidden = !show;
    btn.style.display = show ? 'inline-flex' : 'none';
    if (!show) return;

    const labelEl = btn.querySelector('.update-pill-label');
    btn.setAttribute('data-update-state', updateActionState);
    if (updateActionState === 'restarting' || us?.state === 'restarting') {
      btn.disabled = true;
      if (labelEl) labelEl.textContent = t.restartingBtn;
      btn.title = t.restartingBtn;
    } else if (updateActionState === 'updating' || us?.state === 'downloading' || us?.state === 'applying') {
      btn.disabled = true;
      const pct = Number(us?.progress || 0);
      const pctText = pct > 0 && pct < 100 ? `${t.updatingBtn} ${Math.round(pct)}%` : t.updatingBtn;
      if (labelEl) labelEl.textContent = pctText;
      btn.title = pctText;
    } else if (updateActionState === 'error') {
      btn.disabled = false;
      if (labelEl) labelEl.textContent = t.updateFailed;
      btn.title = us?.error || t.updateFailed;
    } else if (us?.restartRequired) {
      btn.disabled = false;
      if (labelEl) labelEl.textContent = t.restartToUpdateBtn;
      btn.title = us.latestVersion ? `v${us.latestVersion}` : t.restartToUpdateBtn;
    } else {
      btn.disabled = false;
      if (labelEl) labelEl.textContent = t.updateBtn;
      btn.title = us?.latestVersion ? `${t.updateBtn} v${us.latestVersion}` : t.updateBtn;
    }
  }

  async function triggerQuickUpdate(btn) {
    if (updateActionState === 'updating' || updateActionState === 'restarting' || !state.studioUrl) return;
    clearManagedTimer(updateErrorTimer);
    updateErrorTimer = null;
    updateActionState = 'updating';
    updateQuickUpdatePillVisual(btn);

    try {
      if (typeof G.fetch !== 'function') throw new Error('Fetch unavailable');
      const restartAntigravity = Boolean(state.config?.ui?.updateRestartAntigravity);
      const res = await G.fetch(`${state.studioUrl}/api/update/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restartAntigravity }),
      });
      let data = null;
      if (res && typeof res.json === 'function') {
        try {
          data = await res.json();
        } catch {
          data = null;
        }
      }
      if (isDestroyed) return;
      if (!res || !res.ok || data?.ok === false) {
        if (data?.status) state.updateStatus = data.status;
        else if (data?.error) state.updateStatus = { ...(state.updateStatus || {}), error: data.error };
        throw new Error(data?.error || `HTTP ${res?.status || 500}`);
      }
      if (data?.status && typeof data.status === 'object') {
        state.updateStatus = data.status;
      }
      updateActionState = data?.restarting ? 'restarting' : 'idle';
      updateQuickUpdatePillVisual(btn);
    } catch {
      if (isDestroyed) return;
      updateActionState = 'error';
      updateQuickUpdatePillVisual(btn);
      updateErrorTimer = setManagedTimeout(() => {
        updateErrorTimer = null;
        updateActionState = 'idle';
        const curBtn = drawerEl?.querySelector?.('.update-pill') || btn;
        updateQuickUpdatePillVisual(curBtn);
      }, 3000);
    }
  }

  function updateStudioButtonVisual(btn) {
    if (!btn || !state.config) return;
    const lang = normalizeLang(state.config.ui?.language);
    const t = I18N[lang];
    btn.setAttribute('data-launch-state', studioLaunchState);
    if (studioLaunchState === 'opening') {
      btn.disabled = true;
      btn.textContent = t.openingStudio;
    } else if (studioLaunchState === 'opened') {
      btn.disabled = false;
      btn.textContent = `✓ ${t.studioOpened}`;
    } else {
      btn.disabled = false;
      btn.textContent = `${t.openStudio} ↗`;
    }
  }

  async function openConfigStudio(btn) {
    if (studioLaunchState === 'opening' || !state.studioUrl) return;
    clearManagedTimer(studioToastTimer);
    studioToastTimer = null;
    studioLaunchState = 'opening';
    updateStudioButtonVisual(btn);

    let openedNatively = false;
    try {
      if (typeof G.fetch === 'function') {
        const res = await G.fetch(`${state.studioUrl}/api/studio/open`, { method: 'POST' });
        if (res && res.ok) {
          let data = null;
          if (typeof res.json === 'function') {
            try {
              data = await res.json();
            } catch {
              data = null;
            }
          }
          if (!data || data.ok !== false) {
            openedNatively = true;
          }
        }
      }
    } catch {
      openedNatively = false;
    }

    if (isDestroyed) return;

    if (openedNatively) {
      studioLaunchState = 'opened';
      updateStudioButtonVisual(btn);
      studioToastTimer = setManagedTimeout(() => {
        studioToastTimer = null;
        studioLaunchState = 'idle';
        const curBtn = drawerEl?.querySelector?.('.studio-btn') || btn;
        updateStudioButtonVisual(curBtn);
      }, 1800);
      return;
    }

    studioLaunchState = 'idle';
    updateStudioButtonVisual(btn);
    if (typeof G.open === 'function') {
      G.open(state.studioUrl, '_blank', 'noopener');
    }
  }

  function ensureQuickPanel() {
    if (!G.document.body) {
      whenBodyReady(ensureQuickPanel);
      return;
    }
    panelHost = G.document.getElementById(PANEL_HOST_ID);
    if (!panelHost) {
      panelHost = el('div', { id: PANEL_HOST_ID, 'data-m3-theme': resolveEffectiveAppearance() });
      G.document.body.appendChild(panelHost);
      panelShadow = panelHost.attachShadow({ mode: 'open' });

      const shadowStyle = el('style', {
        textContent: `
          :host {
            all: initial;
            font-family: 'Google Sans', 'Google Sans Text', 'Google Sans Flex', system-ui, sans-serif;
            --m3-font-mono: 'Google Sans Code', ui-monospace, monospace;
            --m3-surface: rgba(20, 23, 31, 0.84);
            --m3-surface-2: rgba(255, 255, 255, 0.068);
            --m3-surface-hover: rgba(255, 255, 255, 0.12);
            --m3-border: rgba(255, 255, 255, 0.14);
            --m3-border-subtle: rgba(255, 255, 255, 0.085);
            --m3-text: rgba(255, 255, 255, 0.96);
            --m3-muted: rgba(203, 213, 225, 0.78);
            --m3-primary: #A8C7FA;
            --m3-on-primary: #062E6F;
            --m3-primary-tonal: rgba(168, 199, 250, 0.20);
            --m3-inverse: #E6E9F2;
            --m3-on-inverse: #14171F;
            --m3-track: rgba(255, 255, 255, 0.28);
            --m3-thumb: rgba(226, 232, 240, 0.90);
            --m3-range-track: rgba(255, 255, 255, 0.16);
            --m3-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 22px 52px -12px rgba(0, 0, 0, 0.62), 0 2px 8px rgba(0, 0, 0, 0.36);
            --m3-spring: linear(0, 0.258, 0.672, 0.946, 1.047, 1.044, 1.015, 0.996, 0.995, 1.001, 1);
            --m3-ease: cubic-bezier(0.23, 1, 0.32, 1);
          }
          :host([data-m3-theme="light"]) {
            --m3-surface: rgba(248, 250, 255, 0.88);
            --m3-surface-2: rgba(15, 23, 42, 0.055);
            --m3-surface-hover: rgba(15, 23, 42, 0.095);
            --m3-border: rgba(15, 23, 42, 0.13);
            --m3-border-subtle: rgba(15, 23, 42, 0.08);
            --m3-text: #0F172A;
            --m3-muted: rgba(15, 23, 42, 0.64);
            --m3-primary: #0B57D0;
            --m3-on-primary: #FFFFFF;
            --m3-primary-tonal: rgba(11, 87, 208, 0.13);
            --m3-inverse: #1B1F2A;
            --m3-on-inverse: #F8FAFC;
            --m3-track: rgba(15, 23, 42, 0.28);
            --m3-thumb: rgba(15, 23, 42, 0.68);
            --m3-range-track: rgba(15, 23, 42, 0.15);
            --m3-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.86), 0 18px 42px -10px rgba(15, 23, 42, 0.20), 0 1px 4px rgba(15, 23, 42, 0.08);
          }
          * { box-sizing: border-box; }
          @keyframes m3-ripple {
            from { transform: scale(0.18); opacity: 0.28; }
            to { transform: scale(1); opacity: 0; }
          }
          .m3-rwave {
            position: absolute; border-radius: 50%; pointer-events: none;
            background: currentColor; will-change: transform, opacity;
            animation: m3-ripple 440ms var(--m3-ease) forwards; z-index: 0;
          }
          @keyframes qp-tab-right {
            from { opacity: 0; transform: translateX(10px); }
            to { opacity: 1; transform: translateX(0); }
          }
          @keyframes qp-tab-left {
            from { opacity: 0; transform: translateX(-10px); }
            to { opacity: 1; transform: translateX(0); }
          }
          .launcher {
            position: fixed; right: 16px; bottom: 16px; z-index: 2147483000;
            overflow: hidden;
            width: 40px; height: 40px; padding: 0; border-radius: 50%;
            display: inline-flex; align-items: center; justify-content: center;
            border: 1px solid rgba(255, 255, 255, 0.16);
            background: var(--m3-surface); color: rgba(255, 255, 255, 0.94);
            backdrop-filter: blur(26px) saturate(175%);
            -webkit-backdrop-filter: blur(26px) saturate(175%);
            cursor: pointer;
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 8px 24px -4px rgba(0, 0, 0, 0.50);
            transition:
              background-color 160ms var(--m3-ease),
              border-color 160ms var(--m3-ease),
              border-radius 300ms var(--m3-spring),
              transform 280ms var(--m3-spring),
              box-shadow 200ms var(--m3-ease);
          }
          :host([data-m3-theme="light"]) .launcher {
            border-color: rgba(15, 23, 42, 0.14);
            color: #0F172A;
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.82), 0 8px 22px -6px rgba(15, 23, 42, 0.18);
          }
          .launcher .fab-gear {
            position: relative; z-index: 1;
            color: inherit;
            transition: transform 360ms var(--m3-spring);
            transform-origin: center;
          }
          .launcher-update-dot {
            position: absolute; top: 4px; right: 4px; width: 8px; height: 8px;
            border-radius: 50%; background: var(--m3-primary);
            box-shadow: 0 0 0 2px var(--m3-surface);
            display: none; pointer-events: none; z-index: 2;
          }
          @media (hover: hover) and (pointer: fine) {
            .launcher:hover {
              background: var(--m3-surface-hover);
              border-color: rgba(255, 255, 255, 0.28);
              transform: translateY(-1px) scale(1.06);
              box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 12px 30px -4px rgba(0, 0, 0, 0.56);
            }
            :host([data-m3-theme="light"]) .launcher:hover {
              border-color: rgba(15, 23, 42, 0.26);
            }
            .launcher:hover .fab-gear { transform: rotate(45deg); }
          }
          .launcher:active {
            transform: scale(0.93);
            border-radius: 13px;
          }
          .launcher.open {
            border-radius: 14px;
            border-color: color-mix(in srgb, var(--m3-primary) 48%, transparent);
          }
          .launcher.open .fab-gear { transform: rotate(90deg); }
          .drawer {
            position: fixed; right: 16px; bottom: 64px; z-index: 2147483001;
            width: 304px; height: min(444px, calc(100vh - 96px));
            padding: 14px; border-radius: 24px;
            border: 1px solid var(--m3-border);
            background: var(--m3-surface); color: var(--m3-text);
            backdrop-filter: blur(26px) saturate(175%);
            -webkit-backdrop-filter: blur(26px) saturate(175%);
            box-shadow: var(--m3-shadow);
            display: flex; flex-direction: column; gap: 11px;
            transform-origin: bottom right;
            opacity: 0;
            transform: translateY(10px) scale(0.92);
            visibility: hidden;
            pointer-events: none;
            transition:
              opacity 160ms var(--m3-ease),
              transform 240ms var(--m3-ease),
              visibility 0s linear 180ms;
          }
          .drawer.open {
            opacity: 1;
            transform: translateY(0) scale(1);
            visibility: visible;
            pointer-events: auto;
            transition:
              opacity 180ms var(--m3-ease),
              transform 340ms var(--m3-spring),
              visibility 0s linear 0s;
          }
          .drawer-body {
            flex: 1 1 auto; min-height: 0; overflow-y: auto;
            display: flex; flex-direction: column; gap: 10px;
            padding: 2px 1px;
            scrollbar-width: none;
            -ms-overflow-style: none;
          }
          .drawer-body.qp-enter-right { animation: qp-tab-right 220ms var(--m3-ease); }
          .drawer-body.qp-enter-left { animation: qp-tab-left 220ms var(--m3-ease); }
          .drawer-body.dd-open { overflow: visible; }
          .drawer-body::-webkit-scrollbar,
          .m3-dd-menu::-webkit-scrollbar {
            display: none;
            width: 0;
            height: 0;
          }
          .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-shrink: 0; }
          .head-brand {
            display: flex; align-items: center; gap: 7px;
            font-size: 14.5px; font-weight: 600; letter-spacing: -0.015em; color: #FFFFFF;
          }
          :host([data-m3-theme="light"]) .head-brand { color: #0F172A; }
          .head-logo { flex-shrink: 0; display: block; transition: transform 280ms var(--m3-spring); }
          @media (hover: hover) and (pointer: fine) {
            .head-brand:hover .head-logo { transform: scale(1.08) rotate(-4deg); }
          }
          .head-title { color: inherit; }
          .head-actions { display: flex; align-items: center; gap: 6px; }
          .icon-pill {
            position: relative; overflow: hidden;
            height: 28px; padding: 0 10px; border-radius: 999px;
            border: 1px solid var(--m3-border); background: var(--m3-surface-2);
            color: var(--m3-muted); font-family: inherit; font-size: 11px; font-weight: 600;
            cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
            transition:
              background-color 150ms var(--m3-ease),
              color 150ms var(--m3-ease),
              border-color 150ms var(--m3-ease),
              transform 150ms var(--m3-ease),
              border-radius 220ms var(--m3-spring);
          }
          .icon-pill:active { transform: scale(0.93); border-radius: 9px; }
          @media (hover: hover) and (pointer: fine) {
            .icon-pill:hover { background: var(--m3-surface-hover); color: var(--m3-text); }
          }
          .icon-circle { width: 28px; padding: 0; font-size: 16px; line-height: 1; }
          @keyframes qp-update-pulse {
            0%, 100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--m3-on-primary) 55%, transparent); }
            50% { box-shadow: 0 0 0 4px transparent; }
          }
          .update-pill {
            position: relative; overflow: hidden;
            height: 26px; padding: 0 9px; border-radius: 999px; border: 0;
            background: var(--m3-primary); color: var(--m3-on-primary);
            font-family: inherit; font-size: 11px; font-weight: 600;
            display: none; align-items: center; justify-content: center; gap: 5px;
            cursor: pointer; white-space: nowrap; max-width: 112px;
            transition: filter 150ms var(--m3-ease), transform 150ms var(--m3-ease), border-radius 220ms var(--m3-spring), opacity 140ms var(--m3-ease);
          }
          .update-pill:active:not(:disabled) { transform: scale(0.94); border-radius: 9px; }
          .update-pill:disabled { opacity: 0.78; cursor: wait; }
          .update-pill[data-update-state="error"] { background: #F28B82; color: #201212; }
          @media (hover: hover) and (pointer: fine) {
            .update-pill:hover:not(:disabled) { filter: brightness(1.07); }
          }
          .update-pill-dot {
            width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0;
            background: currentColor;
            animation: qp-update-pulse 2.2s var(--m3-ease) infinite;
          }
          .update-pill-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          .lang-wrap { position: relative; }
          .lang-pill { gap: 4px; padding: 0 8px 0 10px; color: var(--m3-text); }
          .lang-pill.open { border-color: var(--m3-primary); background: var(--m3-surface-hover); }
          .lang-pill-chev { width: 11px; height: 11px; opacity: 0.78; transition: transform 260ms var(--m3-spring); }
          .lang-pill.open .lang-pill-chev { transform: rotate(180deg); }
          .lang-menu {
            position: absolute; right: 0; top: calc(100% + 6px); z-index: 60;
            min-width: 158px; padding: 5px; border-radius: 14px;
            border: 1px solid var(--m3-border);
            background: rgba(24, 28, 38, 0.96);
            backdrop-filter: blur(26px) saturate(175%);
            -webkit-backdrop-filter: blur(26px) saturate(175%);
            box-shadow: var(--m3-shadow);
            display: flex; flex-direction: column; gap: 2px;
            transform-origin: top right;
            opacity: 0; transform: translateY(-5px) scale(0.94);
            visibility: hidden; pointer-events: none;
            transition: opacity 140ms var(--m3-ease), transform 240ms var(--m3-spring), visibility 0s linear 150ms;
          }
          :host([data-m3-theme="light"]) .lang-menu { background: rgba(250, 252, 255, 0.97); }
          .lang-wrap.open .lang-menu {
            opacity: 1; transform: translateY(0) scale(1);
            visibility: visible; pointer-events: auto;
            transition: opacity 150ms var(--m3-ease), transform 280ms var(--m3-spring), visibility 0s linear 0s;
          }
          .lang-item {
            position: relative; overflow: hidden;
            width: 100%; height: 30px; padding: 0 9px; border: 0; border-radius: 9px;
            background: transparent; color: var(--m3-text);
            font-family: inherit; font-size: 12px; font-weight: 450;
            display: flex; align-items: center; justify-content: space-between; gap: 8px;
            cursor: pointer; text-align: left;
            transition: background-color 130ms var(--m3-ease), color 130ms var(--m3-ease);
          }
          @media (hover: hover) and (pointer: fine) {
            .lang-item:hover { background: var(--m3-surface-hover); }
          }
          .lang-item.active { background: var(--m3-primary-tonal); color: var(--m3-primary); font-weight: 600; }
          .lang-item-left { display: inline-flex; align-items: center; gap: 7px; min-width: 0; }
          .lang-abbr {
            display: inline-flex; align-items: center; justify-content: center;
            min-width: 22px; height: 17px; padding: 0 4px; border-radius: 5px;
            background: var(--m3-surface-2); color: var(--m3-muted);
            font-size: 10px; font-weight: 600; letter-spacing: 0.02em;
          }
          .lang-item.active .lang-abbr { background: var(--m3-primary); color: var(--m3-on-primary); }
          .lang-name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          .seg-bar {
            position: relative;
            display: grid; grid-template-columns: repeat(3, 1fr); gap: 0;
            padding: 3px; border-radius: 999px;
            background: var(--m3-surface-2); border: 1px solid var(--m3-border-subtle);
            flex-shrink: 0;
          }
          .seg-indicator {
            position: absolute; top: 3px; bottom: 3px; left: 3px;
            width: calc((100% - 6px) / 3);
            border-radius: 999px;
            background: var(--m3-primary-tonal);
            box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 1px 5px rgba(0, 0, 0, 0.24);
            pointer-events: none; z-index: 0;
            transform: translate3d(calc(var(--tab-idx, 0) * 100%), 0, 0);
            will-change: transform;
            transition: transform 320ms var(--m3-spring);
          }
          .seg-btn {
            position: relative; z-index: 1; overflow: hidden;
            height: 29px; border: 0; border-radius: 999px; background: transparent;
            color: var(--m3-muted); font-family: inherit; font-size: 12px; font-weight: 500;
            cursor: pointer; transition: color 160ms var(--m3-ease), transform 140ms var(--m3-ease);
          }
          .seg-btn:active { transform: scale(0.95); }
          @media (hover: hover) and (pointer: fine) {
            .seg-btn:hover { color: var(--m3-text); }
          }
          .seg-btn.active { color: var(--m3-primary); font-weight: 600; }
          .section { display: flex; flex-direction: column; gap: 5px; }
          .row {
            display: flex; align-items: center; justify-content: space-between; gap: 10px;
            min-height: 26px; font-size: 12.5px; font-weight: 450; color: var(--m3-text);
          }
          .sub-label { font-size: 11.5px; font-weight: 500; color: var(--m3-muted); }
          .val-readout {
            font-size: 11.5px; font-weight: 600; color: var(--m3-primary);
            font-variant-numeric: tabular-nums; font-feature-settings: "tnum" 1;
            min-width: 38px; text-align: right;
          }
          .m3-switch {
            position: relative; width: 44px; height: 26px; flex-shrink: 0;
            border-radius: 999px; border: 2px solid var(--m3-track);
            background: var(--m3-surface-2); cursor: pointer; padding: 0;
            transition: background-color 180ms var(--m3-ease), border-color 180ms var(--m3-ease);
          }
          .m3-switch-thumb {
            position: absolute; top: 50%; left: 3px; width: 14px; height: 14px;
            border-radius: 50%; background: var(--m3-thumb); color: var(--m3-primary);
            display: inline-flex; align-items: center; justify-content: center;
            transform: translate3d(0, -50%, 0);
            transition:
              transform 320ms var(--m3-spring),
              width 220ms var(--m3-spring),
              height 220ms var(--m3-spring),
              background-color 160ms var(--m3-ease),
              box-shadow 160ms var(--m3-ease);
          }
          .m3-switch-check {
            width: 11px; height: 11px; opacity: 0; transform: scale(0.45) rotate(-18deg);
            transition: opacity 140ms var(--m3-ease), transform 260ms var(--m3-spring);
          }
          .m3-switch[aria-checked="true"] {
            background: var(--m3-primary); border-color: var(--m3-primary);
          }
          .m3-switch[aria-checked="true"] .m3-switch-thumb {
            width: 20px; height: 20px;
            background: var(--m3-on-primary);
            transform: translate3d(16px, -50%, 0);
          }
          .m3-switch[aria-checked="true"] .m3-switch-check {
            opacity: 1; transform: scale(1) rotate(0deg);
          }
          @media (hover: hover) and (pointer: fine) {
            .m3-switch:hover .m3-switch-thumb { box-shadow: 0 0 0 6px rgba(255, 255, 255, 0.08); }
            .m3-switch[aria-checked="true"]:hover .m3-switch-thumb { box-shadow: 0 0 0 6px rgba(168, 199, 250, 0.16); }
          }
          .m3-switch:active .m3-switch-thumb { width: 21px; height: 21px; }
          .m3-switch[aria-checked="true"]:active .m3-switch-thumb { width: 22px; height: 22px; transform: translate3d(14px, -50%, 0); }
          .m3-switch:disabled {
            cursor: not-allowed; opacity: 0.52;
          }
          .m3-switch:disabled .m3-switch-thumb { box-shadow: none !important; }
          .row.audio-sync-row { align-items: center; gap: 10px; }
          .row.audio-sync-row.is-unsupported { opacity: 0.64; }
          .audio-sync-label-col {
            display: flex; flex-direction: column; align-items: flex-start; gap: 3px;
            min-width: 0; flex: 1 1 auto;
          }
          .audio-style-pill {
            display: inline-flex; align-items: center; gap: 4px; max-width: 100%;
            padding: 1px 7px; border-radius: 999px;
            font-size: 10.5px; font-weight: 550; line-height: 1.45;
            background: var(--m3-surface-2); color: var(--m3-muted);
            border: 1px solid var(--m3-border-subtle);
          }
          .audio-style-pill[data-tone="native"] {
            color: #7DD3FC;
            background: rgba(56, 189, 248, 0.13);
            border-color: rgba(56, 189, 248, 0.34);
          }
          :host([data-m3-theme="light"]) .audio-style-pill[data-tone="native"] {
            color: #0369A1;
            background: rgba(14, 165, 233, 0.12);
            border-color: rgba(2, 132, 199, 0.30);
          }
          .audio-style-pill[data-tone="manual"] {
            color: var(--m3-primary);
            background: var(--m3-primary-tonal);
            border-color: color-mix(in srgb, var(--m3-primary) 36%, transparent);
          }
          .audio-style-pill-icon { width: 10px; height: 10px; flex-shrink: 0; display: block; }
          .audio-style-pill-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          .preset-grid {
            display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px;
            max-height: 174px; overflow-y: auto; padding-right: 2px;
            overscroll-behavior: contain;
            scrollbar-width: thin;
            scrollbar-color: rgba(255, 255, 255, 0.22) transparent;
          }
          :host([data-m3-theme="light"]) .preset-grid {
            scrollbar-color: rgba(15, 23, 42, 0.22) transparent;
          }
          .preset-grid::-webkit-scrollbar { width: 4px; }
          .preset-grid::-webkit-scrollbar-track { background: transparent; }
          .preset-grid::-webkit-scrollbar-thumb {
            background: rgba(255, 255, 255, 0.22); border-radius: 999px;
          }
          .preset-grid::-webkit-scrollbar-thumb:hover {
            background: rgba(255, 255, 255, 0.38);
          }
          :host([data-m3-theme="light"]) .preset-grid::-webkit-scrollbar-thumb {
            background: rgba(15, 23, 42, 0.20);
          }
          :host([data-m3-theme="light"]) .preset-grid::-webkit-scrollbar-thumb:hover {
            background: rgba(15, 23, 42, 0.36);
          }
          .preset-chip-label {
            min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
          }
          .preset-chip {
            position: relative; overflow: hidden;
            display: flex; align-items: center; gap: 7px; height: 32px; padding: 0 10px;
            border-radius: 10px; border: 1px solid var(--m3-border-subtle);
            background: var(--m3-surface-2); color: var(--m3-text);
            font-family: inherit; font-size: 12px; font-weight: 500; cursor: pointer; text-align: left;
            transition:
              background-color 150ms var(--m3-ease),
              border-color 150ms var(--m3-ease),
              color 150ms var(--m3-ease),
              border-radius 240ms var(--m3-spring),
              transform 150ms var(--m3-ease);
          }
          .preset-chip:active { transform: scale(0.96); }
          @media (hover: hover) and (pointer: fine) {
            .preset-chip:hover { background: var(--m3-surface-hover); border-color: var(--m3-border); }
          }
          .preset-chip.active {
            background: var(--m3-primary-tonal); border-color: var(--m3-primary);
            color: var(--m3-primary); font-weight: 600; border-radius: 999px;
          }
          .preset-chip-chk {
            margin-left: auto; font-size: 11px; opacity: 0; transform: scale(0.5);
            transition: opacity 150ms var(--m3-ease), transform 260ms var(--m3-spring);
          }
          .preset-chip.active .preset-chip-chk { opacity: 1; transform: scale(1); }
          .swatch { width: 12px; height: 12px; border-radius: 50%; flex-shrink: 0; border: 1.5px solid rgba(255,255,255,0.28); }
          .m3-range-wrap { position: relative; display: flex; align-items: center; height: 24px; }
          .m3-range-tip {
            position: absolute; bottom: calc(100% + 2px);
            left: clamp(18px, var(--pct, 50%), calc(100% - 18px));
            transform: translateX(-50%) translateY(5px) scale(0.82);
            padding: 2px 8px; border-radius: 999px;
            background: var(--m3-inverse); color: var(--m3-on-inverse);
            font-size: 10.5px; font-weight: 600; font-variant-numeric: tabular-nums;
            white-space: nowrap; pointer-events: none; opacity: 0;
            box-shadow: 0 4px 12px rgba(0, 0, 0, 0.38);
            transition: opacity 140ms var(--m3-ease), transform 240ms var(--m3-spring);
            z-index: 4;
          }
          .m3-range-wrap.dragging .m3-range-tip { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); }
          @media (hover: hover) and (pointer: fine) {
            .m3-range-wrap:hover .m3-range-tip { opacity: 1; transform: translateX(-50%) translateY(0) scale(1); }
          }
          .m3-range {
            -webkit-appearance: none; appearance: none; width: 100%; height: 8px;
            margin: 0;
            border-radius: 999px; outline: none; cursor: pointer;
            background: linear-gradient(90deg, var(--m3-primary) 0%, var(--m3-primary) var(--pct, 50%), var(--m3-range-track) var(--pct, 50%), var(--m3-range-track) 100%);
          }
          .m3-range::-webkit-slider-thumb {
            -webkit-appearance: none; appearance: none; width: 5px; height: 20px;
            border-radius: 999px; background: var(--m3-primary);
            box-shadow: 0 0 0 2.5px rgba(20, 23, 31, 0.9), 0 1px 6px rgba(0, 0, 0, 0.42);
            cursor: pointer;
            transition: transform 220ms var(--m3-spring), width 180ms var(--m3-spring);
          }
          .m3-range:hover::-webkit-slider-thumb { transform: scale(1.12); }
          .m3-range:active::-webkit-slider-thumb { width: 4px; transform: scaleY(1.16); }
          .m3-dd { position: relative; width: 100%; }
          .m3-dd-trigger {
            position: relative; overflow: hidden;
            width: 100%; height: 36px; padding: 0 12px; border-radius: 12px;
            border: 1px solid var(--m3-border); background: var(--m3-surface-2);
            color: var(--m3-text); font-family: inherit; font-size: 12px; font-weight: 500;
            display: flex; align-items: center; justify-content: space-between; gap: 8px;
            cursor: pointer; text-align: left;
            transition: background-color 150ms var(--m3-ease), border-color 150ms var(--m3-ease), transform 140ms var(--m3-ease);
          }
          .m3-dd-trigger:active { transform: scale(0.98); }
          @media (hover: hover) and (pointer: fine) {
            .m3-dd-trigger:hover { background: var(--m3-surface-hover); }
          }
          .m3-dd.open .m3-dd-trigger { border-color: var(--m3-primary); }
          .m3-dd-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          .m3-dd-chev { width: 15px; height: 15px; flex-shrink: 0; color: var(--m3-muted); transition: transform 260ms var(--m3-spring); }
          .m3-dd.open .m3-dd-chev { transform: rotate(180deg); color: var(--m3-primary); }
          .m3-dd-menu {
            position: absolute; left: 0; right: 0; top: calc(100% + 5px); z-index: 40;
            padding: 5px; border-radius: 14px; border: 1px solid var(--m3-border);
            background: rgba(24, 28, 38, 0.96);
            backdrop-filter: blur(26px) saturate(175%);
            -webkit-backdrop-filter: blur(26px) saturate(175%);
            box-shadow: var(--m3-shadow);
            display: flex; flex-direction: column; gap: 2px; max-height: 168px; overflow-y: auto;
            scrollbar-width: none;
            -ms-overflow-style: none;
            transform-origin: top center;
            opacity: 0; transform: translateY(-5px) scale(0.94);
            visibility: hidden; pointer-events: none;
            transition: opacity 140ms var(--m3-ease), transform 240ms var(--m3-spring), visibility 0s linear 150ms;
          }
          :host([data-m3-theme="light"]) .m3-dd-menu {
            background: rgba(250, 252, 255, 0.97);
          }
          .m3-dd.open .m3-dd-menu {
            opacity: 1; transform: translateY(0) scale(1);
            visibility: visible; pointer-events: auto;
            transition: opacity 150ms var(--m3-ease), transform 280ms var(--m3-spring), visibility 0s linear 0s;
          }
          .m3-dd-item {
            position: relative; overflow: hidden;
            width: 100%; min-height: 31px; padding: 5px 9px; border: 0; border-radius: 9px;
            background: transparent; color: var(--m3-text); font-family: inherit; font-size: 12px;
            display: flex; align-items: center; justify-content: space-between; gap: 6px;
            cursor: pointer; text-align: left;
            transition: background-color 130ms var(--m3-ease), color 130ms var(--m3-ease);
          }
          @media (hover: hover) and (pointer: fine) {
            .m3-dd-item:hover { background: var(--m3-surface-hover); }
          }
          .m3-dd-item.active { background: var(--m3-primary-tonal); color: var(--m3-primary); font-weight: 600; }
          .status-chip {
            display: inline-flex; align-items: center; gap: 6px;
            padding: 2px 9px; border-radius: 999px; font-size: 11px; font-weight: 600;
            background: var(--m3-surface-2); color: var(--m3-muted); border: 1px solid var(--m3-border);
          }
          .status-chip[data-tone="ok"] { color: #81C995; border-color: rgba(129, 201, 149, 0.35); }
          .status-chip[data-tone="warn"] { color: #FDD663; border-color: rgba(253, 214, 99, 0.35); }
          .status-chip[data-tone="error"] { color: #F28B82; border-color: rgba(242, 139, 130, 0.4); }
          .studio-btn {
            position: relative; overflow: hidden;
            flex-shrink: 0; width: 100%; height: 38px; border-radius: 999px; border: 0;
            background: var(--m3-primary); color: var(--m3-on-primary);
            font-family: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer;
            transition:
              filter 150ms var(--m3-ease),
              background-color 200ms var(--m3-ease),
              border-radius 260ms var(--m3-spring),
              transform 160ms var(--m3-ease),
              opacity 140ms var(--m3-ease);
          }
          @media (hover: hover) and (pointer: fine) {
            .studio-btn:hover:not(:disabled) { filter: brightness(1.06); }
          }
          .studio-btn:active:not(:disabled) { transform: scale(0.97); border-radius: 12px; }
          .studio-btn:disabled { opacity: 0.78; cursor: wait; }
          .studio-btn[data-launch-state="opened"] {
            background: #34A853; color: #FFFFFF;
          }
          @media (prefers-reduced-motion: reduce) {
            .drawer,
            .drawer-body,
            .launcher,
            .launcher .fab-gear,
            .seg-indicator,
            .m3-switch-thumb,
            .m3-switch-check,
            .m3-range::-webkit-slider-thumb,
            .m3-range-tip,
            .lang-menu,
            .m3-dd-menu,
            .studio-btn {
              animation: none !important;
              transition: none !important;
            }
          }
          :host([data-ag-atelier-hidden="1"]),
          :host([data-ag-atelier-hidden="1"]) *,
          :host([data-ag-atelier-hidden="1"]) *::before,
          :host([data-ag-atelier-hidden="1"]) *::after {
            animation-play-state: paused !important;
          }
        `,
      });

      // Delegated pointer-origin Material Ripple inside Quick Panel Shadow DOM
      if (typeof panelShadow.addEventListener === 'function') {
        panelShadow.addEventListener('pointerdown', (ev) => {
          if (ev && ev.button !== undefined && ev.button !== 0) return;
          const target = ev?.target?.closest?.('.launcher, .icon-pill, .update-pill, .seg-btn, .preset-chip, .m3-dd-trigger, .m3-dd-item, .lang-item, .studio-btn');
          if (!target || target.disabled) return;
          const rect = typeof target.getBoundingClientRect === 'function' ? target.getBoundingClientRect() : null;
          if (!rect || rect.width < 2 || rect.height < 2) return;
          const x = (ev.clientX || rect.left + rect.width / 2) - rect.left;
          const y = (ev.clientY || rect.top + rect.height / 2) - rect.top;
          const size = Math.max(24, Math.hypot(Math.max(x, rect.width - x), Math.max(y, rect.height - y)) * 2.1);
          const wave = el('span', {
            className: 'm3-rwave',
            style: { width: `${size}px`, height: `${size}px`, left: `${x - size / 2}px`, top: `${y - size / 2}px` },
          });
          target.appendChild(wave);
          setManagedTimeout(() => { try { wave.remove(); } catch {} }, 460);
        });
      }

      launcherBtn = el('button', {
        className: 'launcher',
        type: 'button',
        'aria-label': 'Antigravity Atelier',
        'aria-expanded': 'false',
        onClick: () => {
          state.drawerOpen = !state.drawerOpen;
          state.wpMenuOpen = false;
          state.langMenuOpen = false;
          renderPanelContent();
        },
      }, [buildAnimatedGearMark(19, 'fab-gear'), el('span', { className: 'launcher-update-dot', 'aria-hidden': 'true' })]);

      drawerEl = el('div', {
        className: 'drawer',
        onClick: (ev) => {
          let dirty = false;
          if (state.wpMenuOpen && !ev.target?.closest?.('.m3-dd')) {
            state.wpMenuOpen = false;
            dirty = true;
          }
          if (state.langMenuOpen && !ev.target?.closest?.('.lang-wrap')) {
            state.langMenuOpen = false;
            dirty = true;
          }
          if (dirty) renderPanelContent();
        },
      });
      panelShadow.appendChild(shadowStyle);
      panelShadow.appendChild(launcherBtn);
      panelShadow.appendChild(drawerEl);
    }

    syncHiddenEcoState();
    renderPanelContent();
  }

  function renderPanelContent() {
    if (!panelShadow || !launcherBtn || !drawerEl || !state.config) return;
    const cfg = state.config;
    const lang = normalizeLang(cfg.ui?.language);
    const t = I18N[lang];
    const currentLangOpt = LANGUAGE_OPTIONS.find((l) => l.code === lang) || LANGUAGE_OPTIONS[0];

    const hostTheme = resolveEffectiveAppearance();
    if (panelHost && panelHost.getAttribute('data-m3-theme') !== hostTheme) {
      panelHost.setAttribute('data-m3-theme', hostTheme);
    }
    if (panelHost) {
      const activeSwatch = PRESET_SWATCHES.find((p) => p.id === cfg.theme?.preset);
      const accentHex = (cfg.theme?.accentColor || activeSwatch?.accent || '').trim();
      if (/^#[0-9a-f]{6}$/i.test(accentHex)) {
        const r = Number.parseInt(accentHex.slice(1, 3), 16);
        const g = Number.parseInt(accentHex.slice(3, 5), 16);
        const b = Number.parseInt(accentHex.slice(5, 7), 16);
        const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        panelHost.style.setProperty('--m3-primary', accentHex);
        panelHost.style.setProperty('--m3-on-primary', lum > 0.56 ? '#0B0F19' : '#FFFFFF');
        panelHost.style.setProperty('--m3-primary-tonal', `rgba(${r}, ${g}, ${b}, ${hostTheme === 'light' ? '0.15' : '0.20'})`);
      } else {
        panelHost.style.removeProperty('--m3-primary');
        panelHost.style.removeProperty('--m3-on-primary');
        panelHost.style.removeProperty('--m3-primary-tonal');
      }
    }
    const nextLauncherDisplay = cfg.ui?.showQuickLauncher ? 'inline-flex' : 'none';
    if (launcherBtn.style.display !== nextLauncherDisplay) {
      launcherBtn.style.display = nextLauncherDisplay;
    }
    if (launcherBtn.title !== t.toggleTip) {
      launcherBtn.title = t.toggleTip;
    }
    const nextLauncherCls = state.drawerOpen ? 'launcher open' : 'launcher';
    if (launcherBtn.className !== nextLauncherCls) {
      launcherBtn.className = nextLauncherCls;
    }
    const nextExpanded = state.drawerOpen ? 'true' : 'false';
    if (launcherBtn.getAttribute('aria-expanded') !== nextExpanded) {
      launcherBtn.setAttribute('aria-expanded', nextExpanded);
    }
    const nextDrawerCls = state.drawerOpen ? 'drawer open' : 'drawer';
    if (drawerEl.className !== nextDrawerCls) {
      drawerEl.className = nextDrawerCls;
    }

    const launcherDot = launcherBtn.querySelector?.('.launcher-update-dot');
    if (launcherDot) {
      const usFab = state.updateStatus;
      const showFabDot = Boolean(
        usFab && (usFab.restartRequired || (usFab.updateAvailable && !usFab.isSkipped))
      );
      launcherDot.hidden = !showFabDot;
      launcherDot.style.display = showFabDot ? 'block' : 'none';
    }

    if (!state.drawerOpen) return;
    // Never tear down and rebuild the drawer DOM mid-slider-drag (keeps dragging 60fps butter-smooth)
    if (isDraggingQuickSlider && drawerEl.firstChild) return;

    const tabs = ['theme', 'wallpaper', 'bar'];
    const curTabIdx = Math.max(0, tabs.indexOf(state.drawerTab));
    const prevTabIdx = drawerEl._agPrevTabIdx;
    const tabJustSwitched = typeof prevTabIdx === 'number' && prevTabIdx !== curTabIdx;
    const tabDir = tabJustSwitched ? (curTabIdx > prevTabIdx ? 'right' : 'left') : '';
    drawerEl._agPrevTabIdx = curTabIdx;

    // Keep persistent segmented bar + sliding indicator so the pill glides smoothly across tabs
    let headSlot = drawerEl._agHead;
    let segBarSlot = drawerEl._agSegBar;
    let bodySlot = drawerEl._agBody;
    let studioBtnSlot = drawerEl._agStudioBtn;
    if (!headSlot || !segBarSlot || !bodySlot || !studioBtnSlot || headSlot.parentNode !== drawerEl) {
      while (drawerEl.firstChild) drawerEl.removeChild(drawerEl.firstChild);
      headSlot = el('div', { className: 'head' });
      segBarSlot = el('div', { className: 'seg-bar', role: 'tablist' }, [
        el('div', { className: 'seg-indicator', 'aria-hidden': 'true' }),
      ]);
      bodySlot = el('div', { className: 'drawer-body' });
      studioBtnSlot = el('button', {
        type: 'button',
        className: 'studio-btn',
        onClick: () => openConfigStudio(studioBtnSlot),
      });
      drawerEl._agHead = headSlot;
      drawerEl._agSegBar = segBarSlot;
      drawerEl._agBody = bodySlot;
      drawerEl._agStudioBtn = studioBtnSlot;
      drawerEl.appendChild(headSlot);
      drawerEl.appendChild(segBarSlot);
      drawerEl.appendChild(bodySlot);
      drawerEl.appendChild(studioBtnSlot);
    }

    const makeSwitchCheckSvg = () =>
      svgEl('svg', { className: 'm3-switch-check', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
        svgEl('path', {
          d: 'M5 12.5l4.2 4.2L19 7',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '2.6',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }),
      ]);

    const makeSwitch = (label, checked, onChange) => {
      const btn = el(
        'button',
        {
          type: 'button',
          role: 'switch',
          className: 'm3-switch',
          'aria-checked': checked ? 'true' : 'false',
          onClick: () => {
            const next = btn.getAttribute('aria-checked') !== 'true';
            btn.setAttribute('aria-checked', next ? 'true' : 'false');
            onChange(next);
          },
        },
        [el('span', { className: 'm3-switch-thumb' }, [makeSwitchCheckSvg()])]
      );
      return el('div', { className: 'row' }, [el('span', { textContent: label }), btn]);
    };

    const makeSlider = (label, value, min, max, step, onCommit, formatVal) => {
      const fmt = typeof formatVal === 'function' ? formatVal : (v) => String(v);
      const calcPct = (v) => {
        const span = Math.max(0.0001, Number(max) - Number(min));
        return `${Math.max(0, Math.min(100, ((Number(v) - Number(min)) / span) * 100)).toFixed(1)}%`;
      };
      const initText = fmt(value);
      const initPct = calcPct(value);
      const valSpan = el('span', { className: 'val-readout', textContent: initText });
      const tipSpan = el('span', { className: 'm3-range-tip', textContent: initText, 'aria-hidden': 'true' });
      const range = el('input', {
        className: 'm3-range',
        type: 'range',
        min: String(min),
        max: String(max),
        step: String(step),
      });
      range.value = String(value);
      const rangeWrap = el('div', { className: 'm3-range-wrap' }, [tipSpan, range]);
      rangeWrap.style.setProperty('--pct', initPct);
      range.style.setProperty('--pct', initPct);
      range.addEventListener('pointerdown', () => {
        isDraggingQuickSlider = true;
        rangeWrap.classList.add('dragging');
      });
      const finishPointer = () => {
        rangeWrap.classList.remove('dragging');
        if (!isDraggingQuickSlider) return;
        isDraggingQuickSlider = false;
      };
      range.addEventListener('pointerup', finishPointer);
      range.addEventListener('pointercancel', finishPointer);
      range.addEventListener('input', () => {
        isDraggingQuickSlider = true;
        rangeWrap.classList.add('dragging');
        const nextVal = Number(range.value);
        const text = fmt(nextVal);
        const pct = calcPct(nextVal);
        valSpan.textContent = text;
        tipSpan.textContent = text;
        rangeWrap.style.setProperty('--pct', pct);
        range.style.setProperty('--pct', pct);
        if (sliderCommitTimer) {
          clearManagedTimer(sliderCommitTimer);
          sliderCommitTimer = null;
        }
        sliderCommitTimer = setManagedTimeout(() => {
          sliderCommitTimer = null;
          onCommit(nextVal);
        }, 90);
      });
      range.addEventListener('change', () => {
        isDraggingQuickSlider = false;
        rangeWrap.classList.remove('dragging');
        if (sliderCommitTimer) {
          clearManagedTimer(sliderCommitTimer);
          sliderCommitTimer = null;
        }
        const nextVal = Number(range.value);
        const text = fmt(nextVal);
        const pct = calcPct(nextVal);
        valSpan.textContent = text;
        tipSpan.textContent = text;
        rangeWrap.style.setProperty('--pct', pct);
        range.style.setProperty('--pct', pct);
        onCommit(nextVal);
      });
      return el('div', { className: 'section' }, [
        el('div', { className: 'row' }, [el('span', { textContent: label }), valSpan]),
        rangeWrap,
      ]);
    };

    // Update header in-place so lang dropdown open/close animates smoothly
    let langWrap = headSlot.querySelector('.lang-wrap');
    const prevLangKey = headSlot._agLangKey;
    if (!langWrap || prevLangKey !== lang) {
      headSlot._agLangKey = lang;
      while (headSlot.firstChild) headSlot.removeChild(headSlot.firstChild);
      const langChevSvg = svgEl('svg', { className: 'lang-pill-chev', width: '11', height: '11', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
        svgEl('path', { d: 'M6 9l6 6 6-6', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
      ]);
      langWrap = el('div', { className: `lang-wrap${state.langMenuOpen ? ' open' : ''}` }, [
        el(
          'button',
          {
            className: `icon-pill lang-pill${state.langMenuOpen ? ' open' : ''}`,
            type: 'button',
            'aria-haspopup': 'listbox',
            'aria-expanded': state.langMenuOpen ? 'true' : 'false',
            title: `${currentLangOpt.abbr} · ${currentLangOpt.name}`,
            onClick: (ev) => {
              if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
              state.langMenuOpen = !state.langMenuOpen;
              if (state.langMenuOpen) state.wpMenuOpen = false;
              renderPanelContent();
            },
          },
          [el('span', { className: 'lang-pill-code', textContent: currentLangOpt.abbr }), langChevSvg]
        ),
        el(
          'div',
          { className: 'lang-menu', role: 'listbox', 'aria-label': 'Language' },
          LANGUAGE_OPTIONS.map((opt) => {
            const selected = opt.code === lang;
            return el(
              'button',
              {
                type: 'button',
                role: 'option',
                className: `lang-item${selected ? ' active' : ''}`,
                'aria-selected': selected ? 'true' : 'false',
                'data-lang-code': opt.code,
                onClick: (ev) => {
                  if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
                  state.langMenuOpen = false;
                  if (opt.code !== lang) {
                    pushConfigPatch({ ui: { language: opt.code } });
                  } else {
                    renderPanelContent();
                  }
                },
              },
              [
                el('span', { className: 'lang-item-left' }, [
                  el('span', { className: 'lang-abbr', textContent: opt.abbr }),
                  el('span', { className: 'lang-name', textContent: opt.name }),
                ]),
                selected ? el('span', { textContent: '✓' }) : null,
              ]
            );
          })
        ),
      ]);
      const updatePillBtn = el(
        'button',
        {
          className: 'update-pill',
          type: 'button',
          onClick: (ev) => {
            if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
            triggerQuickUpdate(updatePillBtn);
          },
        },
        [el('span', { className: 'update-pill-dot', 'aria-hidden': 'true' }), el('span', { className: 'update-pill-label', textContent: t.updateBtn })]
      );
      headSlot.appendChild(
        el('div', { className: 'head-brand' }, [buildPrismaticAMark(18, 'head-logo'), el('span', { className: 'head-title', textContent: t.title })])
      );
      headSlot.appendChild(
        el('div', { className: 'head-actions' }, [
          updatePillBtn,
          langWrap,
          el('button', {
            className: 'icon-pill icon-circle',
            type: 'button',
            title: t.close,
            textContent: '×',
            onClick: () => {
              state.drawerOpen = false;
              state.langMenuOpen = false;
              renderPanelContent();
            },
          }),
        ])
      );
      updateQuickUpdatePillVisual(updatePillBtn);
    } else {
      langWrap.className = `lang-wrap${state.langMenuOpen ? ' open' : ''}`;
      const lp = langWrap.querySelector('.lang-pill');
      if (lp) {
        lp.className = `icon-pill lang-pill${state.langMenuOpen ? ' open' : ''}`;
        lp.setAttribute('aria-expanded', state.langMenuOpen ? 'true' : 'false');
      }
      const existingUpdateBtn = headSlot.querySelector('.update-pill');
      if (existingUpdateBtn) {
        updateQuickUpdatePillVisual(existingUpdateBtn);
      }
    }

    // Update persistent segmented tab bar + smooth sliding indicator
    segBarSlot.style.setProperty('--tab-idx', String(curTabIdx));
    const existingSegBtns = segBarSlot.querySelectorAll('.seg-btn');
    if (existingSegBtns.length !== tabs.length) {
      for (const old of Array.from(existingSegBtns)) old.remove();
      tabs.forEach((tabId) => {
        segBarSlot.appendChild(
          el('button', {
            type: 'button',
            role: 'tab',
            'aria-selected': state.drawerTab === tabId ? 'true' : 'false',
            className: `seg-btn${state.drawerTab === tabId ? ' active' : ''}`,
            textContent: t.tabs[tabId],
            onClick: () => {
              if (state.drawerTab === tabId) return;
              state.drawerTab = tabId;
              state.wpMenuOpen = false;
              state.langMenuOpen = false;
              renderPanelContent();
            },
          })
        );
      });
    } else {
      tabs.forEach((tabId, idx) => {
        const b = existingSegBtns[idx];
        const isAct = state.drawerTab === tabId;
        b.className = `seg-btn${isAct ? ' active' : ''}`;
        b.setAttribute('aria-selected', isAct ? 'true' : 'false');
        b.textContent = t.tabs[tabId];
      });
    }

    // Keep wallpaper dropdown open/close animated in-place when only wpMenuOpen toggled
    const existingWpDd = state.drawerTab === 'wallpaper' ? bodySlot.querySelector('.m3-dd') : null;
    const activeWpForPanel = getActiveWallpaper();
    const bodySig = JSON.stringify([
      state.drawerTab,
      lang,
      cfg.theme.enabled,
      cfg.theme.preset,
      cfg.theme.mode,
      cfg.theme.accentColor,
      cfg.theme.glassBlur,
      cfg.theme.customCssEnabled,
      cfg.wallpaper.enabled,
      cfg.wallpaper.activeId,
      cfg.wallpaper.opacity,
      cfg.wallpaper.blur,
      cfg.wallpaper.dim,
      cfg.wallpaper.audioSync !== false,
      cfg.wallpaper.audioVisualizer || 'auto',
      cfg.wallpaper.sceneMotion !== false,
      activeWpForPanel?.kind || '',
      activeWpForPanel?.supportsAudioSync === true,
      activeWpForPanel?.audioMeta?.style || activeWpForPanel?.audioMeta?.visualizerType || '',
      state.wallpaperStatus,
      Boolean(state.desktopWallpaper?.available),
      (state.vault || []).map((v) => v.id),
      cfg.composer?.showContextMeter !== false,
      cfg.composer?.showModelLogos !== false,
      cfg.theme?.animatedAppLogo !== false,
      cfg.ui?.homeStatsCard !== false,
    ]);
    const bodyChanged = bodySlot._agSig !== bodySig;

    bodySlot.className = `drawer-body${state.wpMenuOpen ? ' dd-open' : ''}${tabDir ? ` qp-enter-${tabDir}` : ''}`;

    if (!bodyChanged && existingWpDd) {
      existingWpDd.className = `m3-dd${state.wpMenuOpen ? ' open' : ''}`;
      const trig = existingWpDd.querySelector('.m3-dd-trigger');
      if (trig) trig.setAttribute('aria-expanded', state.wpMenuOpen ? 'true' : 'false');
      updateStudioButtonVisual(studioBtnSlot);
      return;
    }

    if (bodyChanged) {
      bodySlot._agSig = bodySig;
      while (bodySlot.firstChild) bodySlot.removeChild(bodySlot.firstChild);

      if (state.drawerTab === 'theme') {
        bodySlot.appendChild(makeSwitch(t.themeOn, cfg.theme.enabled, (v) => pushConfigPatch({ theme: { enabled: v } })));
        bodySlot.appendChild(el('span', { className: 'sub-label', textContent: t.presets }));
        bodySlot.appendChild(
          el(
            'div',
            { className: 'preset-grid' },
            PRESET_SWATCHES.map((p) => {
              const isAct = cfg.theme.preset === p.id;
              return el(
                'button',
                {
                  type: 'button',
                  className: `preset-chip${isAct ? ' active' : ''}`,
                  'data-preset-id': p.id,
                  'aria-pressed': isAct ? 'true' : 'false',
                  onClick: () =>
                    pushConfigPatch({
                      theme: {
                        preset: p.id,
                        mode: p.appearance === 'light' ? 'light' : 'dark',
                        ...(p.appearance === 'light'
                          ? { lightPreset: p.id }
                          : { darkPreset: p.id }),
                      },
                    }),
                },
                [
                  el('span', { className: 'swatch', style: { background: p.bg, borderColor: p.accent } }),
                  el('span', { className: 'preset-chip-label', textContent: p.label }),
                  el('span', { className: 'preset-chip-chk', textContent: '✓', 'aria-hidden': 'true' }),
                ]
              );
            })
          )
        );
        bodySlot.appendChild(
          makeSlider(
            t.glassBlur,
            cfg.theme.glassBlur,
            0,
            32,
            1,
            (v) => pushConfigPatch({ theme: { glassBlur: v } }),
            (v) => `${Math.round(Number(v) || 0)} px`
          )
        );
        bodySlot.appendChild(makeSwitch(t.customCss, cfg.theme.customCssEnabled, (v) => pushConfigPatch({ theme: { customCssEnabled: v } })));
      } else if (state.drawerTab === 'wallpaper') {
        const tone =
          state.wallpaperStatus === 'playing' || state.wallpaperStatus === 'desktop'
            ? 'ok'
            : state.wallpaperStatus === 'error'
              ? 'error'
              : state.wallpaperStatus === 'preview-fallback' || state.wallpaperStatus === 'loading'
                ? 'warn'
                : 'neutral';
        bodySlot.appendChild(makeSwitch(t.wallpaperOn, cfg.wallpaper.enabled, (v) => pushConfigPatch({ wallpaper: { enabled: v } })));
        bodySlot.appendChild(
          el('div', { className: 'row' }, [
            el('span', { className: 'sub-label', textContent: t.wpVault }),
            el('span', { className: 'status-chip', 'data-tone': tone, textContent: t.wpStatus[state.wallpaperStatus] || state.wallpaperStatus }),
          ])
        );

        const wpOpts = [
          { value: '', label: t.desktopWp || t.noVault },
          ...(state.vault || []).map((item) => ({
            value: item.id,
            label: `${item.title} (${
              item.capturedFromWe
                ? 'WE captured'
                : item.kind === 'scene-live' || item.kind === 'scene-bundle'
                  ? 'live scene'
                  : item.kind
            })`,
          })),
        ];
        const normalizedActiveId =
          !cfg.wallpaper.activeId || cfg.wallpaper.activeId === '__desktop__' ? '' : cfg.wallpaper.activeId;
        const activeWpOpt = wpOpts.find((o) => o.value === normalizedActiveId) || wpOpts[0];
        const chevSvg = svgEl('svg', { className: 'm3-dd-chev', width: '16', height: '16', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
          svgEl('path', { d: 'M6 9l6 6 6-6', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
        ]);
        const ddWrap = el('div', { className: `m3-dd${state.wpMenuOpen ? ' open' : ''}` }, [
          el('button', {
            type: 'button',
            className: 'm3-dd-trigger',
            'aria-haspopup': 'listbox',
            'aria-expanded': state.wpMenuOpen ? 'true' : 'false',
            onClick: (ev) => {
              ev.stopPropagation();
              state.wpMenuOpen = !state.wpMenuOpen;
              renderPanelContent();
            },
          }, [el('span', { className: 'm3-dd-label', textContent: activeWpOpt.label }), chevSvg]),
          el(
            'div',
            { className: 'm3-dd-menu', role: 'listbox' },
            wpOpts.map((opt) => {
              const selected = opt.value === normalizedActiveId;
              return el(
                'button',
                {
                  type: 'button',
                  role: 'option',
                  className: `m3-dd-item${selected ? ' active' : ''}`,
                  'aria-selected': selected ? 'true' : 'false',
                  onClick: (ev) => {
                    ev.stopPropagation();
                    state.wpMenuOpen = false;
                    renderPanelContent();
                    const nextActiveId = opt.value === '__desktop__' ? '' : opt.value;
                    pushConfigPatch({ wallpaper: { enabled: true, activeId: nextActiveId } });
                  },
                },
                [
                  el('span', { className: 'm3-dd-label', textContent: opt.label }),
                  selected ? el('span', { textContent: '✓' }) : null,
                ]
              );
            })
          ),
        ]);
        bodySlot.appendChild(ddWrap);

        bodySlot.appendChild(
          makeSlider(
            t.wpOpacity,
            cfg.wallpaper.opacity,
            0.05,
            1,
            0.05,
            (v) => pushConfigPatch({ wallpaper: { opacity: v } }),
            (v) => `${Math.round((Number(v) || 0) * 100)}%`
          )
        );
        bodySlot.appendChild(
          makeSlider(
            t.wpBlur,
            cfg.wallpaper.blur,
            0,
            24,
            1,
            (v) => pushConfigPatch({ wallpaper: { blur: v } }),
            (v) => `${Math.round(Number(v) || 0)} px`
          )
        );
        bodySlot.appendChild(
          makeSlider(
            t.wpDim,
            cfg.wallpaper.dim,
            0,
            0.85,
            0.05,
            (v) => pushConfigPatch({ wallpaper: { dim: v } }),
            (v) => `${Math.round((Number(v) || 0) * 100)}%`
          )
        );
        const makeAudioWaveSvg = () =>
          svgEl(
            'svg',
            {
              className: 'audio-style-pill-icon',
              viewBox: '0 0 24 24',
              fill: 'none',
              stroke: 'currentColor',
              'stroke-width': '2.3',
              'stroke-linecap': 'round',
              'aria-hidden': 'true',
            },
            [
              svgEl('path', { d: 'M4 10v4' }),
              svgEl('path', { d: 'M8 6v12' }),
              svgEl('path', { d: 'M12 4v16' }),
              svgEl('path', { d: 'M16 7v10' }),
              svgEl('path', { d: 'M20 10v4' }),
            ]
          );

        const wpEnabled = Boolean(cfg.wallpaper.enabled);
        const wpSupportsAudio = Boolean(wpEnabled && activeWpForPanel && activeWpForPanel.supportsAudioSync === true);
        const audioVisMode = cfg.wallpaper.audioVisualizer || 'auto';
        const isManualVis = audioVisMode === 'bars' || audioVisMode === 'ring' || audioVisMode === 'glow';
        const audioRowInteractive = wpSupportsAudio || (wpEnabled && Boolean(activeWpForPanel) && isManualVis);
        const audioChecked = audioRowInteractive && cfg.wallpaper.audioSync !== false;
        const audioStyleKey = wpSupportsAudio ? resolveWallpaperAudioStyle(activeWpForPanel) : 'none';

        let audioPillText = t.audioNotSupported;
        let audioPillTone = 'muted';
        if (wpSupportsAudio) {
          const styleLabel =
            (t.audioStyles && t.audioStyles[audioStyleKey]) ||
            (t.audioStyles && t.audioStyles.bars) ||
            'Audio Bars';
          audioPillText = t.audioNativeFmt.replace('{style}', styleLabel);
          audioPillTone = 'native';
        } else if (wpEnabled && activeWpForPanel && isManualVis) {
          const manualLabel = (t.audioViz && t.audioViz[audioVisMode]) || audioVisMode;
          audioPillText = t.audioManualFmt.replace('{style}', manualLabel);
          audioPillTone = 'manual';
        }

        const audioSwitchBtn = el(
          'button',
          {
            type: 'button',
            role: 'switch',
            className: 'm3-switch',
            'data-control': 'audio-sync',
            'aria-checked': audioChecked ? 'true' : 'false',
            'aria-disabled': audioRowInteractive ? 'false' : 'true',
            disabled: audioRowInteractive ? null : 'true',
            onClick: () => {
              if (!audioRowInteractive || audioSwitchBtn.disabled) return;
              const next = audioSwitchBtn.getAttribute('aria-checked') !== 'true';
              audioSwitchBtn.setAttribute('aria-checked', next ? 'true' : 'false');
              pushConfigPatch({ wallpaper: { audioSync: next } });
            },
          },
          [el('span', { className: 'm3-switch-thumb' }, [makeSwitchCheckSvg()])]
        );
        if (!audioRowInteractive) {
          audioSwitchBtn.disabled = true;
        }

        const audioStylePill = el(
          'span',
          {
            className: 'audio-style-pill',
            'data-tone': audioPillTone,
            'data-audio-style': audioStyleKey,
            title: audioPillText,
          },
          [
            audioPillTone !== 'muted' ? makeAudioWaveSvg() : null,
            el('span', { className: 'audio-style-pill-text', textContent: audioPillText }),
          ]
        );

        bodySlot.appendChild(
          el(
            'div',
            {
              className: `row audio-sync-row${audioRowInteractive ? '' : ' is-unsupported'}`,
              'data-audio-supported': wpSupportsAudio ? 'true' : 'false',
            },
            [
              el('div', { className: 'audio-sync-label-col' }, [
                el('span', { textContent: t.audioSync }),
                audioStylePill,
              ]),
              audioSwitchBtn,
            ]
          )
        );
        if (activeWpForPanel && (activeWpForPanel.kind === 'scene-live' || activeWpForPanel.kind === 'scene-bundle')) {
          bodySlot.appendChild(
            makeSwitch(t.sceneMotion, cfg.wallpaper.sceneMotion !== false, (v) =>
              pushConfigPatch({ wallpaper: { sceneMotion: v } })
            )
          );
        }
      } else {
        bodySlot.appendChild(makeSwitch(t.contextMeter, cfg.composer?.showContextMeter !== false, (v) => pushConfigPatch({ composer: { showContextMeter: v } })));
        bodySlot.appendChild(makeSwitch(t.modelLogos, cfg.composer?.showModelLogos !== false, (v) => pushConfigPatch({ composer: { showModelLogos: v } })));
        bodySlot.appendChild(makeSwitch(t.animatedLogo, cfg.theme?.animatedAppLogo !== false, (v) => pushConfigPatch({ theme: { animatedAppLogo: v } })));
        bodySlot.appendChild(makeSwitch(t.homeStatsCard, cfg.ui?.homeStatsCard !== false, (v) => pushConfigPatch({ ui: { homeStatsCard: v } })));
      }
    }

    updateStudioButtonVisual(studioBtnSlot);
  }

  function ensureEventStream(studioUrl) {
    if (!G.EventSource || !studioUrl || currentEventUrl === studioUrl) return;
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
    currentEventUrl = studioUrl;
    try {
      eventSource = new G.EventSource(`${studioUrl}/api/events`);
      const handleEvent = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data && (data.config || data.vault)) {
            applyUpdate({
              config: data.config || state.config,
              compiledCss: typeof data.compiledCss === 'string' ? data.compiledCss : state.compiledCss,
              vault: Array.isArray(data.vault) ? data.vault : state.vault,
              desktopWallpaper: data.desktopWallpaper || state.desktopWallpaper,
              updateStatus: data.updateStatus || state.updateStatus,
              studioUrl,
            });
          }
        } catch {
          // Ignore malformed event
        }
      };
      eventSource.addEventListener('config-updated', handleEvent);
      eventSource.addEventListener('vault-updated', handleEvent);
      eventSource.addEventListener('update-status', (ev) => {
        try {
          const st = JSON.parse(ev.data);
          if (st && typeof st === 'object') {
            state.updateStatus = st;
            syncUpdateActionStateFromStatus(st);
            renderPanelContent();
          }
        } catch {
          // Ignore malformed update event
        }
      });
      eventSource.onerror = () => {};
    } catch {
      // Blocked by CSP; CDP pushes updates directly
    }
  }

  function onKeyDown(ev) {
    if (ev.key === 'Escape' && state.contextPopoverOpen) {
      closeContextPopover();
      return;
    }
    if (ev.key === 'Escape' && (state.wpMenuOpen || state.langMenuOpen)) {
      state.wpMenuOpen = false;
      state.langMenuOpen = false;
      renderPanelContent();
      return;
    }
    if (ev.ctrlKey && ev.shiftKey && ev.altKey && (ev.key === 'T' || ev.key === 't')) {
      ev.preventDefault();
      state.drawerOpen = !state.drawerOpen;
      renderPanelContent();
    }
  }

  function onGlobalPointerDown(ev) {
    if (!state.contextPopoverOpen) return;
    const t = ev.target;
    if (t && t.closest && (t.closest(`#${CONTEXT_POPOVER_ID}`) || t.closest(`#${CONTEXT_METER_ID}`))) {
      return;
    }
    closeContextPopover();
  }

  function prefersReducedMotion() {
    try {
      return Boolean(G.matchMedia && G.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch {
      return false;
    }
  }

  function clearAuxPanelAnim(notifyBrowser = true) {
    const prevMode = auxAnimMode;
    const prevSplit = auxAnimSplit;
    auxAnimMode = '';
    auxAnimSplit = null;
    if (auxAnimTimer) {
      clearManagedTimer(auxAnimTimer);
      auxAnimTimer = null;
    }
    if (auxAnimEndTarget && auxAnimEndHandler) {
      try {
        auxAnimEndTarget.removeEventListener('transitionend', auxAnimEndHandler);
      } catch {
        // Ignore
      }
    }
    auxAnimEndTarget = null;
    auxAnimEndHandler = null;
    if (prevSplit && prevSplit.hasAttribute('data-ag-atelier-aux-anim')) {
      prevSplit.removeAttribute('data-ag-atelier-aux-anim');
    }
    if (notifyBrowser && !isDestroyed) {
      if (prevMode === 'opening') {
        // Nudge Electron's WCV proxy MutationObserver (watches class/style) so WebContentsView mounts cleanly at final settled bounds
        const ph = G.document.querySelector('[data-testid="builtin-browser-placeholder"]');
        if (ph && ph.classList) {
          ph.classList.add('ag-atelier-wcv-ready');
          rafSchedule(() => {
            if (!isDestroyed && ph.isConnected) ph.classList.remove('ag-atelier-wcv-ready');
          });
        }
        holeTrackUntil = Date.now() + 260;
        holeStableFrames = 0;
        scheduleSync(DIRTY_HOLE);
      } else if (prevMode === 'closing') {
        syncBrowserHoleCutout(true);
      }
    }
  }

  function startAuxPanelAnim(split, mode) {
    if (isDestroyed || !split || prefersReducedMotion() || auxSashDragSplit === split) return;
    if (mode !== 'opening' && mode !== 'closing') return;
    if (auxAnimSplit === split && auxAnimMode === mode) return;
    clearAuxPanelAnim(false);
    auxAnimSplit = split;
    auxAnimMode = mode;
    split.setAttribute('data-ag-atelier-aux-anim', mode);

    const pane = split.children && split.children.length > 0 ? split.children[split.children.length - 1] : null;
    if (pane && typeof pane.addEventListener === 'function') {
      const onEnd = (ev) => {
        if (ev && ev.target !== pane) return;
        if (ev && ev.propertyName && ev.propertyName !== 'width') return;
        clearAuxPanelAnim(true);
      };
      auxAnimEndTarget = pane;
      auxAnimEndHandler = onEnd;
      pane.addEventListener('transitionend', onEnd);
    }
    auxAnimTimer = setManagedTimeout(() => {
      auxAnimTimer = null;
      clearAuxPanelAnim(true);
    }, mode === 'opening' ? 420 : 400);
  }

  function isAuxPaneCurrentlyOpen(split) {
    if (!split) return false;
    const sheet = split.closest ? split.closest('.agy-sheet') : null;
    if (sheet && sheet.hasAttribute('data-side-panel-docked')) return true;
    const pane = split.children && split.children.length > 0 ? split.children[split.children.length - 1] : null;
    if (pane && pane.style) {
      const w = pane.style.width;
      const v = pane.style.visibility;
      if (w === '0px' || w === '0' || v === 'hidden') return false;
      if (w) return true;
    }
    if (pane && typeof pane.getBoundingClientRect === 'function') {
      const r = pane.getBoundingClientRect();
      return Boolean(r && r.width > 4);
    }
    return false;
  }

  function onAuxCapturePointerDown(ev) {
    const t = ev?.target;
    if (!t || !t.closest) return;
    const sash = t.closest('[data-sash-handle], [data-split-sash="true"]');
    if (sash) {
      const split = sash.closest('[data-testid="aux-pane-split"]');
      if (split) {
        clearAuxPanelAnim(false);
        auxSashDragSplit = split;
        split.setAttribute('data-ag-atelier-sash-drag', '1');
      }
      return;
    }
  }

  function onAuxSashPointerUp() {
    if (!auxSashDragSplit) return;
    const split = auxSashDragSplit;
    auxSashDragSplit = null;
    if (split && split.hasAttribute('data-ag-atelier-sash-drag')) {
      split.removeAttribute('data-ag-atelier-sash-drag');
    }
  }

  function onAuxCaptureClick(ev) {
    const t = ev?.target;
    if (!t || !t.closest) return;
    if (!t.closest('[data-testid="toggle-aux-sidebar"]')) return;
    const split = G.document.querySelector('[data-testid="aux-pane-split"]');
    if (!split) return;
    const wasOpen = isAuxPaneCurrentlyOpen(split);
    startAuxPanelAnim(split, wasOpen ? 'closing' : 'opening');
  }

  function onHoleResize() {
    if (auxAnimMode) return;
    const body = G.document.body;
    const hasHole =
      body &&
      (body.getAttribute('data-has-browser-hole') === 'true' ||
        body.getAttribute('data-has-drawer-browser-hole') === 'true');
    if (!hasHole) return;
    scheduleSync(DIRTY_HOLE);
  }

  function onWindowResize() {
    const flags = G.document.querySelector('[data-ag-atelier-env-bar="1"]')
      ? DIRTY_HOLE | DIRTY_FRAMING | DIRTY_COMPOSER
      : DIRTY_HOLE | DIRTY_FRAMING;
    scheduleSync(flags);
  }

  function onColorSchemeChange() {
    scheduleSync(DIRTY_HOST);
  }

  function onVisibilityChange() {
    syncHiddenEcoState();
    syncVideoPlayback();
    if (G.document.hidden) {
      deferredWhileHidden |= pendingDirtyFlags;
      pendingDirtyFlags = 0;
      composerFlushDue = false;
      if (syncRafId || syncRafPending) {
        rafCancel(syncRafId);
        syncRafId = 0;
        syncRafPending = false;
      }
      if (syncDebounceTimer) {
        clearTimeout(syncDebounceTimer);
        syncDebounceTimer = null;
      }
      if (telemetryTimer) {
        clearTimeout(telemetryTimer);
        telemetryTimer = null;
      }
      return;
    }
    const resumeFlags = deferredWhileHidden | (state.config?.composer?.showContextMeter !== false ? DIRTY_TELEMETRY : 0);
    deferredWhileHidden = 0;
    if (resumeFlags) {
      scheduleSync(resumeFlags, { immediate: true });
    }
  }

  function isOwnMutationNode(n) {
    if (!n || n.nodeType !== 1) return false;
    const id = n.id;
    if (
      id === MODEL_QUOTA_BAR_ID ||
      id === TELEMETRY_WRAP_ID ||
      id === BELOW_COMPOSER_BAR_ID ||
      id === SPEED_BADGE_ID ||
      id === CONTEXT_POPOVER_ID ||
      id === PANEL_HOST_ID ||
      id === WALLPAPER_ID
    ) {
      return true;
    }
    if (
      n.getAttribute?.('data-ag-atelier-turbo-defs') === '1' ||
      n.getAttribute?.('data-ag-atelier-turbo-wrap') === '1' ||
      n.getAttribute?.('data-ag-atelier-effort-wrap') === '1'
    ) {
      return true;
    }
    const cl = n.classList;
    return Boolean(
      cl &&
        (cl.contains(LOGO_CLASS) ||
          cl.contains('ag-atelier-inline-drawer') ||
          cl.contains('ag-atelier-orch-chev'))
    );
  }

  function isOwnChildListMutation(m) {
    const added = m.addedNodes;
    const removed = m.removedNodes;
    if (added.length === 0 && removed.length === 0) return true;
    for (let i = 0; i < added.length; i++) {
      if (!isOwnMutationNode(added[i])) return false;
    }
    for (let i = 0; i < removed.length; i++) {
      if (!isOwnMutationNode(removed[i])) return false;
    }
    return true;
  }

  function isTerminalNode(n) {
    if (!n || n.nodeType !== 1) return false;
    const cls = typeof n.className === 'string' ? n.className : '';
    if (cls && cls.includes('xterm')) return true;
    const testId = n.getAttribute?.('data-testid') || '';
    return testId.includes('terminal');
  }

  function classifyAddedOrRemovedNode(n, deep) {
    if (!n || n.nodeType !== 1) return 0;
    // Never run deep querySelector scans across xterm/terminal subtrees; only flag lightweight terminal-state sync
    if (isTerminalNode(n)) {
      return DIRTY_TERMINAL;
    }
    let flags = 0;
    const role = n.getAttribute?.('role');
    const testId = n.getAttribute?.('data-testid');

    if (
      role === 'menu' ||
      role === 'listbox' ||
      role === 'dialog' ||
      testId === 'model-selector-panel' ||
      n.hasAttribute?.('data-radix-popper-content-wrapper')
    ) {
      flags |= DIRTY_MENU;
    }
    if (
      n.hasAttribute?.('data-browser-hole') ||
      n.hasAttribute?.('data-has-browser-hole') ||
      n.hasAttribute?.('data-has-drawer-browser-hole') ||
      n.hasAttribute?.('data-side-panel-body') ||
      n.hasAttribute?.('data-main-content-body') ||
      testId === 'aux-pane-split'
    ) {
      flags |= DIRTY_HOLE | DIRTY_TERMINAL;
      if (n.hasAttribute?.('data-side-panel-body')) {
        flags |= DIRTY_COMPOSER;
      }
    }
    if (
      testId === 'conversation-view' ||
      testId === 'agent-input-box' ||
      testId === 'composer-footer' ||
      testId === 'agent-input-footer' ||
      testId === 'sidebar-split' ||
      testId === 'permissions-selector-trigger' ||
      testId === 'model-selector-trigger' ||
      testId === 'app-icon-new-conversation-button' ||
      testId === 'home-greeting' ||
      testId === 'input-box-bottom-toolbar' ||
      testId === 'location-selector-trigger' ||
      testId === 'project-selector-trigger' ||
      n.classList?.contains('agy-composer-footer') ||
      n.classList?.contains('agy-shell')
    ) {
      flags |= DIRTY_COMPOSER | DIRTY_TELEMETRY;
    }

    if (deep && n.querySelector) {
      if (n.querySelector(TERMINAL_PRESENT_SEL)) {
        flags |= DIRTY_TERMINAL;
      }
      if (!(flags & DIRTY_MENU) && n.querySelector('[data-testid="model-selector-panel"],[role="menu"]')) {
        flags |= DIRTY_MENU;
      }
      if (!(flags & DIRTY_HOLE) && n.querySelector('[data-browser-hole],[data-has-browser-hole="true"]')) {
        flags |= DIRTY_HOLE;
      }
      if (
        !(flags & DIRTY_TELEMETRY) &&
        n.querySelector(
          '.agy-composer-footer,[data-testid="composer-footer"],[data-testid="agent-input-footer"],[data-testid="conversation-view"],[data-testid="agent-input-box"],[data-testid="permissions-selector-trigger"],[data-testid="model-selector-trigger"]'
        )
      ) {
        flags |= DIRTY_COMPOSER | DIRTY_TELEMETRY;
      }
      if (
        !(flags & DIRTY_COMPOSER) &&
        n.querySelector(
          '[data-testid="sidebar-split"],[data-testid="app-icon-new-conversation-button"],[data-testid="home-greeting"],[data-testid="input-box-bottom-toolbar"],[data-testid="location-selector-trigger"],[data-testid="project-selector-trigger"]'
        )
      ) {
        flags |= DIRTY_COMPOSER;
      }
    }
    return flags;
  }

  function ensureBodyObservers() {
    if (bodyObserversAttached || isDestroyed) return;
    const body = G.document.body;
    if (!body) {
      whenBodyReady(ensureBodyObservers);
      return;
    }
    bodyObserversAttached = true;

    if (styleObserver) {
      styleObserver.observe(body, {
        attributes: true,
        attributeFilter: ['class', 'data-theme', 'data-has-browser-hole', 'data-has-drawer-browser-hole'],
      });
    }

    domObserver = new G.MutationObserver((mutations) => {
      if (isDestroyed) return;
      let dirty = 0;
      const bodyHasHole =
        body.getAttribute('data-has-browser-hole') === 'true' ||
        body.getAttribute('data-has-drawer-browser-hole') === 'true';

      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (m.type === 'characterData') continue;
        if (m.type === 'attributes') {
          if (m.attributeName === 'data-side-panel-docked') {
            const docked = m.target?.hasAttribute?.('data-side-panel-docked');
            if (lastDockedState !== null && docked !== lastDockedState && !auxAnimMode) {
              const split = G.document.querySelector('[data-testid="aux-pane-split"]');
              if (split) startAuxPanelAnim(split, docked ? 'opening' : 'closing');
            }
            lastDockedState = Boolean(docked);
            continue;
          }
          if (m.attributeName === 'data-split-transition' && m.target?.getAttribute?.('data-testid') === 'aux-pane-split') {
            const trVal = m.target.getAttribute('data-split-transition');
            if ((trVal === 'opening' || trVal === 'closing') && !auxAnimMode) {
              startAuxPanelAnim(m.target, trVal);
            }
            continue;
          }
          dirty |= DIRTY_HOLE;
          continue;
        }

        const target = m.target;
        const targetEl = target && target.nodeType === 1 ? target : target?.parentElement;
        if (!targetEl) continue;
        if (targetEl.closest && targetEl.closest(OWN_ANCESTOR_SEL)) continue;
        // Terminal hot-path exclusion: NEVER scan or schedule dirty composer/hole syncs on xterm DOM mutations!
        if (targetEl.closest && targetEl.closest(XTERM_ANCESTOR_SEL)) continue;
        if (targetEl.closest && targetEl.closest(TERMINAL_ANCESTOR_SEL)) {
          for (let j = 0; j < m.addedNodes.length; j++) {
            if (isTerminalNode(m.addedNodes[j])) {
              dirty |= DIRTY_TERMINAL;
              break;
            }
          }
          if (!(dirty & DIRTY_TERMINAL)) {
            for (let j = 0; j < m.removedNodes.length; j++) {
              if (isTerminalNode(m.removedNodes[j])) {
                dirty |= DIRTY_TERMINAL;
                break;
              }
            }
          }
          continue;
        }
        if (isOwnChildListMutation(m)) {
          if (
            !isMutatingModelLogos &&
            m.removedNodes.length > 0 &&
            targetEl.closest &&
            targetEl.closest('[data-testid="model-selector-trigger"],.agy-model-trigger,.atelier-model-trigger,[data-testid="model-selector-panel"],[role="menu"]')
          ) {
            dirty |= DIRTY_MENU;
          }
          continue;
        }

        // Streaming hot-path filter: mutations inside conversation prose must NOT trigger full DOM scans!
        const convView = targetEl.closest ? targetEl.closest('[data-testid="conversation-view"]') : null;
        if (convView) {
          if (targetEl.closest('[role="menu"],[data-testid="model-selector-panel"]')) {
            dirty |= DIRTY_MENU;
            continue;
          }
          if (targetEl.closest('[data-has-browser-hole="true"],[data-browser-hole]')) {
            dirty |= DIRTY_HOLE;
            continue;
          }
          if (targetEl.closest('[data-testid="agent-input-box"],[data-testid="composer-footer"],[data-testid="agent-input-footer"],.agy-composer-footer')) {
            if (targetEl.closest('[contenteditable="true"]')) {
              dirty |= DIRTY_TELEMETRY;
            } else {
              dirty |= DIRTY_COMPOSER | DIRTY_TELEMETRY;
            }
            continue;
          }
          if (targetEl === convView) {
            // Direct structural child of conversation-view (e.g. composer dock, scrim, or viewport swap)
            dirty |= DIRTY_COMPOSER | DIRTY_TELEMETRY;
            for (let j = 0; j < m.addedNodes.length; j++) {
              dirty |= classifyAddedOrRemovedNode(m.addedNodes[j], true);
            }
            continue;
          }
          // Inside message prose / autoscroll-viewport: inspect only direct added element tags (zero querySelector!)
          dirty |= DIRTY_TELEMETRY;
          for (let j = 0; j < m.addedNodes.length; j++) {
            dirty |= classifyAddedOrRemovedNode(m.addedNodes[j], false);
          }
          continue;
        }

        // Outside conversation-view: classify structural UI, menus, sidebar, and browser holes
        if (targetEl.closest && targetEl.closest('[role="menu"],[role="listbox"],[data-testid="model-selector-panel"]')) {
          dirty |= DIRTY_MENU;
          continue;
        }

        let nodeFlags = 0;
        let sawTerminalNode = false;
        for (let j = 0; j < m.addedNodes.length; j++) {
          const added = m.addedNodes[j];
          const nf = classifyAddedOrRemovedNode(added, true);
          nodeFlags |= nf;
          if (nf === DIRTY_TERMINAL) sawTerminalNode = true;
        }
        for (let j = 0; j < m.removedNodes.length; j++) {
          const removed = m.removedNodes[j];
          const nf = classifyAddedOrRemovedNode(removed, true);
          nodeFlags |= nf;
          if (nf === DIRTY_TERMINAL) sawTerminalNode = true;
        }

        if (nodeFlags) {
          dirty |= nodeFlags;
        } else if (!sawTerminalNode) {
          // If inside a side panel hosting an active terminal, skip unrelated composer/hole rescans
          const sideBody = targetEl.closest ? targetEl.closest('[data-side-panel-body="true"]') : null;
          if (sideBody && sideBody.getAttribute('data-ag-atelier-has-terminal') === '1') {
            dirty |= DIRTY_TERMINAL;
            continue;
          }
          dirty |= DIRTY_COMPOSER;
          if (bodyHasHole || (targetEl.closest && targetEl.closest('[data-testid="sidebar-split"],[data-testid="aux-pane-split"]'))) {
            dirty |= DIRTY_HOLE;
          }
        }
      }

      if (dirty) scheduleSync(dirty);
    });
    const initSheet = G.document.querySelector('.agy-sheet');
    if (initSheet) lastDockedState = initSheet.hasAttribute('data-side-panel-docked');

    domObserver.observe(body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        'data-has-browser-hole',
        'data-has-drawer-browser-hole',
        'data-browser-hole',
        'data-side-panel-docked',
        'data-split-transition',
      ],
    });
    refreshHoleResizeObservations();
  }

  function ensureObservers() {
    if (baseObserversAttached || isDestroyed) {
      ensureBodyObservers();
      return;
    }
    baseObserversAttached = true;
    const html = G.document.documentElement;

    if (typeof G.MutationObserver === 'function') {
      styleObserver = new G.MutationObserver((muts) => {
        let needsHost = false;
        let needsHole = false;
        for (let i = 0; i < muts.length; i++) {
          const attr = muts[i].attributeName;
          if (attr === 'data-has-browser-hole' || attr === 'data-has-drawer-browser-hole') needsHole = true;
          else needsHost = true;
        }
        const flags = (needsHost ? DIRTY_HOST | DIRTY_HOLE : 0) | (needsHole ? DIRTY_HOLE : 0);
        if (flags) scheduleSync(flags);
      });
      if (html) {
        styleObserver.observe(html, { attributes: true, attributeFilter: ['class', 'data-theme'] });
      }
    }

    if (typeof G.ResizeObserver === 'function') {
      holeResizeObserver = new G.ResizeObserver(onHoleResize);
      if (html) {
        observedHoleTargets.add(html);
        holeResizeObserver.observe(html);
      }
    }

    if (G.matchMedia) {
      mediaQueryList = G.matchMedia('(prefers-color-scheme: light)');
      if (mediaQueryList.addEventListener) {
        mediaQueryList.addEventListener('change', onColorSchemeChange);
      }
    }

    G.addEventListener('resize', onWindowResize);
    G.addEventListener('keydown', onKeyDown);
    G.addEventListener('pointerdown', onGlobalPointerDown);
    G.addEventListener('pointerdown', onAuxCapturePointerDown, true);
    G.addEventListener('pointerup', onAuxSashPointerUp, true);
    G.addEventListener('pointercancel', onAuxSashPointerUp, true);
    G.addEventListener('click', onAuxCaptureClick, true);
    G.addEventListener('focus', syncVideoPlayback);
    G.addEventListener('blur', syncVideoPlayback);
    G.document.addEventListener('visibilitychange', onVisibilityChange);
    syncPointerMoveListener();
    ensureBodyObservers();
  }

  function isShellHydrated() {
    if (!G.document.body) return false;
    const hasFooter = Boolean(findComposerFooter());
    const hasConvOrHome = Boolean(
      G.document.querySelector('[data-testid="conversation-view"], [data-testid="home-greeting"]')
    );
    const hasSidebar = Boolean(G.document.querySelector('[data-testid="sidebar-split"], aside'));
    const meterOk =
      state.config?.composer?.showContextMeter === false ||
      Boolean(G.document.getElementById(CONTEXT_METER_ID));
    const panelOk = Boolean(G.document.getElementById(PANEL_HOST_ID));
    return hasFooter && hasConvOrHome && hasSidebar && meterOk && panelOk;
  }

  function scheduleHydrationStabilization() {
    if (hydrationScheduled || isDestroyed) return;
    hydrationScheduled = true;
    if (isShellHydrated()) return;
    const checkpoints = [150, 450, 950, 1650, 2500];
    for (const delayMs of checkpoints) {
      setManagedTimeout(() => {
        if (isDestroyed || G.document.hidden || !state.config || !G.document.body) return;
        if (state.config?.wallpaper?.enabled && getActiveWallpaper() && !G.document.getElementById(WALLPAPER_ID)) {
          renderWallpaperLayer();
        }
        if (!G.document.getElementById(PANEL_HOST_ID)) {
          ensureQuickPanel();
        }
        if (isShellHydrated()) return;
        scheduleSync(DIRTY_HOST | DIRTY_HOLE | DIRTY_COMPOSER | DIRTY_TELEMETRY, { immediate: true });
      }, delayMs);
    }
  }

  function onGlobalPointerMove(ev) {
    if (activeSpriteControllers.size === 0 || state.config?.wallpaper?.parallax === false) return;
    const vw = Math.max(1, G.innerWidth || G.document.documentElement?.clientWidth || 1);
    const vh = Math.max(1, G.innerHeight || G.document.documentElement?.clientHeight || 1);
    const nx = Math.max(0, Math.min(1, (ev.clientX || 0) / vw));
    const ny = Math.max(0, Math.min(1, (ev.clientY || 0) / vh));
    for (const ctrl of activeSpriteControllers) {
      if (typeof ctrl.setMouse === 'function') ctrl.setMouse(nx, ny);
    }
  }

  function mountBodySystems() {
    if (isDestroyed || !G.document.body) return;
    ensureThemeStyle(state.compiledCss || '');
    removeStaleSpeedNodes();
    syncHostAttributes(true);
    renderWallpaperLayer();
    syncComposerEnhancements();
    ensureQuickPanel();
    ensureBodyObservers();
    scheduleHydrationStabilization();
    syncAudioSyncStream();
  }

  function applyUpdate(payload) {
    if (isDestroyed || !payload || typeof payload !== 'object') return;
    if (payload.config) state.config = payload.config;
    if (typeof payload.compiledCss === 'string') state.compiledCss = payload.compiledCss;
    if (Array.isArray(payload.vault)) state.vault = payload.vault;
    if (payload.desktopWallpaper && typeof payload.desktopWallpaper === 'object') {
      state.desktopWallpaper = payload.desktopWallpaper;
    }
    if (payload.updateStatus && typeof payload.updateStatus === 'object') {
      state.updateStatus = payload.updateStatus;
      syncUpdateActionStateFromStatus(payload.updateStatus);
    }
    if (payload.studioUrl) state.studioUrl = payload.studioUrl;
    if (typeof payload.mediaBlobUrl === 'string') state.mediaBlobUrl = payload.mediaBlobUrl;

    try {
      if (G.__AG_ATELIER_HOST_I18N__ && typeof G.__AG_ATELIER_HOST_I18N__.setLanguage === 'function') {
        G.__AG_ATELIER_HOST_I18N__.setLanguage(
          state.config?.ui?.language || 'en',
          state.config?.ui?.translateHostUi !== false
        );
      }
    } catch {
      // Non-fatal host UI translation sync error
    }

    ensureThemeStyle(state.compiledCss || '');
    saveBootCache();
    syncHostAttributes(true);
    ensureObservers();
    ensureEventStream(state.studioUrl);
    whenBodyReady(mountBodySystems);
  }

  function destroy() {
    isDestroyed = true;
    baseObserversAttached = false;
    bodyObserversAttached = false;
    hydrationScheduled = false;
    lastAppliedCss = '';
    lastBootCacheSig = '';
    lastFramingSig = '';
    lastFramingMediaNode = null;
    state.wallpaperRevealed = false;
    if (bodyReadyObserver) {
      bodyReadyObserver.disconnect();
      bodyReadyObserver = null;
    }
    if (bodyReadyDclAttached) {
      G.document.removeEventListener('DOMContentLoaded', flushBodyReady);
      bodyReadyDclAttached = false;
    }
    bodyReadyQueue.clear();
    if (styleObserver) {
      styleObserver.disconnect();
      styleObserver = null;
    }
    if (domObserver) {
      domObserver.disconnect();
      domObserver = null;
    }
    if (triggerObserver) {
      triggerObserver.disconnect();
      triggerObserver = null;
    }
    if (holeResizeObserver) {
      holeResizeObserver.disconnect();
      holeResizeObserver = null;
    }
    observedHoleTargets.clear();
    lastHasHole = false;
    holeTrackUntil = 0;
    holeStableFrames = 0;
    lastClipPath = '';
    lastWpTopPx = null;
    clearAuxPanelAnim(false);
    onAuxSashPointerUp();
    lastDockedState = null;
    lastCtxMeterSig = '';
    lastHomeStatsSig = '';
    pendingDirtyFlags = 0;
    deferredWhileHidden = 0;
    composerFlushDue = false;
    if (syncRafId || syncRafPending) {
      rafCancel(syncRafId);
      syncRafId = 0;
      syncRafPending = false;
    }
    if (syncDebounceTimer) {
      clearTimeout(syncDebounceTimer);
      syncDebounceTimer = null;
    }
    if (telemetryTimer) {
      clearTimeout(telemetryTimer);
      telemetryTimer = null;
    }
    clearManagedTimer(wpRevealFallbackTimer);
    wpRevealFallbackTimer = null;
    clearManagedTimer(streamIdleTimer);
    streamIdleTimer = null;
    clearManagedTimer(sliderCommitTimer);
    sliderCommitTimer = null;
    clearManagedTimer(studioToastTimer);
    studioToastTimer = null;
    clearManagedTimer(updateErrorTimer);
    updateErrorTimer = null;
    isDraggingQuickSlider = false;
    studioLaunchState = 'idle';
    updateActionState = 'idle';
    for (const id of Array.from(managedTimers)) {
      clearTimeout(id);
    }
    managedTimers.clear();
    if (mediaQueryList && mediaQueryList.removeEventListener) {
      mediaQueryList.removeEventListener('change', onColorSchemeChange);
      mediaQueryList = null;
    }
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
    currentEventUrl = '';
    closeAudioSyncStream(false);
    disposeAudioOverlay();
    activeWebIframe = null;
    activeSceneLiveCtrl = null;
    lastAudioFrame = null;
    try {
      if (G.__AG_ATELIER_HOST_I18N__ && typeof G.__AG_ATELIER_HOST_I18N__.destroy === 'function') {
        G.__AG_ATELIER_HOST_I18N__.destroy();
      }
    } catch {
      // Ignore host UI i18n teardown errors
    }
    try {
      if (G.__AG_ATELIER_HOME_STATS__ && typeof G.__AG_ATELIER_HOME_STATS__.destroy === 'function') {
        G.__AG_ATELIER_HOME_STATS__.destroy();
      }
    } catch {
      // Ignore home stats widget teardown errors
    }
    G.removeEventListener('resize', onWindowResize);
    G.removeEventListener('keydown', onKeyDown);
    G.removeEventListener('pointerdown', onGlobalPointerDown);
    G.removeEventListener('pointerdown', onAuxCapturePointerDown, true);
    G.removeEventListener('pointerup', onAuxSashPointerUp, true);
    G.removeEventListener('pointercancel', onAuxSashPointerUp, true);
    G.removeEventListener('click', onAuxCaptureClick, true);
    if (pointerMoveAttached) {
      G.removeEventListener('pointermove', onGlobalPointerMove);
      pointerMoveAttached = false;
    }
    G.removeEventListener('focus', syncVideoPlayback);
    G.removeEventListener('blur', syncVideoPlayback);
    G.document.removeEventListener('visibilitychange', onVisibilityChange);

    for (const url of state.objectUrls) {
      try {
        G.URL.revokeObjectURL(url);
      } catch {
        // Ignore
      }
    }
    state.objectUrls = [];
    state.mediaBlobs.clear();
    state.pendingBlobs.clear();
    state.httpMediaFailed.clear();
    discoveredEffortLevels.clear();
    discoveredOrchModels = null;
    activeProbePromise = null;
    selectionInFlight = false;

    for (const ctrl of Array.from(activeSpriteControllers)) {
      ctrl.dispose();
    }
    activeSpriteControllers.clear();

    restoreAnimatedAppLogo();
    restoreAnimatedTurbo();
    restoreComposerScrimCleanup();
    removeModelLogos();
    clearMaxEffortHighlight(G.document);
    for (const node of G.document.querySelectorAll('.ag-atelier-inline-drawer, .ag-atelier-orch-chev')) {
      node.remove();
    }
    for (const node of G.document.querySelectorAll(
      '[data-ag-atelier-effort-row], [data-ag-atelier-model-base], [data-ag-atelier-drawer-open], [data-ag-atelier-stealth-submenu], [data-ag-atelier-stealth-usage], [data-ag-atelier-model-menu], [data-ag-atelier-hidden-usage-row], [data-ag-atelier-usage-footer], [data-ag-atelier-aux-anim], [data-ag-atelier-sash-drag]'
    )) {
      node.removeAttribute('data-ag-atelier-effort-row');
      node.removeAttribute('data-ag-atelier-model-base');
      node.removeAttribute('data-ag-atelier-drawer-open');
      node.removeAttribute('data-ag-atelier-stealth-submenu');
      node.removeAttribute('data-ag-atelier-stealth-usage');
      node.removeAttribute('data-ag-atelier-model-menu');
      node.removeAttribute('data-ag-atelier-hidden-usage-row');
      node.removeAttribute('data-ag-atelier-usage-footer');
      node.removeAttribute('data-ag-atelier-aux-anim');
      node.removeAttribute('data-ag-atelier-sash-drag');
    }
    const wpNode = G.document.getElementById(WALLPAPER_ID);
    if (wpNode) disposeWallpaperNodes(Array.from(wpNode.children));
    for (const id of [
      STYLE_ID,
      WALLPAPER_ID,
      PANEL_HOST_ID,
      TELEMETRY_WRAP_ID,
      BELOW_COMPOSER_BAR_ID,
      SPEED_BADGE_ID,
      CONTEXT_METER_ID,
      CONTEXT_POPOVER_ID,
      MODEL_QUOTA_BAR_ID,
    ]) {
      const node = G.document.getElementById(id);
      if (node) node.remove();
    }

    const html = G.document.documentElement;
    if (html) {
      html.removeAttribute('data-ag-atelier');
      html.removeAttribute('data-ag-atelier-host-theme');
      html.removeAttribute('data-ag-atelier-wallpaper');
      html.removeAttribute('data-ag-atelier-browser-hole');
      html.removeAttribute('data-ag-atelier-hole-clipped');
      html.removeAttribute('data-ag-atelier-hidden');
      html.style.removeProperty('--atelier-wp-top');
      if (html.dataset && 'agAtelierHidden' in html.dataset) delete html.dataset.agAtelierHidden;
      html.style.removeProperty('--atelier-boot-bg');
    }

    delete G.__AG_ATELIER__;
  }

  function getSceneStats() {
    for (const ctrl of activeSpriteControllers) {
      if (typeof ctrl.getStats === 'function') {
        const stats = ctrl.getStats();
        if (stats) return stats;
      }
    }
    return null;
  }

  G.__AG_ATELIER__ = {
    version: '1.0.0',
    applyUpdate,
    destroy,
    hasMediaBlob,
    beginMediaBlob,
    appendMediaBlobChunk,
    finishMediaBlob,
    getSceneStats,
    shouldStreamAudio,
  };

  // Synchronous Frame-0 hydration from localStorage boot cache (zero unstyled flash before first applyUpdate)
  hydrateFromBootCache();
})(typeof window !== 'undefined' ? window : globalThis);
