// SSRF 가드(tests/lib.test.mjs에서 이식)와 페이지 → 텍스트 변환 단위 테스트
import assert from "node:assert/strict";
import { test } from "vitest";
import { hostBlocked, htmlToText, isPrivateIp, pageMeta, pageToText } from "./net";

test("isPrivateIp: IPv4/IPv6 사설 대역", () => {
  for (const ip of [
    "10.0.0.1",
    "127.0.0.1",
    "192.168.1.1",
    "172.16.0.1",
    "172.31.255.255",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fc00::1",
    "fd12::1",
    "fe80::1",
    "::ffff:10.0.0.1",
  ]) {
    assert.equal(isPrivateIp(ip), true, ip);
  }
  for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "::ffff:8.8.8.8"]) {
    assert.equal(isPrivateIp(ip), false, ip);
  }
});

test("hostBlocked: 내부 호스트명·IP 리터럴 차단", () => {
  for (const h of [
    "localhost",
    "foo.localhost",
    "db.internal",
    "printer.local",
    "metadata.google.internal",
    "10.1.2.3",
    "[::1]",
  ]) {
    assert.equal(hostBlocked(h), true, h);
  }
  for (const h of ["example.com", "roastery.co.kr", "shop.example"]) {
    assert.equal(hostBlocked(h), false, h);
  }
});

// ── 페이지 → 텍스트 — AI·규칙 파서에 넘길 본문. 줄일수록 토큰이 줄지만, 원두 값이 사는 곳은 지키면서 줄여야 한다.

const SHOP = `<!doctype html><html><head>
<meta property="og:title" content="에티오피아 게뎁 워시드 200g">
<meta content="꽃향과 복숭아, 홍차 같은 여운" name="description">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"BreadcrumbList"},
 {"@type":"Product","name":"에티오피아 게뎁 워시드 200g","brand":{"@type":"Brand","name":"FRITZ COFFEE COMPANY"},
  "description":"<p>원산지: 에티오피아 &amp; 고도 1,900m</p>",
  "additionalProperty":[{"@type":"PropertyValue","name":"가공방식","value":"Washed"}]}]}</script>
<script type="application/ld+json">{ broken json </script>
<style>.a{color:red}</style><script>var cart = "장바구니 스크립트";</script>
</head><body>
<nav><ul><li>원두</li><li>드립백</li><li>로그인</li></ul></nav>
<header><h1>에티오피아 게뎁 워시드 200g</h1></header>
<noscript>자바스크립트를 켜 주세요</noscript>
<svg><title>장바구니 아이콘</title></svg>
<select><option>200g</option><option>500g</option></select>
<table><tr><th>품종</th><td>74158</td></tr></table>
<div class="card">관련 상품</div><div class="card">관련 상품</div><div class="card">관련 상품</div>
<footer>사업자등록번호 123-45-67890 · 이용약관</footer>
<p>컵노트 &#xC7A5;미 &#51088;두</p>
</body></html>`;

test("htmlToText: 메뉴·푸터·스크립트·아이콘 같은 잡음 블록은 안의 글자까지 버린다", () => {
  const t = htmlToText(SHOP);
  for (const noise of ["드립백", "로그인", "사업자등록번호", "자바스크립트를", "장바구니", "color:red"]) {
    assert.ok(!t.includes(noise), noise);
  }
});

test("htmlToText: 원두 값이 사는 곳(header·select·표)은 지킨다", () => {
  const t = htmlToText(SHOP);
  assert.ok(t.includes("에티오피아 게뎁 워시드 200g"));
  assert.ok(t.includes("200g") && t.includes("500g"));
  assert.ok(t.split("\n").includes("품종: 74158"));
});

test("htmlToText: 같은 줄은 한 번만 남고, 16진·10진 엔티티를 푼다", () => {
  const t = htmlToText(SHOP);
  assert.equal(t.split("\n").filter((l) => l === "관련 상품").length, 1);
  assert.ok(t.includes("컵노트 장미 자두"));
});

