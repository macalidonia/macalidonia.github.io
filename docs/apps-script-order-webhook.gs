/**
 * =========================================================
 * 마칼리도니아(MACALIDONIA) 주문·회원 웹훅 — Google Apps Script
 * =========================================================
 * 고객이 사이트에서 '주문하기'를 누르면
 *   1) Google 시트 '주문'에 주문 내역을 한 줄씩 자동 기록
 *   2) 크리스님 Gmail로 새 주문 알림 메일 즉시 발송
 * 사이트의 회원 기능(회원가입·로그인·정보수정·주문내역 조회)과
 * 관리자 회원 관리(회원 목록·등급 변경)도 이 웹훅 하나로 처리합니다.
 *
 * [설치 순서]
 * 1. 새 Google 스프레드시트를 만들고 이름을 정합니다. (예: 마칼리도니아 주문 장부)
 * 2. 상단 메뉴 → 확장 프로그램 → Apps Script 를 엽니다.
 * 3. 기본 코드를 모두 지우고 이 파일 내용 전체를 붙여넣습니다.
 * 4. 아래 CONFIG의 NOTIFY_EMAIL에 알림 받을 Gmail 주소를 적습니다.
 *    (예: 'shkim9200@gmail.com' — 비워 두면 스프레드시트 소유 계정으로 발송)
 * 5. 저장(💾) → 배포 → 새 배포 → 유형 선택(⚙️) → '웹 앱'
 *    - 설명: 마칼리도니아 주문 웹훅
 *    - 다음 사용자로 실행: 나
 *    - 액세스 권한: 모든 사용자(Anyone)
 *    → 배포 → 권한 승인(구글 계정으로 로그인 → 고급 → 안전하지 않음으로 이동 → 허용)
 * 6. 생성된 '웹 앱 URL'을 복사합니다. (https://script.google.com/macros/s/.../exec)
 * 7. 마칼리도니아 사이트 → 관리자(#admin) → 주문·설정 → 주문 알림 웹훅 URL에 붙여넣기 → 설정 저장
 *    (이미 배포한 웹훅이 있으면, 코드를 붙여넣은 뒤 '배포 관리 → 수정 → 버전: 새 버전'으로 다시 배포)
 *
 * [입금 계좌 설정 — 스크립트 속성 (API v3부터)]
 * 입금 계좌는 공개 저장소(config.json)에 두지 않고, Apps Script 스크립트 속성에서 읽어
 * 사이트의 읽기 전용 GET 응답(bank)과 주문 알림 메일에 사용합니다.
 * Apps Script 왼쪽 톱니바퀴(프로젝트 설정) → 스크립트 속성 → 스크립트 속성 추가
 *   BANK_NAME     : 은행 이름 (예: 카카오뱅크)
 *   BANK_ACCOUNT  : 계좌번호 (숫자만, 공백 없이)
 *   BANK_HOLDER   : 예금주
 * 세 값이 모두 있어야 사이트가 계좌를 표시합니다. 비어 있으면 사이트는 config.json의
 * 기존 계좌 값을 폴백으로 사용합니다.
 *
 * [관리자 키 설정 — 회원 목록·등급 변경에 필요]
 * Apps Script 왼쪽 톱니바퀴(프로젝트 설정) → 스크립트 속성 → 스크립트 속성 추가
 *   속성 이름: ADMIN_SECRET
 *   값: 크리스님만 아는 긴 영문·숫자 문자열 (예: 32자 이상)
 * 이 값은 사이트 코드·시트 어디에도 저장되지 않으며, #admin [회원·문자] 탭에 한 번 입력하면
 * 그 브라우저(localStorage)에만 저장됩니다.
 *
 * [확인 방법]
 * 배포한 웹 앱 URL을 브라우저 주소창에 열면
 *   {"ok":true,"service":"macalidonia-order-webhook","bank":{"bankName":"...","accountNumber":"...","accountHolder":"...","configured":true},"apiVersion":3}
 * 처럼 보이면 정상입니다.
 * 웹 앱을 다시 배포할 때는 '배포 관리 → 수정 → 버전: 새 버전'으로 해야 URL이 유지됩니다.
 * (apiVersion 2 구버전 클라이언트도 회원 기능 그대로 동작합니다. GET의 bank 필드는 v3에서 추가.)
 *
 * [시트 구성]
 * - '주문'  : 접수시각 · 주문번호 · 주문자명 · 입금자명 · 연락처 · 수령방법 · 배송지 · 품목 · 옵션 · 수량 · 단가 · 금액
 *             · 할인 코드 · 할인 금액 · 용품 배송비 · 분양 배송비 · 배송 상세 · 요청사항 · 주문 합계 · 상태
 *             · 회원ID · 회원닉네임 · 회원등급 · 등급할인금액
 *             (기존 20열 구성의 시트는 첫 요청 때 끝에 회원 4열을 자동으로 붙이고 머리글을 새로 씁니다.
 *              예전 15열 구성은 요청사항 앞에 5열을 끼워 넣습니다.)
 * - '회원'  : 회원ID · 아이디 · 이메일 · 비밀번호해시 · 솔트 · 본명 · 닉네임 · 톡방참여 · 생년월일 · 휴대폰번호
 *             · 주소 · 등급 · 할인율(%) · 문자수신동의 · 관리자메모 · 가입일시 · 최근로그인 · 상태
 * - '세션'  : 토큰 · 회원ID · 만료일시 · 생성일시 (로그인 세션, 30일 만료)
 */

var CONFIG = {
  SHEET_NAME: '주문',
  MEMBER_SHEET_NAME: '회원',
  SESSION_SHEET_NAME: '세션',
  NOTIFY_EMAIL: '',        // 알림 받을 이메일 주소 (예: 'shkim9200@gmail.com'). 비워 두면 스프레드시트 소유 계정으로 발송
  SPREADSHEET_ID: ''       // 비워 두면 이 스크립트가 붙어 있는 스프레드시트를 사용
};

var API_VERSION = 3;
var TIMEZONE = 'Asia/Seoul';
var SESSION_DAYS = 30;

var HEADERS = ['접수시각', '주문번호', '주문자명', '입금자명', '연락처', '수령방법', '배송지',
  '품목', '옵션', '수량', '단가', '금액',
  '할인 코드', '할인 금액', '용품 배송비', '분양 배송비', '배송 상세',
  '요청사항', '주문 합계', '상태',
  '회원ID', '회원닉네임', '회원등급', '등급할인금액'];

