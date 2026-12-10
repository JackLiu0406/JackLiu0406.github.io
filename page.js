// Light or dark: follows the browser until the button at the top is used.
{
  const root = document.documentElement, dark = matchMedia('(prefers-color-scheme: dark)'), btn = document.getElementById('theme');
  const isDark = () => root.dataset.theme ? root.dataset.theme === 'dark' : dark.matches;
  const update = () => {
    btn.setAttribute('aria-label', isDark() ? 'Switch to light mode' : 'Switch to dark mode'); btn.title = btn.getAttribute('aria-label');
    document.querySelectorAll('meta[name=theme-color]').forEach(m => { m.content = isDark() ? '#0f1013' : '#ffffff'; });
    document.dispatchEvent(new Event('lookchange'));   // the robot redraws in the new colours
  };
  btn.addEventListener('click', () => {
    const want = isDark() ? 'light' : 'dark', same = (want === 'dark') === dark.matches;
    if (same) delete root.dataset.theme; else root.dataset.theme = want;   // back to the browser's own setting: follow it again
    try { if (same) localStorage.removeItem('theme'); else localStorage.setItem('theme', want); } catch {}
    update();
  });
  dark.addEventListener('change', update);
  update();
}

// Token bonfire: draws usage.json, which usage.py makes from the AI logs on my laptop.
{
  const $ = id => document.getElementById(id);
  const big = n => n >= 1e9 ? (n / 1e9).toFixed(n < 1e10 ? 1 : 0) + ' billion' : n >= 1e6 ? Math.round(n / 1e6) + ' million' : Math.round(n / 1e3) + ' thousand';
  const date = s => new Date(s + 'T12:00'), key = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const nice = (s, o = { month: 'short', day: 'numeric' }) => date(s).toLocaleDateString('en-CA', o);
  fetch('usage.json').then(r => r.json()).then(({ updated, days }) => {
    const by = new Map(days.map(r => [r[0], { claude: r[1], codex: r[4], all: r[1] + r[4] }]));
    const sum = i => days.reduce((a, r) => a + r[i], 0), all = sum(1) + sum(4), wrote = sum(2) + sum(5), reread = sum(3) + sum(6);
    $('total').textContent = `${big(all)} tokens burned`;
    $('wiki').textContent = Math.round(all * .75 / 5e9);        // about .75 words a token; English Wikipedia is about 5 billion words
    $('reread').textContent = Math.round(reread / all * 100) + '%';
    const top = days.reduce((m, r) => r[1] + r[4] > m[1] + m[4] ? r : m);
    $('blaze').textContent = `${big(top[1] + top[4])} on ${nice(top[0])}`;
    let run = 0, best = 0, prev = null;
    for (const r of days) { run = prev && Math.round((date(r[0]) - prev) / 864e5) === 1 ? run + 1 : 1; best = Math.max(best, run); prev = date(r[0]); }
    $('streak').textContent = `${best} days`;
    $('wrote').textContent = `${big(wrote)} tokens`;
    $('updated').textContent = nice(updated, { month: 'long', day: 'numeric', year: 'numeric' });

    // Weeks run left to right, Sunday at the top: from August 2026, up to a year back.
    const end = date(updated), d = new Date(Math.max(date('2026-08-02'), new Date(end.getFullYear(), end.getMonth(), end.getDate() - 364, 12)));
    d.setDate(d.getDate() - d.getDay());
    const heat = $('heat'), cells = []; let col = 0, month = -1, lastLabel = -9;
    for (; d <= end; d.setDate(d.getDate() + 1)) {
      if (!d.getDay()) {
        col++;
        if (d.getMonth() !== month) {
          month = d.getMonth();
          if (col - lastLabel > 2) { const s = document.createElement('span'); s.textContent = d.toLocaleDateString('en-CA', { month: 'short' }).replace('.', ''); s.style.gridColumn = col; heat.append(s); lastLabel = col; }
        }
      }
      const c = document.createElement('i'), k = key(d), u = by.get(k) || { claude: 0, codex: 0, all: 0 };
      c.style.gridArea = `${d.getDay() + 2} / ${col}`; c.dataset.d = k;
      c.className = 'l' + [1, 1e8, 5e8, 1.5e9, 3e9].filter(v => u.all >= v).length;
      heat.append(c); cells.push(c);
    }
    heat.style.setProperty('--weeks', col);
    heat.setAttribute('aria-label', `Tokens used per day since August 2026. Biggest day: ${$('blaze').textContent}.`);
    let on = null;
    const show = e => {
      const c = e.target.closest('i'); if (!c || c === on) return;
      on?.classList.remove('on'); (on = c).classList.add('on');
      const u = by.get(c.dataset.d), name = nice(c.dataset.d, { weekday: 'long', month: 'long', day: 'numeric' });
      $('day').textContent = !u ? `${name}: no fire. I must have been asleep.` : `${name}: ${big(u.all)}` + (u.claude && u.codex ? ` (Claude ${big(u.claude)}, Codex ${big(u.codex)})` : u.claude ? ', all Claude' : ', all Codex');
    };
    heat.addEventListener('pointerover', show); heat.addEventListener('click', show);
  }).catch(() => { $('heat').hidden = true; });
}
