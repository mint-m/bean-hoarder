// CSV 백업·복원 — 설정 서랍의 한 칸. 가끔 쓰는 안전장치라 등록·인쇄 동선에 두지 않는다.
//
// 서랍은 바깥을 누르면 닫힌다. 결과(추가·덮어쓰기·건너뜀)와 진행 중 여부는 닫았다 열어도 남아 있어야
// 하므로 서랍(SettingsMenu)이 들고 여기로 내려준다. 진행 중에는 두 버튼을 잠가 요청이 겹치지 않게 한다.
import type { Account } from "@bnhd/session";
import { useEffect, useRef } from "react";
import { api } from "../lib/api";
import { download } from "../lib/format";
import type { WriteGate } from "../lib/restoring";
import type { StatusLine } from "../types";
import type { ConfirmOptions } from "./ConfirmSheet";

const SAVING_MSG = "원두를 저장하는 중입니다 — 저장이 끝나면 다시 복원해 주세요.";

interface Props {
  account: Account;
  status: StatusLine;
  setStatus: (s: StatusLine) => void;
  busy: boolean;
  setBusy: (b: boolean) => void;
  /** 복원으로 원두가 바뀌었다 — 랩이 들고 있는 원두(중복 확인·추천)를 다시 읽게 한다 */
  onImported: () => void;
  /** 복원 요청을 보냈다(true)·끝났다(false) — 도는 동안 랩이 열어 둔 원두의 인쇄·저장을 막는다 */
  onRestoring: (active: boolean) => void;
  /** 같은 계정의 저장과 복원을 서로 배제한다 — 저장 중이면 복원을 보내지 않는다 */
  writeGate: WriteGate;
  onSessionExpired: () => void;
  /** 이 서랍이 아직 같은 계정의 것인가 — 늦게 끝난 읽기·내려받기가 다음 계정 화면에서 묻거나 보내지 않게 */
  isAlive: () => boolean;
  /** 복원 전에 묻는 확인 시트 — 서랍(SettingsMenu)이 그린다 */
  ask: (o: ConfirmOptions) => Promise<boolean>;
}

