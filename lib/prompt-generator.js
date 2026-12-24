// Generates copy-paste-ready Gemini / LLM research prompts for missing or low-confidence booths,
// and parses Gemini JSON responses back into booth records.
import { compareBoothsBySpace } from './scoring.js';

export function selectPromptTargets(booths, options = {}) {
  const onlyUnresolved = options.onlyUnresolved !== false;
  const list = [...(booths || [])].filter((b) => {
    if (!onlyUnresolved) return true;
    return b.needsPrompt || b.status === 'missing' || b.status === 'candidate' || b.status === 'error' || b.status === 'pending';
  });
  return list.sort(compareBoothsBySpace);
}

export function generateGeminiPrompts(booths, settings = {}) {
  const opts = settings.prompt || {};
  const language = opts.language || 'ko';
  const batchSize = Math.max(1, Math.min(40, Number(opts.batchSize) || 10));
  const includeJsonSchema = opts.includeJsonSchema !== false;
  const eventCode = (settings.eventCode || '').trim() || '코미케';
  const targets = selectPromptTargets(booths, { onlyUnresolved: opts.onlyUnresolved !== false });

  if (targets.length === 0) {
    return [];
  }

  const prompts = [];
  for (let i = 0; i < targets.length; i += batchSize) {
    const chunk = targets.slice(i, i + batchSize);
    const batchIdx = Math.floor(i / batchSize) + 1;
    const totalBatches = Math.ceil(targets.length / batchSize);
    const text = buildPromptText(chunk, {
      language,
      eventCode,
      includeJsonSchema,
      batchIdx,
      totalBatches
    });
    prompts.push({
      batchIdx,
      totalBatches,
      booths: chunk,
      text
    });
  }
  return prompts;
}

function summarizeAttempts(booth) {
  const a = booth.attempts || {};
  const parts = [];
  if (a.circleMs) parts.push(`circle.ms:${a.circleMs.detail || a.circleMs.status}`);
  if (a.pixiv) parts.push(`pixiv:${a.pixiv.detail || a.pixiv.status}`);
  if (a.x) parts.push(`X:${a.x.detail || a.x.status}`);
  if (parts.length === 0) return '자동 탐색 미실행 또는 정보 부족';
  return parts.join(' / ');
}

function buildBoothBlock(b, idx, lang) {
  const lines = [];
  lines.push(`${idx}. [ID:${b.id}] ${b.day || '미분류'} | ${b.space || '위치미상'} | ${b.circleName}${b.authorName ? ` (${b.authorName})` : ''}`);
  const links = [];
  if (b.circleUrl) links.push(`circle.ms: ${b.circleUrl}`);
  for (const u of b.links?.x || []) links.push(`X: ${u}`);
  for (const u of b.links?.pixiv || []) links.push(`pixiv: ${u}`);
  for (const u of (b.links?.other || []).slice(0, 3)) links.push(`기타: ${u}`);
  if (links.length > 0) {
    lines.push(`   - 링크: ${links.join(' , ')}`);
  }
  const triedLabel = lang === 'ja' ? '探索済み状況' : lang === 'en' ? 'Checked' : '기존 탐색 결과';
  lines.push(`   - ${triedLabel}: ${summarizeAttempts(b)}`);
  return lines.join('\n');
}

