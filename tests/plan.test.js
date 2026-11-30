import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, postForm, csrfToken } from './helpers.js';
import { loginAs, loginAsAdmin } from './auth-helpers.js';
import { todayISO, addDays, weekDays } from '../src/lib/dates.js';
import { parseTimeRange } from '../src/modules/plan/plan.sync.js';

const { agent: admin } = await setup();
await loginAsAdmin(admin);
for (const [name, email] of [['Lê Mai', 'mai@test.local'], ['Trần Nam', 'nam@test.local']]) {
  await postForm(admin, '/staff', { name, email, role: 'member', password: 'mat-khau-123' }, { from: '/staff/new' });
}
const { agent: mai } = await setup();
await loginAs(mai, { email: 'mai@test.local', password: 'mat-khau-123' });
const { agent: nam } = await setup();
await loginAs(nam, { email: 'nam@test.local', password: 'mat-khau-123' });

const add = (agent, data) => postForm(agent, '/plan', data, { from: '/plan/new' });
const userId = async (name) => (await admin.get('/plan/new')).text.match(new RegExp(`<option value="(\\d+)"[^>]*>${name}<`))[1];
/** Thẻ của một nội dung trên bảng Idea bank hoặc Lưu trữ (cột nào — Lưu trữ là "posted", có link sửa không). */
const cardOf = async (agent, title, query = '') => {
  const page = (await agent.get(`/plan?dropped=1${query}`)).text + (await agent.get(`/plan/archive?${query.slice(1)}`)).text;
  const cols = page.split('data-plan-col="').slice(1);
  for (const col of cols) {
    const card = col.split('data-plan-row').slice(1).map((c) => c.split('</li>')[0]).find((c) => c.includes(title));
    if (card) return { column: col.slice(0, col.indexOf('"')), html: card, id: card.match(/\/plan\/(\d+)\//)?.[1] };
  }
  return null;
};
const idOf = async (title) => (await cardOf(admin, title)).id;
const today = todayISO();

test('menu có tab Plan; Idea bank trống thì có hướng dẫn; 3 tab: Idea bank, Lịch đăng, Lịch quay', async () => {
  const page = await mai.get('/plan');
  assert.equal(page.status, 200);
  assert.match(page.text, /href="\/plan"/);
  assert.match(page.text, /Kho ý tưởng đang trống/);
  assert.match(page.text, />Idea bank</);
  assert.match(page.text, />Lịch đăng</);
  assert.match(page.text, />Lịch quay</);
  assert.match(page.text, /href="\/plan\/archive"[^>]*aria-label="Lưu trữ"/);
  const archive = await mai.get('/plan/archive');
  assert.equal(archive.status, 200);
  assert.match(archive.text, /Lưu trữ đang trống/);
});

test('chưa đăng nhập -> về trang đăng nhập', async () => {
  const { agent } = await setup();
  const res = await agent.get('/plan');
  assert.equal(res.status, 302);
  assert.match(res.headers.location, /\/login/);
});

test('thêm ý tưởng không ngày -> nằm ở cột "Mới"; tìm không dấu, lọc brand', async () => {
  const res = await add(mai, { title: 'Hậu trường nung gốm', brand: 'Vũ Gia', topic: 'VG – Xưởng & nghệ nhân', description: 'Hook: lò 1200 độ' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/plan');

  const card = await cardOf(nam, 'Hậu trường nung gốm');
  assert.equal(card.column, 'idea');
  assert.match(card.html, /Vũ Gia/);
  assert.match((await nam.get('/plan?q=hau+truong+nung')).text, /Hậu trường nung gốm/);
  assert.doesNotMatch((await nam.get('/plan?q=khong+co')).text, /Hậu trường nung gốm/);
  assert.doesNotMatch((await nam.get('/plan?brand=GSXD')).text, /Hậu trường nung gốm/);
});

test('thiếu tên, link sai, ngày đăng trước ngày quay -> báo lỗi, giữ dữ liệu, mở đúng phần', async () => {
  const noTitle = await add(mai, { title: ' ', description: 'Giữ lại nội dung này' });
  assert.equal(noTitle.status, 422);
  assert.match(noTitle.text, /Vui lòng nhập tên ý tưởng/);
  assert.match(noTitle.text, /Giữ lại nội dung này/);

  // Link bài đăng không phải http(s) -> từ chối (chặn link "javascript:")
  assert.equal((await add(mai, { title: 'X', post_url: 'javascript:alert(1)' })).status, 422);

  const badDates = await add(mai, { title: 'X', shoot_date: addDays(today, 3), post_date: today });
  assert.equal(badDates.status, 422);
  assert.match(badDates.text, /Ngày đăng phải sau hoặc cùng ngày quay/);

  const bad = await add(mai, { title: 'X', brand: 'Hãng khác' });
  assert.equal(bad.status, 422);
  assert.match(bad.text, /Brand không hợp lệ/);
});

test('form gọn: ý tưởng mới chỉ mở phần chính; bấm + ở một ngày -> điền sẵn ngày đăng', async () => {
  const blank = (await mai.get('/plan/new')).text;
  assert.doesNotMatch(blank, /plan-fold" open/);
  const day = addDays(today, 2);
  const page = (await mai.get(`/plan/new?post_date=${day}`)).text;
  assert.match(page, new RegExp(`name="post_date" type="date" value="${day}"`));
  assert.doesNotMatch(page, /plan-fold" open/); // ngày đăng ở phần chính, không cần mở phần nào
});

test('chỉ 3 bước Mới → Đã chọn → Đã xong; ý tưởng Mới gắn ngày -> Đã chọn', async () => {
  const board = (await mai.get('/plan')).text;
  assert.doesNotMatch(board, /Đã viết kịch bản|Đã lên lịch|Đã quay/);
  const id = await idOf('Hậu trường nung gốm');
  assert.match((await cardOf(mai, 'Hậu trường nung gốm')).html, /Chọn/);

  const edit = await postForm(mai, `/plan/${id}`, { title: 'Hậu trường nung gốm', status: 'idea', post_date: today }, { from: `/plan/${id}/edit` });
  assert.equal(edit.status, 302);
  assert.equal(edit.headers.location, `/plan/weeks?kind=post&week=${today}`);
  assert.equal((await cardOf(mai, 'Hậu trường nung gốm')).column, 'selected');
  assert.match((await cardOf(mai, 'Hậu trường nung gốm')).html, />\s*Xong\s*</);
  assert.match((await cardOf(mai, 'Hậu trường nung gốm')).html, /Đăng \d{2}\/\d{2}\/\d{4}/);
  // Đã chọn mà chưa có ngày đăng -> ghi rõ
  await add(mai, { title: 'Chọn rồi chưa có ngày', status: 'selected' });
  assert.match((await cardOf(mai, 'Chọn rồi chưa có ngày')).html, /Chưa có ngày đăng/);
  assert.doesNotMatch((await cardOf(mai, 'Hậu trường nung gốm')).html, /Chưa có ngày đăng/);
  // Cột Đã chọn chia theo tuần đăng: tuần sớm trước, nhóm "Chưa có ngày đăng" cuối cùng
  await add(mai, { title: 'Đăng tuần sau nữa', post_date: '2026-11-25' });
  await add(mai, { title: 'Đăng tuần 2 tháng 11', post_date: '2026-11-12' });
  const selectedCol = (await mai.get('/plan')).text.split('data-plan-col="selected"')[1].split('data-plan-col=')[0];
  const weeks = selectedCol.split('data-plan-week').slice(1);
  const weekOf = (title) => weeks.find((w) => w.includes(title));
  assert.match(weekOf('Đăng tuần 2 tháng 11'), /Tuần 2 \(tháng 11\)[\s\S]*09\/11 – 15\/11\/2026/);
  assert.match(weekOf('Đăng tuần sau nữa'), /Tuần 4 \(tháng 11\)/);
  assert.ok(weeks.indexOf(weekOf('Đăng tuần 2 tháng 11')) < weeks.indexOf(weekOf('Đăng tuần sau nữa')));
  assert.match(weeks.at(-1), /Chưa có ngày đăng[\s\S]*Chọn rồi chưa có ngày/);

  // Xong -> rời bảng Idea bank, vào Lưu trữ (có nút Mở lại)
  await postForm(mai, `/plan/${id}/status`, { status: 'posted', back: '/plan' }, { from: '/plan' });
  assert.match((await mai.get('/plan')).text, /chuyển vào Lưu trữ/);
  assert.doesNotMatch((await mai.get('/plan?dropped=1')).text, /Hậu trường nung gốm/);
  assert.doesNotMatch((await mai.get('/plan')).text, /data-plan-col="posted"/);
  const archived = await mai.get('/plan/archive?q=hau truong');
  assert.match(archived.text, /Hậu trường nung gốm[\s\S]*Mở lại/);
  assert.doesNotMatch((await mai.get('/plan/archive?q=khong-co-gi')).text, /Hậu trường nung gốm/);
  await postForm(mai, `/plan/${id}/status`, { status: 'selected', back: '/plan/archive' }, { from: '/plan/archive' });
  assert.equal((await cardOf(mai, 'Hậu trường nung gốm')).column, 'selected');
  await postForm(mai, `/plan/${id}/status`, { status: 'posted', back: '/plan' }, { from: '/plan' });
  assert.equal((await cardOf(mai, 'Hậu trường nung gốm')).column, 'posted');
  // Bước cũ không còn nhận
  await postForm(mai, `/plan/${id}/status`, { status: 'filmed', back: '/plan' }, { from: '/plan' });
  assert.equal((await cardOf(mai, 'Hậu trường nung gốm')).column, 'posted');

  const bad = await postForm(mai, `/plan/${id}/status`, { status: 'hack' }, { from: '/plan' });
  assert.equal(bad.status, 302);
});

test('Lịch đăng và Lịch quay tách riêng, mỗi brand một hàng; đặt tên tuần như Sheet; cảnh báo', async () => {
  // Tuần thuộc tháng chứa ngày Thứ 5
  assert.match((await mai.get('/plan/weeks?week=2026-11-04')).text, /Tuần 1 \(tháng 11\)[\s\S]*02\/11 – 08\/11\/2026/);
  assert.match((await mai.get('/plan/weeks?week=2026-10-28')).text, /Tuần 5 \(tháng 10\)[\s\S]*26\/10 – 01\/11\/2026/);
  assert.equal((await mai.get('/plan/weeks?week=abc&kind=xyz&brand=zzz')).status, 200);

  const namId = await userId('Trần Nam');
  const base = { owner_id: namId, shoot_time: '15h00 - 15h30' };
  await add(admin, { ...base, title: 'Quay ở xưởng', brand: 'GSXD', shoot_date: '2026-12-01', post_date: '2026-12-02', location: 'Xưởng' });
  await add(admin, { ...base, title: 'Quay ở số 18', brand: 'Klayy', shoot_date: '2026-12-01', post_date: '2026-12-10', location: '18' });
  await add(admin, { title: 'Chưa quay gì', brand: 'Vũ Gia', post_date: '2026-12-03' });

  // Lịch đăng: chỉ bài đăng, theo hàng brand
  const posts = (await mai.get('/plan/weeks?kind=post&week=2026-12-01')).text;
  const lane = (html, brand) => html.split(`data-plan-brand="${brand}"`)[1].split('data-plan-brand=')[0];
  const dec3 = lane(posts, 'Vũ Gia').split('data-plan-day="2026-12-03"')[1];
  assert.match(dec3, /Chưa quay gì/);
  assert.match(dec3, /plan-flag">Chưa có ngày quay/);
  assert.doesNotMatch(posts, /Chưa có giờ|TikTok/); // lịch đăng không ghi giờ, không ghi nền tảng
  assert.match(lane(posts, 'GSXD'), /Quay ở xưởng/);
  assert.doesNotMatch(lane(posts, 'GSXD'), /Chưa quay gì/);
  assert.doesNotMatch(posts, /Quay 15:00/); // không lẫn buổi quay
  assert.match(posts, /chưa có ngày quay/);
  assert.doesNotMatch(posts, /Quay ở số 18/); // đăng 10/12, tuần sau

  // Lịch quay: chỉ buổi quay, có giờ + địa điểm, cảnh báo trùng giờ, danh sách cần chốt ngày quay
  const shoots = (await mai.get('/plan/weeks?kind=shoot&week=2026-12-01')).text;
  assert.match(lane(shoots, 'GSXD'), /15:00–15:30[\s\S]*Quay ở xưởng[\s\S]*Xưởng/);
  assert.match(lane(shoots, 'Klayy'), /Quay ở số 18/);
  assert.match(shoots, /plan-flag-red[^>]*>Trùng giờ/); // Nam bị xếp 2 nơi cùng giờ
  assert.match(shoots, /trùng giờ quay/);
  assert.doesNotMatch(shoots.split('data-plan-unshot')[0], /Chưa quay gì/);
  assert.match(shoots.split('data-plan-unshot')[1], /Chưa quay gì/);

  // Lọc 1 brand
  const onlyKlayy = (await mai.get('/plan/weeks?kind=shoot&brand=Klayy&week=2026-12-01')).text;
  assert.match(onlyKlayy, /Quay ở số 18/);
  assert.doesNotMatch(onlyKlayy, /Quay ở xưởng/);
  // + ở hàng brand -> form chọn sẵn brand và ngày quay
  assert.match(onlyKlayy, /\/plan\/new\?shoot_date=2026-12-01&amp;brand=Klayy|\/plan\/new\?shoot_date=2026-12-01&brand=Klayy/);
  const prefilled = (await mai.get('/plan/new?shoot_date=2026-12-01&brand=Klayy')).text;
  assert.match(prefilled, /<option value="Klayy" selected>/);

  // Tháng: cũng tách đăng / quay và lọc brand
  const monthPosts = (await mai.get('/plan/calendar?kind=post&month=2026-12')).text;
  assert.match(monthPosts, /Chưa quay gì/);
  assert.match(monthPosts.split('data-plan-day="2026-12-01"')[1].split('data-plan-day=')[0], /^((?!Quay ở xưởng)[\s\S])*$/);
  assert.match((await mai.get('/plan/calendar?kind=shoot&month=2026-12')).text, /Quay ở xưởng/);
  assert.doesNotMatch((await mai.get('/plan/calendar?kind=shoot&month=2026-12&brand=Klayy')).text, /Quay ở xưởng/);
});

test('đồng bộ sang lịch làm việc: người phụ trách có việc Quay + Đăng; đổi ở Plan thì lịch đổi theo', async () => {
  const namId = await userId('Trần Nam');
  const maiId = await userId('Lê Mai');
  const res = await add(admin, {
    title: 'Mở lò vẽ vàng', owner_id: namId, shoot_date: '2026-12-14', shoot_time: '9h30 - 11h', location: 'Xưởng',
    props: 'Đèn, chân máy', post_date: '2026-12-16', script: 'https://docs.google.com/document/d/abc',
  });
  assert.equal(res.status, 302);

  const shootDay = (await nam.get('/today?date=2026-12-14')).text;
  assert.match(shootDay, /🎬 Quay: Mở lò vẽ vàng/);
  assert.match(shootDay, /09:30[\s\S]*11:00/);
  assert.match(shootDay, /📍 Địa điểm: Xưởng/);
  assert.match(shootDay, /Đèn, chân máy/);
  assert.match(shootDay, /docs\.google\.com\/document\/d\/abc/);
  assert.match(shootDay, />Plan</);
  // Bấm thẻ việc Quay trên lịch tuần -> popup chi tiết nội dung Plan
  const planId = shootDay.match(/href="\/plan\/(\d+)\?back=[^"]*" data-plan-detail class="wk-title"/)?.[1];
  assert.ok(planId, 'thẻ việc từ Plan mở popup Plan');
  assert.match((await nam.get(`/plan/${planId}?modal=1`)).text, /Mở lò vẽ vàng/);
  // Việc từ Plan mang brand của nội dung -> lọc brand ở trang chủ được
  assert.doesNotMatch(shootDay, /Brand: /);
  // "Xem ở Plan" mở trang xem chi tiết, không mở thẳng form sửa
  assert.match(shootDay, /href="\/plan\/\d+\?back=[^"]*"[^>]*>Xem ở Plan/);
  assert.doesNotMatch(shootDay, /\/plan\/\d+\/edit[^"]*"[^>]*>Xem ở Plan/);
  const postDay = (await nam.get('/today?date=2026-12-16')).text;
  assert.match(postDay, /📤 Đăng: Mở lò vẽ vàng/);
  assert.doesNotMatch(postDay, /Kênh: TikTok/);

  // Không sửa/xoá trực tiếp trên lịch — chuyển sang Plan
  const taskId = shootDay.match(/\/tasks\/(\d+)\/status/)[1];
  const editLink = await admin.get(`/tasks/${taskId}/edit`);
  assert.equal(editLink.status, 302);
  assert.match(editLink.headers.location, /^\/plan\/\d+\/edit$/);
  assert.equal((await postForm(admin, `/tasks/${taskId}/delete`, {}, { from: '/today' })).status, 403);

  // Đổi ngày quay + giao cho Mai -> việc chuyển ngày, chuyển người
  const id = await idOf('Mở lò vẽ vàng');
  await postForm(admin, `/plan/${id}`, { title: 'Mở lò vẽ vàng', owner_id: maiId, shoot_date: '2026-12-15', post_date: '2026-12-16', status: 'selected' }, { from: `/plan/${id}/edit` });
  assert.doesNotMatch((await nam.get('/today?date=2026-12-14')).text, /Mở lò vẽ vàng/);
  assert.match((await mai.get('/today?date=2026-12-15')).text, /🎬 Quay: Mở lò vẽ vàng/);
  assert.doesNotMatch((await mai.get('/today?date=2026-12-15')).text, /09:30/); // bỏ khung giờ -> cả ngày

  // Bỏ ngày quay -> việc quay biến mất, việc đăng còn
  await postForm(admin, `/plan/${id}`, { title: 'Mở lò vẽ vàng', owner_id: maiId, post_date: '2026-12-16', status: 'selected' }, { from: `/plan/${id}/edit` });
  assert.doesNotMatch((await mai.get('/today?date=2026-12-15')).text, /🎬 Quay: Mở lò vẽ vàng/);
  assert.match((await mai.get('/today?date=2026-12-16')).text, /📤 Đăng: Mở lò vẽ vàng/);
});

test('người quay và người đăng riêng: việc Quay / Đăng lên lịch của từng người; trống thì theo người phụ trách', async () => {
  const namId = await userId('Trần Nam');
  const maiId = await userId('Lê Mai');
  const form = (await admin.get('/plan/new')).text;
  assert.match(form, /name="shooter_id"/);
  assert.match(form, /name="poster_id"/);

  await add(admin, { title: 'Tách người quay đăng', owner_id: namId, shooter_id: maiId, shoot_date: '2026-12-21', post_date: '2026-12-29' });
  const id = await idOf('Tách người quay đăng');
  assert.match((await mai.get('/today?date=2026-12-21')).text, /🎬 Quay: Tách người quay đăng/);
  assert.doesNotMatch((await nam.get('/today?date=2026-12-21')).text, /Tách người quay đăng/);
  // Chưa chọn người đăng -> người phụ trách đăng
  assert.match((await nam.get('/today?date=2026-12-29')).text, /📤 Đăng: Tách người quay đăng/);
  assert.doesNotMatch((await mai.get('/today?date=2026-12-29')).text, /Tách người quay đăng/);

  // Trang chi tiết ghi rõ ai quay, ai đăng
  const detail = (await mai.get(`/plan/${id}`)).text;
  assert.match(detail, /Người quay<\/dt><dd>Lê Mai/);
  assert.match(detail, /Người đăng<\/dt><dd>Trần Nam <span[^>]*>\(phụ trách\)/);

  // Đổi: Nam quay, Mai đăng, bỏ người phụ trách -> việc vẫn có người làm
  await postForm(admin, `/plan/${id}`, { title: 'Tách người quay đăng', shooter_id: namId, poster_id: maiId, shoot_date: '2026-12-21', post_date: '2026-12-29', status: 'selected' }, { from: `/plan/${id}/edit` });
  assert.match((await nam.get('/today?date=2026-12-21')).text, /🎬 Quay: Tách người quay đăng/);
  assert.doesNotMatch((await mai.get('/today?date=2026-12-21')).text, /Tách người quay đăng/);
  assert.match((await mai.get('/today?date=2026-12-29')).text, /📤 Đăng: Tách người quay đăng/);
  assert.doesNotMatch((await nam.get('/today?date=2026-12-29')).text, /Tách người quay đăng/);

  // Người đăng tick Xong -> Plan "Đã xong"
  const postDay = (await mai.get('/today?date=2026-12-29')).text;
  const taskId = postDay.match(/\/tasks\/(\d+)\/status/)[1];
  await postForm(mai, `/tasks/${taskId}/status`, { status: 'done' }, { from: '/today?date=2026-12-29' });
  assert.match((await admin.get(`/plan/${id}`)).text, /Đã xong/);
  // Lọc theo người ở Idea bank / Lưu trữ tính cả người quay, người đăng
  assert.match((await admin.get(`/plan/archive?owner=${maiId}`)).text, /Tách người quay đăng/);
});

test('đồng bộ 2 chiều: tick xong việc trên lịch -> Plan đổi bước; Bỏ / xoá ở Plan -> việc biến mất', async () => {
  const namId = await userId('Trần Nam');
  await add(admin, { title: 'Bình hút lộc', owner_id: namId, shoot_date: '2026-12-21', post_date: '2026-12-23' });
  const id = await idOf('Bình hút lộc');
  // id việc trong danh sách của ngày (bỏ qua dải 7 ngày phía trên)
  const taskOf = async (date) =>
    (await nam.get(`/today?date=${date}`)).text.match(/<h3[^>]*>[^<]*Bình hút lộc<\/h3>[\s\S]*?\/tasks\/(\d+)\/status/)[1];

  // Tick xong việc quay: Plan giữ "Đã chọn", việc quay vẫn xong
  await postForm(nam, `/tasks/${await taskOf('2026-12-21')}/status`, { status: 'done' }, { from: '/today' });
  assert.equal((await cardOf(admin, 'Bình hút lộc')).column, 'selected');
  assert.match((await nam.get('/today?date=2026-12-21')).text, /🎬 Quay: Bình hút lộc[\s\S]*?Mở lại/);

  await postForm(nam, `/tasks/${await taskOf('2026-12-23')}/status`, { status: 'done' }, { from: '/today' });
  assert.equal((await cardOf(admin, 'Bình hút lộc')).column, 'posted');

  // Mở lại việc đăng -> Plan lùi về Đã chọn, việc quay vẫn xong
  await postForm(nam, `/tasks/${await taskOf('2026-12-23')}/status`, { status: 'todo' }, { from: '/today' });
  assert.equal((await cardOf(admin, 'Bình hút lộc')).column, 'selected');
  assert.match((await nam.get('/today?date=2026-12-21')).text, /🎬 Quay: Bình hút lộc[\s\S]*?Mở lại/);

  // Đổi trạng thái ở Plan -> việc trên lịch xong theo
  await postForm(admin, `/plan/${id}/status`, { status: 'posted' }, { from: '/plan' });
  assert.match((await nam.get('/today?date=2026-12-23')).text, /📤 Đăng: Bình hút lộc[\s\S]*?Mở lại/);

  await postForm(admin, `/plan/${id}/status`, { status: 'dropped' }, { from: '/plan' });
  assert.doesNotMatch((await nam.get('/today?date=2026-12-21')).text, /Bình hút lộc/);
  assert.equal((await cardOf(admin, 'Bình hút lộc')).column, 'dropped');

  await postForm(admin, `/plan/${id}/status`, { status: 'selected' }, { from: '/plan' });
  assert.match((await nam.get('/today?date=2026-12-21')).text, /Bình hút lộc/);
  await postForm(admin, `/plan/${id}/delete`, {}, { from: '/plan' });
  assert.doesNotMatch((await nam.get('/today?date=2026-12-21')).text, /Bình hút lộc/);
});

test('On hold: giữ ngày nhưng gỡ khỏi mọi lịch; "Tiếp tục" đưa về Đã chọn và lịch hiện lại', async () => {
  const namId = await userId('Trần Nam');
  const title = 'Ngói men tạm dừng';
  await add(admin, { title, brand: 'GSXD', owner_id: namId, shoot_date: '2026-12-14', post_date: '2026-12-17' });
  const id = await idOf(title);
  const visibleEverywhere = async () => {
    const pages = await Promise.all([
      nam.get('/today?date=2026-12-14'),
      admin.get('/today?date=2026-12-17&user=all&tab=dang'),
      admin.get('/today?date=2026-12-14&user=all&tab=quay'),
      admin.get('/plan/weeks?kind=post&week=2026-12-14'),
      admin.get('/plan/calendar?kind=shoot&month=2026-12'),
    ]);
    return pages.map((p) => p.text.includes(title));
  };
  assert.deepEqual(await visibleEverywhere(), [true, true, true, true, true]);

  await postForm(admin, `/plan/${id}/status`, { status: 'on_hold' }, { from: '/plan' });
  const card = await cardOf(admin, title);
  assert.equal(card.column, 'on_hold');
  assert.match(card.html, /Tiếp tục/);
  assert.deepEqual(await visibleEverywhere(), [false, false, false, false, false]);
  // Ngày vẫn giữ nguyên
  assert.match((await admin.get(`/plan/${id}`)).text, /17\/12\/2026/);

  await postForm(admin, `/plan/${id}/status`, { status: 'selected' }, { from: '/plan' });
  assert.equal((await cardOf(admin, title)).column, 'selected');
  assert.deepEqual(await visibleEverywhere(), [true, true, true, true, true]);
});

test('đọc khung giờ quay gõ tự do', () => {
  assert.deepEqual(parseTimeRange('15h00 - 15h30'), { start: '15:00', end: '15:30' });
  assert.deepEqual(parseTimeRange('9h - 11h'), { start: '09:00', end: '11:00' });
  assert.deepEqual(parseTimeRange('13:00-15:00'), { start: '13:00', end: '15:00' });
  assert.deepEqual(parseTimeRange('9h30'), { start: '09:30', end: null });
  assert.deepEqual(parseTimeRange('sáng'), { start: null, end: null });
  assert.deepEqual(parseTimeRange('25h'), { start: null, end: null });
});

test('quyền: người khác không sửa/xoá được; người phụ trách sửa được, không xoá được', async () => {
  await add(mai, { title: 'Ý tưởng của Mai' });
  const id = await idOf('Ý tưởng của Mai');
  assert.ok(!(await cardOf(nam, 'Ý tưởng của Mai')).id); // Nam không thấy link sửa
  assert.equal((await nam.get(`/plan/${id}/edit`)).status, 403);
  assert.equal((await postForm(nam, `/plan/${id}`, { title: 'Hack' }, { from: '/plan' })).status, 403);
  assert.equal((await postForm(nam, `/plan/${id}/status`, { status: 'dropped' }, { from: '/plan' })).status, 403);
  assert.equal((await postForm(nam, `/plan/${id}/delete`, {}, { from: '/plan' })).status, 403);

  const namId = await userId('Trần Nam');
  await postForm(admin, `/plan/${id}`, { title: 'Ý tưởng của Mai', owner_id: namId }, { from: `/plan/${id}/edit` });
  assert.equal((await nam.get(`/plan/${id}/edit`)).status, 200);
  assert.doesNotMatch((await nam.get(`/plan/${id}/edit`)).text, /Xoá nội dung này/);
  assert.equal((await postForm(nam, `/plan/${id}`, { title: 'Ý tưởng của Mai (bản Nam)' }, { from: '/plan' })).status, 302);
  assert.equal((await postForm(nam, `/plan/${id}/delete`, {}, { from: '/plan' })).status, 403);

  // Người tạo xoá được; id lạ -> 404
  assert.equal((await postForm(mai, `/plan/${id}/delete`, {}, { from: '/plan' })).status, 302);
  assert.equal(await cardOf(admin, 'bản Nam'), null);
  assert.equal((await admin.get('/plan/99999/edit')).status, 404);
  assert.equal((await admin.get('/plan/abc/edit')).status, 404);
});

test('bấm tiêu đề xem chi tiết (ai cũng xem được); nút Sửa riêng chỉ hiện khi có quyền', async () => {
  await add(mai, { title: 'Chọn thợ lợp ra sao', description: 'Hook: mái ngói đẹp nhờ thợ giỏi', brand: 'GSXD' });
  const id = await idOf('Chọn thợ lợp ra sao');
  const card = await cardOf(mai, 'Chọn thợ lợp ra sao');
  assert.match(card.html, new RegExp(`href="/plan/${id}\\?back=[^"]*" data-plan-detail`));
  assert.match(card.html, new RegExp(`href="/plan/${id}/edit`));

  const own = await mai.get(`/plan/${id}`);
  assert.equal(own.status, 200);
  assert.match(own.text, /Hook: mái ngói đẹp nhờ thợ giỏi/);
  assert.match(own.text, new RegExp(`href="/plan/${id}/edit[^"]*" class="btn-primary btn-sm">Sửa<`));
  assert.doesNotMatch(own.text, /<form[^>]*action="\/plan\/\d+"/); // chỉ xem, không có form sửa

  const other = await nam.get(`/plan/${id}?modal=1`);
  assert.equal(other.status, 200);
  assert.doesNotMatch(other.text, /<html/); // popup: không layout
  assert.match(other.text, /Chọn thợ lợp ra sao/);
  assert.doesNotMatch(other.text, /\/edit/);
  assert.doesNotMatch((await cardOf(nam, 'Chọn thợ lợp ra sao')).html, /\/edit/);
  assert.equal((await admin.get('/plan/99999')).status, 404);
});

test('link quay lại không cho trỏ ra ngoài app; chữ "javascript:" không thành link', async () => {
  const res = await add(mai, { title: 'Ý tưởng an toàn', back: 'https://evil.example', reference_url: 'javascript:alert(1)' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, '/plan');
  assert.doesNotMatch((await mai.get('/plan')).text, /href="javascript:/);
});

test('nhập từ Google Sheet cũ: chỉ quản lý, khớp tên, lên lịch làm việc, bấm lại không trùng, bổ sung link còn thiếu', async () => {
  assert.doesNotMatch((await mai.get('/plan')).text, /Nhập từ Sheet/);
  assert.equal((await postForm(mai, '/plan/import-sheet', {}, { from: '/plan' })).status, 403);

  // "Nhài" trong Sheet -> tạo tài khoản trước để việc quay vào lịch của chị
  await postForm(admin, '/staff', { name: 'Phạm Nhài', email: 'nhai@test.local', role: 'member', password: 'mat-khau-123' }, { from: '/staff/new' });
  const { agent: nhai } = await setup();
  await loginAs(nhai, { email: 'nhai@test.local', password: 'mat-khau-123' });

  // Nội dung đã nhập từ bản cũ (link tham khảo mới là chữ) -> nhập lại thì có link thật, không tạo bản trùng, giữ ghi chú đã sửa
  await add(mai, { title: 'Mở lò vẽ vàng', reference_url: 'Lò vàng Vạn An Lộc', note: 'Ghi chú sửa trong app' });

  assert.equal((await postForm(admin, '/plan/import-sheet', {}, { from: '/plan' })).status, 302);
  const flash = (await admin.get('/plan')).text;
  assert.match(flash, /Đã nhập \d+ nội dung mới từ Google Sheet, bổ sung link\/kịch bản cho 1 nội dung đã có/);
  assert.match(flash, /Chưa có tài khoản: .*Long/);

  // Lịch đăng xếp lại 10/11: Vũ Gia cách ngày từ 11/11 (Video men lam đầu tiên), GSXD cách ngày từ 10/11
  const tuan2 = (await admin.get(`/plan/weeks?week=2026-11-09`)).text;
  assert.match(tuan2, /Video men lam/);
  assert.match(tuan2, /Đất sét thành ngói âm dương/);
  assert.equal((await cardOf(admin, 'Giới thiệu xưởng')).column, 'selected');
  const loVang = (await cardOf(admin, 'gomsucaocap.vananloc/video/7598477484430085396'));
  assert.ok(loVang, 'thẻ "Mở lò vẽ vàng" có link TikTok thật');
  assert.match((await admin.get(`/plan/${loVang.id}`)).text, /Ghi chú sửa trong app/);
  // Nội dung mới nhập: link thật (không còn là chữ "Kịch bản GVG - Mai")
  const kiemTra = await cardOf(admin, 'Kiểm tra sản phẩm trước khi vẽ vàng');
  assert.match(kiemTra.html, /href="https:\/\/docs\.google\.com\/spreadsheets\/d\/1EGnOy3vv1cB7JY1ADDl9n500eH8tyOuRmZ9oJmjzh1M/);
  assert.match(kiemTra.html, /Kịch bản: Lê Mai/);
  // Video GSXD có kịch bản viết sẵn: popup chi tiết hiện đủ kịch bản, giữ xuống dòng
  const moLo = await cardOf(admin, 'Mở lò 1.300°C');
  const moLoDetail = (await admin.get(`/plan/${moLo.id}`)).text;
  assert.match(moLoDetail, /data-plan-script>~35s · quay tại xưởng[\s\S]*FOOTAGE: Quay mới dỡ lò 03\/11/);
  // Ngày đăng ở tuần khác -> lịch tuần không hiện thẻ Quay, nhưng chi tiết ngày quay vẫn có (kèm giờ)
  assert.match((await nhai.get('/today?date=2026-10-26')).text.split('id="day-tasks"')[1], /15:00[\s\S]*🎬 Quay: Video men lam/);

  const count = (await admin.get('/plan?dropped=1')).text.split('data-plan-row').length;
  await postForm(admin, '/plan/import-sheet', {}, { from: '/plan' });
  assert.match((await admin.get('/plan')).text, /Đã nhập 0 nội dung mới từ Google Sheet \(bỏ qua/);
  assert.equal((await admin.get('/plan?dropped=1')).text.split('data-plan-row').length, count);
});

test('lịch tuần mặc định là tuần này', async () => {
  const page = (await mai.get('/plan/weeks')).text;
  assert.match(page, new RegExp(`data-plan-day="${weekDays(today)[0]}"`));
});

test('form thêm ý tưởng có sẵn ô Link tham khảo ở phần chính (không phải mở thêm)', async () => {
  const page = (await mai.get('/plan/new')).text;
  const main = page.split('<details')[0];
  assert.match(main, /name="reference_url"/);
  assert.match(main, /Link tham khảo/);
});

test('lịch tuần: brand không có nội dung thì ẩn hẳn; tuần trống báo một dòng; không báo quá ngày đăng', async () => {
  const shoots = (await mai.get('/plan/weeks?kind=shoot&week=2026-12-01')).text;
  assert.match(shoots, /data-plan-brand="GSXD"/);
  assert.doesNotMatch(shoots, /data-plan-brand="Vũ Gia"/); // Vũ Gia chỉ có bài đăng, không có buổi quay tuần này
  assert.doesNotMatch(shoots, /Chưa có nội dung trong tuần này/);

  const empty = (await mai.get('/plan/weeks?kind=shoot&week=2030-01-07')).text;
  assert.doesNotMatch(empty, /data-plan-brand=/);
  assert.match(empty, /Tuần này chưa có buổi quay nào/);

  await add(admin, { title: 'Bài đăng hôm qua', brand: 'Vũ Gia', post_date: addDays(today, -1) });
  const posts = (await mai.get(`/plan/weeks?kind=post&week=${addDays(today, -1)}`)).text;
  assert.match(posts, /Bài đăng hôm qua/);
  assert.doesNotMatch(posts, /quá ngày đăng|⏰/i);
});

test('form không còn ô giờ đăng và chọn nền tảng; thẻ Idea bank không ghi nền tảng', async () => {
  const form = (await mai.get('/plan/new')).text;
  assert.doesNotMatch(form, /name="post_time"/);
  assert.doesNotMatch(form, /name="platform"/);
  await add(mai, { title: 'Ý tưởng không nền tảng' });
  assert.doesNotMatch((await cardOf(mai, 'Ý tưởng không nền tảng')).html, /TikTok/);
});

test('lịch đăng / lịch quay: không ghi người phụ trách, có mô tả kịch bản; form có ô Mô tả kịch bản ở phần chính', async () => {
  assert.match((await mai.get('/plan/new')).text.split('<details')[0], /Mô tả kịch bản/);
  const namId = await userId('Trần Nam');
  await add(admin, {
    title: 'Series mở kiện', brand: 'GSXD', owner_id: namId, shoot_date: '2027-01-05', post_date: '2027-01-07',
    description: 'Hook: mở ngẫu hứng 5 thùng ngói', script: 'https://docs.google.com/document/d/xyz',
  });
  for (const kind of ['post', 'shoot']) {
    const page = (await mai.get(`/plan/weeks?kind=${kind}&week=2027-01-05`)).text;
    const lane = page.split('data-plan-brand="GSXD"')[1];
    assert.match(lane, /Hook: mở ngẫu hứng 5 thùng ngói/);
    assert.match(lane, /href="https:\/\/docs.google.com\/document\/d\/xyz"/);
    assert.doesNotMatch(lane, /Trần Nam|Chưa giao/);
  }
  const month = (await mai.get('/plan/calendar?kind=post&month=2027-01')).text.split('data-plan-agenda')[1];
  assert.match(month, /Hook: mở ngẫu hứng/);
  assert.doesNotMatch(month, /Trần Nam/);
});

test('form không còn Loại video / Tuyến nội dung; sửa nội dung cũ vẫn giữ giá trị đã có', async () => {
  const form = (await mai.get('/plan/new')).text;
  assert.doesNotMatch(form, /name="video_type"|name="topic"|Loại video|Tuyến nội dung/);
  assert.doesNotMatch((await mai.get('/plan')).text, /Mọi tuyến nội dung/);

  await add(mai, { title: 'Ý tưởng có tuyến cũ', topic: 'VG – Xưởng & nghệ nhân', video_type: 'A – Phức tạp' });
  const id = (await cardOf(mai, 'Ý tưởng có tuyến cũ')).id;
  await postForm(mai, `/plan/${id}`, { title: 'Ý tưởng có tuyến cũ (sửa)' }, { from: `/plan/${id}/edit` });
  assert.match((await mai.get('/plan?q=xuong+nghe+nhan')).text, /Ý tưởng có tuyến cũ \(sửa\)/); // tuyến cũ vẫn còn (tìm được)
  assert.doesNotMatch((await cardOf(mai, 'tuyến cũ (sửa)')).html, /A – Phức tạp|VG – Xưởng/); // nhưng không hiện trên thẻ
});

test('form không còn phần Chi tiết ý tưởng (người góp, ghi chú); sửa vẫn giữ ghi chú cũ', async () => {
  const form = (await mai.get('/plan/new')).text;
  assert.doesNotMatch(form, /Chi tiết ý tưởng|name="proposer_id"|name="note"/);

  await add(mai, { title: 'Ý tưởng có ghi chú cũ', note: 'Hook: gõ chén thành nhạc' });
  const id = (await cardOf(mai, 'Ý tưởng có ghi chú cũ')).id;
  await postForm(mai, `/plan/${id}`, { title: 'Ý tưởng có ghi chú cũ (sửa)' }, { from: `/plan/${id}/edit` });
  assert.match((await mai.get('/plan?q=go+chen')).text, /Ý tưởng có ghi chú cũ \(sửa\)/);
});

test('form không còn phần Đăng bài; Ngày đăng nằm ở phần chính; sửa vẫn giữ link cũ', async () => {
  const form = (await mai.get('/plan/new')).text;
  assert.doesNotMatch(form, /📤 Đăng bài|name="source_url"|name="post_url"/);
  assert.match(form.split('<details')[0], /name="post_date"/);

  await add(mai, { title: 'Bài có link cũ', post_url: 'https://www.tiktok.com/@vugia/video/1' });
  const id = (await cardOf(mai, 'Bài có link cũ')).id;
  await postForm(mai, `/plan/${id}`, { title: 'Bài có link cũ' }, { from: `/plan/${id}/edit` });
  assert.match((await cardOf(mai, 'Bài có link cũ')).html, /tiktok\.com\/@vugia\/video\/1/);
});

test('giao diện Plan không dùng emoji; link tham khảo có icon mắt xích tối giản', async () => {
  await add(mai, { title: 'Ý tưởng có tham khảo', reference_url: 'https://www.tiktok.com/@mau/video/9' });
  const emoji = /\p{Extended_Pictographic}/u;
  const main = (html) => html.split('<main')[1].split('</main>')[0];
  for (const url of ['/plan', '/plan/new', '/plan/weeks?kind=post&week=2026-12-01', '/plan/weeks?kind=shoot&week=2026-12-01', '/plan/calendar?kind=post&month=2026-12']) {
    assert.doesNotMatch(main((await mai.get(url)).text), emoji, url);
  }
  assert.match((await cardOf(mai, 'Ý tưởng có tham khảo')).html, /<\/svg>Tham khảo/);
});

test('mỗi brand một màu riêng trên Idea bank và lịch', async () => {
  await add(mai, { title: 'Thẻ Vũ Gia', brand: 'Vũ Gia' });
  await add(mai, { title: 'Thẻ Klayy', brand: 'Klayy' });
  await add(mai, { title: 'Thẻ GSXD', brand: 'GSXD' });
  assert.match((await cardOf(mai, 'Thẻ Vũ Gia')).html, /badge-brand-vg/);
  assert.match((await cardOf(mai, 'Thẻ Klayy')).html, /badge-brand-kl/);
  assert.match((await cardOf(mai, 'Thẻ GSXD')).html, /badge-brand-gs/);
  assert.match((await mai.get('/plan/weeks?kind=shoot&week=2026-12-01')).text, /badge-brand-gs">GSXD/);
});

test('thêm được link tham khảo 2, 3…: lưu, hiện trên thẻ/chi tiết, sửa giữ lại, bỏ ô trống', async () => {
  const form = (await mai.get('/plan/new')).text;
  assert.match(form, /data-ref-add/);
  assert.match(form, /<template data-ref-template>[\s\S]*name="extra_reference_urls"/);

  await add(mai, {
    title: 'Ý tưởng nhiều tham khảo',
    reference_url: 'https://www.tiktok.com/@mau/video/1',
    extra_reference_urls: ['https://www.tiktok.com/@mau/video/2', '  ', 'Video xưởng Bát Tràng'],
  });
  const card = await cardOf(mai, 'Ý tưởng nhiều tham khảo');
  assert.match(card.html, /video\/2"[^>]*>[\s\S]*?Tham khảo 2</);
  assert.doesNotMatch(card.html, /Tham khảo 3/); // chữ (không phải link) không thành link trên thẻ

  const detail = (await mai.get(`/plan/${card.id}`)).text;
  assert.match(detail, /Link tham khảo 2/);
  assert.match(detail, /Link tham khảo 3<\/dt><dd>Video xưởng Bát Tràng/);

  const edit = (await mai.get(`/plan/${card.id}/edit`)).text;
  assert.match(edit, /value="https:\/\/www\.tiktok\.com\/@mau\/video\/2"/);
  assert.match(edit, /value="Video xưởng Bát Tràng"/);

  // Lọc "Có link tham khảo" tính cả link thêm
  await add(mai, { title: 'Chỉ có link thêm', extra_reference_urls: 'https://www.tiktok.com/@mau/video/7' });
  assert.match((await mai.get('/plan?link=ref')).text, /Chỉ có link thêm/);
  assert.doesNotMatch((await mai.get('/plan?link=noref')).text, /Chỉ có link thêm/);

  // Sửa: bỏ hết link thêm
  await postForm(mai, `/plan/${card.id}`, { title: 'Ý tưởng nhiều tham khảo' }, { from: `/plan/${card.id}/edit` });
  assert.doesNotMatch((await mai.get(`/plan/${card.id}`)).text, /Link tham khảo 2/);
});

test('link tham khảo thêm: quá 10 link thì báo lỗi, không lưu', async () => {
  const many = Array.from({ length: 11 }, (_, i) => `https://example.com/${i}`);
  const res = await add(mai, { title: 'Quá nhiều tham khảo', extra_reference_urls: many });
  assert.equal(res.status, 422);
  assert.match(res.text, /Tối đa 10 link tham khảo thêm/);
  assert.equal(await cardOf(mai, 'Quá nhiều tham khảo'), null);
});

test('sửa nhanh trong cửa sổ chi tiết: từng mục lưu riêng, giữ các ô khác; báo lỗi; chỉ người có quyền', async () => {
  await add(mai, {
    title: 'Sửa nhanh thử', brand: 'Vũ Gia', description: 'Mô tả cũ', script: 'https://docs.google.com/x',
    extra_reference_urls: 'https://example.com/ref2', shoot_date: addDays(today, 2), shoot_time: '9h00',
  });
  const id = await idOf('Sửa nhanh thử');
  const quick = async (agent, data) => {
    const _csrf = await csrfToken(agent, '/plan');
    return agent.post(`/plan/${id}/field`).type('form').set('Accept', 'application/json').send({ ...data, _csrf });
  };

  // Người có quyền: cửa sổ có các ô sửa nhanh; người khác thì không
  const own = (await mai.get(`/plan/${id}?modal=1`)).text;
  for (const field of ['description', 'shoot', 'post', 'owner', 'script', 'reference', 'note']) {
    assert.match(own, new RegExp(`name="field" value="${field}"`));
  }
  assert.doesNotMatch((await nam.get(`/plan/${id}?modal=1`)).text, /data-quick-form/);
  assert.equal((await quick(nam, { field: 'note', note: 'Hack' })).status, 403);

  const namId = await userId('Trần Nam');
  assert.deepEqual((await quick(mai, { field: 'description', description: 'Mô tả mới' })).body, { ok: true });
  assert.equal((await quick(mai, { field: 'note', note: 'Nhớ mang đèn' })).status, 200);
  assert.equal((await quick(mai, { field: 'owner', owner_id: namId })).status, 200);
  assert.equal((await quick(mai, { field: 'reference', reference_url: 'https://www.tiktok.com/@mau/video/9' })).status, 200);
  assert.equal((await quick(mai, { field: 'post', post_date: addDays(today, 5) })).status, 200);

  const page = (await admin.get(`/plan/${id}`)).text;
  assert.match(page, /Mô tả mới/);
  assert.match(page, /Nhớ mang đèn/);
  assert.match(page, /Trần Nam/);
  assert.match(page, /href="https:\/\/www\.tiktok\.com\/@mau\/video\/9"/);
  // Các ô không sửa vẫn giữ nguyên
  assert.match(page, /9h00/);
  assert.match(page, /href="https:\/\/docs\.google\.com\/x"/);
  assert.match(page, /Link tham khảo 2/);

  // Ngày đăng trước ngày quay -> lỗi, không lưu; mục lạ -> lỗi
  const bad = await quick(mai, { field: 'post', post_date: today });
  assert.equal(bad.status, 422);
  assert.match(bad.body.error, /Ngày đăng phải sau hoặc cùng ngày quay/);
  assert.equal((await quick(mai, { field: 'title', title: 'Đổi tên' })).status, 422);
  assert.equal((await quick(mai, { field: '__proto__' })).status, 422);
  assert.match((await admin.get(`/plan/${id}`)).text, /Sửa nhanh thử/);

  // Bỏ trống = xoá giá trị; gửi form thường (tắt JS) -> quay về trang chi tiết
  const plain = await postForm(mai, `/plan/${id}/field`, { field: 'note', note: '' }, { from: '/plan' });
  assert.equal(plain.status, 302);
  assert.match(plain.headers.location, new RegExp(`^/plan/${id}[?]back=`));
  assert.doesNotMatch((await admin.get(`/plan/${id}`)).text, /Nhớ mang đèn/);
});

test('lịch tuần "Tất cả việc": mỗi nội dung một thẻ ở ngày đăng; chi tiết ngày quay vẫn có việc Quay', async () => {
  const namId = await userId('Trần Nam');
  const maiId = await userId('Lê Mai');
  await add(admin, { title: 'Một thẻ mỗi nội dung', owner_id: namId, shoot_date: '2027-01-04', post_date: '2027-01-06' });
  const weekOf = (html) => html.split('aria-label="Lịch việc trong tuần"')[1].split('</section>')[0];

  const page = (await nam.get('/today?date=2027-01-04')).text;
  const week = weekOf(page);
  assert.equal(week.match(/>Một thẻ mỗi nội dung<\/a>/g)?.length, 1);
  assert.match(week, /📤 Đăng: Một thẻ mỗi nội dung/);
  assert.doesNotMatch(week, /🎬 Quay: Một thẻ mỗi nội dung/);
  // Chi tiết ngày quay (bên dưới lịch tuần) vẫn có việc Quay để tick xong
  assert.match(page.split('id="day-tasks"')[1], /🎬 Quay: Một thẻ mỗi nội dung/);
  // Quản lý xem cả nhóm: cũng chỉ một thẻ
  assert.doesNotMatch(weekOf((await admin.get('/today?date=2027-01-04&user=all')).text), /🎬 Quay: Một thẻ mỗi nội dung/);

  // Người quay khác người đăng: người quay vẫn thấy thẻ Quay trên lịch của mình
  await add(admin, { title: 'Quay hộ người khác', owner_id: namId, shooter_id: maiId, shoot_date: '2027-01-05', post_date: '2027-01-07' });
  assert.match(weekOf((await mai.get('/today?date=2027-01-05')).text), /🎬 Quay: Quay hộ người khác/);
  const all = weekOf((await admin.get('/today?date=2027-01-05&user=all')).text);
  assert.doesNotMatch(all, /🎬 Quay: Quay hộ người khác/);
  assert.match(all, /📤 Đăng: Quay hộ người khác/);
});