var MEMBER_HEADERS = ['회원ID', '아이디', '이메일', '비밀번호해시', '솔트', '본명', '닉네임', '톡방참여',
  '생년월일', '휴대폰번호', '주소', '등급', '할인율(%)', '문자수신동의', '관리자메모', '가입일시', '최근로그인', '상태'];

var SESSION_HEADERS = ['토큰', '회원ID', '만료일시', '생성일시'];

var DEFAULT_TIER = '일반회원';
var ACTIVE_STATUS = '활성';
var DEFAULT_STATUS = '활성';

function doGet() {
  /* 읽기 전용: 서비스 상태와 입금 계좌(스크립트 속성 BANK_*)만 내려줍니다. */
  return respond_({
    ok: true,
    service: 'macalidonia-order-webhook',
    bank: publicBank_()
  });
}

/* =========================================================
 * 입금 계좌 — 스크립트 속성 BANK_NAME · BANK_ACCOUNT · BANK_HOLDER
 * ========================================================= */
function readBankProps_() {
  var props = PropertiesService.getScriptProperties();
  var bankName = String(props.getProperty('BANK_NAME') || '').trim();
  var accountNumber = String(props.getProperty('BANK_ACCOUNT') || '').replace(/\s+/g, '');
  var accountHolder = String(props.getProperty('BANK_HOLDER') || '').trim();
  return {
    bankName: bankName,
    accountNumber: accountNumber,
    accountHolder: accountHolder,
    configured: !!(bankName && accountNumber && accountHolder)
  };
}

function publicBank_() {
  return readBankProps_();
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      throw apiError_('EMPTY_BODY', '요청 본문이 비어 있습니다.');
    }
    var req = JSON.parse(e.postData.contents);
    var type = req && req.type ? String(req.type) : '';

    if (type === 'order') return handleOrder_(req);
    if (type === 'register') return handleRegister_(req);
    if (type === 'login') return handleLogin_(req);
    if (type === 'me') return handleMe_(req);
    if (type === 'updateProfile') return handleUpdateProfile_(req);
    if (type === 'resetPassword') return handleResetPassword_(req);
    if (type === 'myOrders') return handleMyOrders_(req);
    if (type === 'adminListMembers') return handleAdminListMembers_(req);
    if (type === 'adminUpdateMember') return handleAdminUpdateMember_(req);

    /* type 이 없는 예전 형식의 주문 요청은 그대로 주문으로 처리합니다. */
    if (!type && req && req.orderId) return handleOrder_(req);

    throw apiError_('BAD_REQUEST', '알 수 없는 요청 형식입니다. (' + (type || 'type 없음') + ')');
  } catch (err) {
    return respond_({
      ok: false,
      code: (err && err.code) ? String(err.code) : 'ERROR',
      error: String(err && err.message ? err.message : err)
    });
  }
}

/* =========================================================
 * 주문 접수 (type: 'order') — 기존 동작 그대로 + 회원 정보 열 추가
 * ========================================================= */
