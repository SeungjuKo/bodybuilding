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

// 한국어 욕설 (낱말 시작 자리 + 짧은 앞말 허용 목록만 검사)
const KO_CURSE_TERMS = [
  '씨발', '씨팔', '씨빨', '씨바', '씨븡', '시팔', '시빨', '쉬발', '쓔발',
  'ㅆ발', 'ㅅ발', 'ㅆ팔', 'ㅆ빨', 'ㅂ신', 'ㅈ랄',
  '시발놈', '시발년', '씨발놈', '씨발년',
  '개새끼', '개새키', '개색기', '개세끼', '개자식', '개년', '개놈',
  '개지랄', '개병신', '개좆', '개씹',
  '병신', '븅신', '빙신',
  '지랄', '지럴',
  '존나', '존내',
  '쌍년', '쌍놈', '썅년', '썅놈', '썅',
  '미친놈', '미친년', '미친새끼',
  '뒤져라', '뒈져', '자살해', '자살하라', '재기해라',
  '호로새끼', '호로자식', '느금마', '니애미', '니애비', '애미뒤진', '애비뒤진', '엠창',
  '엿먹어',
  '창녀', '창년', '걸레년', '보슬아치',
  '씹새', '씹할', '씹창', '씹년', '씹놈', '씹탱', '씹덕', '좆',
] as const;

// 한국어 혐오·성적 표현 (낱말 시작 자리에서만 검사, 앞말 결합 허용 안 함)
const KO_WORD_START_ONLY_TERMS = [
  // 혐오 표현 (~충/~녀는 뒤 조사·어미까지 확인)
  '한남충', '한녀충', '김치녀', '된장녀', '맘충', '틀딱충', '급식충',
  '쪽바리', '짱깨', '깜둥이', '장애인새끼', '일베충', '메갈충',
  // 성적인 말
  '섹스', '섺스', '섹쓰', '야동', '야설', '포르노', '강간', '윤간', '성폭행',
  '매춘', '원조교제', '딸딸이', '불알', '부랄', '자위행위', '질내사정', '근친상간',
  '보지털', '자지털', '왕자지', '왕보지',
] as const;

// 앞에 붙여 쓰는 욕 허용 목록 (그 외 앞글자가 붙으면 정상 낱말로 보고 통과)
const KO_ALLOWED_PREFIXES = new Set([
  '개', '야', '이', '저', '그', '이런', '저런', '진짜', '아', '미친', '존나',
]);

// 문맥 예외가 필요한 한국어 표현 (시발점, 새끼손가락 등 정상 낱말 보호)
const KO_CONTEXT_GUARDED_TERMS = ['시발', '새끼'] as const;

const SIBAL_SAFE_SUFFIX_RE = /^(점|역|음|류|지|처|표|송|행|달|전|생)/;
const SIPAL_SAFE_SUFFIX_RE = /^(간|개|갛)/;
const GAENYEON_SAFE_SUFFIX_RE = /^(계획|동안|치|간)/;
// 아씨/이씨 + 일반 명사 결합(아씨발목, 이씨발표, 이씨팔운동, 아씨바지) 오탐 방지
const AI_SSI_PREFIX_CURSE_TAIL_RE =
  /^(?:$|^(?:아|야|요|이|네|다|지|냐|니|임|음|만|도|은|는|가|을|를)$|^(?:놈|년|새끼|새키|색기|세끼|러마|같|하|했|해|들|짓|이다|이네|이야|이고|이지))/;
const SAEKKI_SAFE_SUFFIX_RE =
  /^(손가락|발가락|줄|고양이|강아지|곰|돼지|오리|소|말|양|호랑이|사자|사슴|여우|토끼|늑대|물개|기린|원숭이|거북이|부엉이|참새|비둘기|제비|새|치|쳐|낳)/;

// 명사형 혐오·성적 표현 뒤에 올 수 있는 조사·어미 (맘충분, 맘충전, 틀딱충치, 김치녀석, 야동작 방지)
const KO_NOUN_SLUR_TAIL_TERMS = new Set([
  '한남충', '한녀충', '김치녀', '된장녀', '맘충', '틀딱충', '급식충', '일베충', '메갈충',
  '야동', '야설',
]);
const KO_NOUN_SLUR_TAIL_RE =
  /^(?:들)?(?:아|야|이|가|은|는|을|를|도|만|의|에|에게|에서|한테|으?로|이?랑|와|과|이다|이네|이야|이고|이지|인가|인지|임|짓|질|같은|같네|같아|새끼|놈|년)?$/;

