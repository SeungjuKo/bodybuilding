import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { brandLogoUrl, MACHINE_BRANDS } from './machines';

const PUBLIC_DIR = resolve(process.cwd(), 'public');

function assertLocalLogoFile(url: string, label: string) {
  expect(url.startsWith('/brands/'), `${label} must be local /brands/`).toBe(true);
  expect(url).not.toMatch(/^https?:/i);
  const rel = url.replace(/^\//, '');
  const full = resolve(PUBLIC_DIR, rel);
  expect(existsSync(full), `${rel} missing`).toBe(true);
  const size = statSync(full).size;
  expect(size, `${rel} empty`).toBeGreaterThan(0);
  expect(size, `${rel} <= 40KB`).toBeLessThanOrEqual(40 * 1024);

  if (rel.endsWith('.svg')) {
    const svg = readFileSync(full, 'utf8');
    expect(svg).toMatch(/<svg[\s>]/i);
    expect(svg).not.toMatch(/<script/i);
    expect(svg).not.toMatch(/\son[a-z]+\s*=/i);
    const urls = svg.match(/https?:\/\/[^\s"'<>)]+/gi) ?? [];
    const externalUrls = urls.filter((u) => !u.startsWith('http://www.w3.org/') && !u.startsWith('https://www.w3.org/'));
    expect(externalUrls, `${rel} external URLs`).toEqual([]);
  } else if (rel.endsWith('.png')) {
    const buf = readFileSync(full);
    expect(buf.subarray(0, 4).toString('binary')).toBe('\x89PNG');
    const height = buf.readUInt32BE(20);
    expect(height, `${rel} height >= 80`).toBeGreaterThanOrEqual(80);
  }
}

describe('머신 회사 로고 로컬 자산 검증', () => {
  it('모든 회사가 외부 주소가 아닌 /brands/ 로컬 파일 경로를 가진다', () => {
    expect(MACHINE_BRANDS.length).toBe(12);
    for (const b of MACHINE_BRANDS) {
      const url = brandLogoUrl(b);
      expect(url, `${b.id} logo`).toBeTruthy();
      expect(url!.startsWith('/brands/'), `${b.id} must be local /brands/`).toBe(true);
      expect(url).not.toMatch(/^https?:/i);
      expect('domain' in b).toBe(false);
    }
  });

  it('모든 /brands/ 파일(라이트·다크)이 실제 존재하고 40KB 이하이며, PNG는 높이 80px 이상이고 SVG는 안전하다', () => {
    const darkPlateBrands = new Set(['matrix', 'nautilus', 'precor']);
    for (const b of MACHINE_BRANDS) {
      assertLocalLogoFile(b.logo!, `${b.id} light`);
      if (darkPlateBrands.has(b.id)) {
        expect(b.logoDark, `${b.id} dark plate`).toBe(true);
      } else if (b.id !== 'technogym') {
        expect(b.logoDark, `${b.id} no plate`).toBeFalsy();
        expect(b.logoDarkSrc, `${b.id} logoDarkSrc`).toBeTruthy();
        assertLocalLogoFile(b.logoDarkSrc!, `${b.id} dark`);
      } else {
        expect(b.logoDark, 'technogym no white plate').toBeFalsy();
      }
    }
  });
});
