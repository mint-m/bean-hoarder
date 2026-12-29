// 쓰던 원두 폼의 임시 보관 — 세션 만료·관리 화면 이동처럼 랩이 등록 화면을 내리는 순간 저장하지 않은 입력을
// 잃지 않게 한다(#193). 같은 탭(sessionStorage)·같은 유저코드에만 되돌린다 — 탭을 닫으면 사라지고, 같은
// 기기에서 다른 계정으로 로그인해도 남의 초안이 뜨지 않는다. 원두 정보뿐이라 PIN·토큰은 담지 않는다.
import { emptyForm, type FormState } from "../types";

const DRAFT_KEY = "bh_lab_draft";

export interface Draft {
  usercode: string;
  /** 수정 중이던 원두의 KEY — 새 원두를 쓰던 중이면 null */
  key: string | null;
  form: FormState;
  /** 로스팅일이 아직 기본값(추정)이었는지 — 날짜만 보고는 고른 값인지 알 수 없어 함께 보관한다 */
  roastEstimated: boolean;
}

export function saveDraft(draft: Draft): void {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    /* 저장소가 막힌 브라우저 — 보관은 최선 노력이다 */
  }
}

/**
 * 이 계정의 초안을 읽는다(지우지 않는다 — 렌더 중에 불려도 안전하게). 다른 계정의 것이거나 깨졌으면 null.
 * 폼 칸은 지금 FormState에 있는 문자열 칸만 받는다 — 판이 바뀐 뒤 남은 옛 초안이 모르는 칸을 들이지 않게.
 */
export function peekDraft(usercode: string): Draft | null {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(DRAFT_KEY);
  } catch {
    return null;
  }
  if (!raw || !usercode) return null;
  try {
    const d = JSON.parse(raw) as {
      usercode?: unknown;
      key?: unknown;
      form?: Record<string, unknown>;
      roastEstimated?: unknown;
    };
    if (d.usercode !== usercode || !d.form || typeof d.form !== "object" || Array.isArray(d.form))
      return null;
    const form = emptyForm();
    for (const k of Object.keys(form) as (keyof FormState)[]) {
      const v = d.form[k];
      if (typeof v === "string") form[k] = v;
    }
    return {
      usercode,
      key: typeof d.key === "string" && d.key ? d.key : null,
      form,
      // 이 칸이 없던 옛 초안은 추정으로 본다 — 확인을 한 번 더 권하는 쪽이 안전하다
      roastEstimated: d.roastEstimated !== false,
    };
  } catch {
    return null;
  }
}

export function clearDraft(): void {
  try {
    sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    /* 무시 */
  }
}