test("htmlToText: 비슷한 이름의 태그(navbar 등)는 블록으로 오인하지 않는다", () => {
  assert.equal(htmlToText("<navbar>게뎁</navbar><footer-note>워시드</footer-note>"), "게뎁 워시드");
});

test("pageMeta: JSON-LD Product와 og·description을 뽑고, 깨진 JSON-LD는 건너뛴다", () => {
  const m = pageMeta(SHOP);
  assert.deepEqual(m, [
    "에티오피아 게뎁 워시드 200g",
    "FRITZ COFFEE COMPANY",
    "원산지: 에티오피아 & 고도 1,900m",
    "가공방식: Washed",
    "에티오피아 게뎁 워시드 200g",
    "꽃향과 복숭아, 홍차 같은 여운",
  ]);
});

test("pageMeta: 메타가 없는 페이지는 빈 목록", () => {
  assert.deepEqual(pageMeta("<html><body><p>원두</p></body></html>"), []);
});

test("pageToText: 메타에만 있는 줄을 앞에 두고, 본문에 이미 있는 줄은 본문 자리에 한 번만", () => {
  const t = pageToText(SHOP);
  const lines = t.split("\n");
  assert.equal(lines[0], "FRITZ COFFEE COMPANY");
  assert.equal(lines.filter((l) => l === "에티오피아 게뎁 워시드 200g").length, 1);
  assert.ok(lines.indexOf("에티오피아 게뎁 워시드 200g") > lines.indexOf("가공방식: Washed"));
  assert.ok(t.includes("품종: 74158"));
});

test("pageToText: 메타와 겹쳐도 본문의 라벨-값 블록은 갈라지지 않는다", () => {
  const html =
    '<script type="application/ld+json">{"@type":"Product","name":"에티오피아 게뎁","brand":{"@type":"Brand","name":"FRITZ"}}</script>' +
    "<body><div>FRITZ</div><h1>에티오피아 게뎁</h1><div>Roastery</div><div>FRITZ</div><div>29,000원</div></body>";
  assert.equal(pageToText(html), "FRITZ\n에티오피아 게뎁\nRoastery\nFRITZ\n29,000원");
});

test("pageToText: 잡음이 대부분인 페이지는 크게 줄어든다", () => {
  const menu = `<nav>${"<li>카테고리 메뉴 항목</li>".repeat(300)}</nav>`;
  const foot = `<footer>${"<p>사업자 정보 · 약관 · 개인정보처리방침</p>".repeat(100)}</footer>`;
  const cards = '<div class="card">함께 본 상품</div>'.repeat(200);
  const html = `<body>${menu}<h1>케냐 AA</h1><p>컵노트: 자몽, 블랙커런트</p>${cards}${foot}</body>`;
  assert.equal(pageToText(html), "케냐 AA\n컵노트: 자몽, 블랙커런트\n함께 본 상품");
});

test("htmlToText: 범위 밖 숫자 엔티티는 던지지 않고 원문을 남긴다 — 외부 페이지가 /api/fetch를 500으로 만들지 못하게", () => {
  assert.equal(
    htmlToText("<p>A&#1114112;B&#x7FFFFFFF;C&#x10FFFF;D</p>"),
    "A&#1114112;B&#x7FFFFFFF;C\u{10FFFF}D",
  );
  assert.equal(
    pageToText('<meta property="og:title" content="&#99999999999999999999;">'),
    "&#99999999999999999999;",
  );
});

test("htmlToText: 자기 닫힘 <svg />는 그 자리만 지운다 — 다음 </svg>까지 상품 본문을 삼키지 않게", () => {
  const t = htmlToText(
    '<svg class="icon" /><h1>케냐 키린야가 AA</h1><table><tr><th>가공</th><td>Washed</td></tr></table>' +
      '<svg viewBox="0 0 1 1"><path d="M0 0"/><title>장바구니</title></svg><p>컵노트 자몽</p>',
  );
  assert.ok(t.includes("케냐 키린야가 AA"));
  assert.ok(t.split("\n").includes("가공: Washed"));
  assert.ok(t.includes("컵노트 자몽"));
  assert.ok(!t.includes("장바구니"));
});

