# 마칼리도니아 (MACALIDONIA) — 공식 사이트

크레스티드 게코 **분양**과 렙타일 **용품**을 직접 등록·관리하고, 링크로만 공유하는 정적 사이트입니다.
별도 서버·DB 없이 **GitHub Pages + GitHub Contents API**만으로 동작합니다.

- 검색 노출 차단: 모든 페이지 `noindex, nofollow, noarchive` + `robots.txt` (`Disallow: /`) + `.nojekyll`
- 고객 화면: `index.html` (분양 / 용품 / 이용 안내 / 장바구니 / 계좌이체 주문서)
- 관리자 화면: `index.html#admin` (또는 우측 하단 자물쇠 아이콘)

---

## 1. 파일 구성

```
macalidonia-site/
├─ index.html                  고객 화면 + 관리자 화면(#admin) 진입점
├─ css/styles.css              전체 스타일 (모바일 우선, 브랜드 4색)
├─ js/app.js                   상품 로드·렌더링·장바구니·주문서·웹훅 전송
├─ js/admin.js                 관리자 로그인·상품 CRUD·이미지 압축·GitHub 커밋
├─ data/catalog.json           분양 개체 / 용품 목록 (관리자 화면에서 자동 갱신)
├─ data/config.json            계좌·오픈채팅·주문 웹훅 등 설정
├─ assets/                     로고 심볼(favicon·apple-touch-icon·og-image 포함)
├─ images/                     관리자 화면에서 업로드한 상품 사진 저장 위치
├─ docs/apps-script-order-webhook.gs   주문 → Google 시트 + Gmail 알림 (Apps Script)
├─ robots.txt                  검색봇 전체 차단
└─ .nojekyll                   GitHub Pages Jekyll 처리 생략
```

브랜드 색상: Deep Forest `#2D5A3C` · Warm Amber `#C48B4D` · Warm Ivory `#F7F6F2` · Deep Charcoal `#141C16`
서체: Gowun Batang(제목) · Pretendard(본문/UI) · Marcellus(영문 워드마크)

---

## 2. 배포 방법 (마칼리도니아 전용 새 GitHub 계정)

> 주소에 바버샵 계정 이름이 보이지 않도록 **마칼리도니아 전용 GitHub 계정**을 새로 만들어 올립니다.

1. **새 GitHub 계정 가입** — `github.com/signup`
   - 이메일은 기존 GitHub 계정에 쓰지 않은 주소를 사용합니다.
   - 사용자 이름(username)을 예: `macalidonia` 로 정하면 주소가 `https://macalidonia.github.io/` 가 됩니다.
2. **새 저장소 만들기** — 이름을 `<username>.github.io` (예: `macalidonia.github.io`), **Public**, README 추가 없이 생성
3. **파일 올리기** — 저장소 화면 → **Add file → Upload files** → 이 폴더(`macalidonia-site/`) 안의 **모든 파일과 폴더**를 드래그해서 업로드 → Commit
   - `.nojekyll`, `robots.txt`, `data/`, `assets/`, `images/`, `css/`, `js/`, `docs/` 가 모두 포함되어야 합니다.
   - (선택) git 사용 시:
     ```bash
     cd macalidonia-site
     git init && git add -A && git commit -m "Initial MACALIDONIA site"
     git branch -M main
     git remote add origin https://github.com/<username>/<username>.github.io.git
     git push -u origin main
     ```
4. **GitHub Pages 켜기** — 저장소 → **Settings → Pages → Source: Deploy from a branch → Branch: `main` / `/ (root)` → Save**
5. 1~2분 뒤 `https://<username>.github.io/` 접속 확인.
   - 저장소 이름을 `<username>.github.io` 가 아닌 다른 이름(예: `site`)으로 만들면 주소는 `https://<username>.github.io/site/` 가 됩니다.

### 배포 후(선택) 링크 미리보기 이미지 주소
`index.html` 의 `og:image`는 지금 상대경로(`assets/og-image.png`)입니다. 카카오톡 등에서 미리보기 이미지가
보이게 하려면 배포 후 실제 주소(`https://<username>.github.io/assets/og-image.png`)로 바꿔 주세요.

