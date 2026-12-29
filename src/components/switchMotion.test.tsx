import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MarbleSwitch } from './MarbleSwitch';
import {
  applySwitchResistance,
  classifySwitchGesture,
  commitSwitchDrag,
  evalSwitchToggleProgress,
  shouldSuppressSwitchClick,
  stepSwitchSpring,
  SWITCH_CLICK_SUPPRESS_MS,
} from './switchMotion';

describe('MarbleSwitch 물리 움직임과 구조', () => {
  it('가운데(0.5)를 넘을 때 저항이 걸렸다가 넘어가며 단조 증가한다', () => {
    expect(applySwitchResistance(0)).toBe(0);
    expect(applySwitchResistance(0.5)).toBeCloseTo(0.5, 6);
    expect(applySwitchResistance(1)).toBe(1);
    // 0.5 전에는 손가락보다 뒤처지고(저항), 0.5를 넘으면 반대쪽으로 넘어감
    expect(applySwitchResistance(0.25)).toBeLessThan(0.25);
    expect(applySwitchResistance(0.75)).toBeGreaterThan(0.75);

    let prev = -1;
    for (let i = 0; i <= 100; i++) {
      const v = applySwitchResistance(i / 100);
      expect(v).toBeGreaterThan(prev);
      prev = v;
    }
  });

  it('드래그로 가운데를 넘기면 전환되고, 못 넘기면 되돌아온다', () => {
    expect(commitSwitchDrag(false, 0.51)).toBe(true);
    expect(commitSwitchDrag(false, 0.49)).toBe(false);
    expect(commitSwitchDrag(false, 0.5)).toBe(false);

    expect(commitSwitchDrag(true, 0.49)).toBe(false);
    expect(commitSwitchDrag(true, 0.51)).toBe(true);
    expect(commitSwitchDrag(true, 0.5)).toBe(true);
  });

  it('클릭 전환 곡선과 스프링 복귀가 도착 시 작게 한 번 되튄 뒤 안착한다', () => {
    expect(evalSwitchToggleProgress(0)).toBe(0);
    expect(evalSwitchToggleProgress(1)).toBeCloseTo(1, 6);
    // 도착 전후 한 번 1.0을 살짝 넘겼다가 안착
    const peak = Math.max(...Array.from({ length: 40 }, (_, i) => evalSwitchToggleProgress(i / 39)));
    expect(peak).toBeGreaterThan(1.02);
    expect(peak).toBeLessThan(1.1);

    let pos = 0.35;
    let vel = 0;
    let settled = false;
    for (let i = 0; i < 120; i++) {
      const step = stepSwitchSpring(pos, vel, 0, 1 / 60);
      pos = step.pos;
      vel = step.vel;
      if (step.settled) {
        settled = true;
        break;
      }
    }
    expect(settled).toBe(true);
    expect(pos).toBe(0);
  });

  it('진짜 checkbox에 role="switch"와 켜짐 옆 표시(.switch-lamp)를 유지한다', () => {
    const htmlOff = renderToStaticMarkup(
      <MarbleSwitch checked={false} onCheckedChange={() => {}} label="테스트 스위치" />,
    );
    expect(htmlOff).toContain('type="checkbox"');
    expect(htmlOff).toContain('role="switch"');
    expect(htmlOff).toContain('class="switch-input"');
    expect(htmlOff).toContain('class="switch-track"');
    expect(htmlOff).toContain('class="switch-knob"');
    expect(htmlOff).toContain('class="switch-lamp"');
    expect(htmlOff).toContain('data-checked="false"');

    const htmlOn = renderToStaticMarkup(
      <MarbleSwitch checked={true} onCheckedChange={() => {}} label="테스트 스위치" />,
    );
    expect(htmlOn).toContain('data-checked="true"');
    expect(htmlOn).toContain('checked=""');
  });

  it('세로 스크롤(|dy| > |dx|)은 수평 스위치 드래그로 진입하지 않고 분리 판정한다', () => {
    expect(classifySwitchGesture(1, 2)).toBe('pending');
    expect(classifySwitchGesture(2, 10)).toBe('vertical');
    expect(classifySwitchGesture(5, 14)).toBe('vertical');
    expect(classifySwitchGesture(10, 3)).toBe('horizontal');
    expect(classifySwitchGesture(4, 4)).toBe('horizontal');
  });

  it('드래그·세로 스크롤 직후 0ms보다 늦게 도착한 click도 억제 창 안에서는 차단한다', () => {
    const until = 1000 + SWITCH_CLICK_SUPPRESS_MS;
    expect(shouldSuppressSwitchClick(until, 1020)).toBe(true);
    expect(shouldSuppressSwitchClick(until, 1150)).toBe(true);
    expect(shouldSuppressSwitchClick(until, until)).toBe(false);
    expect(shouldSuppressSwitchClick(0, 1020)).toBe(false);
  });
});