test("htmlToText·pageMeta: &apos;를 작은따옴표로 푼다", () => {
  assert.equal(htmlToText("<p>Fritz&apos;s Blend &APOS; &#39;</p>"), "Fritz's Blend ' '");
  assert.deepEqual(pageMeta('<meta property="og:title" content="Don&apos;t Panic">'), ["Don't Panic"]);
});

test("pageMeta: JSON-LD additionalProperty의 숫자 value도 읽는다", () => {
  const ld = {
    "@type": "Product",
    name: "콜롬비아 우일라",
    additionalProperty: [
      { name: "고도", value: 1900 },
      { name: "용량", value: 200 },
    ],
  };
  const html = `<script type="application/ld+json">${JSON.stringify(ld)}</script>`;
  assert.deepEqual(pageMeta(html), ["콜롬비아 우일라", "고도: 1900", "용량: 200"]);
});

test("pageMeta: additionalProperty가 배열 없이 객체 하나여도 읽는다", () => {
  const ld = {
    "@type": "Product",
    name: "과테말라 우에우에테낭고",
    additionalProperty: { name: "품종", value: "Bourbon" },
  };
  const html = `<script type="application/ld+json">${JSON.stringify(ld)}</script>`;
  assert.deepEqual(pageMeta(html), ["과테말라 우에우에테낭고", "품종: Bourbon"]);
});

test("htmlToText: svg 밖의 잡음 블록은 HTML 파서처럼 `/>`를 무시하고 닫는 태그까지 버린다", () => {
  // 브라우저는 <iframe/>을 열린 태그로 읽고, 닫힐 때까지를 화면에 그리지 않는(raw text) 내용으로 본다.
  // 사람에게 보이지 않는 글자를 AI에게 보일 이유가 없다.
  const t = htmlToText(
    "<h1>르완다 니야마셰케</h1><iframe src=a /><p>숨은 글자</p></iframe><p>컵노트 체리</p>",
  );
  assert.equal(t, "르완다 니야마셰케\n컵노트 체리");
});

test("pageMeta: 배열 value는 쉼표로 잇고, QuantitativeValue 같은 {value} 객체도 읽는다", () => {
  const ld = {
    "@type": "Product",
    name: "파나마 게이샤",
    additionalProperty: [
      { name: "품종", value: ["Geisha", "Caturra"] },
      { name: "고도", value: { "@type": "QuantitativeValue", value: 1700, unitText: "m" } },
    ],
  };
  const html = `<script type="application/ld+json">${JSON.stringify(ld)}</script>`;
  assert.deepEqual(pageMeta(html), ["파나마 게이샤", "품종: Geisha, Caturra", "고도: 1700 m"]);
});

test("htmlToText: 하이픈 커스텀 요소(<footer-note>·<svg-icon>)는 잡음 블록의 시작으로 오인하지 않는다", () => {
  assert.equal(
    htmlToText(
      "<footer-note>워시드</footer-note><h1>에티오피아 게뎁</h1><p>품종: 74158</p><footer>사업자정보</footer>",
    ),
    "워시드 에티오피아 게뎁\n품종: 74158",
  );
  assert.equal(
    htmlToText('<svg-icon name="cart"></svg-icon><h1>에티오피아 게뎁</h1><svg><path d="M0 0"/></svg>'),
    "에티오피아 게뎁",
  );
});

test("htmlToText: 스크립트 안의 `<!--`가 뒤쪽 주석과 짝지어져 본문을 삼키지 않는다", () => {
  assert.equal(
    htmlToText(
      "<script>const r = /<!--/;</script><h1>에티오피아 게뎁</h1><p>품종: 74158</p><!-- footer --><footer>약관</footer>",
    ),
    "에티오피아 게뎁\n품종: 74158",
  );
});