### 검색 차단의 범위
`noindex` 메타태그와 `robots.txt` 는 검색엔진 수집을 막지만 **접근 비밀번호가 있는 것은 아닙니다.**
링크를 아는 사람은 누구나 고객 화면을 볼 수 있고, 링크를 모르면 찾기 어렵습니다.
(주문·상품 수정은 관리자 화면에서 GitHub 토큰이 있어야만 가능합니다.)

### 고객 화면 기능
- **분양 필터**: 상태(전체·분양중·예약중·분양완료)와 **모프 카테고리** 필터를 함께 조합해 볼 수 있습니다. 모프 칩은 `data/config.json`의 `morphCategories` 순서를 따르며(`전체` + 카테고리들), 카테고리는 관리자 화면 [분양] 탭에서 직접 추가·삭제하고 **↑·↓ 버튼**으로 순서를 바꿉니다. 개체에 지정된 `categories`가 없으면 `morph` 문구의 단어와 일치하는 카테고리로 자동 매칭됩니다. 카테고리가 하나도 없으면 줄 자체가 숨겨집니다.
- **분양 정렬**: 필터 아래 정렬 선택(`기본순`·`가격 낮은순`·`가격 높은순`·`해칭 최신순`). `기본순`은 상단 고정(`pinned: true`) 개체가 맨 앞(고정끼리는 최신 등록순)이고 나머지는 기존 순서입니다. 가격순은 가격이 공개되는 개체(`분양중`·`예약중`)만 실제 `price`로 정렬하고 `분양완료` 개체는 항상 맨 뒤로 보냅니다.
- **분양완료 개체 가격 비공개**: 고객 화면(목록 카드·상세 모달·장바구니)에서는 상태가 `분양완료`인 개체의 가격 대신 `분양 완료`가 표시됩니다. `data/catalog.json`의 `price` 값과 `#admin` 관리자 화면의 가격 표시는 그대로 유지됩니다.
- **사진 크게 보기**: 개체·용품 상세의 대표 사진, 갤러리 썸네일, 부모개체 사진을 누르면 원본 비율 그대로 전체화면 뷰어가 열립니다. 여러 장이면 이전/다음 버튼·좌우 스와이프·방향키로 넘기고, ×·배경 클릭·ESC로 닫힙니다.
- **부모개체 사진**: 관리자에서 등록한 부개체(`sireImage`)·모개체(`damImage`) 사진이 개체 상세에 썸네일로 함께 보입니다. 사진이 없으면 이름만 표시됩니다.

---

## 3. 관리자 화면 사용법

**들어가기**: `https://<username>.github.io/#admin` 또는 페이지 맨 아래 **자물쇠 아이콘**

### 3-1. 최초 연결 (한 번만)

1. 새 GitHub 계정 → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**
2. 설정값
   - Token name: `macalidonia-admin` (아무 이름)
   - Expiration: 원하는 기간 (만료되면 새 토큰을 발급해 다시 연결)
   - Repository access: **Only select repositories** → 마칼리도니아 저장소 선택
   - Permissions → Repository permissions → **Contents: Read and write** (Metadata는 자동 Read-only)
3. 생성된 토큰(`github_pat_...`)을 복사
4. 관리자 화면에 입력
   - 저장소: `<username>/<username>.github.io`
   - 브랜치: `main`
   - Fine-grained token: 위에서 복사한 토큰
   - 관리자 PIN(선택): 숫자 4~8자리 — 설정하면 관리자 화면에 들어갈 때 PIN을 묻습니다.
5. **GitHub 연결하기** → 초록색 "연결되었습니다" 확인

> 토큰과 PIN 해시는 **이 브라우저의 localStorage에만** 저장되며 사이트 코드·GitHub 저장소에는 들어가지 않습니다.
> 공용 기기에서 사용했다면 **연결 탭 → 연결 해제**로 삭제해 주세요.
> 토큰이 만료되면 **연결 탭 → 연결 해제** 후 새 토큰으로 다시 연결하면 됩니다.

### 3-2. 분양 개체 등록

**분양 탭 → + 분양 개체 추가**

