/**
 * =========================================================
 * 마칼리도니아(MACALIDONIA) 주문 접수 웹훅 — Google Apps Script
 * =========================================================
 * 고객이 사이트에서 '주문하기'를 누르면
 *   1) Google 시트에 주문 내역을 한 줄씩 자동 기록
 *   2) 크리스님 Gmail로 새 주문 알림 메일 즉시 발송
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
 *
 * [확인 방법]
 * 배포한 웹 앱 URL을 브라우저 주소창에 열면 {"ok":true,"service":"macalidonia-order-webhook"} 가 보이면 정상입니다.
 * 웹 앱을 다시 배포할 때는 '배포 관리 → 수정 → 버전: 새 버전'으로 해야 URL이 유지됩니다.
 */

var CONFIG = {
  SHEET_NAME: '주문',
  NOTIFY_EMAIL: '',        // 알림 받을 이메일 주소 (예: 'shkim9200@gmail.com'). 비워 두면 스프레드시트 소유 계정으로 발송
  SPREADSHEET_ID: ''       // 비워 두면 이 스크립트가 붙어 있는 스프레드시트를 사용
};

function doGet() {
  return json_({ ok: true, service: 'macalidonia-order-webhook' });
}

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      throw new Error('요청 본문이 비어 있습니다.');
    }
    var order = JSON.parse(e.postData.contents);
    if (!order || order.type !== 'order' || !order.orderId) {
      throw new Error('주문 형식이 올바르지 않습니다.');
    }

    var ss = CONFIG.SPREADSHEET_ID
      ? SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID)
      : SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) {
      throw new Error('스프레드시트를 찾을 수 없습니다. CONFIG.SPREADSHEET_ID를 설정해 주세요.');
    }

    var sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
    if (!sheet) sheet = ss.insertSheet(CONFIG.SHEET_NAME);

    var headers = ['접수시각', '주문번호', '주문자명', '입금자명', '연락처', '수령방법', '배송지',
      '품목', '옵션', '수량', '단가', '금액', '요청사항', '주문 합계', '상태'];
    if (sheet.getLastRow() === 0) {
      sheet.appendRow(headers);
      sheet.getRange(1, 1, 1, headers.length)
        .setFontWeight('bold')
        .setBackground('#2D5A3C')
        .setFontColor('#F7F6F2');
      sheet.setFrozenRows(1);
    }

    // 같은 주문번호가 이미 기록되어 있으면 중복 저장하지 않고 성공을 돌려줍니다.
    var lastRow = sheet.getLastRow();
    if (lastRow > 1) {
      var ids = sheet.getRange(2, 2, lastRow - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) {
        if (String(ids[i][0]) === String(order.orderId)) {
          return json_({ ok: true, duplicate: true, orderId: order.orderId });
        }
      }
    }

    var receivedAt = new Date();
    var c = order.customer || {};
    var items = Array.isArray(order.items) ? order.items : [];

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
        c.memo || '',
        Number(order.total) || 0,
        '입금대기'
      ]);
    });

    // 알림 메일
    var to = CONFIG.NOTIFY_EMAIL || Session.getActiveUser().getEmail() || Session.getEffectiveUser().getEmail();
    if (to) {
      var bank = order.bank || {};
      var itemLines = items.map(function (item) {
        return '· ' + item.name + ' × ' + (item.qty || 1) + ' — ' + formatWon_(item.lineTotal);
      }).join('\n');
      var text =
        '마칼리도니아에 새 주문이 접수되었습니다.\n\n' +
        '주문번호: ' + order.orderId + '\n' +
        '주문자명: ' + (c.name || '') + '\n' +
        '입금자명: ' + (c.depositor || '') + '   ← 주문자명과 다르면 꼭 확인!\n' +
        '연락처: ' + (c.phone || '') + '\n' +
        '수령 방법: ' + (c.deliveryMethod || '') + '\n' +
        (c.address ? '배송지: ' + c.address + '\n' : '') +
        (c.memo ? '요청사항: ' + c.memo + '\n' : '') +
        '\n[주문 상품]\n' + itemLines + '\n\n' +
        '합계: ' + formatWon_(order.total) + '\n' +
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
          '<p style="margin:0 0 10px"><strong>' + esc_(order.orderId) + '</strong> · ' + esc_(c.name || '') + '</p>' +
          '<pre style="white-space:pre-wrap;font-family:inherit;font-size:13px;margin:0;background:#ffffff88;padding:12px;border-radius:8px;border:1px solid #2D5A3C22">' +
          esc_(text.replace('마칼리도니아에 새 주문이 접수되었습니다.\n\n', '')) + '</pre></div></div>'
      });
    }

    return json_({ ok: true, orderId: order.orderId });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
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