test("htmlToText·pageMeta: 닫히지 않은 태그가 반복된 큰 페이지도 선형 시간에 끝난다", () => {
  const t0 = performance.now();
  const cases = [
    ...["<nav>", "<svg ", "<!--", "<", "<script>", "<meta content='", "<meta "].map((j) => j.repeat(200_000)),
    // 주석이 잔뜩 있고 스크립트는 맨 끝에 하나 — 먼 쪽 종류를 매번 다시 찾으면 O(N²)
    `${"<!-- c -->".repeat(100_000)}<script>x</script>`,
    `<script type="application/ld+json">{"@type":"Product","description":"${"<".repeat(200_000)}"}</script>`,
  ];
  for (const junk of cases) {
    const html = `<h1>케냐 AA</h1>${junk}`;
    htmlToText(html);
    pageMeta(html);
    pageToText(html);
  }
  // 정규식(O(N²))이면 한 줄에 수십 초가 걸린다 — 여유를 크게 둔 상한
  assert.ok(performance.now() - t0 < 3000, `${Math.round(performance.now() - t0)}ms`);
});

test("pageMeta: additionalProperty·QuantitativeValue의 unitText를 값 뒤에 붙인다", () => {
  const ld = {
    "@type": "Product",
    name: "에티오피아",
    additionalProperty: [
      { name: "고도", value: 6200, unitText: "ft" },
      { name: "용량", value: 1, unitText: "kg" },
    ],
  };
  assert.deepEqual(pageMeta(`<script type="application/ld+json">${JSON.stringify(ld)}</script>`), [
    "에티오피아",
    "고도: 6200 ft",
    "용량: 1 kg",
  ]);
});

test("pageMeta: meta 태그 — 따옴표 안 `>`, 빈 앞 태그, data-* 속성, 따옴표 없는 값", () => {
  assert.deepEqual(pageMeta('<meta property="og:title" content="원두 > 에티오피아 게뎁">'), [
    "원두 > 에티오피아 게뎁",
  ]);
  assert.deepEqual(
    pageMeta('<meta property="og:title" content=""><meta property="og:title" content="에티오피아 게뎁">'),
    ["에티오피아 게뎁"],
  );
  assert.deepEqual(pageMeta('<meta name="description" data-content="noise" content="꽃향">'), ["꽃향"]);
  assert.deepEqual(pageMeta('<meta data-name="x" name="description" content="꽃향">'), ["꽃향"]);
  assert.deepEqual(pageMeta("<meta name=description content=꽃향>"), ["꽃향"]);
});

test("pageMeta: JSON-LD script — charset이 붙거나 따옴표가 없어도 읽고, 주석 속·data-type은 건너뛴다", () => {
  const ld = (name: string) => JSON.stringify({ "@type": "Product", name });
  assert.deepEqual(pageMeta(`<script type="application/ld+json; charset=utf-8">${ld("가")}</script >`), [
    "가",
  ]);
  assert.deepEqual(pageMeta(`<script type=application/ld+json>${ld("나")}</script>`), ["나"]);
  assert.deepEqual(pageMeta(`<!-- <script type="application/ld+json">${ld("옛 상품")}</script> -->`), []);
  assert.deepEqual(pageMeta(`<script data-type="application/ld+json">${ld("다")}</script>`), []);
  assert.deepEqual(pageMeta('<!-- <meta property="og:title" content="옛 제목"> -->'), []);
});