function handleOrder_(order) {
  if (!order || (order.type && order.type !== 'order') || !order.orderId) {
    throw apiError_('BAD_REQUEST', '주문 형식이 올바르지 않습니다.');
  }

  var sheet = getOrderSheet_();

  // 같은 주문번호가 이미 기록되어 있으면 중복 저장하지 않고 성공을 돌려줍니다.
  var lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    var ids = sheet.getRange(2, 2, lastRow - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(order.orderId)) {
        return respond_({ ok: true, duplicate: true, orderId: order.orderId });
      }
    }
  }

  var receivedAt = new Date();
  var c = order.customer || {};
  var items = Array.isArray(order.items) ? order.items : [];
  var money = orderMoney_(order);

  /* 회원 정보: 회원ID가 있으면 '회원' 시트의 실제 닉네임·등급을 우선 사용하고,
     주문서에 적힌 할인율과 회원 시트의 할인율이 다르면 메일에 경고를 남깁니다. */
  var clientMember = order.member && typeof order.member === 'object' ? order.member : {};
  var memberId = String(order.memberId || clientMember.id || '').trim();
  var clientNickname = String(order.memberNickname || clientMember.nickname || '').trim();
  var clientTier = String(order.memberTier || clientMember.tier || '').trim();
  var clientTierRate = Number(order.memberTierRate != null ? order.memberTierRate : clientMember.tierRate) || 0;
  var tierDiscountAmount = Number(order.tierDiscount && order.tierDiscount.amount) || Number(order.tierDiscountAmount) || 0;
  var tierDiscountRate = Number(order.tierDiscount && order.tierDiscount.rate) || 0;
  if (tierDiscountAmount > 0 && !tierDiscountRate) tierDiscountRate = clientTierRate;

  var memberRecord = memberId ? findMemberById_(memberId) : null;
  var sheetMemberId = memberRecord ? memberRecord.id : memberId;
  var sheetMemberNickname = memberRecord ? memberRecord.nickname : clientNickname;
  var sheetMemberTier = memberRecord ? memberRecord.tier : clientTier;
  var memberNote = '';
  if (memberRecord && clientTier && memberRecord.tier && clientTier !== memberRecord.tier) {
    memberNote = '주문서 등급(' + clientTier + ')과 회원 시트 등급(' + memberRecord.tier + ')이 다릅니다.';
  }
  if (memberRecord && tierDiscountAmount > 0 && Number(memberRecord.discountRate) !== tierDiscountRate) {
    memberNote += (memberNote ? ' ' : '') + '주문서 등급 할인율 ' + tierDiscountRate + '% vs 회원 시트 할인율 ' + Number(memberRecord.discountRate) + '%.';
  }

  items.forEach(function (item) {
    var optText = (item.options || []).map(function (o) {
      var delta = Number(o.priceDelta) || 0;
      return o.group + ': ' + o.choice + (delta ? ' (' + (delta > 0 ? '+' : '') + delta.toLocaleString('ko-KR') + '원)' : '');
    }).join(' / ');
    sheet.appendRow([
      receivedAt,
      order.orderId,
      c.name || '',
      c.depositor || '',
      "'" + (c.phone || ''),
      c.deliveryMethod || '',
      c.address || '',
      item.name || '',
      optText,
      item.qty || 1,
      Number(item.unitPrice) || 0,
      Number(item.lineTotal) || 0,
      money.discountCode,
      money.discountAmount,
      money.suppliesFee,
      money.geckoFee,
      money.shippingDetail,
      c.memo || '',
      Number(order.total) || 0,
      '입금대기',
      sheetMemberId,
      sheetMemberNickname,
      sheetMemberTier,
      tierDiscountAmount > 0 ? tierDiscountAmount : 0
    ]);
  });

  // 알림 메일
  var to = CONFIG.NOTIFY_EMAIL || Session.getActiveUser().getEmail() || Session.getEffectiveUser().getEmail();
  if (to) {
    /* 계좌는 스크립트 속성(configured)을 우선 쓰고, 비어 있으면 주문서에 실려 온 값으로 채운다 */
    var orderBank = order.bank && typeof order.bank === 'object' ? order.bank : {};
    var propBank = readBankProps_();
    var bank = propBank.configured ? propBank : {
      bankName: orderBank.bankName || propBank.bankName || '',
      accountNumber: orderBank.accountNumber || propBank.accountNumber || '',
      accountHolder: orderBank.accountHolder || propBank.accountHolder || ''
    };
    var itemLines = items.map(function (item) {
      var line = '· ' + item.name + ' × ' + (item.qty || 1) + ' — ' + formatWon_(item.lineTotal);
      var opts = (item.options || []).map(function (o) { return o.group + ': ' + o.choice; }).join(' / ');
      return opts ? line + '\n   옵션: ' + opts : line;
    }).join('\n');
    var memberLines = '';
    if (sheetMemberId || sheetMemberNickname || sheetMemberTier) {
      memberLines = '회원: ' + (sheetMemberNickname || '(닉네임 없음)') + ' (' + (sheetMemberTier || '-') + ')' +
        (sheetMemberId ? ' · 회원ID ' + sheetMemberId : '') + '\n';
      if (tierDiscountAmount > 0) {
        memberLines += '등급 할인: -' + formatWon_(tierDiscountAmount) +
          (tierDiscountRate ? ' (' + tierDiscountRate + '%' + (order.tierDiscount && order.tierDiscount.tier ? ' · ' + order.tierDiscount.tier : '') + ')' : '') + '\n';
      }
      if (memberNote) memberLines += '⚠ 확인: ' + memberNote + '\n';
    }
    var text =
      '마칼리도니아에 새 주문이 접수되었습니다.\n\n' +
      '주문번호: ' + order.orderId + '\n' +
      '주문자명: ' + (c.name || '') + '\n' +
      '입금자명: ' + (c.depositor || '') + '   ← 주문자명과 다르면 꼭 확인!\n' +
      '연락처: ' + (c.phone || '') + '\n' +
      (memberLines ? memberLines : '') +
      '수령 방법: ' + (c.deliveryMethod || '') + '\n' +
      (c.address ? '배송지: ' + c.address + '\n' : '') +
      (money.shippingDetail ? '배송 상세: ' + money.shippingDetail + '\n' : '') +
      (c.memo ? '요청사항: ' + c.memo + '\n' : '') +
      '\n[주문 상품]\n' + itemLines + '\n\n' +
      '[금액]\n' +
      '상품 합계: ' + formatWon_(money.goodsTotal) + '\n' +
      (money.itemDiscounts.length
        ? money.itemDiscounts.map(function (d) {
            return '전용 코드 할인 (' + d.name + (d.code ? ' · ' + d.code : '') + '): -' + formatWon_(d.amount);
          }).join('\n') + '\n'
        : '') +
      (money.promoDiscountAmount > 0 && money.promoDiscountSource !== 'tier'
        ? '할인 (' + money.promoDiscountLabel + '): -' + formatWon_(money.promoDiscountAmount) + '\n'
        : '') +
      (tierDiscountAmount > 0
        ? '회원 등급 할인 (' + (order.tierDiscount && order.tierDiscount.label ? order.tierDiscount.label : '등급 할인') + '): -' + formatWon_(tierDiscountAmount) + '\n'
        : '') +
      (money.suppliesFee !== '' ? '용품 배송비: ' + money.suppliesFeeText + '\n' : '') +
      (money.geckoFee !== '' ? '분양 배송비: ' + (money.geckoFee ? formatWon_(money.geckoFee) : '무료') + '\n' : '') +
      '최종 입금 금액: ' + formatWon_(order.total) + '\n' +
      '입금 계좌: ' + (bank.bankName || '') + ' ' + (bank.accountNumber || '') + ' ' + (bank.accountHolder || '') + '\n\n' +
      '시트에서 입금 확인 후 상태를 "입금완료"로 바꿔 주세요.';
    var subject = '[마칼리도니아 주문] ' + order.orderId + ' · ' + (c.name || '') + ' · ' + formatWon_(order.total);
    MailApp.sendEmail({
      to: to,
      subject: subject,
      body: text,
      htmlBody: '<div style="font-family:\'Apple SD Gothic Neo\',Malgun Gothic,sans-serif;line-height:1.7;color:#141C16">' +
        '<div style="background:#2D5A3C;color:#F7F6F2;padding:16px 20px;border-radius:12px 12px 0 0">' +
        '<div style="font-size:12px;letter-spacing:.2em;color:#C48B4D">MACALIDONIA</div>' +
        '<strong style="font-size:18px">새 주문이 접수되었습니다</strong></div>' +
        '<div style="border:1px solid #2D5A3C22;border-top:0;border-radius:0 0 12px 12px;padding:16px 20px;background:#F7F6F2">' +
        '<p style="margin:0 0 10px"><strong>' + esc_(order.orderId) + '</strong> · ' + esc_(c.name || '') +
        (sheetMemberId ? ' <span style="display:inline-block;padding:1px 8px;border-radius:999px;background:#C48B4D;font-size:12px;font-weight:700">' + esc_((sheetMemberTier || '회원') + ' · ' + (sheetMemberNickname || '')) + '</span>' : '') +
        '</p>' +
        '<pre style="white-space:pre-wrap;font-family:inherit;font-size:13px;margin:0;background:#ffffff88;padding:12px;border-radius:8px;border:1px solid #2D5A3C22">' +
        esc_(text.replace('마칼리도니아에 새 주문이 접수되었습니다.\n\n', '')) + '</pre></div></div>'
    });
  }

  return respond_({ ok: true, orderId: order.orderId });
}

/* =========================================================
 * 회원가입 / 로그인 / 세션
 * ========================================================= */