| 항목 | 설명 |
| --- | --- |
| 이름(개체명) | 고객 화면에 크게 표시되는 이름 (예: 듀메) |
| 분양가 | 원 단위 숫자 (예: 150000) |
| 모프 | 예: 논릴리 |
| 모프 카테고리 | 분양 상단 모프 필터 칩에 쓸 카테고리(여러 개 선택). [분양] 탭 맨 위 **모프 카테고리**에서 추가·삭제합니다 |
| 성별 | 미구분 / 암컷 / 수컷 |
| 해칭일 | 날짜 선택기 — 나이(개월)가 자동 계산되어 표시됩니다 |
| 체중 (g) | 예: 16.6 |
| 부개체 | 부개체(아비) 이름 |
| 모개체 | 모개체(어미) 이름 |
| 분양 상태 | 분양중 / 예약중 / 분양완료 |
| 상단 고정 | 체크하면 고객 분양 목록(`기본순`) 맨 앞에 표시됩니다 (`pinned: true/false`, 기존 개체는 없는 경우 `false`로 취급) |
| 사진 | 여러 장 선택 가능 · 첫 번째가 **대표 사진** ("대표로" 버튼으로 변경) · 최대 1200px JPEG로 자동 압축 |
| 부모개체 사진 | 부개체·모개체 사진을 각 1장 등록(선택). 고객 화면 개체 상세에 썸네일로 보이고, 누르면 원본을 크게 봅니다 · 최대 1200px JPEG로 자동 압축 |
| 옵션 설정 | 옵션 그룹 + 선택지별 이름·가격 조정(원). 예: 그룹 `수령방식` → `직접 수령`(0), `택배 발송`(+4,000) |
| 설명 | 줄바꿈 그대로 표시됩니다 |

### 3-3. 모프 카테고리 관리

**분양 탭 맨 위 → 모프 카테고리**

- 고객 화면 분양 목록 상단의 모프 필터 칩 목록입니다. 목록에 적힌 **순서 그대로** 칩이 보입니다.
- 각 카테고리 옆 **↑·↓** 버튼으로 순서를 바꾸면 즉시 `data/config.json`의 `morphCategories`에 커밋됩니다. (첫 항목의 ↑, 마지막 항목의 ↓는 비활성)
- 입력칸에 이름을 넣고 **추가**(또는 Enter)를 누르면 바로 GitHub에 저장됩니다.
- 카테고리 옆 **×**를 누르면 삭제됩니다. 그 카테고리로 지정된 개체는 삭제되지 않고, 해당 카테고리 지정에서만 빠집니다.
- 개체별 지정은 [분양 개체 추가/수정] 폼의 **모프 카테고리** 체크박스에서 합니다(여러 개 선택 가능). 모프 문구의 단어와 일치하는 카테고리는 자동으로 체크됩니다.

### 3-4. 용품 등록

**용품 탭 → + 용품 추가** — 이름, 기본 가격, 판매 상태(판매중/품절), 사진, 옵션(용량·사이즈·종류 등 + 가격 조정), 설명.

### 3-5. 수정·상태 변경·삭제

- 목록의 **→ 다음상태** 버튼: 분양중 → 예약중 → 분양완료 / 판매중 ↔ 품절 로 한 번에 변경
- 목록의 **상단 고정 / 고정 해제** 버튼: 분양 개체를 고객 분양 목록(`기본순`) 맨 앞에 고정하거나 해제합니다 (`pinned` 값을 `data/catalog.json`에 저장)
- **수정**: 모든 항목 편집 (기존 사진 유지 + 새 사진 추가/삭제/대표 변경 가능, 부모개체 사진 변경·삭제 가능)
- **삭제**: 확인 후 목록에서 제거. 더 이상 쓰이지 않는 `images/` 사진도 함께 정리합니다.

### 3-6. 주문·설정 탭

- **주문 알림 웹훅 URL**: Google Apps Script 웹 앱 URL (아래 4장)
- **카카오톡 오픈채팅 URL**, **입금 계좌**, **입금자명 안내 문구**, **직접 수령 안내 문구**, **수령 방법 목록**
- **배송비**: 용품 기본 배송료·무료배송 기준
- 일반 할인 코드는 아래 **3-7. 할인 코드 탭**에서 관리합니다.