test("htmlToText·pageMeta: 주석과 script·style은 문서 순서대로 — 먼저 열린 쪽이 이긴다", () => {
  // 주석 속 닫히지 않은 <script>가 뒤 </script>까지 본문을 삼키지 않는다
  assert.equal(
    htmlToText(
      '<!-- <script src="old.js"> --><h1>에티오피아 게뎁</h1><p>품종: 74158</p><script>init();</script>',
    ),
    "에티오피아 게뎁\n품종: 74158",
  );
  assert.equal(
    htmlToText('<!--[if lt IE 9]><script src="html5shiv.js"><![endif]--><h1>게뎁</h1><style>p{}</style>'),
    "게뎁",
  );
  assert.equal(htmlToText("<!-- <style> --><h1>게뎁</h1><style>p{}</style>"), "게뎁");
  // 스크립트 속 "<!--"가 뒤 주석과 짝지어져 메타를 지우지 않는다
  assert.deepEqual(
    pageMeta(
      '<head><script>const r = /<!--/;</script><meta property="og:title" content="에티오피아 게뎁">' +
        '<script type="application/ld+json">{"@type":"Product","name":"에티오피아 게뎁","brand":{"name":"FRITZ"},"description":"a <!-- b"}</script>' +
        "</head><body><!-- footer --></body>",
    ),
    ["에티오피아 게뎁", "FRITZ", "a <!-- b", "에티오피아 게뎁"],
  );
  // 스크립트 문자열 속 가짜 <meta>는 읽지 않는다
  assert.deepEqual(
    pageMeta(`<script>document.write('<meta name="description" content="가짜">')</script>`),
    [],
  );
});

test("htmlToText·pageMeta: 길이가 바뀌는 대소문자(İ)가 앞에 있어도 인덱스가 밀리지 않는다", () => {
  assert.equal(htmlToText("<p>İstanbul</p><script>x</script>Kenya AA"), "İstanbul\nKenya AA");
  assert.equal(htmlToText(`<p>${"İ".repeat(5)}</p><NAV>메뉴</NAV>Kenya AA`), `${"İ".repeat(5)}\nKenya AA`);
  assert.deepEqual(
    pageMeta(
      '<p>İstanbul</p><script type="application/ld+json">{"@type":"Product","name":"Kenya AA"}</script>',
    ),
    ["Kenya AA"],
  );
});

test("pageMeta: meta 값 안의 `<`, property·name이 함께 있는 태그, 다른 속성 값 속 `content=`", () => {
  assert.deepEqual(pageMeta('<meta property="og:description" content="산도 < 단맛, 꽃향">'), [
    "산도 < 단맛, 꽃향",
  ]);
  assert.deepEqual(pageMeta('<meta property="og:title" content="<에티오피아> 게뎁">'), ["<에티오피아> 게뎁"]);
  assert.deepEqual(
    pageMeta('<meta property="twitter:description" name="description" content="꽃향과 복숭아">'),
    ["꽃향과 복숭아"],
  );
  assert.deepEqual(pageMeta(`<meta name="description" data-note='x content="noise"' content="꽃향">`), [
    "꽃향",
  ]);
  assert.deepEqual(pageMeta('<meta name="og:title" content="foo property=og:title">'), [
    "foo property=og:title",
  ]);
});

test("pageMeta: name과 value를 함께 가진 QuantitativeValue는 값·단위를 읽는다", () => {
  const ld = {
    "@type": "Product",
    name: "케냐",
    additionalProperty: [
      {
        name: "고도",
        value: { "@type": "QuantitativeValue", name: "Elevation", value: 1700, unitText: "m" },
      },
    ],
  };
  assert.deepEqual(pageMeta(`<script type="application/ld+json">${JSON.stringify(ld)}</script>`), [
    "케냐",
    "고도: 1700 m",
  ]);
});

test("pageToText: 상한 밖으로 잘려 나갈 본문과 겹치는 메타는 앞에 남긴다", () => {
  const html =
    '<head><meta property="og:title" content="에티오피아 게뎁 워시드">' +
    '<script type="application/ld+json">{"@type":"Product","name":"에티오피아 게뎁 워시드","brand":{"name":"FRITZ"}}</script></head>' +
    `<body><p>${"배너 ".repeat(5_000)}</p><h1>에티오피아 게뎁 워시드</h1><p>FRITZ</p></body>`;
  const t = pageToText(html, 1_000);
  assert.ok(t.length <= 1_000);
  assert.ok(t.startsWith("에티오피아 게뎁 워시드\nFRITZ\n배너"), t.slice(0, 40));
  // 상한 안에 본문이 있으면 그대로 본문 자리에 한 번만
  assert.equal(pageToText(html.replace(/<p>배너[^<]*<\/p>/, "")), "에티오피아 게뎁 워시드\nFRITZ");
});