function handleRegister_(req) {
  var userId = String(req.userId || '').trim().toLowerCase();
  var password = String(req.password || '');
  var email = String(req.email || '').trim();
  var name = String(req.name || '').trim();
  var nickname = String(req.nickname || '').trim();
  var kakaoChat = req.kakaoChat === true || req.kakaoChat === 'true' || req.kakaoChat === 'Y';
  var birthDate = String(req.birthDate || '').trim();
  var phoneRaw = String(req.phone || '').trim();
  var phoneDigits = digitsOnly_(phoneRaw);
  var address = String(req.address || '').trim();
  var smsConsent = req.smsConsent === true || req.smsConsent === 'true' || req.smsConsent === 'Y';
  var privacyConsent = req.privacyConsent === true || req.privacyConsent === 'true';

  if (!/^[a-z0-9]{4,20}$/.test(userId)) throw apiError_('VALIDATION', '아이디는 영문 소문자·숫자 4자 이상(20자 이내)으로 입력해 주세요.');
  if (password.length < 6) throw apiError_('VALIDATION', '비밀번호는 6자 이상으로 입력해 주세요.');
  if (password.length > 100) throw apiError_('VALIDATION', '비밀번호가 너무 깁니다.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw apiError_('VALIDATION', '이메일 주소를 올바르게 입력해 주세요.');
  if (!name) throw apiError_('VALIDATION', '본명을 입력해 주세요.');
  if (!nickname) throw apiError_('VALIDATION', '닉네임을 입력해 주세요.');
  if (nickname.length > 20) throw apiError_('VALIDATION', '닉네임은 20자 이내로 입력해 주세요.');
  if (!isValidDateStr_(birthDate)) throw apiError_('VALIDATION', '생년월일을 올바르게 입력해 주세요.');
  if (!(phoneDigits.length >= 9 && phoneDigits.length <= 11)) throw apiError_('VALIDATION', '휴대폰 번호를 올바르게 입력해 주세요.');
  if (!address) throw apiError_('VALIDATION', '주소를 입력해 주세요.');
  if (!privacyConsent) throw apiError_('VALIDATION', '개인정보 수집·이용 동의가 필요합니다.');

  var sheet = memberSheet_();
  var members = readMembers_(sheet);
  for (var i = 0; i < members.length; i++) {
    var m = members[i];
    if (m.userId.toLowerCase() === userId) throw apiError_('DUPLICATE_ID', '이미 사용 중인 아이디입니다.');
    if (m.email && m.email.toLowerCase() === email.toLowerCase()) throw apiError_('DUPLICATE_EMAIL', '이미 가입된 이메일입니다.');
    if (digitsOnly_(m.phone) === phoneDigits) throw apiError_('DUPLICATE_PHONE', '이미 가입된 휴대폰 번호입니다.');
  }

  var memberId = newMemberId_(members);
  var salt = newSalt_();
  var hash = hashPassword_(password, salt);
  var now = nowStamp_();
  var phoneFmt = formatPhone_(phoneDigits);

  sheet.appendRow([
    memberId, userId, email, hash, salt, name, nickname, kakaoChat ? 'Y' : 'N',
    birthDate, phoneFmt, address, DEFAULT_TIER, 0, smsConsent ? 'Y' : 'N', '',
    now, now, DEFAULT_STATUS
  ]);

  var session = createSession_(memberId);
  var member = {
    id: memberId, userId: userId, email: email, name: name, nickname: nickname,
    kakaoChat: kakaoChat, birthDate: birthDate, phone: phoneFmt, address: address,
    tier: DEFAULT_TIER, discountRate: 0, smsConsent: smsConsent,
    createdAt: now, lastLoginAt: now, status: DEFAULT_STATUS
  };
  return respond_({ ok: true, token: session.token, expiresAt: session.expiresAt, member: member });
}

function handleLogin_(req) {
  var loginId = String(req.userId || req.loginId || req.id || '').trim();
  var password = String(req.password || '');
  if (!loginId || !password) throw apiError_('VALIDATION', '아이디와 비밀번호를 입력해 주세요.');

  var sheet = memberSheet_();
  var members = readMembers_(sheet);
  var found = null;
  var key = loginId.toLowerCase();
  for (var i = 0; i < members.length; i++) {
    var m = members[i];
    if (m.userId.toLowerCase() === key || (m.email && m.email.toLowerCase() === key)) { found = m; break; }
  }
  if (!found) throw apiError_('LOGIN_FAILED', '아이디 또는 비밀번호가 일치하지 않습니다.');
  if (found.status && found.status !== ACTIVE_STATUS) throw apiError_('ACCOUNT_DISABLED', '이용이 제한된 계정입니다. 오픈채팅으로 문의해 주세요.');
  if (hashPassword_(password, found.salt) !== found.passwordHash) {
    throw apiError_('LOGIN_FAILED', '아이디 또는 비밀번호가 일치하지 않습니다.');
  }

  var now = nowStamp_();
  sheet.getRange(found.row, MEMBER_HEADERS.indexOf('최근로그인') + 1).setValue(now);
  found.lastLoginAt = now;
  var session = createSession_(found.id);
  return respond_({ ok: true, token: session.token, expiresAt: session.expiresAt, member: publicMember_(found) });
}

function handleMe_(req) {
  var ctx = requireMember_(req);
  return respond_({ ok: true, member: publicMember_(ctx.member) });
}

function handleUpdateProfile_(req) {
  var ctx = requireMember_(req);
  var m = ctx.member;
  var sheet = ctx.sheet;
  var col = function (name) { return MEMBER_HEADERS.indexOf(name) + 1; };
  var updates = [];

  if (req.nickname !== undefined) {
    var nickname = String(req.nickname || '').trim();
    if (!nickname) throw apiError_('VALIDATION', '닉네임을 입력해 주세요.');
    if (nickname.length > 20) throw apiError_('VALIDATION', '닉네임은 20자 이내로 입력해 주세요.');
    m.nickname = nickname;
    updates.push({ col: col('닉네임'), value: nickname });
  }
  if (req.phone !== undefined) {
    var digits = digitsOnly_(String(req.phone || ''));
    if (!(digits.length >= 9 && digits.length <= 11)) throw apiError_('VALIDATION', '휴대폰 번호를 올바르게 입력해 주세요.');
    var all = readMembers_(sheet);
    for (var i = 0; i < all.length; i++) {
      if (all[i].id !== m.id && digitsOnly_(all[i].phone) === digits) {
        throw apiError_('DUPLICATE_PHONE', '이미 다른 회원이 사용 중인 휴대폰 번호입니다.');
      }
    }
    var phoneFmt = formatPhone_(digits);
    m.phone = phoneFmt;
    updates.push({ col: col('휴대폰번호'), value: phoneFmt });
  }
  if (req.address !== undefined) {
    var address = String(req.address || '').trim();
    if (!address) throw apiError_('VALIDATION', '주소를 입력해 주세요.');
    m.address = address;
    updates.push({ col: col('주소'), value: address });
  }
  if (req.smsConsent !== undefined) {
    var sms = req.smsConsent === true || req.smsConsent === 'true' || req.smsConsent === 'Y';
    m.smsConsent = sms;
    updates.push({ col: col('문자수신동의'), value: sms ? 'Y' : 'N' });
  }

  updates.forEach(function (u) {
    sheet.getRange(m.row, u.col).setValue(u.value);
  });
  return respond_({ ok: true, member: publicMember_(m) });
}

function handleResetPassword_(req) {
  var email = String(req.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw apiError_('VALIDATION', '이메일 주소를 올바르게 입력해 주세요.');
  var sheet = memberSheet_();
  var members = readMembers_(sheet);
  var found = null;
  for (var i = 0; i < members.length; i++) {
    if (members[i].email && members[i].email.toLowerCase() === email) { found = members[i]; break; }
  }
  if (!found) throw apiError_('NOT_FOUND', '가입된 이메일을 찾을 수 없습니다.');

  var temp = randomPassword_(8);
  var salt = newSalt_();
  var hash = hashPassword_(temp, salt);
  sheet.getRange(found.row, MEMBER_HEADERS.indexOf('비밀번호해시') + 1).setValue(hash);
  sheet.getRange(found.row, MEMBER_HEADERS.indexOf('솔트') + 1).setValue(salt);

  var text =
    '마칼리도니아 임시 비밀번호 안내\n\n' +
    found.nickname + '님, 요청하신 임시 비밀번호를 보내드립니다.\n\n' +
    '아이디: ' + found.userId + '\n' +
    '임시 비밀번호: ' + temp + '\n\n' +
    '위 임시 비밀번호로 로그인해 주세요.\n' +
    '본인이 요청하지 않았다면 오픈채팅으로 문의해 주세요.';
  MailApp.sendEmail({
    to: found.email,
    subject: '[마칼리도니아] 임시 비밀번호 안내',
    body: text
  });
  return respond_({ ok: true, message: '가입된 이메일로 임시 비밀번호를 보냈습니다.' });
}

/* =========================================================
 * 내 주문내역 (type: 'myOrders')
 * ========================================================= */
function handleMyOrders_(req) {
  var ctx = requireMember_(req);
  var m = ctx.member;
  var sheet = getOrderSheet_();
  var rows = readOrderRows_(sheet);
  var memberPhoneDigits = digitsOnly_(m.phone);
  var memberNames = [m.name, m.nickname].filter(Boolean);

  var groups = {};
  var groupOrder = [];
  rows.forEach(function (row) {
    var orderId = String(row['주문번호'] || '').trim();
    if (!orderId) return;
    var rowMemberId = String(row['회원ID'] || '').trim();
    var rowPhone = digitsOnly_(row['연락처']);
    var rowName = String(row['주문자명'] || '').trim();
    var isMine = false;
    if (rowMemberId && rowMemberId === m.id) isMine = true;
    else if (!rowMemberId && memberPhoneDigits && rowPhone === memberPhoneDigits && memberNames.indexOf(rowName) >= 0) isMine = true;
    if (!isMine) return;
    if (!groups[orderId]) { groups[orderId] = []; groupOrder.push(orderId); }
    groups[orderId].push(row);
  });

  var orders = groupOrder.map(function (orderId) {
    var list = groups[orderId];
    var first = list[0];
    var items = list.map(function (row) {
      return {
        name: String(row['품목'] || ''),
        options: String(row['옵션'] || ''),
        qty: Number(row['수량']) || 1,
        unitPrice: Number(row['단가']) || 0,
        amount: Number(row['금액']) || 0
      };
    });
    var goodsTotal = items.reduce(function (sum, it) { return sum + (Number(it.amount) || 0); }, 0);
    var statuses = [];
    list.forEach(function (row) {
      var s = String(row['상태'] || '').trim();
      if (s && statuses.indexOf(s) < 0) statuses.push(s);
    });
    var summaryParts = items.slice(0, 2).map(function (it) {
      return it.name + ' × ' + it.qty;
    });
    var itemsSummary = summaryParts.join(', ') + (items.length > 2 ? ' 외 ' + (items.length - 2) + '건' : '');
    return {
      orderId: orderId,
      orderedAt: fmtDateTime_(first['접수시각']),
      orderedAtTs: timeValue_(first['접수시각']),
      items: items,
      itemsSummary: itemsSummary,
      goodsTotal: goodsTotal,
      discountAmount: Number(first['할인 금액']) || 0,
      discountCode: String(first['할인 코드'] || ''),
      tierDiscount: Number(first['등급할인금액']) || 0,
      memberTier: String(first['회원등급'] || ''),
      suppliesFee: first['용품 배송비'] === '' || first['용품 배송비'] == null ? 0 : Number(first['용품 배송비']) || 0,
      geckoFee: first['분양 배송비'] === '' || first['분양 배송비'] == null ? 0 : Number(first['분양 배송비']) || 0,
      total: Number(first['주문 합계']) || 0,
      status: statuses.join(' / ') || '입금대기',
      deliveryMethod: String(first['수령방법'] || ''),
      address: String(first['배송지'] || ''),
      memo: String(first['요청사항'] || '')
    };
  });

  orders.sort(function (a, b) {
    var ta = a.orderedAtTs || 0;
    var tb = b.orderedAtTs || 0;
    if (ta !== tb) return tb - ta;
    return a.orderId < b.orderId ? 1 : -1;
  });
  orders.forEach(function (o) { delete o.orderedAtTs; });

  return respond_({ ok: true, member: publicMember_(m), orders: orders });
}

/* =========================================================
 * 관리자 — 회원 목록 · 등급 변경 (ADMIN_SECRET 필요)
 * ========================================================= */
function handleAdminListMembers_(req) {
  requireAdmin_(req);
  var sheet = memberSheet_();
  var members = readMembers_(sheet).map(adminMember_).reverse();
  return respond_({ ok: true, members: members, fetchedAt: nowStamp_() });
}

function handleAdminUpdateMember_(req) {
  requireAdmin_(req);
  var memberId = String(req.memberId || '').trim();
  if (!memberId) throw apiError_('VALIDATION', '회원ID가 없습니다.');
  var sheet = memberSheet_();
  var members = readMembers_(sheet);
  var target = null;
  for (var i = 0; i < members.length; i++) {
    if (members[i].id === memberId) { target = members[i]; break; }
  }
  if (!target) throw apiError_('NOT_FOUND', '회원을 찾을 수 없습니다.');

  var col = function (name) { return MEMBER_HEADERS.indexOf(name) + 1; };
  if (req.tier !== undefined) {
    var tier = String(req.tier || '').trim();
    if (!tier) throw apiError_('VALIDATION', '등급 이름을 입력해 주세요.');
    target.tier = tier;
    sheet.getRange(target.row, col('등급')).setValue(tier);
  }
  if (req.discountRate !== undefined) {
    var rate = Number(req.discountRate);
    if (!(rate >= 0 && rate <= 100)) throw apiError_('VALIDATION', '할인율은 0~100 사이로 입력해 주세요.');
    target.discountRate = Math.round(rate * 10) / 10;
    sheet.getRange(target.row, col('할인율(%)')).setValue(target.discountRate);
  }
  if (req.adminMemo !== undefined) {
    var memo = String(req.adminMemo || '');
    target.adminMemo = memo;
    sheet.getRange(target.row, col('관리자메모')).setValue(memo);
  }
  if (req.status !== undefined) {
    var status = String(req.status || '').trim() || DEFAULT_STATUS;
    target.status = status;
    sheet.getRange(target.row, col('상태')).setValue(status);
  }
  return respond_({ ok: true, member: adminMember_(target) });
}

/* =========================================================
 * 시트 · 머리글
 * ========================================================= */
function spreadsheet_() {
  var ss = CONFIG.SPREADSHEET_ID
    ? SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID)
    : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw apiError_('NO_SPREADSHEET', '스프레드시트를 찾을 수 없습니다. CONFIG.SPREADSHEET_ID를 설정해 주세요.');
  return ss;
}

function getOrderSheet_() {
  var ss = spreadsheet_();
  var sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(CONFIG.SHEET_NAME);
  ensureHeader_(sheet);
  return sheet;
}

/**
 * 주문 시트 머리글을 현재 열 구성(24열)과 같게 맞춥니다.
 * - 예전 15열 구성(… 금액 · 요청사항 · 주문 합계 · 상태)이면 요청사항 앞에 5열을 끼워
 *   이미 쌓인 주문 줄의 값이 밀리지 않게 합니다.
 * - 기존 20열 구성에는 끝에 회원 4열(회원ID·회원닉네임·회원등급·등급할인금액)만 붙이면 되므로
 *   기존 값이 밀리지 않습니다.
 */
function ensureHeader_(sheet) {
  var width = HEADERS.length;
  var lastRow = sheet.getLastRow();
  var lastCol = Math.max(sheet.getLastColumn(), width);
  var row = lastRow >= 1
    ? sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (v) { return String(v == null ? '' : v).trim(); })
    : [];

  var same = row.length > 0;
  for (var i = 0; same && i < width; i++) {
    if (row[i] !== HEADERS[i]) same = false;
  }
  for (var j = width; same && j < row.length; j++) {
    if (row[j] !== '') same = false;
  }
  if (same) return;

  var oldLayout = row.indexOf('요청사항') !== -1 && row.indexOf('할인 코드') === -1;
  if (oldLayout && row.indexOf('요청사항') === 12) {
    sheet.insertColumnsBefore(13, 5);
  }

  sheet.getRange(1, 1, 1, width)
    .setValues([HEADERS])
    .setFontWeight('bold')
    .setBackground('#2D5A3C')
    .setFontColor('#F7F6F2');
  sheet.setFrozenRows(1);
}