function buildPromptText(chunk, { language, eventCode, includeJsonSchema, batchIdx, totalBatches }) {
  const listText = chunk.map((b, i) => buildBoothBlock(b, i + 1, language)).join('\n\n');

  if (language === 'ja') {
    return [
      `以下の${eventCode}参加サークル（${batchIdx}/${totalBatches}）について、公開されている「お品書き（頒布物・価格情報）」をWeb検索で調べてください。`,
      '',
      '【厳守ルール】',
      '- 推測や創作はせず、実際に確認できた情報のみ記載してください。',
      '- まだお品書きが未公開・確認不可の場合は必ず「未公開」または「確認不可」と明記してください。',
      '- 情報が見つかった場合は、必ず出典URL（XのポストURL、pixiv、Booth、公式サイト等）を添えてください。',
      '- 直接確認できるお品書き画像URLがあれば併記してください。',
      '',
      '【調査対象サークル】',
      listText,
      '',
      '【出力形式】',
      '1. まず人間が読みやすいサマリー表（サークル名 / スペース / 主な頒布物と価格(円) / 購入制限・備考 / 出典URL）',
      includeJsonSchema
        ? `2. 続けて、拡張機能に取り込めるよう以下のJSONコードブロックを出力してください：\n\`\`\`json\n[\n  {\n    "id": "上記のIDをそのまま記載",\n    "status": "found | unpublished | unknown",\n    "items": [\n      { "name": "商品名", "price": 1000, "type": "新刊|既刊|グッズ|セット", "note": "備考" }\n    ],\n    "sourceUrl": "確認した投稿URL",\n    "imageUrls": ["直接確認した画像URL(任意)"],\n    "summary": "補足メモ(会場限定・年齢制限・お取り置き等)"\n  }\n]\n\`\`\``
        : ''
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (language === 'en') {
    return [
      `Please research the publicly available booth menu / price list ("お品書き" / shinagaki) for the following ${eventCode} circles (Batch ${batchIdx}/${totalBatches}) using web search.`,
      '',
      'Rules:',
      '- Do NOT guess or fabricate prices/items. Report only verified information.',
      '- If an item list is not yet published or cannot be verified, state "unpublished" or "unknown".',
      '- Include the exact source URL (X post, pixiv artwork, Booth, Melonbooks, official site) for every booth you find info for.',
      '- Include direct image URLs if publicly verified.',
      '',
      'Target Booths:',
      listText,
      '',
      'Output Format:',
      '1. A concise readable summary per booth (items, prices in JPY, new/back-issue/goods/set, purchase limits, source URL).',
      includeJsonSchema
        ? `2. Followed by a JSON code block compatible with the extension importer:\n\`\`\`json\n[\n  {\n    "id": "exact ID from above",\n    "status": "found | unpublished | unknown",\n    "items": [\n      { "name": "Item name", "price": 1000, "type": "신간|구간|굿즈|세트", "note": "optional note" }\n    ],\n    "sourceUrl": "verified URL",\n    "imageUrls": ["optional direct image URL"],\n    "summary": "extra notes (limits, R18, venue-only, etc.)"\n  }\n]\n\`\`\``
        : ''
    ]
      .filter(Boolean)
      .join('\n');
  }

  // Default: Korean (with Japanese search terms hint for better web recall)
  return [
    `아래는 ${eventCode}에서 좋아요를 눌러둔 부스 중 자동 수집이 어려웠거나 확인이 필요한 부스 목록입니다. (${batchIdx}/${totalBatches})`,
    `각 부스의 최신 공개 **인포 / 시나가키 (お品書き・品書き・頒布物・新刊情報)** 를 웹 검색(일본어 키워드 포함: お品書き, ${eventCode}, 스페이스 번호, 서클명)으로 찾아 정리해 주세요.`,
    '',
    '### 작성 규칙',
    '- **추측·창작 금지**: 실제 웹에서 확인된 품목과 가격(엔)만 적어주세요.',
    '- 인포가 아직 올라오지 않았거나 확인이 안 되면 억지로 채우지 말고 **"미공개"** 또는 **"확인 불가"** 로 표시해주세요.',
    '- 각 부스마다 **확인한 출처 URL** (X 게시물, pixiv 작품, Booth, 멜론북스, 공식 사이트 등)을 반드시 포함해주세요.',
    '- 공개된 시나가키 이미지 URL이 직접 확인되면 함께 적어주세요.',
    '',
    '### 탐색 대상 부스',
    listText,
    '',
    '### 출력 형식',
    '1. 먼저 한눈에 보기 좋게 부스별로 정리해 주세요. (부스 위치 / 서클명 / 품목명 / 가격(¥) / 신간·구간·굿즈·세트 구분 / 구매 제한·특이사항 / 출처 URL)',
    includeJsonSchema
      ? [
          '2. 마지막에 확장 프로그램으로 바로 가져올 수 있도록 아래 형식의 **JSON 코드 블록**도 함께 출력해 주세요.',
          '```json',
          '[',
          '  {',
          '    "id": "위 목록의 [ID:...] 값 그대로",',
          '    "status": "found | unpublished | unknown",',
          '    "items": [',
          '      { "name": "품목명", "price": 1000, "type": "신간|구간|굿즈|세트", "note": "특전/제한 등" }',
          '    ],',
          '    "sourceUrl": "확인한 원본 게시물 URL",',
          '    "imageUrls": ["직접 확인된 이미지 URL (없으면 빈 배열)"],',
          '    "summary": "한줄 요약 / 연령제한 / 미공개 사유 등"',
          '  }',
          ']',
          '```'
        ].join('\n')
      : ''
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Parse a JSON block returned by Gemini into an array of normalized booth patch objects.
 */
export function parseGeminiJsonResponse(rawText) {
  const s = String(rawText || '').trim();
  if (!s) throw new Error('붙여넣은 내용이 비어 있습니다.');

  let jsonStr = s;
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    jsonStr = fenced[1].trim();
  } else {
    const start = s.indexOf('[');
    const end = s.lastIndexOf(']');
    if (start >= 0 && end > start) {
      jsonStr = s.slice(start, end + 1);
    }
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (err) {
    throw new Error(`JSON 파싱 실패: ${err.message}`);
  }

  if (!Array.isArray(parsed)) {
    throw new Error('JSON 최상위 구조가 배열([...])이어야 합니다.');
  }

  return parsed
    .filter((row) => row && row.id !== undefined && row.id !== null)
    .map((row) => ({
      id: String(row.id).trim(),
      status: String(row.status || 'unknown').toLowerCase(),
      items: Array.isArray(row.items)
        ? row.items
            .filter((it) => it && it.name)
            .map((it) => ({
              name: String(it.name).trim(),
              price: Number(String(it.price || 0).replace(/[^0-9]/g, '')) || 0,
              type: String(it.type || '').trim(),
              note: String(it.note || '').trim()
            }))
        : [],
      sourceUrl: String(row.sourceUrl || '').trim(),
      imageUrls: Array.isArray(row.imageUrls)
        ? row.imageUrls.map((u) => String(u || '').trim()).filter((u) => /^https?:\/\//i.test(u))
        : [],
      summary: String(row.summary || '').trim()
    }));
}
