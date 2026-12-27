// 원두 조회 페이지(/) 진입점 — QR 스캔이 도착하는 곳. 구 public/index.html 인라인 스크립트의 이식.
//
// 이 페이지는 파일이 아닌 경로(/{KEY})로도 열린다 — Pages가 매치 없는 경로에 index.html을 주고,
// 여기서 location.pathname을 읽어 KEY를 뽑는다. 그 계약은 e2e/routing.spec.ts가 지킨다.
import { buildHeadline, type HeadlineRow, headlineUsedFields } from "@bnhd/schema/headline";
import { parseRoastLevel, roastAgtron, roastShortText } from "@bnhd/schema/roast";
import { loadSession } from "@bnhd/session";
import { flavorGradient, originSignature } from "./lib/coffee-color";
import { daysSince, el, escapeHtml, safeHttpUrl } from "./lib/dom";
import { normalizeMemo } from "./lib/memo";
import { blendLines, specList, sublineParts } from "./lib/spec-list";

// jsQR 디코더(~130KB)는 타입만 정적으로 참조하고 런타임 코드는 스캔을 처음 열 때 지연 로드한다
// (setupScanner의 open 참조). type-only import라 번들에는 들어가지 않는다 — 조회 진입(QR로
// 도착하는 대부분의 트래픽)의 초기 번들에서 디코더를 뺀다.
type JsQR = typeof import("jsqr").default;

const KEY_RE = /^[A-Z0-9]{4}\d{2}-\d{3}$/;
/**
 * 데모 KEY 접두 — 이 접두의 카드는 D1이 아니라 저장소의 정적 데이터가 답한다.
 *
 * 유저코드 알파벳(CODE_CHARS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ")에는 O가 없어 **DEMO는 실계정에
 * 발급될 수 없다** — 이 접두는 영구 예약분이라 이 분기가 남의 원두를 가로챌 일이 없다.
 * 덕분에 데모는 D1에 행을 두지 않아도 되고, 라이브와 저장소가 어긋날 여지 자체가 없다.
 */
const DEMO_PREFIX = "DEMO";

