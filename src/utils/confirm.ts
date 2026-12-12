import { Modal } from 'ant-design-vue';
import { t } from '../i18n';

export interface ConfirmOptions {
  title: string;
  content?: string;
  okText?: string;
  cancelText?: string;
  danger?: boolean;
}

/**
 * Ant Design Vue confirmation dialog that ALWAYS waits for explicit user confirmation
 * before performing any destructive action (delete, abort, overwrite, etc.).
 */
export function confirmAction(opts: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    Modal.confirm({
      title: opts.title,
      content: opts.content,
      okText: opts.okText || (opts.danger !== false ? t('common.dangerConfirm') : t('common.confirm')),
      cancelText: opts.cancelText || t('common.cancel'),
      okType: opts.danger !== false ? 'danger' : 'primary',
      centered: true,
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });
}
