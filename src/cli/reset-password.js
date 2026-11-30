// Đặt lại mật khẩu khi không ai đăng nhập được (VD quên mật khẩu tài khoản quản lý duy nhất).
// Tạo mật khẩu tạm ngẫu nhiên, in ra màn hình; đăng nhập xong thì đổi ở trang Tài khoản (/account).
//
//   node src/cli/reset-password.js email@cua-ban.com        (trên server / trong terminal của Coolify)
//   node src/cli/reset-password.js                          (không ghi email = in danh sách tài khoản)
//
// Lưu ý: ADMIN_PASSWORD chỉ dùng lúc tạo tài khoản lần đầu, đổi biến đó không đổi được mật khẩu.
import crypto from 'node:crypto';
import { all, get, run } from '#db';
import { hashPassword } from '#modules/auth/auth.service.js';

const email = (process.argv[2] || '').trim().toLowerCase();

if (!email) {
  const users = await all('SELECT email, name, role FROM users ORDER BY id');
  console.info('Cách dùng: node src/cli/reset-password.js <email>\n\nCác tài khoản:');
  for (const u of users) console.info(`  ${u.email}  (${u.name}, ${u.role})`);
  process.exit(0);
}

const user = await get('SELECT id, name FROM users WHERE email = ?', [email]);
if (!user) {
  console.error(`Không có tài khoản nào với email "${email}". Chạy lệnh không kèm email để xem danh sách.`);
  process.exit(1);
}

const password = crypto.randomBytes(9).toString('base64url');
await run(`UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`, [
  await hashPassword(password),
  user.id,
]);

console.info(`Đã đặt lại mật khẩu cho ${user.name} (${email}).`);
console.info(`Mật khẩu tạm: ${password}`);
console.info('Đăng nhập rồi vào trang Tài khoản để đổi sang mật khẩu của bạn.');
process.exit(0);
