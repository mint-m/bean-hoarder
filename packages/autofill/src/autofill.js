// Bean-Hoarder — 붙여넣은 텍스트에서 원두 정보를 추출하는 휴리스틱 파서.
// OCR/NLP가 아니라 "로스터리 상품 페이지에서 흔히 보이는 패턴"만 인식한다.
// 결과는 항상 폼에 채워진 뒤 사용자가 검토·수정하고 저장하므로 완벽할 필요는 없다 — 타이핑량만 줄이면 충분.

const ORIGIN_LIST = [
  "ETHIOPIA",
  "COLOMBIA",
  "BRAZIL",
  "KENYA",
  "GUATEMALA",
  "HONDURAS",
  "COSTA RICA",
  "PANAMA",
  "PERU",
  "INDONESIA",
  "YEMEN",
  "RWANDA",
  "BURUNDI",
  "TANZANIA",
  "EL SALVADOR",
  "NICARAGUA",
  "MEXICO",
  "INDIA",
  "VIETNAM",
];
// 한글 국가명 → ORIGIN_LIST 표기(#192). 국내 로스터리 페이지는 산지를 한글로만 적는 일이 흔하다.
// 항목은 정규식 조각이다(띄어 쓴 이름·변형 표기를 받으려고). 앞 글자가 한글이면 다른 낱말의 일부로 보고
// 건너뛴다("카인도시"). 뒤는 대개 열어 둔다("콜롬비아산") — 단 "인도"는 "인도양·인도하는·인도네시안"에
// 걸리므로 뒤에 한글이 오면 "산"만 받는다.
const ORIGIN_KO = [
  ["(?:에티오피아|이디오피아)", "ETHIOPIA"],
  ["(?:콜롬비아|컬럼비아)", "COLOMBIA"],
  ["브라질", "BRAZIL"],
  ["케냐", "KENYA"],
  ["과테말라", "GUATEMALA"],
  ["온두라스", "HONDURAS"],
  ["코스타\\s*리카", "COSTA RICA"],
  ["파나마", "PANAMA"],
  ["페루", "PERU"],
  ["인도네시(?:아|안)", "INDONESIA"],
  ["예멘", "YEMEN"],
  ["르완다", "RWANDA"],
  ["부룬디", "BURUNDI"],
  ["탄자니아", "TANZANIA"],
  ["엘\\s*살바도르", "EL SALVADOR"],
  ["니카라과", "NICARAGUA"],
  ["멕시코", "MEXICO"],
  ["인도(?:산|(?![가-힣]))", "INDIA"],
  ["베트남", "VIETNAM"],
].map(([src, en]) => ({ en, scan: new RegExp(`(?<![가-힣])${src}`), exact: new RegExp(`^${src}$`) }));
function originFromKorean(s) {
  return ORIGIN_KO.find(({ scan }) => scan.test(s))?.en;
}
const PROCESS_LIST = [
  "Washed",
  "Natural",
  "Honey",
  "Anaerobic",
  "Wet-Hulled",
  "Carbonic Maceration",
  "Semi-Washed",
];
const VARIETY_HINTS = [
  "Bourbon",
  "Typica",
  "Caturra",
  "Catuai",
  "Gesha",
  "Geisha",
  "Pacamara",
  "Maragogype",
  "Castillo",
  "Wush Wush",
  "Heirloom",
  "Landrace",
  "SL28",
  "SL34",
  "SL9",
];