// 표시 전용 축약 — 라벨의 "RSTD26.06.29" 표기와 결을 맞춘다 (데이터·API는 그대로)
function shortDate(v: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v.slice(2, 4)}.${v.slice(5, 7)}.${v.slice(8)}` : v;
}

function getCode(): string | null {
  const q = new URLSearchParams(location.search).get("c");
  if (q) return q.trim().toUpperCase();
  // 퍼센트 인코딩이 깨진 경로(잘려서 스캔된 QR, 손으로 친 주소)에서도 던지지 않는다 —
  // Pages 폴백이 매치 없는 모든 경로를 여기로 보내므로 URIError가 올라가면 안내조차 못 띄우고
  // "불러오는 중…" 상태로 멈춘다. 원문 그대로 두고 아래 KEY_RE 검사에 맡긴다.
  let raw: string;
  try {
    raw = decodeURIComponent(location.pathname);
  } catch (_e) {
    raw = location.pathname;
  }
  const path = raw.replace(/^\/+|\/+$/g, "");
  return path && path !== "index.html" ? path.toUpperCase() : null;
}

function hideAll(): void {
  for (const id of ["status", "landing", "bean"]) el(id).classList.add("hidden");
}

function show(msg: string): void {
  hideAll();
  const node = el("status");
  node.innerHTML = msg;
  node.classList.remove("hidden");
}

function showLanding(): void {
  hideAll();
  el("landing").classList.remove("hidden");
  el("top-brand").classList.add("hidden");
  el("code-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const v = el<HTMLInputElement>("code-input").value.trim().toUpperCase();
    if (v) {
      location.href = `/${encodeURIComponent(v)}`;
    } else {
      // 입력이 비었으면 구경거리로 보낸다 — 무엇을 치라는 건지 모르는 첫 방문자가 여기 걸린다
      location.href = "/demo";
    }
  });
  setupScanner();
  void showSignedIn();
}

/**
 * 랜딩이 로그인을 알아본다 — 이 브라우저에 세션이 있으면 서버에 한 번 물어 "TEST로 로그인됨"과,
 * 관리자면 관리 링크(/lab/#admin)를 보인다. 세션이 없으면 아무것도 묻지 않는다 — 익명 방문자와
 * QR로 도착하는 조회(/{KEY})에는 호출이 하나도 늘지 않는다. 만료·오류면 조용히 익명 화면 그대로다
 * (세션 정리는 그걸 실제로 쓰는 랩·덱이 맡는다).
 */
async function showSignedIn(): Promise<void> {
  const { token } = loadSession();
  if (!token) return;
  let me: { ok?: boolean; usercode?: string; is_admin?: boolean } | null = null;
  try {
    const res = await fetch("/api/me", { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    me = res.ok ? await res.json() : null;
  } catch (_e) {
    return;
  }
  if (!me?.ok || !me.usercode) return;
  const line = el("landing-session");
  const code = document.createElement("code");
  code.textContent = me.usercode;
  line.replaceChildren(code, document.createTextNode("로 로그인됨"));
  line.classList.remove("hidden");
  if (me.is_admin) el("landing-admin").classList.remove("hidden");
}

// ── 카메라 QR 스캔 ──
// 스캔된 QR은 라벨 URL(HTTPS://BNHD.PAGES.DEV/{KEY})이므로 KEY만 뽑아 이동한다.
function keyFromScan(data: string): string | null {
  if (!data) return null;
  let s = data.trim();
  try {
    const u = new URL(s);
    s = new URLSearchParams(u.search).get("c") || u.pathname;
  } catch (_e) {
    /* URL 아니면 원문 */
  }
  s = s.replace(/^\/+|\/+$/g, "").toUpperCase();
  return KEY_RE.test(s) ? s : null;
}

function setupScanner(): void {
  const btn = el<HTMLButtonElement>("scan-btn");
  // 카메라를 쓸 수 있고(안전 컨텍스트), **손에 들고 스캔할 수 있는 기기**일 때만 노출한다.
  // getUserMedia만 보면 웹캠 달린 데스크톱에도 뜨는데, 모니터를 라벨에 갖다 댈 수는 없다.
  if (!navigator.mediaDevices?.getUserMedia) return;
  if (!window.matchMedia?.("(pointer: coarse)").matches) return;
  btn.classList.remove("hidden");

  const scanner = el("scanner");
  const video = el<HTMLVideoElement>("scan-video");
  const canvas = el<HTMLCanvasElement>("scan-canvas");
  const hint = el("scan-hint");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  let stream: MediaStream | null = null;
  let raf = 0;
  let jsQR: JsQR | null = null; // 최초 스캔 시 1회 지연 로드 후 캐시 (open 참조)

  async function open(): Promise<void> {
    scanner.classList.remove("hidden");
    hint.textContent = "카메라를 준비하는 중…";
    // 디코더는 스캔을 처음 열 때만 받는다 — 카메라 권한을 얻기 전에 확보해 tick 루프가 바로 쓴다
    if (!jsQR) {
      try {
        jsQR = (await import("jsqr")).default;
      } catch (_e) {
        hint.textContent = "QR 인식기를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.";
        return;
      }
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
    } catch (_e) {
      hint.textContent = "카메라를 열 수 없습니다. 권한을 허용했는지 확인해 주세요.";
      return;
    }
    video.srcObject = stream;
    await video.play().catch(() => {});
    hint.textContent = "라벨의 QR을 사각형 안에 맞춰 주세요";
    raf = requestAnimationFrame(tick);
  }

  function close(): void {
    cancelAnimationFrame(raf);
    if (stream) for (const t of stream.getTracks()) t.stop();
    stream = null;
    scanner.classList.add("hidden");
  }

  function tick(): void {
    // jsQR은 open()이 로드를 마친 뒤에만 tick을 스케줄하므로 여기선 항상 준비돼 있다(가드는 타입용).
    if (ctx && jsQR && video.readyState === video.HAVE_ENOUGH_DATA) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const result = jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
      const key = result && keyFromScan(result.data);
      if (key) {
        hint.textContent = `${key} 조회 중…`;
        close();
        location.href = `/${encodeURIComponent(key)}`;
        return;
      }
      if (result) hint.textContent = "이 QR은 Bean-Hoarder 라벨이 아닙니다.";
    }
    raf = requestAnimationFrame(tick);
  }

  btn.addEventListener("click", open);
  el("scan-close").addEventListener("click", close);
}

function render(row: HeadlineRow, isPreview: boolean): void {
  const g = (k: string) => String(row[k] ?? "").trim();
  hideAll();
  el("bean").classList.remove("hidden");
  el("top-brand").classList.add("hidden"); // 패스 헤더에 브랜드가 있으므로 중복 제거

  const badge = el("f-preview-badge");
  badge.classList.toggle("hidden", !isPreview);
  if (isPreview) badge.textContent = "초안 미리보기 · 아직 등록되지 않음";

  el("f-key").textContent = g("KEY");
  el("f-roastery").textContent = g("ROASTERY");
  // 메인 식별자: 국가+세부지역 조합(또는 시그니쳐/블렌드명). 라벨·카드와 동일 규칙.
  const usedInHead = headlineUsedFields(row);
  const headline = buildHeadline(row) || g("KEY");
  // 표시용으로만 구분자 앞을 비분리 공백으로 — "·"가 줄 첫머리에 홀로 떨어지는 걸 막는다.
  // 헤드라인 조합 규칙(@bnhd/schema/headline)은 라벨과 공유하므로 건드리지 않는다.
  el("f-origin").textContent = headline.replace(/ · /g, " · ");

  // 커피 컬러(화면 전용, 라벨 인쇄와 무관 — DESIGN.md §3): 산지 시그니처는 스와치로,
  // 향미 무드는 아이덴티티 밴드의 저알파 그라데이션으로.
  const swatchColor = originSignature(g("ORIGIN"));
  const swatch = el("f-origin-swatch");
  swatch.classList.toggle("hidden", !swatchColor);
  if (swatchColor) {
    swatch.style.background = swatchColor;
    swatch.title = g("ORIGIN");
  }
  el("f-band").style.backgroundImage = flavorGradient(g("TASTING_NOTE"), g("AGTRON")) || "";

  // 서브라인: 지역 · 농장 · 생산자 (시그니쳐명이면 국가 보존, 헤드라인이 쓴 것은 제외) — lib/spec-list
  const subParts = sublineParts(row, usedInHead);
  const sub = el("f-subline");
  sub.classList.toggle("hidden", !subParts.length);
  sub.innerHTML = subParts.map((v) => `<span>${escapeHtml(v)}</span>`).join('<span class="sep">·</span>');

  // 테이스팅 노트: 짧은 항목들이면 칩으로, 긴 문장이면 이탤릭 문단으로
  const chips = el("f-chips");
  const note = el("f-note");
  chips.classList.add("hidden");
  note.classList.add("hidden");
  const noteRaw = g("TASTING_NOTE");
  if (noteRaw) {
    const segs = noteRaw
      .split(/[,·]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (segs.length && segs.every((s) => s.length <= 28)) {
      chips.innerHTML = segs.map((s) => `<li>${escapeHtml(s)}</li>`).join("");
      chips.classList.remove("hidden");
    } else {
      note.textContent = noteRaw;
      note.classList.remove("hidden");
    }
  }

  // 티켓 정보 행: RSTD / ROAST — 항공권의 게이트·좌석 자리 (PKGD·NET은 퇴역 #112)
  const setTicket = (boxId: string, valId: string, v: string) => {
    el(boxId).classList.toggle("hidden", !v);
    if (v) el(valId).textContent = v;
  };
  const rd = g("ROAST_DATE");
  setTicket("f-roasted-box", "f-roasted", shortDate(rd));
  // 로스팅은 레벨 이름이 앞선다 — 카드를 읽는 사람이 알고 싶은 것은 "얼마나 볶았나"다. 색 견본이 그 축을
  // 한눈에 말하고, 애그트론은 괄호로 덧붙인다(#216). 못 알아본 값은 원문 그대로 둔다.
  const roast = parseRoastLevel(g("AGTRON"));
  const roastText = roast ? roast.en : roastShortText(g("AGTRON"));
  el("f-roastpt-box").classList.toggle("hidden", !roastText);
  if (roastText) {
    const dd = el("f-roastpt");
    dd.replaceChildren();
    if (roast) {
      const sw = document.createElement("span");
      sw.className = "roast-swatch";
      sw.style.background = roast.swatch;
      dd.append(sw);
    }
    dd.append(roastText);
    const agtron = roastAgtron(g("AGTRON"));
    if (agtron) {
      const sub = document.createElement("span");
      sub.className = "roast-agtron";
      sub.textContent = ` (${agtron})`;
      dd.append(sub);
    }
  }

  // 부가 스펙 목록 — 라벨/값 행. 한 줄 텍스트로 이어 붙이던 시절엔 항목이 넷만 돼도 세 줄로 흘러넘쳤다(#77).
  // 라벨과 값이 같은 행의 두 칸이라 서로 다른 줄로 갈릴 일이 없다.
  const specs = specList(row, usedInHead);
  const specEl = el("f-specs");
  specEl.classList.toggle("hidden", !specs.length);
  specEl.replaceChildren(
    ...specs.flatMap(({ label, value }) => {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = value;
      return [dt, dd];
    }),
  );

  // 블렌드 구성 — 여러 줄이라 목록이 아니라 메모와 같은 독립 블록. 줄이 곧 구성 하나다.
  const blend = blendLines(row);
  el("f-blend").classList.toggle("hidden", !blend.length);
  const blendBody = document.createElement("p");
  blendBody.textContent = blend.join("\n");
  el("f-blend-body").replaceChildren(...(blend.length ? [blendBody] : []));

  // 스텁: KEY(티켓 번호) · D+N · 원본 링크
  const dday = el("f-dday");
  const n = daysSince(rd);
  const showDday = n != null && !isPreview;
  dday.classList.toggle("hidden", !showDday);
  if (showDday) {
    // "D+N"만으로는 무엇의 경과일인지 알 수 없다 — 툴팁과 스크린리더용 글(theme.css .sr-only)에 뜻을 붙인다.
    // span의 aria-label은 쓰지 않는다: generic 역할이라 ARIA 1.2가 이름을 금지하고 보조기기가 무시한다.
    const shown = document.createElement("span");
    shown.setAttribute("aria-hidden", "true");
    shown.textContent = `D+${n}`;
    const spoken = document.createElement("span");
    spoken.className = "sr-only";
    spoken.textContent = `로스팅 후 ${n}일`;
    dday.replaceChildren(shown, spoken);
    dday.title = `로스팅 후 ${n}일`;
  }

  // 메모는 대개 어딘가에서 옮겨 온 덩어리다 — 문장마다 빈 줄이 끼거나 줄바꿈이 아예 없다.
  // 저장값은 건드리지 않고 표시할 때만 문단으로 정돈하므로 이미 등록된 원두도 함께 고쳐진다.
  const paras = normalizeMemo(g("MEMO"));
  el("f-memo").classList.toggle("hidden", !paras.length);
  // 문단마다 <p> — 간격을 빈 줄이 아니라 CSS가 주고, textContent라 이스케이프할 것이 없다
  el("f-memo-body").replaceChildren(
    ...paras.map((t) => {
      const node = document.createElement("p");
      node.textContent = t;
      return node;
    }),
  );

  const src = el<HTMLAnchorElement>("f-source");
  // 스킴이 http(s)가 아니면 링크 자체를 걸지 않는다 — 아래 safeHttpUrl 주석 참고
  const srcUrl = safeHttpUrl(g("SOURCE_URL"));
  src.classList.toggle("hidden", !srcUrl);
  if (srcUrl) src.href = srcUrl;

  document.title = `${headline} — BEAN-HOARDER${isPreview ? " (미리보기)" : ""}`;
}

function b64DecodeUnicode(str: string): string {
  return decodeURIComponent(
    atob(str)
      .split("")
      .map((c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`)
      .join(""),
  );
}

