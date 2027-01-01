// 날짜·단위·텍스트 포맷 유틸 (lab.js에서 이식).

/**
 * ISO 날짜(YYYY-MM-DD)를 연·월·일로 가른다 — 형식이 아니면 null.
 *
 * 같은 정규식이 표기 변환·날짜 이동·경과일 표시 세 곳에 각각 있었다. 허용하는 형식을 넓히는 날
 * 하나를 빠뜨리면 "고쳤는데 저 줄만 안 먹는" 어긋남이 생기므로, 무엇을 날짜로 볼지는 여기서만 정한다.
 */
export function parseIso(iso: string): { y: number; m: number; d: number } | null {
  const g = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return g ? { y: Number(g[1]), m: Number(g[2]), d: Number(g[3]) } : null;
}

/** 0 패딩 두 자리 — ISO 문자열을 짓는 곳이 여럿이라 함께 둔다 */
const p2 = (n: number) => String(n).padStart(2, "0");

/** Date → ISO(YYYY-MM-DD). 로컬 시각 기준 — toISOString은 UTC라 하루가 밀린다. */
export function toIso(d: Date): string {
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}

/** <input type=date>(ISO) → 저장 포맷(yy.mm.dd) */
export function isoToDot(iso: string): string {
  const p = parseIso(iso);
  return p ? `${String(p.y).slice(2)}.${p2(p.m)}.${p2(p.d)}` : "";
}

/** 저장 포맷(yy.mm.dd) → ISO */
export function dotToIso(dot: string): string {
  const m = /^(\d{2})\.(\d{2})\.(\d{2})$/.exec(dot || "");
  return m ? `20${m[1]}-${m[2]}-${m[3]}` : "";
}

export function isoOffset(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return toIso(d);
}

/**
 * ISO 날짜를 기준으로 상대 이동. 값이 비었거나 형식이 아니면 오늘에서 센다.
 *
 * 달 이동은 말일을 넘기지 않게 자른다 — 3/31에서 한 달을 빼면 2/31은 없으므로 브라우저 기본
 * 동작은 3/3으로 넘어가 버린다. "한 달 전"을 눌렀는데 날짜가 앞으로 가면 계산기로 못 쓴다.
 */
export function shiftIso(iso: string, { days = 0, months = 0 }): string {
  const p = parseIso(iso);
  const base = p ? new Date(p.y, p.m - 1, p.d) : new Date();
  base.setHours(0, 0, 0, 0);
  if (months) {
    const day = base.getDate();
    base.setDate(1);
    base.setMonth(base.getMonth() + months);
    // 옮긴 달의 말일 — 0일은 그 달의 마지막 날을 뜻한다
    const last = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
    base.setDate(Math.min(day, last));
  }
  if (days) base.setDate(base.getDate() + days);
  return toIso(base);
}

/** 용량·고도: 숫자만 입력하면 단위(g/m) 자동 부착 */
export function withUnit(v: string, unit: string): string {
  const s = v.trim();
  if (!s) return "";
  return /^[\d\s.~\-–]+$/.test(s) && /\d/.test(s) ? s.replace(/\s+/g, "") + unit : s;
}

