// Truy cập bảng tasks. CHỈ file này viết SQL cho công việc.
import { all, get, run, transaction } from '#db';

// coworkers: tên những người làm cùng việc này (cùng group_key), VD "Lan, Minh".
const SELECT_SQL = `SELECT t.*, u.name AS assignee_name,
    (SELECT group_concat(cu.name, ', ') FROM tasks ct JOIN users cu ON cu.id = ct.assignee_id
      WHERE ct.group_key = t.group_key AND ct.id <> t.id) AS coworkers
  FROM tasks t JOIN users u ON u.id = t.assignee_id`;
// Trong ngày: việc "cả ngày" trước, rồi theo giờ; việc quan trọng lên trước khi cùng giờ.
const DAY_ORDER_SQL = `ORDER BY t.start_time IS NOT NULL, t.start_time, t.priority = 'high' DESC, t.id`;

// assigneeId = null -> mọi người; brand = '' -> mọi brand, 'none' -> việc chưa gắn brand.
// onePerContent: mỗi nội dung Plan chỉ một việc (tab "Tất cả việc") — bỏ việc Quay khi nội dung đó đã có việc Đăng
// trong cùng phạm vi đang xem (cả nhóm, hoặc đúng người đang xem), để nội dung chỉ hiện ở ngày đăng.
// Phần SQL là chuỗi cố định, giá trị đi qua args.
function byAssignee(assigneeId, brand = '', onePerContent = false) {
  const parts = [];
  const args = [];
  if (onePerContent) {
    // (? IS NULL OR …): xem cả nhóm thì việc Đăng của ai cũng tính; xem một người thì chỉ việc Đăng của người đó
    parts.push(`AND NOT (t.plan_kind = 'shoot' AND EXISTS (SELECT 1 FROM tasks pt WHERE pt.plan_id = t.plan_id
      AND pt.plan_kind = 'post' AND (? IS NULL OR pt.assignee_id = ?)))`);
    args.push(assigneeId ?? null, assigneeId ?? null);
  }
  if (assigneeId) {
    parts.push('AND t.assignee_id = ?');
    args.push(assigneeId);
  }
  if (brand === 'none') parts.push('AND t.brand IS NULL');
  else if (brand) {
    parts.push('AND t.brand = ?');
    args.push(brand);
  }
  return { assigneeSql: parts.join(' '), args };
}

export const findById = (id) => get(`${SELECT_SQL} WHERE t.id = ?`, [id]);

export function listForDay({ date, assigneeId, brand, onePerContent }) {
  const { assigneeSql, args } = byAssignee(assigneeId, brand, onePerContent);
  return all(`${SELECT_SQL} WHERE t.date = ? ${assigneeSql} ${DAY_ORDER_SQL}`, [date, ...args]);
}

export function listForRange({ from, to, assigneeId, brand, onePerContent }) {
  const { assigneeSql, args } = byAssignee(assigneeId, brand, onePerContent);
  return all(
    `${SELECT_SQL} WHERE t.date BETWEEN ? AND ? ${assigneeSql}
     ORDER BY t.date, t.start_time IS NOT NULL, t.start_time, t.id`,
    [from, to, ...args],
  );
}

/** Việc chưa xong của những ngày trước `beforeDate`. */
export function listOverdue({ beforeDate, assigneeId, brand, onePerContent, limit = 20 }) {
  const { assigneeSql, args } = byAssignee(assigneeId, brand, onePerContent);
  return all(
    `${SELECT_SQL} WHERE t.date < ? AND t.status <> 'done' ${assigneeSql}
     ORDER BY t.date DESC, t.start_time LIMIT ?`,
    [beforeDate, ...args, limit],
  );
}

export async function countUnfinished({ date, assigneeId }) {
  const row = await get(`SELECT COUNT(*) AS total FROM tasks WHERE date = ? AND assignee_id = ? AND status <> 'done'`, [
    date,
    assigneeId,
  ]);
  return Number(row.total);
}

