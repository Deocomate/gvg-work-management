// Thêm/sửa/xoá việc và đổi trạng thái nhanh. Không chứa SQL hay quy tắc quyền.
import { formatDayVN, isISODate, todayISO, weekdayOf } from '#lib/dates.js';
import { NO_BRAND, brandInfo, parseBrandFilter } from '#lib/brands.js';
import { safeBack } from '#lib/redirect.js';
import { staffOptions } from '#modules/staff/staff.service.js';
import {
  parseAssigneeIds,
  parseWeekdays,
  REPEAT_OPTIONS,
  REPEAT_WEEKDAYS,
  repeatSummary,
  TASK_PRIORITIES,
  TASK_BRAND_OPTIONS,
  TASK_STATUSES,
} from './tasks.schema.js';
import * as service from './tasks.service.js';

const dayUrl = (date) => `/today?date=${date}`;

// Nút thứ cho form: chưa bật lặp lại thì chọn sẵn thứ của ngày công việc; đã bật (form lỗi) thì giữ
// đúng lựa chọn đã gửi — không tick thứ nào thì trình duyệt không gửi repeat_days.
function weekdayChoices(values) {
  const fallback = isISODate(values.date) ? [weekdayOf(values.date)] : [];
  const days = values.repeat === 'weekly' ? parseWeekdays(values.repeat_days) : fallback;
  return {
    weekdayOptions: REPEAT_WEEKDAYS.map((d) => ({ ...d, checked: days.includes(d.value) })),
    repeatSummary: repeatSummary(days),
  };
}

async function renderForm(req, res, { task = null, values = {}, errors = {}, status = 200 }) {
  const manager = service.isManager(req.user);
  const options = manager ? await staffOptions() : [];
  const picked = parseAssigneeIds(values.assignee_id);
  res.status(status).render('tasks/form', {
    ...weekdayChoices(values),
    title: task ? 'Sửa công việc' : 'Thêm công việc',
    task,
    values: { ...values, brand: values.brand ?? '' },
    errors,
    manager,
    assigneeChoices: options.map((o) => ({ ...o, checked: picked.includes(o.value) })),
    statusOptions: TASK_STATUSES,
    priorityOptions: TASK_PRIORITIES,
    brandOptions: TASK_BRAND_OPTIONS,
    repeatOptions: REPEAT_OPTIONS,
    back: safeBack(values.back, dayUrl(values.date || todayISO())),
  });
}

export function newForm(req, res) {
  const date = isISODate(req.query.date) ? req.query.date : todayISO();
  // Quản lý phải chủ động chọn người nhận (trừ khi đang xem lịch của một người cụ thể).
  // Đang lọc một brand ở trang chủ -> chọn sẵn brand đó
  const brand = parseBrandFilter(req.query.brand);
  const assignee = Number(req.query.user) || (service.isManager(req.user) ? '' : req.user.id);
  return renderForm(req, res, {
    // ?title=: điền sẵn tên việc (VD tab "Kịch bản" trên Lịch làm việc → "Kịch bản: ")
    values: { date, assignee_id: assignee, brand: brand === NO_BRAND ? '' : brand, title: String(req.query.title || '').slice(0, 60), priority: 'normal', repeat: 'none', back: req.query.back },
  });
}

export async function create(req, res) {
  const result = await service.createTasks(req.body, req.user);
  if (!result.ok) return renderForm(req, res, { values: req.body, errors: result.errors, status: 422 });
  const { title, days, people, date } = result.data;
  const who = people > 1 ? ` cho ${people} người` : '';
  const when = days > 1 ? `${who ? ',' : ' cho'} ${days} ngày` : ` ngày ${formatDayVN(date)}`;
  req.flash('success', `Đã ${who || days > 1 ? 'giao' : 'thêm'} “${title}”${who}${when}.`);
  res.redirect(safeBack(req.body.back, dayUrl(date)));
}

const STATUS_INFO = Object.fromEntries(TASK_STATUSES.map((s) => [s.value, s]));

/**
 * Xem chi tiết một việc. ?modal=1 -> chỉ trả khung thẻ (không layout) để chèn vào popup khi bấm thẻ việc
 * trên lịch tuần (public/js/plan-detail.js). Việc lấy từ Plan thì lịch tuần mở popup của Plan, không qua đây.
 */
export async function show(req, res) {
  const task = await service.getViewableTask(req.params.id, req.user);
  const modal = Boolean(req.query.modal);
  res.render('tasks/show', {
    ...(modal && { layout: false }),
    modal,
    title: task.title,
    task: {
      ...task,
      statusInfo: STATUS_INFO[task.status],
      brandInfo: brandInfo(task.brand),
      isHigh: task.priority === 'high',
      isLate: task.status !== 'done' && task.date < todayISO(),
      linkList: service.taskLinks(task),
      canEdit: service.canEdit(req.user, task),
      canStatus: service.canChangeStatus(req.user, task),
    },
    back: safeBack(req.query.back, dayUrl(task.date)),
  });
}

export async function editForm(req, res) {
  // Việc quay/đăng lấy từ Plan: sửa ở Plan (lịch tự cập nhật theo)
  const linked = await service.getTask(req.params.id);
  if (linked.plan_id) return res.redirect(`/plan/${linked.plan_id}/edit`);
  const task = await service.getEditableTask(req.params.id, req.user);
  // Tick sẵn người làm việc này và những người làm cùng
  const assignees = (await service.groupOf(task)).map((t) => t.assignee_id);
  return renderForm(req, res, { task, values: { ...task, assignee_id: assignees, repeat: 'none', back: req.query.back } });
}

export async function update(req, res) {
  const id = req.params.id;
  const result = await service.updateTask(id, req.body, req.user);
  if (!result.ok) {
    return renderForm(req, res, { task: { id }, values: req.body, errors: result.errors, status: 422 });
  }
  const { added } = result.data;
  req.flash('success', added ? `Đã lưu và lặp lại thêm ${added} ngày.` : 'Đã lưu thay đổi.');
  res.redirect(safeBack(req.body.back, dayUrl(result.data.date)));
}

export async function destroy(req, res) {
  await service.deleteTask(req.params.id, req.user);
  req.flash('success', 'Đã xoá công việc.');
  res.redirect(safeBack(req.body.back, '/today'));
}

const STATUS_MESSAGES = { todo: 'Đã mở lại', doing: 'Đã bắt đầu', done: 'Đã hoàn thành' };

export async function setStatus(req, res) {
  const task = await service.changeStatus(req.params.id, req.body.status, req.user, { wholeGroup: req.body.group === '1' });
  req.flash('success', `${STATUS_MESSAGES[task.status]} “${task.title}”.`);
  res.redirect(safeBack(req.body.back, dayUrl(task.date)));
}