// 윤간호사·강간호사 등 성씨+일반명사 오탐 방지
const KO_RAPE_TAIL_TERMS = new Set(['윤간', '강간']);
const KO_RAPE_TAIL_RE = /^(?:$|들|은|는|이|가|을|를|도|만|하|해|했|당|범|죄|미수|사건|유죄)/;

const CROSS_SPACE_ALLOWED_TAILS_RE =
  /^(아|야|요|놈|놈아|년|년아|새끼|러마|하네|같은|같네|같아|이네|이다|들|짓)?$/;
const CROSS_SPACE_KO_CURSE_TERMS = [
  ...KO_CURSE_TERMS.filter((t) => t !== '존내'),
  ...KO_CONTEXT_GUARDED_TERMS,
];
const CROSS_SPACE_KO_WORD_START_TERMS = KO_WORD_START_ONLY_TERMS.filter(
  (t) => t !== '야동' && t !== '야설' && t !== '윤간',
);

// 자모 단독 약어 (일반 완성형 글자에는 절대 적용하지 않고, 실제로 자모만 적었을 때만 검사)
const KO_JAMO_TERMS = ['ㅆㅂ', 'ㅅㅂ', 'ㅆㅃ', 'ㅂㅅ', 'ㅈㄹ', 'ㄱㅅㄲ', 'ㅅㄲ', 'ㄴㄱㅁ'] as const;

// 숫자가 본래 단어 일부인 욕설 (18회·2018년·김씨 18세 등은 통과)
const NUMERIC_SLUR_RE = /(?:(?<!\d)18(?:놈|새끼|새키|색기|세끼)|(?<![가-힣0-9a-z])(?:씨|십)1?8(?![0-9a-z]|회|세|년|번|개|분|초|시|일|월|층|명|원|점|등|위|단|kg|g|lb))/g;

// 영어: 합성어 오탐이 거의 없는 강한 욕설·혐오 표현 (부분 일치 허용, 안전 예외 적용)
const EN_SUBSTRING_TERMS = [
  'motherfucker', 'cocksucker', 'dickhead', 'asshole', 'blowjob', 'handjob',
  'nigger', 'nigga', 'faggot', 'bitch', 'fuck', 'shit', 'cunt',
  'whore', 'slut', 'tranny',
] as const;

const EN_SAFE_WORDS = new Set([
  'shiitake', 'shitake', 'scunthorpe',
  'mishit', 'mishits', 'mishitting',
]);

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
  'retard', 'retarded', 'retards',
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

function isPrecededByDigit(fullText: string, origStart: number): boolean {
  return origStart > 0 && /[0-9]/.test(fullText[origStart - 1]);
}

function getSubwordStarts(
  units: CharUnit[],
  fullText: string,
): number[] {
  const starts = new Array<number>(units.length);
  starts[0] = 0;
  for (let i = 1; i < units.length; i++) {
    const gap = fullText.slice(units[i - 1].origEnd, units[i].origStart);
    starts[i] = gap === '' ? starts[i - 1] : i;
  }
  return starts;
}

function isAllowedKoMatchStart(
  units: CharUnit[],
  subwordStartIdx: number,
  idx: number,
  str: string,
  fullText: string,
  allowPrefixes: boolean,
): boolean {
  if (isPrecededByDigit(fullText, units[idx].origStart)) return false;
  const before = str.slice(subwordStartIdx, idx);
  if (before === '') return true;
  if (!allowPrefixes) return false;
  if (isPrecededByDigit(fullText, units[subwordStartIdx].origStart)) return false;
  return KO_ALLOWED_PREFIXES.has(before);
}

