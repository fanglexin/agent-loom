import { Modal } from 'ant-design-vue';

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
      okText: opts.okText || (opts.danger !== false ? '确认删除' : '确认'),
      cancelText: opts.cancelText || '取消',
      okType: opts.danger !== false ? 'danger' : 'primary',
      centered: true,
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });
}
