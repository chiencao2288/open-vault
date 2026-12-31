import type { AppLanguage, PluginPermission } from '../../types';

/** Localized label, description, and risk tier for a plugin capability permission. */
export interface PermissionMeta {
  label: string;
  description: string;
  risk: 'low' | 'medium' | 'high';
}

const VI_PERMS: Record<PluginPermission, PermissionMeta> = {
  'vault:read': {
    label: 'Đọc tệp Vault',
    description: 'Liệt kê thư mục và đọc nội dung ghi chú trong Vault.',
    risk: 'medium',
  },
  'vault:write': {
    label: 'Ghi & Xóa tệp Vault',
    description: 'Tạo, sửa hoặc xóa tệp trong Vault của bạn.',
    risk: 'high',
  },
  'ui:view': {
    label: 'Mở rộng giao diện',
    description: 'Đăng ký trình xem tệp riêng, nút thanh công cụ hoặc lệnh nhanh.',
    risk: 'low',
  },
  'ui:notify': {
    label: 'Gửi thông báo',
    description: 'Hiển thị thông báo nổi và ghi vào Hộp thông báo.',
    risk: 'low',
  },
  'theme:css': {
    label: 'Tùy biến giao diện riêng',
    description: 'Tùy biến màu sắc và kiểu dáng riêng bên trong plugin này.',
    risk: 'low',
  },
  'theme:global': {
    label: 'Tùy biến giao diện toàn app',
    description: 'Đổi bảng màu, hiệu ứng kính mờ và hình nền toàn bộ VaultShell (tự khôi phục khi tắt).',
    risk: 'high',
  },
  'settings:storage': {
    label: 'Lưu cấu hình riêng',
    description: 'Đọc và lưu cài đặt riêng của plugin trong thư mục cấu hình.',
    risk: 'low',
  },
  'net:fetch': {
    label: 'Truy cập mạng',
    description: 'Gửi yêu cầu HTTP(S) tới máy chủ bên ngoài (ví dụ máy chủ đồng bộ).',
    risk: 'high',
  },
};

const EN_PERMS: Record<PluginPermission, PermissionMeta> = {
  'vault:read': {
    label: 'Read Vault files',
    description: 'List directories and read note contents inside the Vault.',
    risk: 'medium',
  },
  'vault:write': {
    label: 'Write & Delete Vault files',
    description: 'Create, modify, or delete files inside your Vault.',
    risk: 'high',
  },
  'ui:view': {
    label: 'Extend UI views',
    description: 'Register custom file viewers, ribbon actions, or palette commands.',
    risk: 'low',
  },
  'ui:notify': {
    label: 'Send notifications',
    description: 'Show floating toasts and add entries to the notification center.',
    risk: 'low',
  },
  'theme:css': {
    label: 'Plugin-scoped appearance',
    description: 'Customize colors and styling strictly inside this plugin.',
    risk: 'low',
  },
  'theme:global': {
    label: 'Global app theme',
    description: 'Customize app-wide colors, frosted glass tokens, and wallpaper (auto-reverts when disabled).',
    risk: 'high',
  },
  'settings:storage': {
    label: 'Store plugin settings',
    description: 'Persist private JSON configuration for this plugin.',
    risk: 'low',
  },
  'net:fetch': {
    label: 'Network access',
    description: 'Send HTTP(S) requests to external servers (for example a sync server).',
    risk: 'high',
  },
};

/**
 * Returns localized display metadata for every {@link PluginPermission} capability.
 *
 * @param lang - Active application language (`'vi'` or `'en'`).
 * @returns Map of permission keys to localized {@link PermissionMeta}.
 */
export function getPermissionMetaLocalized(
  lang: AppLanguage
): Record<PluginPermission, PermissionMeta> {
  return lang === 'en' ? EN_PERMS : VI_PERMS;
}
