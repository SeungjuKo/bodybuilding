import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChunkErrorBoundary } from './ChunkErrorBoundary';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ChunkErrorBoundary 오프라인/청크 오류 복구 안내', () => {
  it('오프라인 상태에서 지연 청크 로드 실패 시 오프라인 안내와 홈 이동·다시 시도 버튼을 보여준다', () => {
    vi.stubGlobal('navigator', { onLine: false });
    const instance = new ChunkErrorBoundary({
      children: null,
      offlineMessage: '오프라인에서는 아직 열지 않은 석상 화면을 불러올 수 없습니다.',
      errorMessage: '석상 화면을 불러오지 못했습니다.',
      onRetry: () => {},
    });
    instance.state = ChunkErrorBoundary.getDerivedStateFromError(new Error('Unable to preload CSS'));

    const html = renderToStaticMarkup(
      <MemoryRouter>{instance.render()}</MemoryRouter>,
    );
    expect(html).toContain('오프라인에서는 아직 열지 않은 석상 화면을 불러올 수 없습니다.');
    expect(html).toContain('다시 시도');
    expect(html).toContain('href="/"');
  });

  it('온라인 상태에서 청크 로드 실패 시 일반 복구 안내를 보여준다', () => {
    vi.stubGlobal('navigator', { onLine: true });
    const instance = new ChunkErrorBoundary({
      children: null,
      offlineMessage: '오프라인에서는 아직 열지 않은 석상 화면을 불러올 수 없습니다.',
      errorMessage: '석상 화면을 불러오지 못했습니다.',
      onRetry: () => {},
    });
    instance.state = ChunkErrorBoundary.getDerivedStateFromError(new Error('Failed to fetch dynamically imported module'));

    const html = renderToStaticMarkup(
      <MemoryRouter>{instance.render()}</MemoryRouter>,
    );
    expect(html).toContain('석상 화면을 불러오지 못했습니다.');
    expect(html).toContain('다시 시도');
  });
});
