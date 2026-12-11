// SSRF 가드(tests/lib.test.mjs에서 이식)와 페이지 → 텍스트 변환 단위 테스트
import assert from "node:assert/strict";
import { test } from "vitest";
import {
  hostBlocked,
  htmlToText,
  isPrivateIp,
  META_FRONT_MAX,
  PAGE_TEXT_MAX,
  pageMeta,
  pageToText,
} from "./net";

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
  for (const noise of ["드립백", "로그인", "사업자등록번호", "장바구니", "color:red"]) {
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

test("pageMeta: JSON-LD Product와 og·description을 뽑고, 깨진 JSON-LD는 건너뛴다 — 짧은 값 먼저, 설명은 뒤에", () => {
  const m = pageMeta(SHOP);
  assert.deepEqual(m, [
    "에티오피아 게뎁 워시드 200g",
    "FRITZ COFFEE COMPANY",
    "가공방식: Washed",
    "에티오피아 게뎁 워시드 200g",
    "원산지: 에티오피아 & 고도 1,900m",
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
    ["에티오피아 게뎁", "FRITZ", "에티오피아 게뎁", "a <!-- b"],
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
  // noscript 안의 글은 남는다 — 안의 `<noscript>` 문구는 중첩이 아니라 글자라 첫 `</noscript>`에서 닫힌다
  assert.equal(
    htmlToText("<noscript>JS 필요 (<noscript> 안내)</noscript><h1>에티오피아 게뎁</h1>"),
    "JS 필요 ( 안내)\n에티오피아 게뎁",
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
    "에티오피아 게뎁\nJS 필요",
  );
  assert.equal(
    htmlToText('<iframe title="<noscript>"></iframe><h1>에티오피아 게뎁</h1><noscript>JS 필요</noscript>'),
    "에티오피아 게뎁\nJS 필요",
  );
  // noscript 안의 열린 `<iframe>`은 그 안에서 끝난다 — 뒤 본문을 삼키지 않는다
  assert.equal(
    htmlToText("<noscript>앱을 켜세요 <iframe></noscript><h1>에티오피아 게뎁</h1><iframe>광고</iframe>"),
    "앱을 켜세요\n에티오피아 게뎁",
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

test("htmlToText: 본문 영역(article·main) 안의 footer·nav와 template·noscript의 상품 정보는 지키고, 틀의 메뉴·푸터는 버린다", () => {
  const t = htmlToText(
    "<nav>사이트 메뉴</nav><main><h1>게뎁 워시드</h1><nav>상세 탭</nav>" +
      "<article><footer><div>Origin: Ethiopia</div><div>Process: Washed</div></footer></article>" +
      "<template><div>Altitude: 2100m</div></template><noscript><div>Variety: 74158</div><script>x()</script></noscript>" +
      "</main><footer>사업자정보</footer>",
  );
  for (const keep of [
    "Origin: Ethiopia",
    "Process: Washed",
    "Altitude: 2100m",
    "Variety: 74158",
    "상세 탭",
  ]) {
    assert.ok(t.includes(keep), keep);
  }
  for (const drop of ["사이트 메뉴", "사업자정보", "x()"]) assert.ok(!t.includes(drop), drop);
  // 닫히지 않은 <article>은 문서 끝까지 본문으로 본다(브라우저처럼) — 그 안의 footer를 지우지 않는다
  assert.ok(
    htmlToText("<article><h1>게뎁</h1><footer>Origin: Ethiopia</footer>").includes("Origin: Ethiopia"),
  );
  // <main-nav> 같은 커스텀 요소는 본문 영역이 아니다
  assert.ok(!htmlToText("<main-x><footer>사업자정보</footer></main-x><h1>게뎁</h1>").includes("사업자정보"));
});

test("pageMeta: JSON-LD의 연관·추천 상품(ItemList·isRelatedTo·hasVariant 안)은 읽지 않고 본 상품 하나만", () => {
  const ld = (o: unknown) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
  const prop = (name: string, value: string) => ({ "@type": "PropertyValue", name, value });
  const related = {
    "@type": "Product",
    name: "콜롬비아 수프리모",
    additionalProperty: [prop("Origin", "Colombia")],
  };
  const main = {
    "@type": "Product",
    name: "게뎁 워시드",
    additionalProperty: [prop("Origin", "Ethiopia")],
    isRelatedTo: related,
  };
  const m = pageMeta(ld([{ "@type": "ItemList", itemListElement: [related] }, main]));
  assert.ok(m.includes("Origin: Ethiopia"));
  assert.ok(!m.some((l) => l.includes("Colombia") || l.includes("수프리모")), m.join("|"));
  // 최상위에 상품이 여럿이면 og:title과 이름이 맞는 쪽
  const two = `${ld([related, main])}<meta property="og:title" content="게뎁 워시드 | FRITZ">`;
  assert.ok(pageMeta(two).includes("Origin: Ethiopia"));
  assert.ok(!pageMeta(two).includes("Origin: Colombia"));
  // @graph·mainEntity 아래 본 상품, ProductGroup의 변형(hasVariant)은 읽지 않는다
  assert.ok(
    pageMeta(ld({ "@graph": [{ "@type": "WebPage", mainEntity: main }] })).includes("Origin: Ethiopia"),
  );
  const group = {
    "@type": "ProductGroup",
    name: "게뎁 워시드",
    hasVariant: [{ ...related, name: "게뎁 500g" }],
  };
  assert.deepEqual(pageMeta(ld(group)), ["게뎁 워시드"]);
});

test("pageToText: 연관 상품 값이 본문 앞에 붙지 않는다 — 먼저 나온 값을 쓰는 규칙 파서가 그걸 읽는다", () => {
  const related = {
    "@type": "Product",
    name: "콜롬비아",
    additionalProperty: [{ name: "Process", value: "Natural" }],
  };
  const html =
    `<script type="application/ld+json">${JSON.stringify([{ "@type": "ItemList", itemListElement: [related] }])}</script>` +
    "<h1>게뎁 워시드</h1><div>Process: Washed</div>";
  assert.equal(pageToText(html), "게뎁 워시드\nProcess: Washed");
});

test("pageToText: 앞에 붙는 메타는 META_FRONT_MAX까지 — 본문 끝의 스펙을 상한 밖으로 밀어내지 않는다", () => {
  const words = (p: string) => Array.from({ length: 400 }, (_, i) => `${p}${i}`).join(" ");
  const body = Array.from({ length: 1030 }, (_, i) => `<p>리뷰 ${i}번 정말 맛있어요</p>`).join("");
  const html =
    `<meta property="og:description" content="${words("설명")}"><meta name="description" content="${words("요약")}">` +
    `<h1>게뎁 워시드</h1>${body}<div>Origin: Ethiopia</div>`;
  const bodyLen = htmlToText(html).length;
  assert.ok(bodyLen < PAGE_TEXT_MAX - META_FRONT_MAX && bodyLen > PAGE_TEXT_MAX - 5000, String(bodyLen));
  const t = pageToText(html);
  assert.ok(t.includes("Origin: Ethiopia"));
  assert.ok(t.length - bodyLen - 1 <= META_FRONT_MAX);
});

test("pageToText: 본문 문단을 줄인 og:description(…)은 본문에 있는 것으로 보고 앞에 붙이지 않는다", () => {
  const para =
    "해발 2,000m 게뎁 지역의 소농들이 손으로 수확한 체리를 36시간 발효했습니다. 이후 아프리칸 베드에서 12일 말렸습니다.";
  const html = `<meta property="og:description" content="${para.slice(0, 40)}…"><h1>게뎁 워시드</h1><p>${para}</p>`;
  assert.equal(pageToText(html), `게뎁 워시드\n${para}`);
});

test("pageToText: 앞부분만 본문과 같은 긴 메타는 뒤의 고유 스펙까지 지키고, 상한에 걸리는 끝 위치도 정확히 잰다", () => {
  const intro = "가".repeat(120);
  const ld = `<script type="application/ld+json">{"@type":"Product","description":"${intro} 품종: 74158"}</script>`;
  assert.ok(pageToText(`${ld}<p>${intro}</p>`).includes("품종: 74158"));
  const desc = `${intro} 품종: 74158`;
  const edge = `<meta name="description" content="${desc}"><p>${"나".repeat(875)}</p><p>${desc}</p>`;
  assert.ok(pageToText(edge, 1000).includes("74158"));
});

test("pageToText: 짧은 메타(브랜드)가 본문 단어 안에 들어 있다고 본문에 있는 것으로 보지 않는다", () => {
  const ld = (brand: string) =>
    `<script type="application/ld+json">{"@type":"Product","name":"에티오피아 게뎁","brand":{"name":"${brand}"}}</script>`;
  assert.ok(
    pageToText(`${ld("PRO")}<h1>에티오피아 게뎁</h1><div>PROCESS: Washed</div>`)
      .split("\n")
      .includes("PRO"),
  );
  assert.ok(
    pageToText(`${ld("EST")}<h1>에티오피아 게뎁</h1><div>HARVEST: 2025</div>`)
      .split("\n")
      .includes("EST"),
  );
  // 단어로 온전히 있으면 본문에 있는 것으로 본다
  assert.ok(
    !pageToText(`${ld("PRO")}<h1>에티오피아 게뎁</h1><div>by PRO coffee</div>`)
      .split("\n")
      .includes("PRO"),
  );
});

test("pageToText: 긴 설명을 앞에 붙이다 더 높은 순위의 짧은 스펙을 상한 밖으로 밀어내지 않는다", () => {
  const filler = (n: number) => `<p>${"가".repeat(n)}</p>`;
  const og = "설".repeat(1090);
  const d = "디".repeat(1900);
  const html =
    `<script type="application/ld+json">{"@type":"Product","additionalProperty":[{"name":"Origin","value":"Ethiopia"}],"description":"${d}"}</script>` +
    `<meta property="og:description" content="${og}">` +
    `${filler(17999)}<div>Origin: Ethiopia</div>${filler(982)}<p>${d}</p>`;
  const t = pageToText(html);
  assert.ok(t.includes("Origin: Ethiopia"));
  assert.ok(t.includes(d));
});

test("pageMeta: @id만 든 참조 스텁을 본 상품으로 고르지 않고, og:title과 가장 길게 맞는 이름을 고른다", () => {
  const ld = (o: unknown) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
  const full = {
    "@type": "Product",
    "@id": "#p",
    name: "에티오피아 게뎁",
    additionalProperty: [{ name: "Origin", value: "Ethiopia" }],
  };
  const graph = { "@graph": [{ "@type": "WebPage", mainEntity: { "@type": "Product", "@id": "#p" } }, full] };
  assert.ok(pageMeta(ld(graph)).includes("Origin: Ethiopia"));
  const short = {
    "@type": "Product",
    name: "에티오피아",
    additionalProperty: [{ name: "Origin", value: "Kenya" }],
  };
  const long = { ...full, name: "에티오피아 게뎁 워시드" };
  const m = pageMeta(
    `${ld([short, long])}<meta property="og:title" content="에티오피아 게뎁 워시드 | FRITZ">`,
  );
  assert.ok(m.includes("Origin: Ethiopia") && !m.includes("Origin: Kenya"), m.join("|"));
});

test("pageToText: 줄바꿈이 가득한 메타 설명도 한 줄로 접혀 빠르게 끝난다", () => {
  const nl = "가\n".repeat(1000);
  const html = `<meta property="og:description" content="${nl}"><meta name="description" content="${nl}"><p>본문</p>`;
  const t0 = performance.now();
  const t = pageToText(html);
  assert.ok(performance.now() - t0 < 200);
  assert.equal(t.split("\n").length, 2);
});

test("pageMeta: og:title과 완전히 같은 이름이 그 제목을 품은 더 긴 이름(세트·디카페인)보다 앞선다", () => {
  const ld = (o: unknown) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
  const exact = {
    "@type": "Product",
    name: "에티오피아 게뎁",
    additionalProperty: [{ name: "Process", value: "Washed" }],
  };
  // 세트 쪽이 값이 더 많아도(브랜드·설명) 완전 일치가 앞선다 — 순서와 무관하게
  const set = {
    "@type": "Product",
    name: "에티오피아 게뎁 디카페인 500g 선물세트",
    brand: { name: "FRITZ" },
    description: "선물용",
    additionalProperty: [{ name: "Process", value: "Decaf Natural" }],
  };
  for (const order of [
    [exact, set],
    [set, exact],
  ]) {
    const m = pageMeta(`${ld(order)}<meta property="og:title" content="에티오피아 게뎁">`);
    assert.ok(m.includes("Process: Washed") && !m.includes("Process: Decaf Natural"), m.join("|"));
  }
  // 이름이 같으면 값이 많은 쪽 — 순서와 무관하게
  const sparse = { "@type": "Product", name: "에티오피아 게뎁", brand: { name: "FRITZ" } };
  const rich = { ...sparse, additionalProperty: [{ name: "Origin", value: "Ethiopia" }] };
  for (const order of [
    [sparse, rich],
    [rich, sparse],
  ]) {
    assert.ok(
      pageMeta(`${ld(order)}<meta property="og:title" content="에티오피아 게뎁">`).includes(
        "Origin: Ethiopia",
      ),
    );
  }
});

test("pageMeta: 글자가 나오지 않는 필드(@id 브랜드 참조·빈 배열·태그만)는 값으로 세지 않는다", () => {
  const ld = (o: unknown) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
  const stub = {
    "@type": "Product",
    "@id": "#p",
    brand: { "@id": "#org" },
    additionalProperty: [],
    description: "<br>",
  };
  const full = {
    "@type": "Product",
    name: "Gedeb",
    additionalProperty: [{ name: "Origin", value: "Ethiopia" }],
  };
  assert.deepEqual(pageMeta(ld({ "@graph": [{ "@type": "WebPage", mainEntity: stub }, full] })), [
    "Gedeb",
    "Origin: Ethiopia",
  ]);
  // 이름이 같은 두 후보 — 빈 필드를 많이 단 스텁이 이기지 않는다
  const sameName = { ...stub, name: "Gedeb" };
  assert.ok(
    pageMeta(`${ld([sameName, full])}<meta property="og:title" content="Gedeb">`).includes(
      "Origin: Ethiopia",
    ),
  );
});

test("pageToText: 영문 단어 중간에서 잘린 og:description(…)도 본문에 있는 것으로 본다", () => {
  const para = "Washed coffee grown at 2,000m elevation with jasmine and peach notes.";
  assert.equal(
    pageToText(
      `<meta property="og:description" content="${para.slice(0, 35)}…"><h1>Gedeb</h1><p>${para}</p>`,
    ),
    `Gedeb\n${para}`,
  );
});

test("pageToText: 한글·악센트 단어 안에 든 짧은 메타도 본문에 있는 것으로 보지 않는다", () => {
  const ld = (brand: string) =>
    `<script type="application/ld+json">{"@type":"Product","name":"에티오피아 게뎁","brand":{"name":"${brand}"}}</script>`;
  const lines = (brand: string, body: string) =>
    pageToText(`${ld(brand)}<h1>에티오피아 게뎁</h1><p>${body}</p>`).split("\n");
  assert.ok(lines("나무", "소나무 향이 감도는 워시드").includes("나무"));
  assert.ok(lines("on", "Cañon blend").includes("on"));
  assert.ok(!lines("나무", "나무 로스터스의 워시드").includes("나무"));
});

test("pageMeta: 긴 메타 값은 `…`를 붙여 자르고, 이모지 한가운데서 자르지 않는다", () => {
  const html = `<script type="application/ld+json">${JSON.stringify({ "@type": "Product", name: "a".repeat(10_000) })}</script>`;
  const m = pageMeta(html);
  assert.equal(m[0], `${"a".repeat(300)}…`);
  const emoji = pageMeta(`<meta property="og:title" content="${"가".repeat(299)}🍑복숭아">`)[0] ?? "";
  assert.equal(emoji, `${"가".repeat(299)}…`);
  assert.ok(!/[\uD800-\uDBFF]…$/.test(emoji)); // 짝 없는 상위 서로게이트가 남지 않는다
});

test("pageToText: 단어 경계에 걸린 일치를 건너뛰고 뒤의 온전한 일치를 찾는다(겹치는 반복 포함)", () => {
  const ld = (brand: string) =>
    `<script type="application/ld+json">{"@type":"Product","name":"게뎁","brand":{"name":"${brand}"}}</script>`;
  const lines = (brand: string, body: string) =>
    pageToText(`${ld(brand)}<h1>게뎁</h1><p>${body}</p>`).split("\n");
  // PROPRO의 두 자리 모두 경계 실패 → 뒤의 " PRO"가 온전한 일치라 앞에 붙지 않는다
  assert.ok(!lines("PRO", "PROPRO PRO").includes("PRO"));
  // 겹치는 반복(aaa 안의 aa)에서 실패 뒤 다시 맞추는 경로
  assert.ok(!lines("aa", "aaa aa").includes("aa"));
  assert.ok(lines("aa", "aaa aaaa").includes("aa"));
  // 실패 함수로만 찾을 수 있는 겹친 일치 — xA-A의 A-A는 왼쪽 경계 실패, 겹쳐 시작하는 A-A(-A)가 온전한 일치
  assert.ok(!lines("A-A", "xA-A-A").includes("A-A"));
});

test("pageToText: 이모지 변형 선택자(☕️) 바로 뒤의 이름도 본문에 있는 것으로 본다", () => {
  const html =
    '<script type="application/ld+json">{"@type":"Product","name":"에티오피아 게뎁","brand":{"name":"FRITZ"}}</script>' +
    "<h1>☕\uFE0F에티오피아 게뎁</h1><p>⭐\uFE0FFRITZ</p>";
  assert.equal(pageToText(html), "☕\uFE0F에티오피아 게뎁\n⭐\uFE0FFRITZ");
  // 키캡 이모지의 둘러싸기 부호(U+20E3)도 마찬가지
  const keycap =
    '<script type="application/ld+json">{"@type":"Product","name":"에티오피아 게뎁","brand":{"name":"FRITZ"}}</script>' +
    "<h1>1\uFE0F\u20E3에티오피아 게뎁</h1><p>#\uFE0F\u20E3FRITZ</p>";
  assert.equal(pageToText(keycap), "1\uFE0F\u20E3에티오피아 게뎁\n#\uFE0F\u20E3FRITZ");
});

test("pageToText: 결합 부호(NFD)와 보충 평면 글자도 단어의 일부로 본다", () => {
  const ld = (brand: string) =>
    `<script type="application/ld+json">{"@type":"Product","name":"게뎁","brand":{"name":"${brand}"}}</script>`;
  const lines = (brand: string, body: string) =>
    pageToText(`${ld(brand)}<h1>게뎁</h1><p>${body}</p>`).split("\n");
  assert.ok(lines("on", "Can\u0303on blend").includes("on"));
  assert.ok(lines("Cafe", "Cafe\u0301 blend").includes("Cafe"));
  assert.ok(lines("Cafe\u0301", "Cafe\u0301teria").includes("Cafe\u0301"));
  assert.ok(lines("on", "\u{1D401}on blend").includes("on"));
  assert.ok(!lines("on", "\u{1D401} on blend").includes("on"));
});