/** Flavor Notes: 콤마로 구분된 각 항목의 첫 영문자만 대문자로 보정 */
export function capitalizeNoteSegments(text: string): string {
  return text.replace(/(^|,\s*)([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_e) {
    /* 권한 차단 시 레거시 방식 폴백 */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:absolute;left:-9999px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch (_e) {
    return false;
  }
}

export function download(filename: string, blob: Blob | null): void {
  if (!blob) return; // Blob 생성 실패(캔버스 오염 등) 시 조용히 무시 — createObjectURL(null)은 런타임 에러
  const a = document.createElement("a");
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = filename;
  a.click();
  // 곧바로 revoke하지 않는다 — iPhone Safari는 "보기"로 연 파일을 새로고침할 때 이 주소를 다시 읽어, 지워졌으면
  // 흰 오류 화면이 된다. 파일이 작아 1분쯤 들고 있어도 부담이 없다.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * 이미지 Blob을 클립보드에 복사. 실패하면 blob을 돌려줘 호출부가 다운로드로 폴백한다.
 * (QR 생성 자체는 하지 않는다 — 인쇄 기하의 단일 소스는 @bnhd/label의 buildQrSVG다.)
 */
export async function copyImage(blob: Blob): Promise<{ ok: boolean; blob: Blob }> {
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    return { ok: true, blob };
  } catch (_e) {
    return { ok: false, blob };
  }
}

/** 로고 원본을 라벨 해상도에 맞게 축소(긴 변 256px, PNG). SVG는 벡터 그대로 유지. */
export function downscaleLogo(dataUrl: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (dataUrl.startsWith("data:image/svg")) {
      resolve(dataUrl);
      return;
    }
    const img = new Image();
    img.onload = () => {
      const max = 256;
      let w = img.naturalWidth;
      let h = img.naturalHeight;
      if (Math.max(w, h) > max) {
        const k = max / Math.max(w, h);
        w = Math.max(1, Math.round(w * k));
        h = Math.max(1, Math.round(h * k));
      }
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      (c.getContext("2d") as CanvasRenderingContext2D).drawImage(img, 0, 0, w, h);
      resolve(c.toDataURL("image/png"));
    };
    img.onerror = reject;
    img.src = dataUrl;
  });
}

/** 사진 인식에 보낼 긴 변 — 768px 타일 2×2에 맞는 크기. 더 키워도 토큰만 늘고 글자는 더 읽히지 않는다. */
const PHOTO_MAX_SIDE = 1536;

/**
 * 세로로 긴 이미지를 받지 않는 기준 — 줄인 뒤 가로가 이보다 좁고, 글자가 원래의 3/4보다 작아질 때.
 *
 * 세로 통이미지 상세 페이지(860×6,000px 등)는 긴 변 1,536px에 맞추면 가로(글줄 방향)가 200px 안팎으로 뭉개져
 * 읽을 수 없다. 하루 몫만 쓰고 빈손이 되므로 보내기 전에 원두 정보 부분만 캡처하라고 안내한다.
 * - 가로가 긴 이미지(가로 라벨 띠·Retina 가로 캡처 3600×1000 등)는 막지 않는다 — 글줄이 긴 변을 따라 1,536px로
 *   남아, 같은 비율의 작은 캡처(1800×500)와 결과가 같다.
 * - 거의 줄지 않는 이미지(399×1537 등)도 막지 않는다 — 원래 해상도 그대로라 줄여서 잃는 것이 없다.
 * 경계(가로 400px·축소 0.75배)는 양쪽 모두 읽을 만한 자리에 둔다: 폰 화면 캡처(약 1:2.2)는 가로 700px 안팎,
 * 860×2,600 상세 일부는 508px로 통과하고, 600×3,000(307px)·750×3,072(375px)는 막힌다.
 */
const PHOTO_MIN_WIDTH = 400;
const PHOTO_MIN_SCALE = 0.75;

/** 인식용 크기 — 긴 변을 1,536px 안으로. 세로로 너무 길어 줄이면 글자가 뭉개질 이미지는 null. */
export function photoSize(width: number, height: number): { w: number; h: number } | null {
  const k = Math.min(1, PHOTO_MAX_SIDE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * k));
  const h = Math.max(1, Math.round(height * k));
  if (height > width && w < PHOTO_MIN_WIDTH && k < PHOTO_MIN_SCALE) return null;
  return { w, h };
}

/** 사진 준비 실패 — 메시지는 할 일까지 담은 완성된 문장이라 호출부가 덧붙이지 않고 그대로 보여 준다. */
export class PhotoError extends Error {}

/**
 * 인식용 사진 축소(#1) — 폰 원본(3~5MB)을 긴 변 1,536px JPEG로 줄여 base64로 돌려준다.
 * 브라우저가 여는 형식이면(JPEG·PNG·WebP·캡처, Safari라면 HEIC도) JPEG 하나로 맞추므로 서버의 MIME 허용
 * 목록과 바이트 상한 안에 든다. 투명 배경(PNG 캡처)은 흰 바탕에 그린다 — JPEG에는 알파가 없어 검게 나온다.
 * 준비 단계의 실패는 모두 PhotoError(완성된 한국어 문장)로 던진다.
 */
export async function downscalePhoto(file: Blob): Promise<{ mimeType: string; data: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(
          new PhotoError(
            "사진을 열 수 없습니다(이 브라우저가 못 여는 형식일 수 있습니다) — 다른 사진으로 해 보세요.",
          ),
        );
      el.src = url;
    });
    // 크기 없는 SVG 등 — 0×0 캔버스는 빈 데이터("data:,")를 내 서버까지 헛걸음한다
    if (!img.naturalWidth || !img.naturalHeight) {
      throw new PhotoError("사진 크기를 읽을 수 없습니다 — 다른 사진으로 해 보세요.");
    }
    const size = photoSize(img.naturalWidth, img.naturalHeight);
    if (!size) {
      throw new PhotoError(
        "너무 긴 이미지는 줄이면 글자가 뭉개집니다 — 원두 정보 부분만 캡처해 올려 주세요.",
      );
    }
    const { w, h } = size;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx)
      throw new PhotoError(
        "사진을 처리할 메모리가 부족합니다 — 다른 앱을 닫거나 더 작은 사진으로 해 보세요.",
      );
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const dataUrl = c.toDataURL("image/jpeg", 0.85);
    const prefix = "data:image/jpeg;base64,";
    if (!dataUrl.startsWith(prefix) || dataUrl.length === prefix.length) {
      throw new PhotoError("사진을 JPEG로 바꾸지 못했습니다 — 다른 사진으로 해 보세요.");
    }
    return { mimeType: "image/jpeg", data: dataUrl.slice(prefix.length) };
  } finally {
    URL.revokeObjectURL(url);
  }
}
