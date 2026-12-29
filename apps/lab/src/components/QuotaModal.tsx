// AI 인식 한도 안내 모달 — 막혔을 때와 얼마 안 남았을 때만 화면 위에 뜬다. 입력 화면 안에 끼워 넣으면 채운 칸이
// 아래로 밀려 흐름이 끊기므로 겹쳐 띄우고, 읽기 전에 사라지지 않게 X(또는 Esc)로만 닫는다.
import { useEffect, useRef } from "react";
import type { AiQuotaNotice, AiQuotaScope } from "../types";

// 막다른 길은 아니므로 언제 풀리는지를 함께 말한다. 하루·한 달 경계는 한국 시간 자정이다(ai-quota.ts).
const OUT: Record<AiQuotaScope, { title: string; when: string }> = {
  day: { title: "오늘의 AI 샷을 다 내렸어요", when: "내일 다시 채워 둘게요." },
  month: { title: "이번 달 AI 샷을 다 내렸어요", when: "다음 달 1일에 다시 채워 둘게요." },
  service: { title: "오늘 준비한 AI 원두가 다 떨어졌어요", when: "내일 새로 볶아 둘게요." },
};

export default function QuotaModal(p: { notice: AiQuotaNotice; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  // showModal이라야 뒤 화면이 잠기고 Esc·초점 가두기를 브라우저가 맡는다
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);

  const { notice } = p;
  const title = "out" in notice ? OUT[notice.out].title : `무료 AI 인식이 ${notice.left}번 남았어요`;
  return (
    <dialog
      ref={ref}
      className={`quota-modal${"out" in notice ? " out" : ""}`}
      aria-labelledby="quota-modal-title"
      onClose={p.onClose}
    >
      <button type="button" className="quota-modal-x" aria-label="닫기" onClick={p.onClose}>
        ✕
      </button>
      <strong id="quota-modal-title" className="quota-modal-title">
        {title}
      </strong>
      <p>
        {"out" in notice
          ? `${OUT[notice.out].when} 그때까지 글은 핸드드립(규칙 인식)으로 채워 드리고, 사진은 잠시 쉬어요.`
          : "다 쓰면 다시 채워질 때까지 글은 핸드드립(규칙 인식)으로 채워 드리고, 사진은 잠시 쉬어요."}
      </p>
    </dialog>
  );
}
