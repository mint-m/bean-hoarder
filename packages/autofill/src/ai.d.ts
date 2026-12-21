// ai.js의 타입 선언 — 브라우저(랩)와 서버(api)가 같은 모듈을 쓰므로 선언도 패키지 안에 둔다
// (각 앱이 따로 손으로 선언하면 갈라진다).
export declare const AI_MODELS: string[];
export declare function shouldTryNextModel(status: number): boolean;
export declare const AI_ENDPOINT: string;
export declare const AI_MAX_CHARS: number;
export declare const AI_MAX_OUTPUT_TOKENS: number;
export declare const AI_VALUE_MAX: number;
export declare const AI_FIELD_KEYS: string[];
export declare const AI_RESPONSE_SCHEMA: {
  type: "object";
  properties: Record<string, { type: "string" }>;
  propertyOrdering: string[];
};
export declare const AI_IMAGE_MIME: string[];
export declare const AI_IMAGE_MAX_BYTES: number;
export declare const PHOTO_INTRO: string;
export declare const PAGE_START: string;
export declare const PAGE_END: string;
export declare const AI_EXAMPLE_INPUT: string;
export declare const AI_EXAMPLE_OUTPUT: Record<string, string>;
export declare const AI_PROMPT: string;
/** 사진 한 장 — data는 base64(접두어 `data:…;base64,` 없이) */
export interface AiImage {
  mimeType: string;
  data: string;
}
/** 인식 입력 — 페이지 텍스트 또는 사진 */
export type AiInput = string | { image: AiImage };
export type AiPart = { text: string } | { inlineData: AiImage };
export declare function aiRequestBody(input: AiInput): {
  systemInstruction: { parts: { text: string }[] };
  contents: { role: "user"; parts: AiPart[] }[];
  generationConfig: {
    responseMimeType: string;
    responseSchema: typeof AI_RESPONSE_SCHEMA;
    temperature: number;
    maxOutputTokens: number;
  };
};
export declare function parseAiResponse(body: unknown): Record<string, string>;