function memberSheet_() {
  var ss = spreadsheet_();
  var sheet = ss.getSheetByName(CONFIG.MEMBER_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.MEMBER_SHEET_NAME);
  }
  var lastCol = Math.max(sheet.getLastColumn(), MEMBER_HEADERS.length);
  var row = sheet.getLastRow() >= 1
    ? sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (v) { return String(v == null ? '' : v).trim(); })
    : [];
  var same = row.length >= MEMBER_HEADERS.length;
  for (var i = 0; same && i < MEMBER_HEADERS.length; i++) {
    if (row[i] !== MEMBER_HEADERS[i]) same = false;
  }
  if (!same) {
    sheet.getRange(1, 1, 1, MEMBER_HEADERS.length)
      .setValues([MEMBER_HEADERS])
      .setFontWeight('bold')
      .setBackground('#2D5A3C')
      .setFontColor('#F7F6F2');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function sessionSheet_() {
  var ss = spreadsheet_();
  var sheet = ss.getSheetByName(CONFIG.SESSION_SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(CONFIG.SESSION_SHEET_NAME);
  var lastCol = Math.max(sheet.getLastColumn(), SESSION_HEADERS.length);
  var row = sheet.getLastRow() >= 1
    ? sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (v) { return String(v == null ? '' : v).trim(); })
    : [];
  var same = row.length >= SESSION_HEADERS.length;
  for (var i = 0; same && i < SESSION_HEADERS.length; i++) {
    if (row[i] !== SESSION_HEADERS[i]) same = false;
  }
  if (!same) {
    sheet.getRange(1, 1, 1, SESSION_HEADERS.length)
      .setValues([SESSION_HEADERS])
      .setFontWeight('bold')
      .setBackground('#2D5A3C')
      .setFontColor('#F7F6F2');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/* =========================================================
 * 주문 금액 정리 (시트 열·메일 본문 공용)
 * ========================================================= */
function orderMoney_(order) {
  var ss = order.suppliesShipping || {};
  var gs = order.geckoShipping || {};
  var goodsTotal = Number(order.goodsTotal);
  if (!(goodsTotal >= 0)) goodsTotal = Number(order.total) || 0;

  var discountAmount = Number(order.discountAmount) || 0;
  var discountCode = discountAmount > 0 ? String(order.discountCode || '') : '';
  var discountRate = Number(order.discountRate) || 0;
  var itemDiscounts = Array.isArray(order.itemDiscounts) ? order.itemDiscounts.filter(function (d) {
    return d && Number(d.amount) > 0;
  }).map(function (d) {
    return {
      name: String(d.name || ''),
      code: String(d.code || ''),
      amount: Number(d.amount) || 0,
      discountType: String(d.discountType || ''),
      discountValue: Number(d.discountValue) || 0
    };
  }) : [];
  var promoDiscountAmount = (order.promoDiscount && Number(order.promoDiscount.amount) > 0)
    ? Number(order.promoDiscount.amount)
    : Math.max(0, discountAmount - itemDiscounts.reduce(function (sum, d) { return sum + d.amount; }, 0));
  var promoDiscountSource = (order.promoDiscount && order.promoDiscount.source) ? String(order.promoDiscount.source) : '';
  var promoDiscountLabel = order.promoDiscount && order.promoDiscount.label
    ? String(order.promoDiscount.label)
    : (discountCode ? discountCode + (discountRate ? ' ' + discountRate + '%' : '') + ' 할인' : '');

  var hasSupplies = Number(order.supplyTotal) > 0;
  var suppliesFee = hasSupplies ? (Number(ss.fee) || 0) : '';
  var suppliesFeeText = hasSupplies
    ? (Number(ss.fee) > 0 ? formatWon_(ss.fee) : (ss.free ? '무료 (5만 원 이상)' : '무료'))
    : '';

  var hasGecko = Number(order.geckoTotal) > 0;
  var geckoFee = hasGecko ? (Number(gs.fee) || 0) : '';

  return {
    goodsTotal: goodsTotal,
    discountCode: discountCode,
    discountRate: discountRate,
    discountAmount: discountAmount,
    itemDiscounts: itemDiscounts,
    promoDiscountAmount: promoDiscountAmount,
    promoDiscountSource: promoDiscountSource,
    promoDiscountLabel: promoDiscountLabel,
    suppliesFee: suppliesFee,
    suppliesFeeText: suppliesFeeText,
    geckoFee: geckoFee,
    shippingDetail: shippingDetailText_(order, hasGecko, hasSupplies, ss, gs)
  };
}

function shippingDetailText_(order, hasGecko, hasSupplies, ss, gs) {
  var parts = [];
  if (hasGecko) {
    if (!gs.method || gs.method === 'direct') {
      parts.push('분양: 직수령');
    } else {
      var t = '분양: ' + (gs.name || gs.method);
      if (gs.detail) t += ' · ' + gs.detail;
      if (gs.rencomonHub) t += ' · 도착 허브 ' + gs.rencomonHub;
      parts.push(t);
    }
  }
  if (hasSupplies) {
    parts.push('용품: 택배 ' + (Number(ss.fee) > 0 ? formatWon_(ss.fee) : '무료배송'));
  }
  return parts.join(' / ');
}

/* =========================================================
 * 회원 · 세션 내부 도우미
 * ========================================================= */
function readMembers_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  var values = sheet.getRange(2, 1, lastRow - 1, MEMBER_HEADERS.length).getValues();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    var m = {
      row: i + 2,
      id: String(r[0] == null ? '' : r[0]).trim(),
      userId: String(r[1] == null ? '' : r[1]).trim(),
      email: String(r[2] == null ? '' : r[2]).trim(),
      passwordHash: String(r[3] == null ? '' : r[3]).trim(),
      salt: String(r[4] == null ? '' : r[4]).trim(),
      name: String(r[5] == null ? '' : r[5]).trim(),
      nickname: String(r[6] == null ? '' : r[6]).trim(),
      kakaoChat: toBool_(r[7]),
      birthDate: dateOnlyStr_(r[8]),
      phone: String(r[9] == null ? '' : r[9]).trim(),
      address: String(r[10] == null ? '' : r[10]).trim(),
      tier: String(r[11] == null ? '' : r[11]).trim() || DEFAULT_TIER,
      discountRate: Number(r[12]) || 0,
      smsConsent: toBool_(r[13]),
      adminMemo: String(r[14] == null ? '' : r[14]).trim(),
      createdAt: fmtDateTime_(r[15]),
      lastLoginAt: fmtDateTime_(r[16]),
      status: String(r[17] == null ? '' : r[17]).trim() || DEFAULT_STATUS
    };
    if (m.id || m.userId) out.push(m);
  }
  return out;
}

function findMemberById_(id) {
  var sheet = memberSheet_();
  var members = readMembers_(sheet);
  for (var i = 0; i < members.length; i++) {
    if (members[i].id === String(id)) { members[i].sheet = sheet; return members[i]; }
  }
  return null;
}

function requireMember_(req) {
  var token = String(req && req.token ? req.token : '').trim();
  if (!token) throw apiError_('AUTH', '로그인이 필요합니다.');
  var sheet = sessionSheet_();
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) throw apiError_('AUTH', '로그인이 만료되었습니다. 다시 로그인해 주세요.');
  var values = sheet.getRange(2, 1, lastRow - 1, SESSION_HEADERS.length).getValues();
  var now = new Date().getTime();
  var foundId = '';
  for (var i = values.length - 1; i >= 0; i--) {
    if (String(values[i][0] || '') === token) {
      var exp = parseKstStamp_(values[i][2]);
      if (exp && exp.getTime() > now) foundId = String(values[i][1] || '');
      break;
    }
  }
  if (!foundId) throw apiError_('AUTH', '로그인이 만료되었습니다. 다시 로그인해 주세요.');
  var memberSheet = memberSheet_();
  var members = readMembers_(memberSheet);
  var member = null;
  for (var j = 0; j < members.length; j++) {
    if (members[j].id === foundId) { member = members[j]; break; }
  }
  if (!member) throw apiError_('AUTH', '회원 정보를 찾을 수 없습니다. 다시 로그인해 주세요.');
  if (member.status && member.status !== ACTIVE_STATUS) throw apiError_('ACCOUNT_DISABLED', '이용이 제한된 계정입니다.');
  member.sheet = memberSheet;
  return { member: member, sheet: memberSheet, token: token };
}

