export const WORD_FILTER_ERROR =
  '다른 사람이 불쾌할 수 있는 표현이 있어요. 고쳐서 다시 써 주세요.';

export interface WordFilterMatch {
  start: number;
  end: number;
}

interface CharUnit {
  char: string;
  origStart: number;
  origEnd: number;
  isStandaloneJamo: boolean;
}

interface Chunk {
  units: CharUnit[];
  raw: string;
  rawStart: number;
  rawEnd: number;
  isFillerOnly: boolean;
}

// 초성·중성·종성 조합 표 (자모 풀어쓰기 복원용)
const CHOSEONG = [
  'ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ',
  'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ',
];
const JUNGSEONG = [
  'ㅏ', 'ㅐ', 'ㅑ', 'ㅒ', 'ㅓ', 'ㅔ', 'ㅕ', 'ㅖ', 'ㅗ', 'ㅘ',
  'ㅙ', 'ㅚ', 'ㅛ', 'ㅜ', 'ㅝ', 'ㅞ', 'ㅟ', 'ㅠ', 'ㅡ', 'ㅢ', 'ㅣ',
];
const JONGSEONG = [
  '', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ',
  'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ',
  'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ',
];

const CHO_INDEX = new Map(CHOSEONG.map((c, i) => [c, i]));
const JUNG_INDEX = new Map(JUNGSEONG.map((c, i) => [c, i]));
const JONG_INDEX = new Map(JONGSEONG.slice(1).map((c, i) => [c, i + 1]));

const COMPOUND_JUNG: Record<string, string> = {
  'ㅗㅏ': 'ㅘ',
  'ㅗㅐ': 'ㅙ',
  'ㅗㅣ': 'ㅚ',
  'ㅜㅓ': 'ㅝ',
  'ㅜㅔ': 'ㅞ',
  'ㅜㅣ': 'ㅟ',
  'ㅡㅣ': 'ㅢ',
};

const COMPOUND_JONG: Record<string, string> = {
  'ㄱㅅ': 'ㄳ',
  'ㄴㅈ': 'ㄵ',
  'ㄴㅎ': 'ㄶ',
  'ㄹㄱ': 'ㄺ',
  'ㄹㅁ': 'ㄻ',
  'ㄹㅂ': 'ㄼ',
  'ㄹㅅ': 'ㄽ',
  'ㄹㅌ': 'ㄾ',
  'ㄹㅍ': 'ㄿ',
  'ㄹㅎ': 'ㅀ',
  'ㅂㅅ': 'ㅄ',
};

// NFD 자모(U+1100..U+11FF)를 호환 자모로 변환
const NFD_CHO = CHOSEONG;
const NFD_JUNG = JUNGSEONG;
const NFD_JONG = JONGSEONG.slice(1);

function toCompatJamo(ch: string): string {
  const code = ch.charCodeAt(0);
  if (code >= 0x1100 && code <= 0x1112) return NFD_CHO[code - 0x1100] ?? ch;
  if (code >= 0x1161 && code <= 0x1175) return NFD_JUNG[code - 0x1161] ?? ch;
  if (code >= 0x11a8 && code <= 0x11c2) return NFD_JONG[code - 0x11a8] ?? ch;
  return ch;
}

const SEPARATOR_RE = /[\s\p{P}\p{S}0-9\u200B-\u200D\uFEFF\u00AD]/u;

// 한국어 욕설·혐오·성적 표현 기본 목록 (짧고 명확한 핵심만)
const KO_UNAMBIGUOUS_TERMS = [
  '씨발', '씨팔', '씨빨', '씨바', '씨븡', '시팔', '시빨', '슈발', '쉬발', '쓔발',
  '시발놈', '시발년', '씨발놈', '씨발년',
  '개새끼', '개새키', '개색기', '개세끼', '개자식', '개년', '개놈',
  '개지랄', '개병신', '개좆', '개씹',
  '병신', '븅신', '빙신',
  '지랄', '지럴',
  '존나', '존내', '존만',
  '쌍년', '쌍놈', '썅년', '썅놈', '썅',
  '미친놈', '미친년', '미친새끼',
  '뒤져라', '뒈져', '죽어라', '자살해', '자살하라', '재기해',
  '호로새끼', '호로자식', '느금마', '니애미', '니애비', '애미뒤진', '애비뒤진', '엠창', '엄창',
  '엿먹어', '염병',
  // 혐오 표현
  '한남충', '한녀충', '김치녀', '된장녀', '맘충', '틀딱충', '급식충',
  '쪽바리', '짱깨', '깜둥이', '장애인새끼', '일베충', '메갈충',
  // 성적인 말
  '섹스', '섺스', '섹쓰', '야동', '야설', '포르노', '강간', '윤간', '성폭행',
  '매춘', '원조교제', '딸딸이', '불알', '부랄', '자위행위', '질내사정', '근친상간',
  '창녀', '창년', '창남', '걸레년', '보슬아치',
  '씹새', '씹할', '씹창', '씹년', '씹놈', '씹탱', '씹덕', '좆',
  '보지털', '자지털', '왕자지', '왕보지',
] as const;

