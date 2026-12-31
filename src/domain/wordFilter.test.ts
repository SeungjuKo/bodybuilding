import { describe, expect, it } from 'vitest';
import { EXERCISE_PRESETS } from './exercises';
import { loadBrandCatalog, MACHINE_BRANDS } from './machines';
import { MUSCLES, PAD_GROUPS, STAT_GROUPS, TOPSET_GROUPS } from './muscles';
import {
  WORD_FILTER_ERROR,
  containsProfanity,
  isBlockedOnEdit,
  maskProfanity,
} from './wordFilter';

describe('wordFilter - 금칙어 거르기 (차단 및 가림)', () => {
  it('오류 안내 문구가 정확하다', () => {
    expect(WORD_FILTER_ERROR).toBe('다른 사람이 불쾌할 수 있는 표현이 있어요. 고쳐서 다시 써 주세요.');
  });

  it('한국어 욕설·혐오·성적 표현을 잡는다', () => {
    const badSamples = [
      '씨발',
      '개새끼',
      '병신',
      '지랄',
      '존나',
      '썅놈',
      '미친놈',
      '호로새끼',
      '느금마',
      '한남충',
      '한녀충',
      '맘충',
      '쪽바리',
      '짱깨',
      '섹스',
      '야동',
      '창녀',
      '걸레년',
      '씹새',
      '좆같네',
    ];
    for (const s of badSamples) {
      expect(containsProfanity(s), `should block: ${s}`).toBe(true);
      expect(maskProfanity(s), `should mask: ${s}`).toContain('○○');
    }
  });

  it('영어 욕설·혐오·성적 표현을 잡는다 (대소문자 무관)', () => {
    const badSamples = [
      'fuck',
      'FUCK you',
      'bullshit',
      'bitch',
      'asshole',
      'motherfucker',
      'cunt',
      'nigger',
      'faggot',
      'whore',
      'slut',
      'retard',
      'dick',
      'cock',
      'pussy',
      'porn',
      'rape',
      'fag',
    ];
    for (const s of badSamples) {
      expect(containsProfanity(s), `should block: ${s}`).toBe(true);
      expect(maskProfanity(s), `should mask: ${s}`).toContain('○○');
    }
  });

  it('띄어쓰기·문장부호·숫자 끼워 넣기와 자모 풀어쓰기를 잡는다', () => {
    const obfuscated = [
      '씨 발',
      '씨.발',
      '씨-발',
      '씨_발',
      '씨1발',
      '씨18발',
      '시 발',
      '시18발',
      '개 새 끼',
      '병 신',
      '지 랄',
      'ㅅㅂ',
      'ㅆㅂ',
      'ㅅ ㅂ',
      'ㅅ.ㅂ',
      'ㅅ1ㅂ',
      'ㅂㅅ',
      'ㅈㄹ',
      'ㄱㅅㄲ',
      'ㅅㅣㅂㅏㄹ',
      'ㅆㅣㅂㅏㄹ',
      'ㅅ ㅣ ㅂ ㅏ ㄹ',
      'ㅂㅕㅇㅅㅣㄴ',
      'ㄱㅐㅅㅐㄲㅣ',
      '18놈',
      '18새끼',
      '씨8',
      '십18',
      'f u c k',
      'f u ck',
      'f.u c k',
      'f.u.c.k',
      'f1u2c3k',
      'b.i.t.c.h',
      'p o r n',
      '씨 발러마',
      '씨 발놈',
      '씨 발아',
      '병 신아',
      '지 랄하네',
      '개 새 끼야',
      'ㅅ ㅂ놈',
    ];
    for (const s of obfuscated) {
      expect(containsProfanity(s), `should block obfuscated: ${s}`).toBe(true);
      expect(maskProfanity(s), `should mask obfuscated: ${s}`).toContain('○○');
    }
  });

  it('NFD 자모 조합도 정상 판별한다', () => {
    const nfdBad = '\u110A\u1175\u1107\u1161\u11AF'; // ㅆㅣㅂㅏㄹ (NFD)
    const nfdGood = '\u1100\u1161\u1109\u1173\u11B7'; // 가슴 (NFD)
    expect(containsProfanity(nfdBad)).toBe(true);
    expect(maskProfanity(nfdBad)).toBe('○○');
    expect(containsProfanity(nfdGood)).toBe(false);
    expect(maskProfanity(nfdGood)).toBe(nfdGood);
  });

  it('지정된 정상 낱말과 문맥을 막지 않는다', () => {
    const safeSamples = [
      '시발점',
      '시발역',
      '동시발생',
      '즉시발송',
      '새끼손가락',
      '새끼발가락',
      '새끼고양이',
      '18회',
      '18kg',
      '18세트',
      '2018년',
      '18년째 운동 중',
      '가슴',
      '엉덩이',
      '힙 어브덕션',
      '윗가슴',
      '아랫가슴',
      '대둔근',
      '외전근',
      '내전근',
      '젖산 역치',
      '꼭꼭 씹어먹기',
      '개인 사정으로 결석',
      '기록 보지 마세요',
      '해보지 않을래요?',
      '일찍 자지 못해서 피곤함',
      '해야한다',
      '아저씨 발목',
      '이 병 신기하네',
      '새끼! 손가락',
      '다시 발견',
      '고시 발표',
      '야 동작 좋다',
      '끈을 졸라매고',
      '어시스트 풀업',
      'Assisted Pull-up',
      'Titanium Gym',
      'Squat Shoes',
      'Wrist Wrap',
      'Trapezius',
      'Peacock',
      'Therapist',
      'Shiitake mushroom',
      'Unisex Gym',
      'Hello Crew',
      'Classic Physique',
    ];
    for (const s of safeSamples) {
      expect(containsProfanity(s), `should allow safe text: ${s}`).toBe(false);
      expect(maskProfanity(s)).toBe(s);
    }
  });

  it('흔한 한국어 사람 이름과 헬스장·그룹 예시 이름이 통과한다', () => {
    const names = [
      '김철수', '이영희', '박보영', '손흥민', '박지성', '김연아',
      '황철순', '김종국', '이병헌', '신동엽', '오하영', '임윤아',
      '우리 동네 헬스장', '12월 다이어트 크루', '스미스 머신', '2번, 2층 창가',
    ];
    for (const n of names) {
      expect(containsProfanity(n), `should allow name: ${n}`).toBe(false);
    }
  });

  it('앱에 내장된 운동 이름·부위·기구 회사·전체 기구 목록이 모두 통과한다', async () => {
    for (const group of Object.values(EXERCISE_PRESETS)) {
      for (const ex of group) {
        expect(containsProfanity(ex.name), `exercise: ${ex.name}`).toBe(false);
        if (ex.equipment) {
          expect(containsProfanity(ex.equipment), `equipment: ${ex.equipment}`).toBe(false);
        }
      }
    }

    for (const m of [...MUSCLES, ...STAT_GROUPS, ...TOPSET_GROUPS, ...PAD_GROUPS]) {
      expect(containsProfanity(m.label), `muscle label: ${m.label}`).toBe(false);
    }

    for (const brand of MACHINE_BRANDS) {
      expect(containsProfanity(brand.label), `brand.label: ${brand.label}`).toBe(false);
      expect(containsProfanity(brand.en), `brand.en: ${brand.en}`).toBe(false);
      expect(containsProfanity(brand.note), `brand.note: ${brand.note}`).toBe(false);

      const catalog = await loadBrandCatalog(brand.id);
      for (const item of catalog) {
        expect(containsProfanity(item.name), `${brand.id} name: ${item.name}`).toBe(false);
        expect(containsProfanity(item.en), `${brand.id} en: ${item.en}`).toBe(false);
        expect(containsProfanity(item.series), `${brand.id} series: ${item.series}`).toBe(false);
        if (item.model) {
          expect(containsProfanity(item.model), `${brand.id} model: ${item.model}`).toBe(false);
        }
        for (const alias of item.aliases ?? []) {
          expect(containsProfanity(alias), `${brand.id} alias: ${alias}`).toBe(false);
        }
      }
    }
  });

  it('maskProfanity는 걸린 부분만 ○○로 가리고 정상 글은 유지한다', () => {
    expect(maskProfanity('오늘 운동 잘했다')).toBe('오늘 운동 잘했다');
    expect(maskProfanity('이 씨발 놈아 열심히 해')).toBe('이 ○○ 놈아 열심히 해');
    expect(maskProfanity('시발점에서 시발')).toBe('시발점에서 ○○');
    expect(maskProfanity('이 씨.발 진짜 ㅈㄹ이네')).toBe('이 ○○ 진짜 ○○이네');
    expect(maskProfanity('you f.u.c.k nice')).toBe('you ○○ nice');
    expect(maskProfanity('you f.u.c.k.er nice')).toBe('you ○○.er nice');
    expect(maskProfanity('새끼 손가락 부상')).toBe('새끼 손가락 부상');
  });

  it('isBlockedOnEdit는 기존 저장값을 고치지 않았으면 막지 않고, 바꿨을 때만 검사한다', () => {
    expect(isBlockedOnEdit('씨발', '씨발')).toBe(false);
    expect(isBlockedOnEdit(' 씨발 ', '씨발')).toBe(false);
    expect(isBlockedOnEdit('씨발1', '씨발')).toBe(true);
    expect(isBlockedOnEdit('정상 기구', '씨발')).toBe(false);
    expect(isBlockedOnEdit('씨발')).toBe(true);
    expect(isBlockedOnEdit('정상 댓글')).toBe(false);
  });
});
