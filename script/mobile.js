// スマホ向けの簡易表示(閲覧専用の端末で、画面幅が狭いときにCSSで切り替える)
(function () {
  "use strict";

  var RS = window.RS;
  var $ = RS.$, el = RS.el;

  var MAX = 3;
  var tab = "weekly";   // 表示中のタブ
  var openMap = {};     // 利用者が開閉した状態(再描画しても保持する)

  function todayStr() {
    var d = new Date();
    return d.getFullYear() + "-" + RS.pad(d.getMonth() + 1) + "-" + RS.pad(d.getDate());
  }
  function doneCount(chars) {
    return chars.filter(function (c) { return c.checked; }).length;
  }
  function ratio(chars) { return doneCount(chars) + "/" + chars.length; }
  function colorOf(i) { return RS.COLORS[i % RS.COLORS.length]; }

  // 折りたたみのブロック。初期状態は defaultOpen、利用者が操作したあとはその状態を保つ
  function block(id, defaultOpen, color, complete) {
    var d = el("details", "m-sec" + (complete ? " complete" : ""));
    d.style.setProperty("--c", color);
    var o = openMap[id];
    d.open = o === undefined ? defaultOpen : o;
    d._id = id;
    return d;
  }
  function summaryOf(d) {
    var s = el("summary");
    s.addEventListener("click", function () { openMap[d._id] = !d.open; });   // クリック前の状態の反転
    d.appendChild(s);
    return s;
  }

  /* ================= 週課 ================= */
  function weekly(root) {
    var st = RS.state;
    if (!st.sections.length) {
      root.appendChild(el("p", "m-empty", "データがありません。"));
      return;
    }

    st.sections.forEach(function (s) {
      var all = s.chars.length > 0 && s.chars.every(function (c) { return c.checked; });
      var d = block("w" + s.id, !all, colorOf(s.color), all);

      var sum = summaryOf(d);
      sum.appendChild(el("span", "m-pill" + (all ? " on" : ""), all ? "完了" : "未完了"));
      sum.appendChild(el("span", "m-sec-name", s.name || "(無題)"));
      sum.appendChild(el("span", "m-count", doneCount(s.chars) + " / " + s.chars.length));

      var body = el("div", "m-body");

      // ヒペリオン・タビアクートの補足
      var meta = el("div", "m-meta");
      if (s.key === "hyperion") {
        [["テイマ", "pickTame"], ["とどめ", "pick"]].forEach(function (def) {
          var c = s.chars.filter(function (x) { return x.id === s[def[1]]; })[0];
          meta.appendChild(el("span", null, def[0] + "：" + (c ? c.name : "未選択")));
        });
      }
      if (s.key === "tabiakuto") {
        meta.appendChild(el("span", null, "チケット：" + (s.ticket || "-")));
        meta.appendChild(el("span", null, "タビかけ：" + RS.tabiSum(s)));
      }
      if (meta.childNodes.length) body.appendChild(meta);

      st.accounts.forEach(function (a) {
        var list = s.chars.filter(function (c) { return c.accountId === a.id; });
        if (!list.length) return;
        var leaders = list.filter(function (c) { return c.leader; });
        var others = list.filter(function (c) { return !c.leader; });

        var acc = el("div", "m-acc");
        acc.appendChild(el("div", "m-acc-name", a.name || "(無題)"));
        acc.appendChild(el("div", "m-acc-stat",
          "引率：" + ratio(leaders) + "　寄生：" + ratio(others) + "　総数：" + ratio(list)));

        var chips = el("div", "m-chips");
        list.forEach(function (c) {
          var chip = el("span", "m-chip" + (c.checked ? " done" : "") + (c.leader ? " leader" : ""),
            (c.checked ? "✓ " : "") + c.name);
          if (s.key === "tabiakuto" && c.num) chip.appendChild(el("span", "m-n", c.num));
          chips.appendChild(chip);
        });
        acc.appendChild(chips);
        body.appendChild(acc);
      });

      d.appendChild(body);
      root.appendChild(d);
    });
  }

  /* ================= レイド ================= */
  function raid(root) {
    var r = RS.raid;
    var t = todayStr();

    // 今日の申込(時間順)
    var entries = [];
    r.accounts.forEach(function (a) {
      r.chars.filter(function (c) { return c.accountId === a.id; }).forEach(function (c) {
        var rec = r.slots[a.id + "|" + c.name];
        if (rec) entries.push({ slot: rec.slot, date: rec.date, acc: a.name || "(無題)", name: c.name });
      });
    });
    entries.sort(function (x, y) { return x.slot < y.slot ? -1 : x.slot > y.slot ? 1 : 0; });

    var box = el("section", "m-slots");
    var head = el("div", "m-slots-head");
    head.appendChild(el("span", "m-slots-title", "今日の申込"));
    head.appendChild(el("span", "m-count", entries.length + "件"));
    box.appendChild(head);
    if (!entries.length) {
      box.appendChild(el("p", "m-empty", "申込の記録はありません。"));
    }
    entries.forEach(function (en) {
      var old = en.date !== t;
      var row = el("div", "m-slot-row" + (old ? " old" : ""));
      row.appendChild(el("span", "m-slot-time", en.slot));
      row.appendChild(el("span", "m-slot-who", en.acc + " / " + en.name));
      if (old) {
        var p = en.date.split("-");
        row.appendChild(el("span", "m-slot-date", (+p[1]) + "/" + (+p[2])));
      }
      box.appendChild(row);
    });
    root.appendChild(box);

    // アカウントごとのキャラ(ボスごとの回数)
    var any = false;
    r.accounts.forEach(function (a, i) {
      var list = r.chars.filter(function (c) { return c.accountId === a.id; });
      if (!list.length) return;
      any = true;

      var d = block("r" + a.id, true, colorOf(i), false);
      var sum = summaryOf(d);
      sum.appendChild(el("span", "m-sec-name", a.name || "(無題)"));
      sum.appendChild(el("span", "m-count", list.length + "人"));

      var body = el("div", "m-body");
      list.forEach(function (c) {
        var total = 0;
        r.bosses.forEach(function (b) { total += c.counts[b.id] || 0; });
        var full = r.bosses.length > 0 && total === r.bosses.length * MAX;

        var card = el("div", "m-card" + (full ? " full" : ""));
        var top = el("div", "m-card-top");
        top.appendChild(el("span", "m-card-name", c.name));
        top.appendChild(el("span", "m-card-total", "クリア " + total + " / " + r.bosses.length * MAX));
        card.appendChild(top);

        var grid = el("div", "m-bosses");
        r.bosses.forEach(function (b) {
          var n = c.counts[b.id] || 0;
          var row = el("div", "m-boss" + (n >= MAX ? " max" : ""));
          row.appendChild(el("span", "m-boss-name", b.name));
          row.appendChild(el("span", "m-boss-n", String(n)));
          grid.appendChild(row);
        });
        card.appendChild(grid);
        body.appendChild(card);
      });
      d.appendChild(body);
      root.appendChild(d);
    });
    if (!any) root.appendChild(el("p", "m-empty", "キャラクターがありません。"));
  }

  /* ================= 描画 ================= */
  function renderMobile() {
    var root = $("mobileView");
    if (!root) return;
    root.innerHTML = "";

    var tabs = el("div", "m-tabs");
    [["weekly", "週課"], ["raid", "レイド"]].forEach(function (def) {
      var b = el("button", "m-tab" + (tab === def[0] ? " on" : ""), def[1]);
      b.type = "button";
      b.addEventListener("click", function () {
        tab = def[0];
        renderMobile();
        window.scrollTo(0, 0);
      });
      tabs.appendChild(b);
    });
    root.appendChild(tabs);

    if (tab === "weekly") weekly(root); else raid(root);
    root.appendChild(el("p", "m-foot", "閲覧専用(PCでの変更が自動で反映されます)"));
  }

  function lite() {
    if (RS.role === "viewer" && RS.state && RS.raid) renderMobile();
  }

  // 通常の描画のあとに、簡易表示も更新する(main.js の後に読み込むこと)
  var baseRender = RS.render;
  var baseRenderRaid = RS.renderRaid;
  RS.render = function () { baseRender(); lite(); };
  RS.renderRaid = function () { baseRenderRaid(); lite(); };
})();