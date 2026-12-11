const categoryLabels = new Map([
  ["home-appliances", "Thiết bị gia dụng"],
  ["home-decor", "Đồ trang trí"],
  ["kitchen-appliances", "Thiết bị nhà bếp"],
  ["tabletop-decor", "Đồ trang trí bàn và kệ"],
  ["air-care", "Chăm sóc không khí"],
  ["wall-decor", "Tranh và gương treo tường"],
  ["home-textiles", "Đồ vải gia đình"],
  ["laundry-utility", "Giặt giũ và tiện ích"],
  ["aromatherapy-greenery", "Hương thơm và cây xanh"],
  ["accent-furniture", "Nội thất tạo điểm nhấn"],
]);

export function categoryLabel(category: { slug: string; name: string }) {
  return categoryLabels.get(category.slug) ?? category.name;
}