function createSession_(memberId) {
  var sheet = sessionSheet_();
  var token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  var now = new Date();
  var exp = new Date(now.getTime() + SESSION_DAYS * 86400000);
  var expStr = Utilities.formatDate(exp, TIMEZONE, 'yyyy-MM-dd HH:mm:ss');
  var nowStr = Utilities.formatDate(now, TIMEZONE, 'yyyy-MM-dd HH:mm:ss');
  sheet.appendRow([token, memberId, expStr, nowStr]);
  cleanupSessions_(sheet, now);
  return { token: token, expiresAt: expStr };
}

function cleanupSessions_(sheet, now) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  if (lastRow > 400) {
    // 너무 많아지면 만료된 세션을 한 번에 정리합니다.
    var values = sheet.getRange(2, 1, lastRow - 1, SESSION_HEADERS.length).getValues();
    var keep = [];
    values.forEach(function (row) {
      var exp = parseKstStamp_(row[2]);
      if (exp && exp.getTime() > now.getTime() && row[0]) keep.push(row);
    });
    sheet.getRange(2, 1, lastRow - 1, SESSION_HEADERS.length).clearContent();
    if (keep.length) sheet.getRange(2, 1, keep.length, SESSION_HEADERS.length).setValues(keep);
  }
}

function publicMember_(m) {
  return {
    id: m.id, userId: m.userId, email: m.email, name: m.name, nickname: m.nickname,
    kakaoChat: !!m.kakaoChat, birthDate: m.birthDate, phone: m.phone, address: m.address,
    tier: m.tier, discountRate: Number(m.discountRate) || 0, smsConsent: !!m.smsConsent,
    createdAt: m.createdAt, lastLoginAt: m.lastLoginAt, status: m.status
  };
}

