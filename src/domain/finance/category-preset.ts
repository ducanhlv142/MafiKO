import {
    assertValidCategoryCatalog,
    normalizeCategoryName,
    type CategoryKind,
    type CategoryRecord,
} from "./category-catalog.js";

interface CategoryGroup {
    kind: CategoryKind;
    name: string;
    builtinId?: string;
    aliases?: readonly string[];
    children: readonly string[];
}

const expense = (name: string, children: string[], builtinId?: string, aliases?: string[]): CategoryGroup =>
    ({ kind: "expense", name, children, builtinId, aliases });
const income = (name: string, children: string[], builtinId?: string): CategoryGroup =>
    ({ kind: "income", name, children, builtinId });

// Vietnamese personal-finance starter catalog. Not a migration: existing ledgers
// are changed only when the user explicitly applies the preset.
export const categoryPreset: readonly CategoryGroup[] = [
    expense("Ăn uống", ["Ăn sáng", "Ăn trưa", "Ăn tối", "Ăn khuya", "Cà phê", "Trà sữa & đồ uống", "Thực phẩm", "Đồ ăn vặt", "Nhà hàng", "Đặt đồ ăn", "Bia rượu"], "food"),
    expense("Di chuyển", ["Xăng xe", "Sạc xe điện", "Gửi xe", "Bảo dưỡng xe", "Sửa chữa xe", "Rửa xe", "Phụ kiện xe", "Taxi & xe công nghệ", "Xe buýt", "Tàu hỏa & xe khách", "Phí cầu đường", "Đăng kiểm & đăng ký xe", "Phạt giao thông"], "transport"),
    expense("Nhà ở", ["Tiền thuê nhà", "Tiền điện", "Tiền nước", "Internet gia đình", "Gas sinh hoạt", "Phí chung cư", "Đồ dùng gia đình", "Vật tư vệ sinh nhà", "Sửa chữa nhà", "Nội thất", "Thiết bị gia dụng", "Dịch vụ vệ sinh"], "housing"),
    expense("Mua sắm", ["Quần áo", "Giày dép", "Túi xách & balo", "Đồng hồ", "Trang sức", "Phụ kiện thời trang", "Mỹ phẩm", "Chăm sóc cá nhân", "Điện thoại cá nhân", "Máy tính cá nhân", "Phụ kiện điện tử cá nhân", "Đồ dùng cá nhân", "Phí vận chuyển hàng"], "shopping"),
    expense("Công nghệ & phần mềm", ["Dịch vụ AI", "AI API & token", "Công cụ lập trình", "Hosting & VPS", "Cơ sở dữ liệu cloud", "Tên miền", "Lưu trữ cloud", "Phần mềm bản quyền", "Thiết bị phát triển", "Phụ kiện làm việc", "Thiết bị kiểm thử", "Bảo trì hệ thống", "Bảo mật số"]),
    expense("Phát triển bản thân", ["Sách & tài liệu", "Khóa học trực tuyến", "Khóa học trực tiếp", "Học phí", "Học ngoại ngữ", "Luyện thi", "Lệ phí thi", "Chứng chỉ chuyên môn", "Hội thảo & workshop", "Nghiên cứu cá nhân", "Phát triển kỹ năng", "Văn phòng phẩm học tập"]),
    expense("Sức khỏe", ["Khám bệnh", "Thuốc điều trị", "Xét nghiệm", "Khám sức khỏe định kỳ", "Nha khoa", "Nhãn khoa", "Tiêm chủng", "Điều trị & phẫu thuật", "Phục hồi chức năng", "Chăm sóc sức khỏe tinh thần", "Gym & fitness", "Hoạt động thể thao", "Dụng cụ thể thao", "Dinh dưỡng bổ sung"]),
    expense("Gia đình", ["Hỗ trợ bố mẹ", "Hỗ trợ anh chị em", "Chi phí sinh hoạt gia đình", "Quà tặng gia đình", "Chăm sóc người thân", "Hỗ trợ học tập người thân", "Chi phí về quê", "Giỗ chạp & thờ cúng", "Lễ Tết gia đình", "Sự kiện gia đình"]),
    expense("Quan hệ xã hội", ["Quà tặng bạn bè", "Hẹn hò", "Sinh nhật", "Cưới hỏi", "Hiếu hỉ", "Gặp mặt bạn bè", "Tiệc & sự kiện xã hội", "Giao lưu đồng nghiệp", "Lì xì"]),
    expense("Giải trí & trải nghiệm", ["Xem phim", "Trò chơi điện tử", "Nạp game", "Nhạc & giải trí trực tuyến", "Phim trực tuyến", "Concert & sự kiện", "Sở thích cá nhân", "Nhiếp ảnh", "Đồ sưu tầm", "Hoạt động thư giãn", "Vui chơi cuối tuần"]),
    expense("Du lịch", ["Vé máy bay du lịch", "Khách sạn & lưu trú", "Di chuyển du lịch", "Ăn uống du lịch", "Vé tham quan", "Tour du lịch", "Visa & hộ chiếu", "Bảo hiểm du lịch", "SIM & eSIM du lịch", "Quà lưu niệm", "Hành lý du lịch"]),
    expense("Viễn thông & dịch vụ định kỳ", ["Cước điện thoại", "Gói data di động", "SIM cá nhân", "Truyền hình", "Dịch vụ bưu chính", "Phí thành viên", "Đăng ký tiện ích cá nhân"]),
    expense("Công việc & nghề nghiệp", ["Trang phục công việc", "Dụng cụ công việc", "Văn phòng phẩm công việc", "In ấn hồ sơ", "Công chứng hồ sơ", "Công tác phí tự túc", "Tiếp khách công việc", "Vận chuyển tài liệu", "Chỗ ở công tác tự túc", "Phí duy trì chứng chỉ nghề nghiệp"]),
    expense("KUVKO & dự án cá nhân", ["Nghiên cứu và phát triển", "Thiết kế thương hiệu", "Marketing dự án", "Phát hành ứng dụng", "Thuê ngoài & cộng tác", "Dữ liệu thử nghiệm", "Dịch vụ triển khai dự án", "Pháp lý dự án", "Vận hành sản phẩm"]),
    expense("Bảo hiểm & an sinh", ["Bảo hiểm y tế", "Bảo hiểm xã hội", "Bảo hiểm nhân thọ", "Bảo hiểm sức khỏe", "Bảo hiểm phương tiện", "Bảo hiểm tài sản", "Bảo hiểm tai nạn"]),
    expense("Thuế & lệ phí", ["Thuế thu nhập cá nhân", "Thuế kinh doanh", "Thuế tài sản", "Lệ phí hành chính", "Phí ngân hàng", "Phí duy trì thẻ", "Phí chuyển tiền", "Phí đổi ngoại tệ", "Phí dịch vụ tài chính", "Phí pháp lý"]),
    expense("Lãi và phí vay", [], "loanCost"),
    expense("Thiện nguyện & cộng đồng", ["Quyên góp từ thiện", "Hỗ trợ người khó khăn", "Hỗ trợ giáo dục", "Hoạt động cộng đồng", "Đóng góp mã nguồn mở", "Bảo trợ cá nhân", "Hoạt động môi trường"]),
    expense("Thú cưng", ["Thức ăn thú cưng", "Khám thú y", "Tiêm phòng thú cưng", "Vệ sinh & chăm sóc thú cưng", "Phụ kiện thú cưng", "Dịch vụ trông giữ thú cưng"]),
    expense("Xây dựng & cải tạo nhà", ["Thiết kế kiến trúc", "Thiết kế kết cấu", "Hồ sơ & giấy phép xây dựng", "Vật liệu xây dựng", "Nhân công xây dựng", "Hệ thống điện", "Hệ thống cấp thoát nước", "Cửa & kính", "Mái & chống thấm", "Hoàn thiện nội thất", "Thiết bị vệ sinh", "Sân vườn & cổng", "Chi phí phát sinh thi công"], undefined, ["Xây dựng & cải tạo"]),
    expense("Chi khác", ["Tiền bị mất", "Thiệt hại tài sản", "Phí phạt khác", "Chi phí bất khả kháng", "Chi phí chưa xác định"], "otherExpense"),
    income("Lương", ["Lương công việc chính", "Lương làm thêm", "Tiền tăng ca", "Phụ cấp thực nhận", "Tiền làm ca đêm", "Tiền làm ngày lễ", "Lương công việc bán thời gian"], "salary"),
    income("Thưởng", ["Thưởng hiệu suất", "Thưởng dự án", "Thưởng lễ Tết", "Thưởng cuối năm", "Lương tháng 13", "Thưởng sáng kiến", "Thưởng giới thiệu nhân sự"], "bonus"),
    income("Freelance & dịch vụ", ["Viết phần mềm", "Phát triển website", "Phát triển ứng dụng", "Tư vấn kỹ thuật", "Thiết kế đồ họa", "Dịch thuật", "Hỗ trợ kỹ thuật", "Đào tạo & giảng dạy", "Hoa hồng giới thiệu", "Dịch vụ tự do khác"]),
    income("Kinh doanh & sản phẩm số", ["Doanh thu ứng dụng", "Doanh thu phần mềm", "Phí dịch vụ đăng ký", "Bán bản quyền phần mềm", "Bán tài liệu số", "Doanh thu quảng cáo", "Affiliate marketing", "Doanh thu thương mại", "Donate dự án", "Tài trợ dự án"]),
    income("Thu nhập từ tài sản", ["Tiền cho thuê nhà", "Tiền cho thuê phương tiện", "Tiền cho thuê thiết bị", "Tiền bản quyền", "Cổ tức thực nhận", "Lãi trái phiếu thực nhận", "Thu nhập phân phối từ quỹ", "Thu nhập khai thác tài sản khác"]),
    income("Lãi tiết kiệm", [], "savingsInterest"),
    income("Lãi và phí cho vay", [], "loanIncome"),
    income("Hỗ trợ & quà tặng nhận được", ["Hỗ trợ từ gia đình", "Quà tặng bằng tiền", "Lì xì nhận được", "Học bổng", "Trợ cấp", "Thừa kế"]),
    income("Thu khác", ["Tiền thanh lý đồ cá nhân", "Tiền thưởng sự kiện", "Bồi thường thực nhận", "Khoản thu bất thường", "Thu nhập ngoài kế hoạch"], "otherIncome"),
];