function isSafeKoTermMatch(
  term: string,
  before: string,
  after: string,
  trailingRaw: string,
): boolean {
  if ((before === '아' || before === '이') && term.startsWith('씨')) {
    if (!AI_SSI_PREFIX_CURSE_TAIL_RE.test(after)) return true;
  }
  if (term === '시발' || term === 'ㅅ발') return SIBAL_SAFE_SUFFIX_RE.test(after);
  if (term === '시빨') return SIPAL_SAFE_SUFFIX_RE.test(after);
  if (term === '개년') return GAENYEON_SAFE_SUFFIX_RE.test(after);
  if (term === '새끼') {
    return (
      SAEKKI_SAFE_SUFFIX_RE.test(after) ||
      (trailingRaw !== '' && SAEKKI_SAFE_SUFFIX_RE.test(trailingRaw))
    );
  }
  if (KO_NOUN_SLUR_TAIL_TERMS.has(term)) return !KO_NOUN_SLUR_TAIL_RE.test(after);
  if (KO_RAPE_TAIL_TERMS.has(term)) return !KO_RAPE_TAIL_RE.test(after);
  return false;
}

interface CheckUnitOptions {
  isCrossSpace?: boolean;
  checkTrailingRawForSaekki?: boolean;
}

function checkUnitSequence(
  units: CharUnit[],
  matches: WordFilterMatch[],
  fullText: string,
  options: CheckUnitOptions = {},
): void {
  if (units.length === 0) return;
  const {
    isCrossSpace = false,
    checkTrailingRawForSaekki = false,
  } = options;

  const str = units.map((u) => u.char).join('');
  const subwordStarts = getSubwordStarts(units, fullText);

  const addMatch = (startUnitIdx: number, endUnitIdx: number) => {
    matches.push({
      start: units[startUnitIdx].origStart,
      end: units[endUnitIdx - 1].origEnd,
    });
  };

  const curseTerms = isCrossSpace ? CROSS_SPACE_KO_CURSE_TERMS : [...KO_CURSE_TERMS, ...KO_CONTEXT_GUARDED_TERMS];
  const wordStartTerms = isCrossSpace ? CROSS_SPACE_KO_WORD_START_TERMS : KO_WORD_START_ONLY_TERMS;

  const matchKoTerms = (terms: readonly string[], allowPrefixes: boolean) => {
    for (const term of terms) {
      let idx = str.indexOf(term);
      while (idx !== -1) {
        const before = str.slice(subwordStarts[idx], idx);
        if (isAllowedKoMatchStart(units, subwordStarts[idx], idx, str, fullText, allowPrefixes)) {
          const after = str.slice(idx + term.length);
          const trailingRaw =
            term === '새끼' && after === '' && checkTrailingRawForSaekki
              ? fullText.slice(units[idx + term.length - 1].origEnd).replace(/^[\s\p{P}\p{S}]+/u, '')
              : '';
          if (!isSafeKoTermMatch(term, before, after, trailingRaw)) {
            addMatch(idx, idx + term.length);
          }
        }
        idx = str.indexOf(term, idx + 1);
      }
    }
  };

  matchKoTerms(curseTerms, true);
  matchKoTerms(wordStartTerms, false);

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

function checkSplitEnglishRun(nonFiller: Chunk[], matches: WordFilterMatch[]): void {
  if (nonFiller.length < 2) return;
  for (let s = 0; s <= nonFiller.length - 2; s++) {
    const slice = nonFiller.slice(s);
    const mergedUnits = slice.flatMap((x) => x.units);
    const word = mergedUnits.map((u) => u.char).join('');
    if (EN_SAFE_WORDS.has(word)) continue;

    // 1글자씩 띄어 쓴 독립 낱말(예: d i c k is, r e t a r d you)은 다글자 조각 직전 경계까지도 확인
    let exactMatched = false;
    for (let e = s + 1; e < nonFiller.length; e++) {
      const isBeforeMultiLetter = e < nonFiller.length - 1 && nonFiller[e + 1].units.length >= 2;
      if (e !== nonFiller.length - 1 && !isBeforeMultiLetter) continue;
      const prefixSlice = nonFiller.slice(s, e + 1);
      if (!prefixSlice.some((x) => x.units.length === 1)) continue;
      const prefixUnits = prefixSlice.flatMap((x) => x.units);
      const prefixWord = prefixUnits.map((u) => u.char).join('');
      if (EN_EXACT_TERMS.has(prefixWord)) {
        matches.push({
          start: prefixUnits[0].origStart,
          end: prefixUnits[prefixUnits.length - 1].origEnd,
        });
        exactMatched = true;
        break;
      }
    }
    if (exactMatched) continue;

    // 떨어진 조각을 합쳐 볼 때는 첫 조각의 첫 글자부터 맞을 때만 잡는다
    for (const term of EN_SUBSTRING_TERMS) {
      if (!word.startsWith(term)) continue;
      const endUnit = mergedUnits[term.length - 1];
      // 매치된 조각 범위 안에 1글자 조각이 실제로 포함될 때만 떨어진 조각 우회로 본다
      let coveredUnits = 0;
      let coveredHasSingle = false;
      for (const ch of slice) {
        coveredUnits += ch.units.length;
        if (ch.units.length === 1) coveredHasSingle = true;
        if (coveredUnits >= term.length) break;
      }
      if (coveredHasSingle) {
        matches.push({
          start: mergedUnits[0].origStart,
          end: endUnit.origEnd,
        });
      }
    }
  }
}

function checkNumericSlurs(chunks: Chunk[], matches: WordFilterMatch[]): void {
  for (const chunk of chunks) {
    const chars: { ch: string; idx: number }[] = [];
    for (let i = 0; i < chunk.raw.length; i++) {
      const ch = chunk.raw[i];
      if (/[\s\p{P}\p{S}\u200B-\u200D\uFEFF\u00AD]/u.test(ch)) continue;
      chars.push({ ch: toCompatJamo(ch).toLowerCase(), idx: chunk.rawStart + i });
    }
    if (chars.length < 2) continue;
    const compact = chars.map((c) => c.ch).join('');
    NUMERIC_SLUR_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = NUMERIC_SLUR_RE.exec(compact)) !== null) {
      const start = chars[m.index].idx;
      const end = chars[m.index + m[0].length - 1].idx + 1;
      matches.push({ start, end });
    }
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
    checkUnitSequence(chunk.units, matches, text, { checkTrailingRawForSaekki: true });
  }

  // 2. 한 글자씩 띄어 쓴 연속 덩어리 합쳐서 검사 ("씨 발", "ㅅ ㅂ", "ㅅ ㅣ ㅂ ㅏ ㄹ")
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
        checkUnitSequence(composed, matches, text, {
          isCrossSpace: true,
          checkTrailingRawForSaekki: true,
        });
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
        const combinedSubwordStarts = getSubwordStarts(combined, text);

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

        // 한글 1자 조각 + 뒷덩어리 결합 (앞말 허용 + 허용된 짧은 어미·접미가 붙은 경우만)
        const matchCrossSpaceTerms = (terms: readonly string[], allowPrefixes: boolean) => {
          for (const term of terms) {
            let idx = combinedStr.indexOf(term);
            while (idx !== -1) {
              const matchEnd = idx + term.length;
              if (
                idx < boundaryUnitIdx &&
                matchEnd > boundaryUnitIdx &&
                isAllowedKoMatchStart(
                  combined,
                  combinedSubwordStarts[idx],
                  idx,
                  combinedStr,
                  text,
                  allowPrefixes,
                )
              ) {
                const before = combinedStr.slice(combinedSubwordStarts[idx], idx);
                const tail = combinedStr.slice(matchEnd);
                const trailingRaw =
                  term === '새끼' && tail === ''
                    ? text.slice(combined[matchEnd - 1].origEnd).replace(/^[\s\p{P}\p{S}]+/u, '')
                    : '';
                if (!isSafeKoTermMatch(term, before, tail, trailingRaw) && CROSS_SPACE_ALLOWED_TAILS_RE.test(tail)) {
                  matches.push({
                    start: combined[idx].origStart,
                    end: combined[matchEnd - 1].origEnd,
                  });
                }
              }
              idx = combinedStr.indexOf(term, idx + 1);
            }
          }
        };

        matchCrossSpaceTerms(CROSS_SPACE_KO_CURSE_TERMS, true);
        matchCrossSpaceTerms(CROSS_SPACE_KO_WORD_START_TERMS, false);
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
      checkSplitEnglishRun(nonFiller, matches);
      enRunStart = -1;
    }
  }

  // 3. 숫자 혼용 욕설 검사 ("18놈", "씨8" 등)
  checkNumericSlurs(chunks, matches);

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