function adminMember_(m) {
  var pub = publicMember_(m);
  pub.adminMemo = m.adminMemo || '';
  return pub;
}

function requireAdmin_(req) {
  var props = PropertiesService.getScriptProperties();
  var secret = props.getProperty('ADMIN_SECRET');
  if (!secret) {
    throw apiError_('ADMIN_NOT_CONFIGURED', '관리자 키가 아직 설정되지 않았습니다. Apps Script → 프로젝트 설정 → 스크립트 속성에 ADMIN_SECRET을 추가한 뒤 다시 배포해 주세요.');
  }
  var given = String(req && req.adminSecret ? req.adminSecret : '');
  if (!given || given !== secret) {
    throw apiError_('ADMIN_DENIED', '관리자 키가 올바르지 않습니다. #admin [회원·문자] 탭에 다시 입력해 주세요.');
  }
}

function hashPassword_(password, salt) {
  var digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(salt) + ':' + String(password),
    Utilities.Charset.UTF_8
  );
  // 해시 반복(500회)으로 저장본만 유출돼도 원래 비밀번호를 찾기 어렵게 합니다.
  for (var i = 0; i < 500; i++) {
    digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, digest);
  }
  return bytesToHex_(digest);
}

function bytesToHex_(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length; i++) {
    var b = (bytes[i] + 256) % 256;
    out += ('0' + b.toString(16)).slice(-2);
  }
  return out;
}