// 라벨(한/영) → 내부 필드키 동의어. "Label: value" / "Label - value" 줄을 최우선으로 인식.
const LABEL_SYNONYMS = {
  ROASTERY: ["roastery", "roaster", "로스터리", "로스터"],
  ORIGIN: ["origin", "country", "산지", "원산지", "국가"],
  // 지역 아래 층(#77) — woreda·kebele·village는 REGION(zone)이 아니라 여기다.
  // ⚠️ REGION **앞에** 둔다 — findFieldForLabel은 부분 일치로 첫 항목을 잡으므로, 뒤에 두면
  // "세부지역"·"세부 지역"이 REGION의 "지역"에 먼저 걸린다.
  DISTRICT: ["district", "woreda", "kebele", "village", "세부지역", "세부 지역", "마을"],
  REGION: ["region", "area", "zone", "지역"],
  PRODUCER: ["producer", "farmer", "grower", "생산자"],
  // ⚠️ PRODUCER **뒤에** 둔다 — findFieldForLabel은 부분 일치로 첫 항목을 잡으므로, 앞에 두면 "Farmer"가
  // "farm"에 걸려 FARM이 이긴다. "농장"은 원래 PRODUCER가 물고 있었는데 FARM이 생기며 이리로 옮겼다(#77).
  FARM: ["farm", "estate", "finca", "hacienda", "농장"],
  PROJECT: ["project", "프로젝트"],
  LOT: ["lot name", "lot", "로트명", "랏"],
  // "가공소"는 PROCESS의 "가공"에도 부분 일치하므로 이 항목이 PROCESS보다 앞이어야 한다
  WASHING_STATION: ["washing station", "wet mill", "워싱스테이션", "수세소", "가공소"],
  VARIETY: ["variety", "varietal", "cultivar", "품종"],
  // PROCESS **앞에** 둔다 — "process detail"·"세부가공"은 부분 일치로 "process"·"가공"에도 걸린다
  PROCESS_DETAIL: [
    "process detail",
    "processing detail",
    "fermentation",
    "세부 가공",
    "세부가공",
    "세부 프로세싱",
    "세부프로세싱",
    "발효",
  ],
  PROCESS: ["process", "processing", "가공방식", "가공"],
  BLEND_RATIO: ["blend ratio", "blend composition", "blend components", "블렌드 구성", "블렌드 비율"],
  ALTITUDE: ["altitude", "elevation", "고도"],
  HARVEST: ["harvest", "crop year", "수확시기", "수확"],
  TASTING_NOTE: [
    "tasting notes",
    "tasting note",
    "flavor notes",
    "flavour notes",
    "notes",
    "flavor",
    "cup",
    "테이스팅 노트",
    "플레이버 노트",
    "노트",
  ],
  MEMO: [
    "memo",
    "비고",
    "메모",
    "about",
    "about beans",
    "about this coffee",
    "about the coffee",
    "our story",
    "the story",
    "story",
    "description",
    "배경",
    "소개",
  ],
};

// 값이 라벨과 같은 줄이 아니라 "라벨" 한 줄 + 다음 줄(들)에 값이 오는 사이트 구조용
// (예: <div>Region</div><div>Villa Rica</div> 처럼 콜론 없이 블록만 나뉘는 경우).
// 오탐을 줄이기 위해 이 줄 전체가 라벨 동의어와 "정확히" 일치할 때만 매칭한다.
function findFieldForLabelExact(raw) {
  const n = normLabel(raw.replace(/^[-•*]\s*/, "").replace(/[:：]\s*$/, ""));
  for (const [field, syns] of Object.entries(LABEL_SYNONYMS)) {
    if (syns.some((s) => n === s)) return field;
  }
  return null;
}

// "라벨: 값" / "라벨 - 값" 한 줄을 라벨과 값으로 가른다 — 줄 분류 규칙은 이 함수 하나뿐이다.
// 1)의 라벨 인식과 블렌드 구성의 끝 판정(isExactLabeledLine)이 함께 쓴다. 둘이 규칙을 따로 들고 있던 때는
// 끝 판정은 알아보는데 1)은 못 읽는 줄("랏: …", "- Farm: …")이 생겨 구성 수집은 멈추고 값은 버려졌다.
// 불릿을 걷고, 라벨 자리에 한글과 1글자("랏")도 받는다. 대시는 양쪽에 공백이 있을 때만 구분자다 —
// 붙은 하이픈은 이름의 일부라("Lot-1", "Cup-of-Excellence") 구분자로 보면 "Lot"·"Cup"이 라벨로 잡힌다.
function splitLabeledLine(line) {
  const m = /^([\w가-힣 /·]{1,24}?)(?:\s*[:：]\s*|\s+[-–]\s+)(.+)$/.exec(line.replace(/^[-•*]\s*/, ""));
  return m ? { label: m[1], value: (m[2] ?? "").trim() } : null;
}

// 라벨이 동의어와 **정확히** 같은 "라벨: 값" 줄 — 여러 줄 수집(블렌드 구성)의 끝을 가른다. 1)은 부분 일치로
// 넓게 받지만 여기서 부분 일치로 보면 "Finca La Esmeralda - 40%" 같은 구성 줄의 "finca"가 FARM에 걸려
// 구성 중간에서 끊긴다.
function isExactLabeledLine(line) {
  const parsed = splitLabeledLine(line);
  return !!parsed && !!findFieldForLabelExact(parsed.label);
}

