// LISA Core instant commands: common requests are understood locally (no AI round-trip), so the
// reply starts in well under a second. Anything not matched here goes to the model as before.

const KNOWN_SITES = /^(youtube|google|gmail|github|instagram|يوتيوب|جوجل|قوقل|جيميل|انستغرام|انستقرام)$/i;

function decision(spoken, actions = [], extra = {}) {
  return {
    spoken_reply: spoken,
    pc_actions: actions,
    needs_teams: false,
    delegate_team: '',
    delegate_task: '',
    requires_pc_control: false,
    end_session: false,
    quick: true,
    ...extra,
  };
}

function clean(text) {
  return String(text || '')
    .replace(/^[\s,.!?]*(hey|okay|ok|hi|yo)?[\s,]*(lisa|liza|leesa|ليزا)[\s,.!?:]*/i, '')
    .replace(/\b(please|for me|now)\b/gi, '')
    .replace(/[.!?]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchQuickIntent(rawText, { resolveAppTarget } = {}) {
  const t = clean(rawText);
  if (!t) return null;
  const l = t.toLowerCase();
  let m;

  // Goodbye / stop listening
  if (/^(stop|stop listening|goodbye|bye|that'?s all|thanks,? that'?s all|توقف|خلاص|مع السلامة|شكرا خلاص)$/i.test(l))
    return decision('Very well. I will be here when you need me.', [], { end_session: true });

  // Theme switching
  if ((m = l.match(/^(?:switch|change|set|use)\s+(?:the\s+)?(?:theme|colou?rs?|look)\s+(?:to\s+)?(.+)$|^(.+?)\s+(?:theme|mode)$/i))) {
    const name = (m[1] || m[2] || '').replace(/\s+/g, '').toLowerCase();
    const known = { raven: 'crimson', red: 'crimson', crimson: 'crimson', blue: 'cobalt', cobalt: 'cobalt', emerald: 'emerald', green: 'emerald',
      amethyst: 'amethyst', purple: 'amethyst', violet: 'amethyst', solar: 'solar', amber: 'solar', gold: 'solar', arctic: 'arctic', ice: 'arctic',
      toxic: 'toxic', lime: 'toxic', rosegold: 'rosegold', pink: 'rosegold', cyberpunk: 'cyberpunk', monochrome: 'monochrome', silver: 'monochrome',
      obsidian: 'obsidian', espresso: 'espresso', nordic: 'nordic', sage: 'sage', light: 'porcelain', porcelain: 'porcelain', white: 'porcelain' };
    if (known[name]) return decision(`Switching to the ${m[1] || m[2]} theme.`, [{ type: 'theme', name: known[name] }]);
  }

  // Undo the last file change LISA made
  if (/^(undo|undo (that|it|the last (change|action))|revert (that|it)|تراجع|رجعها|الغي اخر شي)$/i.test(l))
    return decision('Reverted the last change.', [{ type: 'undo' }]);

  // Time / date
  if (/^(what('?s| is) the time|what time is it|time|الساعة كم|كم الساعة|شنو الوقت)$/i.test(l)) {
    const now = new Date();
    return decision(`It is ${now.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit' })}.`);
  }
  if (/^(what('?s| is) (the )?(date|day)( today)?|what day is it|today'?s date|شنو التاريخ|اليوم شنو)$/i.test(l)) {
    const now = new Date();
    return decision(`Today is ${now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`);
  }

  // Camera / gesture control
  if (/^(open|start|turn on|enable|activate|شغل|افتح)\s+(the\s+)?(camera|vision|الكاميرا|الكامرة)$/i.test(l))
    return decision('Camera online. I can see your hands.', [{ type: 'camera', mode: 'on' }]);
  if (/^(close|stop|turn off|disable|deactivate|طفي|اغلق|سد)\s+(the\s+)?(camera|vision|الكاميرا|الكامرة)$/i.test(l))
    return decision('Camera offline.', [{ type: 'camera', mode: 'off' }]);
  if (/^(start|enable|turn on|activate|شغل)\s+(gesture|hand|air)\s*(control|mouse|mode)?$|^(gesture|air) (control|mouse) on$/i.test(l))
    return decision('Gesture control is on. Your hand is the mouse.', [{ type: 'gesture_control', mode: 'on' }]);
  if (/^(stop|disable|turn off|deactivate|طفي)\s+(gesture|hand|air)\s*(control|mouse|mode)?$|^(gesture|air) (control|mouse) off$/i.test(l))
    return decision('Gesture control released.', [{ type: 'gesture_control', mode: 'off' }]);

  // Screenshot / status
  if (/^(take a |grab a )?(screenshot|screen shot|screen capture|capture (the )?screen|صور الشاشة|سكرين شوت)$/i.test(l))
    return decision('Screen captured.', [{ type: 'screen_capture' }]);
  if (/^(system status|status report|how('?s| is) (my|the) (pc|computer|system)( doing)?|pc status|حالة الحاسبة|شلون الحاسبة)$/i.test(l))
    return decision('Running diagnostics now.', [{ type: 'system_status' }]);

  // Volume
  if (/^(volume up|turn (it|the volume) up|louder|ارفع الصوت|علي الصوت)$/i.test(l)) return decision('Volume up.', [{ type: 'volume', mode: 'up' }]);
  if (/^(volume down|turn (it|the volume) down|quieter|softer|نزل الصوت|وطي الصوت)$/i.test(l)) return decision('Volume down.', [{ type: 'volume', mode: 'down' }]);
  if (/^(mute|mute (the )?(sound|volume|audio)|اكتم الصوت|كتم)$/i.test(l)) return decision('Muted.', [{ type: 'volume', mode: 'mute' }]);
  if (/^(unmute|unmute (the )?(sound|volume|audio)|رجع الصوت)$/i.test(l)) return decision('Sound restored.', [{ type: 'volume', mode: 'unmute' }]);
  if ((m = l.match(/^(set )?(the )?volume (to )?(\d{1,3})( percent| %|%)?$/i)))
    return decision(`Volume set to ${Math.min(100, +m[4])} percent.`, [{ type: 'volume', mode: 'set', level: Math.min(100, +m[4]) }]);

  // Web search / YouTube
  if ((m = t.match(/^(?:play|search youtube for|youtube|شغل|ابحث في يوتيوب عن)\s+(.+?)(?:\s+on youtube|\s+في يوتيوب)?$/i)) && /youtube|يوتيوب|^play /i.test(t))
    return decision(`Opening YouTube for ${m[1]}.`, [{ type: 'open_url', url: 'youtube', query: m[1] }]);
  if ((m = t.match(/^(?:search(?: the web| google)? for|google|look up|ابحث عن|دور على)\s+(.+)$/i)))
    return decision(`Searching for ${m[1]}.`, [{ type: 'open_url', url: 'google', query: m[1] }]);

  // Windows
  if ((m = t.match(/^(minimi[sz]e|maximi[sz]e|focus|switch to)\s+(.+)$/i))) {
    const op = /^min/i.test(m[1]) ? 'minimize' : /^max/i.test(m[1]) ? 'maximize' : 'focus';
    return decision(`${op === 'focus' ? 'Switching to' : op === 'minimize' ? 'Minimising' : 'Maximising'} ${m[2]}.`, [{ type: 'window_op', op, titleContains: m[2] }]);
  }
  if ((m = t.match(/^close\s+(?!the camera|camera)(.+)$/i)))
    return decision(`Closing ${m[1]}.`, [{ type: 'window_op', op: 'close', titleContains: m[1] }]);

  // Open app or site (only when we actually know the target, otherwise let the model decide)
  if ((m = t.match(/^(?:open|launch|start|run|افتح|شغل)\s+(.+)$/i))) {
    const what = m[1].replace(/^(the|my)\s+/i, '').trim();
    if (KNOWN_SITES.test(what)) return decision(`Opening ${what}.`, [{ type: 'open_url', url: what.toLowerCase() }]);
    if (/^https?:\/\/|\.(com|org|net|io|dev|ai)(\/|$)/i.test(what)) return decision(`Opening ${what}.`, [{ type: 'open_url', url: what }]);
    if (typeof resolveAppTarget === 'function') {
      const r = resolveAppTarget(what);
      if (r && r.label && r.label.toLowerCase() !== what.toLowerCase()) return decision(`Opening ${r.label}.`, [{ type: 'open_app', app: what }]);
      if (r && r.target && r.target !== what) return decision(`Opening ${r.label || what}.`, [{ type: 'open_app', app: what }]);
    }
  }
  return null;
}