test("htmlToText: 잡음 블록은 중첩을 세어 짝을 맞추고, 짝이 안 맞는 깨진 태그는 본문을 삼키지 않는다", () => {
  // 위쪽 <nav>가 닫히지 않았어도 아래 정상 <nav>…</nav>까지 상품 본문을 지우지 않는다
  assert.equal(
    htmlToText("<nav><li>메뉴</li><h1>에티오피아 게뎁</h1><p>품종: 74158</p><nav>하단</nav>"),
    "메뉴\n에티오피아 게뎁\n품종: 74158\n하단",
  );
  // 중첩된 같은 태그는 바깥 짝까지 통째로
  assert.equal(htmlToText("<svg><svg><path/></svg><title>아이콘</title></svg><h1>게뎁</h1>"), "게뎁");
  assert.equal(htmlToText("<nav><nav>안</nav>밖</nav><h1>게뎁</h1><svg/><svg></svg>"), "게뎁");
});

test("pageToText: 상한 안에 들어오는 본문과 겹치는 긴 메타는 중복으로 붙지 않고 본문 끝을 밀어내지 않는다", () => {
  const desc = "가".repeat(600);
  const html = `<meta name="description" content="${desc}"><p>${desc}</p><p>품종: Geisha</p>`;
  assert.equal(pageToText(html, 1000), `${desc}\n품종: Geisha`);
  // 줄 경계에서 딱 맞게 잘리는 본문의 마지막 온전한 줄도 본문에 있는 것으로 본다
  const exact = `<meta name="description" content="끝줄"><p>${"나".repeat(10)}</p><p>끝줄</p>`;
  assert.equal(pageToText(exact, 13), `${"나".repeat(10)}\n끝줄`);
});

test("htmlToText: iframe·noscript는 안의 `<iframe>` 문구를 중첩으로 세지 않고 첫 닫는 태그에서 닫는다", () => {
  const fallback = '<iframe src="https://youtu.be/x">이 브라우저는 <iframe>을 지원하지 않습니다</iframe>';
  assert.equal(
    htmlToText(`${fallback}<h1>에티오피아 게뎁</h1><iframe src="https://ads.example">광고</iframe>`),
    "에티오피아 게뎁",
  );
  assert.equal(
    htmlToText(`${fallback}<h1>에티오피아 게뎁</h1><p>품종: 74158</p></iframe>`),
    "에티오피아 게뎁\n품종: 74158",
  );
  assert.equal(
    htmlToText("<noscript>JS 필요 (<noscript> 안내)</noscript><h1>에티오피아 게뎁</h1>"),
    "에티오피아 게뎁",
  );
});

test("htmlToText: 중첩된 svg 안의 자기 닫힘 <svg/>는 깊이를 올리지 않는다", () => {
  assert.equal(htmlToText("<svg><svg/><title>아이콘</title></svg><h1>게뎁</h1>"), "게뎁");
});

test("pageToText: 앞에 붙는 메타가 본문을 밀어 잘려 나갈 겹침 메타도 앞에 둔다(고정점)", () => {
  const ld = (name: string) =>
    `<script type="application/ld+json">{"@type":"Product","name":"${name}"}</script>`;
  // 본문에 없는 "없음"이 앞에 붙어(3자) 상한 14 안에 있던 "겹침"(끝 13)이 밀려난다 → "겹침"도 앞에
  const one = `${ld("겹침")}<meta name="description" content="없음"><p>${"가".repeat(10)}</p><p>겹침</p>`;
  assert.equal(pageToText(one, 14), `겹침\n없음\n${"가".repeat(8)}`);
  // 연쇄: "엑스"를 앞에 두자 "와이"까지 밀려난다
  const chain =
    `${ld("와이")}<meta property="og:title" content="엑스"><meta name="description" content="없음">` +
    `<p>${"가".repeat(8)}</p><p>와이</p><p>엑스</p>`;
  assert.equal(pageToText(chain, 15), `와이\n엑스\n없음\n${"가".repeat(6)}`);
  // 상한이 한 글자 모자라면 본문 끝줄은 잘리므로 앞에 둔다
  const exact = `<meta name="description" content="끝줄"><p>${"나".repeat(10)}</p><p>끝줄</p>`;
  assert.equal(pageToText(exact, 12), `끝줄\n${"나".repeat(9)}`);
});

