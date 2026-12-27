// 인테이크 — 등록 동선의 출발점. 붙여넣기 한 번으로 초안을 만들고 검증(ReviewStepper)으로 넘긴다.
//
// 입력 칸은 **하나**다. 링크를 넣으면 그 페이지를 대신 가져와 읽고, 페이지 내용을 그대로 붙여넣으면
// 그 텍스트를 읽는다 — 사용자 입장에서 둘 다 "원두 정보가 있는 것을 붙여넣는" 같은 행동이라
// 칸을 나눌 이유가 없다. (예전엔 링크 칸과 텍스트 칸이 따로 있었고, 텍스트 칸은 링크가 막혔을 때만
// 쓰는 우회로라 평소엔 무엇에 쓰는 물건인지 알기 어려웠다.)
//
// 사진(#1)은 같은 칸에 이미지를 붙여넣거나 "사진으로 채우기"로 고른다 — 원두 봉투 사진, 또는 상세 정보가
// 통이미지인 상품 페이지에서 원두 정보 부분을 캡처한 것. 올리기 전에 긴 변 1,536px JPEG로 줄인다(downscalePhoto).
import type { AiImage } from "@bnhd/autofill/ai";
import { useRef, useState } from "react";
import type { ApiResult } from "../lib/api";
import { downscalePhoto, PhotoError } from "../lib/format";
import type { AiQuotaScope, StatusLine } from "../types";

interface Props {
  autofillText: string;
  setAutofillText: (v: string) => void;
  status: StatusLine;
  setStatus: (s: StatusLine) => void;
  call: <T = Record<string, unknown>>(path: string, opts?: RequestInit) => Promise<ApiResult<T>>;
  recognizeText: (raw: string) => Promise<boolean>;
  /** 사진 인식 — AI만 읽을 수 있어 규칙 기반 폴백이 없다 */
  recognizeImage: (image: AiImage) => Promise<boolean>;
  sourceUrl: string;
  setSourceUrl: (v: string) => void;
  /** 같은 상품 페이지로 이미 등록된 원두의 KEY — 가져오기 전에 확인해 헛일을 막는다 */
  findByUrl: (url: string) => string | null;
  /** 검증 단계로 넘어갔는지 — true면 이 카드는 접힌 요약으로 물러난다 */
  started: boolean;
  onStart: () => void;
  /** 접힌 요약에서 다시 인테이크로 돌아간다 */
  onReopen: () => void;
  /** 저장된 원두를 고치는 중이면 그 KEY — 접힌 요약이 "가져온 결과"가 아니라 수정 중임을 말한다 */
  editingKey?: string | null;
  /** AI가 채운 항목 수 — 접힌 요약에 쓴다 */
  filledCount: number;
  /** 규칙 기반 인식이 부실했다 — 지금이 AI 키를 권할 유일하게 적절한 순간 */
  aiNudge: boolean;
  /** 서비스 키로 남은 AI 인식 횟수 — 미리 알릴 만큼 얼마 안 남은 순간에만 값이 온다 */
  aiQuotaLeft: number | null;
  /** 한도에 막혔다면 무엇이 — 내 하루 몫·내 한 달 몫·서비스 전체 하루 몫은 풀리는 때가 다르다 */
  aiQuotaOut: AiQuotaScope | null;
  /** AI 대행이 응답하지 못했다 — 한도 소진과는 다른 이유이므로 다른 문구를 쓴다 */
  aiServiceDown: boolean;
  onOpenSettings: () => void;
}

// 한도에 막힌 순간은 크게 알린다(평소에는 횟수를 앞세우지 않는다). 막다른 길은 아니므로 언제 풀리는지와
// 지금 되는 길(글은 규칙 인식, 사진은 본인 키)을 함께 말한다. 하루·한 달 경계는 한국 시간 자정이다(ai-quota.ts).
const QUOTA_OUT: Record<AiQuotaScope, { title: string; when: string }> = {
  day: { title: "오늘의 AI 샷을 다 내렸어요", when: "내일 다시 채워 둘게요." },
  month: { title: "이번 달 AI 샷을 다 내렸어요", when: "다음 달 1일에 다시 채워 둘게요." },
  service: { title: "오늘 준비한 AI 원두가 다 떨어졌어요", when: "내일 새로 볶아 둘게요." },
};

/** 한 줄짜리 http(s) 주소면 링크로 본다. 여러 줄이면 붙여넣은 본문이다. */
function asUrl(raw: string): string | null {
  const s = raw.trim();
  if (/\s/.test(s)) return null;
  return /^https?:\/\/\S+$/i.test(s) ? s : null;
}

