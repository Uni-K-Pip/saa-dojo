import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { CidrExplore } from './CidrExplore';

it('ALB の使用中の数が空でも、CIDR の誤りと直すボタンを出す', async () => {
  const user = userEvent.setup();
  render(<CidrExplore />);
  await user.click(screen.getByRole('checkbox', { name: 'ALB の条件を確かめる' }));
  await user.clear(screen.getByRole('spinbutton', { name: '使用中のアドレス' }));
  const cidr = screen.getByRole('textbox', { name: 'CIDR' });
  await user.clear(cidr);
  await user.type(cidr, '10.0.0.1/24');
  expect(screen.queryByText('使用中のアドレスの数を入れてください。')).toBeNull();
  await user.click(screen.getByRole('button', { name: '直した値を入れる（10.0.0.0/24）' }));
  expect(cidr).toHaveValue('10.0.0.0/24');
  expect(screen.getByText('使用中のアドレスの数を入れてください。')).toBeVisible();
  expect(screen.queryByText(/条件を満たす/)).toBeNull();
});