test("htmlToText: iframe·noscript가 서로의 안에 문구로 들어 있어도 먼저 열린 쪽이 이겨 본문을 삼키지 않는다", () => {
  assert.equal(
    htmlToText(
      '<iframe src="https://youtu.be/x">fallback <noscript></iframe><h1>에티오피아 게뎁</h1><noscript>JS 필요</noscript>',
    ),
    "에티오피아 게뎁",
  );
  assert.equal(
    htmlToText('<iframe title="<noscript>"></iframe><h1>에티오피아 게뎁</h1><noscript>JS 필요</noscript>'),
    "에티오피아 게뎁",
  );
  assert.equal(
    htmlToText("<noscript>앱을 켜세요 <iframe></noscript><h1>에티오피아 게뎁</h1><iframe>광고</iframe>"),
    "에티오피아 게뎁",
  );
});

test("htmlToText·pageMeta: 시작 태그 속성 따옴표 안의 `>`를 태그 끝으로 읽지 않는다", () => {
  // 따옴표 값 안의 `>` 뒤에 닫는 태그·여는 태그가 오면 `>`를 끝으로 읽는 순간 범위가 어긋난다
  assert.equal(htmlToText('<iframe title="a></iframe>">대체 문구</iframe><h1>케냐 AA</h1>'), "케냐 AA");
  assert.equal(htmlToText('<nav data-x="a></nav>">메뉴</nav><h1>케냐 AA</h1>'), "케냐 AA");
  assert.equal(htmlToText('<nav data-x="a><nav>">메뉴</nav><h1>케냐 AA</h1>'), "케냐 AA");
  assert.deepEqual(
    pageMeta(
      '<script data-info="a>b" type="application/ld+json">{"@type":"Product","name":"케냐 AA"}</script>',
    ),
    ["케냐 AA"],
  );
  // 중첩 블록 안의 시작 태그도 같은 규칙으로 — 자기 닫힘 판정과 깊이가 어긋나지 않게
  assert.equal(
    htmlToText('<svg><svg aria-label="a>b"/><title>아이콘</title></svg><h1>케냐 AA</h1>'),
    "케냐 AA",
  );
  assert.equal(htmlToText('<nav><nav data-x="a></nav>">안</nav>밖</nav><h1>케냐 AA</h1>'), "케냐 AA");
});

test("htmlToText·pageMeta: 무따옴표 값의 아포스트로피는 따옴표를 열지 않는다", () => {
  assert.equal(
    htmlToText(
      `<iframe title=Men's>대체 문구</iframe><h1>케냐 AA</h1><p>Fritz's Blend</p><iframe src="ad">광고</iframe>`,
    ),
    "케냐 AA\nFritz's Blend",
  );
  assert.deepEqual(
    pageMeta(
      `<script data-author=O'Connor>init();</script><script type="application/ld+json">{"@type":"Product","name":"케냐 AA"}</script>`,
    ),
    ["케냐 AA"],
  );
  // 깨진 따옴표: HTML 파서는 `data-x` 값을 다음 `"`(class=의 여는 따옴표)에서 닫고, 뒤 `product"`를 속성 이름으로
  // 읽어 그 `>`에서 태그를 끝낸다 — 그 뒤는 첫 `</script>`까지 스크립트 글자라 브라우저에도 안 보인다.
  // 따옴표가 위상을 뒤집어 뒤쪽 태그까지 삼키지는 않는다.
  assert.equal(
    htmlToText(
      '<script data-x="oops>a</script><div class="product"><h1>숨음</h1></div><script>b</script><h2>케냐 AA</h2>',
    ),
    "케냐 AA",
  );
});