// 품종·가공방식처럼 원래 짧아야 하는 필드에 두 번째로 매칭되는 값이 문장형 문단이면
// (예: "PROCESS: Washed" 뒤에 별도로 "PROCESSING" 섹션의 상세 공정 설명이 또 있는 경우)
// 그 필드를 덮어쓰는 대신 메모 후보로 돌린다 — 라벨 렌더링은 짧은 값을 전제로 한다.
// BLEND_RATIO는 넣지 않는다 — 여러 줄이 정상인데 isLongText가 \n을 긴 글로 보고 MEMO로 밀어낸다.
// apps/lab/src/Workspace.tsx에 같은 배열이 있으니 함께 맞춘다.
const SHORT_FIELDS = ["PROCESS", "VARIETY", "WASHING_STATION", "LOT", "FARM", "DISTRICT", "PROJECT"];
const isLongText = (v) => v.length > 50 || /[.!?]\s+[A-Z]/.test(v) || v.includes("\n");

const MONTHS = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};
function monthDot(name, year) {
  const m = MONTHS[name.toLowerCase().replace(/\.$/, "")];
  return m ? `${String(year).slice(2)}.${String(m).padStart(2, "0")}` : null;
}
// "Month YYYY – Month YYYY" 또는 "Month YYYY" 형태를 로스팅일과 같은 점(dot) 표기(yy.mm)로 정규화.
// 매칭 실패 시 원문 그대로 반환.
function normalizeHarvestMonths(s) {
  let m = /([A-Za-z]{3,9})\.?\s+(20\d{2})\s*(?:[-–~]|to|and)\s*([A-Za-z]{3,9})\.?\s+(20\d{2})/i.exec(s);
  if (m) {
    const d1 = monthDot(m[1], m[2]),
      d2 = monthDot(m[3], m[4]);
    if (d1 && d2) return `${d1}-${d2}`;
  }
  m = /([A-Za-z]{3,9})\.?\s+(20\d{2})/.exec(s);
  if (m) {
    const d = monthDot(m[1], m[2]);
    if (d) return d;
  }
  return s;
}

// 로스팅일(#192) — 단서가 바로 앞에 붙은 날짜만 로스팅일로 본다. 단서 없는 날짜는 아래 6)이 수확시기
// 후보로 읽으므로, 단서가 붙은 것을 먼저 떼어 내지 않으면 "로스팅일 2026.12.15"가 HARVEST=26이 된다.
// 단서 뒤에 다른 낱말이 끼면("로스팅 포인트") 단서로 보지 않고, roast 앞뒤에 영문자가 붙으면
// ("Roastery"·"Unroasted") 단서가 아니다. 날짜를 뜻하는 단서(로스팅일·Roasted·Roast date·볶은 날)는
// 다음 줄의 날짜도 받지만, 맨 "로스팅"·"roast"는 같은 줄만 본다 — 로스터리 이름 끝의 "로스팅"이 다음 줄의
// 다른 날짜를 먹지 않게.
// 단서 안의 띄어쓰기는 같은 줄만 받는다 — "…로스팅\n날짜: …"·"…Roast\nDate: …"가 한 단서가 되지 않게.
// 같은 줄 띄어쓰기(HSP)에는 웹 복사에 흔한 NBSP(U+00A0)·전각 공백(U+3000)도 넣는다.
// 단서와 날짜 사이의 줄바꿈은 아래 ROAST_RE의 구분자가 날짜 단서에만 허용한다.
const HSP = String.raw`[ \t\u00a0\u3000]`;
const ROAST_CUE_DATE = `(?:로스팅${HSP}*(?:일자|일|날짜|날)|볶은${HSP}*날(?:짜)?|(?<![a-z])roast(?:ed|ing)?${HSP}*(?:date|day)(?![a-z])|(?<![a-z])roasted(?![a-z])(?:${HSP}+on)?)`;
const ROAST_CUE_BARE = `(?:로스팅|(?<![a-z])roast(?:ing)?(?![a-z])(?:${HSP}+on)?)`;
const ROAST_DATE_FORMS = [
  // 2026년 12월 3일
  [String.raw`(20\d{2})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일?`, (m) => [m[0], m[1], m[2]]],
  // 2026.12.15 · 2026-12-15 · 2026/12/15 · 26.12.15
  [String.raw`(20\d{2}|\d{2})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})\.?(?!\d)`, (m) => [m[0], m[1], m[2]]],
  // Dec 3, 2026
  [
    String.raw`([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})`,
    (m) => [m[2], MONTHS[m[0].toLowerCase()], m[1]],
  ],
  // 3 Dec 2026
  [
    String.raw`(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})\.?,?\s+(20\d{2})`,
    (m) => [m[2], MONTHS[m[1].toLowerCase()], m[0]],
  ],
];
const ROAST_RE = new RegExp(
  `(?:${ROAST_CUE_DATE}[\\s:：\\-–—(]*|${ROAST_CUE_BARE}(?:${HSP}|[:：\\-–—(])*)(?:${ROAST_DATE_FORMS.map(([src]) => `(?:${src})`).join("|")})(?:${HSP}*\\))?`,
  "gi",
);
const GROUP_COUNTS = ROAST_DATE_FORMS.map(([src]) => new RegExp(`${src}|`).exec("").length - 1);
const OPEN_PAREN_END = new RegExp(`\\(${HSP}*$`);
const CLOSE_PAREN_END = new RegExp(`${HSP}*\\)$`);

