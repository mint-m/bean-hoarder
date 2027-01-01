// 연속 인쇄 목록(#202) — 덱에서 여러 장 골라 왔을 때만 인쇄 화면 위에 뜬다. 눌러서 그 원두로 바로 바꾼다.

export interface QueueItem {
  key: string;
  /** 헤드라인 — 없으면 KEY */
  title: string;
  printed: boolean;
}

interface Props {
  items: QueueItem[];
  current: string;
  disabled: boolean;
  onPick: (key: string) => void;
}

export default function PrintQueue({ items, current, disabled, onPick }: Props) {
  const at = items.findIndex((q) => q.key === current);
  const printed = items.filter((q) => q.printed).length;
  return (
    <nav aria-label="연속 인쇄">
      <p className="hint">
        {items.length}개 중 {at + 1}번째{printed > 0 && ` · ${printed}개 인쇄함`}
      </p>
      <ol className="print-queue">
        {items.map((q) => (
          <li key={q.key}>
            <button
              type="button"
              aria-current={q.key === current}
              disabled={disabled}
              title={q.key}
              onClick={() => q.key !== current && onPick(q.key)}
            >
              {q.printed && (
                <>
                  <span aria-hidden="true">✓ </span>
                  <span className="sr-only">인쇄함 </span>
                </>
              )}
              {q.title}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
