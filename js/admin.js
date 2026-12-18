/* =========================================================
   MACALIDONIA — admin script (#admin)
   - GitHub Fine-grained PAT + repo/branch 를 localStorage 에만 저장
   - 선택 관리자 PIN 잠금 (SHA-256 해시 저장)
   - 분양/용품 등록·수정·삭제, 이미지 canvas 압축 업로드
   - data/catalog.json · data/config.json 을 GitHub Contents API 로 커밋
   ========================================================= */
(function () {
  'use strict';

  var CFG_KEY = 'macalidonia_admin_cfg_v1';
  var SESSION_UNLOCK_KEY = 'macalidonia_admin_unlocked_v1';

  var GECKO_STATUS = ['분양중', '예약중', '분양완료'];
  var SUPPLY_STATUS = ['판매중', '품절'];

  var admin = {
    cfg: null,
    connected: false,
    catalog: { version: 1, updatedAt: '', geckos: [], supplies: [] },
    config: null,
    shas: { catalog: null, config: null },
    tab: 'geckos',
    editing: null,
    formImages: [],
    formParents: { sire: null, dam: null },
    formOrderCode: { hash: '', plain: '' },
    pendingParent: '',
    busy: false,
    message: null,
    view: 'loading',
    setupError: '',
    pinError: '',
    eventsBound: false
  };

  /* ---------- tiny helpers ---------- */
  function byId(id) {
    return document.getElementById(id);
  }

  function esc(value) {
    return window.MacApp.escapeHtml(value);
  }

  function fmt(value) {
    return window.MacApp.formatPrice(value);
  }

  function toast(message) {
    window.MacApp.toast(message);
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function genId(prefix) {
    var rand = Math.random().toString(36).slice(2, 6);
    return prefix + Date.now().toString(36) + rand;
  }

  function formatDateShort(value) {
    var s = String(value || '');
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + '.' + m[2] + '.' + m[3];
    return s;
  }

  function badgeClass(status) {
    if (status === '분양중' || status === '판매중') return 'badge-on';
    if (status === '예약중') return 'badge-reserved';
    return 'badge-done';
  }

  function encodePath(path) {
    return String(path).split('/').map(encodeURIComponent).join('/');
  }

  function emptyParents() {
    return { sire: null, dam: null };
  }

  function resetFormImages() {
    admin.formImages = [];
    admin.formParents = emptyParents();
    admin.formOrderCode = { hash: '', plain: '' };
    admin.pendingParent = '';
  }

  /* ---------- 전용 주문 코드·할인 코드 생성 ---------- */
  var CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; /* 0·O·1·I·L 제외 */

  function randomChars(count) {
    var arr = new Uint8Array(count);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(arr);
    } else {
      for (var i = 0; i < count; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    var out = '';
    for (var j = 0; j < count; j++) out += CODE_CHARS.charAt(arr[j] % CODE_CHARS.length);
    return out;
  }

  function generateOrderCode() {
    var s = randomChars(8);
    return 'MACAL-' + s.slice(0, 4) + '-' + s.slice(4, 8);
  }

  function generatePromoCode() {
    return 'MACAL-' + randomChars(4);
  }

  function adminGeckoId() {
    if (!admin.editing || admin.editing.kind !== 'gecko') return '';
    return admin.editing.id || admin.editing.pendingId || '';
  }

  function orderCodeBodyHtml() {
    var hash = admin.formOrderCode ? admin.formOrderCode.hash : '';
    var plain = admin.formOrderCode ? admin.formOrderCode.plain : '';
    var html = '<div class="oc-status-row">';
    if (hash) {
      html += '<span class="oc-badge is-set">코드 설정됨</span><span class="form-hint" style="margin:0">SHA-256 해시로 저장됩니다. 코드 원문은 다시 표시되지 않습니다.</span>';
    } else {
      html += '<span class="oc-badge">설정 안 됨</span><span class="form-hint" style="margin:0">비워 두면 기존처럼 누구나 바로 장바구니에 담을 수 있습니다.</span>';
    }
    html += '</div>';
    if (plain) {
      html += '<div class="oc-plain-box">' +
        '<p class="oc-plain-label">새 전용 코드 (지금 이 화면에서만 표시)</p>' +
        '<div class="oc-plain-row"><code id="ocPlainCode">' + esc(plain) + '</code>' +
        '<button class="btn-tiny" type="button" data-action="copy-ordercode">복사</button></div>' +
        '<p class="form-hint">저장하기 전에 복사해 두세요. 저장하면 해시만 남고 코드 원문은 사이트·catalog.json 어디에도 저장되지 않습니다.</p></div>';
    }
    html += '<div class="oc-actions">' +
      '<button class="btn-tiny is-accent" type="button" data-action="gen-ordercode">' + (hash ? '새 코드 재생성' : '전용 코드 자동 생성') + '</button>' +
      (hash ? '<button class="btn-tiny is-danger" type="button" data-action="clear-ordercode">코드 해제</button>' : '') +
      '</div>' +
      '<div class="oc-manual-row">' +
      '<input class="text-input" id="ocManualInput" type="text" placeholder="직접 입력 (예: MACAL-AB12-CD34)" autocapitalize="characters" autocomplete="off" spellcheck="false" maxlength="32" />' +
      '<button class="btn-tiny" type="button" data-action="apply-ordercode">입력한 코드로 설정</button>' +
      '</div>';
    return html;
  }

  function renderOrderCodeBody() {
    var el = byId('adminOrderCodeBody');
    if (el) el.innerHTML = orderCodeBodyHtml();
  }

  function generateAdminOrderCode() {
    var id = adminGeckoId();
    if (!id) return;
    var used = {};
    (admin.catalog.geckos || []).forEach(function (g) { if (g.orderCodeHash) used[g.orderCodeHash] = true; });
    var code = '';
    var hash = '';
    for (var tries = 0; tries < 6; tries++) {
      code = generateOrderCode();
      hash = window.MacApp.orderCodeHashFor(id, code);
      if (!used[hash]) break;
    }
    var manual = byId('ocManualInput');
    if (manual) manual.value = '';
    admin.formOrderCode = { hash: hash, plain: code };
    renderOrderCodeBody();
    toast('전용 코드를 생성했습니다. 복사해 두세요.');
  }

  function applyManualOrderCode() {
    var id = adminGeckoId();
    if (!id) return;
    var input = byId('ocManualInput');
    var raw = window.MacApp.normalizeCodeInput(input ? input.value : '');
    if (raw.length < 4) {
      toast('전용 코드는 4자 이상 입력해 주세요.');
      if (input) input.focus();
      return;
    }
    admin.formOrderCode = { hash: window.MacApp.orderCodeHashFor(id, raw), plain: raw };
    if (input) input.value = '';
    renderOrderCodeBody();
    toast('입력한 코드로 설정했습니다.');
  }

  function orderCodeSectionHtml(v) {
    var t = v.orderDiscountType || 'none';
    var val = t === 'none' ? '' : (v.orderDiscountValue || '');
    return '<div class="form-field span-2 admin-ordercode" id="adminOrderCode">' +
      '<label>전용 주문 코드 <span style="font-weight:400;color:var(--charcoal-55)">(선택 · 코드를 입력한 손님만 장바구니 담기·주문 가능)</span></label>' +
      '<div class="oc-box">' +
      '<p class="form-hint" style="margin-top:0">코드를 설정하면 공개 화면에서 <strong>가격은 그대로 보이고</strong>, 사장님에게 받은 코드를 입력한 손님만 장바구니에 담고 주문할 수 있습니다. 코드는 SHA-256 해시로만 저장되어 소스·catalog.json에 원문이 남지 않습니다.</p>' +
      '<div id="adminOrderCodeBody">' + orderCodeBodyHtml() + '</div>' +
      '<div class="admin-form-grid" style="margin-top:10px">' +
      '<div class="form-field"><label for="ocDiscountType">전용 코드 할인 방식</label>' +
      '<select class="select-input" id="ocDiscountType">' +
      '<option value="none"' + (t === 'none' ? ' selected' : '') + '>할인 없음</option>' +
      '<option value="amount"' + (t === 'amount' ? ' selected' : '') + '>정액 할인 (원)</option>' +
      '<option value="rate"' + (t === 'rate' ? ' selected' : '') + '>정률 할인 (%)</option>' +
      '</select></div>' +
      '<div class="form-field" id="ocDiscountValueField"' + (t === 'none' ? ' hidden' : '') + '>' +
      '<label for="ocDiscountValue" id="ocDiscountValueLabel">' + (t === 'rate' ? '할인율 (%)' : '할인 금액 (원)') + '</label>' +
      '<input class="text-input" id="ocDiscountValue" type="number" inputmode="numeric" min="0"' + (t === 'rate' ? ' max="100"' : '') + ' step="1" value="' + esc(val) + '" placeholder="' + (t === 'rate' ? '예: 10' : '예: 10000') + '" /></div>' +
      '</div>' +
      '<p class="form-hint">손님이 전용 코드를 입력하면 이 개체 가격에 할인이 바로 적용됩니다. 일반 할인 코드(톡방 할인)와 함께 적용된 경우, 전용 코드가 적용된 이 개체에는 일반 할인 코드를 중복 적용하지 않고 나머지 상품에만 적용합니다.</p>' +
      '</div></div>';
  }

  /* ---------- storage ---------- */
  function loadCfg() {
    try {
      var raw = localStorage.getItem(CFG_KEY);
      if (!raw) return null;
      var cfg = JSON.parse(raw);
      if (!cfg || !cfg.owner || !cfg.repo || !cfg.token) return null;
      if (!cfg.branch) cfg.branch = 'main';
      return cfg;
    } catch (e) {
      return null;
    }
  }

  function saveCfg(cfg) {
    try {
      localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
    } catch (e) {
      toast('브라우저 저장소를 사용할 수 없어 설정을 저장하지 못했어요.');
    }
  }

  function clearCfg() {
    try {
      localStorage.removeItem(CFG_KEY);
      sessionStorage.removeItem(SESSION_UNLOCK_KEY);
    } catch (e) { /* ignore */ }
  }

  /* ---------- PIN hashing ---------- */
  function toHex(buffer) {
    var bytes = new Uint8Array(buffer);
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      out += ('0' + bytes[i].toString(16)).slice(-2);
    }
    return out;
  }

  function simpleHash(str) {
    var h1 = 0xdeadbeef;
    var h2 = 0x41c6ce57;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return ('00000000' + (h2 >>> 0).toString(16)).slice(-8) + ('00000000' + (h1 >>> 0).toString(16)).slice(-8);
  }

  function hashPin(pin, salt) {
    var input = String(salt) + ':' + String(pin);
    if (window.crypto && window.crypto.subtle && window.TextEncoder) {
      try {
        var data = new TextEncoder().encode(input);
        return window.crypto.subtle.digest('SHA-256', data).then(function (buf) {
          return toHex(buf);
        }).catch(function () {
          return simpleHash(input);
        });
      } catch (e) {
        return Promise.resolve(simpleHash(input));
      }
    }
    return Promise.resolve(simpleHash(input));
  }

  function randomSalt() {
    if (window.crypto && window.crypto.getRandomValues) {
      var arr = new Uint8Array(8);
      window.crypto.getRandomValues(arr);
      return toHex(arr.buffer);
    }
    return String(Date.now()) + Math.random().toString(36).slice(2);
  }

  /* ---------- base64 utf-8 ---------- */
  function b64EncodeUtf8(text) {
    var bytes = new TextEncoder().encode(text);
    var binary = '';
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function b64DecodeUtf8(base64) {
    var clean = String(base64 || '').replace(/\s/g, '');
    var binary = atob(clean);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    if (window.TextDecoder) return new TextDecoder('utf-8').decode(bytes);
    return decodeURIComponent(escape(binary));
  }

  /* ---------- GitHub Contents API ---------- */
  function ghRequest(method, apiPath, body) {
    var url = 'https://api.github.com/repos/' + admin.cfg.owner + '/' + admin.cfg.repo + (apiPath ? '/' + apiPath : '');
    var headers = {
      'Authorization': 'Bearer ' + admin.cfg.token,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
    var opts = { method: method, headers: headers, cache: 'no-store' };
    if (body) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(url, opts).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = JSON.parse(text); } catch (e) { data = null; }
        if (!res.ok) {
          var msg = data && data.message ? data.message : ('GitHub 오류 (' + res.status + ')');
          var err = new Error(msg);
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }

  function ghGetFile(path) {
    return ghRequest('GET', 'contents/' + encodePath(path) + '?ref=' + encodeURIComponent(admin.cfg.branch)).then(function (data) {
      if (!data || typeof data.content !== 'string') throw new Error('파일 내용을 읽지 못했습니다: ' + path);
      return { text: b64DecodeUtf8(data.content), sha: data.sha, path: path };
    });
  }

  function ghPutFile(path, base64Content, message, sha) {
    var body = {
      message: message,
      content: base64Content,
      branch: admin.cfg.branch
    };
    if (sha) body.sha = sha;
    return ghRequest('PUT', 'contents/' + encodePath(path), body);
  }

  function ghPutText(path, text, message, sha) {
    return ghPutFile(path, b64EncodeUtf8(text), message, sha);
  }

  function ghDeleteFile(path, sha, message) {
    return ghRequest('DELETE', 'contents/' + encodePath(path), {
      message: message,
      sha: sha,
      branch: admin.cfg.branch
    });
  }

  function fetchLocalJson(path) {
    return fetch(path + '?v=' + Date.now(), { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('기본 파일을 불러오지 못했습니다: ' + path);
      return res.json();
    });
  }

  async function loadRemote() {
    try {
      var catFile = await ghGetFile('data/catalog.json');
      admin.shas.catalog = catFile.sha;
      admin.catalog = window.MacApp.normalizeCatalog(JSON.parse(catFile.text));
    } catch (err) {
      if (err.status === 404) {
        var localCat = await fetchLocalJson('data/catalog.json');
        admin.shas.catalog = null;
        admin.catalog = window.MacApp.normalizeCatalog(localCat);
      } else {
        throw err;
      }
    }
    try {
      var cfgFile = await ghGetFile('data/config.json');
      admin.shas.config = cfgFile.sha;
      admin.config = window.MacApp.normalizeConfig(JSON.parse(cfgFile.text));
    } catch (err2) {
      if (err2.status === 404) {
        var localCfg = await fetchLocalJson('data/config.json');
        admin.shas.config = null;
        admin.config = window.MacApp.normalizeConfig(localCfg);
      } else {
        throw err2;
      }
    }
  }

  async function saveCatalog(message) {
    admin.catalog.updatedAt = nowIso();
    var text = JSON.stringify(admin.catalog, null, 2) + '\n';
    try {
      var res = await ghPutText('data/catalog.json', text, message, admin.shas.catalog);
      if (res && res.content && res.content.sha) admin.shas.catalog = res.content.sha;
    } catch (err) {
      if (err.status === 409 || err.status === 422) {
        var latest = await ghGetFile('data/catalog.json');
        admin.shas.catalog = latest.sha;
        var res2 = await ghPutText('data/catalog.json', text, message, admin.shas.catalog);
        if (res2 && res2.content && res2.content.sha) admin.shas.catalog = res2.content.sha;
      } else {
        throw err;
      }
    }
    if (window.MacApp && typeof window.MacApp.refreshData === 'function') {
      window.MacApp.refreshData();
    }
  }

  async function saveConfig(message) {
    admin.config.updatedAt = nowIso();
    var text = JSON.stringify(admin.config, null, 2) + '\n';
    try {
      var res = await ghPutText('data/config.json', text, message, admin.shas.config);
      if (res && res.content && res.content.sha) admin.shas.config = res.content.sha;
    } catch (err) {
      if (err.status === 409 || err.status === 422) {
        var latest = await ghGetFile('data/config.json');
        admin.shas.config = latest.sha;
        var res2 = await ghPutText('data/config.json', text, message, admin.shas.config);
        if (res2 && res2.content && res2.content.sha) admin.shas.config = res2.content.sha;
      } else {
        throw err;
      }
    }
    if (window.MacApp && typeof window.MacApp.refreshData === 'function') {
      window.MacApp.refreshData();
    }
  }

  /* ---------- image compression ---------- */
  function compressImage(file, maxSize, quality) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('파일을 읽지 못했습니다.')); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('이미지 파일이 아닙니다: ' + file.name)); };
        img.onload = function () {
          var w = img.naturalWidth || img.width;
          var h = img.naturalHeight || img.height;
          if (!w || !h) { reject(new Error('이미지 크기를 확인할 수 없습니다.')); return; }
          var scale = Math.min(1, maxSize / Math.max(w, h));
          var cw = Math.max(1, Math.round(w * scale));
          var ch = Math.max(1, Math.round(h * scale));
          var canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          var ctx = canvas.getContext('2d');
          ctx.fillStyle = '#F7F6F2';
          ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, 0, 0, cw, ch);
          var dataUrl = canvas.toDataURL('image/jpeg', quality || 0.82);
          resolve({ dataUrl: dataUrl, width: cw, height: ch });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    var remaining = 12 - admin.formImages.length;
    if (remaining <= 0) {
      toast('사진은 최대 12장까지 올릴 수 있어요.');
      return;
    }
    if (files.length > remaining) {
      toast('사진은 최대 12장까지 올릴 수 있어 남은 ' + remaining + '장만 추가합니다.');
      files = files.slice(0, remaining);
    }
    for (var i = 0; i < files.length; i++) {
      try {
        var result = await compressImage(files[i], 1200, 0.82);
        admin.formImages.push({ type: 'new', dataUrl: result.dataUrl, name: files[i].name });
      } catch (err) {
        toast(err && err.message ? err.message : '이미지를 처리하지 못했습니다.');
      }
    }
    renderImageTiles();
  }

  /* ---------- admin view: setup / pin ---------- */
  function viewSetupHtml() {
    return '<div class="admin-wrap"><div class="admin-setup">' +
      '<div class="admin-head"><div>' +
      '<h1 class="admin-title">마칼리도니아 관리자</h1>' +
      '<p class="admin-subtitle">분양 개체·용품 등록과 주문 설정은 이곳에서 합니다. 고객 화면과 같은 데이터를 사용합니다.</p>' +
      '</div><button class="btn-tiny" type="button" data-action="back-to-site">← 사이트로</button></div>' +
      '<div class="admin-card">' +
      '<h3>GitHub 연결</h3>' +
      '<p>사이트가 올라간 GitHub 저장소와 Fine-grained 토큰을 입력해 주세요. 토큰은 이 브라우저(localStorage)에만 저장되며 사이트 코드에는 포함되지 않습니다.</p>' +
      '<ol class="admin-steps">' +
      '<li>GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → <strong>Generate new token</strong></li>' +
      '<li>Repository access → <strong>Only select repositories</strong> → 마칼리도니아 저장소 선택</li>' +
      '<li>Permissions → Repository permissions → <strong>Contents: Read and write</strong> (Metadata는 자동 Read-only)</li>' +
      '<li>생성된 토큰을 아래에 붙여넣기</li>' +
      '</ol>' +
      '<form id="setupForm" novalidate>' +
      '<div class="form-field"><label for="setupRepo">저장소 (owner/repo)<span class="req">*</span></label>' +
      '<input class="text-input" id="setupRepo" type="text" placeholder="예: macalidonia/macalidonia.github.io" autocapitalize="off" autocomplete="off" spellcheck="false" required /></div>' +
      '<div class="form-field"><label for="setupBranch">브랜치</label>' +
      '<input class="text-input" id="setupBranch" type="text" value="main" autocapitalize="off" autocomplete="off" spellcheck="false" /></div>' +
      '<div class="form-field"><label for="setupToken">Fine-grained personal access token<span class="req">*</span></label>' +
      '<input class="text-input" id="setupToken" type="password" placeholder="github_pat_..." autocapitalize="off" autocomplete="off" spellcheck="false" required /></div>' +
      '<div class="form-row-2">' +
      '<div class="form-field"><label for="setupPin">관리자 PIN (선택)</label>' +
      '<input class="text-input" id="setupPin" type="password" inputmode="numeric" maxlength="8" placeholder="4~8자리 숫자" autocomplete="new-password" />' +
      '<p class="form-hint">설정하면 관리자 화면에 들어갈 때 PIN을 묻습니다.</p></div>' +
      '<div class="form-field"><label for="setupPin2">관리자 PIN 확인</label>' +
      '<input class="text-input" id="setupPin2" type="password" inputmode="numeric" maxlength="8" placeholder="한 번 더 입력" autocomplete="new-password" /></div>' +
      '</div>' +
      '<div id="setupError" class="form-error"' + (admin.setupError ? '' : ' hidden') + '>' + esc(admin.setupError) + '</div>' +
      '<div class="modal-actions"><button class="btn btn-primary btn-block" type="submit" id="setupSubmitBtn">GitHub 연결하기</button></div>' +
      '</form>' +
      '<p class="admin-note">연결이 안 되면 저장소 이름·토큰 권한(Contents: Read and write)·저장소 선택을 확인해 주세요. 저장소는 공개(public)여야 GitHub Pages 무료 호스팅이 됩니다.</p>' +
      '</div>' +
      '</div></div>';
  }

  function viewPinHtml() {
    return '<div class="admin-wrap"><div class="admin-setup">' +
      '<div class="admin-head"><div>' +
      '<h1 class="admin-title">관리자 잠금</h1>' +
      '<p class="admin-subtitle">' + esc(admin.cfg.owner + '/' + admin.cfg.repo) + ' 에 연결되어 있습니다.</p>' +
      '</div><button class="btn-tiny" type="button" data-action="back-to-site">← 사이트로</button></div>' +
      '<div class="admin-card">' +
      '<h3>관리자 PIN 입력</h3>' +
      '<form id="pinForm" novalidate>' +
      '<div class="form-field"><label for="pinInput">PIN</label>' +
      '<input class="text-input" id="pinInput" type="password" inputmode="numeric" maxlength="8" autocomplete="off" placeholder="PIN 입력" required /></div>' +
      '<div id="pinError" class="form-error"' + (admin.pinError ? '' : ' hidden') + '>' + esc(admin.pinError) + '</div>' +
      '<div class="modal-actions"><button class="btn btn-primary btn-block" type="submit">잠금 해제</button>' +
      '<button class="btn-link" type="button" data-action="disconnect">이 브라우저의 연결 정보 삭제</button></div>' +
      '</form>' +
      '</div>' +
      '</div></div>';
  }

  /* ---------- admin view: dashboard ---------- */
  function messageHtml() {
    if (!admin.message) return '';
    return '<div class="admin-msg ' + (admin.message.type === 'ok' ? 'is-ok' : 'is-err') + '">' + esc(admin.message.text) + '</div>';
  }

  function tabsHtml() {
    var tabs = [
      { id: 'geckos', label: '분양', count: admin.catalog.geckos.length },
      { id: 'supplies', label: '용품', count: admin.catalog.supplies.length },
      { id: 'config', label: '주문·설정', count: null },
      { id: 'account', label: '연결', count: null }
    ];
    var html = '<div class="admin-tabs" role="tablist">';
    tabs.forEach(function (t) {
      html += '<button class="admin-tab' + (admin.tab === t.id ? ' is-active' : '') + '" type="button" role="tab" aria-selected="' + (admin.tab === t.id ? 'true' : 'false') + '" data-action="tab" data-tab="' + t.id + '">' +
        t.label + (t.count !== null ? '<span class="admin-tab-count">' + t.count + '</span>' : '') + '</button>';
    });
    html += '</div>';
    return html;
  }

  function statusOptions(kind, selected) {
    var list = kind === 'gecko' ? GECKO_STATUS : SUPPLY_STATUS;
    return list.map(function (s) {
      return '<option value="' + esc(s) + '"' + (s === selected ? ' selected' : '') + '>' + esc(s) + '</option>';
    }).join('');
  }

  function choiceRowHtml(choice) {
    var c = choice || { label: '', priceDelta: 0 };
    return '<div class="admin-choice-row">' +
      '<input class="text-input" type="text" data-choice-label placeholder="선택지 (예: 직접 수령)" value="' + esc(c.label) + '" />' +
      '<input class="num-input" type="number" inputmode="numeric" step="100" data-choice-delta placeholder="0" title="가격 조정 (원)" value="' + esc(c.priceDelta || 0) + '" />' +
      '<button type="button" class="icon-btn" data-action="remove-choice" aria-label="선택지 삭제">×</button>' +
      '</div>';
  }

  function optionGroupHtml(group) {
    var g = group || { name: '', required: true, choices: [{ label: '', priceDelta: 0 }, { label: '', priceDelta: 0 }] };
    var choices = (g.choices && g.choices.length) ? g.choices : [{ label: '', priceDelta: 0 }];
    var rows = choices.map(choiceRowHtml).join('');
    return '<div class="admin-option-group" data-option-group>' +
      '<div class="admin-option-head">' +
      '<input class="text-input" type="text" data-opt-name placeholder="옵션 그룹 이름 (예: 수령방식)" value="' + esc(g.name) + '" />' +
      '<label class="admin-option-required"><input type="checkbox" data-opt-required' + (g.required !== false ? ' checked' : '') + ' /> 필수</label>' +
      '<button type="button" class="icon-btn" data-action="remove-option-group" aria-label="옵션 그룹 삭제">×</button>' +
      '</div>' +
      '<div class="admin-choice-labels"><span>선택지 이름</span><span style="text-align:right">가격 조정(원)</span><span></span></div>' +
      '<div data-opt-choices>' + rows + '</div>' +
      '<button type="button" class="btn-tiny admin-option-add" data-action="add-choice">+ 선택지 추가</button>' +
      '</div>';
  }

  function optionsBuilderHtml(options) {
    var list = options || [];
    return list.map(optionGroupHtml).join('');
  }

  function imageTilesInnerHtml() {
    var html = '';
    admin.formImages.forEach(function (img, idx) {
      var src = img.type === 'existing' ? img.path : img.dataUrl;
      html += '<div class="admin-image-tile' + (idx === 0 ? ' is-main' : '') + '">' +
        '<img src="' + esc(src) + '" alt="" />' +
        (idx === 0 ? '<span class="admin-image-main-tag">대표</span>' : '') +
        '<div class="admin-image-tile-actions">' +
        (idx > 0
          ? '<button type="button" data-action="main-image" data-img-index="' + idx + '">대표로</button>'
          : '<span></span>') +
        '<button type="button" data-action="remove-image" data-img-index="' + idx + '">삭제</button>' +
        '</div>' +
        '</div>';
    });
    html += '<button type="button" class="admin-image-add" data-action="pick-image">+ 사진 추가<span style="font-weight:400;font-size:.64rem">최대 1200px 자동 압축</span></button>';
    return html;
  }

  function renderImageTiles() {
    var wrap = byId('adminImageTiles');
    if (!wrap) return;
    wrap.innerHTML = imageTilesInnerHtml();
  }

  /* ---------- 부모개체(부개체·모개체) 사진 ---------- */
  function parentImageSrc(entry) {
    if (!entry) return '';
    return entry.type === 'existing' ? entry.path : entry.dataUrl;
  }

  function parentPhotoTileHtml(key, label) {
    var src = parentImageSrc(admin.formParents[key]);
    var body;
    if (src) {
      body = '<img src="' + esc(src) + '" alt="" />' +
        '<div class="parent-photo-actions">' +
        '<button type="button" class="parent-photo-btn" data-action="pick-parent-image" data-parent="' + key + '">변경</button>' +
        '<button type="button" class="parent-photo-btn is-danger" data-action="remove-parent-image" data-parent="' + key + '">삭제</button>' +
        '</div>';
    } else {
      body = '<button type="button" class="parent-photo-add" data-action="pick-parent-image" data-parent="' + key + '">+ 사진 선택<span>등록 안 함</span></button>';
    }
    return '<div class="parent-photo-tile' + (src ? ' has-image' : '') + '" data-parent-tile="' + key + '">' +
      '<span class="parent-photo-label">' + label + '</span>' +
      body +
      '</div>';
  }

  function parentTilesInnerHtml() {
    return parentPhotoTileHtml('sire', '부개체') + parentPhotoTileHtml('dam', '모개체');
  }

  function renderParentTiles() {
    var wrap = byId('adminParentTiles');
    if (!wrap) return;
    wrap.innerHTML = parentTilesInnerHtml();
  }

  async function handleParentFile(file) {
    var key = admin.pendingParent;
    admin.pendingParent = '';
    if (!key || (key !== 'sire' && key !== 'dam') || !file) return;
    try {
      var result = await compressImage(file, 1200, 0.82);
      admin.formParents[key] = { type: 'new', dataUrl: result.dataUrl, name: file.name };
      renderParentTiles();
    } catch (err) {
      toast(err && err.message ? err.message : '이미지를 처리하지 못했습니다.');
    }
  }

  async function uploadParentImage(key, id, name) {
    var cur = admin.formParents[key];
    if (!cur) return '';
    if (cur.type === 'existing') return cur.path;
    var comma = cur.dataUrl.indexOf(',');
    var base64 = cur.dataUrl.slice(comma + 1);
    var filename = 'images/' + id + '-' + key + '-' + Date.now() + '.jpg';
    await ghPutFile(filename, base64, 'Upload ' + key + ' image: ' + name, null);
    admin.formParents[key] = { type: 'existing', path: filename };
    renderParentTiles();
    return filename;
  }

  function categoryChecksHtml(v) {
    var cats = (admin.config && Array.isArray(admin.config.morphCategories)) ? admin.config.morphCategories : [];
    if (!cats.length) {
      return '<p class="form-hint" style="margin-top:0">등록된 모프 카테고리가 없습니다. [분양] 탭 위의 <strong>모프 카테고리</strong>에서 먼저 추가해 주세요.</p>';
    }
    var selected = window.MacApp.morphCategoriesFor(v, cats);
    var html = '<div class="cat-check-grid">' + cats.map(function (cat) {
      return '<label class="cat-check"><input type="checkbox" data-gecko-cat value="' + esc(cat) + '"' +
        (selected.indexOf(cat) >= 0 ? ' checked' : '') + ' /> <span>' + esc(cat) + '</span></label>';
    }).join('') + '</div>';
    html += '<p class="form-hint">모프 단어와 일치하는 카테고리는 자동으로 체크됩니다. 고객 화면에서 이 카테고리 칩으로 개체를 찾을 수 있습니다.</p>';
    return html;
  }

  function itemFormHtml(kind) {
    var editing = admin.editing;
    var isNew = !editing.id;
    var item = null;
    if (!isNew) {
      item = findItem(kind, editing.id);
      if (!item) {
        admin.editing = null;
        resetFormImages();
        return '';
      }
    }
    var v = item || (kind === 'gecko'
      ? { name: '', morph: '', sex: '미구분', status: '분양중', pinned: false, hatchDate: '', weight: '', father: '', mother: '', price: '', options: [], description: '', orderCodeHash: '', orderDiscountType: 'none', orderDiscountValue: 0 }
      : { name: '', status: '판매중', price: '', options: [], description: '' });

    var html = '<form id="itemForm" data-kind="' + kind + '" novalidate>' +
      '<div class="admin-card">' +
      '<div class="admin-head" style="margin-bottom:12px"><div>' +
      '<h3 style="margin-bottom:2px">' + (kind === 'gecko' ? '분양 개체' : '용품') + (isNew ? ' 추가' : ' 수정') + '</h3>' +
      '<p class="admin-subtitle">' + (isNew ? '저장하면 고객 화면에 바로 올라갑니다.' : '수정 내용은 저장 후 1분 안에 사이트에 반영됩니다.') + '</p>' +
      '</div><button class="btn-tiny" type="button" data-action="cancel-edit">← 목록으로</button></div>' +
      '<div class="admin-form-grid">' +
      '<div class="form-field"><label for="fName">이름(개체명)<span class="req">*</span></label>' +
      '<input class="text-input" id="fName" type="text" value="' + esc(v.name) + '" placeholder="' + (kind === 'gecko' ? '예: 듀메' : '예: 크레스티드 게코 사육장') + '" required /></div>' +
      '<div class="form-field"><label for="fPrice">' + (kind === 'gecko' ? '분양가' : '기본 가격') + ' (원)<span class="req">*</span></label>' +
      '<input class="text-input" id="fPrice" type="number" inputmode="numeric" min="0" step="1" value="' + esc(v.price === 0 && isNew ? '' : v.price) + '" placeholder="예: 150000" required /></div>';

    if (kind === 'gecko') {
      html += '<div class="form-field"><label for="fMorph">모프</label>' +
        '<input class="text-input" id="fMorph" type="text" value="' + esc(v.morph) + '" placeholder="예: 논릴리" /></div>' +
        '<div class="form-field span-2"><label>모프 카테고리 <span style="font-weight:400;color:var(--charcoal-55)">(분양 상단 필터 · 여러 개 선택 가능)</span></label>' +
        categoryChecksHtml(v) +
        '</div>' +
        '<div class="form-field"><label for="fSex">성별</label>' +
        '<select class="select-input" id="fSex">' +
        ['미구분', '암컷', '수컷'].map(function (s) {
          return '<option value="' + s + '"' + (v.sex === s ? ' selected' : '') + '>' + s + '</option>';
        }).join('') + '</select></div>' +
        '<div class="form-field"><label for="fHatch">해칭일</label>' +
        '<input class="text-input" id="fHatch" type="date" value="' + esc(v.hatchDate) + '" /></div>' +
        '<div class="form-field"><label for="fWeight">체중 (g)</label>' +
        '<input class="text-input" id="fWeight" type="number" inputmode="decimal" min="0" step="0.1" value="' + esc(v.weight) + '" placeholder="예: 16.6" /></div>' +
        '<div class="form-field"><label for="fFather">부개체</label>' +
        '<input class="text-input" id="fFather" type="text" value="' + esc(v.father) + '" placeholder="예: 듀크" /></div>' +
        '<div class="form-field"><label for="fMother">모개체</label>' +
        '<input class="text-input" id="fMother" type="text" value="' + esc(v.mother) + '" placeholder="예: 메리" /></div>' +
        '<div class="form-field"><label for="fStatus">분양 상태</label>' +
        '<select class="select-input" id="fStatus">' + statusOptions('gecko', v.status) + '</select></div>' +
        '<div class="form-field"><label class="check-row" for="fPinned"><input type="checkbox" id="fPinned"' + (v.pinned ? ' checked' : '') + ' /> <span>상단 고정 <span style="font-weight:400;color:var(--charcoal-55);font-size:.74rem">(고객 분양 목록 맨 앞에 표시)</span></span></label></div>' +
        orderCodeSectionHtml(v);
    } else {
      html += '<div class="form-field"><label for="fStatus">판매 상태</label>' +
        '<select class="select-input" id="fStatus">' + statusOptions('supply', v.status) + '</select></div>';
    }

    html += '<div class="form-field span-2"><label>사진 <span style="font-weight:400;color:var(--charcoal-55)">(첫 번째 사진이 대표 사진 · 최대 12장)</span></label>' +
      '<div id="adminImageTiles" class="admin-image-tiles">' + imageTilesInnerHtml() + '</div>' +
      '<input type="file" id="adminFileInput" accept="image/*" multiple hidden />' +
      '<p class="form-hint">사진은 선택하면 자동으로 최대 1200px · JPEG로 압축되어 저장됩니다.</p></div>' +

      (kind === 'gecko'
        ? '<div class="form-field span-2"><label>부모개체 사진 <span style="font-weight:400;color:var(--charcoal-55)">(선택 · 부개체·모개체 각 1장)</span></label>' +
          '<div id="adminParentTiles" class="parent-photo-tiles">' + parentTilesInnerHtml() + '</div>' +
          '<input type="file" id="adminParentFileInput" accept="image/*" hidden />' +
          '<p class="form-hint">등록한 부개체·모개체 사진은 고객 화면 개체 상세에서 함께 보입니다. 선택하면 최대 1200px · JPEG로 압축됩니다.</p></div>'
        : '') +

      '<div class="form-field span-2"><label>옵션 설정 <span style="font-weight:400;color:var(--charcoal-55)">(선택사항)</span></label>' +
      '<div id="adminOptions">' + optionsBuilderHtml(v.options) + '</div>' +
      '<button type="button" class="btn-tiny admin-option-add" data-action="add-option-group">+ 옵션 그룹 추가</button>' +
      '<p class="form-hint">' + (kind === 'gecko'
        ? '예: 옵션 그룹 "수령방식" → 선택지 "직접 수령"(0), "택배 발송"(+4,000)'
        : '예: 옵션 그룹 "용량" → 선택지 "100g"(0), "250g"(+5,000)') + ' · 가격 조정은 원 단위(+/-)입니다.</p></div>' +

      '<div class="form-field span-2"><label for="fDesc">설명</label>' +
      '<textarea class="textarea-input" id="fDesc" rows="4" placeholder="개체·용품 설명을 입력해 주세요.">' + esc(v.description) + '</textarea></div>' +
      '</div>' +
      '<div id="itemError" class="form-error" hidden></div>' +
      '<div id="itemBusy" class="admin-busy-text" hidden></div>' +
      '<div class="admin-form-actions">' +
      '<button class="btn btn-primary" type="submit" id="itemSaveBtn">' + (isNew ? '등록하기' : '수정 저장') + '</button>' +
      '<button class="btn btn-outline" type="button" data-action="cancel-edit">취소</button>' +
      '</div>' +
      '</div>' +
      '</form>';
    return html;
  }

  function itemListHtml(kind) {
    var list = kind === 'gecko' ? admin.catalog.geckos : admin.catalog.supplies;
    var label = kind === 'gecko' ? '분양 개체' : '용품';
    var html = '<div class="admin-toolbar">' +
      '<p class="admin-toolbar-note">' + (kind === 'gecko'
        ? "고객 화면의 '분양' 섹션에 표시됩니다. 상태 버튼으로 분양중 → 예약중 → 분양완료를 빠르게 바꿀 수 있어요."
        : "고객 화면의 '용품' 섹션에 표시됩니다. 상태 버튼으로 판매중 ↔ 품절을 빠르게 바꿀 수 있어요.") + '</p>' +
      '<button class="btn btn-small btn-primary" type="button" data-action="new-item" data-kind="' + kind + '">+ ' + label + ' 추가</button>' +
      '</div>';

    if (kind === 'gecko') html += morphCategoriesCardHtml();

    if (list.length === 0) {
      html += '<div class="admin-card" style="text-align:center;padding:30px 16px">' +
        '<p style="font-size:.88rem;color:var(--charcoal-68)">아직 등록된 ' + label + '가 없어요.<br>위의 <strong>+ ' + label + ' 추가</strong> 버튼으로 첫 ' + label + '를 올려 주세요.</p>' +
        '</div>';
      return html;
    }

    html += '<div class="admin-list">';
    list.forEach(function (item) {
      var img = item.images && item.images.length ? item.images[0] : '';
      var thumb = img
        ? '<img src="' + esc(img) + '" alt="" />'
        : '<img class="is-logo" src="assets/logo-symbol.png" alt="" />';
      var statuses = kind === 'gecko' ? GECKO_STATUS : SUPPLY_STATUS;
      var idx = statuses.indexOf(item.status);
      var nextStatus = statuses[(idx + 1) % statuses.length];
      var sub;
      var pinned = kind === 'gecko' && item.pinned === true;
      if (kind === 'gecko') {
        sub = [item.morph, item.sex, item.hatchDate ? formatDateShort(item.hatchDate) : '', item.weight !== '' ? item.weight + 'g' : '', fmt(item.price)]
          .filter(Boolean).join(' · ');
        var cats = window.MacApp.morphCategoriesFor(item, (admin.config && admin.config.morphCategories) || []);
        if (cats.length) sub += ' · 카테고리 ' + cats.join('·');
        if (kind === 'gecko' && item.orderCodeHash) {
          sub += ' · 전용코드' + (item.orderDiscountType === 'amount' && item.orderDiscountValue > 0 ? ' (' + fmt(item.orderDiscountValue) + ' 할인)' : item.orderDiscountType === 'rate' && item.orderDiscountValue > 0 ? ' (' + item.orderDiscountValue + '% 할인)' : '');
        }
      } else {
        sub = fmt(item.price) + ' · ' + (item.options.length ? '옵션 ' + item.options.length + '개' : '옵션 없음') +
          (item.description ? ' · ' + item.description.slice(0, 26) : '');
      }
      html += '<div class="admin-item' + (pinned ? ' is-pinned' : '') + '">' +
        '<div class="admin-item-thumb">' + thumb + '</div>' +
        '<div class="admin-item-info">' +
        '<div class="admin-item-name">' + esc(item.name) + ' <span class="admin-pill ' + badgeClass(item.status) + '">' + esc(item.status) + '</span>' +
        (pinned ? ' <span class="admin-pill admin-pill-pin">상단 고정</span>' : '') +
        (kind === 'gecko' && item.orderCodeHash ? ' <span class="admin-pill admin-pill-code">전용코드</span>' : '') + '</div>' +
        '<div class="admin-item-sub">' + esc(sub) + '</div>' +
        '</div>' +
        '<div class="admin-item-actions">' +
        (kind === 'gecko'
          ? '<button class="btn-tiny' + (pinned ? ' is-pinned' : '') + '" type="button" data-action="toggle-pin" data-kind="gecko" data-id="' + esc(item.id) + '" aria-pressed="' + (pinned ? 'true' : 'false') + '" title="' + (pinned ? '상단 고정 해제' : '고객 분양 목록 맨 앞에 고정') + '">' + (pinned ? '고정 해제' : '상단 고정') + '</button>'
          : '') +
        '<button class="btn-tiny is-accent" type="button" data-action="quick-status" data-kind="' + kind + '" data-id="' + esc(item.id) + '" title="상태를 ' + esc(nextStatus) + '(으)로 바꾸기">→ ' + esc(nextStatus) + '</button>' +
        '<button class="btn-tiny" type="button" data-action="edit-item" data-kind="' + kind + '" data-id="' + esc(item.id) + '">수정</button>' +
        '<button class="btn-tiny is-danger" type="button" data-action="delete-item" data-kind="' + kind + '" data-id="' + esc(item.id) + '">삭제</button>' +
        '</div>' +
        '</div>';
    });
    html += '</div>';
    return html;
  }

  function morphCategoriesCardHtml() {
    var cats = admin.config && Array.isArray(admin.config.morphCategories) ? admin.config.morphCategories : [];
    var body;
    if (!cats.length) {
      body = '<p class="form-hint" style="margin-top:0">아직 모프 카테고리가 없습니다. 아래에 첫 카테고리를 추가해 주세요.</p>';
    } else {
      body = '<ul class="morph-cat-list">' + cats.map(function (cat, idx) {
        var count = (admin.catalog.geckos || []).filter(function (g) {
          return window.MacApp.morphCategoriesFor(g, cats).indexOf(cat) >= 0;
        }).length;
        var isFirst = idx === 0;
        var isLast = idx === cats.length - 1;
        return '<li class="morph-cat-item">' +
          '<span class="morph-cat-move">' +
          '<button class="icon-btn morph-move-btn" type="button" data-action="move-morph-category" data-name="' + esc(cat) + '" data-dir="-1" aria-label="' + esc(cat) + ' 카테고리 위로 이동" title="앞으로 (위로)"' + (isFirst || admin.busy ? ' disabled' : '') + '>↑</button>' +
          '<button class="icon-btn morph-move-btn" type="button" data-action="move-morph-category" data-name="' + esc(cat) + '" data-dir="1" aria-label="' + esc(cat) + ' 카테고리 아래로 이동" title="뒤로 (아래로)"' + (isLast || admin.busy ? ' disabled' : '') + '>↓</button>' +
          '</span>' +
          '<span class="morph-cat-name">' + esc(cat) + '</span>' +
          '<span class="morph-cat-count">' + count + '개체</span>' +
          '<button class="icon-btn" type="button" data-action="remove-morph-category" data-name="' + esc(cat) + '" aria-label="' + esc(cat) + ' 모프 카테고리 삭제">×</button>' +
          '</li>';
      }).join('') + '</ul>';
    }
    return '<div class="admin-card" id="morphCategoryCard">' +
      '<h3 style="margin-bottom:4px">모프 카테고리</h3>' +
      '<p class="form-hint" style="margin-top:0">고객 분양 목록 상단의 모프 필터 칩입니다. <strong>↑·↓ 버튼</strong>으로 순서를 바꾸면 바꾼 순서 그대로 고객 화면에 반영되며, 개체별로 해당 카테고리를 지정할 수 있습니다.</p>' +
      body +
      '<div class="morph-cat-add">' +
      '<input class="text-input" id="morphCatInput" type="text" maxlength="20" placeholder="새 카테고리 (예: 릴리화이트)" autocapitalize="off" autocomplete="off" spellcheck="false" />' +
      '<button class="btn btn-small btn-outline" type="button" data-action="add-morph-category">추가</button>' +
      '</div>' +
      '</div>';
  }

  function configTabHtml() {
    var c = admin.config;
    var webhook = c.orderWebhookUrl || '';
    var placeholderMode = !window.MacApp.isWebhookConfigured(webhook);
    return '<form id="configForm" novalidate>' +
      '<div class="admin-card">' +
      '<h3>주문 알림 설정</h3>' +
      '<div class="form-field"><label for="cfgWebhook">주문 알림 웹훅 URL (Google Apps Script)</label>' +
      '<input class="text-input" id="cfgWebhook" type="url" value="' + esc(webhook) + '" placeholder="https://script.google.com/macros/s/.../exec" autocapitalize="off" autocomplete="off" spellcheck="false" />' +
      '<p class="form-hint">Apps Script 웹 앱을 배포해 나온 URL을 넣으면 주문 즉시 구글 시트에 기록되고 Gmail 알림이 발송됩니다. 비워 두면 주문 내역을 복사해 오픈채팅으로 보내는 방식으로 안내합니다. ' +
      (placeholderMode ? '<strong style="color:var(--charcoal)">현재는 자동 접수 미연결 상태입니다.</strong>' : '<strong style="color:var(--forest)">자동 접수 연결됨.</strong>') + '</p></div>' +
      '<div class="form-field"><label for="cfgOpenChat">카카오톡 오픈채팅방 URL (분양·용품·케어)</label>' +
      '<input class="text-input" id="cfgOpenChat" type="url" value="' + esc(c.openChatUrl) + '" autocapitalize="off" autocomplete="off" spellcheck="false" /></div>' +
      '<div class="form-field"><label for="cfgDirectChat">대표 오픈톡 URL (그 외 문의)</label>' +
      '<input class="text-input" id="cfgDirectChat" type="url" value="' + esc(c.directChatUrl) + '" autocapitalize="off" autocomplete="off" spellcheck="false" /></div>' +
      '</div>' +
      '<div class="admin-card">' +
      '<h3>입금 계좌 · 안내 문구</h3>' +
      '<div class="admin-form-grid">' +
      '<div class="form-field"><label for="cfgBank">은행</label>' +
      '<input class="text-input" id="cfgBank" type="text" value="' + esc(c.bank.bankName) + '" /></div>' +
      '<div class="form-field"><label for="cfgAccount">계좌번호</label>' +
      '<input class="text-input" id="cfgAccount" type="text" inputmode="numeric" value="' + esc(c.bank.accountNumber) + '" /></div>' +
      '<div class="form-field"><label for="cfgHolder">예금주</label>' +
      '<input class="text-input" id="cfgHolder" type="text" value="' + esc(c.bank.accountHolder) + '" /></div>' +
      '<div class="form-field"><label for="cfgNotice">입금자명 안내 문구</label>' +
      '<input class="text-input" id="cfgNotice" type="text" value="' + esc(c.orderNotice) + '" /></div>' +
      '<div class="form-field span-2"><label for="cfgPickup">직접 수령 안내 문구</label>' +
      '<input class="text-input" id="cfgPickup" type="text" value="' + esc(c.pickupNote) + '" /></div>' +
      '<div class="form-field span-2"><label for="cfgMethods">수령 방법 목록 <span style="font-weight:400;color:var(--charcoal-55)">(쉼표로 구분)</span></label>' +
      '<input class="text-input" id="cfgMethods" type="text" value="' + esc((c.deliveryMethods || []).join(', ')) + '" /></div>' +
      '</div>' +
      '<div class="admin-card">' +
      '<h3>할인 코드 · 배송비</h3>' +
      '<div class="admin-form-grid">' +
      '<div class="form-field"><label for="cfgPromoCode">할인 코드</label>' +
      '<div class="promo-row" style="gap:6px"><input class="text-input" id="cfgPromoCode" type="text" value="' + esc(c.promo.code) + '" autocapitalize="characters" autocomplete="off" spellcheck="false" />' +
      '<button class="btn-tiny" type="button" data-action="gen-promocode">자동 생성</button>' +
      '<button class="btn-tiny" type="button" data-action="copy-promocode">복사</button></div>' +
      '<p class="form-hint">대소문자 구분 없이 비교합니다. 코드는 오픈채팅방 공지에만 안내해 주세요.</p></div>' +
      '<div class="form-field"><label for="cfgPromoType">할인 방식</label>' +
      '<select class="select-input" id="cfgPromoType">' +
      '<option value="rate"' + (c.promo.type !== 'amount' ? ' selected' : '') + '>정률 할인 (%)</option>' +
      '<option value="amount"' + (c.promo.type === 'amount' ? ' selected' : '') + '>정액 할인 (원)</option>' +
      '</select></div>' +
      '<div class="form-field" id="cfgPromoRateField"' + (c.promo.type === 'amount' ? ' hidden' : '') + '><label for="cfgPromoRate">할인율 (%)</label>' +
      '<input class="text-input" id="cfgPromoRate" type="number" min="1" max="100" step="1" value="' + esc(c.promo.rate) + '" /></div>' +
      '<div class="form-field" id="cfgPromoAmountField"' + (c.promo.type === 'amount' ? '' : ' hidden') + '><label for="cfgPromoAmount">할인 금액 (원)</label>' +
      '<input class="text-input" id="cfgPromoAmount" type="number" min="0" step="100" value="' + esc(c.promo.amount || 0) + '" /></div>' +
      '<div class="form-field"><label for="cfgPromoTarget">할인 대상</label>' +
      '<select class="select-input" id="cfgPromoTarget">' +
      '<option value="all"' + (c.promo.target === 'all' ? ' selected' : '') + '>분양 + 용품 전체</option>' +
      '<option value="gecko"' + (c.promo.target === 'gecko' ? ' selected' : '') + '>분양만</option>' +
      '<option value="supply"' + (c.promo.target === 'supply' ? ' selected' : '') + '>용품만</option>' +
      '</select></div>' +
      '<div class="form-field"><label for="cfgPromoLabel">할인 안내 문구</label>' +
      '<input class="text-input" id="cfgPromoLabel" type="text" value="' + esc(c.promo.label) + '" /></div>' +
      '<div class="form-field span-2"><label class="check-row" style="margin-top:4px"><input type="checkbox" id="cfgPromoEnabled"' + (c.promo.enabled ? ' checked' : '') + ' /> 할인 코드 사용</label>' +
      '<p class="form-hint">배송비에는 할인이 적용되지 않습니다.</p></div>' +
      '<div class="form-field"><label for="cfgSupplyFee">용품 기본 배송료 (원)</label>' +
      '<input class="text-input" id="cfgSupplyFee" type="number" min="0" step="100" value="' + esc(c.shipping.suppliesBaseFee) + '" /></div>' +
      '<div class="form-field"><label for="cfgSupplyFree">용품 무료배송 기준 (원)</label>' +
      '<input class="text-input" id="cfgSupplyFree" type="number" min="0" step="1000" value="' + esc(c.shipping.suppliesFreeThreshold) + '" />' +
      '<p class="form-hint">용품 금액만 합산합니다. 분양 금액은 포함하지 않습니다.</p></div>' +
      '</div>' +
      '<div id="configError" class="form-error" hidden></div>' +
      '<div class="admin-form-actions"><button class="btn btn-primary" type="submit" id="configSaveBtn">설정 저장</button></div>' +
      '</div>' +
      '</form>';
  }

  function accountTabHtml() {
    var cfg = admin.cfg;
    var masked = cfg.token ? (cfg.token.slice(0, 7) + '…' + cfg.token.slice(-4)) : '';
    return '<div class="admin-card">' +
      '<h3>연결 정보</h3>' +
      '<div class="admin-form-grid">' +
      '<div class="form-field"><label>저장소</label><input class="text-input" type="text" value="' + esc(cfg.owner + '/' + cfg.repo) + '" readonly /></div>' +
      '<div class="form-field"><label>브랜치</label><input class="text-input" type="text" value="' + esc(cfg.branch) + '" readonly /></div>' +
      '<div class="form-field"><label>토큰 (이 브라우저에만 저장)</label><input class="text-input" type="text" value="' + esc(masked) + '" readonly /></div>' +
      '<div class="form-field"><label>관리자 PIN</label><input class="text-input" type="text" value="' + (cfg.pinHash ? '설정됨' : '미설정') + '" readonly /></div>' +
      '</div>' +
      '<p class="admin-note">토큰은 이 브라우저의 <strong>localStorage</strong>에만 저장되며 사이트 코드·저장소에는 들어가지 않습니다. 공용 기기에서 사용했다면 아래 <strong>연결 해제</strong>로 삭제해 주세요. PIN은 관리자 화면 진입을 막는 잠금 장치이며, 토큰 자체를 암호화하지는 않습니다.</p>' +
      '<div class="admin-form-actions">' +
      '<button class="btn btn-small btn-outline" type="button" data-action="refresh">GitHub에서 새로고침</button>' +
      '<button class="btn btn-small btn-outline" type="button" data-action="disconnect">연결 해제</button>' +
      '</div></div>';
  }

  function viewDashHtml() {
    var content = '';
    if (admin.tab === 'geckos' || admin.tab === 'supplies') {
      var kind = admin.tab === 'geckos' ? 'gecko' : 'supply';
      if (admin.editing && admin.editing.kind === kind) content = itemFormHtml(kind);
      else content = itemListHtml(kind);
    } else if (admin.tab === 'config') {
      content = configTabHtml();
    } else {
      content = accountTabHtml();
    }

    return '<div class="admin-wrap">' +
      '<div class="admin-head"><div>' +
      '<h1 class="admin-title">관리자</h1>' +
      '<p class="admin-subtitle">연결됨: <strong>' + esc(admin.cfg.owner + '/' + admin.cfg.repo) + '</strong> · 브랜치 <strong>' + esc(admin.cfg.branch) + '</strong></p>' +
      '</div><div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">' +
      '<button class="btn-tiny" type="button" data-action="refresh">새로고침</button>' +
      '<button class="btn-tiny" type="button" data-action="back-to-site">← 사이트로</button>' +
      '</div></div>' +
      messageHtml() +
      tabsHtml() +
      '<div id="adminTabContent">' + content + '</div>' +
      '</div>';
  }

  function viewLoadingHtml() {
    return '<div class="admin-wrap"><div class="admin-setup">' +
      '<div class="admin-card" style="text-align:center;padding:34px 16px">' +
      '<div class="spinner" style="margin:0 auto 12px"></div>' +
      '<p style="font-size:.86rem;color:var(--charcoal-68)">GitHub 저장소에서 데이터를 불러오는 중…</p>' +
      '</div></div></div>';
  }

  function render() {
    var container = byId('adminView');
    if (!container) return;
    var html = '';
    if (admin.view === 'setup') html = viewSetupHtml();
    else if (admin.view === 'pin') html = viewPinHtml();
    else if (admin.view === 'dash') html = viewDashHtml();
    else html = viewLoadingHtml();
    container.innerHTML = html;
  }

  /* ---------- data helpers ---------- */
  function findItem(kind, id) {
    var list = kind === 'gecko' ? admin.catalog.geckos : admin.catalog.supplies;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  function allImagePaths() {
    var paths = [];
    admin.catalog.geckos.forEach(function (g) {
      (g.images || []).forEach(function (p) { paths.push(p); });
      if (g.sireImage) paths.push(g.sireImage);
      if (g.damImage) paths.push(g.damImage);
    });
    admin.catalog.supplies.forEach(function (s) { (s.images || []).forEach(function (p) { paths.push(p); }); });
    return paths;
  }

  function collectOptionsFromDom() {
    var groups = [];
    var nodes = document.querySelectorAll('#adminOptions .admin-option-group');
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      var nameInput = node.querySelector('[data-opt-name]');
      var reqInput = node.querySelector('[data-opt-required]');
      var name = nameInput ? nameInput.value.trim() : '';
      var required = reqInput ? !!reqInput.checked : true;
      var rows = node.querySelectorAll('.admin-choice-row');
      var choices = [];
      for (var j = 0; j < rows.length; j++) {
        var labelInput = rows[j].querySelector('[data-choice-label]');
        var deltaInput = rows[j].querySelector('[data-choice-delta]');
        var label = labelInput ? labelInput.value.trim() : '';
        if (!label) continue;
        var delta = deltaInput ? Number(deltaInput.value) : 0;
        if (!isFinite(delta)) delta = 0;
        choices.push({ label: label, priceDelta: Math.round(delta) });
      }
      if (!name && choices.length === 0) continue;
      if (!name) return { error: '옵션 그룹 이름을 입력해 주세요. (선택지를 비우려면 그룹을 삭제해 주세요)' };
      if (choices.length === 0) return { error: '「' + name + '」 옵션 그룹에 선택지를 하나 이상 입력해 주세요.' };
      groups.push({ name: name, required: required, choices: choices });
    }
    return { options: groups };
  }

  function showItemError(text) {
    var el = byId('itemError');
    if (!el) { toast(text); return; }
    el.textContent = text;
    el.hidden = false;
    if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function setItemBusy(busy, text) {
    var el = byId('itemBusy');
    if (el) {
      el.textContent = text || '';
      el.hidden = !busy;
    }
    var btn = byId('itemSaveBtn');
    if (btn) btn.disabled = busy;
  }

  /* ---------- morph categories ---------- */
  function flashAdmin(type, text) {
    admin.message = { type: type, text: text };
    render();
  }

  async function addMorphCategory() {
    if (admin.busy) return;
    var input = byId('morphCatInput');
    var name = input ? String(input.value || '').trim() : '';
    if (!name) {
      toast('추가할 모프 카테고리 이름을 입력해 주세요.');
      if (input) input.focus();
      return;
    }
    if (name.length > 20) name = name.slice(0, 20);
    var cats = (admin.config && Array.isArray(admin.config.morphCategories)) ? admin.config.morphCategories : [];
    var exists = cats.some(function (c) { return c.toLowerCase() === name.toLowerCase(); });
    if (exists) {
      toast('이미 등록된 카테고리예요.');
      if (input) input.focus();
      return;
    }
    var prev = cats.slice();
    admin.config.morphCategories = cats.concat([name]);
    admin.busy = true;
    try {
      await saveConfig('Add morph category: ' + name);
      admin.busy = false;
      flashAdmin('ok', '「' + name + '」 모프 카테고리를 추가했습니다. 사이트에 반영되기까지 보통 1분 정도 걸립니다.');
      toast('모프 카테고리 추가 완료');
    } catch (err) {
      admin.config.morphCategories = prev;
      admin.busy = false;
      flashAdmin('err', '모프 카테고리를 추가하지 못했습니다: ' + (err && err.message ? err.message : '오류'));
    }
  }

  async function moveMorphCategory(name, dir) {
    if (admin.busy || !name) return;
    var cats = (admin.config && Array.isArray(admin.config.morphCategories)) ? admin.config.morphCategories : [];
    var idx = cats.indexOf(name);
    var target = idx + dir;
    if (idx < 0 || target < 0 || target >= cats.length) return;
    var prev = cats.slice();
    var next = cats.slice();
    next[idx] = cats[target];
    next[target] = cats[idx];
    admin.config.morphCategories = next;
    admin.busy = true;
    admin.message = null;
    render();
    try {
      await saveConfig('Reorder morph categories: ' + next.join(' > '));
      admin.busy = false;
      admin.message = { type: 'ok', text: '모프 카테고리 순서를 바꿨습니다: ' + next.join(' · ') + ' — 고객 분양 목록 상단 필터에 이 순서대로 반영됩니다.' };
      render();
      toast('모프 카테고리 순서 변경 완료');
    } catch (err) {
      admin.config.morphCategories = prev;
      admin.busy = false;
      admin.message = { type: 'err', text: '모프 카테고리 순서를 바꾸지 못했습니다: ' + (err && err.message ? err.message : '오류') };
      render();
    }
  }

  async function removeMorphCategory(name) {
    if (admin.busy || !name) return;
    var cats = (admin.config && Array.isArray(admin.config.morphCategories)) ? admin.config.morphCategories : [];
    if (cats.indexOf(name) < 0) return;
    var assigned = (admin.catalog.geckos || []).filter(function (g) {
      return window.MacApp.morphCategoriesFor(g, cats).indexOf(name) >= 0;
    });
    var msg = '「' + name + '」 모프 카테고리를 삭제할까요?';
    if (assigned.length) {
      msg += '\n\n이 카테고리로 지정된 개체 ' + assigned.length + '마리의 지정에서도 함께 빠집니다. 개체 자체는 삭제되지 않습니다.';
    }
    if (!window.confirm(msg)) return;

    var prevCats = cats.slice();
    var touched = [];
    admin.config.morphCategories = cats.filter(function (c) { return c !== name; });
    (admin.catalog.geckos || []).forEach(function (g) {
      if (Array.isArray(g.categories) && g.categories.indexOf(name) >= 0) {
        touched.push({ gecko: g, list: g.categories.slice() });
        g.categories = g.categories.filter(function (c) { return c !== name; });
      }
    });

    admin.busy = true;
    try {
      await saveConfig('Remove morph category: ' + name);
      var note = '';
      if (touched.length) {
        try {
          await saveCatalog('Remove morph category from geckos: ' + name);
        } catch (err2) {
          note = ' (개체에 지정된 카테고리는 아직 정리되지 않았습니다: ' + (err2 && err2.message ? err2.message : '오류') + ') 각 개체를 열어 저장하면 정리됩니다.';
        }
      }
      admin.busy = false;
      flashAdmin('ok', '「' + name + '」 모프 카테고리를 삭제했습니다.' + note);
      toast('모프 카테고리 삭제 완료');
    } catch (err) {
      admin.config.morphCategories = prevCats;
      touched.forEach(function (entry) { entry.gecko.categories = entry.list; });
      admin.busy = false;
      flashAdmin('err', '모프 카테고리를 삭제하지 못했습니다: ' + (err && err.message ? err.message : '오류'));
    }
  }

  /* ---------- actions ---------- */
  async function handleSetupSubmit(form) {
    if (admin.busy) return;
    var repoRaw = (byId('setupRepo').value || '').trim();
    var branch = (byId('setupBranch').value || 'main').trim() || 'main';
    var token = (byId('setupToken').value || '').trim();
    var pin = (byId('setupPin').value || '').trim();
    var pin2 = (byId('setupPin2').value || '').trim();
    var errEl = byId('setupError');

    function fail(msg) {
      admin.setupError = msg;
      if (errEl) { errEl.textContent = msg; errEl.hidden = false; }
    }

    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoRaw)) {
      fail('저장소를 owner/repo 형식으로 입력해 주세요. (예: macalidonia/macalidonia.github.io)');
      return;
    }
    if (!token) { fail('Fine-grained 토큰을 입력해 주세요.'); return; }
    if (pin || pin2) {
      if (!/^\d{4,8}$/.test(pin)) { fail('관리자 PIN은 숫자 4~8자리로 입력해 주세요.'); return; }
      if (pin !== pin2) { fail('관리자 PIN 확인이 일치하지 않습니다.'); return; }
    }

    var parts = repoRaw.split('/');
    var pinHash = null;
    var pinSalt = null;
    if (pin) {
      pinSalt = randomSalt();
      pinHash = await hashPin(pin, pinSalt);
    }
    var cfg = {
      owner: parts[0],
      repo: parts[1],
      branch: branch,
      token: token,
      pinHash: pinHash,
      pinSalt: pinSalt
    };

    admin.busy = true;
    admin.setupError = '';
    var btn = byId('setupSubmitBtn');
    if (btn) { btn.disabled = true; btn.textContent = '연결 확인 중…'; }
    if (errEl) errEl.hidden = true;

    var prevCfg = admin.cfg;
    admin.cfg = cfg;
    try {
      await ghRequest('GET', '');
      await loadRemote();
      saveCfg(cfg);
      admin.connected = true;
      try { sessionStorage.setItem(SESSION_UNLOCK_KEY, '1'); } catch (e) { /* ignore */ }
      admin.busy = false;
      admin.view = 'dash';
      admin.tab = 'geckos';
      admin.message = { type: 'ok', text: 'GitHub 저장소에 연결되었습니다.' };
      render();
      toast('연결되었습니다.');
    } catch (err) {
      admin.cfg = prevCfg;
      admin.busy = false;
      if (btn) { btn.disabled = false; btn.textContent = 'GitHub 연결하기'; }
      var msg = err && err.message ? err.message : '연결하지 못했습니다.';
      if (err && err.status === 401) msg = '토큰이 올바르지 않거나 만료되었습니다. 토큰을 다시 확인해 주세요.';
      else if (err && err.status === 404) msg = '저장소를 찾을 수 없어요. owner/repo 철자와 토큰의 저장소 접근 권한을 확인해 주세요.';
      else if (err && err.status === 403) msg = '권한이 부족합니다. 토큰의 Contents 권한(Read and write)을 확인해 주세요. (' + msg + ')';
      fail(msg);
    }
  }

  async function handlePinSubmit(form) {
    var pin = (byId('pinInput').value || '').trim();
    var errEl = byId('pinError');
    if (!pin) {
      admin.pinError = 'PIN을 입력해 주세요.';
      if (errEl) { errEl.textContent = admin.pinError; errEl.hidden = false; }
      return;
    }
    var hash = await hashPin(pin, admin.cfg.pinSalt || '');
    if (hash !== admin.cfg.pinHash) {
      admin.pinError = 'PIN이 일치하지 않습니다.';
      if (errEl) { errEl.textContent = admin.pinError; errEl.hidden = false; }
      return;
    }
    try { sessionStorage.setItem(SESSION_UNLOCK_KEY, '1'); } catch (e) { /* ignore */ }
    admin.pinError = '';
    admin.view = 'loading';
    render();
    try {
      await loadRemote();
      admin.connected = true;
      admin.view = 'dash';
      render();
    } catch (err) {
      admin.view = 'setup';
      admin.setupError = '데이터를 불러오지 못했어요. GitHub 연결을 다시 확인해 주세요. (' + (err && err.message ? err.message : '') + ')';
      render();
    }
  }

  function startNewItem(kind) {
    admin.tab = kind === 'gecko' ? 'geckos' : 'supplies';
    admin.editing = { kind: kind, id: null, pendingId: genId(kind === 'gecko' ? 'g' : 's') };
    resetFormImages();
    admin.formOrderCode = { hash: '', plain: '' };
    admin.message = null;
    render();
  }

  function startEditItem(kind, id) {
    var item = findItem(kind, id);
    if (!item) { toast('항목을 찾을 수 없어요.'); return; }
    admin.tab = kind === 'gecko' ? 'geckos' : 'supplies';
    admin.editing = { kind: kind, id: id };
    admin.formImages = (item.images || []).map(function (p) { return { type: 'existing', path: p }; });
    admin.formParents = {
      sire: item.sireImage ? { type: 'existing', path: item.sireImage } : null,
      dam: item.damImage ? { type: 'existing', path: item.damImage } : null
    };
    admin.pendingParent = '';
    admin.formOrderCode = { hash: item.orderCodeHash || '', plain: '' };
    admin.message = null;
    render();
  }

  async function handleItemSubmit(form) {
    if (admin.busy || !admin.editing) return;
    var kind = admin.editing.kind;
    var editingId = admin.editing.id;
    var id = editingId || admin.editing.pendingId;
    var isNew = !editingId;

    var name = (byId('fName').value || '').trim();
    var priceRaw = (byId('fPrice').value || '').trim();
    var price = Number(priceRaw);
    var status = byId('fStatus').value;
    var desc = (byId('fDesc').value || '').trim();

    if (!name) { showItemError('이름(개체명)을 입력해 주세요.'); return; }
    if (priceRaw === '' || !isFinite(price) || price < 0) { showItemError('가격을 0 이상의 숫자로 입력해 주세요.'); return; }

    var optResult = collectOptionsFromDom();
    if (optResult.error) { showItemError(optResult.error); return; }
    var options = optResult.options;

    var geckoFields = null;
    var geckoCategories = [];
    var orderCodeHash = '';
    var orderDiscountType = 'none';
    var orderDiscountValue = 0;
    if (kind === 'gecko') {
      var catNodes = document.querySelectorAll('#itemForm [data-gecko-cat]');
      for (var cn = 0; cn < catNodes.length; cn++) {
        if (catNodes[cn].checked) geckoCategories.push(catNodes[cn].value);
      }
      geckoFields = {
        morph: (byId('fMorph').value || '').trim(),
        sex: byId('fSex').value,
        hatchDate: (byId('fHatch').value || '').trim(),
        weight: (byId('fWeight').value || '').trim(),
        father: (byId('fFather').value || '').trim(),
        mother: (byId('fMother').value || '').trim()
      };
      if (geckoFields.weight !== '' && (!isFinite(Number(geckoFields.weight)) || Number(geckoFields.weight) < 0)) {
        showItemError('체중을 0 이상의 숫자로 입력해 주세요.');
        return;
      }
      if (GECKO_STATUS.indexOf(status) < 0) status = '분양중';

      orderCodeHash = admin.formOrderCode && admin.formOrderCode.hash ? String(admin.formOrderCode.hash) : '';
      var ocTypeSel = byId('ocDiscountType');
      var ocValInput = byId('ocDiscountValue');
      var ocTypeRaw = ocTypeSel ? ocTypeSel.value : 'none';
      if (['none', 'amount', 'rate'].indexOf(ocTypeRaw) < 0) ocTypeRaw = 'none';
      if (!orderCodeHash && ocTypeRaw !== 'none') {
        showItemError('전용 코드 할인을 설정하려면 먼저 전용 코드를 생성하거나 입력해 주세요.');
        return;
      }
      if (orderCodeHash && ocTypeRaw !== 'none') {
        var ocVal = Number(ocValInput ? ocValInput.value : 0);
        if (ocTypeRaw === 'rate') {
          if (!(ocVal > 0 && ocVal <= 100)) { showItemError('전용 코드 할인율을 1~100 사이 값으로 입력해 주세요.'); return; }
        } else {
          if (!(ocVal >= 1)) { showItemError('전용 코드 할인 금액을 1원 이상 입력해 주세요.'); return; }
          if (ocVal > price) { showItemError('전용 코드 할인 금액은 분양가(' + fmt(price) + ') 이하로 입력해 주세요.'); return; }
        }
        orderDiscountType = ocTypeRaw;
        orderDiscountValue = Math.round(ocVal);
      }
    } else {
      if (SUPPLY_STATUS.indexOf(status) < 0) status = '판매중';
    }

    admin.busy = true;
    var errEl = byId('itemError');
    if (errEl) errEl.hidden = true;
    setItemBusy(true, '저장 중… 사진을 업로드하고 목록을 업데이트합니다.');

    try {
      // 1) upload new images
      var imagePaths = [];
      for (var i = 0; i < admin.formImages.length; i++) {
        var img = admin.formImages[i];
        if (img.type === 'existing') {
          imagePaths.push(img.path);
          continue;
        }
        var comma = img.dataUrl.indexOf(',');
        var base64 = img.dataUrl.slice(comma + 1);
        var filename = 'images/' + id + '-' + Date.now() + '-' + i + '.jpg';
        await ghPutFile(filename, base64, 'Upload image: ' + name, null);
        admin.formImages[i] = { type: 'existing', path: filename };
        imagePaths.push(filename);
        renderImageTiles();
      }

      // 2) build item & update catalog
      var sireImage = '';
      var damImage = '';
      if (kind === 'gecko') {
        sireImage = await uploadParentImage('sire', id, name);
        damImage = await uploadParentImage('dam', id, name);
      }
      var list = kind === 'gecko' ? admin.catalog.geckos : admin.catalog.supplies;
      var existing = null;
      var existingIndex = -1;
      if (!isNew) {
        for (var k = 0; k < list.length; k++) {
          if (list[k].id === editingId) { existing = list[k]; existingIndex = k; break; }
        }
      }
      var now = nowIso();
      var item = {
        id: id,
        name: name,
        morph: kind === 'gecko' ? geckoFields.morph : '',
        categories: kind === 'gecko' ? geckoCategories : [],
        sex: kind === 'gecko' ? geckoFields.sex : '미구분',
        hatchDate: kind === 'gecko' ? geckoFields.hatchDate : '',
        weight: kind === 'gecko' ? geckoFields.weight : '',
        father: kind === 'gecko' ? geckoFields.father : '',
        mother: kind === 'gecko' ? geckoFields.mother : '',
        sireImage: kind === 'gecko' ? sireImage : '',
        damImage: kind === 'gecko' ? damImage : '',
        status: status,
        pinned: kind === 'gecko' ? !!(byId('fPinned') && byId('fPinned').checked) : false,
        price: Math.round(price),
        orderCodeHash: kind === 'gecko' ? orderCodeHash : '',
        orderDiscountType: kind === 'gecko' ? orderDiscountType : 'none',
        orderDiscountValue: kind === 'gecko' ? orderDiscountValue : 0,
        images: imagePaths,
        options: options,
        description: desc,
        createdAt: existing && existing.createdAt ? existing.createdAt : now,
        updatedAt: now
      };

      if (existing) list[existingIndex] = item;
      else list.unshift(item);

      var label = kind === 'gecko' ? '분양 개체' : '용품';
      await saveCatalog((isNew ? 'Add ' : 'Update ') + (kind === 'gecko' ? 'gecko' : 'supply') + ': ' + name);

      admin.busy = false;
      admin.editing = null;
      resetFormImages();
      admin.message = {
        type: 'ok',
        text: '「' + name + '」 ' + label + ' ' + (isNew ? '등록' : '수정') + ' 완료. 사이트에 반영되기까지 보통 1분 정도 걸립니다.'
      };
      render();
      toast((isNew ? '등록' : '수정') + ' 완료');
    } catch (err) {
      admin.busy = false;
      setItemBusy(false, '');
      var msg = err && err.message ? err.message : '저장하지 못했습니다.';
      if (err && (err.status === 401 || err.status === 403)) msg = 'GitHub 권한 오류: ' + msg + ' — 토큰의 Contents(Read and write) 권한을 확인해 주세요.';
      showItemError('저장 실패: ' + msg);
    }
  }

  async function deleteItem(kind, id) {
    if (admin.busy) return;
    var item = findItem(kind, id);
    if (!item) return;
    var label = kind === 'gecko' ? '분양 개체' : '용품';
    if (!window.confirm('「' + item.name + '」 ' + label + '를 삭제할까요?\n고객 화면에서도 사라지며 되돌릴 수 없습니다.')) return;
    var oldImages = (item.images || []).slice();
    if (item.sireImage) oldImages.push(item.sireImage);
    if (item.damImage) oldImages.push(item.damImage);

    admin.busy = true;
    admin.message = null;
    try {
      var list = kind === 'gecko' ? admin.catalog.geckos : admin.catalog.supplies;
      admin.catalog[kind === 'gecko' ? 'geckos' : 'supplies'] = list.filter(function (x) { return x.id !== id; });
      await saveCatalog('Delete ' + (kind === 'gecko' ? 'gecko' : 'supply') + ': ' + item.name);

      // delete now-unused images (best effort)
      var remaining = allImagePaths();
      var failedImgs = 0;
      for (var i = 0; i < oldImages.length; i++) {
        var p = oldImages[i];
        if (!p || !/^images\//.test(p) || remaining.indexOf(p) >= 0) continue;
        try {
          var info = await ghRequest('GET', 'contents/' + encodePath(p) + '?ref=' + encodeURIComponent(admin.cfg.branch));
          await ghDeleteFile(p, info.sha, 'Delete unused image: ' + p);
        } catch (e) {
          failedImgs++;
        }
      }
      admin.busy = false;
      admin.editing = null;
      resetFormImages();
      admin.message = {
        type: 'ok',
        text: '「' + item.name + '」 ' + label + '를 삭제했습니다.' + (failedImgs ? ' (사용하지 않는 사진 ' + failedImgs + '장은 지우지 못했어요.)' : '')
      };
      render();
      toast('삭제 완료');
    } catch (err) {
      admin.busy = false;
      admin.message = { type: 'err', text: '삭제하지 못했습니다: ' + (err && err.message ? err.message : '오류') };
      render();
    }
  }

  async function quickToggleStatus(kind, id) {
    if (admin.busy) return;
    var item = findItem(kind, id);
    if (!item) return;
    var list = kind === 'gecko' ? GECKO_STATUS : SUPPLY_STATUS;
    var next = list[(list.indexOf(item.status) + 1) % list.length];
    admin.busy = true;
    try {
      item.status = next;
      item.updatedAt = nowIso();
      await saveCatalog('Update status: ' + item.name + ' → ' + next);
      admin.busy = false;
      admin.message = { type: 'ok', text: '「' + item.name + '」 상태를 ' + next + '(으)로 바꿨습니다.' };
      render();
    } catch (err) {
      admin.busy = false;
      admin.message = { type: 'err', text: '상태를 바꾸지 못했습니다: ' + (err && err.message ? err.message : '오류') };
      render();
    }
  }

  async function togglePinned(kind, id) {
    if (admin.busy || kind !== 'gecko') return;
    var item = findItem(kind, id);
    if (!item) return;
    var prev = item.pinned === true;
    admin.busy = true;
    admin.message = null;
    try {
      item.pinned = !prev;
      item.updatedAt = nowIso();
      await saveCatalog((item.pinned ? 'Pin gecko to top: ' : 'Unpin gecko: ') + item.name);
      admin.busy = false;
      admin.message = { type: 'ok', text: '「' + item.name + '」 ' + (item.pinned ? '상단 고정했습니다. 고객 분양 목록 맨 앞에 표시됩니다.' : '상단 고정을 해제했습니다.') };
      render();
      toast(item.pinned ? '상단 고정 완료' : '상단 고정 해제 완료');
    } catch (err) {
      item.pinned = prev;
      admin.busy = false;
      admin.message = { type: 'err', text: '상단 고정 상태를 바꾸지 못했습니다: ' + (err && err.message ? err.message : '오류') };
      render();
    }
  }

  async function handleConfigSubmit(form) {
    if (admin.busy) return;
    var errEl = byId('configError');
    function fail(msg) {
      if (errEl) { errEl.textContent = msg; errEl.hidden = false; }
    }
    if (errEl) errEl.hidden = true;

    var webhook = (byId('cfgWebhook').value || '').trim();
    var openChat = (byId('cfgOpenChat').value || '').trim();
    var directChat = (byId('cfgDirectChat').value || '').trim();
    var bankName = (byId('cfgBank').value || '').trim();
    var accountNumber = (byId('cfgAccount').value || '').replace(/\s+/g, '');
    var accountHolder = (byId('cfgHolder').value || '').trim();
    var notice = (byId('cfgNotice').value || '').trim();
    var pickupNote = (byId('cfgPickup').value || '').trim();
    var methodsRaw = (byId('cfgMethods').value || '').trim();
    var methods = methodsRaw.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    var promoCode = (byId('cfgPromoCode').value || '').trim().toUpperCase();
    var promoType = byId('cfgPromoType') ? byId('cfgPromoType').value : 'rate';
    if (promoType !== 'amount') promoType = 'rate';
    var promoRate = byId('cfgPromoRate') ? Number(byId('cfgPromoRate').value) : 0;
    var promoAmount = byId('cfgPromoAmount') ? Number(byId('cfgPromoAmount').value) : 0;
    var promoTarget = byId('cfgPromoTarget').value;
    var promoLabel = (byId('cfgPromoLabel').value || '').trim();
    var promoEnabled = byId('cfgPromoEnabled').checked;
    var supplyFee = Number(byId('cfgSupplyFee').value);
    var supplyFree = Number(byId('cfgSupplyFree').value);

    if (webhook && (!/^https:\/\//i.test(webhook) || /REPLACE_WITH/i.test(webhook))) {
      fail('웹훅 URL은 Apps Script 배포 후 받은 https://script.google.com/macros/s/.../exec 주소를 넣거나, 비워 두세요.');
      return;
    }
    if (!/^https?:\/\//i.test(openChat)) { fail('오픈채팅 URL을 https://로 시작하는 주소로 입력해 주세요.'); return; }
    if (!/^https?:\/\//i.test(directChat)) { fail('대표 오픈톡 URL을 https://로 시작하는 주소로 입력해 주세요.'); return; }
    if (!bankName || !accountNumber || !accountHolder) { fail('은행·계좌번호·예금주를 모두 입력해 주세요.'); return; }
    if (!notice) { fail('입금자명 안내 문구를 입력해 주세요.'); return; }
    if (methods.length === 0) { fail('수령 방법을 하나 이상 입력해 주세요.'); return; }
    if (!promoCode) { fail('할인 코드를 입력하거나, 사용하지 않으려면 [할인 코드 사용]을 해제해 주세요.'); return; }
    if (promoType === 'rate') {
      if (!(promoRate > 0 && promoRate <= 100)) { fail('할인율을 1~100 사이 값으로 입력해 주세요.'); return; }
    } else {
      if (!(promoAmount >= 1)) { fail('할인 금액을 1원 이상 입력해 주세요.'); return; }
    }
    if (['all', 'gecko', 'supply'].indexOf(promoTarget) < 0) { fail('할인 대상을 선택해 주세요.'); return; }
    if (!(supplyFee >= 0)) { fail('용품 기본 배송료를 0원 이상으로 입력해 주세요.'); return; }
    if (!(supplyFree >= 0)) { fail('용품 무료배송 기준을 0원 이상으로 입력해 주세요.'); return; }

    var newConfig = window.MacApp.normalizeConfig(admin.config);
    newConfig.orderWebhookUrl = webhook;
    newConfig.openChatUrl = openChat;
    newConfig.directChatUrl = directChat;
    newConfig.bank = { bankName: bankName, accountNumber: accountNumber, accountHolder: accountHolder };
    newConfig.orderNotice = notice;
    newConfig.pickupNote = pickupNote;
    newConfig.deliveryMethods = methods;
    var keepRate = (admin.config && admin.config.promo && admin.config.promo.rate > 0) ? admin.config.promo.rate : 10;
    newConfig.promo = {
      code: promoCode,
      type: promoType,
      rate: promoType === 'rate' ? Math.round(promoRate) : keepRate,
      amount: promoType === 'amount' ? Math.round(promoAmount) : 0,
      target: promoTarget,
      enabled: promoEnabled,
      label: promoLabel || '톡방 멤버 할인'
    };
    newConfig.shipping = {
      suppliesBaseFee: Math.round(supplyFee),
      suppliesFreeThreshold: Math.round(supplyFree)
    };

    admin.busy = true;
    var btn = byId('configSaveBtn');
    if (btn) { btn.disabled = true; btn.textContent = '저장 중…'; }
    try {
      admin.config = newConfig;
      await saveConfig('Update store config');
      admin.busy = false;
      admin.message = { type: 'ok', text: '설정을 저장했습니다. 사이트에 반영되기까지 보통 1분 정도 걸립니다.' };
      render();
      toast('설정 저장 완료');
    } catch (err) {
      admin.busy = false;
      if (btn) { btn.disabled = false; btn.textContent = '설정 저장'; }
      fail('설정을 저장하지 못했습니다: ' + (err && err.message ? err.message : '오류'));
    }
  }

  async function refreshRemote(showToast) {
    if (admin.busy) return;
    admin.busy = true;
    if (admin.view !== 'dash') { admin.view = 'loading'; render(); }
    try {
      await ghRequest('GET', '');
      await loadRemote();
      admin.connected = true;
      admin.busy = false;
      admin.view = 'dash';
      if (admin.editing) { admin.editing = null; resetFormImages(); }
      if (showToast !== false) admin.message = { type: 'ok', text: 'GitHub에서 최신 데이터를 불러왔습니다.' };
      render();
    } catch (err) {
      admin.busy = false;
      if (admin.view === 'dash') {
        admin.message = { type: 'err', text: '새로고침 실패: ' + (err && err.message ? err.message : '오류') };
        render();
      } else {
        admin.view = 'setup';
        admin.setupError = '데이터를 불러오지 못했어요. GitHub 연결을 다시 확인해 주세요. (' + (err && err.message ? err.message : '') + ')';
        render();
      }
    }
  }

  function disconnect() {
    if (!window.confirm('이 브라우저에 저장된 GitHub 연결 정보(토큰·PIN)를 삭제할까요?\n저장소에 올라간 사이트와 데이터는 그대로 남습니다.')) return;
    clearCfg();
    admin.cfg = null;
    admin.connected = false;
    admin.catalog = { version: 1, updatedAt: '', geckos: [], supplies: [] };
    admin.config = null;
    admin.shas = { catalog: null, config: null };
    admin.editing = null;
    resetFormImages();
    admin.message = null;
    admin.view = 'setup';
    render();
    toast('연결 정보를 삭제했습니다.');
  }

  /* ---------- event wiring ---------- */
  function bindContainer() {
    var container = byId('adminView');
    if (!container || admin.eventsBound) return;
    admin.eventsBound = true;

    container.addEventListener('click', function (ev) {
      var el = ev.target && ev.target.closest ? ev.target.closest('[data-action]') : null;
      if (!el) return;
      var action = el.getAttribute('data-action');

      if (action === 'back-to-site') {
        location.hash = '';
        return;
      }
      if (action === 'tab') {
        admin.tab = el.getAttribute('data-tab') || 'geckos';
        admin.editing = null;
        resetFormImages();
        admin.message = null;
        render();
        return;
      }
      if (action === 'refresh') {
        refreshRemote(true);
        return;
      }
      if (action === 'disconnect') {
        disconnect();
        return;
      }
      if (action === 'new-item') {
        startNewItem(el.getAttribute('data-kind') === 'supply' ? 'supply' : 'gecko');
        return;
      }
      if (action === 'edit-item') {
        startEditItem(el.getAttribute('data-kind') === 'supply' ? 'supply' : 'gecko', el.getAttribute('data-id'));
        return;
      }
      if (action === 'cancel-edit') {
        admin.editing = null;
        resetFormImages();
        render();
        return;
      }
      if (action === 'delete-item') {
        deleteItem(el.getAttribute('data-kind') === 'supply' ? 'supply' : 'gecko', el.getAttribute('data-id'));
        return;
      }
      if (action === 'quick-status') {
        quickToggleStatus(el.getAttribute('data-kind') === 'supply' ? 'supply' : 'gecko', el.getAttribute('data-id'));
        return;
      }
      if (action === 'add-morph-category') {
        addMorphCategory();
        return;
      }
      if (action === 'remove-morph-category') {
        removeMorphCategory(el.getAttribute('data-name') || '');
        return;
      }
      if (action === 'move-morph-category') {
        moveMorphCategory(el.getAttribute('data-name') || '', Number(el.getAttribute('data-dir')));
        return;
      }
      if (action === 'toggle-pin') {
        togglePinned(el.getAttribute('data-kind') === 'gecko' ? 'gecko' : '', el.getAttribute('data-id'));
        return;
      }
      if (action === 'add-option-group') {
        var wrap = byId('adminOptions');
        if (wrap) {
          var temp = document.createElement('div');
          temp.innerHTML = optionGroupHtml(null);
          wrap.appendChild(temp.firstChild);
        }
        return;
      }
      if (action === 'remove-option-group') {
        var grp = el.closest('.admin-option-group');
        if (grp) grp.remove();
        return;
      }
      if (action === 'add-choice') {
        var group = el.closest('.admin-option-group');
        var choicesWrap = group ? group.querySelector('[data-opt-choices]') : null;
        if (choicesWrap) {
          var tmp = document.createElement('div');
          tmp.innerHTML = choiceRowHtml({ label: '', priceDelta: 0 });
          choicesWrap.appendChild(tmp.firstChild);
        }
        return;
      }
      if (action === 'remove-choice') {
        var row = el.closest('.admin-choice-row');
        if (row) row.remove();
        return;
      }
      if (action === 'pick-image') {
        var fi = byId('adminFileInput');
        if (fi) fi.click();
        return;
      }
      if (action === 'remove-image') {
        var ri = Number(el.getAttribute('data-img-index'));
        if (ri >= 0 && ri < admin.formImages.length) {
          admin.formImages.splice(ri, 1);
          renderImageTiles();
        }
        return;
      }
      if (action === 'main-image') {
        var mi = Number(el.getAttribute('data-img-index'));
        if (mi > 0 && mi < admin.formImages.length) {
          var picked = admin.formImages.splice(mi, 1)[0];
          admin.formImages.unshift(picked);
          renderImageTiles();
        }
        return;
      }
      if (action === 'pick-parent-image') {
        var pk = el.getAttribute('data-parent');
        if (pk === 'sire' || pk === 'dam') {
          admin.pendingParent = pk;
          var parentInput = byId('adminParentFileInput');
          if (parentInput) parentInput.click();
        }
        return;
      }
      if (action === 'remove-parent-image') {
        var rk = el.getAttribute('data-parent');
        if (rk === 'sire' || rk === 'dam') {
          admin.formParents[rk] = null;
          renderParentTiles();
        }
        return;
      }
      if (action === 'gen-ordercode') {
        generateAdminOrderCode();
        return;
      }
      if (action === 'clear-ordercode') {
        if (!window.confirm('이 개체의 전용 주문 코드를 해제할까요?\n해제하면 누구나 바로 장바구니에 담고 주문할 수 있게 됩니다. (저장해야 반영됩니다)')) return;
        admin.formOrderCode = { hash: '', plain: '' };
        renderOrderCodeBody();
        toast('전용 코드를 해제했습니다. 저장해야 반영됩니다.');
        return;
      }
      if (action === 'apply-ordercode') {
        applyManualOrderCode();
        return;
      }
      if (action === 'copy-ordercode') {
        if (admin.formOrderCode && admin.formOrderCode.plain) {
          window.MacApp.copyText(admin.formOrderCode.plain, '전용 코드가 복사되었습니다.');
        }
        return;
      }
      if (action === 'gen-promocode') {
        var promoInput = byId('cfgPromoCode');
        if (promoInput) {
          promoInput.value = generatePromoCode();
          toast('할인 코드를 생성했습니다. [설정 저장]을 눌러 반영해 주세요.');
        }
        return;
      }
      if (action === 'copy-promocode') {
        var promoCopyInput = byId('cfgPromoCode');
        if (promoCopyInput && promoCopyInput.value) {
          window.MacApp.copyText(promoCopyInput.value.trim().toUpperCase(), '할인 코드가 복사되었습니다.');
        } else {
          toast('복사할 할인 코드가 없습니다.');
        }
        return;
      }
    });

    container.addEventListener('submit', function (ev) {
      var form = ev.target;
      if (!form || !form.id) return;
      if (form.id === 'setupForm') {
        ev.preventDefault();
        handleSetupSubmit(form);
      } else if (form.id === 'pinForm') {
        ev.preventDefault();
        handlePinSubmit(form);
      } else if (form.id === 'itemForm') {
        ev.preventDefault();
        handleItemSubmit(form);
      } else if (form.id === 'configForm') {
        ev.preventDefault();
        handleConfigSubmit(form);
      }
    });

    container.addEventListener('change', function (ev) {
      var target = ev.target;
      if (target && target.id === 'adminFileInput') {
        var files = target.files;
        handleFiles(files).then(function () {
          try { target.value = ''; } catch (e) { /* ignore */ }
        });
      }
      if (target && target.id === 'adminParentFileInput') {
        var parentFile = target.files && target.files[0];
        handleParentFile(parentFile).then(function () {
          try { target.value = ''; } catch (e) { /* ignore */ }
        });
      }
      if (target && target.id === 'ocDiscountType') {
        var ocField = byId('ocDiscountValueField');
        var ocLabel = byId('ocDiscountValueLabel');
        var ocInput = byId('ocDiscountValue');
        var isRate = target.value === 'rate';
        if (ocField) ocField.hidden = target.value === 'none';
        if (ocLabel) ocLabel.textContent = isRate ? '할인율 (%)' : '할인 금액 (원)';
        if (ocInput) {
          ocInput.placeholder = isRate ? '예: 10' : '예: 10000';
          if (isRate) ocInput.setAttribute('max', '100'); else ocInput.removeAttribute('max');
        }
      }
      if (target && target.id === 'cfgPromoType') {
        var rateField = byId('cfgPromoRateField');
        var amountField = byId('cfgPromoAmountField');
        if (rateField) rateField.hidden = target.value === 'amount';
        if (amountField) amountField.hidden = target.value !== 'amount';
      }
    });

    container.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && ev.target && ev.target.id === 'morphCatInput') {
        ev.preventDefault();
        addMorphCategory();
      }
      if (ev.key === 'Enter' && ev.target && ev.target.id === 'ocManualInput') {
        ev.preventDefault();
        applyManualOrderCode();
      }
    });
  }

  /* ---------- public mount / unmount ---------- */
  function mount() {
    var container = byId('adminView');
    if (!container) return;
    bindContainer();
    admin.setupError = '';
    admin.pinError = '';
    admin.message = null;
    admin.busy = false;
    admin.editing = null;
    resetFormImages();
    admin.cfg = loadCfg();

    if (!admin.cfg) {
      admin.view = 'setup';
      render();
      return;
    }
    if (admin.cfg.pinHash && sessionStorage.getItem(SESSION_UNLOCK_KEY) !== '1') {
      admin.view = 'pin';
      render();
      return;
    }
    if (admin.connected && admin.catalog) {
      admin.view = 'dash';
      render();
      refreshRemote(false);
      return;
    }
    admin.view = 'loading';
    render();
    refreshRemote(false);
  }

  function unmount() {
    admin.editing = null;
    resetFormImages();
    admin.message = null;
    var container = byId('adminView');
    if (container) container.innerHTML = '';
  }

  window.MacAdmin = {
    mount: mount,
    unmount: unmount,
    /* 검증용(실제 GitHub에 저장하지 않고 관리자 화면 UI를 임시 데이터로 확인할 때) */
    __setStateForTest: function (catalogRaw, configRaw, tab) {
      admin.cfg = { owner: 'macalidonia', repo: 'macalidonia.github.io', branch: 'main', token: 'test-token-not-used', pinHash: null, pinSalt: null };
      admin.catalog = window.MacApp.normalizeCatalog(catalogRaw);
      admin.config = window.MacApp.normalizeConfig(configRaw);
      admin.shas = { catalog: 'test-sha', config: 'test-sha' };
      admin.connected = true;
      admin.busy = false;
      admin.editing = null;
      admin.message = null;
      admin.formOrderCode = { hash: '', plain: '' };
      admin.view = 'dash';
      if (tab) admin.tab = tab;
      render();
    },
    __stateForTest: function () {
      return {
        tab: admin.tab,
        editing: admin.editing,
        formOrderCode: admin.formOrderCode
      };
    }
  };
})();
