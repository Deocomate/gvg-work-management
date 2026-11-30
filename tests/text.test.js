import { test } from 'node:test';
import assert from 'node:assert/strict';
import { givenName } from '../src/lib/text.js';

test('tên gọi trên thẻ lịch tuần: hiểu cả tên viết "Họ Tên" lẫn "Tên Họ"', () => {
  // Tên viết ngược (tên trước, họ sau) như tài khoản trong app
  assert.equal(givenName('Nhài Phạm'), 'Nhài');
  assert.equal(givenName('Trang Vũ'), 'Trang');
  // Không có họ -> chữ cuối là tên gọi
  assert.equal(givenName('Minh Long'), 'Long');
  assert.equal(givenName('Thanh Mai'), 'Mai');
  assert.equal(givenName('Minh Hoàng'), 'Hoàng');
  // Họ tên đầy đủ kiểu thường
  assert.equal(givenName('Nguyễn Thị Hoa'), 'Hoa');
  assert.equal(givenName('Trần Lan'), 'Lan');
  assert.equal(givenName('Lê Văn Vũ'), 'Vũ');
  // Một chữ / trống
  assert.equal(givenName('An'), 'An');
  assert.equal(givenName('  '), '');
});