### 3-7. 할인 코드 탭 (개체 전용 코드 · 일반 할인 코드)

**할인 코드 탭**에서 사장님만 볼 수 있는 **통합 할인 코드 목록**을 관리합니다.

- **개체 전용 코드**: 분양 개체를 등록·수정할 때 [전용 주문 코드]에서 생성한 코드가 자동으로 이 목록에 기록됩니다. 개체명, 코드 원문, 할인 정보, 생성일과 **[복사]·[삭제]** 버튼이 보입니다.
  - **[삭제]**를 누르면 확인 후 해당 개체의 `orderCodeHash`·할인 설정을 `data/catalog.json`에서 제거해 잠금이 풀리고, 암호화 목록에서도 빠집니다.
  - 예전에 해시만 저장된 개체(원문 기록 없음)는 `원문 미기록 (새 코드 재발급 시 표시)`로 표시되며 삭제(잠금 해제)는 가능합니다.
- **일반 할인 코드**: `data/config.json`의 `promoCodes` 배열로 여러 개를 등록·관리합니다(기존 `promo` 단일 설정과 호환 유지, `MACAL10` 기본 포함). 새 코드 추가(자동 생성 가능), 코드 원문·할인율/할인액·대상·생성일 확인, **[복사]·[삭제]**가 됩니다. 고객은 주문서에서 한 번에 하나의 코드만 적용할 수 있습니다.
- **암호화 저장**: 코드 원문은 관리자 PIN으로 파생한 키(**PBKDF2-SHA256 + AES-GCM-256**)로 암호화되어 공개 저장소의 `data/admin-codes.json`에 `salt`·`iv`·`ciphertext` 형태로만 저장됩니다. 공개 화면(`js/app.js`)은 이 파일을 읽지 않고, 예전처럼 개체별 `orderCodeHash`(SHA-256)로만 검증합니다.
- **PIN**: `#admin` 관리자 PIN을 설정하면 로그인(PIN 입력) 때 자동으로 목록이 복호화되어 폰·PC 어디서든 같은 PIN으로 볼 수 있습니다. PIN이 아직 없으면 [할인 코드] 탭에서 먼저 PIN을 설정합니다. 새 전용 코드를 저장하려면 PIN 잠금이 해제되어 있어야 합니다.
- PIN을 잊어버린 경우 암호화된 목록은 복구할 수 없지만, 개체 코드는 [삭제] 후 새 코드로 재발급하고 일반 할인 코드는 새로 추가하면 됩니다.

> 저장한 내용은 GitHub에 커밋되고, GitHub Pages가 다시 빌드되어 사이트에 반영되기까지 **보통 1분 정도** 걸립니다.
> 고객 화면은 새로고침할 때마다 최신 `data/*.json`을 불러옵니다.

---

## 4. 주문 알림 연동 (Google 시트 + Gmail)

고객이 주문서를 제출하면 **Google 시트에 자동 기록 + Gmail 즉시 알림**이 오도록 설정합니다.
(아직 연동하지 않아도 사이트는 정상 동작합니다 — 이 경우 고객에게 주문 내역 복사 + 오픈채팅 전송 안내가 표시됩니다.)

1. 새 Google 스프레드시트 생성 (예: `마칼리도니아 주문 장부`)
2. 메뉴 → **확장 프로그램 → Apps Script**
3. 기본 코드를 지우고 `docs/apps-script-order-webhook.gs` 내용을 전체 붙여넣기
4. 파일 위쪽 `CONFIG.NOTIFY_EMAIL` 에 알림 받을 Gmail 주소 입력 (예: `'shkim9200@gmail.com'`)
5. 저장 → **배포 → 새 배포 → 유형 선택(⚙️) → 웹 앱**
   - 다음 사용자로 실행: **나**
   - 액세스 권한: **모든 사용자(Anyone)**
   - 배포 → 권한 승인 (고급 → 안전하지 않음으로 이동 → 허용)