const INSERT_SQL = `INSERT INTO tasks (title, note, links, facilities, group_key, assignee_id, created_by, date, start_time, end_time, priority, status, brand)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
const insertArgs = (t) => [
  t.title,
  t.note ?? null,
  t.links ?? null,
  t.facilities ?? null,
  t.group_key ?? null,
  t.assignee_id,
  t.created_by ?? null,
  t.date,
  t.start_time ?? null,
  t.end_time ?? null,
  t.priority,
  t.status,
  t.brand ?? null,
];

/** Thêm nhiều việc (VD việc lặp lại) trong một transaction: thêm hết hoặc không thêm gì. */
export async function createMany(tasks) {
  await transaction(tasks.map((t) => ({ sql: INSERT_SQL, args: insertArgs(t) })));
  return tasks.length;
}

/** Các bản của một việc làm chung (cùng group_key). */
export const listGroup = (groupKey) => all(`${SELECT_SQL} WHERE t.group_key = ? ORDER BY t.id`, [groupKey]);

const UPDATE_SQL = `UPDATE tasks SET title = ?, note = ?, links = ?, facilities = ?, group_key = ?, assignee_id = ?, date = ?,
     start_time = ?, end_time = ?, priority = ?, status = ?, brand = ?,
     done_at = CASE WHEN ? = 'done' THEN COALESCE(done_at, datetime('now')) ELSE NULL END,
     updated_at = datetime('now')
   WHERE id = ?`;
const updateArgs = (id, t) => [
  t.title,
  t.note ?? null,
  t.links ?? null,
  t.facilities ?? null,
  t.group_key ?? null,
  t.assignee_id,
  t.date,
  t.start_time ?? null,
  t.end_time ?? null,
  t.priority,
  t.status,
  t.brand ?? null,
  t.status,
  id,
];

/** Lưu thay đổi của một việc (và nhóm làm chung) trong một transaction: sửa, thêm, xoá các bản. */
export async function saveGroup({ updates = [], creates = [], deletes = [] }) {
  await transaction([
    ...updates.map(({ id, task }) => ({ sql: UPDATE_SQL, args: updateArgs(id, task) })),
    ...creates.map((t) => ({ sql: INSERT_SQL, args: insertArgs(t) })),
    ...deletes.map((id) => ({ sql: 'DELETE FROM tasks WHERE id = ?', args: [id] })),
  ]);
}

export const updateStatus = (id, status) =>
  run(
    `UPDATE tasks SET status = ?,
       done_at = CASE WHEN ? = 'done' THEN COALESCE(done_at, datetime('now')) ELSE NULL END,
       updated_at = datetime('now')
     WHERE id = ?`,
    [status, status, id],
  );

export async function remove(id) {
  const { changes } = await run('DELETE FROM tasks WHERE id = ?', [id]);
  return changes > 0;
}

// ---- Việc lấy từ Plan nội dung (plan_id, plan_kind) — chỉ src/modules/plan/plan.sync.js dùng ----

/** Các việc (quay / đăng) đang gắn với một nội dung Plan. */
export const listForPlan = (planId) => all(`${SELECT_SQL} WHERE t.plan_id = ? ORDER BY t.id`, [planId]);

const INSERT_PLAN_SQL = `INSERT INTO tasks (title, note, links, facilities, group_key, assignee_id, created_by, date, start_time, end_time, priority, status, brand, plan_id, plan_kind)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/** Thêm / sửa / xoá việc của một nội dung Plan trong một transaction. */
export async function savePlanTasks({ updates = [], creates = [], deletes = [] }) {
  await transaction([
    ...updates.map(({ id, task }) => ({ sql: UPDATE_SQL, args: updateArgs(id, task) })),
    ...creates.map((t) => ({ sql: INSERT_PLAN_SQL, args: [...insertArgs(t), t.plan_id, t.plan_kind] })),
    ...deletes.map((id) => ({ sql: 'DELETE FROM tasks WHERE id = ?', args: [id] })),
  ]);
}

export const removeForPlan = (planId) => run('DELETE FROM tasks WHERE plan_id = ?', [planId]);

/** Trạng thái của nhiều việc theo id (Báo cáo tuần: kế hoạch lấy từ lịch tự tính Xong). Việc đã xoá thì không có trong kết quả. */
export const statusByIds = (ids) =>
  ids.length ? all('SELECT id, status FROM tasks WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(ids)]) : Promise.resolve([]);
