// Fest like the Best — zero-dependency HTML5 Canvas schedule image generator.
//
// Draws crisp high-DPI PNGs directly on a 2D canvas (same pattern as tools/og-image.html,
// no external libraries, works offline, never taints canvas with foreignObject/CORS):
//   - kind: 'wallpaper'  1170 x 2532 (9:19.5) phone lock screen with top clock & bottom icon safe zones
//   - kind: 'card'       1080 x auto tall phone card for Photos / group texts (all days or one day)
//   - kind: 'sheet'      2200 x 1700 (Letter landscape @ 200 DPI) shoulder-to-shoulder one-pager image
//
// Exposes window.FIL.card = { draw(opts), tintForDark(hex), loadSwirl() }.
(function () {
  var BRAND = {
    blue: '#1984c7',
    purple: '#542e91',
    orange: '#f26631',
    navy: '#221f5c',
    navyDeep: '#171442',
    navyMid: '#2a2265',
    ink: '#1c1b22',
    muted: '#5f5b6e',
    bg: '#f6f5f9',
    line: '#e1dee9'
  };

  var F_HEAD = '"Futura PT", "Futura", "Jost", "Century Gothic", system-ui, sans-serif';
  var F_BODY = '"Futura PT", "Futura", "Jost", "Century Gothic", system-ui, sans-serif';
  var F_DISP = '"Ando", "Saira Condensed", "Arial Narrow", system-ui, sans-serif';
  var F_SCR  = '"Thirsty Script", "Yellowtail", cursive';

  // ---------- color contrast helpers ----------
  function hexRgb(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return [84, 46, 145];
    return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
  }
  function rgbHex(c) {
    return '#' + c.map(function (v) {
      v = Math.max(0, Math.min(255, Math.round(v)));
      return (v < 16 ? '0' : '') + v.toString(16);
    }).join('');
  }
  function relLum(c) {
    var l = c.map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2];
  }
  function contrast(c1, c2) {
    var a = relLum(c1), b = relLum(c2);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }
  var DARK_SURFACE = hexRgb('#24205c');
  var darkTintCache = Object.create(null);
  // Lighten a stage colour just enough to pass >= 6.2:1 contrast on dark poster navy.
  function tintForDark(hex) {
    if (darkTintCache[hex]) return darkTintCache[hex];
    var rgb = hexRgb(hex);
    for (var k = 0; k <= 40; k++) {
      var t = k / 40;
      var mixed = rgb.map(function (v) { return v + (255 - v) * t; });
      if (contrast(mixed, DARK_SURFACE) >= 6.2) {
        return (darkTintCache[hex] = rgbHex(mixed));
      }
    }
    return (darkTintCache[hex] = '#ffffff');
  }

  // ---------- drawing primitives ----------
  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function palette(theme) {
    if (theme === 'light') {
      return {
        dark: false,
        bgTop: '#edf4fc',
        bgBot: '#f6f5f9',
        surface: '#ffffff',
        surfaceBorder: '#dfdce8',
        shopBg: '#fff5ef',
        ink: BRAND.ink,
        muted: '#575368',
        subtle: '#706c82',
        dayHeadBg: '#542e91',
        dayHeadInk: '#ffffff',
        hourInk: '#542e91',
        walkInk: '#542e91',
        walkMuted: '#575368',
        warnInk: '#b91c1c',
        rule: '#dcd8e8',
        lostBg: '#ffffff',
        lostBorder: '#542e91',
        lostInk: '#1c1b22',
        footInk: '#575368'
      };
    }
    return {
      dark: true,
      bgTop: BRAND.navyDeep,
      bgMid: BRAND.navy,
      bgBot: '#291c59',
      surface: 'rgba(255, 255, 255, 0.085)',
      surfaceBorder: 'rgba(255, 255, 255, 0.16)',
      shopBg: 'rgba(242, 102, 49, 0.16)',
      ink: '#ffffff',
      muted: '#d5d2ec',
      subtle: '#b5b0d6',
      dayHeadBg: 'rgba(255, 255, 255, 0.14)',
      dayHeadInk: '#ffffff',
      hourInk: '#93d8ff',
      walkInk: '#ffb48e',
      walkMuted: '#e3def7',
      warnInk: '#ff9696',
      rule: 'rgba(255, 255, 255, 0.18)',
      lostBg: 'rgba(255, 255, 255, 0.12)',
      lostBorder: 'rgba(255, 255, 255, 0.38)',
      lostInk: '#ffffff',
      footInk: 'rgba(255, 255, 255, 0.72)'
    };
  }

  // Wrap text to fit maxW, breaking on spaces and after '/'. Truncates with '…' only at maxLines.
  function wrapLines(ctx, text, maxW, maxLines) {
    text = String(text || '').trim();
    if (!text) return [];
    if (ctx.measureText(text).width <= maxW) return [text];
    var tokens = text.replace(/\//g, '/ ').split(/\s+/).filter(Boolean);
    var lines = [], cur = '';
    function pushWord(word) {
      var joiner = cur && cur.charAt(cur.length - 1) !== '/' ? ' ' : '';
      var cand = cur ? cur + joiner + word : word;
      if (ctx.measureText(cand).width <= maxW) { cur = cand; return; }
      if (cur) { lines.push(cur); cur = word; }
      else {
        // Single very long word: slice cleanly
        var s = word;
        while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
        lines.push(s + '…');
        cur = '';
      }
    }
    for (var i = 0; i < tokens.length; i++) {
      pushWord(tokens[i]);
      if (maxLines && lines.length >= maxLines) break;
    }
    if (cur && (!maxLines || lines.length < maxLines)) lines.push(cur);
    if (maxLines && lines.length > maxLines) lines.length = maxLines;
    if (maxLines && lines.length === maxLines) {
      // Ensure last line fits and add ellipsis if we stopped early
      var last = lines[maxLines - 1];
      var joined = lines.join(' ').replace(/\/ /g, '/');
      var orig = text.replace(/\s+/g, ' ');
      if (joined.length < orig.length && last.charAt(last.length - 1) !== '…') {
        while (last.length > 1 && ctx.measureText(last + '…').width > maxW) last = last.slice(0, -1);
        lines[maxLines - 1] = last.trim() + '…';
      }
    }
    return lines;
  }

  // Draw the festival swirl watermark subtly on the background
  var swirlPromise = null;
  function loadSwirl() {
    if (swirlPromise) return swirlPromise;
    swirlPromise = new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { resolve(null); };
      img.src = 'assets/swirl.png';
    });
    return swirlPromise;
  }

  function drawBackground(ctx, w, h, pal, swirl, isWallpaper) {
    var g = ctx.createLinearGradient(0, 0, w * 0.45, h);
    if (pal.dark) {
      g.addColorStop(0, pal.bgTop);
      g.addColorStop(0.45, pal.bgMid);
      g.addColorStop(1, pal.bgBot);
    } else {
      g.addColorStop(0, pal.bgTop);
      g.addColorStop(0.28, pal.bgBot);
      g.addColorStop(1, pal.bgBot);
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // Subtle brand top ribbon
    var bar = ctx.createLinearGradient(0, 0, w, 0);
    bar.addColorStop(0, BRAND.blue);
    bar.addColorStop(0.55, BRAND.purple);
    bar.addColorStop(1, BRAND.orange);
    ctx.fillStyle = bar;
    ctx.fillRect(0, 0, w, isWallpaper ? 12 : 10);

    // Faint swirl watermark (top-right, tinted white on dark / purple on light)
    if (swirl) {
      ctx.save();
      var size = Math.round(w * 0.48);
      var off = document.createElement('canvas');
      off.width = size; off.height = size;
      var ox = off.getContext('2d');
      ox.drawImage(swirl, 0, 0, size, size);
      ox.globalCompositeOperation = 'source-in';
      ox.fillStyle = pal.dark ? '#ffffff' : BRAND.purple;
      ox.fillRect(0, 0, size, size);
      ctx.globalAlpha = pal.dark ? 0.065 : 0.055;
      ctx.drawImage(off, w - size * 0.72, -size * 0.18);
      ctx.restore();
    }
  }

  // ---------- layout engine shared by phone card, lock screen, and landscape sheet ----------
  // Computes all positioned blocks for a list of days inside a column of width colW.
  function measureColumn(ctx, days, colW, spec, multiDay) {
    var blocks = [];
    var y = 0;
    var innerW = colW - spec.stripeW - spec.padX * 2 - 4;

    days.forEach(function (day, di) {
      if (di > 0) y += spec.dayGap;
      if (multiDay || spec.alwaysDayHead) {
        blocks.push({ kind: 'day', y: y, h: spec.dayH, label: day.heading, count: day.countLabel || '' });
        y += spec.dayH + spec.afterDay;
      }
      day.groups.forEach(function (gr, gi) {
        if (gi > 0) y += spec.groupGap;
        if (gr.kind === 'stage') {
          ctx.font = '700 ' + spec.stageHeadSize + 'px ' + F_DISP;
          var shLines = wrapLines(ctx, gr.label.toUpperCase(), colW - spec.padX * 2 - 4, 2);
          var shLH = Math.round(spec.stageHeadSize * 1.12);
          var shH = shLines.length > 1
            ? Math.max(spec.stageHeadH, shLines.length * shLH + Math.max(10, spec.stageHeadH - spec.stageHeadSize))
            : spec.stageHeadH;
          blocks.push({ kind: 'stageHead', y: y, h: shH, lines: shLines, lh: shLH, color: gr.color, ink: gr.ink });
          y += shH + spec.afterGroup;
        } else if (gr.kind === 'hour' && spec.showHourHeads) {
          blocks.push({ kind: 'hourHead', y: y, h: spec.hourHeadH, label: gr.label });
          y += spec.hourHeadH + spec.afterHour;
        }

        gr.items.forEach(function (it, ii) {
          if (ii > 0) y += spec.itemGap;
          if (spec.singleLine) {
            // Ultra-compact single-row card (used for dense lock screens / sheets):
            // [time]  [act]  [stage]  — long stage names wrap cleanly onto a slim sub-line so text is never squished
            ctx.font = '700 ' + spec.timeSize + 'px ' + F_DISP;
            var timeW = Math.max(spec.timeColW, ctx.measureText(it.time).width + 10);
            var stW = 0, stInline = '', stLines = [], stLH = Math.round(spec.stageSize * 1.15);
            if (it.stage) {
              ctx.font = '700 ' + spec.stageSize + 'px ' + F_DISP;
              var stUpper = it.stage.toUpperCase();
              var natW = ctx.measureText(stUpper).width + 10;
              if (colW >= 700 && natW <= innerW * 0.36 && innerW - timeW - natW - 8 >= innerW * 0.34) {
                stW = natW;
                stInline = stUpper;
              } else {
                stLines = wrapLines(ctx, stUpper, innerW, 2);
              }
            }
            var actMax = Math.max(80, innerW - timeW - stW - (stW ? 8 : 0));
            ctx.font = '700 ' + spec.actSize + 'px ' + F_BODY;
            var actLines = wrapLines(ctx, it.act, actMax, spec.maxActLines);
            var h = spec.padY * 2 + Math.max(spec.actLH * actLines.length, spec.timeSize + 2);
            if (stLines.length) h += 3 + stLH * stLines.length;
            var walkLines = [];
            if (it.walkCue) {
              ctx.font = '600 ' + spec.walkSize + 'px ' + F_BODY;
              walkLines = wrapLines(ctx, it.walkCue, innerW, 2);
              h += spec.walkGap + spec.walkLH * walkLines.length;
            }
            blocks.push({
              kind: 'item', singleLine: true, y: y, h: h, item: it,
              timeW: timeW, stW: stW, stageInline: stInline, stageLines: stLines, stageLH: stLH,
              actLines: actLines, walkLines: walkLines
            });
            y += h;
          } else {
            // Standard crisp 2-row card: Row 1 = time (+ stage beside it if it fits, else wrapped cleanly below); Row 2 = act (+ origin); Row 3 = optional walk cue
            ctx.font = '700 ' + spec.timeSize + 'px ' + F_DISP;
            var pillW = ctx.measureText(it.time).width + spec.pillPadX * 2;
            var stageInline = '', stageLines = [], stageLH = Math.round(spec.stageSize * 1.15);
            if (it.stage) {
              ctx.font = '700 ' + spec.stageSize + 'px ' + F_DISP;
              var stageUpper = it.stage.toUpperCase();
              var stRoom = innerW - pillW - spec.metaGapX;
              if (ctx.measureText(stageUpper).width <= stRoom) {
                stageInline = stageUpper;
              } else {
                stageLines = wrapLines(ctx, stageUpper, innerW, 2);
              }
            }
            ctx.font = '700 ' + spec.actSize + 'px ' + F_BODY;
            var actLines = wrapLines(ctx, it.act, innerW, spec.maxActLines);
            var h = spec.padY * 2 + spec.metaH + (stageLines.length ? 4 + stageLH * stageLines.length : 0) + spec.metaGap + spec.actLH * actLines.length;
            var originLines = [];
            if (it.origin && spec.showOrigin) {
              ctx.font = '500 ' + spec.originSize + 'px ' + F_BODY;
              originLines = wrapLines(ctx, it.origin, innerW, 1);
              h += 3 + spec.originLH;
            }
            var walkLines = [];
            if (it.walkCue) {
              ctx.font = '600 ' + spec.walkSize + 'px ' + F_BODY;
              walkLines = wrapLines(ctx, it.walkCue, innerW, 2);
              h += spec.walkGap + spec.walkLH * walkLines.length;
            }
            blocks.push({
              kind: 'item', singleLine: false, y: y, h: h, item: it, pillW: pillW,
              stageInline: stageInline, stageLines: stageLines, stageLH: stageLH,
              actLines: actLines, originLines: originLines, walkLines: walkLines
            });
            y += h;
          }
        });
      });
    });

    return { height: y, blocks: blocks };
  }

  function drawColumnBlocks(ctx, blocks, x0, y0, colW, spec, pal) {
    blocks.forEach(function (b) {
      var y = y0 + b.y;
      if (b.kind === 'day') {
        roundRect(ctx, x0, y, colW, b.h, spec.radius);
        ctx.fillStyle = pal.dayHeadBg;
        ctx.fill();
        ctx.fillStyle = pal.dayHeadInk;
        ctx.font = 'italic 700 ' + spec.daySize + 'px ' + F_HEAD;
        ctx.textBaseline = 'middle';
        var countRoom = b.count ? Math.round(colW * 0.32) : 0;
        ctx.fillText(b.label.toUpperCase(), x0 + spec.padX + 2, y + b.h / 2 + 1, colW - spec.padX * 2 - 4 - countRoom);
        if (b.count) {
          ctx.font = '700 ' + Math.round(spec.daySize * 0.72) + 'px ' + F_DISP;
          ctx.textAlign = 'right';
          ctx.globalAlpha = 0.85;
          ctx.fillText(b.count.toUpperCase(), x0 + colW - spec.padX - 2, y + b.h / 2 + 1, countRoom);
          ctx.globalAlpha = 1;
          ctx.textAlign = 'left';
        }
        ctx.textBaseline = 'alphabetic';
        return;
      }

      if (b.kind === 'stageHead') {
        roundRect(ctx, x0, y, colW, b.h, Math.max(6, spec.radius - 2));
        ctx.fillStyle = pal.dark ? b.color : (b.ink || b.color);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 ' + spec.stageHeadSize + 'px ' + F_DISP;
        ctx.textBaseline = 'middle';
        var shTotal = b.lines.length * b.lh;
        var shY = y + (b.h - shTotal) / 2 + b.lh / 2 + 1;
        b.lines.forEach(function (ln) {
          ctx.fillText(ln, x0 + spec.padX + 2, shY);
          shY += b.lh;
        });
        ctx.textBaseline = 'alphabetic';
        return;
      }

      if (b.kind === 'hourHead') {
        ctx.fillStyle = pal.hourInk;
        ctx.font = '700 ' + spec.hourSize + 'px ' + F_DISP;
        ctx.textBaseline = 'middle';
        ctx.fillText(b.label.toUpperCase(), x0 + 4, y + b.h / 2);
        // Subtle rule to the right of the hour label
        var lw = ctx.measureText(b.label.toUpperCase()).width;
        ctx.strokeStyle = pal.rule;
        ctx.lineWidth = Math.max(1, spec.ruleW || 1.5);
        ctx.beginPath();
        ctx.moveTo(x0 + lw + 14, y + b.h / 2);
        ctx.lineTo(x0 + colW, y + b.h / 2);
        ctx.stroke();
        ctx.textBaseline = 'alphabetic';
        return;
      }

      if (b.kind === 'item') {
        var it = b.item;
        var isShop = it.type === 'shop';
        var accent = isShop ? BRAND.orange : (it.stageColor || BRAND.purple);
        var stageTxt = pal.dark ? tintForDark(accent) : (it.stageInk || BRAND.purple);

        // Card container
        roundRect(ctx, x0, y, colW, b.h, spec.radius);
        ctx.fillStyle = isShop ? pal.shopBg : pal.surface;
        ctx.fill();
        ctx.lineWidth = spec.borderW || 1.5;
        ctx.strokeStyle = isShop ? BRAND.orange : pal.surfaceBorder;
        if (isShop) ctx.setLineDash([8, 6]);
        ctx.stroke();
        if (isShop) ctx.setLineDash([]);

        // Left stage color stripe (clipped inside the rounded rect)
        ctx.save();
        roundRect(ctx, x0, y, colW, b.h, spec.radius);
        ctx.clip();
        ctx.fillStyle = accent;
        ctx.fillRect(x0, y, spec.stripeW, b.h);
        ctx.restore();

        var tx = x0 + spec.stripeW + spec.padX;
        var cy = y + spec.padY;

        if (b.singleLine) {
          // Time on left
          ctx.fillStyle = pal.dark ? '#ffffff' : (it.stageInk || BRAND.purple);
          ctx.font = '700 ' + spec.timeSize + 'px ' + F_DISP;
          ctx.textBaseline = 'top';
          ctx.fillText(it.time, tx, cy + 1);

          // Act name in middle
          ctx.fillStyle = isShop ? (pal.dark ? '#ffb48e' : BRAND.orange) : pal.ink;
          ctx.font = '700 ' + spec.actSize + 'px ' + F_BODY;
          var ay = cy;
          b.actLines.forEach(function (ln) {
            ctx.fillText(ln, tx + b.timeW, ay);
            ay += spec.actLH;
          });

          // Stage label right-aligned when it fits comfortably, otherwise wrapped cleanly below
          if (b.stageInline) {
            ctx.fillStyle = stageTxt;
            ctx.font = '700 ' + spec.stageSize + 'px ' + F_DISP;
            ctx.textAlign = 'right';
            ctx.fillText(b.stageInline, x0 + colW - spec.padX, cy + 2);
            ctx.textAlign = 'left';
          }

          var curY = cy + Math.max(spec.actLH * b.actLines.length, spec.timeSize + 2);
          if (b.stageLines && b.stageLines.length) {
            curY += 3;
            ctx.fillStyle = stageTxt;
            ctx.font = '700 ' + spec.stageSize + 'px ' + F_DISP;
            b.stageLines.forEach(function (ln) {
              ctx.fillText(ln, tx, curY);
              curY += b.stageLH;
            });
          }

          if (b.walkLines.length) {
            var wy = curY + spec.walkGap;
            ctx.fillStyle = it.warn ? pal.warnInk : pal.walkInk;
            ctx.font = '600 ' + spec.walkSize + 'px ' + F_BODY;
            b.walkLines.forEach(function (ln) {
              ctx.fillText(ln, tx, wy);
              wy += spec.walkLH;
            });
          }
          ctx.textBaseline = 'alphabetic';
          return;
        }

        // Standard 2-row card
        ctx.textBaseline = 'middle';
        var metaMid = cy + spec.metaH / 2;
        // Time badge
        ctx.font = '700 ' + spec.timeSize + 'px ' + F_DISP;
        var pillW = b.pillW || (ctx.measureText(it.time).width + spec.pillPadX * 2);
        roundRect(ctx, tx, cy, pillW, spec.metaH, Math.round(spec.metaH * 0.28));
        ctx.fillStyle = isShop ? BRAND.orange : (pal.dark ? accent : (it.stageInk || BRAND.purple));
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillText(it.time, tx + spec.pillPadX, metaMid + 1);

        // Stage name next to time pill (or wrapped cleanly below when long)
        if (b.stageInline) {
          ctx.fillStyle = stageTxt;
          ctx.font = '700 ' + spec.stageSize + 'px ' + F_DISP;
          ctx.fillText(b.stageInline, tx + pillW + spec.metaGapX, metaMid + 1);
        }

        // Wrapped stage name (when too wide beside the time pill) + Act name
        ctx.textBaseline = 'top';
        var ay2 = cy + spec.metaH;
        if (b.stageLines && b.stageLines.length) {
          ay2 += 4;
          ctx.fillStyle = stageTxt;
          ctx.font = '700 ' + spec.stageSize + 'px ' + F_DISP;
          b.stageLines.forEach(function (ln) {
            ctx.fillText(ln, tx, ay2);
            ay2 += b.stageLH;
          });
        }
        ay2 += spec.metaGap;
        ctx.fillStyle = isShop ? (pal.dark ? '#ffb48e' : BRAND.orange) : pal.ink;
        ctx.font = '700 ' + spec.actSize + 'px ' + F_BODY;
        b.actLines.forEach(function (ln) {
          ctx.fillText(ln, tx, ay2);
          ay2 += spec.actLH;
        });

        // Optional origin
        if (b.originLines.length) {
          ay2 += 3;
          ctx.fillStyle = pal.muted;
          ctx.font = '500 ' + spec.originSize + 'px ' + F_BODY;
          b.originLines.forEach(function (ln) {
            ctx.fillText(ln, tx, ay2);
            ay2 += spec.originLH;
          });
        }

        // Optional walk cue
        if (b.walkLines.length) {
          ay2 += spec.walkGap;
          ctx.fillStyle = it.warn ? pal.warnInk : pal.walkInk;
          ctx.font = '600 ' + spec.walkSize + 'px ' + F_BODY;
          b.walkLines.forEach(function (ln) {
            ctx.fillText(ln, tx, ay2);
            ay2 += spec.walkLH;
          });
        }
        ctx.textBaseline = 'alphabetic';
      }
    });
  }

  // ---------- Lock Screen Wallpaper (1170 x 2532) ----------
  var LOCK_TIERS = [
    // Tier 0: spacious (<= ~6 sets)
    {
      cols: 1, singleLine: false, showHourHeads: false, showOrigin: true,
      stripeW: 12, padX: 20, padY: 16, radius: 16, borderW: 1.5,
      dayH: 52, daySize: 28, afterDay: 12, dayGap: 22,
      stageHeadH: 46, stageHeadSize: 28, afterGroup: 10, groupGap: 18,
      hourHeadH: 30, hourSize: 24, afterHour: 8,
      metaH: 38, metaGap: 10, metaGapX: 14, pillPadX: 14,
      timeSize: 28, stageSize: 27, actSize: 34, actLH: 40, maxActLines: 2,
      originSize: 22, originLH: 26, walkSize: 23, walkLH: 28, walkGap: 8, itemGap: 14
    },
    // Tier 1: medium (7–10 sets)
    {
      cols: 1, singleLine: false, showHourHeads: false, showOrigin: false,
      stripeW: 10, padX: 18, padY: 12, radius: 14, borderW: 1.5,
      dayH: 44, daySize: 24, afterDay: 10, dayGap: 18,
      stageHeadH: 40, stageHeadSize: 24, afterGroup: 8, groupGap: 14,
      hourHeadH: 26, hourSize: 21, afterHour: 6,
      metaH: 32, metaGap: 7, metaGapX: 12, pillPadX: 12,
      timeSize: 24, stageSize: 23, actSize: 29, actLH: 34, maxActLines: 2,
      originSize: 20, originLH: 24, walkSize: 20, walkLH: 24, walkGap: 6, itemGap: 10
    },
    // Tier 2: compact single-line (11–16 sets)
    {
      cols: 1, singleLine: true, showHourHeads: false, showOrigin: false,
      stripeW: 9, padX: 16, padY: 10, radius: 12, borderW: 1.2,
      dayH: 38, daySize: 21, afterDay: 8, dayGap: 14,
      stageHeadH: 34, stageHeadSize: 22, afterGroup: 6, groupGap: 11,
      hourHeadH: 24, hourSize: 19, afterHour: 4,
      timeColW: 148, timeSize: 24, stageSize: 21, actSize: 25, actLH: 29, maxActLines: 2,
      walkSize: 18, walkLH: 22, walkGap: 4, itemGap: 7
    },
    // Tier 3: 2-column compact (17–26 sets)
    {
      cols: 2, singleLine: true, showHourHeads: false, showOrigin: false,
      stripeW: 7, padX: 10, padY: 8, radius: 10, borderW: 1,
      dayH: 32, daySize: 18, afterDay: 6, dayGap: 10,
      stageHeadH: 28, stageHeadSize: 18, afterGroup: 5, groupGap: 8,
      hourHeadH: 20, hourSize: 16, afterHour: 4,
      timeColW: 108, timeSize: 19, stageSize: 16, actSize: 20, actLH: 23, maxActLines: 2,
      walkSize: 15, walkLH: 18, walkGap: 3, itemGap: 6
    }
  ];

  // Split flat day/group items into two balanced halves for 2-col lock screen
  function splitDaysTwoCols(days) {
    var flat = [];
    days.forEach(function (d) {
      d.groups.forEach(function (g) {
        g.items.forEach(function (it) { flat.push({ day: d, group: g, item: it }); });
      });
    });
    var mid = Math.ceil(flat.length / 2);
    function rebuild(slice) {
      var out = [], curD = null, curG = null;
      slice.forEach(function (entry) {
        if (!curD || curD.date !== entry.day.date) {
          curD = { date: entry.day.date, heading: entry.day.heading, countLabel: '', groups: [] };
          out.push(curD);
          curG = null;
        }
        if (!curG || curG.label !== entry.group.label || curG.kind !== entry.group.kind) {
          curG = { kind: entry.group.kind, label: entry.group.label, color: entry.group.color, ink: entry.group.ink, items: [] };
          curD.groups.push(curG);
        }
        curG.items.push(entry.item);
      });
      return out;
    }
    return [rebuild(flat.slice(0, mid)), rebuild(flat.slice(mid))];
  }

  function drawIfLost(ctx, text, w, y, pal) {
    if (!text) return;
    ctx.font = '700 24px ' + F_BODY;
    var maxW = w - 160;
    var lines = wrapLines(ctx, text, maxW, 2);
    var boxW = Math.min(w - 112, Math.max.apply(null, lines.map(function (l) { return ctx.measureText(l).width; })) + 64);
    var boxH = lines.length === 1 ? 64 : 92;
    var bx = (w - boxW) / 2;
    roundRect(ctx, bx, y, boxW, boxH, 32);
    ctx.fillStyle = pal.lostBg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = pal.lostBorder;
    ctx.stroke();

    ctx.fillStyle = pal.lostInk;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (lines.length === 1) {
      ctx.fillText(lines[0], w / 2, y + boxH / 2 + 1);
    } else {
      ctx.fillText(lines[0], w / 2, y + boxH / 2 - 15);
      ctx.fillText(lines[1], w / 2, y + boxH / 2 + 17);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  function drawWallpaper(opts, swirl) {
    var W = 1170, H = 2532;
    var canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    var ctx = canvas.getContext('2d');
    var pal = palette(opts.theme);
    drawBackground(ctx, W, H, pal, swirl, true);

    var padX = 56, innerW = W - padX * 2;
    var safeTop = 690;      // ~27.2% clear at top for phone lock-screen clock + widgets
    var hasLost = !!(opts.ifLost && opts.ifLost.trim());
    var safeBot = hasLost ? 2215 : 2315; // clear bottom for "If lost" + flashlight/camera icons

    // Schedule header inside the safe zone
    var y = safeTop;
    ctx.fillStyle = pal.dark ? '#93d8ff' : BRAND.blue;
    ctx.font = '700 23px ' + F_DISP;
    ctx.fillText((opts.kicker || '').toUpperCase(), padX, y);

    // Brand script right-aligned
    ctx.fillStyle = pal.dark ? '#ffffff' : BRAND.purple;
    ctx.font = '42px ' + F_SCR;
    ctx.textAlign = 'right';
    ctx.fillText(opts.brand || 'Fest like the Best', W - padX, y + 36);
    ctx.textAlign = 'left';

    y += 46;
    ctx.fillStyle = pal.dark ? '#ffffff' : BRAND.purple;
    ctx.font = 'italic 700 48px ' + F_HEAD;
    ctx.fillText((opts.title || '').toUpperCase(), padX, y, innerW - 290);

    if (opts.subtitle) {
      y += 30;
      ctx.fillStyle = pal.muted;
      ctx.font = '500 24px ' + F_BODY;
      ctx.fillText(opts.subtitle, padX, y);
    }

    y += 18;
    // Accent divider line
    var grad = ctx.createLinearGradient(padX, 0, W - padX, 0);
    grad.addColorStop(0, BRAND.orange);
    grad.addColorStop(0.5, BRAND.blue);
    grad.addColorStop(1, BRAND.purple);
    ctx.fillStyle = grad;
    ctx.fillRect(padX, y, innerW, 4);
    y += 22;

    var availH = safeBot - y;
    var multiDay = opts.days.length > 1;
    var chosen = null, chosenLayout = null, overflow = false;

    for (var t = 0; t < LOCK_TIERS.length; t++) {
      var spec = LOCK_TIERS[t];
      if (spec.cols === 1) {
        var m = measureColumn(ctx, opts.days, innerW, spec, multiDay);
        if (m.height <= availH || t === LOCK_TIERS.length - 1) {
          chosen = spec; chosenLayout = { cols: [m] }; overflow = m.height > availH;
          break;
        }
      } else {
        var colGap = 20, colW = (innerW - colGap) / 2;
        var halves = splitDaysTwoCols(opts.days);
        var mL = measureColumn(ctx, halves[0], colW, spec, multiDay);
        var mR = measureColumn(ctx, halves[1], colW, spec, multiDay);
        var maxH = Math.max(mL.height, mR.height);
        chosen = spec; chosenLayout = { cols: [mL, mR], colW: colW, colGap: colGap };
        overflow = maxH > availH;
        break;
      }
    }

    // Clip gracefully to the safe zone so overflowing full schedules never collide with bottom icons
    ctx.save();
    ctx.beginPath();
    ctx.rect(padX - 4, y - 4, innerW + 8, availH + 8);
    ctx.clip();
    if (chosen.cols === 1) {
      drawColumnBlocks(ctx, chosenLayout.cols[0].blocks, padX, y, innerW, chosen, pal);
    } else {
      drawColumnBlocks(ctx, chosenLayout.cols[0].blocks, padX, y, chosenLayout.colW, chosen, pal);
      drawColumnBlocks(ctx, chosenLayout.cols[1].blocks, padX + chosenLayout.colW + chosenLayout.colGap, y, chosenLayout.colW, chosen, pal);
    }
    ctx.restore();

    if (hasLost) drawIfLost(ctx, opts.ifLost.trim(), W, 2245, pal);

    // Subtle footer above flashlight/camera icons
    ctx.fillStyle = pal.footInk;
    ctx.font = '500 20px ' + F_BODY;
    ctx.textAlign = 'center';
    ctx.fillText(opts.footer || '', W / 2, 2398);
    ctx.textAlign = 'left';

    return { canvas: canvas, width: W, height: H, overflow: overflow };
  }

  // ---------- Auto-Height Phone Save Card (1080 x auto) ----------
  var CARD_SPEC_NORMAL = {
    singleLine: false, showHourHeads: true, showOrigin: true,
    stripeW: 11, padX: 20, padY: 14, radius: 14, borderW: 1.5, ruleW: 1.5,
    dayH: 50, daySize: 27, afterDay: 14, dayGap: 28,
    stageHeadH: 44, stageHeadSize: 26, afterGroup: 10, groupGap: 18,
    hourHeadH: 30, hourSize: 24, afterHour: 8,
    metaH: 36, metaGap: 9, metaGapX: 14, pillPadX: 13,
    timeSize: 26, stageSize: 25, actSize: 31, actLH: 37, maxActLines: 3,
    originSize: 21, originLH: 25, walkSize: 22, walkLH: 27, walkGap: 7, itemGap: 12
  };
  var CARD_SPEC_DENSE = {
    singleLine: true, showHourHeads: true, showOrigin: false,
    stripeW: 9, padX: 16, padY: 10, radius: 11, borderW: 1.2, ruleW: 1.2,
    dayH: 44, daySize: 24, afterDay: 10, dayGap: 22,
    stageHeadH: 38, stageHeadSize: 23, afterGroup: 8, groupGap: 14,
    hourHeadH: 26, hourSize: 21, afterHour: 6,
    timeColW: 146, timeSize: 24, stageSize: 21, actSize: 25, actLH: 30, maxActLines: 2,
    walkSize: 19, walkLH: 23, walkGap: 4, itemGap: 7
  };

  function drawCard(opts, swirl) {
    var W = 1080, padX = 46, innerW = W - padX * 2;
    var pal = palette(opts.theme);
    var totalItems = 0;
    opts.days.forEach(function (d) { d.groups.forEach(function (g) { totalItems += g.items.length; }); });
    var spec = totalItems > 28 ? CARD_SPEC_DENSE : CARD_SPEC_NORMAL;
    var multiDay = opts.days.length > 1;
    // Measure first on a scratch canvas
    var scratch = document.createElement('canvas');
    scratch.width = 10; scratch.height = 10;
    var sctx = scratch.getContext('2d');
    var layout = measureColumn(sctx, opts.days, innerW, spec, multiDay);

    var headH = opts.subtitle ? 186 : 156;
    var hasLost = !!(opts.ifLost && opts.ifLost.trim());
    var lostH = hasLost ? 116 : 0;
    var footH = 74;
    var H = Math.max(640, headH + layout.height + lostH + footH);

    // Stay safely below iOS Safari's 16.7M px canvas cap (~14,000px at 1080w)
    if (H > 13000 && spec !== CARD_SPEC_DENSE) {
      spec = CARD_SPEC_DENSE;
      layout = measureColumn(sctx, opts.days, innerW, spec, multiDay);
      H = Math.max(640, headH + layout.height + lostH + footH);
    }

    var canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    var ctx = canvas.getContext('2d');
    drawBackground(ctx, W, H, pal, swirl, false);

    // Branded top header
    var y = 62;
    ctx.fillStyle = pal.dark ? '#93d8ff' : BRAND.blue;
    ctx.font = '700 22px ' + F_DISP;
    ctx.fillText((opts.kicker || '').toUpperCase(), padX, y);

    ctx.fillStyle = pal.dark ? '#ffffff' : BRAND.purple;
    ctx.font = '40px ' + F_SCR;
    ctx.textAlign = 'right';
    ctx.fillText(opts.brand || 'Fest like the Best', W - padX, y + 34);
    ctx.textAlign = 'left';

    y += 46;
    ctx.fillStyle = pal.dark ? '#ffffff' : BRAND.purple;
    ctx.font = 'italic 700 46px ' + F_HEAD;
    ctx.fillText((opts.title || '').toUpperCase(), padX, y, innerW - 280);

    if (opts.subtitle) {
      y += 30;
      ctx.fillStyle = pal.muted;
      ctx.font = '500 23px ' + F_BODY;
      ctx.fillText(opts.subtitle, padX, y);
    }

    y += 20;
    var grad = ctx.createLinearGradient(padX, 0, W - padX, 0);
    grad.addColorStop(0, BRAND.orange);
    grad.addColorStop(0.5, BRAND.blue);
    grad.addColorStop(1, BRAND.purple);
    ctx.fillStyle = grad;
    ctx.fillRect(padX, y, innerW, 4);
    y += 24;

    drawColumnBlocks(ctx, layout.blocks, padX, y, innerW, spec, pal);

    if (hasLost) {
      drawIfLost(ctx, opts.ifLost.trim(), W, y + layout.height + 28, pal);
    }

    ctx.fillStyle = pal.footInk;
    ctx.font = '500 20px ' + F_BODY;
    ctx.textAlign = 'center';
    ctx.fillText(opts.footer || '', W / 2, H - 28);
    ctx.textAlign = 'left';

    return { canvas: canvas, width: W, height: H, overflow: false };
  }

  // ---------- Landscape One-Pager PNG (2200 x 1700, 11x8.5 @ 200 DPI) ----------
  function makeSheetSpec(scale) {
    var k = scale;
    return {
      alwaysDayHead: true, singleLine: false, showHourHeads: false, showOrigin: false,
      stripeW: Math.round(7 * k), padX: Math.round(12 * k), padY: Math.round(7 * k),
      radius: Math.round(8 * k), borderW: 1, ruleW: 1,
      dayH: Math.round(38 * k), daySize: Math.round(22 * k), afterDay: Math.round(8 * k), dayGap: Math.round(14 * k),
      stageHeadH: Math.round(30 * k), stageHeadSize: Math.round(19 * k), afterGroup: Math.round(6 * k), groupGap: Math.round(10 * k),
      hourHeadH: Math.round(20 * k), hourSize: Math.round(16 * k), afterHour: Math.round(4 * k),
      metaH: Math.round(25 * k), metaGap: Math.round(5 * k), metaGapX: Math.round(9 * k), pillPadX: Math.round(8 * k),
      timeSize: Math.round(18 * k), stageSize: Math.round(17 * k), actSize: Math.round(21 * k), actLH: Math.round(25 * k),
      maxActLines: 2, originSize: Math.round(14 * k), originLH: Math.round(18 * k),
      walkSize: Math.round(16 * k), walkLH: Math.round(20 * k), walkGap: Math.round(4 * k), itemGap: Math.round(6 * k)
    };
  }
  function makeSheetCompactSpec(scale) {
    var k = scale;
    return {
      alwaysDayHead: true, singleLine: true, showHourHeads: false, showOrigin: false,
      stripeW: Math.round(6 * k), padX: Math.round(10 * k), padY: Math.round(5 * k),
      radius: Math.round(7 * k), borderW: 1, ruleW: 1,
      dayH: Math.round(34 * k), daySize: Math.round(20 * k), afterDay: Math.round(6 * k), dayGap: Math.round(12 * k),
      stageHeadH: Math.round(26 * k), stageHeadSize: Math.round(18 * k), afterGroup: Math.round(5 * k), groupGap: Math.round(8 * k),
      hourHeadH: Math.round(18 * k), hourSize: Math.round(15 * k), afterHour: Math.round(3 * k),
      timeColW: Math.round(100 * k), timeSize: Math.round(17 * k), stageSize: Math.round(15 * k),
      actSize: Math.round(19 * k), actLH: Math.round(22 * k), maxActLines: 2,
      walkSize: Math.round(14 * k), walkLH: Math.round(17 * k), walkGap: Math.round(3 * k), itemGap: Math.round(4 * k)
    };
  }

  function drawSheet(opts, swirl) {
    var cols = opts.columns && opts.columns.length ? opts.columns : opts.days.map(function (d) { return [d]; });
    var portrait = !!opts.portrait;
    var W = portrait ? 1700 : 2200, H = portrait ? 2200 : 1700;
    var canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    var ctx = canvas.getContext('2d');
    var pal = palette(opts.theme || 'light');
    drawBackground(ctx, W, H, pal, swirl, false);

    var padX = 64, colGap = 24, innerW = W - padX * 2;
    var colW = (innerW - colGap * (cols.length - 1)) / cols.length;

    // Header
    var y = 64;
    ctx.fillStyle = pal.dark ? '#93d8ff' : BRAND.blue;
    ctx.font = '700 22px ' + F_DISP;
    ctx.fillText((opts.kicker || '').toUpperCase(), padX, y);

    ctx.fillStyle = pal.dark ? '#ffffff' : BRAND.purple;
    ctx.font = '44px ' + F_SCR;
    ctx.textAlign = 'right';
    ctx.fillText(opts.brand || 'Fest like the Best', W - padX, y + 36);
    ctx.textAlign = 'left';

    y += 46;
    ctx.fillStyle = pal.dark ? '#ffffff' : BRAND.purple;
    ctx.font = 'italic 700 44px ' + F_HEAD;
    ctx.fillText((opts.title || '').toUpperCase(), padX, y);

    if (opts.subtitle) {
      ctx.fillStyle = pal.muted;
      ctx.font = '500 22px ' + F_BODY;
      var tw = ctx.measureText((opts.title || '').toUpperCase()).width;
      ctx.fillText('  ·  ' + opts.subtitle, padX + tw + 10, y - 4);
    }

    y += 18;
    var grad = ctx.createLinearGradient(padX, 0, W - padX, 0);
    grad.addColorStop(0, BRAND.orange);
    grad.addColorStop(0.5, BRAND.blue);
    grad.addColorStop(1, BRAND.purple);
    ctx.fillStyle = grad;
    ctx.fillRect(padX, y, innerW, 4);
    y += 22;

    var availH = H - y - 56;

    // Auto-pick the largest clean scale where every column fits inside availH
    var candidates = [
      makeSheetSpec(1.0), makeSheetSpec(0.92), makeSheetSpec(0.84),
      makeSheetCompactSpec(1.0), makeSheetCompactSpec(0.92), makeSheetCompactSpec(0.84), makeSheetCompactSpec(0.76)
    ];
    var bestSpec = candidates[candidates.length - 1], bestCols = null;
    for (var i = 0; i < candidates.length; i++) {
      var sp = candidates[i];
      var ms = cols.map(function (colDays) { return measureColumn(ctx, colDays, colW, sp, true); });
      var maxH = Math.max.apply(null, ms.map(function (m) { return m.height; }));
      if (maxH <= availH || i === candidates.length - 1) {
        bestSpec = sp; bestCols = ms; break;
      }
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(padX - 4, y - 4, innerW + 8, availH + 8);
    ctx.clip();
    bestCols.forEach(function (m, idx) {
      drawColumnBlocks(ctx, m.blocks, padX + idx * (colW + colGap), y, colW, bestSpec, pal);
    });
    ctx.restore();

    ctx.fillStyle = pal.footInk;
    ctx.font = '500 19px ' + F_BODY;
    ctx.fillText(opts.footer || '', padX, H - 24);
    if (opts.pageLabel) {
      ctx.textAlign = 'right';
      ctx.fillText(opts.pageLabel, W - padX, H - 24);
      ctx.textAlign = 'left';
    }

    return { canvas: canvas, width: W, height: H, overflow: false };
  }

  function draw(opts) {
    var swirl = opts.swirl || null;
    if (opts.kind === 'wallpaper') return drawWallpaper(opts, swirl);
    if (opts.kind === 'sheet') return drawSheet(opts, swirl);
    return drawCard(opts, swirl);
  }

  window.FIL = window.FIL || {};
  window.FIL.card = { draw: draw, tintForDark: tintForDark, loadSwirl: loadSwirl };
})();
