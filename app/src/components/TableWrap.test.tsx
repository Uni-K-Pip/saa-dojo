import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TableWrap } from './TableWrap';

// jsdom は大きさを計算しないので、枠と中身の幅を差し替える
function renderWithWidths(scrollWidth: number, clientWidth: number) {
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(scrollWidth);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(clientWidth);
  return render(
    <TableWrap>
      <table />
    </TableWrap>,
  );
}

describe('TableWrap', () => {
  it('表がはみ出すときは、枠をキーボードで選べる', () => {
    renderWithWidths(500, 300);
    expect(screen.getByRole('group', { name: '横にスクロールできる表' })).toHaveAttribute('tabindex', '0');
  });

  it('はみ出さないときは、Tab の止まる所を増やさない', () => {
    const { container } = renderWithWidths(300, 300);
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    expect(container.querySelector('.table-wrap')).not.toHaveAttribute('tabindex');
  });
});