// 문맥 예외가 필요한 한국어 표현 (시발점, 새끼손가락 등 정상 낱말 보호)
const KO_CONTEXT_GUARDED_TERMS = ['시발', '새끼'] as const;

const SIBAL_SAFE_SUFFIX_RE = /^(점|역|음|류)/;
const SIBAL_SAFE_PREFIX_RE = /(동|즉|임|일|상|수|정|평|전|원)$/;
const SAEKKI_SAFE_SUFFIX_RE =
  /^(손가락|발가락|줄|고양이|강아지|곰|돼지|오리|소|말|양|호랑이|사자|사슴|여우|토끼|늑대|물개|기린|원숭이|거북이|부엉이|참새|비둘기|제비|새|치|쳐|낳)/;
const CROSS_SPACE_ALLOWED_TAILS_RE =
  /^(아|야|이|요|임|음|놈|년|새끼|러마|하네|같은|같네|같아|이네|이다|들|짓|만|도|은|는|가|를|에|냐|니|냐고|다|네|지)?$/;
const CROSS_SPACE_KO_TERMS = [
  ...KO_UNAMBIGUOUS_TERMS.filter((t) => t !== '야동' && t !== '야설'),
  '새끼',
];

// 자모 단독 약어 (일반 완성형 글자에는 절대 적용하지 않고, 실제로 자모만 적었을 때만 검사)
const KO_JAMO_TERMS = ['ㅆㅂ', 'ㅅㅂ', 'ㅆㅃ', 'ㅂㅅ', 'ㅈㄹ', 'ㄱㅅㄲ', 'ㅅㄲ', 'ㄴㄱㅁ'] as const;

// 숫자가 본래 단어 일부인 욕설 (18회·2018년 등은 통과)
const NUMERIC_SLUR_RE = /(?:(?<!\d)18(?:놈|새끼|새키|색기|세끼)|(?:씨|십)1?8)/g;

// 영어: 합성어 오탐이 거의 없는 강한 욕설·혐오 표현 (부분 일치 허용, 안전 예외 적용)
const EN_SUBSTRING_TERMS = [
  'motherfucker', 'cocksucker', 'dickhead', 'asshole', 'blowjob', 'handjob',
  'nigger', 'nigga', 'faggot', 'bitch', 'fuck', 'shit', 'cunt',
  'whore', 'slut', 'retard', 'tranny',
] as const;

const EN_SAFE_WORDS = new Set(['shiitake', 'shitake', 'scunthorpe']);

// 영어: 일반 영단어 내부에 겹칠 수 있어 독립 낱말로만 막는 표현
const EN_EXACT_TERMS = new Set([
  'dick', 'dicks',
  'cock', 'cocks',
  'pussy', 'pussies',
  'porn', 'porno',
  'rape', 'rapes', 'raped', 'rapist', 'rapists',
  'fag', 'fags',
  'chink', 'chinks',
  'kike', 'kikes',
  'spic', 'spics',
]);

function isCompatJamo(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= 0x3131 && code <= 0x3163;
}

function isJungseongChar(ch: string): boolean {
  return JUNG_INDEX.has(ch);
}