function newSalt_() {
  return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
}

function newMemberId_(members) {
  var used = {};
  members.forEach(function (m) { used[m.id] = true; });
  var datePart = Utilities.formatDate(new Date(), TIMEZONE, 'yyMMdd');
  var chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  for (var tries = 0; tries < 10; tries++) {
    var id = 'M' + datePart + '-';
    for (var i = 0; i < 4; i++) id += chars.charAt(Math.floor(Math.random() * chars.length));
    if (!used[id]) return id;
  }
  return 'M' + new Date().getTime().toString(36).toUpperCase();
}

function randomPassword_(len) {
  var chars = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  var out = '';
  for (var i = 0; i < len; i++) out += chars.charAt(Math.floor(Math.random() * chars.length));
  return out;
}

function readOrderRows_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  var lastCol = Math.max(sheet.getLastColumn(), HEADERS.length);
  var values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  var headers = values[0].map(function (v) { return String(v == null ? '' : v).trim(); });
  var out = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    var obj = {};
    for (var c = 0; c < headers.length; c++) {
      if (headers[c] && obj[headers[c]] === undefined) obj[headers[c]] = row[c];
    }
    if (!obj['주문번호']) continue;
    out.push(obj);
  }
  return out;
}

/* =========================================================
 * 작은 도우미
 * ========================================================= */
function respond_(obj) {
  obj.apiVersion = API_VERSION;
  return json_(obj);
}

function apiError_(code, message) {
  var err = new Error(message);
  err.code = code;
  return err;
}

function json_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function esc_(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatWon_(num) {
  var n = Math.round(Number(num) || 0);
  return n.toLocaleString('ko-KR') + '원';
}

function digitsOnly_(str) {
  return String(str == null ? '' : str).replace(/[^0-9]/g, '');
}

function formatPhone_(digits) {
  var d = digitsOnly_(digits);
  if (d.length === 11) return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
  if (d.length === 10) return d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
  if (d.length === 9) return d.slice(0, 2) + '-' + d.slice(2, 5) + '-' + d.slice(5);
  return d;
}

function toBool_(v) {
  if (v === true) return true;
  var s = String(v == null ? '' : v).trim().toLowerCase();
  return s === 'y' || s === 'true' || s === '1' || s === 'o' || s === '예';
}

function nowStamp_() {
  return Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd HH:mm:ss');
}

function parseKstStamp_(v) {
  if (!v) return null;
  if (v instanceof Date) return v;
  var s = String(v).trim();
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  /* TIMEZONE(Asia/Seoul) 기준 문자열을 시트 시간대와 상관없이 절대 시각으로 변환 */
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]) - 9, Number(m[5]), Number(m[6] || 0)));
}

function fmtDateTime_(v) {
  if (v == null || v === '') return '';
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return '';
    return Utilities.formatDate(v, TIMEZONE, 'yyyy-MM-dd HH:mm');
  }
  var s = String(v).trim();
  var m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
  if (m) return m[1] + ' ' + m[2];
  return s;
}

function timeValue_(v) {
  if (v instanceof Date) return v.getTime();
  var d = parseKstStamp_(v);
  return d ? d.getTime() : 0;
}

function dateOnlyStr_(v) {
  if (v == null || v === '') return '';
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return '';
    return Utilities.formatDate(v, TIMEZONE, 'yyyy-MM-dd');
  }
  var s = String(v).trim();
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[1] + '-' + m[2] + '-' + m[3] : s;
}

function isValidDateStr_(s) {
  var m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (y < 1900 || y > 2100) return false;
  var dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return false;
  return dt.getTime() <= new Date().getTime();
}
