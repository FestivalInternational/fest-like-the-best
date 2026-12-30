// Fest Like The Best — interface languages.
//
// Order in the language menu: French first, then English (the default), Spanish, Vietnamese, Portuguese, German, Haitian Creole.
// English lives inline below (zero extra fetch for English patrons); other languages lazy-load from i18n/<lang>.json
// (preloaded in <head> by embed.js). To add a language: add it to LANGS, embed.js NON_EN_LANGS, embed/squarespace-code-block.html,
// and create i18n/<lang>.json; any missing key falls back to English.
// Translations are a first draft — have a native speaker review them before launch.
//
// Usage in pages:
//   I18N.t('key', {var: value})       text with {placeholders}
//   I18N.tn('key', n, {...})          picks key_one / key_other by the language's plural rules ({n} is filled in)
//   I18N.time(minutes, compact)       clock time in the language's style (7:45 PM · 19 h 45 · 19:45)
//   I18N.weekday(date) / weekdayShort(date) / monthDay(date)   from 'YYYY-MM-DD'
//   I18N.dur(minutes)                 1h 15m · 1 h 15 · 1 giờ 15 phút
// Static HTML: data-i18n (text), data-i18n-html, data-i18n-ph (placeholder), data-i18n-aria, data-i18n-title.
(function () {
  var LANGS = [
    { code: 'fr', name: 'Français',       locale: 'fr-CA' },
    { code: 'en', name: 'English',        locale: 'en-US' },
    { code: 'es', name: 'Español',        locale: 'es-US' },
    { code: 'vi', name: 'Tiếng Việt',     locale: 'vi-VN' },
    { code: 'pt', name: 'Português',      locale: 'pt-BR' },
    { code: 'de', name: 'Deutsch',        locale: 'de-DE' },
    { code: 'ht', name: 'Kreyòl Ayisyen', locale: 'ht-HT' }
  ];
  var DEFAULT = 'en';
  var PRODUCT = 'Fest Like The Best';

  var D = {};

  D.en = {
    lang_label: 'Language',
    disp_btn: 'Display',
    disp_title: 'Display options',
    disp_cb: 'Colorblind-friendly colors',
    disp_cb_sub: 'High-contrast stage colors & stage codes',
    disp_text: 'Larger text',
    disp_text_sub: 'Bigger labels across schedule & plan',
    nav_lineup: 'Lineup', nav_myday: 'My day', nav_map: 'Stage map',
    dur_hm: '{h}h {m}m', dur_h: '{h}h', dur_m: '{m} min', min: '{n} min',
    sets_one: '{n} set', sets_other: '{n} sets',
    overlapping_one: '{n} overlapping', overlapping_other: '{n} overlapping',
    no_overlaps: 'no overlaps',
    overlay_note: 'The illustrated map is approximate and not to scale.',
    overlay_loading: 'Loading site map…',
    overlay_server: 'The overlay needs the local server: run python serve.py',
    overlay_fail: 'Could not load the site map: {err}',
    err_load: 'The festival schedule couldn’t be loaded. Check your connection, then reload the page.',
    overlay_unavailable: 'Overlay unavailable.',
    map_style: 'Map style',
    map_style_festival: 'Festival map', map_style_streets: 'Street map', map_style_both: 'Street map + festival map',
    layer_streets: 'Streets', layer_zones: 'Areas', layer_features: 'Icons & vendors',
    layer_labels: 'Labels', layer_legend: 'Legend', layer_logo: 'Logo',

    lu_doc_title: 'Lineup',
    lu_title: 'Lineup 2026',
    lu_sub: 'Pick the sets you want to see',
    lu_days_aria: 'Festival days',
    lu_search_ph: 'Search all days: artists, stages…',
    lu_search_aria: 'Search',
    lu_search_open: 'Search lineup',
    lu_search_clear: 'Clear search',
    lu_search_count_one: '{n} match across the festival',
    lu_search_count_other: '{n} matches across the festival',
    lu_empty_search_all: 'Nothing matches your search across the festival.',
    lu_view_aria: 'View',
    lu_grid: 'Grid', lu_list: 'List', lu_only: 'Only my picks',
    lu_group_by: 'Group by', lu_by_time: 'Time', lu_by_stage: 'Stage',
    lu_total_one: '<b>{n}</b> set picked across the festival',
    lu_total_other: '<b>{n}</b> sets picked across the festival',
    lu_total_none: 'Tap any set to add it to your plan',
    lu_updated: 'Schedule updated {when}',
    offline_saved: 'No signal: showing the schedule saved on this phone ({when})', offline_saved_nodate: 'No signal: showing the schedule saved on this phone',
    lu_empty_day: 'No performances listed for this day.',
    lu_empty_picks: 'No picks on this day yet.',
    lu_empty_search: 'Nothing matches your search on this day.',
    lu_overlaps: 'Overlaps {acts}',
    lu_also: 'Also: {list}',
    lu_my_day: 'My {weekday}',
    lu_nothing_day: 'Nothing picked for this day yet.',
    lu_tap_build: 'Tap sets to build your day.',
    lu_plan_btn: 'Plan my route →',
    lu_hint_need: 'Pick at least two sets to plan a route.',
    lu_hint_ok: 'Walk times, when to leave, and how to handle overlaps.',
    lu_clear_day: 'Clear this day',
    lu_remove: 'Remove {act}',
    lu_dock_count: '{sets} on {weekday}',
    lu_dock_none: 'No picks on {weekday}',
    lu_dock_add: 'Tap a set to add it',
    lu_dock_review: 'Tap to review your picks',
    lu_dock_overlap_one: '{n} overlapping · tap to review',
    lu_dock_overlap_other: '{n} overlapping · tap to review',
    lu_dock_aria: 'Review my picks for this day',

    dup_title: 'Already in your schedule',
    dup_body: '{act} is already in your plan:',
    dup_this: 'This show: {when}',
    dup_swap: 'Switch to this show',
    dup_keep: 'Keep both',
    dup_cancel: 'Cancel',
    dup_badge: 'In your plan · {when}',

    // "About this artist" sheet (artist.js)
    art_about: 'Bio: {act}',
    art_bio_btn: 'Bio',
    lu_key_bio: 'Photo, bio and links',
    art_close: 'Close',
    art_photo_alt: 'Photo of {name}',
    art_no_bio: 'Bio coming soon.',
    art_bio_en: 'Biography in English',
    art_links: 'Links',
    art_website: 'Website',
    art_instagram: 'Instagram',
    art_facebook: 'Facebook',
    art_video: 'Watch a video',
    art_new_tab: 'opens in a new tab',
    art_also: 'Other shows',
    art_in_plan: 'In your plan',
    art_add: 'Add to my plan',
    art_remove: 'Remove from my plan',
    art_added: 'Added to your plan.',
    art_removed: 'Removed from your plan.',
    art_unavailable: 'Artist details could not be loaded.',
    pr_title: 'Save & print schedule',
    pr_btn: 'Print / Save as PDF',
    pr_open_btn: 'Save / Print',
    pr_myday_btn: 'Print my day',
    pr_view_aria: 'What to include',
    pr_full: 'Full schedule',
    pr_mine: 'My picks',
    pr_days_aria: 'Days to include',
    pr_all_days: 'All days',
    pr_tip: 'Prints in black and white on Letter paper, one day per page. To keep a PDF, choose “Save as PDF” as the printer.',
    pr_fmt_aria: 'Format',
    pr_fmt_card: 'Phone image',
    pr_fmt_onepager: 'One-pager',
    pr_fmt_classic: 'Classic print',
    pr_customize: 'Customize',
    pr_save_img: 'Save / Share image',
    pr_save_gallery: 'Save image',
    pr_share_img: 'Share',
    pr_copy_browser: 'Copy link for Chrome / Safari',
    pr_copy_browser_prompt: 'Copy this link and open it in Chrome or Safari:',
    pr_download_img: 'Download image',
    pr_view_img: 'Full-screen to save',
    pr_img_saved: 'Saved ✓',
    pr_img_hold: 'Tip: you can also press and hold the image to save it to Photos.',
    pr_img_ios_tip: 'Tap “Save / Share image”, then choose “Save Image” to save it to Apple Photos (or press and hold the image).',
    pr_img_android_tip: 'Tap “Save image” to save straight to Downloads / Gallery, or tap “Share” to text it.',
    pr_img_webview_tip: 'In-app browsers block file downloads. Tap “Full-screen to save” for a clean screenshot, or copy the link and open it in Chrome / Safari to save to your Gallery.',
    pr_fs_hint: 'Take a screenshot or press and hold the image · Tap image to hide this bar',
    pr_style_aria: 'Image style',
    pr_style_lock: 'Lock screen',
    pr_style_card: 'Save card',
    pr_theme_aria: 'Color theme',
    pr_theme_dark: 'Dark',
    pr_theme_light: 'Light',
    pr_walk_times: 'Walk times',
    pr_bw: 'Black & white',
    pr_clock_preview: 'Preview phone clock',
    pr_clean_view: 'Clean view',
    pr_clean_exit: 'Show controls',
    pr_iflost_label: 'If lost (optional)',
    pr_iflost_ph: 'e.g. Call/text Sam (337) 555-0199',
    pr_iflost_prefix: 'If found: {text}',
    pr_lock_crowd: 'Too many sets for one lock screen. Pick a single day, or switch to Save card.',
    pr_switch_card: 'Switch to Save card',
    pr_onepager_tip: 'Clean line-item schedule. Prints side-by-side days on Landscape paper, or save as an image.',
    pr_card_tip: 'Made for your phone: works with no signal on the festival grounds and shares cleanly in texts.',
    pr_cont: '{day} (cont.)',
    pr_stages_key: 'Stages',
    pr_leave_short: 'Leave {time} · {n} min → {stage}',
    pr_leave_stay: 'Stay at {stage}',
    pr_leave_overlap: 'Leave {time} · {n} min → {stage} (overlap)',
    pr_shop_short: '{kind} · {booth}',
    pr_mine_named: '{name}’s picks',
    pr_img_alt: 'Schedule image: {title}',
    pr_try_full: 'View the full schedule instead',
    pr_festival: 'Festival International de Louisiane {year}',
    pr_time: 'Time',
    pr_extra: 'Also this day: {list}',
    pr_notes: 'Notes',
    pr_foot_full: 'Tick the box of each set you want to see.',
    pr_foot_change: 'Times can change.',
    pr_foot_walk: 'Leave-by times include arriving {buf} early and walking at festival-crowd pace.',
    pr_page: 'Page {n} of {total}',

    it_doc_title: 'My Day',
    it_title: 'My day plan',
    it_title_day: 'My {weekday}',
    it_edit: '← Edit picks',
    it_days_aria: 'Days with picks',
    it_settings: 'Walking & shopping settings',
    it_buffer: 'Arrive early by',
    it_shop: 'Shopping time',
    it_overlay: 'Site map overlay',
    it_opacity: 'Overlay opacity',
    it_settings_note: 'Walk times allow for festival crowds (about 2 mph). Barriers and closures aren’t included.',
    it_stat_sets: 'Sets', it_stat_music: 'Of music', it_stat_walk: 'Walking · {dist}',
    it_plan_help: 'Help me plan my day',
    it_meta_walk: '{sets} · {music} · {walk} walking ({dist})',
    it_meta_simple: '{sets} · {music}',
    it_missed_one: '{n} set can’t be reached with this plan — try another choice below or drop a pick.',
    it_missed_other: '{n} sets can’t be reached with this plan — try another choice below or drop a pick.',
    it_tight_one: '{n} tight connection — pick how you want to handle it below.',
    it_tight_other: '{n} tight connections — pick how you want to handle each below.',
    it_all_fits: 'Everything fits — you can see every set in full.',
    it_empty: 'You haven’t picked any sets yet.',
    it_empty_link: 'Pick the bands you want to see →',
    share_btn: 'Share', share_title: 'Share my plan', share_close: 'Close', share_link: 'Link to your plan', share_dismiss: 'Dismiss',
    share_intro: 'This link holds all your picks, overlap choices and shopping stops. Email it to yourself as a backup, or send it to friends so they can see your plan. Nothing is stored online: the plan is in the link itself.',
    share_name: 'Your name (optional, shown to friends)', share_name_ph: 'e.g. Sam',
    share_native: 'Share…', share_email: 'Email', share_copy: 'Copy link', share_copied: 'Copied ✓',
    share_subject: 'My Festival International plan', share_subject_by: '{name}’s Festival International plan',
    share_text: 'Here’s my plan for Festival International. Open the link to see it on Fest Like The Best:',
    share_loaded: 'Plan loaded from the link: {sets}. It’s saved on this device.', share_loaded_by: '{name}’s plan is now on this device: {sets}.',
    share_preview: 'You’re looking at a shared plan ({sets}). Your own picks are safe until you choose.',
    share_preview_by: 'You’re looking at {name}’s plan ({sets}). Your own picks are safe until you choose.',
    share_use: 'Use this plan', share_add: 'Add to my picks', share_mine: 'Back to my plan',
    share_saved: 'This is now your plan.', share_added: 'Added to your picks: you now have {sets}.', share_undo: 'Undo',
    share_lost_one: '{n} set in the link is no longer on the schedule (its time may have changed).',
    share_lost_other: '{n} sets in the link are no longer on the schedule (their times may have changed).',
    share_old: 'This link is for the {year} festival, so it doesn’t match the current schedule.',
    share_nothing: 'None of the sets in this link are on the current schedule.',
    it_miss_all: 'You’d miss this set entirely with this plan',
    it_full: 'Full set · {dur}',
    it_catch: 'Catch {a} of {b} · {bits}',
    it_miss_first: 'miss the first {dur}',
    it_miss_last: 'miss the last {dur}',
    it_be_at: 'Be at {stage} by {time}',
    it_stay_at: 'Stay at {stage}',
    it_leave: 'Leave {time}',
    it_walk_arrive: '→ {n} min walk ({ft} ft) → arrive {time}',
    it_late: 'Arrive {dur} after {act} starts',
    it_alt_used: '{label} route ({when})', it_tip: 'Tip: {tip}', pl_alts: 'Other routes', pl_alt_line: '{label} · {when}: about {n} min', route_close: 'close',
    it_free_go: '{dur} free before you need to head over',
    it_free_break: '{dur} break between sets',
    it_free_food: ' — time for food or a drink',
    it_why_overlap: 'These sets overlap.',
    it_why_tight: 'Not enough time to see all of {act} and walk over.',
    it_choose: 'Choose:',
    it_opt_early: 'Catch start of<br>{act}',
    it_opt_split: 'Split<br>the difference',
    it_opt_end: 'Stay to end of<br>{act}',
    it_done: 'Done',
    it_change: 'Change',
    it_details: 'Details',
    it_hide: 'Hide',
    it_map_hide: 'Hide map',
    it_map_show: 'Show map',
    it_plan_go: 'Leave at {time} · {n} min walk to {stage}',
    it_plan_early: 'Leave at {time} to catch the start of {act}',
    it_plan_split: 'Leave at {time}, splitting the difference with {act}',
    it_plan_end: 'Stay to the end, then leave at {time} for {act}',
    shop_title: 'Shopping', shop_pick: 'Shop for',
    shop_kind_merch: 'Festival merch', shop_kind_arts: 'Marché des Arts', shop_kind_monde: 'Marché du Monde',
    shop_tag_merch: 'MERCH', shop_tag_arts: 'ARTS', shop_tag_monde: 'MONDE',
    shop_near: '{kind} near {stage}', shop_the: 'the {name}',
    day_next: 'Next day: {weekday} →', day_prev: '← {weekday}', day_nav_aria: 'Other days', it_pick_day: 'Pick sets for {weekday} →', lu_go_myday: 'See my day plan →',
    shop_intro: 'Plan each one once, on any day of the festival.', shop_count: '{n} of {total} planned', shop_all: 'All planned ✓',
    shop_all_set: 'All set: {n} planned, {s} skipped', shop_badge_today: 'Today, {time}', shop_badge_skipped: 'Skipped', shop_badge_open: 'Not planned yet',
    shop_other_day: 'Planned for {weekday} at {booth}.', shop_go_day: 'Go to {weekday}', shop_today_instead: 'Shop today instead',
    shop_skipped: 'You skipped this one.', shop_find_today: 'Find a time today', shop_no_slot: 'No break left today for this one; try another day.',
    it_to_shop: '→ {n} min walk to {name}', it_shop_here: '{name} is right here',
    it_shop_none: 'No shopping stop planned for today.',
    it_shop_set: 'Shopping stop at {time} at {booth}, {where}.',
    it_merch_title: 'Festival merch',
    it_merch_none: 'No merch stop planned for today.',
    it_merch_find: 'Find a time to shop',
    it_merch_set: 'Merch stop at {time} at {booth}, {where}.',
    it_merch_change: 'Change time',
    it_merch_remove: 'Remove',
    it_merch_best_fit: 'Best time to shop: {time} at {booth}, {where} — fits your break with {n} min to spare.',
    it_merch_best_nofit: 'Best time to shop: {time} at {booth}, {where} (no break today is long enough to shop without missing music).',
    it_merch_add: 'Add to my plan', it_merch_other: 'Other times', it_merch_no: 'No thanks',
    it_booth: 'the {stage} merch booth',
    it_booth_name: '{stage} merch booth',
    it_where_before: 'before {act}', it_where_between: 'between {a} and {b}', it_where_after: 'after {act}',
    it_spare: '{n} min to spare',
    it_to_booth: '→ {n} min walk to the merch booth',
    it_booth_here: 'the merch booth is right here',
    it_shop_line: 'Shop {a}–{b} · {booth}',
    it_walk_to: '→ {n} min walk to {stage}',
    it_stay_to: '→ stay at {stage}',
    it_arrive: ' → arrive {time}',
    it_merch_stop: 'Merch stop',
    it_merch_about: '{booth} · about {n} min',
    it_then: 'Then',
    it_stage_here: 'the stage is right here',

    pl_doc_title: 'Stage Map',
    pl_title_html: 'Stage <span>Map</span>',
    pl_sub: 'Walking time between any two stages. Pick two, or tap pins on the map.',
    pl_from: 'From', pl_to: 'To', pl_swap: 'Swap',
    pl_choose: 'Choose two different locations',
    pl_pick_diff: 'Pick two different locations',
    pl_min_walk: 'min walk',
    pl_meta: '{ft} ft · {n} min at normal pace',
    pl_overlay: 'Festival site map overlay',
    pl_matrix: 'All walk times (min, at festival-crowd pace)',
    pl_foot: 'Routes from OpenStreetMap walking data, built {date}. Street closures and festival barriers are not included.'
  };

  // ---------- current language ----------
  function store(k, v) { FILStore.setRaw(k, v); }   // embed.js: this browser, or the festival page holding the planner
  function recall(k) { return FILStore.raw(k); }
  function known(c) { return LANGS.some(function (l) { return l.code === c; }); }
  var fromUrl = new URLSearchParams(location.search).get('lang');
  var lang = known(fromUrl) ? fromUrl : (known(recall('fil-lang')) ? recall('fil-lang') : DEFAULT);
  if (known(fromUrl)) store('fil-lang', fromUrl);
  var L = LANGS.filter(function (l) { return l.code === lang; })[0];
  document.documentElement.lang = lang;

  var plural = new Intl.PluralRules(L.locale);
  function t(key, vars) {
    var dict = D[lang];
    var s = dict && Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : undefined;
    if (s == null) s = D.en[key];
    if (s == null) return key;
    return s.replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] != null ? vars[k] : m; });
  }
  function tn(key, n, vars) {
    var v = { n: n }; for (var k in vars) v[k] = vars[k];
    return t(key + (plural.select(n) === 'one' ? '_one' : '_other'), v);
  }

  // ---------- dates & times ----------
  var timeFmt = new Intl.DateTimeFormat(L.locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
  var hourFmt = new Intl.DateTimeFormat(L.locale, { hour: 'numeric', timeZone: 'UTC' });
  var wdLong = new Intl.DateTimeFormat(L.locale, { weekday: 'long', timeZone: 'UTC' });
  var wdShort = new Intl.DateTimeFormat(L.locale, { weekday: 'short', timeZone: 'UTC' });
  var mdFmt = new Intl.DateTimeFormat(L.locale, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  function asDate(date) { return new Date(date + 'T12:00:00Z'); }
  // minutes since midnight -> clock time; compact drops ":00" on the hour (7 PM, 19 h)
  function time(min, compact) {
    min = Math.round(min);
    var d = new Date(Date.UTC(2026, 0, 1, Math.floor(min / 60) % 24, ((min % 60) + 60) % 60));
    return (compact && min % 60 === 0 ? hourFmt : timeFmt).format(d);
  }
  function dur(m) {
    m = Math.round(m);
    var h = Math.floor(m / 60), r = m % 60;
    // {m} = minutes, {mm} = two-digit minutes (French writes 5 h 04)
    return h ? (r ? t('dur_hm', { h: h, m: r, mm: (r < 10 ? '0' : '') + r }) : t('dur_h', { h: h })) : t('dur_m', { m: r });
  }

  // ---------- static page text & the language menu ----------
  function applyStatic(root) {
    root = root || document;
    root.querySelectorAll('[data-i18n]').forEach(function (el) { el.textContent = t(el.getAttribute('data-i18n')); });
    root.querySelectorAll('[data-i18n-html]').forEach(function (el) { el.innerHTML = t(el.getAttribute('data-i18n-html')); });
    root.querySelectorAll('[data-i18n-ph]').forEach(function (el) { el.placeholder = t(el.getAttribute('data-i18n-ph')); });
    root.querySelectorAll('[data-i18n-aria]').forEach(function (el) { el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria'))); });
    root.querySelectorAll('[data-i18n-title]').forEach(function (el) { el.title = t(el.getAttribute('data-i18n-title')); });
    var dt = document.querySelector('meta[name="i18n-title"]');
    if (dt) document.title = t(dt.content) + ' · ' + PRODUCT;
  }
  function mountPicker() {
    document.querySelectorAll('.brand-bar').forEach(function (bar) {
      if (bar.querySelector('.lang-pick')) return;
      var wrap = document.createElement('label');
      wrap.className = 'lang-pick';
      wrap.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/></svg>' +
        '<span class="lang-code" aria-hidden="true">' + lang.toUpperCase() + '</span>';
      var sel = document.createElement('select');
      sel.setAttribute('data-i18n-aria', 'lang_label');
      sel.setAttribute('aria-label', t('lang_label'));
      LANGS.forEach(function (l) {
        var o = document.createElement('option');
        o.value = l.code; o.textContent = l.name; o.lang = l.code;
        if (l.code === lang) o.selected = true;
        sel.appendChild(o);
      });
      sel.addEventListener('change', function () {
        store('fil-lang', sel.value);
        var u = new URL(location.href); u.searchParams.delete('lang');
        location.replace(u.toString());
      });
      wrap.appendChild(sel);
      bar.appendChild(wrap);
    });
  }
  function init() { mountPicker(); if (D[lang]) applyStatic(document); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  // ---------- lazy locale loading ----------
  // English is inline above (zero extra fetch). Non-English locales are preloaded in <head> by embed.js
  // (window.__filLocalePreload) or fetched here, then static text is refreshed; fetch errors fall back to English.
  var i18nReady;
  if (lang === DEFAULT) {
    i18nReady = Promise.resolve();
  } else {
    var pre = window.__filLocalePreload;
    window.__filLocalePreload = null;
    var localeUrl = 'i18n/' + lang + '.json';
    var localeReq = (pre && pre.lang === lang && pre.req)
      ? pre.req
      : (typeof fetch === 'function' ? fetch(localeUrl) : Promise.reject(new Error('no fetch')));
    i18nReady = localeReq.then(function (r) {
      if (!r.ok) throw new Error(r.status + ' ' + r.statusText);
      return r.json();
    }).then(function (data) {
      if (data && typeof data === 'object') D[lang] = data;
      if (document.readyState !== 'loading') applyStatic(document);
    }, function () {
      if (document.readyState !== 'loading') applyStatic(document);
    });
  }

  window.I18N = {
    lang: lang, locale: L.locale, langs: LANGS, product: PRODUCT,
    t: t, tn: tn, time: time, dur: dur,
    weekday: function (d) { return wdLong.format(asDate(d)); },
    weekdayShort: function (d) { return wdShort.format(asDate(d)); },
    monthDay: function (d) { return mdFmt.format(asDate(d)); },
    applyStatic: applyStatic,
    ready: i18nReady
  };
  window.FIL = window.FIL || {};
  window.FIL.i18nReady = i18nReady;
})();