export interface CategoryPresetPlan {
    created: CategoryRecord[];
    existing: number;
    archived: number;
    blocked: number;
}

export function planCategoryPreset(records: readonly CategoryRecord[]): CategoryPresetPlan {
    assertValidCategoryCatalog(records);
    const plan: CategoryPresetPlan = { created: [], existing: 0, archived: 0, blocked: 0 };
    const key = (kind: CategoryKind, name: string) => kind + ":" + normalizeCategoryName(name);
    const names = new Map(records.map(record => [key(record.kind, record.name), record]));
    const ids = new Map(records.map(record => [record.id, record]));

    function add(kind: CategoryKind, name: string, parent?: CategoryRecord): CategoryRecord {
        const record: CategoryRecord = { id: `custom-${crypto.randomUUID()}`, kind, name, archived: false, ...(parent ? { parentId: parent.id } : {}) };
        names.set(key(kind, name), record);
        plan.created.push(record);
        return record;
    }
    function keep(record: CategoryRecord): void {
        if (record.archived) plan.archived++;
        else plan.existing++;
    }
    for (const group of categoryPreset) {
        // Built-ins are identified by ID even if a user renamed them.
        // Other categories are matched within their kind, including archived
        // entries and explicitly known aliases. Never move or restore them.
        let parent = group.builtinId ? ids.get(group.builtinId) : names.get(key(group.kind, group.name));
        if (!parent) {
            for (const alias of group.aliases ?? []) {
                parent = names.get(key(group.kind, alias));
                if (parent) break;
            }
        }
        if (parent) keep(parent);
        else parent = add(group.kind, group.name);
        for (const child of group.children) {
            const match = names.get(key(group.kind, child));
            if (match) keep(match);
            else if (parent.archived) plan.blocked++;
            else add(group.kind, child, parent);
        }
    }
    assertValidCategoryCatalog([...records, ...plan.created]);
    return plan;
}