/** 실제 달력에 있는 날짜면 yy.mm.dd, 아니면 null(2026.02.30·2026.04.31 등) */
function calendarDot(y, mo, d) {
  const fullY = y < 100 ? 2000 + y : y;
  const dt = new Date(Date.UTC(fullY, mo - 1, d));
  if (dt.getUTCFullYear() !== fullY || dt.getUTCMonth() + 1 !== mo || dt.getUTCDate() !== d) return null;
  const p2 = (n) => String(n).padStart(2, "0");
  return `${p2(fullY % 100)}.${p2(mo)}.${p2(d)}`;
}

/**
 * 단서가 붙은 첫 날짜를 yy.mm.dd로 — 못 찾으면 null. 단서가 붙은 날짜는 **전부** rest에서 지운다:
 * 상품 페이지는 요약과 상세 표에 로스팅일을 두 번 적는 일이 흔해, 첫 것만 지우면 둘째가 수확시기로 샌다.
 * 지운 자리에 줄바꿈이 있었으면 줄바꿈을 남겨 앞뒤 줄이 한 줄로 붙지 않게 한다.
 */
function extractRoastDate(text) {
  let value = null;
  let rest = "";
  let pos = 0;
  for (const hit of text.matchAll(ROAST_RE)) {
    let at = 1;
    let dot = null;
    for (const [i, [, pick]] of ROAST_DATE_FORMS.entries()) {
      const groups = hit.slice(at, at + GROUP_COUNTS[i]);
      at += GROUP_COUNTS[i];
      if (groups[0] === undefined) continue;
      const [y, mo, d] = pick(groups).map((v) => Number(v));
      dot = calendarDot(y, mo, d);
      break;
    }
    if (!dot) continue;
    value ??= dot;
    // 괄호는 짝을 이룰 때만 함께 지운다 — "(로스팅일: 2026.12.15)"처럼 단서 바로 앞의 '('와 짝이면 둘 다
    // 지워 빈 "( )"가 값에 남지 않게 하고, "(에티오피아, 로스팅일 2026.12.15)"처럼 바깥 괄호면 ')'를 남긴다.
    // ')' 앞의 같은 줄 공백은 ')'와 한 몸으로 다룬다 — 짝이면 함께 지우고, 바깥 괄호면 함께 남긴다.
    let start = hit.index;
    let cut = hit[0];
    if (cut.endsWith(")") && !cut.includes("(")) {
      const open = OPEN_PAREN_END.exec(text.slice(pos, start));
      if (open) start -= open[0].length;
      else cut = cut.replace(CLOSE_PAREN_END, "");
    }
    rest += `${text.slice(pos, start)}${cut.includes("\n") ? "\n" : " "}`;
    pos = hit.index + cut.length;
  }
  return value ? { value, rest: rest + text.slice(pos) } : null;
}

