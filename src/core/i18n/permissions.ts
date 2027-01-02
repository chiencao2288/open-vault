import type { AppLanguage, PluginPermission } from '../types';

/**
 * Localized label, description, and security risk tier for a {@link PluginPermission}.
 */
export interface PermissionMeta {
  label: string;
  description: string;
  risk: 'low' | 'medium' | 'high';
}

const VI_PERMS: Record<PluginPermission, PermissionMeta> = {
  'vault:read': {
    label: 'Đọc tệp Vault',
    description: 'Liệt kê thư mục và đọc nội dung ghi chú trong Vault (không thể đọc .openvault).',
    risk: 'medium',
  },
  'vault:write': {
    label: 'Ghi & Xóa tệp Vault',
    description: 'Tạo, sửa hoặc xóa tệp trong Vault của bạn (không thể ghi đè .openvault).',
    risk: 'high',
  },
  'ui:view': {
    label: 'Mở rộng giao diện',
    description: 'Đăng ký trình xem tệp, thanh bên, nút thanh công cụ hoặc tab ảo.',
    risk: 'low',
  },
  'ui:notify': {
    label: 'Gửi thông báo',
    description: 'Hiển thị thông báo nổi và ghi vào Hộp thông báo.',
    risk: 'low',
  },
  'theme:css': {
    label: 'Tùy biến giao diện riêng',
    description: 'Tùy biến màu sắc và kiểu dáng riêng bên trong khung hiển thị của plugin.',
    risk: 'low',
  },
  'theme:global': {
    label: 'Tùy biến giao diện toàn ứng dụng',
    description: 'Đổi bảng màu, hiệu ứng kính mờ và hình nền toàn Open Vault (tự khôi phục khi tắt).',
    risk: 'high',
  },
  'settings:storage': {
    label: 'Lưu cấu hình riêng',
    description: 'Đọc và lưu cài đặt JSON riêng của plugin.',
    risk: 'low',
  },
  'net:fetch': {
    label: 'Truy cập mạng',
    description: 'Gửi yêu cầu HTTP(S) tới máy chủ bên ngoài và tải ảnh từ internet.',
    risk: 'high',
  },
  'secrets:storage': {
    label: 'Lưu trữ khóa bí mật',
    description: 'Lưu và đọc khóa bí mật (như khóa API, mã truy cập) được mã hóa AES-256-GCM riêng cho plugin này.',
    risk: 'high',
  },
  'clipboard:access': {
    label: 'Truy cập bộ nhớ tạm',
    description: 'Đọc và ghi văn bản vào bộ nhớ tạm của hệ thống.',
    risk: 'medium',
  },
};

const EN_PERMS: Record<PluginPermission, PermissionMeta> = {
  'vault:read': {
    label: 'Read Vault files',
    description: 'List directories and read note contents inside the Vault (.openvault is always protected).',
    risk: 'medium',
  },
  'vault:write': {
    label: 'Write & Delete Vault files',
    description: 'Create, modify, or delete files inside your Vault (.openvault is always protected).',
    risk: 'high',
  },
  'ui:view': {
    label: 'Extend UI views',
    description: 'Register custom file viewers, sidebar panels, ribbon actions, or virtual tabs.',
    risk: 'low',
  },
  'ui:notify': {
    label: 'Send notifications',
    description: 'Show floating toasts and add entries to the notification center.',
    risk: 'low',
  },
  'theme:css': {
    label: 'Plugin-scoped appearance',
    description: 'Customize colors and styling strictly inside this plugin\'s sandbox.',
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
    description: 'Send HTTP(S) requests to external servers and load remote images.',
    risk: 'high',
  },
  'secrets:storage': {
    label: 'Encrypted Keystore',
    description: 'Store and retrieve AES-256-GCM encrypted secrets (API keys, tokens) scoped to this plugin.',
    risk: 'high',
  },
  'clipboard:access': {
    label: 'Clipboard access',
    description: 'Read from and write text to the system clipboard.',
    risk: 'medium',
  },
};

/**
 * Returns localized display metadata for every {@link PluginPermission} capability.
 *
 * @param  lang
 *         Active application language (`'vi'` or `'en'`).
 * @returns Map of permission keys to localized {@link PermissionMeta}.
 */
export function getPermissionMetaLocalized(
  lang: AppLanguage
): Record<PluginPermission, PermissionMeta> {
  return lang === 'en' ? EN_MESSAGES_MAP : VI_PERMS;
}

const EN_MESSAGES_MAP = EN_PERMS;