function composeJamoUnits(rawUnits: CharUnit[]): CharUnit[] {
  const out: CharUnit[] = [];
  let i = 0;
  while (i < rawUnits.length) {
    const u0 = rawUnits[i];
    const cho = u0.isStandaloneJamo ? CHO_INDEX.get(u0.char) : undefined;
    const u1 = rawUnits[i + 1];

    if (cho !== undefined && u1 && u1.isStandaloneJamo && isJungseongChar(u1.char)) {
      let jungChar = u1.char;
      let nextIdx = i + 2;

      const u2 = rawUnits[nextIdx];
      if (u2 && u2.isStandaloneJamo && isJungseongChar(u2.char)) {
        const combined = COMPOUND_JUNG[jungChar + u2.char];
        if (combined) {
          jungChar = combined;
          nextIdx++;
        }
      }

      const jung = JUNG_INDEX.get(jungChar)!;
      let jong = 0;
      let endUnit = rawUnits[nextIdx - 1];

      const j1 = rawUnits[nextIdx];
      if (j1 && j1.isStandaloneJamo) {
        const j1Idx = JONG_INDEX.get(j1.char);
        const afterJ1 = rawUnits[nextIdx + 1];
        if (j1Idx !== undefined && !(afterJ1 && afterJ1.isStandaloneJamo && isJungseongChar(afterJ1.char))) {
          jong = j1Idx;
          endUnit = j1;
          nextIdx++;

          const j2 = rawUnits[nextIdx];
          if (j2 && j2.isStandaloneJamo) {
            const dbl = COMPOUND_JONG[j1.char + j2.char];
            const dblIdx = dbl ? JONG_INDEX.get(dbl) : undefined;
            const afterJ2 = rawUnits[nextIdx + 1];
            if (dblIdx !== undefined && !(afterJ2 && afterJ2.isStandaloneJamo && isJungseongChar(afterJ2.char))) {
              jong = dblIdx;
              endUnit = j2;
              nextIdx++;
            }
          }
        }
      }

      const syllable = String.fromCharCode(0xac00 + cho * 21 * 28 + jung * 28 + jong);
      out.push({
        char: syllable,
        origStart: u0.origStart,
        origEnd: endUnit.origEnd,
        isStandaloneJamo: false,
      });
      i = nextIdx;
      continue;
    }

    out.push(u0);
    i++;
  }
  return out;
}

function extractUnitsFromSlice(text: string, sliceStart: number, sliceEnd: number): CharUnit[] {
  const rawUnits: CharUnit[] = [];
  for (let i = sliceStart; i < sliceEnd; i++) {
    const ch = text[i];
    if (SEPARATOR_RE.test(ch)) continue;
    const compat = toCompatJamo(ch).toLowerCase();
    rawUnits.push({
      char: compat,
      origStart: i,
      origEnd: i + 1,
      isStandaloneJamo: isCompatJamo(compat),
    });
  }
  return composeJamoUnits(rawUnits);
}

function splitChunks(text: string): Chunk[] {
  const chunks: Chunk[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const rawStart = m.index;
    const raw = m[0];
    const rawEnd = rawStart + raw.length;
    const units = extractUnitsFromSlice(text, rawStart, rawEnd);
    chunks.push({
      units,
      raw,
      rawStart,
      rawEnd,
      isFillerOnly: units.length === 0,
    });
  }
  return chunks;
}

function checkUnitSequence(units: CharUnit[], matches: WordFilterMatch[], fullText: string): void {
  if (units.length === 0) return;
  const str = units.map((u) => u.char).join('');

  const addMatch = (startUnitIdx: number, endUnitIdx: number) => {
    matches.push({
      start: units[startUnitIdx].origStart,
      end: units[endUnitIdx - 1].origEnd,
    });
  };

  for (const term of KO_UNAMBIGUOUS_TERMS) {
    let idx = str.indexOf(term);
    while (idx !== -1) {
      addMatch(idx, idx + term.length);
      idx = str.indexOf(term, idx + 1);
    }
  }

  for (const term of KO_CONTEXT_GUARDED_TERMS) {
    let idx = str.indexOf(term);
    while (idx !== -1) {
      const before = str.slice(0, idx);
      const after = str.slice(idx + term.length);
      const trailingRaw =
        after === ''
          ? fullText.slice(units[idx + term.length - 1].origEnd).replace(/^[\s\p{P}\p{S}]+/u, '')
          : '';
      const isSafe =
        term === '시발'
          ? SIBAL_SAFE_SUFFIX_RE.test(after) || SIBAL_SAFE_PREFIX_RE.test(before)
          : SAEKKI_SAFE_SUFFIX_RE.test(after) || (trailingRaw !== '' && SAEKKI_SAFE_SUFFIX_RE.test(trailingRaw));
      if (!isSafe) {
        addMatch(idx, idx + term.length);
      }
      idx = str.indexOf(term, idx + 1);
    }
  }

  // 단독 자모 연속 구간에서만 자모 약어 검사
  let jamoRunStart = -1;
  for (let i = 0; i <= units.length; i++) {
    const isJamo = i < units.length && units[i].isStandaloneJamo;
    if (isJamo && jamoRunStart === -1) {
      jamoRunStart = i;
    } else if (!isJamo && jamoRunStart !== -1) {
      const jamoStr = str.slice(jamoRunStart, i);
      for (const term of KO_JAMO_TERMS) {
        let idx = jamoStr.indexOf(term);
        while (idx !== -1) {
          addMatch(jamoRunStart + idx, jamoRunStart + idx + term.length);
          idx = jamoStr.indexOf(term, idx + 1);
        }
      }
      jamoRunStart = -1;
    }
  }

  // 영어 알파벳 연속 구간 검사
  const enRe = /[a-z]+/g;
  let enMatch: RegExpExecArray | null;
  while ((enMatch = enRe.exec(str)) !== null) {
    const word = enMatch[0];
    const wordStart = enMatch.index;
    if (EN_SAFE_WORDS.has(word)) continue;

    if (EN_EXACT_TERMS.has(word)) {
      addMatch(wordStart, wordStart + word.length);
      continue;
    }

    for (const term of EN_SUBSTRING_TERMS) {
      let idx = word.indexOf(term);
      while (idx !== -1) {
        addMatch(wordStart + idx, wordStart + idx + term.length);
        idx = word.indexOf(term, idx + 1);
      }
    }
  }
}

