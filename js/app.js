/* =========================================================
   MACALIDONIA — storefront script
   - data/config.json, data/catalog.json 로드
   - 분양/용품 카드 렌더링 · 상세 모달 · 옵션 선택
   - 장바구니(localStorage) · 계좌이체 주문서 · 웹훅 전송/수동 복사 폴백
   ========================================================= */
(function () {
  'use strict';

  var CART_KEY = 'macalidonia_cart_v1';

  var DEFAULT_CONFIG = {
    brandNameKo: '마칼리도니아',
    brandNameEn: 'MACALIDONIA',
    tagline: '건강한 혈통, 투명한 기록',
    bank: {
      bankName: '카카오뱅크',
      accountNumber: '3333370192377',
      accountHolder: '김승한(슬로우리프)'
    },
    orderNotice: '주문자명과 입금자명을 꼭 동일하게 입력해 주세요.',
    openChatUrl: 'https://open.kakao.com/o/pZ5LiPVi',
    directChatUrl: 'https://open.kakao.com/me/makalidonia',
    orderWebhookUrl: '',
    deliveryMethods: ['직접 수령', '택배 발송'],
    pickupNote: '직접 수령 장소·시간은 입금 확인 후 오픈채팅으로 안내드립니다.'
  };

  var state = {
    config: null,
    catalog: { version: 1, geckos: [], supplies: [] },
    cart: [],
    geckoFilter: 'all',
    loaded: false,
    loadError: null,
    modal: null,
    lastOrderText: '',
    wasAdmin: false
  };

  /* ---------- small helpers ---------- */
  function byId(id) {
    return document.getElementById(id);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toNumber(value) {
    var n = parseFloat(value);
    return isFinite(n) ? n : 0;
  }

  function formatPrice(value) {
    var n = Math.round(toNumber(value));
    return n.toLocaleString('ko-KR') + '원';
  }

  function formatDate(value) {
    var s = String(value || '');
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + '.' + m[2] + '.' + m[3];
    return s;
  }

  function calcAge(hatchDate) {
    var m = String(hatchDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return '';
    var hatch = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    var now = new Date();
    var days = Math.floor((now.getTime() - hatch.getTime()) / 86400000);
    if (days < 0) return '';
    if (days < 30) return days + '일';
    var months = Math.floor(days / 30.44);
    if (months < 24) return months + '개월';
    return Math.floor(months / 12) + '년 ' + (months % 12) + '개월';
  }

  function safeUrl(url) {
    var s = String(url || '').trim();
    if (/^https?:\/\//i.test(s)) return s;
    if (/^(images\/|assets\/|data:image\/)/i.test(s)) return s;
    if (/^\.\/images\//i.test(s)) return s;
    return '';
  }

  function isWebhookConfigured(url) {
    var s = String(url || '').trim();
    return /^https:\/\//i.test(s) && !/REPLACE_WITH|YOUR_|example/i.test(s);
  }

  function normalizeOptions(rawOptions) {
    if (!Array.isArray(rawOptions)) return [];
    var out = [];
    rawOptions.forEach(function (group) {
      if (!group || typeof group !== 'object') return;
      var name = String(group.name || '').trim();
      var choicesRaw = Array.isArray(group.choices) ? group.choices : [];
      var choices = [];
      choicesRaw.forEach(function (choice) {
        if (choice == null) return;
        var label = typeof choice === 'string' ? choice : String(choice.label || '').trim();
        if (!label) return;
        var delta = typeof choice === 'string' ? 0 : toNumber(choice.priceDelta);
        choices.push({ label: label, priceDelta: delta });
      });
      if (!name || choices.length === 0) return;
      out.push({
        name: name,
        required: group.required !== false,
        choices: choices
      });
    });
    return out;
  }

  function normalizeItem(kind, raw) {
    var item = raw && typeof raw === 'object' ? raw : {};
    var images = Array.isArray(item.images)
      ? item.images.map(function (p) { return safeUrl(p); }).filter(Boolean)
      : [];
    var normalized = {
      id: String(item.id || ''),
      name: String(item.name || '').trim(),
      morph: String(item.morph || '').trim(),
      sex: ['미구분', '암컷', '수컷'].indexOf(item.sex) >= 0 ? item.sex : '미구분',
      hatchDate: String(item.hatchDate || '').trim(),
      weight: item.weight === '' || item.weight == null ? '' : String(item.weight),
      father: String(item.father || '').trim(),
      mother: String(item.mother || '').trim(),
      status: String(item.status || (kind === 'gecko' ? '분양중' : '판매중')),
      price: toNumber(item.price),
      images: images,
      options: normalizeOptions(item.options),
      description: String(item.description || '').trim(),
      createdAt: item.createdAt || '',
      updatedAt: item.updatedAt || ''
    };
    if (kind === 'gecko') {
      if (['분양중', '예약중', '분양완료'].indexOf(normalized.status) < 0) {
        normalized.status = '분양중';
      }
    } else {
      if (['판매중', '품절'].indexOf(normalized.status) < 0) {
        normalized.status = normalized.status === '분양완료' || item.inStock === false ? '품절' : '판매중';
      }
    }
    return normalized;
  }

  function normalizeCatalog(raw) {
    var src = raw && typeof raw === 'object' ? raw : {};
    var geckos = Array.isArray(src.geckos) ? src.geckos : [];
    var supplies = Array.isArray(src.supplies) ? src.supplies : [];
    return {
      version: src.version || 1,
      updatedAt: src.updatedAt || '',
      geckos: geckos.map(function (g) { return normalizeItem('gecko', g); }).filter(function (g) { return !!g.id && !!g.name; }),
      supplies: supplies.map(function (s) { return normalizeItem('supply', s); }).filter(function (s) { return !!s.id && !!s.name; })
    };
  }

  function normalizeConfig(raw) {
    var src = raw && typeof raw === 'object' ? raw : {};
    var bank = src.bank && typeof src.bank === 'object' ? src.bank : {};
    var cfg = Object.assign({}, DEFAULT_CONFIG, src);
    cfg.bank = {
      bankName: String(bank.bankName || DEFAULT_CONFIG.bank.bankName),
      accountNumber: String(bank.accountNumber || DEFAULT_CONFIG.bank.accountNumber),
      accountHolder: String(bank.accountHolder || DEFAULT_CONFIG.bank.accountHolder)
    };
    if (!Array.isArray(cfg.deliveryMethods) || cfg.deliveryMethods.length === 0) {
      cfg.deliveryMethods = DEFAULT_CONFIG.deliveryMethods.slice();
    }
    cfg.deliveryMethods = cfg.deliveryMethods.map(function (d) { return String(d || '').trim(); }).filter(Boolean);
    if (cfg.deliveryMethods.length === 0) cfg.deliveryMethods = DEFAULT_CONFIG.deliveryMethods.slice();
    if (!/^https?:\/\//i.test(String(cfg.openChatUrl || ''))) cfg.openChatUrl = DEFAULT_CONFIG.openChatUrl;
    if (!/^https?:\/\//i.test(String(cfg.directChatUrl || ''))) cfg.directChatUrl = DEFAULT_CONFIG.directChatUrl;
    if (!String(cfg.orderNotice || '').trim()) cfg.orderNotice = DEFAULT_CONFIG.orderNotice;
    return cfg;
  }

  function fetchJson(path) {
    return fetch(path + '?v=' + Date.now(), { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error(path + ' (' + res.status + ')');
      return res.json();
    });
  }

  function getItem(kind, id) {
    var list = kind === 'gecko' ? state.catalog.geckos : state.catalog.supplies;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  function isPurchasable(kind, item) {
    if (!item) return false;
    if (kind === 'gecko') return item.status === '분양중';
    return item.status !== '품절';
  }

  function badgeClass(status) {
    if (status === '분양중' || status === '판매중') return 'badge-on';
    if (status === '예약중') return 'badge-reserved';
    return 'badge-done';
  }

  /* ---------- toast & clipboard ---------- */
  var toastTimer = null;

  function toast(message) {
    var el = byId('toast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.hidden = true;
    }, 2400);
  }

  function copyText(text, successMessage) {
    var msg = successMessage || '복사되었습니다.';
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast(msg);
      }).catch(function () {
        fallbackCopy(text, msg);
      });
      return;
    }
    fallbackCopy(text, msg);
  }

  function fallbackCopy(text, msg) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.left = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    var ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (e) {
      ok = false;
    }
    document.body.removeChild(ta);
    toast(ok ? msg : '복사가 되지 않았어요. 길게 눌러 직접 복사해 주세요.');
  }

  function accountSummary() {
    var b = state.config.bank;
    return b.bankName + ' ' + b.accountNumber + ' ' + b.accountHolder;
  }

  function copyAccount() {
    copyText(state.config.bank.accountNumber, state.config.bank.bankName + ' ' + state.config.bank.accountNumber + ' 복사 완료');
  }

  /* ---------- cart ---------- */
  function loadCart() {
    try {
      var raw = localStorage.getItem(CART_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) parsed = [];
      state.cart = parsed.filter(function (line) {
        return line && (line.kind === 'gecko' || line.kind === 'supply') && typeof line.id === 'string' && line.qty > 0;
      }).map(function (line) {
        return {
          key: String(line.key || buildCartKey(line.kind, line.id, line.selections || {})),
          kind: line.kind,
          id: line.id,
          selections: line.selections && typeof line.selections === 'object' ? line.selections : {},
          qty: line.kind === 'gecko' ? 1 : Math.max(1, Math.min(99, Math.floor(toNumber(line.qty)) || 1))
        };
      });
    } catch (e) {
      state.cart = [];
    }
  }

  function saveCart() {
    try {
      localStorage.setItem(CART_KEY, JSON.stringify(state.cart));
    } catch (e) {
      /* storage unavailable — cart still works for this session */
    }
  }

  function buildCartKey(kind, id, selections) {
    var parts = Object.keys(selections).sort().map(function (k) {
      return k + '=' + selections[k];
    });
    return kind + '|' + id + '|' + parts.join('&');
  }

  function computeLine(cartLine) {
    var item = getItem(cartLine.kind, cartLine.id);
    if (!item) {
      return {
        key: cartLine.key, kind: cartLine.kind, id: cartLine.id, qty: cartLine.qty,
        name: '(삭제된 상품)', image: '', unitPrice: 0, lineTotal: 0,
        optionList: [], optionsText: '', available: false
      };
    }
    var optionList = [];
    var deltas = 0;
    var texts = [];
    item.options.forEach(function (group) {
      var chosen = cartLine.selections[group.name];
      if (!chosen) return;
      var found = null;
      for (var i = 0; i < group.choices.length; i++) {
        if (group.choices[i].label === chosen) { found = group.choices[i]; break; }
      }
      if (!found) return;
      deltas += toNumber(found.priceDelta);
      optionList.push({ group: group.name, choice: found.label, priceDelta: toNumber(found.priceDelta) });
      texts.push(group.name + ': ' + found.label + (found.priceDelta ? ' (' + (found.priceDelta > 0 ? '+' : '') + formatPrice(found.priceDelta) + ')' : ''));
    });
    var unitPrice = toNumber(item.price) + deltas;
    var qty = cartLine.kind === 'gecko' ? 1 : Math.max(1, Math.floor(toNumber(cartLine.qty)) || 1);
    return {
      key: cartLine.key,
      kind: cartLine.kind,
      id: cartLine.id,
      qty: qty,
      name: item.name,
      morph: item.morph,
      image: item.images && item.images.length ? item.images[0] : '',
      unitPrice: unitPrice,
      lineTotal: unitPrice * qty,
      optionList: optionList,
      optionsText: texts.join(' / '),
      available: isPurchasable(cartLine.kind, item)
    };
  }

  function cartLines() {
    return state.cart.map(computeLine);
  }

  function cartCount() {
    return state.cart.reduce(function (sum, line) { return sum + (line.kind === 'gecko' ? 1 : Math.max(1, line.qty)); }, 0);
  }

  function updateCartBadge() {
    var el = byId('cartCount');
    if (!el) return;
    var count = cartCount();
    el.textContent = String(count);
    if (count > 0) el.classList.add('has-items');
    else el.classList.remove('has-items');
  }

  function addToCart(kind, id, selections, qty) {
    var item = getItem(kind, id);
    if (!item || !isPurchasable(kind, item)) return false;
    var key = buildCartKey(kind, id, selections);
    if (kind === 'gecko') {
      for (var i = 0; i < state.cart.length; i++) {
        if (state.cart[i].kind === 'gecko' && state.cart[i].id === id) {
          toast('이미 장바구니에 담긴 개체입니다.');
          return false;
        }
      }
      state.cart.push({ key: key, kind: kind, id: id, selections: selections, qty: 1 });
    } else {
      var merged = false;
      for (var j = 0; j < state.cart.length; j++) {
        if (state.cart[j].key === key) {
          state.cart[j].qty = Math.min(99, state.cart[j].qty + Math.max(1, qty || 1));
          merged = true;
          break;
        }
      }
      if (!merged) state.cart.push({ key: key, kind: kind, id: id, selections: selections, qty: Math.max(1, qty || 1) });
    }
    saveCart();
    updateCartBadge();
    return true;
  }

  function setCartQty(index, qty) {
    if (index < 0 || index >= state.cart.length) return;
    var line = state.cart[index];
    if (line.kind === 'gecko') return;
    line.qty = Math.max(1, Math.min(99, Math.floor(toNumber(qty)) || 1));
    saveCart();
    updateCartBadge();
  }

  function removeCartLine(index) {
    if (index < 0 || index >= state.cart.length) return;
    state.cart.splice(index, 1);
    saveCart();
    updateCartBadge();
  }

  /* ---------- storefront rendering ---------- */
  function applyConfigToStatic() {
    var cfg = state.config;
    var bank = cfg.bank;
    var set = function (id, text) {
      var el = byId(id);
      if (el) el.textContent = text;
    };
    set('guideBankName', bank.bankName);
    set('guideBankNumber', bank.accountNumber);
    set('guideBankHolder', bank.accountHolder);
    set('guideNotice', cfg.orderNotice);
    set('guidePickupNote', cfg.pickupNote);
    ['guideOpenChat', 'footerOpenChat'].forEach(function (id) {
      var el = byId(id);
      if (el) el.href = cfg.openChatUrl;
    });
    ['guideDirectChat', 'footerDirectChat'].forEach(function (id) {
      var el = byId(id);
      if (el) el.href = cfg.directChatUrl;
    });
  }

  function loadingHtml(label) {
    return '<div class="empty-state"><div class="spinner" aria-hidden="true"></div><p>' + escapeHtml(label || '불러오는 중…') + '</p></div>';
  }

  function errorHtml() {
    return '<div class="empty-state"><img src="assets/logo-symbol.png" alt="" />' +
      '<h3>목록을 불러오지 못했어요</h3>' +
      '<p>잠시 후 다시 시도해 주세요. 계속되면 오픈채팅으로 문의해 주세요.</p>' +
      '<button class="btn btn-small btn-outline" type="button" data-retry-load>다시 불러오기</button></div>';
  }

  function emptyGeckoHtml(filtered) {
    if (filtered) {
      return '<div class="empty-state"><h3>해당 상태의 개체가 없어요</h3><p>다른 상태 필터를 선택해 보세요.</p></div>';
    }
    return '<div class="empty-state"><img src="assets/logo-symbol.png" alt="" />' +
      '<h3>분양 개체를 준비하고 있어요</h3>' +
      '<p>새 개체가 나오면 오픈채팅방에서 가장 먼저 알려드립니다.</p>' +
      '<a class="btn btn-small btn-primary" href="' + escapeHtml(state.config.openChatUrl) + '" target="_blank" rel="noopener">오픈채팅방에서 소식 받기</a></div>';
  }

  function emptySupplyHtml() {
    return '<div class="empty-state"><img src="assets/logo-symbol.png" alt="" />' +
      '<h3>용품을 준비하고 있어요</h3>' +
      '<p>사육에 필요한 용품이 준비되면 이곳에 올려드릴게요.</p>' +
      '<a class="btn btn-small btn-outline" href="' + escapeHtml(state.config.openChatUrl) + '" target="_blank" rel="noopener">오픈채팅으로 문의하기</a></div>';
  }

  function geckoCardHtml(item) {
    var img = item.images.length ? item.images[0] : '';
    var inactive = item.status !== '분양중';
    var age = calcAge(item.hatchDate);
    var meta = [];
    meta.push('<span>' + escapeHtml(item.sex) + '</span>');
    if (item.hatchDate) meta.push('<span>' + escapeHtml(formatDate(item.hatchDate)) + (age ? ' (' + escapeHtml(age) + ')' : '') + '</span>');
    if (item.weight !== '') meta.push('<span>' + escapeHtml(item.weight) + 'g</span>');
    return '<article class="item-card' + (inactive ? ' is-inactive' : '') + '">' +
      '<button class="item-card-link" type="button" data-open-item data-kind="gecko" data-id="' + escapeHtml(item.id) + '" aria-label="' + escapeHtml(item.name) + ' 상세 보기"></button>' +
      '<div class="card-media' + (img ? '' : ' card-media-empty') + '">' +
      (img ? '<img src="' + escapeHtml(img) + '" alt="' + escapeHtml(item.name) + ' 사진" loading="lazy" />' : '<img src="assets/logo-symbol.png" alt="" />') +
      '<span class="card-badge ' + badgeClass(item.status) + '">' + escapeHtml(item.status) + '</span>' +
      (item.images.length > 1 ? '<span class="card-photo-count">사진 ' + item.images.length + '</span>' : '') +
      '</div>' +
      '<div class="card-body">' +
      '<p class="card-morph">' + escapeHtml(item.morph || '크레스티드 게코') + '</p>' +
      '<h3 class="card-name">' + escapeHtml(item.name) + '</h3>' +
      '<div class="card-meta">' + meta.join('') + '</div>' +
      '<p class="card-price">' + escapeHtml(formatPrice(item.price)) + '</p>' +
      '</div>' +
      '</article>';
  }

  function supplyCardHtml(item) {
    var img = item.images.length ? item.images[0] : '';
    var soldOut = item.status === '품절';
    var optNames = item.options.map(function (o) { return o.name; }).join(' · ');
    var meta = ['<span>' + escapeHtml(optNames || '단일 구성') + '</span>'];
    if (item.options.length) meta.push('<span>옵션 선택</span>');
    return '<article class="item-card' + (soldOut ? ' is-inactive' : '') + '">' +
      '<button class="item-card-link" type="button" data-open-item data-kind="supply" data-id="' + escapeHtml(item.id) + '" aria-label="' + escapeHtml(item.name) + ' 상세 보기"></button>' +
      '<div class="card-media' + (img ? '' : ' card-media-empty') + '">' +
      (img ? '<img src="' + escapeHtml(img) + '" alt="' + escapeHtml(item.name) + ' 사진" loading="lazy" />' : '<img src="assets/logo-symbol.png" alt="" />') +
      '<span class="card-badge ' + badgeClass(item.status) + '">' + escapeHtml(item.status) + '</span>' +
      (item.images.length > 1 ? '<span class="card-photo-count">사진 ' + item.images.length + '</span>' : '') +
      '</div>' +
      '<div class="card-body">' +
      '<p class="card-morph">렙타일 용품</p>' +
      '<h3 class="card-name">' + escapeHtml(item.name) + '</h3>' +
      '<div class="card-meta">' + meta.join('') + '</div>' +
      (item.description ? '<p class="card-desc-snippet">' + escapeHtml(item.description) + '</p>' : '') +
      '<p class="card-price">' + escapeHtml(formatPrice(item.price)) + '</p>' +
      '</div>' +
      '</article>';
  }

  function renderGeckos() {
    var grid = byId('geckoGrid');
    if (!grid) return;
    if (!state.loaded) {
      grid.innerHTML = loadingHtml('분양 개체를 불러오는 중…');
      return;
    }
    if (state.loadError) {
      grid.innerHTML = errorHtml();
      return;
    }
    var all = state.catalog.geckos;
    if (all.length === 0) {
      grid.innerHTML = emptyGeckoHtml(false);
      return;
    }
    var filtered = state.geckoFilter === 'all'
      ? all
      : all.filter(function (g) { return g.status === state.geckoFilter; });
    if (filtered.length === 0) {
      grid.innerHTML = emptyGeckoHtml(true);
      return;
    }
    grid.innerHTML = filtered.map(geckoCardHtml).join('');
  }

  function renderSupplies() {
    var grid = byId('supplyGrid');
    if (!grid) return;
    if (!state.loaded) {
      grid.innerHTML = loadingHtml('용품을 불러오는 중…');
      return;
    }
    if (state.loadError) {
      grid.innerHTML = errorHtml();
      return;
    }
    var all = state.catalog.supplies;
    if (all.length === 0) {
      grid.innerHTML = emptySupplyHtml();
      return;
    }
    grid.innerHTML = all.map(supplyCardHtml).join('');
  }

  function renderAll() {
    renderGeckos();
    renderSupplies();
    updateCartBadge();
  }

  function loadData() {
    state.loaded = false;
    state.loadError = null;
    renderAll();
    return Promise.all([
      fetchJson('data/config.json').catch(function () { return null; }),
      fetchJson('data/catalog.json').catch(function (err) { throw err; })
    ]).then(function (results) {
      state.config = normalizeConfig(results[0]);
      state.catalog = normalizeCatalog(results[1]);
      state.loaded = true;
      applyConfigToStatic();
      renderAll();
    }).catch(function (err) {
      state.config = normalizeConfig(null);
      state.loadError = err;
      applyConfigToStatic();
      renderAll();
    });
  }

  /* ---------- modal ---------- */
  var lastFocused = null;

  function openModal(html) {
    var modal = byId('modal');
    var body = byId('modalBody');
    if (!modal || !body) return;
    if (modal.hidden) lastFocused = document.activeElement;
    body.innerHTML = html;
    body.scrollTop = 0;
    modal.hidden = false;
    document.body.classList.add('modal-open');
    var panel = modal.querySelector('.modal-panel');
    if (panel) {
      try { panel.focus({ preventScroll: true }); } catch (e) { panel.focus(); }
    }
  }

  function closeModal() {
    var modal = byId('modal');
    if (!modal) return;
    modal.hidden = true;
    var body = byId('modalBody');
    if (body) body.innerHTML = '';
    document.body.classList.remove('modal-open');
    state.modal = null;
    if (lastFocused && typeof lastFocused.focus === 'function') {
      try { lastFocused.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
    lastFocused = null;
  }

  function detailGalleryHtml(item) {
    var images = item.images;
    if (!images.length) {
      return '<div class="detail-gallery-main detail-gallery-empty"><img src="assets/logo-symbol.png" alt="" /></div>';
    }
    var html = '<div class="detail-gallery-main"><img id="detailMainImg" src="' + escapeHtml(images[0]) + '" alt="' + escapeHtml(item.name) + ' 사진" /></div>';
    if (images.length > 1) {
      html += '<div class="detail-thumbs">';
      images.forEach(function (src, idx) {
        html += '<button class="detail-thumb' + (idx === 0 ? ' is-active' : '') + '" type="button" data-thumb-index="' + idx + '" aria-label="사진 ' + (idx + 1) + ' 보기">' +
          '<img src="' + escapeHtml(src) + '" alt="" /></button>';
      });
      html += '</div>';
    }
    return html;
  }

  function openItemModal(kind, id) {
    var item = getItem(kind, id);
    if (!item) {
      toast('상품 정보를 찾을 수 없어요.');
      return;
    }
    state.modal = { type: 'item', kind: kind, id: id };
    var purchasable = isPurchasable(kind, item);
    var html = '<div class="detail">' + detailGalleryHtml(item);

    html += '<div class="detail-top">' +
      '<span class="detail-status ' + badgeClass(item.status) + '">' + escapeHtml(item.status) + '</span>' +
      (kind === 'gecko' && item.morph ? '<span class="detail-morph">' + escapeHtml(item.morph) + '</span>' : '<span class="detail-morph">렙타일 용품</span>') +
      '</div>';
    html += '<h2 class="detail-name" id="modalTitle">' + escapeHtml(item.name) + '</h2>';
    html += '<p class="detail-price">' + escapeHtml(formatPrice(item.price)) + '</p>';

    if (kind === 'gecko') {
      var age = calcAge(item.hatchDate);
      html += '<dl class="spec-list">' +
        '<div class="spec"><dt>모프</dt><dd>' + escapeHtml(item.morph || '-') + '</dd></div>' +
        '<div class="spec"><dt>성별</dt><dd>' + escapeHtml(item.sex) + '</dd></div>' +
        '<div class="spec"><dt>해칭일</dt><dd>' + escapeHtml(formatDate(item.hatchDate) || '-') + (age ? ' (' + escapeHtml(age) + ')' : '') + '</dd></div>' +
        '<div class="spec"><dt>체중</dt><dd>' + (item.weight !== '' ? escapeHtml(item.weight) + 'g' : '-') + '</dd></div>' +
        '<div class="spec"><dt>부 (아비)</dt><dd>' + escapeHtml(item.father || '-') + '</dd></div>' +
        '<div class="spec"><dt>모 (어미)</dt><dd>' + escapeHtml(item.mother || '-') + '</dd></div>' +
        '</dl>';
    } else {
      html += '<dl class="spec-list">' +
        '<div class="spec"><dt>판매 상태</dt><dd>' + escapeHtml(item.status) + '</dd></div>' +
        '<div class="spec"><dt>기본가</dt><dd>' + escapeHtml(formatPrice(item.price)) + '</dd></div>' +
        '</dl>';
    }

    if (item.description) {
      html += '<div class="detail-desc">' + escapeHtml(item.description) + '</div>';
    }

    item.options.forEach(function (group, gIdx) {
      html += '<div class="option-group">' +
        '<label class="option-label" for="opt_' + gIdx + '">' + escapeHtml(group.name) + (group.required ? '<span class="req">*</span>' : '') + '</label>' +
        '<select class="select-input" id="opt_' + gIdx + '" data-option-group="' + gIdx + '">' +
        '<option value="">선택해 주세요</option>';
      group.choices.forEach(function (choice, cIdx) {
        var delta = toNumber(choice.priceDelta);
        var deltaText = delta !== 0 ? ' (' + (delta > 0 ? '+' : '') + formatPrice(delta) + ')' : '';
        html += '<option value="' + cIdx + '">' + escapeHtml(choice.label + deltaText) + '</option>';
      });
      html += '</select></div>';
    });

    html += '<div id="detailError" class="form-error" hidden></div>';

    html += '<div class="detail-actions">';
    if (kind === 'supply') {
      html += '<div class="qty-stepper" aria-label="수량">' +
        '<button type="button" data-qty-dec aria-label="수량 줄이기">−</button>' +
        '<span id="detailQty">1</span>' +
        '<button type="button" data-qty-inc aria-label="수량 늘리기">+</button>' +
        '</div>';
    }
    var addLabel = '장바구니 담기';
    if (!purchasable) {
      addLabel = kind === 'gecko' ? (item.status === '예약중' ? '예약중인 개체입니다' : '분양 완료된 개체입니다') : '품절된 상품입니다';
    }
    html += '<button class="btn btn-primary" type="button" id="detailAddBtn"' + (purchasable ? '' : ' disabled') + '>' + addLabel + '</button>';
    html += '</div></div>';

    openModal(html);

    var qty = 1;

    var body = byId('modalBody');

    body.onclick = function (ev) {
      var thumb = ev.target.closest ? ev.target.closest('[data-thumb-index]') : null;
      if (thumb) {
        var idx = Number(thumb.getAttribute('data-thumb-index'));
        var main = byId('detailMainImg');
        if (main && item.images[idx]) main.src = item.images[idx];
        var thumbs = body.querySelectorAll('.detail-thumb');
        for (var i = 0; i < thumbs.length; i++) thumbs[i].classList.toggle('is-active', thumbs[i] === thumb);
        return;
      }
      if (ev.target.closest && ev.target.closest('[data-qty-inc]')) {
        qty = Math.min(99, qty + 1);
        var qEl = byId('detailQty');
        if (qEl) qEl.textContent = String(qty);
        return;
      }
      if (ev.target.closest && ev.target.closest('[data-qty-dec]')) {
        qty = Math.max(1, qty - 1);
        var qEl2 = byId('detailQty');
        if (qEl2) qEl2.textContent = String(qty);
        return;
      }
      if (ev.target.closest && ev.target.closest('#detailAddBtn')) {
        var errEl = byId('detailError');
        var selections = {};
        var missing = '';
        item.options.forEach(function (group, gIdx) {
          var sel = body.querySelector('[data-option-group="' + gIdx + '"]');
          if (!sel) return;
          if (sel.value === '') {
            if (group.required && !missing) missing = group.name;
            return;
          }
          var choice = group.choices[Number(sel.value)];
          if (choice) selections[group.name] = choice.label;
        });
        if (missing) {
          if (errEl) {
            errEl.textContent = '「' + missing + '」 옵션을 선택해 주세요.';
            errEl.hidden = false;
          }
          return;
        }
        if (errEl) errEl.hidden = true;
        var ok = addToCart(kind, id, selections, qty);
        if (ok) {
          closeModal();
          toast('장바구니에 담았어요.');
        }
      }
    };
  }

  /* ---------- cart modal ---------- */
  function openCartModal() {
    state.modal = { type: 'cart' };
    var lines = cartLines();
    if (lines.length === 0) {
      openModal('<h2 class="modal-title" id="modalTitle">장바구니</h2>' +
        '<div class="result-view">' +
        '<div class="result-icon"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 8h14l-1.2 11.2a1.5 1.5 0 0 1-1.5 1.3H7.7a1.5 1.5 0 0 1-1.5-1.3L5 8Z"/><path d="M8.5 8V6.5a3.5 3.5 0 0 1 7 0V8"/></svg></div>' +
        '<p class="result-title">장바구니가 비어 있어요</p>' +
        '<p class="result-sub">마음에 드는 분양 개체나 용품을 담아 주세요.</p>' +
        '<div class="modal-actions"><button class="btn btn-primary btn-block" type="button" data-close-modal>둘러보기</button></div>' +
        '</div>');
      return;
    }

    var hasUnavailable = lines.some(function (l) { return !l.available; });
    var total = lines.reduce(function (sum, l) { return sum + (l.available ? l.lineTotal : 0); }, 0);

    var html = '<h2 class="modal-title" id="modalTitle">장바구니 <span class="section-title-en">Cart</span></h2><div class="cart-list">';
    lines.forEach(function (line, index) {
      var kindText = line.kind === 'gecko' ? '분양' : '용품';
      html += '<div class="cart-item">' +
        '<div class="cart-item-thumb' + (line.image ? '' : ' is-empty') + '">' +
        (line.image ? '<img src="' + escapeHtml(line.image) + '" alt="" />' : '<img src="assets/logo-symbol.png" alt="" />') +
        '</div>' +
        '<div class="cart-item-info">' +
        '<p class="cart-item-kind">' + kindText + '</p>' +
        '<p class="cart-item-name">' + escapeHtml(line.name) + '</p>' +
        (line.optionsText ? '<p class="cart-item-opts">' + escapeHtml(line.optionsText) + '</p>' : '') +
        (line.available ? '' : '<p class="cart-item-opts">현재 구매할 수 없는 상품입니다. 삭제 후 다시 담아 주세요.</p>') +
        '<p class="cart-item-price">' + escapeHtml(formatPrice(line.lineTotal)) + (line.qty > 1 ? ' <span style="font-weight:500;color:var(--charcoal-55)">(' + escapeHtml(formatPrice(line.unitPrice)) + ' × ' + line.qty + ')</span>' : '') + '</p>' +
        '</div>' +
        '<div class="cart-item-side">' +
        (line.kind === 'supply'
          ? '<div class="qty-stepper is-small" aria-label="수량"><button type="button" data-cart-dec="' + index + '" aria-label="수량 줄이기">−</button><span>' + line.qty + '</span><button type="button" data-cart-inc="' + index + '" aria-label="수량 늘리기">+</button></div>'
          : '<span class="cart-item-opts">수량 1</span>') +
        '<button class="btn-link" type="button" data-cart-remove="' + index + '">삭제</button>' +
        '</div>' +
        '</div>';
    });
    html += '</div>';
    html += '<div class="cart-summary"><div class="cart-total-row"><span>합계</span><strong>' + escapeHtml(formatPrice(total)) + '</strong></div></div>';
    html += '<div class="notice-banner"><span class="notice-mark" aria-hidden="true">!</span><span>' + escapeHtml(state.config.orderNotice) + '</span></div>';
    html += '<div class="modal-actions">' +
      (hasUnavailable
        ? '<p class="form-error">구매할 수 없는 상품이 포함되어 있어요. 해당 상품을 삭제한 뒤 주문해 주세요.</p>'
        : '<button class="btn btn-primary btn-block" type="button" data-cart-checkout>주문서 작성하기</button>') +
      '<button class="btn-link" type="button" data-close-modal>계속 둘러보기</button>' +
      '</div>';

    openModal(html);

    var body = byId('modalBody');
    body.onclick = function (ev) {
      var t = ev.target.closest ? ev.target.closest('button') : null;
      if (!t) return;
      if (t.hasAttribute('data-cart-inc')) {
        var i = Number(t.getAttribute('data-cart-inc'));
        if (state.cart[i]) { setCartQty(i, state.cart[i].qty + 1); openCartModal(); }
      } else if (t.hasAttribute('data-cart-dec')) {
        var j = Number(t.getAttribute('data-cart-dec'));
        if (state.cart[j]) { setCartQty(j, state.cart[j].qty - 1); openCartModal(); }
      } else if (t.hasAttribute('data-cart-remove')) {
        var k = Number(t.getAttribute('data-cart-remove'));
        removeCartLine(k);
        openCartModal();
      } else if (t.hasAttribute('data-cart-checkout')) {
        openCheckoutModal();
      }
    };
  }

  /* ---------- checkout ---------- */
  function openCheckoutModal() {
    var lines = cartLines();
    var availableLines = lines.filter(function (l) { return l.available; });
    if (availableLines.length === 0 || availableLines.length !== lines.length) {
      openCartModal();
      return;
    }
    state.modal = { type: 'checkout' };
    var total = availableLines.reduce(function (sum, l) { return sum + l.lineTotal; }, 0);
    var cfg = state.config;

    var mini = '<div class="order-mini-list">';
    availableLines.forEach(function (l) {
      mini += '<div class="order-mini-row"><span>' + escapeHtml(l.name) + (l.optionsText ? ' <span style="color:var(--charcoal-55)">· ' + escapeHtml(l.optionsText) + '</span>' : '') + ' × ' + l.qty + '</span><span>' + escapeHtml(formatPrice(l.lineTotal)) + '</span></div>';
    });
    mini += '<div class="order-mini-total"><span>합계</span><span>' + escapeHtml(formatPrice(total)) + '</span></div></div>';

    var methodOptions = cfg.deliveryMethods.map(function (m) {
      return '<option value="' + escapeHtml(m) + '">' + escapeHtml(m) + '</option>';
    }).join('');

    var html = '<h2 class="modal-title" id="modalTitle">주문서 작성</h2>' +
      mini +
      '<div class="notice-banner"><span class="notice-mark" aria-hidden="true">!</span><span>' + escapeHtml(cfg.orderNotice) + '</span></div>' +
      '<div class="bank-panel">' +
      '<div class="bank-panel-info">' +
      '<span class="bank-panel-label">입금 계좌</span>' +
      '<span class="bank-panel-number">' + escapeHtml(cfg.bank.bankName + ' ' + cfg.bank.accountNumber) + '</span>' +
      '<span class="bank-panel-holder">예금주 ' + escapeHtml(cfg.bank.accountHolder) + '</span>' +
      '</div>' +
      '<button class="btn btn-small" type="button" data-copy-account>계좌번호 복사</button>' +
      '</div>' +
      '<form id="checkoutForm" novalidate>' +
      '<div class="form-row-2">' +
      '<div class="form-field"><label for="coOrderer">주문자명<span class="req">*</span></label>' +
      '<input class="text-input" id="coOrderer" name="orderer" type="text" autocomplete="name" placeholder="이름" required /></div>' +
      '<div class="form-field"><label for="coDepositor">입금자명<span class="req">*</span></label>' +
      '<input class="text-input" id="coDepositor" name="depositor" type="text" placeholder="입금자명" readonly required />' +
      '<label class="check-row"><input type="checkbox" id="coSame" checked /> 주문자명과 동일</label>' +
      '</div>' +
      '</div>' +
      '<div id="coMismatch" class="mismatch-box" hidden>' +
      '<div><strong>' + escapeHtml(cfg.orderNotice) + '</strong>입금자명이 주문자명과 달라 입금 확인이 늦어질 수 있어요. 그래도 이 이름으로 입금하시겠다면 아래를 체크해 주세요.' +
      '<label class="check-row"><input type="checkbox" id="coConfirmDiff" /> 입금자명이 주문자명과 다른 것을 확인했습니다</label></div>' +
      '</div>' +
      '<div class="form-field"><label for="coPhone">연락처<span class="req">*</span></label>' +
      '<input class="text-input" id="coPhone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="010-0000-0000" required /></div>' +
      '<div class="form-field"><label for="coMethod">수령 방법<span class="req">*</span></label>' +
      '<select class="select-input" id="coMethod" name="deliveryMethod" required>' + methodOptions + '</select>' +
      '<p class="form-hint" id="coMethodHint"></p></div>' +
      '<div class="form-field" id="coAddressField" hidden>' +
      '<label for="coAddress">배송지<span class="req">*</span></label>' +
      '<textarea class="textarea-input" id="coAddress" name="address" placeholder="받으실 주소를 도로명·상세 주소까지 입력해 주세요."></textarea></div>' +
      '<div class="form-field"><label for="coMemo">요청사항</label>' +
      '<textarea class="textarea-input" id="coMemo" name="memo" placeholder="요청하실 사항이 있으면 적어 주세요."></textarea></div>' +
      '<div id="checkoutError" class="form-error" hidden></div>' +
      '<div class="modal-actions">' +
      '<button class="btn btn-primary btn-block" type="submit" id="checkoutSubmitBtn">' + (isWebhookConfigured(cfg.orderWebhookUrl) ? '주문하기' : '주문 내역 만들기') + '</button>' +
      '<p class="form-hint" style="text-align:center">' + (isWebhookConfigured(cfg.orderWebhookUrl)
        ? '주문 버튼을 누르면 주문 내용이 바로 접수됩니다. 입금 확인 후 오픈채팅으로 안내드립니다.'
        : '주문 버튼을 누르면 주문 내역이 준비됩니다. 복사해서 오픈채팅으로 보내 주세요.') + '</p>' +
      '</div>' +
      '</form>';

    openModal(html);

    var body = byId('modalBody');
    var orderer = byId('coOrderer');
    var depositor = byId('coDepositor');
    var same = byId('coSame');
    var mismatch = byId('coMismatch');
    var confirmDiff = byId('coConfirmDiff');
    var method = byId('coMethod');
    var addressField = byId('coAddressField');
    var address = byId('coAddress');
    var methodHint = byId('coMethodHint');
    var errorBox = byId('checkoutError');

    function syncNameFields() {
      if (same.checked) {
        depositor.value = orderer.value;
        depositor.readOnly = true;
        mismatch.hidden = true;
        confirmDiff.checked = false;
      } else {
        depositor.readOnly = false;
      }
      checkMismatch();
    }

    function checkMismatch() {
      var differs = !same.checked && depositor.value.trim() !== '' && orderer.value.trim() !== '' && depositor.value.trim() !== orderer.value.trim();
      mismatch.hidden = !differs;
      if (!differs) confirmDiff.checked = false;
    }

    function syncMethod() {
      var isDelivery = method.value.indexOf('택배') >= 0 || method.value.indexOf('배송') >= 0;
      addressField.hidden = !isDelivery;
      address.required = isDelivery;
      if (isDelivery) {
        methodHint.textContent = '택배 발송을 선택하시면 배송지 주소를 입력해 주세요. 배송비는 안내 시 함께 알려드립니다.';
      } else {
        methodHint.textContent = cfg.pickupNote;
      }
    }

    orderer.addEventListener('input', syncNameFields);
    same.addEventListener('change', syncNameFields);
    depositor.addEventListener('input', checkMismatch);
    confirmDiff.addEventListener('change', function () {
      if (confirmDiff.checked) errorBox.hidden = true;
    });
    method.addEventListener('change', syncMethod);
    syncNameFields();
    syncMethod();

    var form = byId('checkoutForm');
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (form.dataset.busy === '1') return;
      errorBox.hidden = true;

      var ordererVal = orderer.value.trim();
      var depositorVal = depositor.value.trim();
      var phoneVal = byId('coPhone').value.trim();
      var methodVal = method.value;
      var isDelivery = addressField.hidden === false;
      var addressVal = address.value.trim();
      var memoVal = byId('coMemo').value.trim();

      function fail(msg, focusEl) {
        errorBox.textContent = msg;
        errorBox.hidden = false;
        if (focusEl && typeof focusEl.focus === 'function') focusEl.focus();
        if (typeof errorBox.scrollIntoView === 'function') errorBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }

      if (!ordererVal) { fail('주문자명을 입력해 주세요.', orderer); return; }
      if (!depositorVal) { fail('입금자명을 입력해 주세요.', depositor); return; }
      if (depositorVal !== ordererVal && !confirmDiff.checked) {
        fail(cfg.orderNotice + '\n입금자명을 주문자명과 동일하게 바꾸시거나, 다르게 입금하시려면 확인 체크박스를 선택해 주세요.', depositor);
        return;
      }
      if (!phoneVal || !/^[0-9+\-\s()]{8,20}$/.test(phoneVal)) { fail('연락처를 올바르게 입력해 주세요. (예: 010-0000-0000)', byId('coPhone')); return; }
      if (!methodVal) { fail('수령 방법을 선택해 주세요.', method); return; }
      if (isDelivery && !addressVal) { fail('배송지 주소를 입력해 주세요.', address); return; }

      var order = buildOrder({
        name: ordererVal,
        depositor: depositorVal,
        phone: phoneVal,
        deliveryMethod: methodVal,
        address: isDelivery ? addressVal : '',
        memo: memoVal
      }, availableLines, total);

      form.dataset.busy = '1';
      var submitBtn = byId('checkoutSubmitBtn');
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = isWebhookConfigured(cfg.orderWebhookUrl) ? '주문 접수 중…' : '주문 내역 준비 중…';
      }

      submitOrder(order).then(function (result) {
        submitted(result.ok, order, result.error);
      });
    });
  }

  function pad(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function buildOrder(customer, lines, total) {
    var now = new Date();
    var datePart = String(now.getFullYear()) + pad(now.getMonth() + 1) + pad(now.getDate());
    var rand = Math.random().toString(36).slice(2, 6).toUpperCase();
    var orderId = 'MAC-' + datePart + '-' + rand;
    var items = lines.map(function (l) {
      return {
        kind: l.kind,
        id: l.id,
        name: l.name,
        options: l.optionList,
        unitPrice: l.unitPrice,
        qty: l.qty,
        lineTotal: l.lineTotal
      };
    });
    return {
      type: 'order',
      source: 'macalidonia-site',
      orderId: orderId,
      submittedAt: now.toISOString(),
      customer: customer,
      items: items,
      total: total,
      bank: {
        bankName: state.config.bank.bankName,
        accountNumber: state.config.bank.accountNumber,
        accountHolder: state.config.bank.accountHolder
      },
      notice: state.config.orderNotice,
      pageUrl: location.href
    };
  }

  function submitOrder(order) {
    var url = state.config.orderWebhookUrl;
    if (!isWebhookConfigured(url)) {
      return Promise.resolve({ ok: false, error: 'no-webhook' });
    }
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(order),
      redirect: 'follow'
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.text().then(function (text) {
        var data = null;
        try { data = JSON.parse(text); } catch (e) { data = null; }
        if (data && data.ok === false) throw new Error(data.error || '서버에서 주문을 거절했습니다.');
        return { ok: true, data: data };
      });
    }).catch(function (err) {
      return { ok: false, error: err && err.message ? err.message : 'network-error' };
    });
  }

  function formatDateTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function buildOrderText(order) {
    var c = order.customer;
    var lines = [];
    lines.push('[마칼리도니아 주문서]');
    lines.push('주문번호: ' + order.orderId);
    lines.push('주문일시: ' + formatDateTime(order.submittedAt));
    lines.push('');
    lines.push('주문자명: ' + c.name);
    lines.push('입금자명: ' + c.depositor);
    lines.push('연락처: ' + c.phone);
    lines.push('수령 방법: ' + c.deliveryMethod);
    if (c.address) lines.push('배송지: ' + c.address);
    if (c.memo) lines.push('요청사항: ' + c.memo);
    lines.push('');
    lines.push('■ 주문 상품');
    order.items.forEach(function (item, idx) {
      lines.push((idx + 1) + '. ' + item.name + ' (' + (item.kind === 'gecko' ? '분양' : '용품') + ') - ' + formatPrice(item.lineTotal));
      if (item.options && item.options.length) {
        lines.push('   옵션: ' + item.options.map(function (o) {
          return o.group + ': ' + o.choice + (o.priceDelta ? ' (' + (o.priceDelta > 0 ? '+' : '') + formatPrice(o.priceDelta) + ')' : '');
        }).join(' / '));
      }
      lines.push('   수량: ' + item.qty + (item.qty > 1 ? ' (개당 ' + formatPrice(item.unitPrice) + ')' : ''));
    });
    lines.push('');
    lines.push('합계: ' + formatPrice(order.total));
    lines.push('입금계좌: ' + order.bank.bankName + ' ' + order.bank.accountNumber + ' ' + order.bank.accountHolder);
    lines.push('※ ' + order.notice);
    return lines.join('\n');
  }

  function showOrderResult(success, order, error) {
    var text = buildOrderText(order);
    state.lastOrderText = text;
    var cfg = state.config;
    var html = '';

    if (success) {
      html = '<div class="result-view">' +
        '<div class="result-icon"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>' +
        '<h2 class="result-title" id="modalTitle">주문이 접수되었습니다</h2>' +
        '<p class="result-sub">주문번호 <strong>' + escapeHtml(order.orderId) + '</strong><br />아래 계좌로 주문 금액을 입금해 주세요. 입금 확인 후 오픈채팅으로 연락드립니다.</p>' +
        '<div class="bank-panel">' +
        '<div class="bank-panel-info"><span class="bank-panel-label">입금 계좌</span>' +
        '<span class="bank-panel-number">' + escapeHtml(cfg.bank.bankName + ' ' + cfg.bank.accountNumber) + '</span>' +
        '<span class="bank-panel-holder">예금주 ' + escapeHtml(cfg.bank.accountHolder) + ' · ' + escapeHtml(formatPrice(order.total)) + '</span></div>' +
        '<button class="btn btn-small" type="button" data-copy-account>계좌번호 복사</button>' +
        '</div>' +
        '<div class="notice-banner"><span class="notice-mark" aria-hidden="true">!</span><span>' + escapeHtml(cfg.orderNotice) + '</span></div>' +
        '<pre class="summary-pre">' + escapeHtml(text) + '</pre>' +
        '<div class="modal-actions">' +
        '<button class="btn btn-primary btn-block" type="button" data-copy-summary>주문 내역 복사</button>' +
        '<a class="btn btn-outline btn-block" href="' + escapeHtml(cfg.directChatUrl) + '" target="_blank" rel="noopener">카카오톡 오픈톡으로 주문 문의</a>' +
        '<button class="btn-link" type="button" data-close-modal>쇼핑 계속하기</button>' +
        '</div></div>';
      state.cart = [];
      saveCart();
      updateCartBadge();
    } else {
      var subtitle = error === 'no-webhook'
        ? '아래 주문 내역을 복사해서 카카오톡 오픈톡으로 보내 주세요. 입금 확인 후 안내드립니다.'
        : '자동 접수 연결에 실패했어요. 아래 주문 내역을 복사해서 카카오톡 오픈톡으로 보내 주세요.';
      html = '<div class="result-view">' +
        '<div class="result-icon is-warn"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 7v6"/><circle cx="12" cy="17" r="0.6" fill="currentColor"/><path d="M10.3 3.9L2.6 17.2A2 2 0 0 0 4.3 20.2h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/></svg></div>' +
        '<h2 class="result-title" id="modalTitle">주문 내역을 준비했어요</h2>' +
        '<p class="result-sub">' + escapeHtml(subtitle) + '</p>' +
        '<div class="bank-panel">' +
        '<div class="bank-panel-info"><span class="bank-panel-label">입금 계좌</span>' +
        '<span class="bank-panel-number">' + escapeHtml(cfg.bank.bankName + ' ' + cfg.bank.accountNumber) + '</span>' +
        '<span class="bank-panel-holder">예금주 ' + escapeHtml(cfg.bank.accountHolder) + ' · ' + escapeHtml(formatPrice(order.total)) + '</span></div>' +
        '<button class="btn btn-small" type="button" data-copy-account>계좌번호 복사</button>' +
        '</div>' +
        '<div class="notice-banner"><span class="notice-mark" aria-hidden="true">!</span><span>' + escapeHtml(cfg.orderNotice) + '</span></div>' +
        '<pre class="summary-pre">' + escapeHtml(text) + '</pre>' +
        '<div class="modal-actions">' +
        '<button class="btn btn-primary btn-block" type="button" data-copy-summary>주문 내역 복사</button>' +
        '<a class="btn btn-outline btn-block" href="' + escapeHtml(cfg.directChatUrl) + '" target="_blank" rel="noopener">카카오톡 오픈톡으로 주문 내역 보내기</a>' +
        '<button class="btn-link" type="button" data-close-modal>닫기</button>' +
        '</div></div>';
    }

    state.modal = { type: 'result' };
    openModal(html);
    var body = byId('modalBody');
    body.onclick = function (ev) {
      var t = ev.target.closest ? ev.target.closest('button') : null;
      if (!t) return;
      if (t.hasAttribute('data-copy-summary')) {
        copyText(state.lastOrderText, '주문 내역이 복사되었습니다.');
      } else if (t.hasAttribute('data-copy-account')) {
        copyAccount();
      }
    };
  }

  function submitted(ok, order, error) {
    showOrderResult(ok, order, error);
  }

  /* ---------- admin route ---------- */
  function handleRoute() {
    var isAdmin = location.hash === '#admin';
    var storefront = byId('storefrontView');
    var adminView = byId('adminView');
    var header = byId('siteHeader');
    var footer = byId('siteFooter');

    if (isAdmin) {
      if (storefront) storefront.hidden = true;
      if (adminView) adminView.hidden = false;
      if (header) header.hidden = true;
      if (footer) footer.hidden = true;
      document.body.classList.add('admin-mode');
      window.scrollTo(0, 0);
      if (window.MacAdmin && typeof window.MacAdmin.mount === 'function') {
        window.MacAdmin.mount();
      }
    } else {
      if (storefront) storefront.hidden = false;
      if (adminView) adminView.hidden = true;
      if (header) header.hidden = false;
      if (footer) footer.hidden = false;
      document.body.classList.remove('admin-mode');
      if (window.MacAdmin && typeof window.MacAdmin.unmount === 'function') {
        window.MacAdmin.unmount();
      }
      if (state.wasAdmin) {
        state.wasAdmin = false;
        loadData();
        var anchor = location.hash;
        if (anchor && anchor.length > 1) {
          setTimeout(function () {
            var target = document.getElementById(anchor.slice(1));
            if (target) target.scrollIntoView();
          }, 60);
        }
      }
    }
    if (isAdmin) state.wasAdmin = true;
  }

  /* ---------- global event wiring ---------- */
  function bindEvents() {
    document.addEventListener('click', function (ev) {
      var target = ev.target;
      if (!target || !target.closest) return;

      if (target.closest('[data-close-modal]')) {
        closeModal();
        return;
      }
      if (target.closest('#cartOpenBtn')) {
        openCartModal();
        return;
      }
      if (target.closest('#adminLockBtn')) {
        if (location.hash !== '#admin') location.hash = '#admin';
        else handleRoute();
        return;
      }
      if (target.closest('[data-copy-account]')) {
        copyAccount();
        return;
      }
      if (target.closest('[data-retry-load]')) {
        loadData();
        return;
      }
      var openItem = target.closest('[data-open-item]');
      if (openItem) {
        openItemModal(openItem.getAttribute('data-kind'), openItem.getAttribute('data-id'));
        return;
      }
      var chip = target.closest('#geckoFilters .chip');
      if (chip) {
        state.geckoFilter = chip.getAttribute('data-status') || 'all';
        var chips = document.querySelectorAll('#geckoFilters .chip');
        for (var i = 0; i < chips.length; i++) chips[i].classList.toggle('is-active', chips[i] === chip);
        renderGeckos();
        return;
      }
    });

    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        var modal = byId('modal');
        if (modal && !modal.hidden) closeModal();
      }
    });

    window.addEventListener('hashchange', handleRoute);
  }

  function init() {
    loadCart();
    state.config = normalizeConfig(null);
    applyConfigToStatic();
    bindEvents();
    handleRoute();
    loadData();
  }

  window.MacApp = {
    toast: toast,
    escapeHtml: escapeHtml,
    formatPrice: formatPrice,
    normalizeConfig: normalizeConfig,
    normalizeCatalog: normalizeCatalog,
    isWebhookConfigured: isWebhookConfigured,
    refreshData: loadData,
    accountSummary: accountSummary
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
