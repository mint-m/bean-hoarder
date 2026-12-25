// 라벨 디자인 카드 — 표시 정보(부제목/스펙) 및 실험·개발자 기능(라벨 유형 · 색상 · 글자 크기 · 로고).
import { LABEL_STYLES, type LabelDesign, type LabelStyle, SPEC_POOL, SUB_POOL } from "@bnhd/label";
import type { ApiResult } from "../lib/api";
import { addSubField, insertByPriority } from "../lib/design";
import { downscaleLogo } from "../lib/format";
import type { FormKey, FormState, StatusLine } from "../types";
import type { LogoState } from "../Workspace";
import { useConfirm } from "./ConfirmSheet";

interface Props {
  design: LabelDesign;
  setDesign: (updater: (d: LabelDesign) => LabelDesign) => void;
  /** 실험·개발자 기능 활성화 시에만 인쇄 색상·글자 크기 조정·로고 옵션을 노출한다 */
  devMode?: boolean;
  form: FormState;
  /** 켜져 있지만 자리가 모자라 지금 라벨에서 빠진 스펙 — 꺼진 것으로 보여 준다(숨김을 사용자가 알 수 있게) */
  droppedSpecs: string[];
  logo: LogoState;
  setLogo: (l: LogoState) => void;
  logosMap: Record<string, string>;
  setLogosMap: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  logoStatus: StatusLine;
  setLogoStatus: (s: StatusLine) => void;
  saveLogoForRoastery: (dataUrl: string) => Promise<void>;
  call: <T = Record<string, unknown>>(path: string, opts?: RequestInit) => Promise<ApiResult<T>>;
  logoMaxLen: number;
}

