// Firebase(Firestore)との同期。ログインした端末=編集、ログインなし=閲覧専用
(function () {
  "use strict";

  var RS = window.RS;
  var $ = RS.$;
  var cfg = window.RS_FIREBASE_CONFIG;

  var COL = "rs";                 // コレクション名(ドキュメントは weekly / raid)
  var META_KEY = "syncMeta";      // 同期の状態(IndexedDBの別キー)
  var PUSH_DELAY = 1500;          // 変更から送信までの待ち時間
  var RETRY_MS = 15000;

  var meta = { ts: { weekly: 0, raid: 0 }, dirty: { weekly: false, raid: false } };
  var ver = { weekly: 0, raid: 0 };
  var fs = null, auth = null;
  var pushTimer = null, pushing = false;

  RS.role = "local";   // "local"(同期なし) / "editor" / "viewer"
  RS.ready = false;    // 最初の描画が済んだら main.js が true にする

  var origSave = RS.save;
  var origSaveRaid = RS.saveRaid;

  function enabled() {
    return !!(cfg && cfg.apiKey && !/^YOUR_/.test(cfg.apiKey) && window.firebase);
  }

  function setStatus(text, cls) {
    var e = $("syncStatus");
    e.hidden = false;
    e.textContent = text;
    e.className = "sync-status" + (cls ? " " + cls : "");
  }

  function clock() {
    var d = new Date();
    return RS.pad(d.getHours()) + ":" + RS.pad(d.getMinutes()) + ":" + RS.pad(d.getSeconds());
  }

  /* ================= メタ情報の保存 ================= */
  function persistMeta() {
    if (!RS.db) return;
    var snap = JSON.parse(JSON.stringify(meta));
    RS.idbRun("readwrite", function (s) { return s.put(snap, META_KEY); }).catch(function (e) { console.error(e); });
  }

  function loadMeta() {
    if (!RS.db) return Promise.resolve();
    return RS.idbRun("readonly", function (s) { return s.get(META_KEY); }).then(function (v) {
      if (v && v.ts && v.dirty) meta = v;
    }).catch(function () {});
  }

  function hasLocal(k) {
    if (!RS.db) return Promise.resolve(false);
    var key = k === "weekly" ? RS.REC_KEY : RS.RAID_KEY;
    return RS.idbRun("readonly", function (s) { return s.get(key); }).then(function (v) { return v !== undefined; });
  }

  /* ================= 保存の拡張(編集側は送信予約、閲覧側は保存しない) ================= */
  function touched(k) {
    ver[k]++;
    meta.dirty[k] = true;
    persistMeta();
    schedulePush();
  }

  RS.save = function () {
    if (RS.role === "viewer") return;
    origSave();
    if (RS.role === "editor") touched("weekly");
  };
  RS.saveRaid = function () {
    if (RS.role === "viewer") return;
    origSaveRaid();
    if (RS.role === "editor") touched("raid");
  };

  /* ================= 送信 ================= */
  function schedulePush(ms) {
    clearTimeout(pushTimer);
    pushTimer = setTimeout(push, ms || PUSH_DELAY);
  }

  function push() {
    if (RS.role !== "editor" || !fs) return;
    if (pushing) { schedulePush(); return; }
    var keys = ["weekly", "raid"].filter(function (k) { return meta.dirty[k]; });
    if (!keys.length) { setStatus("同期済み " + clock(), "ok"); return; }

    pushing = true;
    setStatus("同期中…", "busy");
    var jobs = keys.map(function (k) {
      var ts = Date.now();
      var v = ver[k];
      var json = JSON.stringify(k === "weekly" ? RS.state : RS.raid);
      return fs.collection(COL).doc(k).set({ json: json, updatedAt: ts }).then(function () {
        meta.ts[k] = ts;
        if (ver[k] === v) meta.dirty[k] = false;   // 送信中に再編集されていたら、dirtyのまま
      });
    });
    Promise.all(jobs).then(function () {
      pushing = false;
      persistMeta();
      if (meta.dirty.weekly || meta.dirty.raid) schedulePush();
      else setStatus("同期済み " + clock(), "ok");
    }).catch(function (e) {
      pushing = false;
      console.error(e);
      setStatus("同期エラー(再試行します)", "err");
      schedulePush(RETRY_MS);
    });
  }

  /* ================= 編集側: 起動時の照合 ================= */
  function adopt(k, remote) {
    var obj;
    try { obj = JSON.parse(remote.json); } catch (e) { return; }
    if (k === "weekly") {
      RS.state = RS.normalize(obj);
      origSave();
      RS.selected = {};
      RS.bulkAccountId = "";
      RS.suppAccountId = "";
    } else {
      RS.raid = RS.normalizeRaid(obj);
      origSaveRaid();
      RS.raidBulkAccountId = "";
    }
    meta.ts[k] = remote.updatedAt || 0;
    meta.dirty[k] = false;
  }

  function reconcile(k) {
    return Promise.all([fs.collection(COL).doc(k).get(), hasLocal(k)]).then(function (r) {
      var snap = r[0], local = r[1];
      if (!snap.exists) {
        if (local) meta.dirty[k] = true;     // クラウドが空なら、この端末のデータを送る
        return;
      }
      var remote = snap.data();
      var rts = remote.updatedAt || 0;
      if (rts > meta.ts[k]) {
        // クラウドの方が新しい(他の端末で更新された、または初回)
        if (!local || (!meta.dirty[k] && meta.ts[k] > 0)) { adopt(k, remote); return; }
        var label = k === "weekly" ? "週課" : "レイド";
        var ok = confirm(label + "のデータが、クラウドとこの端末で異なります。\n\nOK: クラウドのデータを読み込む(この端末の" + label + "は上書きされます)\nキャンセル: この端末のデータでクラウドを上書きする");
        if (ok) adopt(k, remote); else meta.dirty[k] = true;
      } else if (local && meta.dirty[k]) {
        // この端末に未送信の変更がある → 送信対象のまま
      }
    });
  }

  function initEditor() {
    return loadMeta()
      .then(function () { return reconcile("weekly"); })
      .then(function () { return reconcile("raid"); })
      .then(function () {
        persistMeta();
        if (meta.dirty.weekly || meta.dirty.raid) schedulePush(300);
        else setStatus("同期済み " + clock(), "ok");
      })
      .catch(function (e) {
        console.error(e);
        setStatus("同期エラー(この端末のデータで動作中)", "err");
      });
  }

  /* ================= 閲覧側: リアルタイム受信 ================= */
  function initViewer() {
    document.body.classList.add("viewer");
    $("freeMemo").readOnly = true;
    setStatus("閲覧専用", "view");

    ["weekly", "raid"].forEach(function (k) {
      fs.collection(COL).doc(k).onSnapshot(function (snap) {
        if (!snap.exists) return;
        var obj;
        try { obj = JSON.parse(snap.data().json); } catch (e) { return; }
        if (k === "weekly") {
          RS.state = RS.normalize(obj);
          if (RS.ready) RS.render();
        } else {
          RS.raid = RS.normalizeRaid(obj);
          if (RS.ready) RS.renderRaid();
        }
        setStatus("閲覧専用(更新 " + clock() + ")", "view");
      }, function (e) {
        console.error(e);
        setStatus("読み込みエラー", "err");
      });
    });
  }

  /* ================= ログイン / ログアウト ================= */
  var modal = null;

  function openLogin() {
    $("loginError").textContent = "";
    modal.classList.add("open");
    document.documentElement.classList.add("modal-open");
    $("loginEmail").focus();
  }
  function closeLogin() {
    modal.classList.remove("open");
    document.documentElement.classList.remove("modal-open");
  }

  function doLogin() {
    var email = $("loginEmail").value.trim();
    var pass = $("loginPass").value;
    if (!email || !pass) { $("loginError").textContent = "メールとパスワードを入力してください。"; return; }
    $("loginOk").disabled = true;
    auth.signInWithEmailAndPassword(email, pass).then(function () {
      location.reload();   // 編集モードで起動し直す
    }).catch(function (e) {
      $("loginOk").disabled = false;
      $("loginError").textContent = "ログインできませんでした(" + (e.code || "error") + ")";
    });
  }

  function bindUi() {
    modal = $("loginModal");
    $("syncBtn").addEventListener("click", function () {
      if (RS.role === "editor") {
        if (!confirm("ログアウトしますか?\nログアウトすると閲覧専用になります。")) return;
        push();
        auth.signOut().then(function () { location.reload(); });
      } else {
        openLogin();
      }
    });
    $("loginCancel").addEventListener("click", closeLogin);
    $("loginOk").addEventListener("click", doLogin);
    $("loginPass").addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); doLogin(); }
    });
    modal.addEventListener("click", function (e) { if (e.target === modal) closeLogin(); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && modal.classList.contains("open")) closeLogin();
    });
    // ページを閉じる直前に、未送信の変更を送る(最大限の努力)
    window.addEventListener("pagehide", function () { if (RS.role === "editor") push(); });
  }

  /* ================= 起動(main.js から呼ぶ。失敗しても必ず解決する) ================= */
  RS.syncInit = function () {
    return new Promise(function (resolve) {
      if (!enabled()) { resolve(); return; }   // 未設定ならローカル版と同じ動作
      try {
        firebase.initializeApp(cfg);
        auth = firebase.auth();
        fs = firebase.firestore();
      } catch (e) {
        console.error(e);
        resolve();
        return;
      }
      $("syncBtn").hidden = false;
      bindUi();

      var first = true;
      auth.onAuthStateChanged(function (user) {
        if (!first) return;
        first = false;
        if (user) {
          RS.role = "editor";
          $("syncBtn").textContent = "ログアウト";
          initEditor().then(resolve, resolve);
        } else {
          RS.role = "viewer";
          $("syncBtn").textContent = "ログイン";
          initViewer();
          resolve();
        }
      });
    });
  };
})();