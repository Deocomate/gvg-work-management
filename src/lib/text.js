// Xử lý chữ tiếng Việt dùng chung.

/** Bỏ dấu + chữ thường: "Quy trình Nghỉ phép" -> "quy trinh nghi phep". Dùng để tìm kiếm gõ không dấu vẫn ra. */
export const foldText = (value) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();

// Họ phổ biến ở Việt Nam (viết không dấu). Bỏ các họ hay dùng làm tên gọi (Mai, Hoàng, Dương, Thái, Hà, Kim…)
// để "Thanh Mai", "Minh Hoàng" vẫn ra chữ cuối.
const SURNAMES = new Set(
  'nguyen tran le pham huynh phan vu vo dang bui do ho ngo ly dinh trinh doan tang ta truong chu luu quach'.split(' '),
);
const isSurname = (word) => SURNAMES.has(foldText(word));

/**
 * Tên gọi từ họ tên đầy đủ, chấp cả tên viết kiểu "Tên Họ":
 * "Nguyễn Thị Hoa" -> "Hoa", "Nhài Phạm" -> "Nhài", "Trang Vũ" -> "Trang", "Minh Long" -> "Long".
 * Họ đứng đầu -> chữ cuối; họ đứng cuối (tên viết ngược) -> chữ đầu; không nhận ra họ -> chữ cuối.
 */
export function givenName(fullName) {
  const words = String(fullName ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return words[0] ?? '';
  if (!isSurname(words[0]) && isSurname(words.at(-1))) return words[0];
  return words.at(-1);
}