export default function DesignCard(p: Props) {
  const { design, setDesign } = p;
  const roasteryUpper = p.form.ROASTERY.trim().toUpperCase();
  const { ask, sheet } = useConfirm();

  const hasVal = (key: string) => !!(p.form[key as FormKey] || "").trim();

  // 스펙 토글: 선택된 항목(우선순위 순) 먼저, 미선택 항목 뒤에
  const specOrder = [
    ...design.specFields,
    ...SPEC_POOL.map(([k]) => k).filter((k) => !design.specFields.includes(k)),
  ];

  function moveSpecPriority(key: string, dir: -1 | 1) {
    setDesign((d) => {
      const arr = [...d.specFields];
      const i = arr.indexOf(key);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= arr.length) return d;
      [arr[i], arr[j]] = [arr[j] as string, arr[i] as string];
      return { ...d, specFields: arr };
    });
  }

  // ── 로고 저장/삭제 (서버 저장은 Workspace.saveLogoForRoastery — 로스터리 blur 자동 저장과 공유) ──
  async function setManualLogo(rawDataUrl: string) {
    let dataUrl: string;
    try {
      dataUrl = await downscaleLogo(rawDataUrl);
    } catch (_e) {
      p.setLogoStatus({ msg: "로고 이미지를 읽지 못했습니다.", cls: "error" });
      return;
    }
    if (dataUrl.length > p.logoMaxLen) {
      p.setLogoStatus({ msg: "로고 이미지가 너무 큽니다 (100KB 제한).", cls: "error" });
      return;
    }
    p.setLogo({ dataUrl, source: "manual" });
    setDesign((d) => ({ ...d, showLogo: true }));
    await p.saveLogoForRoastery(dataUrl);
  }

  async function loadLogoFromUrl(url: string) {
    if (!url) {
      p.setLogoStatus({ msg: "로고 이미지 URL을 입력하세요.", cls: "error" });
      return;
    }
    p.setLogoStatus({ msg: "이미지를 가져오는 중…", cls: "loading" });
    const { body } = await p.call<{ kind: string; dataUrl: string }>("/api/fetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    if (body?.ok && body.kind === "image") {
      await setManualLogo(body.dataUrl);
    } else if (body?.ok) {
      p.setLogoStatus({
        msg: "이 URL은 이미지가 아닙니다 — 이미지 파일(.png/.jpg/.svg 등) 주소인지 확인하세요.",
        cls: "error",
      });
    } else {
      p.setLogoStatus({ msg: body?.error || "이미지를 가져오지 못했습니다.", cls: "error" });
    }
  }

  async function deleteSavedLogo() {
    if (!roasteryUpper) {
      p.setLogoStatus({ msg: "삭제할 로스터리 이름을 먼저 입력하세요.", cls: "error" });
      return;
    }
    if (!p.logosMap[roasteryUpper]) {
      p.setLogoStatus({ msg: `${roasteryUpper}에 저장된 로고가 없습니다.`, cls: "error" });
      return;
    }
    const ok = await ask({
      title: "저장된 로고를 삭제할까요?",
      body: `${roasteryUpper}에 저장된 로고를 지웁니다. 되돌릴 수 없습니다.`,
      confirmLabel: "삭제",
      danger: true,
    });
    if (!ok) return;
    const { body } = await p.call("/api/logos", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roastery: roasteryUpper }),
    });
    if (body?.ok) {
      p.setLogosMap((m) => {
        const next = { ...m };
        delete next[roasteryUpper];
        return next;
      });
      if (p.logo.source === "server") p.setLogo({ dataUrl: null, source: null });
      p.setLogoStatus({ msg: `${roasteryUpper} 저장 로고 삭제됨`, cls: "ok" });
    } else {
      p.setLogoStatus({ msg: body?.error || "로고 삭제 실패", cls: "error" });
    }
  }

  // 로고 상태 배지 (구 renderLogoUi)
  let logoStateText: string;
  let logoStateCls: string;
  if (p.logo.dataUrl) {
    if (p.logo.source === "server") {
      logoStateText = `저장된 로고 적용됨${roasteryUpper ? ` — ${roasteryUpper}` : ""}`;
      logoStateCls = "saved";
    } else {
      logoStateText = roasteryUpper
        ? `새 로고 (${roasteryUpper}에 저장됨)`
        : "새 로고 — 로스터리 이름 입력 시 저장";
      logoStateCls = "unsaved";
    }
  } else {
    logoStateText =
      roasteryUpper && p.logosMap[roasteryUpper]
        ? `${roasteryUpper}에 저장된 로고 있음 — 표시하려면 로고 표시 체크`
        : "로고 없음";
    logoStateCls = "none";
  }

  // 인쇄 화면의 "라벨 도안 바꾸기"(접힘) 안에 놓인다 — 매번 만지는 게 아니라 "결과물을 조정할 때"만 편다.
  // 인쇄 색상·글자 크기 조정·로고는 실험·개발자 기능이 켜졌을 때만 노출한다.
  return (
    <>
      <p className="hint opt-label">부제목 줄 — 값이 있는 항목만 고를 수 있습니다</p>
      <div className="toggles">
        {SUB_POOL.map(([key, label]) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={hasVal(key) && design.subFields.includes(key)}
              disabled={!hasVal(key)}
              onChange={(e) => {
                setDesign((d) => {
                  if (e.target.checked) {
                    const subFields = addSubField(d.subFields, key, hasVal);
                    return subFields === d.subFields ? d : { ...d, subFields };
                  }
                  return { ...d, subFields: d.subFields.filter((k) => k !== key) };
                });
              }}
            />{" "}
            {label}
          </label>
        ))}
      </div>

      <p className="hint opt-label">
        스펙 — ↑↓로 우선순위 변경, 자리가 부족하면 낮은 순위부터 꺼집니다. 날짜와 용량은 맨 아래 칸에 크게
        찍힙니다.
      </p>
      <div className="toggles spec-list">
        {specOrder.map((key) => {
          const pool = SPEC_POOL.find(([k]) => k === key);
          if (!pool) return null;
          const label = pool[2];
          const dropped = p.droppedSpecs.includes(key);
          const checked = hasVal(key) && design.specFields.includes(key) && !dropped;
          const idx = design.specFields.indexOf(key);
          // 지금 라벨에 실제로 찍히는 항목 중 가장 낮은 순위 — 값 없는 항목은 세지 않는다
          const lastShown = design.specFields.filter((k) => hasVal(k) && !p.droppedSpecs.includes(k)).at(-1);
          return (
            <div className="spec-row" key={key}>
              <label>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!hasVal(key)}
                  onChange={(e) => {
                    setDesign((d) => {
                      if (!e.target.checked)
                        return { ...d, specFields: d.specFields.filter((k) => k !== key) };
                      if (!dropped) return { ...d, specFields: insertByPriority(d.specFields, key) };
                      // 자리 부족으로 빠진 항목을 켜면 지금 보이는 것 중 가장 낮은 순위 자리로 올린다 —
                      // 그 항목이 대신 빠진다.
                      const rest = d.specFields.filter((k) => k !== key);
                      const at = lastShown ? rest.indexOf(lastShown) : 0;
                      rest.splice(Math.max(at, 0), 0, key);
                      return { ...d, specFields: rest };
                    });
                  }}
                />{" "}
                {label}
                {dropped && <span className="hint"> · 자리 부족으로 꺼짐</span>}
              </label>
              <span className={`reorder-btns${checked ? "" : " hidden"}`}>
                <button
                  type="button"
                  aria-label="우선순위 올리기"
                  disabled={idx <= 0}
                  onClick={() => moveSpecPriority(key, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label="우선순위 내리기"
                  disabled={idx < 0 || idx >= design.specFields.length - 1}
                  onClick={() => moveSpecPriority(key, 1)}
                >
                  ↓
                </button>
              </span>
            </div>
          );
        })}
      </div>

      {p.devMode && (
        <details className="adv">
          <summary>실험 · 개발자 기능 — 라벨 유형 · 색상 · 글자 크기 · 로고</summary>

          <p className="hint" style={{ margin: "10px 0" }}>
            라벨 유형
          </p>
          <div className="toggles" style={{ marginBottom: 14 }}>
            {(Object.entries(LABEL_STYLES) as [LabelStyle, { label: string }][]).map(([key, S]) => (
              <label key={key}>
                <input
                  type="radio"
                  name="lbl-style"
                  value={key}
                  checked={design.style === key}
                  onChange={() => setDesign((d) => ({ ...d, style: key }))}
                />{" "}
                {S.label}
              </label>
            ))}
          </div>

          <p className="hint" style={{ margin: "10px 0" }}>
            인쇄 색상
          </p>
          <div className="toggles" style={{ marginBottom: 14 }}>
            {(
              [
                ["mono", "흑백 (기본)"],
                ["color", "컬러 (레드+블랙)"],
              ] as ["color" | "mono", string][]
            ).map(([v, label]) => (
              <label key={v}>
                <input
                  type="radio"
                  name="color-mode"
                  value={v}
                  checked={design.colorMode === v}
                  onChange={() => setDesign((d) => ({ ...d, colorMode: v }))}
                />{" "}
                {label}
              </label>
            ))}
          </div>

          <SliderField
            label="헤드라인 크기"
            value={design.headlineSize}
            display={`${design.headlineSize.toFixed(1)}mm`}
            size={design.size}
            kind="headline"
            onChange={(v) => setDesign((d) => ({ ...d, headlineSize: v }))}
          />
          <SliderField
            label="날짜·용량 크기"
            value={design.specValueSize}
            display={`${design.specValueSize.toFixed(2)}mm`}
            size={design.size}
            kind="specVal"
            onChange={(v) => setDesign((d) => ({ ...d, specValueSize: v }))}
          />

          <div className="field" style={{ margin: "12px 0 0" }}>
            <label style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--ink)" }}>
              <input
                type="checkbox"
                checked={design.showLogo}
                onChange={(e) => setDesign((d) => ({ ...d, showLogo: e.target.checked }))}
              />{" "}
              로고 표시 ({design.style === "basic" ? "라벨 우상단" : "라벨 우하단"})
            </label>
            <p className="hint" style={{ margin: "4px 0 8px" }}>
              로스터리 이름과 함께 저장되어, 다음부터 이름만 넣으면 자동 적용됩니다.
            </p>
            <div className="logo-row">
              <div className="logo-thumb">
                {p.logo.dataUrl ? (
                  <img src={p.logo.dataUrl} alt="로고 미리보기" />
                ) : (
                  <span className="logo-thumb-empty">
                    로고
                    <br />
                    없음
                  </span>
                )}
              </div>
              <div className="logo-controls">
                <div className={`logo-state ${logoStateCls}`}>{logoStateText}</div>
                <input
                  type="file"
                  accept="image/png,image/svg+xml,image/jpeg,image/webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    const reader = new FileReader();
                    reader.onload = () => setManualLogo(reader.result as string);
                    reader.readAsDataURL(file);
                  }}
                />
                <LogoUrlLoader onLoad={loadLogoFromUrl} />
                <div
                  role="status"
                  className={`status-line logo-status ${p.logoStatus.cls}`}
                  style={{ marginTop: 6 }}
                >
                  {p.logoStatus.msg}
                </div>
              </div>
            </div>
            <div className="btnrow" style={{ marginTop: 8 }}>
              <button
                type="button"
                onClick={() => {
                  p.setLogo({ dataUrl: null, source: null });
                  p.setLogoStatus({ msg: "현재 로고를 지웠습니다 (저장된 로고는 그대로).", cls: "" });
                }}
              >
                현재 로고 지우기
              </button>
              <button type="button" className="danger" onClick={deleteSavedLogo}>
                저장된 로고 삭제
              </button>
            </div>
          </div>
        </details>
      )}
      {sheet}
    </>
  );
}

import { SIZE_SPECS } from "@bnhd/label";
import { useState } from "react";

function SliderField({
  label,
  value,
  display,
  size,
  kind,
  onChange,
}: {
  label: string;
  value: number;
  display: string;
  size: string;
  kind: "headline" | "specVal";
  onChange: (v: number) => void;
}) {
  const S = SIZE_SPECS[size];
  const range = S ? S[kind] : { min: 1, max: 4 };
  return (
    <div className="slider-field">
      <label>
        <span>{label}</span>
        <span>{display}</span>
      </label>
      <input
        type="range"
        min={range.min}
        max={range.max}
        step={kind === "headline" ? 0.1 : 0.05}
        value={value}
        onChange={(e) => onChange(Number.parseFloat(e.target.value))}
      />
    </div>
  );
}

function LogoUrlLoader({ onLoad }: { onLoad: (url: string) => Promise<void> }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
      <input
        type="url"
        placeholder="이미지 URL — https://.../logo.png"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      <button
        type="button"
        style={{ whiteSpace: "nowrap", flexShrink: 0 }}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onLoad(url.trim());
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "불러오는 중…" : "불러오기"}
      </button>
    </div>
  );
}