function normLabel(s) {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

function findFieldForLabel(raw) {
  const n = normLabel(raw);
  for (const [field, syns] of Object.entries(LABEL_SYNONYMS)) {
    if (syns.some((s) => n === s || n.includes(s))) return field;
  }
  return null;
}

export function parseBeanText(input) {
  const out = {};
  // 로스팅일을 맨 먼저 떼어 낸다 — 남은 글은 지금까지와 똑같이 읽는다(그 날짜가 수확시기로 새지 않게).
  const roast = extractRoastDate(input);
  if (roast) out.ROAST_DATE = roast.value;
  const text = roast ? roast.rest : input;
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // 0) 블렌드 구성 블록을 먼저 떼어 둔다(#77) — 표제 다음 줄부터 다음 라벨 줄 전까지, 줄바꿈을 살려 모은다.
  //    1)이 먼저 훑으면 "Finca El Paraiso: 60% Washed"·"Lot 1: Colombia 50%" 같은 구성 줄이 부분 일치로
  //    FARM·LOT에 샌다. 그래서 블록의 줄은 1)이 건너뛴다(blendIdx). 1b)는 동의어와 정확히 같은 줄만 보는데
  //    블록은 그런 줄에서 끝나므로 따로 건너뛸 필요가 없다.
  const blendIdx = new Set();
  for (let i = 0; i < lines.length; i++) {
    if (findFieldForLabelExact(lines[i]) !== "BLEND_RATIO") continue;
    const parts = [];
    let j = i + 1;
    for (; j < lines.length && parts.length < 8; j++) {
      if (findFieldForLabelExact(lines[j]) || isExactLabeledLine(lines[j])) break;
      parts.push(lines[j]);
      blendIdx.add(j);
    }
    if (parts.length && !out.BLEND_RATIO) out.BLEND_RATIO = parts.join("\n");
    i = j - 1;
  }

  // 1) "라벨: 값" / "라벨 - 값" 형태의 줄을 우선 인식 (스펙시트 스타일 상품 페이지에 흔함)
  //    REGION만 예외: Region/Area/Zone처럼 여러 줄이 같은 필드로 매핑될 수 있어 콤마로 이어붙인다
  //    (지역 계층을 별도 필드로 쪼개지 않고 한 줄 자유 텍스트로 유지하기로 한 결정에 따름).
  for (const [idx, line] of lines.entries()) {
    if (blendIdx.has(idx)) continue;
    const parsed = splitLabeledLine(line);
    if (!parsed) continue;
    const field = findFieldForLabel(parsed.label);
    if (!field) continue;
    const { value } = parsed;
    // 비율만 있는 값("Finca El Paraiso: 60%")은 블렌드 구성 줄이지 어떤 필드의 값도 아니다 — 라벨 자리의
    // "finca"가 부분 일치로 FARM에 걸려 FARM=60%가 되던 것을 막는다. 구성은 1b)의 BLEND_RATIO 수집이 맡는다.
    if (/^\d{1,3}(?:[.,]\d+)?\s*%$/.test(value)) continue;
    if (field === "REGION") {
      out.REGION = out.REGION ? `${out.REGION}, ${value}` : value;
    } else if (!out[field]) {
      out[field] = value;
    } else if (SHORT_FIELDS.includes(field) && isLongText(value) && !out.MEMO) {
      out.MEMO = value;
    }
  }

  // 1b) "라벨"만 있는 줄 다음에 값이 오는 구조 (콜론 없이 블록 요소로만 라벨/값이 분리되는
  //     사이트에서 흔함 — 위 1)의 "같은 줄" 패턴으로는 못 잡는다).
  //     MEMO는 서술형 문단일 수 있어 다음 라벨 줄이 나오기 전까지 여러 줄을 이어붙인다.
  for (let i = 0; i < lines.length; i++) {
    const field = findFieldForLabelExact(lines[i]);
    // 블렌드 구성은 0)이 전담한다 — 구성이 비었어도 다음 줄은 다른 필드의 라벨 줄이라 값으로 가져오지 않는다
    if (!field || field === "BLEND_RATIO") continue;
    if (out[field] && field !== "REGION" && field !== "MEMO") {
      // 이미 채운 짧은 필드에 또 매칭됐고 그 값이 문단이면(상세 설명 섹션), 메모로 돌린다.
      const next = lines[i + 1];
      if (
        SHORT_FIELDS.includes(field) &&
        next &&
        !findFieldForLabelExact(next) &&
        isLongText(next) &&
        !out.MEMO
      ) {
        out.MEMO = next;
        i++;
      }
      continue;
    }
    if (field === "MEMO") {
      const parts = [];
      let chars = 0;
      let j = i + 1;
      for (; j < lines.length && chars < 600; j++) {
        if (findFieldForLabelExact(lines[j])) break;
        parts.push(lines[j]);
        chars += lines[j].length;
      }
      if (parts.length) {
        out.MEMO = (out.MEMO ? `${out.MEMO} ` : "") + parts.join(" ").trim();
        i = j - 1; // 소비한 줄들을 다시 라벨 후보로 재검사하지 않도록 건너뛴다
      }
    } else {
      const next = lines[i + 1];
      if (next && !findFieldForLabelExact(next)) {
        if (field === "REGION") out.REGION = out.REGION ? `${out.REGION}, ${next}` : next;
        else out[field] = next;
        i++;
      }
    }
  }

  // 라벨 인식으로 채운 산지는 원문 대소문자가 제각각이므로, 알려진 국가명이면 표준 표기(대문자)로 맞춘다.
  if (out.ORIGIN) {
    const v = out.ORIGIN.trim();
    const canon =
      ORIGIN_LIST.find((c) => c.toLowerCase() === v.toLowerCase()) ||
      ORIGIN_KO.find(({ exact }) => exact.test(v))?.en;
    out.ORIGIN = canon || v;
  }

  // 라벨 인식으로 채운 수확시기를 정규화: "2024/2025"→"24/25", 단일 "2024"→"24",
  // "December 2025 – January 2026"→"25.12-26.01"(로스팅일과 같은 점 표기).
  if (out.HARVEST) {
    let m = /(20\d{2})\s*[/-]\s*(?:20)?(\d{2})/.exec(out.HARVEST);
    if (m) out.HARVEST = `${m[1].slice(2)}/${m[2]}`;
    else {
      m = /^(20\d{2})$/.exec(out.HARVEST.trim());
      if (m) out.HARVEST = m[1].slice(2);
      else out.HARVEST = normalizeHarvestMonths(out.HARVEST);
    }
  }

  // 라벨 인식으로 이미 채운 고도는 표기가 제각각이므로("1900-2250m" 등)
  // 폼의 단위 자동 부착(withUnit)과 겹치지 않도록 숫자만 남긴다.
  if (out.ALTITUDE) {
    const m = /(\d{3,4}\s*[-~–]\s*\d{3,4}|\d{3,4})/.exec(out.ALTITUDE);
    out.ALTITUDE = m ? m[1].replace(/\s+/g, "").replace(/[~–]/g, "-") : "";
    if (!out.ALTITUDE) delete out.ALTITUDE;
  }

  const whole = text.replace(/\s+/g, " ");

  // 2) 산지: 알려진 국가명(영문, 없으면 한글)이 텍스트 어딘가에 있으면 채택 (라벨로 못 찾았을 때만)
  if (!out.ORIGIN) {
    const hit = ORIGIN_LIST.find((c) => new RegExp(`\\b${c}\\b`, "i").test(whole)) || originFromKorean(whole);
    if (hit) out.ORIGIN = hit;
  }

  // 3) 가공방식: 모든 등장을 스캔해 괄호 상세 설명까지 포함한 가장 긴 매치를 채택
  //    (예: 짧은 "Washed" 언급과 긴 "Washed (36 hours wet fermentation...)" 문장이 둘 다 있으면 후자를 선택)
  if (!out.PROCESS) {
    let best = null;
    for (const p of PROCESS_LIST) {
      const re = new RegExp(`\\b${p.replace(/[- ]/g, "[- ]")}\\b(\\s*\\([^)]*\\))?`, "gi");
      for (const m of whole.matchAll(re)) {
        if (!best || m[0].length > best.length) best = m[0];
      }
    }
    if (best) out.PROCESS = best.trim();
  }

  // 4) 품종: 알려진 품종 키워드 또는 에티오피아 JARC 5자리 코드(74xxx)
  if (!out.VARIETY) {
    const jarc = whole.match(/\b74\d{3}\b/);
    if (jarc) out.VARIETY = jarc[0];
    else {
      const hit = VARIETY_HINTS.find((v) => new RegExp(`\\b${v}\\b`, "i").test(whole));
      if (hit) out.VARIETY = hit;
    }
  }

  // 5) 고도: "1900-2100m" / "2100 masl" 등 — 단위는 떼고 숫자만 반환(폼의 자동 단위 부착과 동일하게)
  if (!out.ALTITUDE) {
    const m = /\b(\d{3,4}\s*[-~–]\s*\d{3,4}|\d{3,4})\s*(m\b|masl\b|미터)/i.exec(whole);
    if (m) out.ALTITUDE = m[1].replace(/\s+/g, "").replace(/[~–]/g, "-");
  }

  // 6) 수확시기: "December 2025 – January 2026"(월 단위) → "2025/2026" → "25-26"/"25/26" → 단일 "2025" 순으로 시도
  if (!out.HARVEST) {
    let m = /\b(20\d{2})\s*[/-]\s*(?:20)?(\d{2})\b/.exec(whole);
    const monthRange = normalizeHarvestMonths(whole);
    if (monthRange !== whole && /^\d{2}\.\d{2}(-\d{2}\.\d{2})?$/.test(monthRange)) {
      out.HARVEST = monthRange;
    } else if (m) {
      out.HARVEST = `${m[1].slice(2)}/${m[2]}`;
    } else {
      m = /\b(\d{2})[/-](\d{2})\b/.exec(whole);
      if (m && +m[2] === (+m[1] + 1) % 100) {
        out.HARVEST = `${m[1]}/${m[2]}`;
      } else {
        m = /\b(20\d{2})\b/.exec(whole);
        if (m) out.HARVEST = m[1].slice(2);
      }
    }
  }

  // 7) 테이스팅 노트: "flavor notes of ..." 류의 서술형 표현에서 뒤따르는 어구를 캡처(라벨 매칭 실패 시 보조)
  if (!out.TASTING_NOTE) {
    const m =
      /(?:tasting notes?|flavou?r(?:s)?(?:\s*notes?)?|cup(?:ping)? notes?)\s*[:\-–]?\s*(?:of\s+)?([A-Za-z][A-Za-z ,&'’]{6,80})/i.exec(
        text,
      );
    if (m) out.TASTING_NOTE = m[1].replace(/\.$/, "").trim();
  }

  // 8) 원본 URL: 텍스트에 링크가 포함되어 있으면 채택
  if (!out.SOURCE_URL) {
    const m = /https?:\/\/[^\s)]+/i.exec(text);
    if (m) out.SOURCE_URL = m[0];
  }

  // 9) 원두 분류 플래그: 디카페인·인퓨즈드 키워드 감지
  if (
    !out.DECAF &&
    /\bdecaf(?:feinated)?\b|디카페인|sugarcane\s*ea\b|\bswiss\s*water\b|\bmountain\s*water\b|\bea\s*decaf\b|\bco2\s*decaf\b/i.test(
      whole,
    )
  ) {
    out.DECAF = "1";
  }
  if (
    !out.INFUSED &&
    /\bco-?ferment(?:ed|ation)?\b|코퍼멘|\binfused\b|인퓨즈|\bflavored\b|\bflavoured\b|가향/i.test(whole)
  ) {
    out.INFUSED = "1";
  }

  return out;
}

export const FIELD_LABELS_KO = {
  ROASTERY: "로스터리",
  ORIGIN: "국가(산지)",
  COFFEE_NAME: "커피 이름",
  REGION: "지역",
  DISTRICT: "세부 지역",
  PRODUCER: "생산자",
  FARM: "농장",
  LOT: "랏",
  WASHING_STATION: "워싱스테이션",
  VARIETY: "품종",
  PROCESS: "가공방식",
  PROCESS_DETAIL: "세부 프로세싱",
  ALTITUDE: "고도",
  HARVEST: "수확시기",
  ROAST_DATE: "로스팅일",
  AGTRON: "로스팅 포인트",
  TASTING_NOTE: "플레이버 노트",
  SOURCE_URL: "원본 URL",
  MEMO: "기타 정보",
  PROJECT: "프로젝트",
  BLEND_RATIO: "블렌드 구성",
  DECAF: "디카페인",
  INFUSED: "인퓨즈드",
};
