import { describe, expect, it } from 'vitest';
import {
  buildPythonFolderPickerScript,
  cancelActiveDirectoryPicker,
} from '../server/domains/fsService.js';

describe('native folder picker', () => {
  it('builds a topmost HiDPI tkinter askdirectory script using env initialdir', () => {
    const script = buildPythonFolderPickerScript();
    expect(script).toContain("root.attributes('-topmost', True)");
    expect(script).toContain('filedialog.askdirectory');
    expect(script).toContain('GUILD_PICKER_INIT_DIR');
    expect(script).toContain('os.path.normpath');
  });

  it('returns false when cancelling with no active picker', () => {
    expect(cancelActiveDirectoryPicker()).toBe(false);
  });
});