6. 생성된 **웹 앱 URL**(`https://script.google.com/macros/s/.../exec`) 복사
7. 관리자 화면 → **주문·설정 → 주문 알림 웹훅 URL**에 붙여넣기 → **설정 저장**
8. (확인) 웹 앱 URL을 브라우저 주소창에 열었을 때 `{"ok":true,"service":"macalidonia-order-webhook"}` 가 보이면 정상

- 웹 앱을 수정해 다시 배포할 때는 **배포 관리 → 수정 → 버전: 새 버전**으로 해야 URL이 유지됩니다.
- 시트에는 주문 상품 한 줄당 한 행씩 기록되며, `상태` 열은 `입금대기`로 시작합니다. 입금 확인 후 `입금완료`로 바꿔서 관리하세요.
- 알림 메일은 주문자명과 입금자명이 다르면 본문에 `← 주문자명과 다르면 꼭 확인!` 표시가 붙습니다.
- 같은 주문번호가 두 번 전송되어도 시트에는 한 번만 기록됩니다.

---

## 5. 데이터 구조

### `data/catalog.json`

```json
{
  "version": 1,
  "updatedAt": "2026-12-16T06:50:00.000Z",
  "geckos": [
    {
      "id": "g-xxxx",
      "name": "듀메",
      "morph": "논릴리",
      "sex": "암컷",
      "hatchDate": "2026-03-08",
      "weight": "16.6",
      "father": "듀크",
      "mother": "메리",
      "sireImage": "images/g-xxxx-sire-...jpg",
      "damImage": "images/g-xxxx-dam-...jpg",
      "status": "분양중",
      "price": 150000,
      "images": ["images/g-xxxx-...jpg"],
      "options": [
        {
          "name": "수령방식",
          "required": true,
          "choices": [
            { "label": "직접 수령", "priceDelta": 0 },
            { "label": "택배 발송", "priceDelta": 4000 }
          ]
        }
      ],
      "description": "설명",
      "createdAt": "...",
      "updatedAt": "..."
    }
  ],
  "supplies": [
    {
      "id": "s-xxxx",
      "name": "용품 이름",
      "price": 25000,
      "status": "판매중",
      "images": [],
      "options": [],
      "description": "...",
      "createdAt": "...",
      "updatedAt": "..."
    }
  ]
}
```

처음 상태는 빈 배열이며, **분양 리스트는 관리자 화면에서 직접 올리면** 됩니다.

### `data/config.json`

| 키 | 설명 |
| --- | --- |
| `bank.bankName` / `accountNumber` / `accountHolder` | 입금 계좌 (`카카오뱅크` / `3333370192377` / `김승한(슬로우리프)`) |
| `orderNotice` | 주문서에 크게 표시되는 안내 (`주문자명과 입금자명을 꼭 동일하게 입력해 주세요.`) |
| `openChatUrl` | 카카오톡 오픈채팅방 주소 — 분양·용품·케어 문의 (`https://open.kakao.com/o/pZ5LiPVi`) |
| `directChatUrl` | 대표 오픈톡 주소 — 그 외 문의·주문 관련 문의 (`https://open.kakao.com/me/makalidonia`) |
| `orderWebhookUrl` | Apps Script 웹 앱 URL. 플레이스홀더(`REPLACE_WITH...`)나 빈 값이면 수동 복사 모드 |
| `deliveryMethods` | 수령 방법 선택지 (기본: 직접 수령, 택배 발송) |
| `pickupNote` | 직접 수령 안내 문구 |

---

## 6. 로컬에서 확인하기

```bash
cd macalidonia-site
python3 -m http.server 8000
# 브라우저에서 http://localhost:8000/ 접속 (fetch 를 쓰므로 file:// 로는 열지 마세요)
```

## 7. 참고

- `index.html` 의 `<meta property="og:image">` 와 `og:url` 은 배포 주소가 정해지면 절대 주소로 바꿔 주세요.
- 고객 화면의 문구(히어로·안내)는 `index.html`, 스타일은 `css/styles.css` 에서 수정합니다.
- 상품 사진은 관리자 화면에서 올리면 `images/` 폴더에 저장됩니다. 사진 한 장은 약 100~300KB(1200px JPEG)입니다.