export default function IntakeCard(p: Props) {
  const [busy, setBusy] = useState(false);
  // 상태(busy)는 다음 렌더에야 바뀐다 — 같은 틱에 두 번 불리면 둘 다 통과하므로 재진입은 ref로 막는다
  const busyRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // 읽는 동안(busy)에는 채우기·사진·직접 입력을 모두 잠근다 — 늦게 온 인식 결과가 그사이 시작한
  // 다른 인식이나 직접 입력한 값을 덮어쓰지 않게. 해제는 finally로, 예외가 새도 잠긴 채 남지 않게.
  async function locked(task: () => Promise<boolean>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    let filled = false;
    try {
      filled = await task();
    } catch (e) {
      p.setStatus({ msg: `인식 중 오류가 났습니다 — ${(e as Error).message}`, cls: "error" });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
    if (filled) p.onStart();
  }

  function runPhoto(file: Blob) {
    return locked(async () => {
      p.setStatus({ msg: "사진을 준비하는 중…", cls: "" });
      let image: AiImage;
      try {
        image = await downscalePhoto(file);
      } catch (e) {
        // PhotoError는 할 일까지 담은 완성된 문장이다. 그 밖의 예외(브라우저 내부 오류)는 원문 대신 일반 안내로.
        const msg =
          e instanceof PhotoError ? e.message : "사진을 준비하지 못했습니다 — 다른 사진으로 해 보세요.";
        p.setStatus({ msg, cls: "error" });
        return false;
      }
      return await p.recognizeImage(image);
    });
  }

  async function run() {
    if (busyRef.current) return;
    const raw = p.autofillText.trim();
    if (!raw) {
      p.setStatus({ msg: "상품 페이지 링크나 페이지 내용을 붙여넣어 주세요.", cls: "error" });
      return;
    }
    const url = asUrl(raw);

    if (url) {
      // 같은 페이지로 이미 등록했는지 **가져오기 전에** 본다 — 중복이면 페이지 fetch도 AI 호출도 헛일이다
      const dupKey = p.findByUrl(url);
      if (
        dupKey &&
        !confirm(
          `이 상품 페이지로 이미 등록한 원두가 있습니다 — ${dupKey}\n\n` +
            `다른 로스팅 배치를 새로 등록하는 경우라면 그대로 진행하세요. 계속할까요?`,
        )
      ) {
        p.setStatus({ msg: `가져오기를 멈췄습니다 — 기존 ${dupKey}를 덱에서 확인해 보세요.`, cls: "" });
        return;
      }

      await locked(async () => {
        p.setStatus({ msg: "페이지를 가져오는 중…", cls: "" });
        const { body } = await p.call<{ kind: string; text: string }>("/api/fetch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url }),
        });
        if (!body?.ok || body.kind !== "text") {
          p.setStatus({
            msg: `${body?.error || "이 사이트는 내용을 가져올 수 없습니다."} 페이지 내용을 붙여넣어 보세요.`,
            cls: "error",
          });
          return false;
        }
        p.setAutofillText(body.text); // 가져온 본문을 칸에 남겨 둔다 — 실패 시 사용자가 직접 다듬을 수 있게
        if (!p.sourceUrl.trim()) p.setSourceUrl(url);
        return await p.recognizeText(body.text);
      });
      return;
    }

    // 링크가 아니면 붙여넣은 본문 그대로 읽는다
    await locked(() => p.recognizeText(raw));
  }

  // AI 안내 — 필요한 순간에만 띄운다. 평소에 띄우면 소음이고, 여기서 안 띄우면 사용자는 AI가 있는 줄도 모른다.
  //  · 한도에 막혔을 때: 크게 — 왜 AI가 안 붙었는지와 지금 되는 길
  //  · 할당량이 바닥나 갈 때: 작게 — 곧 막힌다는 예고
  //  · 대행 장애(우리 쪽 사정) > 키 권유(규칙 기반이 부실했음) 순. 앞은 "왜 AI가 안 붙었는지"의 답이라 먼저 말한다.
  const msg =
    p.aiQuotaLeft !== null
      ? `무료 AI 인식이 ${p.aiQuotaLeft}번 남았어요.`
      : p.aiServiceDown
        ? "AI 인식이 지금 응답하지 않아 간단한 규칙으로 채웠습니다."
        : p.aiNudge
          ? "본인 Gemini API 키(무료 발급)를 넣으면 훨씬 많이 채워집니다."
          : null;
  const keyButton = (
    <button type="button" onClick={p.onOpenSettings}>
      내 Gemini API 키 넣기 →
    </button>
  );
  const nudge = p.aiQuotaOut ? (
    <div className="ai-out" role="alert">
      <strong className="ai-out-title">{QUOTA_OUT[p.aiQuotaOut].title}</strong>
      <p>
        {QUOTA_OUT[p.aiQuotaOut].when} 그때까지 글은 핸드드립(규칙 인식)으로 채우고, 사진은 본인 키가 있어야
        읽어요.
      </p>
      {keyButton}
    </div>
  ) : msg ? (
    <p className="ai-nudge">
      <span className="ai-nudge-msg">{msg}</span>
      {keyButton}
    </p>
  ) : null;

  // ── 검증 단계로 넘어간 뒤: 접힌 한 줄로 물러난다 ──
  // "다시 가져오기"는 붙여넣어 가져온 결과가 있을 때만 뜻이 있다 — 수정 중이거나 직접 입력 중이면
  // 가져온 것이 없다(#193). 처음부터 새로 쓰는 길은 아래 "처음부터"가 맡는다.
  if (p.started) {
    const imported = !p.editingKey && p.filledCount > 0;
    return (
      <>
        <div className="intake-done">
          <span className="intake-done-msg">
            {p.editingKey
              ? `${p.editingKey} 수정 중 — 고친 뒤 수정 저장을 누르세요`
              : imported
                ? `${p.filledCount}개 항목을 채웠습니다 — 아래에서 순서대로 확인하세요`
                : "직접 입력 중 — 아래에서 순서대로 채워 주세요"}
          </span>
          {imported && (
            <button type="button" onClick={p.onReopen} className="intake-reopen">
              다시 가져오기
            </button>
          )}
        </div>
        {nudge}
      </>
    );
  }

  return (
    <div className="card intake">
      <h1 className="intake-title">원두 등록</h1>
      <p className="intake-lede">
        붙여넣거나 사진을 올리면 채워 드립니다. 그다음은 순서대로 확인만 하면 됩니다.
      </p>

      <textarea
        className="intake-input"
        placeholder={"원두 [링크] · [정보/노트] · [사진] 붙여넣기"}
        value={p.autofillText}
        onChange={(e) => p.setAutofillText(e.target.value)}
        onPaste={(e) => {
          // 캡처·이미지 파일을 붙여넣으면 사진 인식으로 보낸다. 이미지는 브라우저에 따라 items에만
          // 오기도 해서(일부 WebKit) items를 먼저 보고 files로 내려간다.
          // 글자와 이미지가 함께 오면(웹 페이지 복사) 글자를 붙여넣는 기본 동작을 따른다 — 다만
          // Finder 파일 복사처럼 글자가 그 파일 이름뿐이면 이미지로 본다.
          const cd = e.clipboardData;
          const img =
            [...cd.items].find((it) => it.kind === "file" && it.type.startsWith("image/"))?.getAsFile() ??
            [...cd.files].find((f) => f.type.startsWith("image/"));
          if (!img) return;
          const text = cd.getData("text").trim();
          // Finder가 주는 한글 이름은 NFD일 수 있다 — 양쪽을 NFC로 맞춰 비교한다
          if (text && text.normalize("NFC") !== img.name.normalize("NFC")) return;
          e.preventDefault();
          runPhoto(img);
        }}
        onKeyDown={(e) => {
          // 링크 한 줄만 넣는 흔한 경우를 위해 Enter로 바로 실행 (줄바꿈이 필요하면 Shift+Enter)
          if (e.key === "Enter" && !e.shiftKey && asUrl(p.autofillText)) {
            e.preventDefault();
            run();
          }
        }}
      />

      <div className="intake-act">
        <button type="button" className="primary" onClick={run} disabled={busy}>
          {busy ? "읽는 중…" : "채우기"}
        </button>
        <button type="button" onClick={() => fileRef.current?.click()} disabled={busy}>
          사진으로 채우기
        </button>
        {/* accept="image/*"면 폰에서 카메라 촬영과 앨범 선택이 함께 뜬다 */}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = ""; // 같은 파일을 다시 골라도 change가 나게
            if (f) runPhoto(f);
          }}
        />
        <button type="button" className="intake-manual" onClick={p.onStart} disabled={busy}>
          직접 입력으로 시작하기 →
        </button>
      </div>
      <div role="status" className={`status-line intake-status ${p.status.cls}`}>
        {p.status.msg}
      </div>
      {nudge}
    </div>
  );
}