export default function BackupSettings({
  account,
  status,
  setStatus,
  busy,
  setBusy,
  onImported,
  onRestoring,
  writeGate,
  onSessionExpired,
  isAlive,
  ask,
}: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  // busy는 다음 렌더에야 바뀐다 — 같은 틱에 두 번 눌리거나 파일 선택과 내려받기가 겹쳐도 하나만 돌게 ref로 잠근다
  const running = useRef(false);
  // 파일을 읽는 동안 "백업 복원" 버튼이 잠겨 포커스를 잃는다 — 확인 시트에서 취소하면 잠금이 풀린 뒤 그 버튼으로
  // 돌려준다. 그사이 사용자가 다른 곳으로 포커스를 옮겼다면(body가 아니면) 빼앗지 않는다.
  const restoreBtn = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (busy || !refocus.current) return;
    refocus.current = false;
    if (!document.activeElement || document.activeElement === document.body) restoreBtn.current?.focus();
  }, [busy]);

  async function locked(task: () => Promise<void>) {
    if (running.current || busy) return;
    running.current = true;
    setBusy(true);
    try {
      await task();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  async function exportCsv() {
    // CSV는 JSON이 아니라 파일이라 api() 래퍼를 쓰지 않는 유일한 인증 호출 — 실패도 401도 직접 본다
    try {
      const res = await fetch("/api/export.csv", { headers: { Authorization: `Bearer ${account.token}` } });
      if (res.status === 401) return onSessionExpired();
      if (!res.ok) return setStatus({ msg: "내보내기 실패", cls: "error" });
      const blob = await res.blob();
      if (!isAlive()) return; // 그사이 로그아웃·계정 전환 — 이전 계정의 파일을 내려받지 않는다
      download(`bean_sheet_${account.usercode}.csv`, blob);
      setStatus({ msg: "CSV 백업 저장 완료", cls: "ok" });
    } catch (_e) {
      setStatus({ msg: "내보내기 실패 — 인터넷 연결을 확인해 주세요.", cls: "error" });
    }
  }

  async function importCsvFile(file: File) {
    // 읽기도 잠근다 — 큰 파일을 읽는 동안 백업 다운로드나 다른 파일 선택이 겹치지 않게.
    // 모바일 클라우드 파일은 권한이 만료돼 읽기가 실패할 수 있다 — 조용히 끝내지 않고 알린다.
    await locked(async () => {
      let text: string;
      try {
        text = await file.text();
      } catch (_e) {
        setStatus({ msg: "파일을 읽지 못했습니다 — 기기에 내려받은 뒤 다시 골라 주세요.", cls: "error" });
        return;
      }
      // 읽는 동안 로그아웃·계정 전환이 있었다 — 다음 화면 위에 묻거나 이전 계정 토큰으로 보내지 않는다
      if (!isAlive()) return;
      // 저장 중이면 묻기 전에 알린다 — 확인 창이 떠 있는 동안에는 저장이 끝나지 않아 "확인"이 늘 거절된다
      if (writeGate.blocked("restore", account.usercode)) {
        setStatus({ msg: SAVING_MSG, cls: "error" });
        return;
      }
      const ok = await ask({
        title: "백업으로 복원할까요?",
        body: "백업 CSV의 내용으로 복원합니다. 같은 KEY가 이미 있으면 백업 내용으로 덮어씁니다.",
        confirmLabel: "복원",
        danger: true,
      });
      // 묻는 동안 로그아웃·계정 전환이 있었다 — 이전 계정 토큰으로 보내지 않고, 포커스도 돌려주지 않는다
      if (!isAlive()) return;
      if (!ok) {
        refocus.current = true;
        return;
      }
      await restore(text);
    });
  }

  async function restore(text: string) {
    const usercode = account.usercode;
    // 저장과 복원이 서버에서 겹치면 어느 쪽이 나중에 썼는지 몰라 화면을 맞출 수 없다 — 저장이 끝난 뒤에 복원한다
    if (!writeGate.tryBegin("restore", usercode)) {
      setStatus({ msg: SAVING_MSG, cls: "error" });
      return;
    }
    setStatus({ msg: "복원 중…", cls: "ok" });
    onRestoring(true);
    // 끝 알림은 onImported와 같은 틱에 보낸다 — 사이가 벌어지면 "요청 끝"과 "다시 읽기 시작" 사이에 잠금이 빈다
    try {
      const { status: http, body } = await api<{
        added: number;
        updated: number;
        skipped: { key: string; reason: string }[];
        skippedTotal: number;
      }>("/api/import", account.token, {
        method: "POST",
        headers: { "Content-Type": "text/csv;charset=utf-8" },
        body: text,
      });
      if (http === 401) return onSessionExpired();
      if (!body?.ok) {
        setStatus({ msg: body?.error || "복원 실패", cls: "error" });
        // 복원은 50개 단위로 나눠 쓰므로 실패해도 앞 묶음은 이미 덮어썼을 수 있다 — 열어 둔 원두를 다시 읽게 한다
        onImported();
        return;
      }
      let msg = `복원 완료 — 추가 ${body.added} · 덮어쓰기 ${body.updated}`;
      if (body.skippedTotal) {
        msg += ` · 건너뜀 ${body.skippedTotal}`;
        const reasons = (body.skipped || [])
          .slice(0, 3)
          .map((s) => `${s.key}: ${s.reason}`)
          .join(" / ");
        if (reasons) msg += ` (${reasons}${body.skippedTotal > 3 ? " …" : ""})`;
      }
      setStatus({ msg, cls: "ok" });
      onImported();
    } finally {
      onRestoring(false);
      writeGate.end("restore", usercode);
    }
  }

  return (
    <div className="settings-block">
      <span className="settings-label">CSV 백업</span>
      <div className="btnrow">
        <button type="button" disabled={busy} onClick={() => locked(exportCsv)}>
          백업 다운로드
        </button>
        <button ref={restoreBtn} type="button" disabled={busy} onClick={() => fileRef.current?.click()}>
          백업 복원
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        aria-label="복원할 CSV 파일"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) importCsvFile(file);
        }}
      />
      <div role="status" className={`status-line ${status.cls}`}>
        {status.msg}
      </div>
      <p className="hint">복원은 내 KEY만 반영되고, 같은 KEY는 덮어씁니다.</p>
    </div>
  );
}