function checkNumericSlurs(text: string, matches: WordFilterMatch[]): void {
  // 공백·구두점만 뺀 문자열에서 숫자 혼용 욕설 검사 (단, 숫자 앞뒤 경계 유지)
  const chars: { ch: string; idx: number }[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (/[\s\p{P}\p{S}\u200B-\u200D\uFEFF\u00AD]/u.test(ch)) continue;
    chars.push({ ch: toCompatJamo(ch).toLowerCase(), idx: i });
  }
  const compact = chars.map((c) => c.ch).join('');
  NUMERIC_SLUR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NUMERIC_SLUR_RE.exec(compact)) !== null) {
    const start = chars[m.index].idx;
    const end = chars[m.index + m[0].length - 1].idx + 1;
    matches.push({ start, end });
  }
}

function mergeSpans(matches: WordFilterMatch[]): WordFilterMatch[] {
  if (matches.length <= 1) return matches;
  const sorted = [...matches].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: WordFilterMatch[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.start <= prev.end) {
      prev.end = Math.max(prev.end, curr.end);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

/** 금칙어에 걸리는 원본 문자열 구간 목록을 반환한다 */
export function findProfanityMatches(text: string): WordFilterMatch[] {
  if (!text || !text.trim()) return [];
  const matches: WordFilterMatch[] = [];
  const chunks = splitChunks(text);

  // 1. 공백으로 나뉜 각 덩어리 내부 검사 (문장부호·숫자 끼워 넣기, 자모 풀어쓰기)
  for (const chunk of chunks) {
    checkUnitSequence(chunk.units, matches, text);
  }

  // 2. 한 글자씩 띄어 쓴 연속 덩어리 합쳐서 검사 ("씨 발", "f u c k", "ㅅ ㅂ", "ㅅ ㅣ ㅂ ㅏ ㄹ")
  let runStart = -1;
  for (let i = 0; i <= chunks.length; i++) {
    const c = chunks[i];
    const isFragmentOrFiller = c !== undefined && (c.units.length === 1 || c.isFillerOnly);
    if (isFragmentOrFiller && runStart === -1) {
      runStart = i;
    } else if (!isFragmentOrFiller && runStart !== -1) {
      const slice = chunks.slice(runStart, i);
      const nonFiller = slice.filter((x) => !x.isFillerOnly);
      if (nonFiller.length >= 2) {
        const rawUnits: CharUnit[] = [];
        for (const item of nonFiller) {
          for (const u of item.units) rawUnits.push(u);
        }
        const composed = composeJamoUnits(rawUnits);
        checkUnitSequence(composed, matches, text);
      }

      // 2b. 한 글자 조각 뒤에 2글자 이상 어미·조사가 붙은 경우 ("씨 발러마", "병 신아", "지 랄하네", "개 새 끼야", "ㅅ ㅂ놈")
      if (nonFiller.length >= 1 && c && !c.isFillerOnly && c.units.length >= 2) {
        const combinedRaw: CharUnit[] = [];
        for (const item of nonFiller) {
          for (const u of item.units) combinedRaw.push(u);
        }
        const boundaryUnitIdx = composeJamoUnits(combinedRaw).length;
        for (const u of c.units) combinedRaw.push(u);
        const combined = composeJamoUnits(combinedRaw);
        const combinedStr = combined.map((u) => u.char).join('');

        // 단독 자모 연속이 다음 덩어리 앞부분 자모까지 이어지는 경우 ("ㅅ ㅂ놈")
        let jamoPrefixEnd = 0;
        while (jamoPrefixEnd < combined.length && combined[jamoPrefixEnd].isStandaloneJamo) {
          jamoPrefixEnd++;
        }
        if (jamoPrefixEnd >= 2) {
          const jamoStr = combinedStr.slice(0, jamoPrefixEnd);
          for (const term of KO_JAMO_TERMS) {
            let idx = jamoStr.indexOf(term);
            while (idx !== -1) {
              if (idx < boundaryUnitIdx && idx + term.length > boundaryUnitIdx) {
                matches.push({
                  start: combined[idx].origStart,
                  end: combined[idx + term.length - 1].origEnd,
                });
              }
              idx = jamoStr.indexOf(term, idx + 1);
            }
          }
        }

        // 한글 1자 조각 + 뒷덩어리 결합 (허용된 짧은 어미·접미가 붙은 경우만)
        for (const term of CROSS_SPACE_KO_TERMS) {
          let idx = combinedStr.indexOf(term);
          while (idx !== -1) {
            const matchEnd = idx + term.length;
            if (idx < boundaryUnitIdx && matchEnd > boundaryUnitIdx) {
              const tail = combinedStr.slice(matchEnd);
              const trailingRaw =
                tail === ''
                  ? text.slice(combined[matchEnd - 1].origEnd).replace(/^[\s\p{P}\p{S}]+/u, '')
                  : '';
              const isSafeSaekki =
                term === '새끼' &&
                (SAEKKI_SAFE_SUFFIX_RE.test(tail) ||
                  (trailingRaw !== '' && SAEKKI_SAFE_SUFFIX_RE.test(trailingRaw)));
              if (!isSafeSaekki && CROSS_SPACE_ALLOWED_TAILS_RE.test(tail)) {
                matches.push({
                  start: combined[idx].origStart,
                  end: combined[matchEnd - 1].origEnd,
                });
              }
            }
            idx = combinedStr.indexOf(term, idx + 1);
          }
        }
      }
      runStart = -1;
    }
  }

  // 2c. 영어 짧은 조각 결합 검사 ("f u ck", "f.u c k", "bi tch")
  let enRunStart = -1;
  const isShortEnOrFiller = (c: Chunk | undefined) => {
    if (!c) return false;
    if (c.isFillerOnly) return true;
    return c.units.length >= 1 && c.units.length <= 3 && c.units.every((u) => /^[a-z]$/.test(u.char));
  };
  for (let i = 0; i <= chunks.length; i++) {
    const c = chunks[i];
    if (isShortEnOrFiller(c) && enRunStart === -1) {
      enRunStart = i;
    } else if (!isShortEnOrFiller(c) && enRunStart !== -1) {
      const nonFiller = chunks.slice(enRunStart, i).filter((x) => !x.isFillerOnly);
      const hasSingleLetter = nonFiller.some((x) => x.units.length === 1);
      if (nonFiller.length >= 2 && hasSingleLetter) {
        const mergedUnits = nonFiller.flatMap((x) => x.units);
        checkUnitSequence(mergedUnits, matches, text);
      }
      enRunStart = -1;
    }
  }

  // 3. 숫자 혼용 욕설 검사 ("18놈", "씨8" 등)
  checkNumericSlurs(text, matches);

  return mergeSpans(matches);
}

/** 금칙어 포함 여부를 반환한다 */
export function containsProfanity(text: string): boolean {
  return findProfanityMatches(text).length > 0;
}

/** 다른 회원에게 보여 줄 때 걸리는 표현을 ○○로 가린다 */
export function maskProfanity(text: string): string {
  if (!text) return text;
  const matches = findProfanityMatches(text);
  if (matches.length === 0) return text;
  let out = '';
  let cursor = 0;
  for (const m of matches) {
    if (m.start > cursor) out += text.slice(cursor, m.start);
    out += '○○';
    cursor = m.end;
  }
  if (cursor < text.length) out += text.slice(cursor);
  return out;
}

/** 기존에 저장된 값과 달라졌을 때만 금칙어를 검사한다 */
export function isBlockedOnEdit(nextText: string, prevText?: string | null): boolean {
  if (prevText != null && nextText.trim() === prevText.trim()) return false;
  return containsProfanity(nextText);
}