async function main(): Promise<void> {
  const previewParam = new URLSearchParams(location.search).get("preview");
  if (previewParam) {
    try {
      render(JSON.parse(b64DecodeUnicode(previewParam)) as HeadlineRow, true);
    } catch (_e) {
      show("미리보기 데이터를 해석하지 못했습니다.");
    }
    return;
  }
  const code = getCode();
  if (!code) {
    showLanding();
    return;
  }
  if (!KEY_RE.test(code)) {
    show(
      `올바른 코드 형식이 아닙니다.<br><span class="code">${escapeHtml(code)}</span><br><br><a href="/">처음으로 ←</a>`,
    );
    return;
  }
  // 데모 카드는 정적이다 — API를 타지 않고 번들에 실린 데이터로 그린다. 지연 import라
  // 이 데이터는 별도 청크로 갈라져, QR로 도착하는 대부분의 트래픽은 받아 가지 않는다.
  if (code.startsWith(DEMO_PREFIX)) {
    const { default: demoBeans } = await import("./demo-beans.json");
    const bean = (demoBeans as HeadlineRow[]).find((b) => String(b.KEY) === code);
    if (!bean) {
      show(
        `데모에 없는 코드입니다.<br><span class="code">${escapeHtml(code)}</span><br><br><a href="/demo">데모 덱으로 ←</a>`,
      );
      return;
    }
    render(bean, false);
    return;
  }

  let res: Response;
  try {
    res = await fetch(`/api/bean/${encodeURIComponent(code)}`, { cache: "no-store" });
  } catch (_e) {
    show("데이터를 불러오지 못했습니다.<br>잠시 후 다시 시도해 주세요.");
    return;
  }
  if (res.status === 404) {
    show(
      `등록되지 않은 코드입니다.<br><span class="code">${escapeHtml(code)}</span><br><br><a href="/">처음으로 ←</a>`,
    );
    return;
  }
  if (!res.ok) {
    show("데이터를 불러오지 못했습니다.<br>잠시 후 다시 시도해 주세요.");
    return;
  }
  const { bean } = (await res.json()) as { bean: HeadlineRow };
  render(bean, false);
}

main();
